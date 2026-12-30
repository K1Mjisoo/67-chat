import {
  createClient,
  type RealtimeChannel,
  type SupabaseClient,
} from '@supabase/supabase-js';
import type {
  ChatMessage,
  ChatStatus,
  ChatTransport,
  CloudConfig,
  PresenceMember,
  RoomInfo,
} from './types';

type Operation =
  | 'loadMessages'
  | 'sendMessage'
  | 'loadRooms'
  | 'createRoom'
  | 'subscribe'
  | 'presence';

type PresenceSlot = {
  channel: RealtimeChannel | null;
  disposed: boolean;
  ready: Promise<void>;
  stopping: Promise<void> | null;
};

const MESSAGE_COLUMNS = 'id, room_slug, nickname, body, client_id, created_at';
const ROOM_COLUMNS = 'slug, name, description, created_by, created_at';
const DEFAULT_ROOM_SLUGS = new Set(['lobby', 'night', 'ideas']);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;
const ISO_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

class CloudChatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CloudChatError';
  }
}

const FAILURE_MESSAGES: Record<Operation, string> = {
  loadMessages: '暂时无法读取消息，请检查网络和 Supabase 配置后重试。',
  sendMessage: '消息发送失败，请检查网络和 Supabase 配置后重试。',
  loadRooms: '暂时无法读取房间列表，请检查网络和 Supabase 配置后重试。',
  createRoom: '房间创建失败，请检查填写内容、网络和 Supabase 配置后重试。',
  subscribe: '实时连接失败，请检查网络和 Supabase Realtime 设置后重试。',
  presence: '在线状态同步失败，请检查网络和 Supabase Realtime 设置后重试。',
};

// Only known, deliberately safe database messages are shown to the user.
// Raw network/auth/database errors are never echoed or logged here.
const SAFE_DATABASE_MESSAGES = new Set([
  '发言太快了，请稍等一分钟后再试。',
  '建房太频繁，请十分钟后再试。',
  '公共建房人数较多，请稍等一分钟后再试。',
  '消息时间与服务器相差过大，请校准设备时间后重试。',
  '房间创建时间与服务器相差过大，请校准设备时间后重试。',
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function friendlyError(error: unknown, operation: Operation): CloudChatError {
  if (error instanceof CloudChatError) return error;

  const details = asRecord(error);
  const message = typeof details?.message === 'string' ? details.message : '';
  const code = typeof details?.code === 'string' ? details.code : '';
  const status = details?.status;

  if (SAFE_DATABASE_MESSAGES.has(message)) return new CloudChatError(message);
  if (
    code === '42501' ||
    code === 'PGRST301' ||
    code === 'PGRST302' ||
    status === 401 ||
    status === 403
  ) {
    return new CloudChatError(
      'Supabase 拒绝了匿名访问。请执行 schema.sql，并检查 RLS 和公开 key 配置。',
    );
  }
  if (['42P01', '42703', 'PGRST204', '42883'].includes(code)) {
    return new CloudChatError(
      'Supabase 数据库结构尚未就绪，请执行项目中的 schema.sql 后重试。',
    );
  }
  if (code === '23505') {
    return new CloudChatError(
      operation === 'sendMessage'
        ? '这条消息已经提交过，请刷新聊天记录后查看。'
        : '这个房间标识已被使用，请换一个名称后重试。',
    );
  }
  if (['23514', '23502', '22001', '22P02'].includes(code)) {
    return new CloudChatError(
      operation === 'createRoom' || operation === 'loadRooms'
        ? '房间格式不正确：名称需为 1–24 个字符，简介最多 80 个字符，且不能包含控制字符。'
        : '消息格式不正确：请检查房间标识、昵称、匿名身份和设备时间。',
    );
  }
  if (code === 'P0001') {
    return new CloudChatError(
      operation === 'sendMessage'
        ? '发言过于频繁，请稍等一分钟后再试。'
        : '操作未完成，可能是操作过于频繁或填写内容无效，请稍后再试。',
    );
  }
  if (code === '57014') {
    return new CloudChatError('数据库请求超时，请稍后重试。');
  }
  if (code === '53300') {
    return new CloudChatError('数据库当前繁忙，请稍后重试。');
  }
  return new CloudChatError(FAILURE_MESSAGES[operation]);
}

function normalizeSupabaseUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new CloudChatError('请配置 Supabase 项目地址。');
  }

  let url: URL;
  const text = value.trim();
  try {
    url = new URL(text);
  } catch {
    throw new CloudChatError('Supabase 项目地址无效，请填写完整的 HTTPS 地址。');
  }

  const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localHost)) {
    throw new CloudChatError(
      'Supabase 项目地址必须使用 HTTPS（本地开发可使用 http://localhost:端口）。',
    );
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '') ||
    CONTROL_CHARACTERS.test(text) ||
    /\s/u.test(text)
  ) {
    throw new CloudChatError(
      '请填写 Supabase 项目根地址，不要包含路径、查询参数或账号密码。',
    );
  }
  return url.origin;
}

function validatePublicKey(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new CloudChatError('请配置 Supabase 公开 anon 或 publishable key。');
  }
  const key = value.trim();

  if (key.startsWith('sb_publishable_')) {
    if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) {
      throw new CloudChatError(
        'Supabase publishable key 格式无效，请复制完整的公开密钥。',
      );
    }
    return key;
  }
  if (key.startsWith('sb_secret_') || key === 'service_role') {
    throw new CloudChatError(
      '禁止使用 sb_secret_ 或 service_role 密钥。浏览器只能使用 anon JWT 或 sb_publishable_ 公开 key。',
    );
  }

  const parts = key.split('.');
  if (parts.length !== 3) {
    throw new CloudChatError(
      'Supabase 公开 key 无效，请使用 anon JWT 或 sb_publishable_ 公开 key。',
    );
  }

  let role: unknown;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const payload = asRecord(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
    );
    role = payload?.role;
  } catch {
    throw new CloudChatError(
      'Supabase anon JWT 无法读取，请从 Dashboard 复制完整的 anon public key。',
    );
  }

  if (role === 'service_role') {
    throw new CloudChatError(
      '禁止使用 service_role 密钥。浏览器只能使用 anon JWT 或 sb_publishable_ 公开 key。',
    );
  }
  if (
    role !== 'anon' ||
    !parts[0] ||
    !/^[A-Za-z0-9_-]+$/.test(parts[0]) ||
    (parts[2] !== '' && !/^[A-Za-z0-9_-]+$/.test(parts[2]))
  ) {
    throw new CloudChatError(
      '只接受 role 为 anon 的公开 JWT，或 sb_publishable_ 公开 key；请使用 Dashboard 中的公开密钥。',
    );
  }
  return key;
}

function validateConfig(config: CloudConfig): CloudConfig {
  const supplied = asRecord(config);
  if (!supplied) {
    throw new CloudChatError('Supabase 配置无效，请提供项目地址和公开 key。');
  }
  return {
    url: normalizeSupabaseUrl(supplied.url),
    anonKey: validatePublicKey(supplied.anonKey),
  };
}

export function getCloudConfig(): CloudConfig | null {
  const env = import.meta.env;
  const url =
    typeof env.VITE_SUPABASE_URL === 'string' ? env.VITE_SUPABASE_URL.trim() : '';
  const anonKey =
    typeof env.VITE_SUPABASE_ANON_KEY === 'string'
      ? env.VITE_SUPABASE_ANON_KEY.trim()
      : '';

  if (!url && !anonKey) return null;
  if (!url || !anonKey) {
    throw new CloudChatError(
      '请同时配置 VITE_SUPABASE_URL 和 VITE_SUPABASE_ANON_KEY；也可以同时留空，使用本地预览。',
    );
  }
  return validateConfig({ url, anonKey });
}

function normalizeSlug(value: unknown): string {
  const slug = typeof value === 'string' ? value.trim() : '';
  if (!SLUG_PATTERN.test(slug)) {
    throw new CloudChatError(
      '房间标识需为 1–32 位小写字母、数字或短横线，并以字母或数字开头。',
    );
  }
  return slug;
}

function normalizeNickname(value: unknown): string {
  const rawNickname = typeof value === 'string' ? value : '';
  if (CONTROL_CHARACTERS.test(rawNickname)) {
    throw new CloudChatError('昵称不能包含控制字符。');
  }
  const nickname = rawNickname.trim();
  if (
    !nickname ||
    !/\S/u.test(nickname) ||
    Array.from(nickname).length > 18
  ) {
    throw new CloudChatError(
      '昵称不能为空，最多 18 个字符，且不能包含控制字符。',
    );
  }
  return nickname;
}

function normalizeRoomName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (
    !name ||
    !/\S/u.test(name) ||
    Array.from(name).length > 24 ||
    CONTROL_CHARACTERS.test(name)
  ) {
    throw new CloudChatError(
      '房间名称不能为空，需为 1–24 个字符，且不能包含控制字符。',
    );
  }
  return name;
}

function normalizeDescription(value: unknown): string {
  if (value === undefined || value === null) return '';
  const description = typeof value === 'string' ? value.trim() : '';
  if (
    typeof value !== 'string' ||
    Array.from(description).length > 80 ||
    CONTROL_CHARACTERS.test(description)
  ) {
    throw new CloudChatError('房间简介最多 80 个字符，且不能包含控制字符。');
  }
  return description;
}

function randomUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new CloudChatError('当前浏览器无法生成匿名身份，请使用现代 HTTPS 浏览器。');
}

function requireUuid(value: unknown, label: string, generateIfMissing = false): string {
  if (value === undefined && generateIfMissing) return randomUuid();
  const id = typeof value === 'string' ? value.trim() : '';
  if (!UUID_PATTERN.test(id)) {
    throw new CloudChatError(`${label}格式无效，请刷新页面后重试。`);
  }
  return id.toLowerCase();
}

function normalizeTimestamp(value: unknown, label: string, nowIfMissing = false): string {
  if (value === undefined && nowIfMissing) return new Date().toISOString();
  const timestamp = typeof value === 'string' ? value.trim() : '';
  if (!ISO_TIMESTAMP.test(timestamp) || !Number.isFinite(Date.parse(timestamp))) {
    throw new CloudChatError(`${label}无效，请检查设备时间后重试。`);
  }
  return timestamp;
}

function messageFrom(value: unknown, expectedSlug?: string): ChatMessage | null {
  const row = asRecord(value);
  if (!row || typeof row.body !== 'string') return null;
  try {
    const room_slug = normalizeSlug(row.room_slug);
    if (expectedSlug !== undefined && room_slug !== expectedSlug) return null;
    const id = requireUuid(row.id, '消息标识');
    const nickname = normalizeNickname(row.nickname);
    const client_id = requireUuid(row.client_id, '匿名身份');
    const created_at = normalizeTimestamp(row.created_at, '消息时间');
    // The database body is untrusted display data too: always fix it to 67.
    return { id, room_slug, nickname, body: '67', client_id, created_at };
  } catch {
    return null;
  }
}

function roomFrom(value: unknown): RoomInfo | null {
  const row = asRecord(value);
  if (!row) return null;
  try {
    const slug = normalizeSlug(row.slug);
    const name = normalizeRoomName(row.name);
    const description = normalizeDescription(row.description);
    const created_by = requireUuid(row.created_by, '匿名身份');
    const created_at = normalizeTimestamp(row.created_at, '创建时间');
    return { slug, name, description, created_by, created_at, isCustom: true };
  } catch {
    return null;
  }
}

function presenceFrom(value: unknown): PresenceMember | null {
  const row = asRecord(value);
  if (!row) return null;
  try {
    const client_id = requireUuid(row.client_id, '匿名身份');
    const nickname = normalizeNickname(row.nickname);
    const timestamp = normalizeTimestamp(row.online_at, '在线时间');
    return { client_id, nickname, online_at: new Date(timestamp).toISOString() };
  } catch {
    return null;
  }
}

function messagePayload(message: ChatMessage) {
  const input = asRecord(message);
  if (!input) throw new CloudChatError('消息数据无效，请重新填写后重试。');
  if (input.body !== '67') {
    throw new CloudChatError('聊天内容只能固定为「67」，原文不会上传。');
  }
  return {
    id: requireUuid(input.id, '消息标识'),
    room_slug: normalizeSlug(input.room_slug),
    nickname: normalizeNickname(input.nickname),
    body: '67' as const,
    client_id: requireUuid(input.client_id, '匿名身份'),
    created_at: normalizeTimestamp(input.created_at, '消息时间'),
  };
}

function roomPayload(room: RoomInfo) {
  const input = asRecord(room);
  if (!input) throw new CloudChatError('房间数据无效，请重新填写后重试。');
  return {
    slug: normalizeSlug(input.slug),
    name: normalizeRoomName(input.name),
    description: normalizeDescription(input.description),
    created_by: requireUuid(input.created_by, '匿名身份', true),
    created_at: normalizeTimestamp(input.created_at, '创建时间', true),
  };
}

export function createCloudTransport(config: CloudConfig): ChatTransport {
  const normalizedConfig = validateConfig(config);
  let supabase: SupabaseClient;
  try {
    supabase = createClient(normalizedConfig.url, normalizedConfig.anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      realtime: { params: { eventsPerSecond: 10 } },
    });
  } catch {
    throw new CloudChatError('无法初始化 Supabase，请检查项目地址和公开 key。');
  }

  let channelSequence = 0;
  const presenceSlots = new Map<string, PresenceSlot>();

  const removeChannelSafely = async (channel: RealtimeChannel): Promise<void> => {
    try {
      await supabase.removeChannel(channel);
    } catch {
      // Cleanup must not reject in an unmounted React component or expose internals.
    }
  };

  // Presence topics deliberately have no suffix. A new join waits for the previous
  // untrack/remove to finish, including React Strict Mode's immediate resubscription.
  const stopPresence = (slot: PresenceSlot): Promise<void> => {
    if (slot.stopping) return slot.stopping;
    slot.disposed = true;
    slot.stopping = slot.ready.then(async () => {
      const channel = slot.channel;
      if (!channel) return;
      try {
        await channel.untrack();
      } catch {
        // The channel might have closed before its first successful subscription.
      }
      await removeChannelSafely(channel);
    });
    return slot.stopping;
  };

  const loadRoomBySlug = async (slug: string): Promise<RoomInfo | null> => {
    const { data, error } = await supabase
      .from('rooms')
      .select(ROOM_COLUMNS)
      .eq('slug', slug)
      .maybeSingle();
    if (error) throw friendlyError(error, 'createRoom');
    if (!data) return null;
    const room = roomFrom(data);
    if (!room) {
      throw new CloudChatError('服务器返回的房间数据无效，请稍后重试。');
    }
    return room;
  };

  return {
    mode: 'cloud',

    async loadMessages(roomSlug: string): Promise<ChatMessage[]> {
      try {
        const slug = normalizeSlug(roomSlug);
        const { data, error } = await supabase
          .from('messages')
          .select(MESSAGE_COLUMNS)
          .eq('room_slug', slug)
          .order('created_at', { ascending: false })
          .limit(80);
        if (error) throw friendlyError(error, 'loadMessages');
        if (!Array.isArray(data)) {
          throw new CloudChatError('服务器返回的消息格式无效，请稍后重试。');
        }
        return data
          .map((row) => messageFrom(row, slug))
          .filter((message): message is ChatMessage => message !== null)
          .reverse();
      } catch (error) {
        throw friendlyError(error, 'loadMessages');
      }
    },

    async sendMessage(message: ChatMessage): Promise<ChatMessage> {
      try {
        // Deliberately whitelist fields. No original text or extra properties are sent.
        const payload = messagePayload(message);
        const { data, error } = await supabase
          .from('messages')
          .insert(payload)
          .select(MESSAGE_COLUMNS)
          .single();
        if (error) throw friendlyError(error, 'sendMessage');
        const saved = messageFrom(data, payload.room_slug);
        if (!saved) {
          throw new CloudChatError('未收到有效的服务器回执，请刷新聊天记录后查看。');
        }
        return saved;
      } catch (error) {
        throw friendlyError(error, 'sendMessage');
      }
    },

    subscribeMessages(roomSlug, onMessage, onStatus) {
      let slug: string;
      try {
        slug = normalizeSlug(roomSlug);
      } catch (error) {
        onStatus('error', friendlyError(error, 'subscribe').message);
        return () => {};
      }

      let disposed = false;
      let channel: RealtimeChannel | null = null;
      onStatus('connecting', '正在连接实时消息…');
      try {
        channel = supabase
          .channel(`messages:${slug}:${++channelSequence}`)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'messages',
              filter: `room_slug=eq.${slug}`,
            },
            (payload) => {
              if (disposed) return;
              const message = messageFrom(payload.new, slug);
              // Ignore malformed events; never forward an untrusted body to the UI.
              if (message) onMessage(message);
            },
          )
          .subscribe((status) => {
            if (disposed) return;
            if (status === 'SUBSCRIBED') {
              onStatus('live', '实时消息已连接。');
            } else if (status === 'CHANNEL_ERROR') {
              onStatus('offline', '实时消息连接失败，请检查网络或 Realtime 设置。');
            } else if (status === 'TIMED_OUT') {
              onStatus('offline', '实时消息连接超时，请检查网络后重试。');
            } else if (status === 'CLOSED') {
              onStatus('offline', '实时消息连接已断开，请检查网络后重试。');
            }
          });
      } catch (error) {
        disposed = true;
        onStatus('error', friendlyError(error, 'subscribe').message);
        if (channel) void removeChannelSafely(channel);
      }

      return () => {
        if (disposed) return;
        disposed = true;
        if (channel) void removeChannelSafely(channel);
      };
    },

    async loadRooms(): Promise<RoomInfo[]> {
      try {
        const { data, error } = await supabase
          .from('rooms')
          .select(ROOM_COLUMNS)
          .order('created_at', { ascending: true })
          .order('slug', { ascending: true });
        if (error) throw friendlyError(error, 'loadRooms');
        if (!Array.isArray(data)) {
          throw new CloudChatError('服务器返回的房间列表无效，请稍后重试。');
        }
        return data
          .map(roomFrom)
          .filter(
            (room): room is RoomInfo =>
              room !== null && !DEFAULT_ROOM_SLUGS.has(room.slug),
          );
      } catch (error) {
        throw friendlyError(error, 'loadRooms');
      }
    },

    async createRoom(room: RoomInfo): Promise<RoomInfo> {
      try {
        const payload = roomPayload(room);
        if (DEFAULT_ROOM_SLUGS.has(payload.slug)) {
          throw new CloudChatError('lobby、night、ideas 是内置房间，无需重复创建。');
        }

        // A normal repeat does not require UPDATE. The INSERT below also handles races.
        const existing = await loadRoomBySlug(payload.slug);
        if (existing) return existing;

        const { data, error } = await supabase
          .from('rooms')
          .insert(payload)
          .select(ROOM_COLUMNS)
          .single();
        if (error) {
          // Unlike upsert, insert + select does not need public UPDATE privileges.
          // It also returns the winner when two clients create the same slug at once.
          const winner = await loadRoomBySlug(payload.slug);
          if (winner) return winner;
          throw friendlyError(error, 'createRoom');
        }
        const saved = roomFrom(data);
        if (!saved) {
          throw new CloudChatError('未收到有效的房间回执，请刷新房间列表后查看。');
        }
        return saved;
      } catch (error) {
        throw friendlyError(error, 'createRoom');
      }
    },

    subscribeRooms(
      onRoom: (room: RoomInfo) => void,
      onStatus?: (status: ChatStatus, detail?: string) => void,
    ) {
      let disposed = false;
      let channel: RealtimeChannel | null = null;
      onStatus?.('connecting', '正在连接房间列表…');
      try {
        channel = supabase
          .channel(`rooms:${++channelSequence}`)
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'rooms' },
            (payload) => {
              if (disposed) return;
              const room = roomFrom(payload.new);
              if (room && !DEFAULT_ROOM_SLUGS.has(room.slug)) onRoom(room);
            },
          )
          .subscribe((status) => {
            if (disposed) return;
            if (status === 'SUBSCRIBED') {
              onStatus?.('live', '房间列表已实时连接。');
            } else if (status === 'CHANNEL_ERROR') {
              onStatus?.('offline', '房间列表的实时连接失败，请检查网络或 Realtime 设置。');
            } else if (status === 'TIMED_OUT') {
              onStatus?.('offline', '房间列表连接超时，请检查网络后重试。');
            } else if (status === 'CLOSED') {
              onStatus?.('offline', '房间列表连接已断开，请检查网络后重试。');
            }
          });
      } catch (error) {
        disposed = true;
        onStatus?.('error', friendlyError(error, 'subscribe').message);
        if (channel) void removeChannelSafely(channel);
      }
      return () => {
        if (disposed) return;
        disposed = true;
        if (channel) void removeChannelSafely(channel);
      };
    },

    trackPresence(roomSlug, member, onPresence, onStatus) {
      let slug: string;
      let normalizedMember: PresenceMember;
      try {
        slug = normalizeSlug(roomSlug);
        const input = asRecord(member);
        if (!input) throw new CloudChatError('匿名在线身份无效，请刷新页面后重试。');
        const client_id = requireUuid(input.client_id, '匿名身份');
        const nickname = normalizeNickname(input.nickname);
        const online_at = normalizeTimestamp(input.online_at, '在线时间');
        normalizedMember = {
          client_id,
          nickname,
          online_at: new Date(online_at).toISOString(),
        };
      } catch (error) {
        onStatus('error', friendlyError(error, 'presence').message);
        return () => {};
      }

      const previousSlot = presenceSlots.get(slug);
      const previousCleanup = previousSlot
        ? stopPresence(previousSlot)
        : Promise.resolve();
      const slot: PresenceSlot = {
        channel: null,
        disposed: false,
        ready: previousCleanup,
        stopping: null,
      };
      presenceSlots.set(slug, slot);

      slot.ready = (async () => {
        await previousCleanup;
        if (slot.disposed) return;
        onStatus('connecting', '正在同步在线状态…');
        const presenceChannel = supabase.channel(`presence:${slug}`, {
          config: { presence: { key: normalizedMember.client_id } },
        });
        slot.channel = presenceChannel;
        let connectionVersion = 0;

        presenceChannel.on('presence', { event: 'sync' }, () => {
          if (slot.disposed) return;
          const members = new Map<string, PresenceMember>();
          for (const entries of Object.values(presenceChannel.presenceState())) {
            if (!Array.isArray(entries)) continue;
            for (const entry of entries) {
              const onlineMember = presenceFrom(entry);
              if (!onlineMember) continue;
              const previous = members.get(onlineMember.client_id);
              if (!previous || onlineMember.online_at < previous.online_at) {
                members.set(onlineMember.client_id, onlineMember);
              }
            }
          }
          onPresence(
            Array.from(members.values()).sort(
              (a, b) =>
                a.online_at.localeCompare(b.online_at) ||
                a.client_id.localeCompare(b.client_id),
            ),
          );
        });

        presenceChannel.subscribe((status) => {
          if (slot.disposed) return;
          if (status === 'SUBSCRIBED') {
            const version = ++connectionVersion;
            void presenceChannel
              .track(normalizedMember)
              .then((result) => {
                if (slot.disposed || version !== connectionVersion) return;
                if (result === 'ok') {
                  onStatus('live', '在线状态已连接。');
                } else {
                  onStatus('error', '无法登记在线状态，请检查 Supabase Realtime 设置。');
                }
              })
              .catch((error: unknown) => {
                if (slot.disposed || version !== connectionVersion) return;
                onStatus('error', friendlyError(error, 'presence').message);
              });
          } else {
            ++connectionVersion;
            if (status === 'CHANNEL_ERROR') {
              onStatus('offline', '在线状态连接失败，不影响已收到的聊天记录。');
            } else if (status === 'TIMED_OUT') {
              onStatus('offline', '在线状态连接超时，请检查网络后重试。');
            } else if (status === 'CLOSED') {
              onStatus('offline', '在线状态连接已断开，请检查网络后重试。');
            }
          }
        });
      })().catch((error: unknown) => {
        if (!slot.disposed) {
          onStatus('error', friendlyError(error, 'presence').message);
        }
      });

      return () => {
        // Keep the stopping slot discoverable until removal finishes. If a new
        // subscription arrives immediately, it will await this very same promise.
        void stopPresence(slot).then(() => {
          if (presenceSlots.get(slug) === slot) presenceSlots.delete(slug);
        });
      };
    },
  };
}
