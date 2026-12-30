import {
  DEFAULT_NICKNAME,
  DEFAULT_ROOMS,
  isRoomSlug,
  isUuid,
  mergeMessages,
  normalizeDescription,
  normalizeNickname,
  normalizeRoomName,
  parseChatMessage,
  parseRoom,
  randomId,
} from './chat-core';
import type { ChatMessage, PresenceMember, RoomInfo } from './types';

const PREFIX = 'sixty-seven-chat:v1:';
const memory = new Map<string, string>();
// A successful empty read is authoritative. Only keys whose writes failed use memory.
// This prevents a closed tab's cached presence from resurrecting after another tab deletes it.
const memoryOnlyKeys = new Set<string>();

export const STORAGE_KEYS = {
  clientId: `${PREFIX}client-id`,
  nickname: `${PREFIX}nickname`,
  rooms: `${PREFIX}rooms`,
};

export const messageStorageKey = (roomSlug: string) => `${PREFIX}messages:${roomSlug}`;
export const messageEntryPrefix = (roomSlug: string) => `${PREFIX}message:${roomSlug}:`;
export const messageEntryKey = (roomSlug: string, id: string) => `${messageEntryPrefix(roomSlug)}${id}`;
export const presenceStoragePrefix = (roomSlug: string) => `${PREFIX}presence:${roomSlug}:`;

export function getStoredJson(key: string): unknown {
  try {
    const value = window.localStorage.getItem(key);
    if (value !== null) {
      const parsed = JSON.parse(value) as unknown;
      memory.set(key, value);
      return parsed;
    }
    if (!memoryOnlyKeys.has(key)) return null;
  } catch { /* Private browsing can make storage unavailable. */ }
  const fallback = memory.get(key);
  if (!fallback) return null;
  try { return JSON.parse(fallback) as unknown; } catch { return null; }
}

export function setStoredJson(key: string, value: unknown): void {
  const serialized = JSON.stringify(value);
  memory.set(key, serialized);
  try {
    window.localStorage.setItem(key, serialized);
    memoryOnlyKeys.delete(key);
  } catch { memoryOnlyKeys.add(key); }
}

export function removeStoredValue(key: string): void {
  memory.delete(key);
  memoryOnlyKeys.delete(key);
  try { window.localStorage.removeItem(key); } catch { /* Storage is optional. */ }
}

function storageKeysWithPrefix(prefix: string): Set<string> {
  const keys = new Set([...memory.keys()].filter((key) => key.startsWith(prefix)));
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key?.startsWith(prefix)) keys.add(key);
    }
  } catch { /* Keep the in-memory presence working. */ }
  return keys;
}

export function getOrCreateClientId(): string {
  const stored = getStoredJson(STORAGE_KEYS.clientId);
  if (isUuid(stored)) return stored;
  const id = randomId();
  setStoredJson(STORAGE_KEYS.clientId, id);
  return id;
}

export function getTabId(): string {
  try {
    const stored = window.sessionStorage.getItem(`${PREFIX}tab-id`);
    if (isUuid(stored)) return stored;
    const id = randomId();
    window.sessionStorage.setItem(`${PREFIX}tab-id`, id);
    return id;
  } catch { return randomId(); }
}

export function getSavedNickname(): string {
  return normalizeNickname(getStoredJson(STORAGE_KEYS.nickname));
}

export function saveNickname(nickname: string): void {
  setStoredJson(STORAGE_KEYS.nickname, normalizeNickname(nickname));
}

export function getCustomRooms(): RoomInfo[] {
  const stored = getStoredJson(STORAGE_KEYS.rooms);
  if (!Array.isArray(stored)) return [];
  return stored
    .map(parseRoom)
    .filter((room): room is RoomInfo => room !== null && !DEFAULT_ROOMS.some((defaultRoom) => defaultRoom.slug === room.slug))
    .slice(0, 30);
}

export function saveCustomRooms(rooms: RoomInfo[]): void {
  setStoredJson(STORAGE_KEYS.rooms, rooms.filter((room) => room.isCustom).map(parseRoom).filter(Boolean).slice(0, 30));
}

export function getLocalMessages(roomSlug: string): ChatMessage[] {
  if (!isRoomSlug(roomSlug)) return [];
  const legacy = getStoredJson(messageStorageKey(roomSlug));
  const stored = Array.isArray(legacy) ? [...legacy] : [];
  // Each insert has an immutable, unique key. Concurrent tabs cannot overwrite each other's insert.
  for (const key of storageKeysWithPrefix(messageEntryPrefix(roomSlug))) {
    const value = getStoredJson(key);
    if (value !== null) stored.push(value);
  }
  const messages = stored
    .map(parseChatMessage)
    .filter((message): message is ChatMessage => message !== null && message.room_slug === roomSlug && !message.is_demo);
  return mergeMessages([], messages, 100);
}

function appendBoundedLocalMessage(valid: ChatMessage): ChatMessage {
  setStoredJson(messageEntryKey(valid.room_slug, valid.id), valid);
  const messages = mergeMessages(getLocalMessages(valid.room_slug), [valid], 100);
  const keep = new Set(messages.map((item) => item.id));
  for (const key of storageKeysWithPrefix(messageEntryPrefix(valid.room_slug))) {
    const item = parseChatMessage(getStoredJson(key));
    if (!item || !keep.has(item.id)) removeStoredValue(key);
  }
  setStoredJson(messageStorageKey(valid.room_slug), messages);
  return valid;
}

/** Only the validated constant 67 is stored. The input text is never an argument here. */
export async function appendLocalMessage(message: ChatMessage): Promise<ChatMessage> {
  const valid = parseChatMessage(message);
  if (!valid || valid.is_demo) throw new Error('这条消息没有通过检查。');
  if (typeof navigator !== 'undefined' && navigator.locks) {
    try {
      return await navigator.locks.request(`67-chat:messages:${valid.room_slug}`, () => appendBoundedLocalMessage(valid));
    } catch { /* Embedded pages may disallow Web Locks; use the bounded fallback. */ }
  }
  // Older browsers without Web Locks keep immutable inserts, with a bounded recent journal.
  // This avoids lost inserts during simultaneous sends without growing storage forever.
  setStoredJson(messageEntryKey(valid.room_slug, valid.id), valid);
  const entries = [...storageKeysWithPrefix(messageEntryPrefix(valid.room_slug))]
    .map((key) => ({ key, message: parseChatMessage(getStoredJson(key)) }))
    .sort((left, right) => Date.parse(right.message?.created_at ?? '') - Date.parse(left.message?.created_at ?? ''));
  const keep = new Set(entries.filter((entry) => entry.message !== null && entry.message.room_slug === valid.room_slug).slice(0, 200).map((entry) => entry.message!.id));
  for (const entry of entries) {
    if (!entry.message || entry.message.room_slug !== valid.room_slug || !keep.has(entry.message.id)) removeStoredValue(entry.key);
  }
  setStoredJson(messageStorageKey(valid.room_slug), getLocalMessages(valid.room_slug));
  return valid;
}

export function savePresence(roomSlug: string, member: PresenceMember): void {
  setStoredJson(`${presenceStoragePrefix(roomSlug)}${member.client_id}`, member);
}

export function removePresence(roomSlug: string, clientId: string): void {
  removeStoredValue(`${presenceStoragePrefix(roomSlug)}${clientId}`);
}

/** In demo mode, presence means actual open tabs in this browser, not invented online users. */
export function getLocalPresence(roomSlug: string, now = Date.now()): PresenceMember[] {
  const members = new Map<string, PresenceMember>();
  const prefix = presenceStoragePrefix(roomSlug);
  for (const key of storageKeysWithPrefix(prefix)) {
    const value = getStoredJson(key);
    if (!value || typeof value !== 'object') continue;
    const row = value as Record<string, unknown>;
    if (!isUuid(row.client_id) || typeof row.online_at !== 'string') continue;
    const timestamp = Date.parse(row.online_at);
    if (!Number.isFinite(timestamp) || now - timestamp > 45_000 || timestamp > now + 5_000) continue;
    members.set(row.client_id, {
      client_id: row.client_id,
      nickname: normalizeNickname(row.nickname),
      online_at: new Date(timestamp).toISOString(),
    });
  }
  return [...members.values()];
}

export function getInitialRoom(locationHref: string): { slug: string; room: RoomInfo | null } {
  try {
    const url = new URL(locationHref);
    const requestedSlug = url.searchParams.get('room');
    const slug = isRoomSlug(requestedSlug) ? requestedSlug : 'lobby';
    const defaultRoom = DEFAULT_ROOMS.find((room) => room.slug === slug);
    if (defaultRoom) return { slug, room: defaultRoom };
    const name = url.searchParams.get('name')?.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 24) || '共享房间';
    return { slug, room: { slug, name, description: '', isCustom: true } };
  } catch { return { slug: 'lobby', room: null }; }
}

export function createCustomRoom(name: string, description: string, clientId: string, slug = `room-${randomId().slice(0, 8)}`): RoomInfo {
  if (!isRoomSlug(slug)) throw new Error('房间地址无效。');
  return {
    slug,
    name: normalizeRoomName(name),
    description: normalizeDescription(description),
    isCustom: true,
    created_by: clientId,
    created_at: new Date().toISOString(),
  };
}

export const FALLBACK_NICKNAME = DEFAULT_NICKNAME;
