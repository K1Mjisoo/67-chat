import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeMessage, randomId } from '../../src/lib/chat-core';
import type { ChatMessage } from '../../src/lib/types';
import {
  appendLocalMessage, createCustomRoom, getCustomRooms, getInitialRoom, getLocalMessages, messageEntryKey,
  getLocalPresence, getOrCreateClientId, getSavedNickname, getTabId, messageStorageKey,
  removePresence, removeStoredValue, saveNickname, savePresence, setStoredJson, getStoredJson,
} from '../../src/lib/storage';

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

let storage: MemoryStorage;
const clientId = '11111111-1111-4111-8111-111111111111';
const roomSlug = 'unit-room';

beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal('window', { localStorage: storage, sessionStorage: storage });
  storage.clear();
  for (const key of ['sixty-seven-chat:v1:client-id', 'sixty-seven-chat:v1:nickname', 'sixty-seven-chat:v1:rooms', messageStorageKey(roomSlug)]) removeStoredValue(key);
  // Successful empty reads are authoritative, so cleared storage cannot resurrect cached data.
  removePresence(roomSlug, clientId);
});

afterEach(() => vi.unstubAllGlobals());

describe('local demo persistence', () => {
  it('stores only 67 messages, never an original draft', async () => {
    const message = makeMessage({ roomSlug, nickname: '游客', clientId });
    await appendLocalMessage(message);
    expect(getLocalMessages(roomSlug)).toEqual([message]);
    expect(storage.getItem(messageStorageKey(roomSlug))).not.toContain('原文');
    expect(storage.getItem(messageStorageKey(roomSlug))).toContain('"body":"67"');
  });

  it('rejects non-67 messages before persistence', async () => {
    const invalid = { ...makeMessage({ roomSlug, nickname: '游客', clientId }), body: '秘密原文' } as unknown as ReturnType<typeof makeMessage>;
    await expect(appendLocalMessage(invalid)).rejects.toThrow();
    expect(getLocalMessages(roomSlug)).toEqual([]);
    expect(storage.getItem(messageStorageKey(roomSlug))).toBeNull();
  });

  it('recovers both unique inserts even if the compatibility index is stale', async () => {
    const first = makeMessage({ roomSlug, nickname: '甲', clientId });
    const second = makeMessage({ roomSlug, nickname: '乙', clientId });
    await appendLocalMessage(first);
    setStoredJson(messageStorageKey(roomSlug), [first]);
    setStoredJson(messageEntryKey(roomSlug, second.id), second);
    expect(getLocalMessages(roomSlug).map((message) => message.id).sort()).toEqual([first.id, second.id].sort());
  });

  it('bounds both the journal and display history when Web Locks is available', async () => {
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, callback: () => ChatMessage) => callback() } });
    for (let index = 0; index < 110; index += 1) {
      await appendLocalMessage(makeMessage({ roomSlug, nickname: '游客', clientId, now: new Date(Date.now() + index) }));
    }
    expect(getLocalMessages(roomSlug)).toHaveLength(100);
    const journalKeys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key) => key?.startsWith(`sixty-seven-chat:v1:message:${roomSlug}:`));
    expect(journalKeys).toHaveLength(100);
  });

  it('keeps browser identity and nickname consistent', () => {
    const id = getOrCreateClientId();
    expect(getOrCreateClientId()).toBe(id);
    expect(getTabId()).toBe(getTabId());
    saveNickname('  今天也很67  ');
    expect(getSavedNickname()).toBe('今天也很67');
  });

  it('preserves up to 24 Unicode room-name characters', () => {
    const room = createCustomRoom('茶'.repeat(30), '说点什么吧', clientId);
    expect(room.name).toBe('茶'.repeat(24));
    expect(room.created_by).toBe(clientId);
    expect(room.isCustom).toBe(true);
  });

  it('does not persist demo examples as user messages', async () => {
    const example = { ...makeMessage({ roomSlug, nickname: '示例', clientId }), is_demo: true };
    await expect(appendLocalMessage(example)).rejects.toThrow();
    expect(getLocalMessages(roomSlug)).toEqual([]);
  });
});

describe('actual local-tab presence', () => {
  it('starts empty rather than inventing online users', () => {
    expect(getLocalPresence(roomSlug)).toEqual([]);
  });

  it('counts a live presence entry, then removes it on leave', () => {
    const member = { client_id: clientId, nickname: '游客', online_at: new Date().toISOString() };
    savePresence(roomSlug, member);
    expect(getLocalPresence(roomSlug)).toEqual([member]);
    removePresence(roomSlug, clientId);
    expect(getLocalPresence(roomSlug)).toEqual([]);
  });

  it('expires stale tabs instead of showing them online forever', () => {
    const now = Date.now();
    savePresence(roomSlug, { client_id: clientId, nickname: '游客', online_at: new Date(now - 60_000).toISOString() });
    expect(getLocalPresence(roomSlug, now)).toEqual([]);
  });

  it('does not resurrect another tab when its storage key was removed', () => {
    savePresence(roomSlug, { client_id: clientId, nickname: '游客', online_at: new Date().toISOString() });
    storage.removeItem(`sixty-seven-chat:v1:presence:${roomSlug}:${clientId}`);
    expect(getLocalPresence(roomSlug)).toEqual([]);
  });
});

describe('room links and private browsing fallback', () => {
  it('recognizes built-in rooms', () => {
    expect(getInitialRoom('https://example.com/?room=night&name=ignored')).toEqual({ slug: 'night', room: { slug: 'night', name: '深夜电台', description: '睡不着的人，说出来的也是 67。', isCustom: false } });
  });

  it('sanitizes custom room links and defaults invalid slugs to lobby', () => {
    expect(getInitialRoom('https://example.com/?room=room-abc12345&name=' + '茶'.repeat(30)).room?.name).toBe('茶'.repeat(24));
    expect(getInitialRoom('https://example.com/?room=../secret').slug).toBe('lobby');
  });

  it('keeps an in-memory fallback if browser storage throws', () => {
    vi.stubGlobal('window', {
      get localStorage() { throw new Error('unavailable'); },
      get sessionStorage() { throw new Error('unavailable'); },
    });
    const key = `unit-fallback:${randomId()}`;
    setStoredJson(key, { body: '67' });
    expect(getStoredJson(key)).toEqual({ body: '67' });
    expect(getOrCreateClientId()).toBe(getOrCreateClientId());
  });

  it('ignores malformed saved custom rooms', () => {
    storage.setItem('sixty-seven-chat:v1:rooms', JSON.stringify([{ slug: '../bad', name: '错误' }, { slug: 'lobby', name: '覆盖大厅' }]));
    expect(getCustomRooms()).toEqual([]);
  });
});
