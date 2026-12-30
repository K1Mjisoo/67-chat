import { isUuid, mergeRooms, normalizeNickname, parseChatMessage, parseRoom } from './chat-core';
import {
  appendLocalMessage,
  getCustomRooms,
  getLocalMessages,
  messageEntryPrefix,
  getLocalPresence,
  messageStorageKey,
  presenceStoragePrefix,
  removePresence,
  saveCustomRooms,
  savePresence,
} from './storage';
import type { ChatMessage, ChatTransport, PresenceMember } from './types';

export const DEMO_NOTICE = '本地预览：消息仅在当前浏览器内，不会同步到其他设备。';

export function buildDemoMessages(roomSlug: string, now = new Date()): ChatMessage[] {
  const examples = roomSlug === 'night'
    ? [
        ['晚风来信', 'aaaa1111-1111-4111-8111-111111111111', 16],
        ['还没睡的鱼', 'aaaa2222-2222-4222-8222-222222222222', 11],
        ['月亮不打烊', 'aaaa3333-3333-4333-8333-333333333333', 6],
      ]
    : roomSlug === 'ideas'
      ? [
          ['一颗奇思妙想', 'bbbb1111-1111-4111-8111-111111111111', 18],
          ['路过的云', 'bbbb2222-2222-4222-8222-222222222222', 13],
          ['灵感收集员', 'bbbb3333-3333-4333-8333-333333333333', 8],
        ]
      : [
          ['薄荷巧克力', 'cccc1111-1111-4111-8111-111111111111', 21],
          ['路过的风', 'cccc2222-2222-4222-8222-222222222222', 16],
          ['六号居民', 'cccc3333-3333-4333-8333-333333333333', 12],
          ['今天也很 67', 'cccc4444-4444-4444-8444-444444444444', 7],
        ];
  return examples.map(([nickname, clientId, minutes], index) => ({
    id: `dddd${String(index + 1).padStart(4, '0')}-dddd-4ddd-8ddd-${String(index + 1).padStart(12, '0')}`,
    room_slug: roomSlug,
    nickname: String(nickname),
    body: '67',
    client_id: String(clientId),
    created_at: new Date(now.getTime() - Number(minutes) * 60_000).toISOString(),
    is_demo: true,
  }));
}

function createChannel(topic: string): BroadcastChannel | null {
  try { return typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(topic) : null; } catch { return null; }
}

function broadcast(topic: string, data: unknown): void {
  const channel = createChannel(topic);
  if (!channel) return;
  channel.postMessage(data);
  channel.close();
}

export function createDemoTransport(clientId: string): ChatTransport {
  return {
    mode: 'demo',

    async loadMessages(roomSlug) {
      return getLocalMessages(roomSlug);
    },

    subscribeMessages(roomSlug, onMessage, onStatus) {
      const topic = `67-chat:messages:${roomSlug}`;
      const channel = createChannel(topic);
      const seen = new Set<string>();
      const receive = (value: unknown) => {
        const message = parseChatMessage(value);
        if (!message || message.room_slug !== roomSlug || message.is_demo || seen.has(message.id)) return;
        seen.add(message.id);
        onMessage(message);
      };
      const onBroadcast = (event: MessageEvent) => receive(event.data);
      const onStorage = (event: StorageEvent) => {
        if (event.key !== messageStorageKey(roomSlug) && !event.key?.startsWith(messageEntryPrefix(roomSlug))) return;
        getLocalMessages(roomSlug).forEach(receive);
      };
      channel?.addEventListener('message', onBroadcast);
      window.addEventListener('storage', onStorage);
      onStatus('demo', DEMO_NOTICE);
      return () => {
        channel?.removeEventListener('message', onBroadcast);
        channel?.close();
        window.removeEventListener('storage', onStorage);
      };
    },

    async sendMessage(message) {
      const sent = await appendLocalMessage(message);
      broadcast(`67-chat:messages:${sent.room_slug}`, sent);
      return sent;
    },

    async loadRooms() {
      return getCustomRooms();
    },

    async createRoom(room) {
      const valid = parseRoom({ ...room, created_by: room.created_by || clientId });
      if (!valid) throw new Error('房间名称需要有 1–24 个字符。');
      saveCustomRooms(mergeRooms(getCustomRooms(), [valid]));
      broadcast('67-chat:rooms', valid);
      return valid;
    },

    subscribeRooms(onRoom) {
      const channel = createChannel('67-chat:rooms');
      const receive = (value: unknown) => {
        const room = parseRoom(value);
        if (room) onRoom(room);
      };
      const onBroadcast = (event: MessageEvent) => receive(event.data);
      const onStorage = (event: StorageEvent) => {
        if (event.key === 'sixty-seven-chat:v1:rooms') getCustomRooms().forEach(receive);
      };
      channel?.addEventListener('message', onBroadcast);
      window.addEventListener('storage', onStorage);
      return () => {
        channel?.removeEventListener('message', onBroadcast);
        channel?.close();
        window.removeEventListener('storage', onStorage);
      };
    },

    trackPresence(roomSlug, member, onPresence, onStatus) {
      if (!isUuid(member.client_id)) throw new Error('本机在线身份无效。');
      const ownMember: PresenceMember = {
        client_id: member.client_id,
        nickname: normalizeNickname(member.nickname),
        online_at: new Date().toISOString(),
      };
      const prefix = presenceStoragePrefix(roomSlug);
      const topic = `67-chat:presence:${roomSlug}`;
      const refresh = () => onPresence(getLocalPresence(roomSlug));
      const heartbeat = () => {
        savePresence(roomSlug, { ...ownMember, online_at: new Date().toISOString() });
        refresh();
        broadcast(topic, { type: 'presence-changed' });
      };
      const cleanup = () => {
        removePresence(roomSlug, ownMember.client_id);
        broadcast(topic, { type: 'presence-changed' });
      };
      const channel = createChannel(topic);
      const onStorage = (event: StorageEvent) => { if (event.key?.startsWith(prefix)) refresh(); };
      channel?.addEventListener('message', refresh);
      window.addEventListener('storage', onStorage);
      window.addEventListener('beforeunload', cleanup);
      onStatus('demo', DEMO_NOTICE);
      heartbeat();
      const timer = window.setInterval(heartbeat, 10_000);
      return () => {
        window.clearInterval(timer);
        channel?.removeEventListener('message', refresh);
        channel?.close();
        window.removeEventListener('storage', onStorage);
        window.removeEventListener('beforeunload', cleanup);
        cleanup();
      };
    },
  };
}
