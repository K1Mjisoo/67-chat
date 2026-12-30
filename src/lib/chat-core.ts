import type { ChatMessage, MessageBody, RoomInfo } from './types';

export const MESSAGE_BODY: MessageBody = '67';
export const DEFAULT_NICKNAME = '六号旅人';
export const ANONYMOUS_NICKNAME = '匿名旅人';
export const ROOM_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const DEFAULT_ROOMS: RoomInfo[] = [
  { slug: 'lobby', name: '大厅', description: '所有话题，都能在这里找到 67。', isCustom: false },
  { slug: 'night', name: '深夜电台', description: '睡不着的人，说出来的也是 67。', isCustom: false },
  { slug: 'ideas', name: '脑洞广场', description: '奇怪的念头，统一的暗号。', isCustom: false },
];

export function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const value = Math.floor(Math.random() * 16);
    return (character === 'x' ? value : (value & 0x3) | 0x8).toString(16);
  });
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function isRoomSlug(value: unknown): value is string {
  return typeof value === 'string' && ROOM_SLUG_PATTERN.test(value);
}

function cleanText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/\s+/g, ' ').trim();
}

export function limitText(value: string, maxLength: number): string {
  return Array.from(value).slice(0, maxLength).join('');
}

export function normalizeNickname(value: unknown, fallback = DEFAULT_NICKNAME): string {
  if (typeof value !== 'string') return fallback;
  return limitText(cleanText(value), 18) || fallback;
}

export function normalizeRoomName(value: unknown): string {
  return typeof value === 'string' ? limitText(cleanText(value), 24) : '';
}

export function normalizeDescription(value: unknown): string {
  return typeof value === 'string' ? limitText(cleanText(value), 80) : '';
}

/** The only conversion boundary: the draft itself never leaves the composer. */
export function convertDraft(draft: string): MessageBody | null {
  return draft.trim().length > 0 ? MESSAGE_BODY : null;
}

export function makeMessage(options: {
  roomSlug: string;
  nickname: string;
  clientId: string;
  anonymous?: boolean;
  now?: Date;
}): ChatMessage {
  if (!isRoomSlug(options.roomSlug)) throw new Error('房间地址无效。');
  return {
    id: randomId(),
    room_slug: options.roomSlug,
    nickname: options.anonymous ? ANONYMOUS_NICKNAME : normalizeNickname(options.nickname),
    body: MESSAGE_BODY,
    client_id: options.clientId,
    created_at: (options.now ?? new Date()).toISOString(),
  };
}

export function parseChatMessage(value: unknown): ChatMessage | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (
    !isUuid(row.id) ||
    !isUuid(row.client_id) ||
    !isRoomSlug(row.room_slug) ||
    row.body !== MESSAGE_BODY ||
    typeof row.nickname !== 'string' ||
    !row.nickname.trim() ||
    typeof row.created_at !== 'string' ||
    !Number.isFinite(Date.parse(row.created_at))
  ) return null;

  return {
    id: row.id,
    room_slug: row.room_slug,
    nickname: normalizeNickname(row.nickname),
    body: MESSAGE_BODY,
    client_id: row.client_id,
    created_at: new Date(row.created_at).toISOString(),
    ...(row.is_demo === true ? { is_demo: true } : {}),
  };
}

export function parseRoom(value: unknown): RoomInfo | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (!isRoomSlug(row.slug)) return null;
  const name = normalizeRoomName(row.name);
  if (!name) return null;
  return {
    slug: row.slug,
    name,
    description: normalizeDescription(row.description),
    isCustom: true,
    ...(typeof row.created_at === 'string' && Number.isFinite(Date.parse(row.created_at)) ? { created_at: row.created_at } : {}),
    ...(isUuid(row.created_by) ? { created_by: row.created_by } : {}),
  };
}

/** Deduplicate realtime inserts and initial history without depending on event order. */
export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[], limit = 80): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const item of [...current, ...incoming]) byId.set(item.id, item);
  return [...byId.values()]
    .sort((left, right) => Date.parse(left.created_at) - Date.parse(right.created_at) || left.id.localeCompare(right.id))
    .slice(-Math.max(1, limit));
}

export function mergeRooms(current: RoomInfo[], incoming: RoomInfo[]): RoomInfo[] {
  const bySlug = new Map<string, RoomInfo>();
  for (const room of [...current, ...incoming]) bySlug.set(room.slug, room);
  return [...bySlug.values()];
}

export function formatMessageTime(timestamp: string): string {
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(timestamp));
}

export function formatDay(timestamp: string, now = new Date()): string {
  const date = new Date(timestamp);
  if (date.toDateString() === now.toDateString()) return '今天';
  return new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(date);
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') return error.message;
  return '出了点小问题，请稍后再试。';
}

/** Sharing removes unrelated query parameters and URL fragments before copying. */
export function getShareUrl(locationHref: string, room: RoomInfo): string {
  const url = new URL(locationHref);
  url.search = '';
  url.hash = '';
  if (room.slug !== 'lobby') {
    url.searchParams.set('room', room.slug);
    if (room.isCustom) url.searchParams.set('name', room.name);
  }
  return url.toString();
}
