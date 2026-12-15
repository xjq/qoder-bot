export interface Avatar { shape: string; color: string }
export interface BotGroup { id: string; name: string }
export type BotKind = 'chat' | 'group';
export interface GroupMemberSummary { botId: string; name: string | null; avatar: Avatar | null; state: 'active' | 'archived' | 'unknown' }
export interface Bot { id: string; name: string; avatar: Avatar; group: BotGroup | null; kind: BotKind; members?: GroupMemberSummary[]; vaultIds?: string[]; welcomeEnabled?: boolean }
export interface Welcome { status: 'pending' | 'unknown' | 'sent'; messageId: string | null }
export interface Session {
  id: string;
  botId: string;
  environmentId: string;
  status: 'idle' | 'running' | 'unavailable';
  archived: boolean;
  createdAt: string | null;
  welcome?: Welcome;
}
export interface MessageImage { mediaType: string | null; sizeBytes: number | null; data: string | null }
export interface MessageSpeaker { botId: string | null; name: string; avatar: Avatar | null; archived: boolean }
export interface Message {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  text: string;
  images: MessageImage[];
  createdAt: string | null;
  speaker: MessageSpeaker | null;
}
export interface CacheInfo { source: 'cloud' | 'cache'; syncedAt: string | null; stale: boolean }
export interface ConfigState {
  configured: boolean;
  revision: string;
  sync: { status: string; lastSyncedAt: string | null };
}
export interface Envelope<T> { data: T; revision: string; cacheWarning?: boolean }
export interface ErrorPayload { code: string; message: string; retryable: boolean }
export interface BotPage { items: Bot[]; nextPage: string | null; cache?: CacheInfo; previews: Record<string, string> }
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
export interface TimelinePage {
  items: Message[];
  nextPage: string | null;
  cache?: CacheInfo;
}
export interface SendResult { userMessage: Message; session?: Session; status?: string }
export interface BotState { bot: Bot; archived: boolean }
export interface GroupMember { botId: string; name: string | null; avatar: Avatar | null; archived: boolean }
export interface GroupMembersResult { members: GroupMember[] }
export interface GroupMembersUpdate { bot: Bot }
export interface GroupMembersCheck { bot: Bot; archived: boolean; confirmed: boolean }
export interface CreateGroupBotResult { bot: Bot }
export interface Routine {
  id: string;
  name: string;
  content: string;
  cron: string;
  timezone: string;
  enabled: boolean;
  updatedAt: string | null;
  upcomingRunsAt: string[];
}
export interface RoutinePage { items: Routine[]; nextPage: string | null; cache?: CacheInfo }
export interface RoutineState { routine: Routine }
export interface RoutineArchive { routineId: string; archived: true }
export interface RoutineCheck { status: 'confirmed' | 'unknown'; routine: Routine | null }
export interface Skill { id: string; name: string }
export interface SkillCheck { status: 'confirmed' | 'created_unbound' | 'unknown'; skill: Skill | null }
export interface Vault { id: string; displayName: string | null; createdAt: string | null; updatedAt: string | null }
export interface AuthEntry { id: string; displayName: string | null; authKind: string | null; mcpServerUrl: string | null }
export interface VaultPage { vaultItems: Vault[]; nextPage: string | null }
export interface AuthEntryPage { authEntries: AuthEntry[]; nextPage: string | null }
export interface BotVaultsUpdate { bot: Bot }
export interface BotVaultsCheck { bot: Bot; archived: boolean; confirmed: boolean }
export interface StreamFrame {
  event: {
    type: string;
    sessionId: string;
    messageId?: string;
    text?: string;
    message?: Message;
    status?: string;
    archived?: boolean;
    botId?: string;
    newSessionId?: string;
    eventId?: string;
    routine?: Routine | null;
    skill?: Skill | null;
    error?: ErrorPayload;
  };
  frameId: string | null;
}