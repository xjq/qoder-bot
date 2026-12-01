export type Id = string;
export interface Avatar { shape: string; color: string }
export interface BotGroup { id: Id; name: string }
export interface Bot { id: Id; name: string; avatar: Avatar; group: BotGroup | null }
export interface Message {
  id: Id;
  sessionId: Id;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string | null;
  streaming?: boolean;
  interrupted?: boolean;
}