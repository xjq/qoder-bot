export type Id = string;
export interface Avatar { shape: string; color: string }
export interface BotGroup { id: Id; name: string }
export interface Bot { id: Id; name: string; avatar: Avatar; group: BotGroup | null }
export interface MessageSpeaker { botId: Id | null; name: string; avatar: Avatar | null; archived: boolean }
export interface Message {
  id: Id;
  sessionId: Id;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string | null;
  speaker?: MessageSpeaker | null;
  streaming?: boolean;
  interrupted?: boolean;
}