export type Id = string;
export interface Avatar { shape: string; color: string }
export interface Bot { id: Id; name: string; avatar: Avatar }
export interface Message {
  id: Id;
  sessionId: Id;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  streaming?: boolean;
}
