export type MessageBody = '67';

export interface ChatMessage {
  id: string;
  room_slug: string;
  nickname: string;
  body: MessageBody;
  client_id: string;
  created_at: string;
  is_demo?: boolean;
}

export interface RoomInfo {
  slug: string;
  name: string;
  description: string;
  isCustom?: boolean;
  created_at?: string;
  created_by?: string;
}

export type ChatStatus = 'demo' | 'connecting' | 'live' | 'offline' | 'error';

export interface PresenceMember {
  client_id: string;
  nickname: string;
  online_at: string;
}

export interface CloudConfig {
  url: string;
  anonKey: string;
}

export interface ChatTransport {
  mode: 'demo' | 'cloud';
  loadMessages(roomSlug: string): Promise<ChatMessage[]>;
  subscribeMessages(
    roomSlug: string,
    onMessage: (message: ChatMessage) => void,
    onStatus: (status: ChatStatus, detail?: string) => void,
  ): () => void;
  sendMessage(message: ChatMessage): Promise<ChatMessage>;
  loadRooms(): Promise<RoomInfo[]>;
  createRoom(room: RoomInfo): Promise<RoomInfo>;
  subscribeRooms(
    onRoom: (room: RoomInfo) => void,
    onStatus?: (status: ChatStatus, detail?: string) => void,
  ): () => void;
  trackPresence(
    roomSlug: string,
    member: PresenceMember,
    onPresence: (members: PresenceMember[]) => void,
    onStatus: (status: ChatStatus, detail?: string) => void,
  ): () => void;
}
