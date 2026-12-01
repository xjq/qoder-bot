export interface Avatar { shape: string; color: string }
export interface BotGroup { id: string; name: string }
export interface Bot { id: string; name: string; avatar: Avatar; group: BotGroup | null; welcomeEnabled?: boolean }
export interface Welcome { status: 'pending' | 'unknown' | 'sent'; messageId: string | null }
export interface Session {
  id: string;
  botId: string;
  environmentId: string;
  status: 'idle' | 'running' | 'unavailable';
  archived: boolean;
  welcome?: Welcome;
}
export interface MessageImage { mediaType: string | null; sizeBytes: number | null; data: string | null }
export interface Message {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  text: string;
  images: MessageImage[];
  createdAt: string | null;
}
export interface CacheInfo { source: 'cloud' | 'cache'; syncedAt: string | null; stale: boolean }
export interface ConfigState {
  configured: boolean;
  revision: string;
  sync: { status: string; lastSyncedAt: string | null };
}
export interface Envelope<T> { data: T; revision: string; cacheWarning?: boolean }
export interface ErrorPayload { code: string; message: string; retryable: boolean }
export interface BotPage { items: Bot[]; nextPage: string | null; cache?: CacheInfo }
export interface SessionLookup { session: Session | null; cache?: CacheInfo }
export interface SessionStart { session: Session; initializationError?: ErrorPayload }
export interface CreateBotResult extends SessionStart { bot: Bot }
export interface HistoryPage {
  items: Message[];
  nextPage: string | null;
  latestEventId: string | null;
  session: Session;
  cache?: CacheInfo;
}
export interface SendResult { userMessage: Message; session?: Session; status?: string }
export interface BotState { bot: Bot; archived: boolean }
export interface StreamFrame {
  event: {
    type: string;
    sessionId: string;
    messageId?: string;
    text?: string;
    message?: Message;
    status?: string;
    archived?: boolean;
    error?: ErrorPayload;
  };
  frameId: string | null;
}