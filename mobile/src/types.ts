export type Id = string;
export interface Avatar { shape: string; color: string }
export interface BotGroup { id: Id; name: string }
export interface Bot {
  id: Id; name: string; avatar: Avatar; group: BotGroup | null;
  // Issue #136: a group Bot's mark is the collage of its members' avatars (server/group-avatar.mjs).
  kind?: 'chat' | 'group';
  members?: readonly { botId: Id; name: string | null; avatar: Avatar | null; state?: 'active' | 'archived' | 'unknown' }[];
}
export interface MessageImage { mediaType: string | null; sizeBytes: number | null; data: string | null }
export interface MessageSpeaker { botId: Id | null; name: string; avatar: Avatar | null; archived: boolean }
// Issue #148: origin of a relayed user turn, absent on older caches.
export interface MessageSender { kind: 'bot'; botId: Id; name: string; avatar: Avatar | null; archived: boolean }
export interface Message {
  id: Id;
  sessionId: Id;
  role: 'user' | 'assistant';
  text: string;
  images?: readonly MessageImage[];
  createdAt: string | null;
  speaker?: MessageSpeaker | null;
  sender?: MessageSender | null;
  streaming?: boolean;
  interrupted?: boolean;
}