import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createCloudTransport, getCloudConfig } from '../../src/lib/cloud';
import type {
  ChatMessage,
  ChatStatus,
  CloudConfig,
  PresenceMember,
  RoomInfo,
} from '../../src/lib/types';

// The adapter itself is real. Only its Supabase boundary is replaced, so no test can
// create an SDK client, open a WebSocket, read real credentials or contact a project.
const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));

const CONFIG: CloudConfig = {
  url: 'https://cloud-unit.invalid',
  anonKey: 'sb_publishable_unit_public_key',
};
const MESSAGE_COLUMNS = 'id, room_slug, nickname, body, client_id, created_at';
const ROOM_COLUMNS = 'slug, name, description, created_by, created_at';
const CLIENT_A = '11111111-1111-4111-8111-111111111111';
const CLIENT_B = '22222222-2222-4222-8222-222222222222';
const ID_ONE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ID_TWO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ID_THREE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const BASE_TIME = '2026-12-30T06:00:00.000Z';

type QueryResult = { data: unknown; error: unknown };
type SubscribeStatus = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED';
type TrackResult = 'ok' | 'error';
type RemoveResult = 'ok' | 'timed out' | 'error';

interface MockQuery {
  result: QueryResult;
  select: Mock<(columns: string) => MockQuery>;
  eq: Mock<(column: string, value: string) => MockQuery>;
  order: Mock<(column: string, options: { ascending: boolean }) => MockQuery>;
  limit: Mock<(count: number) => MockQuery>;
  insert: Mock<(payload: unknown) => MockQuery>;
  single: Mock<() => Promise<QueryResult>>;
  maybeSingle: Mock<() => Promise<QueryResult>>;
  then: Mock<
    (
      onFulfilled: (result: QueryResult) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise<unknown>
  >;
}

interface MockChannel {
  topic: string;
  options: unknown;
  on: Mock<
    (
      eventType: string,
      filter: unknown,
      handler: ((payload: { new: unknown }) => void) | (() => void),
    ) => MockChannel
  >;
  subscribe: Mock<(callback: (status: SubscribeStatus) => void) => MockChannel>;
  track: Mock<(member: PresenceMember) => Promise<TrackResult>>;
  untrack: Mock<() => Promise<TrackResult>>;
  presenceState: Mock<() => Record<string, unknown>>;
  fireInsert: (value: unknown) => void;
  fireStatus: (status: SubscribeStatus) => void;
  fireSync: () => void;
}

interface MockDatabase {
  from: Mock<(table: string) => MockQuery>;
  channel: Mock<(topic: string, options?: unknown) => MockChannel>;
  removeChannel: Mock<(channel: MockChannel) => Promise<RemoveResult>>;
}

let database: MockDatabase;
let query: MockQuery;
let networkFetch: Mock<() => Promise<never>>;

function makeQuery(result: QueryResult = { data: null, error: null }): MockQuery {
  const mockQuery: MockQuery = {
    result,
    select: vi.fn(() => mockQuery),
    eq: vi.fn(() => mockQuery),
    order: vi.fn(() => mockQuery),
    limit: vi.fn(() => mockQuery),
    insert: vi.fn(() => mockQuery),
    single: vi.fn(async () => mockQuery.result),
    maybeSingle: vi.fn(async () => mockQuery.result),
    then: vi.fn((onFulfilled, onRejected) =>
      Promise.resolve(mockQuery.result).then(onFulfilled, onRejected),
    ),
  };
  return mockQuery;
}

function makeChannel(topic = 'unit-channel'): MockChannel {
  const inserts: Array<(payload: { new: unknown }) => void> = [];
  const syncs: Array<() => void> = [];
  let statusCallback: ((status: SubscribeStatus) => void) | undefined;
  const channel: MockChannel = {
    topic,
    options: undefined,
    on: vi.fn((eventType, _filter, handler) => {
      if (eventType === 'postgres_changes') {
        inserts.push(handler as (payload: { new: unknown }) => void);
      }
      if (eventType === 'presence') syncs.push(handler as () => void);
      return channel;
    }),
    subscribe: vi.fn((callback) => {
      statusCallback = callback;
      return channel;
    }),
    track: vi.fn(async () => 'ok' as const),
    untrack: vi.fn(async () => 'ok' as const),
    presenceState: vi.fn(() => ({})),
    fireInsert(value) {
      for (const callback of inserts) callback({ new: value });
    },
    fireStatus(status) {
      statusCallback?.(status);
    },
    fireSync() {
      for (const callback of syncs) callback();
    },
  };
  return channel;
}

function setEnvironment(url?: string, key?: string): void {
  vi.stubEnv('VITE_SUPABASE_URL', url);
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', key);
}

function messageFixture(id = ID_ONE, seconds = 0): ChatMessage {
  return {
    id,
    room_slug: 'lobby',
    nickname: '游客甲',
    body: '67',
    client_id: CLIENT_A,
    created_at: new Date(Date.parse(BASE_TIME) + seconds * 1000).toISOString(),
  };
}

function roomFixture(slug = 'unit-room'): RoomInfo {
  return {
    slug,
    name: '测试房间',
    description: '只测试固定 67 的传输',
    created_by: CLIENT_A,
    created_at: BASE_TIME,
    isCustom: true,
  };
}

function memberFixture(
  client_id = CLIENT_A,
  nickname = '游客甲',
  online_at = BASE_TIME,
): PresenceMember {
  return { client_id, nickname, online_at };
}

function jwtFixture(role: string): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ role })}.unit-only-signature`;
}

function caughtError(action: () => unknown): Error {
  try {
    action();
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error('Expected the action to throw an Error');
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

// Deterministic microtask flushing; no timers or wall-clock sleeps are used.
async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  vi.clearAllMocks();
  setEnvironment();
  query = makeQuery();
  database = {
    from: vi.fn(() => query),
    channel: vi.fn((topic) => makeChannel(topic)),
    removeChannel: vi.fn(async () => 'ok' as const),
  };
  mocks.createClient.mockReturnValue(database);
  networkFetch = vi.fn(async () => {
    throw new Error('Real network access is forbidden in this isolated test');
  });
  vi.stubGlobal('fetch', networkFetch);
  vi.stubGlobal('WebSocket', vi.fn(() => {
    throw new Error('Real WebSocket access is forbidden in this isolated test');
  }));
});

afterEach(() => {
  expect(networkFetch).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('getCloudConfig public configuration', () => {
  it('returns null when both variables are absent or blank', () => {
    expect(getCloudConfig()).toBeNull();
    setEnvironment('   ', '\t');
    expect(getCloudConfig()).toBeNull();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it.each([
    ['https://cloud-unit.invalid', undefined],
    [undefined, CONFIG.anonKey],
    ['', CONFIG.anonKey],
    ['https://cloud-unit.invalid', '   '],
  ])('rejects half configuration (%s / %s) with a friendly Chinese error', (url, key) => {
    setEnvironment(url, key);
    expect(() => getCloudConfig()).toThrow(/请同时配置.*VITE_SUPABASE_URL.*VITE_SUPABASE_ANON_KEY.*本地预览/);
  });

  it.each([
    'not-a-url',
    'http://remote-project.invalid',
    'javascript:alert(1)',
    'https://cloud-unit.invalid/rest/v1',
    'https://cloud-unit.invalid?secret=unit',
    'https://cloud-unit.invalid#unit',
    'https://cloud-unit.invalid/project',
    'https://user:password@cloud-unit.invalid',
  ])('rejects an unsafe or invalid project URL: %s', (url) => {
    setEnvironment(url, CONFIG.anonKey);
    expect(() => getCloudConfig()).toThrow(/Supabase/);
  });

  it('accepts and normalizes a publishable key and HTTPS root URL', () => {
    setEnvironment(' https://cloud-unit.invalid/ ', ' sb_publishable_unit_public_key ');
    expect(getCloudConfig()).toEqual(CONFIG);
  });

  it('accepts a legacy anon JWT without calling Supabase', () => {
    const key = jwtFixture('anon');
    setEnvironment(CONFIG.url, key);
    expect(getCloudConfig()).toEqual({ url: CONFIG.url, anonKey: key });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('allows HTTP only for a local Supabase development URL', () => {
    setEnvironment('http://localhost:54321/', CONFIG.anonKey);
    expect(getCloudConfig()).toEqual({ url: 'http://localhost:54321', anonKey: CONFIG.anonKey });
  });

  it.each([
    ['service_role JWT', jwtFixture('service_role')],
    ['new secret key', 'sb_secret_UNIT_ONLY_DO_NOT_UPLOAD'],
    ['role label', 'service_role'],
  ])('rejects %s without echoing the credential', (_label, key) => {
    setEnvironment(CONFIG.url, key);
    const error = caughtError(getCloudConfig);
    expect(error.message).toContain('禁止');
    expect(error.message).toMatch(/service_role|sb_secret_/);
    // The generic role name may appear in a refusal, but never the supplied key itself.
    if (key !== 'service_role') expect(error.message).not.toContain(key);
    expect(error.message).not.toContain('unit-only-signature');
  });

  it.each([
    'not-a-key',
    'sb_publishable_',
    'sb_publishable_bad key',
    jwtFixture('authenticated'),
    'header.not-json.signature',
  ])('rejects non-public or malformed keys: %s', (key) => {
    setEnvironment(CONFIG.url, key);
    const error = caughtError(getCloudConfig);
    expect(error.message).toMatch(/Supabase|anon|公开/);
    expect(error.message).not.toContain(key);
  });

  it('initializes only a public, session-free Supabase client from valid configuration', () => {
    const transport = createCloudTransport(CONFIG);
    expect(transport.mode).toBe('cloud');
    expect(mocks.createClient).toHaveBeenCalledExactlyOnceWith(CONFIG.url, CONFIG.anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      realtime: { params: { eventsPerSecond: 10 } },
    });
    expect(database.from).not.toHaveBeenCalled();
    expect(database.channel).not.toHaveBeenCalled();
    expect(database.removeChannel).not.toHaveBeenCalled();
  });
});

describe('sendMessage privacy boundary', () => {
  it('sends exactly six whitelisted fields and returns the actual database row', async () => {
    const input = {
      ...messageFixture(),
      nickname: '  游客甲  ',
      is_demo: false,
      original_text: '绝不能上传的原文',
      raw_content: '另一段不应上传的内容',
    };
    const stored = {
      ...messageFixture(),
      created_at: '2026-12-30T06:00:01.000+00:00',
      server_extra: '不可透传给界面的数据库字段',
    };
    query.result = { data: stored, error: null };

    const result = await createCloudTransport(CONFIG).sendMessage(input);

    expect(database.from).toHaveBeenCalledExactlyOnceWith('messages');
    expect(query.insert).toHaveBeenCalledExactlyOnceWith({
      id: ID_ONE,
      room_slug: 'lobby',
      nickname: '游客甲',
      body: '67',
      client_id: CLIENT_A,
      created_at: BASE_TIME,
    });
    const payload = query.insert.mock.calls[0][0];
    expect(Object.keys(payload as object).sort()).toEqual([
      'body', 'client_id', 'created_at', 'id', 'nickname', 'room_slug',
    ]);
    expect(query.select).toHaveBeenCalledExactlyOnceWith(MESSAGE_COLUMNS);
    expect(query.single).toHaveBeenCalledTimes(1);
    expect(query.eq).not.toHaveBeenCalled();
    expect(JSON.stringify(payload)).not.toContain('绝不能上传的原文');
    expect(JSON.stringify(payload)).not.toContain('另一段不应上传的内容');
    expect(result).toEqual({ ...messageFixture(ID_ONE, 1), created_at: stored.created_at });
    expect(result.created_at).toBe(stored.created_at);
    expect(result).not.toHaveProperty('server_extra');
    expect(result).not.toHaveProperty('original_text');
  });

  it.each(['秘密原文', '原始聊天内容', '67 ', '666', ''])(
    'rejects non-67 body %j before any upload',
    async (body) => {
      const message = { ...messageFixture(), body } as unknown as ChatMessage;
      await expect(createCloudTransport(CONFIG).sendMessage(message)).rejects.toThrow(/原文不会上传/);
      expect(database.from).not.toHaveBeenCalled();
      expect(query.insert).not.toHaveBeenCalled();
    },
  );

  it.each([
    { room_slug: '../private' },
    { nickname: '游客\n控制字符' },
    { nickname: '😀'.repeat(19) },
    { id: 'not-a-uuid' },
    { client_id: 'not-a-uuid' },
    { created_at: 'yesterday' },
  ])('validates all message fields before upload: %j', async (patch) => {
    const message = { ...messageFixture(), ...patch };
    await expect(createCloudTransport(CONFIG).sendMessage(message)).rejects.toThrow(/[\u3400-\u9fff]/u);
    expect(database.from).not.toHaveBeenCalled();
    expect(query.insert).not.toHaveBeenCalled();
  });

  it('returns a safe Chinese rate-limit error without leaking raw database details', async () => {
    query.result = {
      data: null,
      error: { code: 'P0001', message: '发言太快了，请稍等一分钟后再试。', secret: 'unit-only-secret' },
    };
    await expect(createCloudTransport(CONFIG).sendMessage(messageFixture())).rejects.toThrow('发言太快了，请稍等一分钟后再试。');
  });
});

describe('loadMessages query contract and validation', () => {
  it('loads the newest 80 in descending order and returns them oldest first', async () => {
    const newest = messageFixture(ID_THREE, 2);
    const middle = messageFixture(ID_TWO, 1);
    const oldest = messageFixture(ID_ONE, 0);
    query.result = { data: [newest, middle, oldest], error: null };

    const messages = await createCloudTransport(CONFIG).loadMessages('lobby');

    expect(database.from).toHaveBeenCalledExactlyOnceWith('messages');
    expect(query.select).toHaveBeenCalledExactlyOnceWith(MESSAGE_COLUMNS);
    expect(query.eq).toHaveBeenCalledExactlyOnceWith('room_slug', 'lobby');
    expect(query.order).toHaveBeenCalledExactlyOnceWith('created_at', { ascending: false });
    expect(query.limit).toHaveBeenCalledExactlyOnceWith(80);
    expect(messages).toEqual([oldest, middle, newest]);
    expect(query.order.mock.invocationCallOrder[0]).toBeLessThan(query.limit.mock.invocationCallOrder[0]);
  });

  it('forces every returned body to 67, omits extra fields and rejects invalid rows', async () => {
    const valid = messageFixture(ID_TWO, 1);
    query.result = {
      data: [
        { ...valid, body: '数据库中的不可信原文', original_text: '不应显示', is_demo: true },
        { ...messageFixture(), id: 'bad-id' },
        { ...messageFixture(), nickname: '坏昵称\n' },
        { ...messageFixture(), created_at: 'not-a-time' },
        { ...messageFixture(), room_slug: 'night' },
        null,
      ],
      error: null,
    };

    const messages = await createCloudTransport(CONFIG).loadMessages('lobby');

    expect(messages).toEqual([valid]);
    expect(messages[0].body).toBe('67');
    expect(messages[0]).not.toHaveProperty('original_text');
    expect(messages[0]).not.toHaveProperty('is_demo');
  });

  it('reports malformed responses and permission errors in friendly Chinese', async () => {
    const transport = createCloudTransport(CONFIG);
    query.result = { data: { not: 'an array' }, error: null };
    await expect(transport.loadMessages('lobby')).rejects.toThrow(/消息格式无效/);
    query.result = { data: null, error: { code: '42501', message: 'raw secret unit-key' } };
    await expect(transport.loadMessages('lobby')).rejects.toThrow(/Supabase 拒绝了匿名访问/);
  });

  it('rejects invalid room slugs without issuing a database query', async () => {
    await expect(createCloudTransport(CONFIG).loadMessages('../private')).rejects.toThrow(/房间标识/);
    expect(database.from).not.toHaveBeenCalled();
  });
});

describe('subscribeRooms compatibility, validation and cleanup', () => {
  it('supports the contract single-argument call without an onStatus callback', () => {
    const onRoom = vi.fn<(room: RoomInfo) => void>();
    const channel = makeChannel();
    database.channel.mockReturnValue(channel);

    const unsubscribe = createCloudTransport(CONFIG).subscribeRooms(onRoom);

    expect(database.channel).toHaveBeenCalledExactlyOnceWith('rooms:1');
    expect(channel.on).toHaveBeenCalledWith('postgres_changes', {
      event: 'INSERT', schema: 'public', table: 'rooms',
    }, expect.any(Function));
    expect(() => channel.fireStatus('SUBSCRIBED')).not.toThrow();
    const room = roomFixture();
    channel.fireInsert({ ...room, name: '  测试房间  ', original_text: '不要显示' });
    expect(onRoom).toHaveBeenCalledExactlyOnceWith(room);
    expect(onRoom.mock.calls[0][0]).not.toHaveProperty('original_text');
    expect(database.removeChannel).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('ignores built-in, malformed and non-object INSERT rows', () => {
    const onRoom = vi.fn<(room: RoomInfo) => void>();
    const channel = makeChannel();
    database.channel.mockReturnValue(channel);
    const unsubscribe = createCloudTransport(CONFIG).subscribeRooms(onRoom);

    for (const slug of ['lobby', 'night', 'ideas']) channel.fireInsert(roomFixture(slug));
    channel.fireInsert({ ...roomFixture(), slug: '../private' });
    channel.fireInsert({ ...roomFixture(), name: '名字\n有控制字符' });
    channel.fireInsert({ ...roomFixture(), description: '字'.repeat(81) });
    channel.fireInsert({ ...roomFixture(), created_by: 'not-a-uuid' });
    channel.fireInsert({ ...roomFixture(), created_at: 'yesterday' });
    channel.fireInsert(null);
    channel.fireInsert([]);
    expect(onRoom).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('reports optional room channel statuses and removes the channel exactly once', async () => {
    const onRoom = vi.fn<(room: RoomInfo) => void>();
    const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
    const channel = makeChannel();
    database.channel.mockReturnValue(channel);
    const unsubscribe = createCloudTransport(CONFIG).subscribeRooms(onRoom, onStatus);

    expect(onStatus.mock.calls[0]).toEqual(['connecting', '正在连接房间列表…']);
    channel.fireStatus('SUBSCRIBED');
    expect(onStatus.mock.calls[1]).toEqual(['live', '房间列表已实时连接。']);
    for (const status of ['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'] as const) channel.fireStatus(status);
    expect(onStatus.mock.calls.slice(2).map(([status]) => status)).toEqual(['offline', 'offline', 'offline']);
    expect(onStatus.mock.calls.slice(2).every(([, detail]) => /房间列表/.test(detail ?? ''))).toBe(true);

    unsubscribe();
    unsubscribe();
    const callsAtCleanup = onStatus.mock.calls.length;
    channel.fireInsert(roomFixture());
    channel.fireStatus('CLOSED');
    await flushPromises();
    expect(database.removeChannel).toHaveBeenCalledExactlyOnceWith(channel);
    expect(onRoom).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenCalledTimes(callsAtCleanup);
  });

  it('handles synchronous subscription errors without leaking raw errors', () => {
    const transport = createCloudTransport(CONFIG);
    const onRoom = vi.fn<(room: RoomInfo) => void>();
    const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
    database.channel.mockImplementation(() => { throw new Error('unit-private-secret'); });
    expect(() => transport.subscribeRooms(onRoom, onStatus)).not.toThrow();
    expect(onStatus).toHaveBeenLastCalledWith('error', expect.stringMatching(/[\u3400-\u9fff]/u));
    expect(JSON.stringify(onStatus.mock.calls)).not.toContain('unit-private-secret');
  });
});

describe('subscribeMessages status, INSERT filtering and cleanup', () => {
  it('subscribes only to the requested room and validates incoming fixed-67 messages', () => {
    const onMessage = vi.fn<(message: ChatMessage) => void>();
    const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
    const channel = makeChannel();
    database.channel.mockReturnValue(channel);
    const unsubscribe = createCloudTransport(CONFIG).subscribeMessages('lobby', onMessage, onStatus);

    expect(database.from).not.toHaveBeenCalled();
    expect(database.channel).toHaveBeenCalledExactlyOnceWith('messages:lobby:1');
    expect(channel.on).toHaveBeenCalledWith('postgres_changes', {
      event: 'INSERT', schema: 'public', table: 'messages', filter: 'room_slug=eq.lobby',
    }, expect.any(Function));
    expect(onStatus).toHaveBeenCalledExactlyOnceWith('connecting', '正在连接实时消息…');
    channel.fireInsert({ ...messageFixture(), body: '不应显示的原文' });
    channel.fireInsert({ ...messageFixture(), room_slug: 'night' });
    channel.fireInsert({ ...messageFixture(), client_id: 'not-a-uuid' });
    channel.fireInsert({ ...messageFixture(), nickname: '坏昵称\n' });
    channel.fireInsert(null);
    expect(onMessage).toHaveBeenCalledExactlyOnceWith(messageFixture());
    expect(onMessage.mock.calls[0][0].body).toBe('67');
    unsubscribe();
  });

  it.each(['SUBSCRIBED', 'CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'] as const)(
    'maps %s to the required message status and Chinese detail',
    (eventStatus) => {
      const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
      const channel = makeChannel();
      database.channel.mockReturnValue(channel);
      const unsubscribe = createCloudTransport(CONFIG).subscribeMessages('lobby', vi.fn(), onStatus);
      channel.fireStatus(eventStatus);
      const expected = eventStatus === 'SUBSCRIBED' ? 'live' : 'offline';
      expect(onStatus).toHaveBeenLastCalledWith(expected, expect.stringMatching(/[\u3400-\u9fff]/u));
      unsubscribe();
    },
  );

  it('removes once and suppresses late message/status events without reporting cleanup failure', async () => {
    const onMessage = vi.fn<(message: ChatMessage) => void>();
    const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
    const channel = makeChannel();
    database.channel.mockReturnValue(channel);
    database.removeChannel.mockRejectedValue(new Error('unit-secret-during-cleanup'));
    const unsubscribe = createCloudTransport(CONFIG).subscribeMessages('lobby', onMessage, onStatus);
    channel.fireStatus('SUBSCRIBED');
    const callsAtCleanup = onStatus.mock.calls.length;

    expect(() => { unsubscribe(); unsubscribe(); }).not.toThrow();
    channel.fireInsert(messageFixture());
    channel.fireStatus('CLOSED');
    await flushPromises();
    expect(database.removeChannel).toHaveBeenCalledExactlyOnceWith(channel);
    expect(onMessage).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenCalledTimes(callsAtCleanup);
    expect(onStatus.mock.calls.some(([status]) => status === 'offline' || status === 'error')).toBe(false);
  });

  it('returns a harmless cleanup for invalid room slugs without opening a channel', () => {
    const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
    const unsubscribe = createCloudTransport(CONFIG).subscribeMessages('../invalid', vi.fn(), onStatus);
    expect(onStatus).toHaveBeenCalledExactlyOnceWith('error', expect.stringMatching(/房间标识/));
    expect(database.channel).not.toHaveBeenCalled();
    expect(() => unsubscribe()).not.toThrow();
    expect(database.removeChannel).not.toHaveBeenCalled();
  });
});

describe('Presence tracking, validation and cleanup', () => {
  it('uses an independent keyed channel, tracks after SUBSCRIBED and deduplicates valid members', async () => {
    const member = memberFixture(CLIENT_A, '  游客甲  ', '2026-12-30T14:00:00+08:00');
    const normalizedMember = memberFixture(CLIENT_A, '游客甲');
    const onPresence = vi.fn<(members: PresenceMember[]) => void>();
    const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
    const channel = makeChannel();
    database.channel.mockImplementation((topic, options) => {
      channel.topic = topic;
      channel.options = options;
      return channel;
    });

    const unsubscribe = createCloudTransport(CONFIG).trackPresence('lobby', member, onPresence, onStatus);
    await flushPromises();

    expect(database.channel).toHaveBeenCalledExactlyOnceWith(`presence:lobby`, {
      config: { presence: { key: CLIENT_A } },
    });
    expect(channel.topic).toBe('presence:lobby');
    expect(channel.on).toHaveBeenCalledWith('presence', { event: 'sync' }, expect.any(Function));
    expect(onStatus).toHaveBeenCalledExactlyOnceWith('connecting', '正在同步在线状态…');
    expect(channel.track).not.toHaveBeenCalled();
    channel.fireStatus('SUBSCRIBED');
    expect(channel.track).toHaveBeenCalledExactlyOnceWith(normalizedMember);
    await flushPromises();
    expect(onStatus).toHaveBeenLastCalledWith('live', '在线状态已连接。');

    const other = memberFixture(CLIENT_B, '游客乙', '2026-12-30T06:00:02.000Z');
    channel.presenceState.mockReturnValue({
      [CLIENT_A]: [
        { ...normalizedMember, online_at: '2026-12-30T06:00:01.000Z' },
        { ...normalizedMember, phx_ref: 'ignored-presence-reference' },
      ],
      [CLIENT_B]: [other],
      invalid: [
        memberFixture('bad-id'),
        memberFixture(CLIENT_A, '坏昵称\n'),
        memberFixture(CLIENT_A, '游客甲', 'not-a-time'),
        memberFixture(CLIENT_A, '😀'.repeat(19)),
        null,
      ],
    });
    channel.fireSync();
    expect(onPresence).toHaveBeenCalledExactlyOnceWith([normalizedMember, other]);
    expect(onPresence.mock.calls[0][0][0]).not.toHaveProperty('phx_ref');
    expect(onPresence.mock.calls[0][0].every((entry) => entry.online_at.endsWith('Z'))).toBe(true);

    const callsAtCleanup = onStatus.mock.calls.length;
    unsubscribe();
    unsubscribe();
    await flushPromises();
    expect(channel.untrack).toHaveBeenCalledTimes(1);
    expect(database.removeChannel).toHaveBeenCalledExactlyOnceWith(channel);
    expect(onStatus).toHaveBeenCalledTimes(callsAtCleanup);
    expect(onStatus.mock.calls.some(([status]) => status === 'offline' || status === 'error')).toBe(false);
  });

  it('cancels an in-flight track without late live/error/offline or presence callbacks', async () => {
    const pendingTrack = deferred<TrackResult>();
    const onPresence = vi.fn<(members: PresenceMember[]) => void>();
    const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
    const channel = makeChannel();
    channel.track.mockReturnValue(pendingTrack.promise);
    database.channel.mockReturnValue(channel);
    database.removeChannel.mockRejectedValue(new Error('unit-secret-cleanup-error'));
    const unsubscribe = createCloudTransport(CONFIG).trackPresence('lobby', memberFixture(), onPresence, onStatus);
    await flushPromises();
    channel.fireStatus('SUBSCRIBED');
    expect(channel.track).toHaveBeenCalledTimes(1);

    unsubscribe();
    await flushPromises();
    expect(channel.untrack).toHaveBeenCalledTimes(1);
    expect(database.removeChannel).toHaveBeenCalledExactlyOnceWith(channel);
    pendingTrack.reject(new Error('unit-secret-track-error'));
    await flushPromises();
    channel.fireStatus('SUBSCRIBED');
    channel.fireStatus('CLOSED');
    channel.fireSync();

    expect(onStatus.mock.calls).toEqual([['connecting', '正在同步在线状态…']]);
    expect(onPresence).not.toHaveBeenCalled();
  });

  it('waits for removal before recreating the same exact Presence topic in Strict Mode', async () => {
    const oldChannel = makeChannel('presence:lobby');
    const newChannel = makeChannel('presence:lobby');
    const pendingRemoval = deferred<RemoveResult>();
    database.channel.mockReturnValueOnce(oldChannel).mockReturnValueOnce(newChannel);
    database.removeChannel.mockReturnValueOnce(pendingRemoval.promise);
    const transport = createCloudTransport(CONFIG);
    const member = memberFixture();

    const stopOld = transport.trackPresence('lobby', member, vi.fn(), vi.fn());
    await flushPromises();
    stopOld();
    const stopNew = transport.trackPresence('lobby', member, vi.fn(), vi.fn());
    await flushPromises();

    expect(database.channel).toHaveBeenCalledTimes(1);
    expect(oldChannel.untrack).toHaveBeenCalledTimes(1);
    expect(database.removeChannel).toHaveBeenCalledExactlyOnceWith(oldChannel);
    pendingRemoval.resolve('ok');
    await flushPromises();
    expect(database.channel).toHaveBeenCalledTimes(2);

    oldChannel.fireStatus('SUBSCRIBED');
    oldChannel.fireSync();
    expect(oldChannel.track).not.toHaveBeenCalled();
    newChannel.fireStatus('SUBSCRIBED');
    expect(newChannel.track).toHaveBeenCalledExactlyOnceWith(member);
    stopNew();
    await flushPromises();
    expect(newChannel.untrack).toHaveBeenCalledTimes(1);
    expect(database.removeChannel).toHaveBeenLastCalledWith(newChannel);
  });

  it.each(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'] as const)(
    'maps Presence %s to offline without a message-channel status',
    async (eventStatus) => {
      const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
      const channel = makeChannel();
      database.channel.mockReturnValue(channel);
      const unsubscribe = createCloudTransport(CONFIG).trackPresence('lobby', memberFixture(), vi.fn(), onStatus);
      await flushPromises();
      channel.fireStatus(eventStatus);
      expect(onStatus).toHaveBeenLastCalledWith('offline', expect.stringMatching(/在线状态/));
      expect(database.from).not.toHaveBeenCalled();
      unsubscribe();
      await flushPromises();
    },
  );

  it.each(['error', 'reject'] as const)('reports a friendly Chinese error if track returns %s', async (failure) => {
    const channel = makeChannel();
    if (failure === 'error') channel.track.mockResolvedValue('error');
    else channel.track.mockRejectedValue(new Error('unit-secret-credential'));
    database.channel.mockReturnValue(channel);
    const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
    const unsubscribe = createCloudTransport(CONFIG).trackPresence('lobby', memberFixture(), vi.fn(), onStatus);
    await flushPromises();
    channel.fireStatus('SUBSCRIBED');
    await flushPromises();
    expect(onStatus).toHaveBeenLastCalledWith('error', expect.stringMatching(/[\u3400-\u9fff]/u));
    expect(onStatus.mock.calls.some(([status]) => status === 'live')).toBe(false);
    expect(JSON.stringify(onStatus.mock.calls)).not.toContain('unit-secret-credential');
    unsubscribe();
    await flushPromises();
  });

  it('does not resurrect live after the connection closes while track is pending', async () => {
    const pendingTrack = deferred<TrackResult>();
    const channel = makeChannel();
    channel.track.mockReturnValue(pendingTrack.promise);
    database.channel.mockReturnValue(channel);
    const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
    const unsubscribe = createCloudTransport(CONFIG).trackPresence('lobby', memberFixture(), vi.fn(), onStatus);
    await flushPromises();
    channel.fireStatus('SUBSCRIBED');
    channel.fireStatus('CLOSED');
    pendingTrack.resolve('ok');
    await flushPromises();
    expect(onStatus).toHaveBeenLastCalledWith('offline', expect.stringMatching(/在线状态/));
    expect(onStatus.mock.calls.some(([status]) => status === 'live')).toBe(false);
    unsubscribe();
    await flushPromises();
  });

  it('rejects malformed Presence members before opening any channel', () => {
    const onStatus = vi.fn<(status: ChatStatus, detail?: string) => void>();
    const unsubscribe = createCloudTransport(CONFIG).trackPresence(
      'lobby', memberFixture(CLIENT_A, '游客\n控制字符'), vi.fn(), onStatus,
    );
    expect(onStatus).toHaveBeenCalledExactlyOnceWith('error', expect.stringMatching(/[\u3400-\u9fff]/u));
    expect(database.channel).not.toHaveBeenCalled();
    expect(() => unsubscribe()).not.toThrow();
    expect(database.removeChannel).not.toHaveBeenCalled();
  });
});

describe('room list and idempotent creation', () => {
  it('loads only valid custom rooms and uses deterministic database ordering', async () => {
    const custom = roomFixture();
    query.result = {
      data: [custom, roomFixture('lobby'), roomFixture('night'), roomFixture('ideas'), { ...custom, slug: 'Bad-Slug' }],
      error: null,
    };
    const rooms = await createCloudTransport(CONFIG).loadRooms();
    expect(query.select).toHaveBeenCalledExactlyOnceWith(ROOM_COLUMNS);
    expect(query.order.mock.calls).toEqual([
      ['created_at', { ascending: true }],
      ['slug', { ascending: true }],
    ]);
    expect(rooms).toEqual([custom]);
  });

  it('returns an existing room without needing any UPDATE operation', async () => {
    const existing = roomFixture();
    query.result = { data: { ...existing, original_text: '不要返回' }, error: null };
    const result = await createCloudTransport(CONFIG).createRoom(existing);
    expect(result).toEqual(existing);
    expect(query.eq).toHaveBeenCalledExactlyOnceWith('slug', existing.slug);
    expect(query.maybeSingle).toHaveBeenCalledTimes(1);
    expect(query.insert).not.toHaveBeenCalled();
  });

  it('re-selects and returns the winning room after an INSERT unique conflict', async () => {
    const room = roomFixture();
    let reads = 0;
    database.from.mockImplementation((table) => {
      expect(table).toBe('rooms');
      reads += 1;
      if (reads === 1) return makeQuery({ data: null, error: null });
      if (reads === 2) return makeQuery({ data: null, error: { code: '23505', message: 'duplicate unit slug' } });
      return makeQuery({ data: room, error: null });
    });
    const result = await createCloudTransport(CONFIG).createRoom({ ...room, original_text: '绝不发送' } as unknown as RoomInfo);
    expect(result).toEqual(room);
    expect(database.from).toHaveBeenCalledTimes(3);
    const insertQuery = database.from.mock.results[1].value as MockQuery;
    expect(Object.keys(insertQuery.insert.mock.calls[0][0] as object).sort()).toEqual([
      'created_at', 'created_by', 'description', 'name', 'slug',
    ]);
    expect(JSON.stringify(insertQuery.insert.mock.calls)).not.toContain('绝不发送');
  });
});
