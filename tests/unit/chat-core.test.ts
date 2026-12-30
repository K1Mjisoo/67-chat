import { describe, expect, it } from 'vitest';
import {
  ANONYMOUS_NICKNAME, convertDraft, getShareUrl, isRoomSlug, isUuid, makeMessage,
  mergeMessages, mergeRooms, normalizeNickname, normalizeRoomName, parseChatMessage, randomId,
} from '../../src/lib/chat-core';
import type { ChatMessage, RoomInfo } from '../../src/lib/types';

const clientId = '11111111-1111-4111-8111-111111111111';
const now = new Date('2026-12-30T06:00:00.000Z');

describe('67 conversion and privacy boundary', () => {
  it.each(['你好世界', '秘密原文', '<script>alert(1)</script>', '🌙\n你好', '666', ' 67 ', 'a'.repeat(1200)])('turns any nonempty draft into exactly 67', (draft) => {
    expect(convertDraft(draft)).toBe('67');
  });

  it.each(['', '   ', '\n\t\r'])('does not turn an empty draft into a message', (draft) => {
    expect(convertDraft(draft)).toBeNull();
  });

  it('creates a whitelist-only message without any original input', () => {
    const message = makeMessage({ roomSlug: 'lobby', nickname: '薄荷巧克力', clientId, now });
    expect(Object.keys(message).sort()).toEqual(['body', 'client_id', 'created_at', 'id', 'nickname', 'room_slug']);
    expect(message.body).toBe('67');
    expect(message.created_at).toBe(now.toISOString());
    expect(JSON.stringify(message)).not.toContain('原文');
    expect(isUuid(message.id)).toBe(true);
  });

  it('uses a neutral nickname when anonymous', () => {
    expect(makeMessage({ roomSlug: 'lobby', nickname: '真实姓名', clientId, anonymous: true }).nickname).toBe(ANONYMOUS_NICKNAME);
  });

  it('never copies extra fields from an untrusted database row', () => {
    const message = makeMessage({ roomSlug: 'lobby', nickname: '游客', clientId, now });
    const parsed = parseChatMessage({ ...message, original_text: '不应出现的原文', is_demo: false });
    expect(parsed).toEqual(message);
    expect(parsed).not.toHaveProperty('original_text');
    expect(parsed).not.toHaveProperty('is_demo');
  });
});

describe('input and database row validation', () => {
  it('normalizes whitespace and controls in nicknames', () => {
    expect(normalizeNickname('  游客\u0000 07\n ')).toBe('游客 07');
    expect(normalizeNickname('   ')).toBe('六号旅人');
    expect(normalizeNickname(null)).toBe('六号旅人');
  });

  it('limits names by Unicode code points, not broken surrogate pairs', () => {
    expect(normalizeNickname('😀'.repeat(25))).toBe('😀'.repeat(18));
    expect(normalizeRoomName('茶'.repeat(30))).toBe('茶'.repeat(24));
  });

  it.each(['lobby', 'night', 'room-a1b2c3d4'])('accepts a valid room slug: %s', (slug) => expect(isRoomSlug(slug)).toBe(true));
  it.each(['../private', 'Lobby', 'a b', '', 'room/other', '-room', 'a'.repeat(33), null])('rejects an invalid room slug: %s', (slug) => expect(isRoomSlug(slug)).toBe(false));

  it('rejects non-67 bodies, bad ids and invalid timestamps', () => {
    const valid = makeMessage({ roomSlug: 'lobby', nickname: '游客', clientId, now });
    expect(parseChatMessage({ ...valid, body: '666' })).toBeNull();
    expect(parseChatMessage({ ...valid, body: '67 ' })).toBeNull();
    expect(parseChatMessage({ ...valid, client_id: 'fake' })).toBeNull();
    expect(parseChatMessage({ ...valid, room_slug: '../secret' })).toBeNull();
    expect(parseChatMessage({ ...valid, created_at: 'yesterday' })).toBeNull();
    expect(parseChatMessage(null)).toBeNull();
  });

  it('generates unique UUIDs', () => {
    const ids = Array.from({ length: 100 }, randomId);
    expect(new Set(ids).size).toBe(100);
    ids.forEach((id) => expect(isUuid(id)).toBe(true));
  });
});

describe('history and room merging', () => {
  const message = (id: number, seconds: number): ChatMessage => ({
    id: `11111111-1111-4111-8111-${String(id).padStart(12, '0')}`,
    room_slug: 'lobby', nickname: '游客', body: '67', client_id: clientId,
    created_at: new Date(now.getTime() + seconds * 1000).toISOString(),
  });

  it('deduplicates realtime/history events and sorts chronologically', () => {
    const first = message(1, 0);
    const second = message(2, 1);
    const third = message(3, 2);
    expect(mergeMessages([third, first], [second, first])).toEqual([first, second, third]);
  });

  it('keeps the most recent messages within a bounded history', () => {
    const result = mergeMessages([], [message(4, 3), message(1, 0), message(3, 2), message(2, 1)], 2);
    expect(result.map((item) => item.id)).toEqual([message(3, 2).id, message(4, 3).id]);
  });

  it('merges rooms without duplicate slugs', () => {
    const room: RoomInfo = { slug: 'room-abc12345', name: '摸鱼', description: '', isCustom: true };
    expect(mergeRooms([room], [{ ...room, description: '同一房间' }])).toEqual([{ ...room, description: '同一房间' }]);
  });
});

describe('safe invitation URLs', () => {
  it('removes unrelated parameters and sensitive URL fragments', () => {
    expect(getShareUrl('https://example.com/chat/?token=secret#private', { slug: 'lobby', name: '大厅', description: '' })).toBe('https://example.com/chat/');
  });

  it('includes a custom room and its display name without existing secrets', () => {
    const url = new URL(getShareUrl('https://example.com/chat/?token=secret#private', { slug: 'room-abc12345', name: '摸鱼大厅', description: '', isCustom: true }));
    expect(url.searchParams.get('room')).toBe('room-abc12345');
    expect(url.searchParams.get('name')).toBe('摸鱼大厅');
    expect(url.searchParams.has('token')).toBe(false);
    expect(url.hash).toBe('');
    expect(url.pathname).toBe('/chat/');
  });
});
