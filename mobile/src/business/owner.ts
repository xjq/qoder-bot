import * as Crypto from 'expo-crypto';
import type { UiPrefs } from './ui-prefs';
import type {
  AuthEntryPage, BotGroup, BotModelCheckResult, BotModelResult, BotModelUpdateResult, BotPage, BotState, BotVaultsCheck,
  BotVaultsUpdate, ConfigState, CreateBotResult, CreateGroupBotResult,
  Envelope, GroupMembersCheck, GroupMembersResult, GroupMembersUpdate, HistoryPage, ModelCatalog, RoutineCheck, RoutinePage,
  RoutineState, SendResult, SendMessageOptions, SessionLookup, SessionStart, StreamFrame, TimelinePage, VaultPage,
} from './types';

export interface SubscriptionHandlers {
  onEvent: (frame: StreamFrame) => boolean | void | Promise<boolean | void>;
  onHeartbeat?: () => boolean | void | Promise<boolean | void>;
}

interface RuntimeLike {
  execute(method: string, input?: Record<string, unknown>, options?: { revision?: string; signal?: AbortSignal }): Promise<Envelope<unknown>>;
  subscribe(sessionId: string, options: {
    cursor?: string | null;
    revision: string;
    signal: AbortSignal;
    onEvent: SubscriptionHandlers['onEvent'];
    onHeartbeat?: SubscriptionHandlers['onHeartbeat'];
  }): Promise<void>;
  shutdown(): Promise<void>;
}

type ConfigListener = (state: ConfigState) => void;

export class BusinessOwner {
  private readonly runtime: RuntimeLike;
  private config: ConfigState | null = null;
  private revision: string | null = null;
  private readonly configListeners = new Set<ConfigListener>();
  private subscription: AbortController | null = null;
  private reconciling: Promise<ConfigState> | null = null;

  constructor(runtime: RuntimeLike, private readonly uiPrefs?: UiPrefs) {
    this.runtime = runtime;
  }

  loadCollapsedGroups(): Promise<string[]> {
    return this.uiPrefs ? this.uiPrefs.loadCollapsedGroups() : Promise.resolve([]);
  }

  saveCollapsedGroups(keys: string[]): Promise<void> {
    return this.uiPrefs ? this.uiPrefs.saveCollapsedGroups(keys) : Promise.resolve();
  }

  get configState() { return this.config; }

  onConfig(listener: ConfigListener) {
    this.configListeners.add(listener);
    return () => { this.configListeners.delete(listener); };
  }

  newOperationId() { return Crypto.randomUUID(); }

  private adopt(state: ConfigState) {
    const changed = this.config?.revision !== state.revision || this.config?.configured !== state.configured;
    this.config = state;
    this.revision = state.revision;
    if (!changed) return;
    this.abortSubscription();
    for (const listener of this.configListeners) listener(state);
  }

  async init(): Promise<ConfigState> {
    return this.reconcile();
  }

  async reconcile(): Promise<ConfigState> {
    if (!this.reconciling) {
      this.reconciling = this.runtime.execute('getConfig')
        .then((result) => { this.adopt(result.data as ConfigState); return this.config as ConfigState; })
        .finally(() => { this.reconciling = null; });
    }
    return this.reconciling;
  }

  // `signal` lets a caller cancel one call locally (for example closing the creation screen while the
  // model catalog loads). Calls that pass none send exactly the options they always did.
  private async run<T>(
    method: string,
    input: Record<string, unknown> = {},
    { config = false, signal }: { config?: boolean; signal?: AbortSignal } = {},
  ): Promise<Envelope<T>> {
    const options: { revision?: string; signal?: AbortSignal } = {};
    if (this.revision) options.revision = this.revision;
    if (signal) options.signal = signal;
    try {
      const result = await this.runtime.execute(method, input, options);
      if (config) {
        this.adopt(result.data as ConfigState);
      } else if (result.revision !== this.revision) {
        this.abortSubscription();
        this.revision = result.revision;
        void this.reconcile();
      }
      return result as Envelope<T>;
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      // A locally cancelled call reports CONFIG_CHANGED too; that is not a configuration change,
      // so it must not start a reconcile. A real change or a rejected PAT still does.
      if (!signal?.aborted && (code === 'CONFIG_CHANGED' || code === 'PAT_INVALID')) {
        try { await this.reconcile(); } catch { /* The original safe error is returned. */ }
      }
      throw error;
    }
  }

  configure(pat: string) { return this.run<ConfigState>('configure', { pat }, { config: true }); }

  disconnect() { return this.run<ConfigState>('disconnect', {}, { config: true }); }

  ensureEnvironment() { return this.run<{ environment: { id: string; name: string } }>('ensureEnvironment'); }

  listBots(page?: string) { return this.run<BotPage>('listBots', page ? { page } : {}); }

  // Issue #122: cloud-authoritative read-through of the model catalog; nothing is cached locally.
  listModels(options?: { signal?: AbortSignal }) {
    return this.run<ModelCatalog>('listModels', {}, { signal: options?.signal });
  }

  // An omitted `modelId` keeps the default model. The input keeps its original shape for those callers.
  createBot(name: string, avatar: { shape: string; color: string }, system: string, operationId: string, modelId?: string) {
    const input: Record<string, unknown> = { name, avatar, system, operationId };
    if (modelId !== undefined) input.modelId = modelId;
    return this.run<CreateBotResult>('createBot', input);
  }

  getBot(botId: string) { return this.run<BotState>('getBot', { botId }); }

  renameBot(botId: string, name: string) { return this.run<{ bot: BotState['bot'] }>('renameBot', { botId, name }); }

  checkBotName(botId: string, name: string) {
    return this.run<{ bot: BotState['bot']; confirmed: boolean; archived: boolean }>('checkBotName', { botId, name });
  }

  moveBot(botId: string, group: BotGroup | null) {
    return this.run<{ bot: BotState['bot'] }>('moveBot', { botId, group });
  }

  checkBotGroup(botId: string, group: BotGroup | null) {
    return this.run<{ bot: BotState['bot']; confirmed: boolean; archived: boolean }>('checkBotGroup', { botId, group });
  }

  archiveBot(botId: string) { return this.run<{ botId: string; archived: boolean }>('archiveBot', { botId }); }

  // Issue #136: a group Bot has no avatar of its own (the shared core writes the default
  // description), so the request carries no avatar.
  createGroupBot(name: string, members: string[], operationId: string) {
    return this.run<CreateGroupBotResult>('createGroupBot', { name, members, operationId });
  }

  getGroupMembers(botId: string) { return this.run<GroupMembersResult>('getGroupMembers', { botId }); }

  updateGroupMembers(botId: string, members: string[]) {
    return this.run<GroupMembersUpdate>('updateGroupMembers', { botId, members });
  }

  checkGroupMembers(botId: string, members: string[]) {
    return this.run<GroupMembersCheck>('checkGroupMembers', { botId, members });
  }

  listVaults(page?: string) { return this.run<VaultPage>('listVaults', page ? { page } : {}); }

  listVaultAuthEntries(vaultId: string, page?: string) {
    return this.run<AuthEntryPage>('listVaultAuthEntries', page ? { vaultId, page } : { vaultId });
  }

  updateBotVaults(botId: string, vaultIds: string[]) {
    return this.run<BotVaultsUpdate>('updateBotVaults', { botId, vaultIds });
  }

  checkBotVaults(botId: string, vaultIds: string[]) {
    return this.run<BotVaultsCheck>('checkBotVaults', { botId, vaultIds });
  }

  findSession(botId: string) { return this.run<SessionLookup>('findSession', { botId }); }

  startSession(botId: string) { return this.run<SessionStart>('startSession', { botId }); }

  getSession(sessionId: string) { return this.run<{ session: HistoryPage['session'] }>('getSession', { sessionId }); }

  getHistory(sessionId: string, page?: string) {
    return this.run<HistoryPage>('getHistory', page ? { sessionId, page } : { sessionId });
  }

  getTimeline(botId: string, page?: string) {
    return this.run<TimelinePage>('getTimeline', page ? { botId, page } : { botId });
  }

  // The array form keeps the original text + mentions contract; the object form adds image
  // and file parts (validated, uploaded and mounted by the shared core) and an abort signal.
  sendMessage(sessionId: string, text: string, mentionsOrOptions?: string[] | SendMessageOptions): Promise<Envelope<SendResult>> {
    const input: Record<string, unknown> = { sessionId, text };
    let signal: AbortSignal | undefined;
    if (Array.isArray(mentionsOrOptions) || mentionsOrOptions === undefined) {
      const mentions = mentionsOrOptions as string[] | undefined;
      if (mentions?.length) input.mentions = mentions;
    } else {
      const options = mentionsOrOptions as SendMessageOptions;
      if (options.mentions?.length) input.mentions = options.mentions;
      if (options.images?.length) input.images = options.images;
      if (options.files?.length) input.files = options.files;
      signal = options.signal;
    }
    return this.run<SendResult>('sendMessage', input, signal ? { signal } : {});
  }

  cancelSession(sessionId: string) { return this.run<{ status: string }>('cancelSession', { sessionId }); }

  // Issue #127: the single-chat Bot model and its scheduled routines, straight through the shared
  // core. Reads take an optional local signal; writes never do, so a write that has left the App is
  // either confirmed or reported unknown and is never cancelled half-way by the caller.
  getBotModel(botId: string, options?: { signal?: AbortSignal }) {
    return this.run<BotModelResult>('getBotModel', { botId }, { signal: options?.signal });
  }

  updateBotModel(botId: string, modelId: string, options?: { signal?: AbortSignal }) {
    return this.run<BotModelUpdateResult>('updateBotModel', { botId, modelId }, { signal: options?.signal });
  }

  checkBotModel(botId: string, modelId: string, options?: { signal?: AbortSignal }) {
    return this.run<BotModelCheckResult>('checkBotModel', { botId, modelId }, { signal: options?.signal });
  }

  listRoutines(botId: string, page?: string, options?: { signal?: AbortSignal }) {
    return this.run<RoutinePage>('listRoutines', page ? { botId, page } : { botId }, { signal: options?.signal });
  }

  pauseRoutine(botId: string, routineId: string) {
    return this.run<RoutineState>('pauseRoutine', { botId, routineId });
  }

  resumeRoutine(botId: string, routineId: string) {
    return this.run<RoutineState>('resumeRoutine', { botId, routineId });
  }

  checkRoutine(
    botId: string,
    routineId: string,
    input: { operation: 'update' | 'pause' | 'resume' | 'archive'; content?: string; cron?: string; timezone?: string; baselineUpdatedAt?: string },
  ) {
    return this.run<RoutineCheck>('checkRoutine', { botId, routineId, ...input });
  }

  abortSubscription() {
    this.subscription?.abort();
    this.subscription = null;
  }

  async subscribeSession(sessionId: string, cursor: string | null, handlers: SubscriptionHandlers) {
    if (!this.revision) throw Object.assign(new Error('PAT_REQUIRED'), { code: 'PAT_REQUIRED' });
    this.abortSubscription();
    const controller = new AbortController();
    this.subscription = controller;
    const revision = this.revision;
    try {
      await this.runtime.subscribe(sessionId, {
        cursor,
        revision,
        signal: controller.signal,
        onEvent: (frame) => controller.signal.aborted ? false : handlers.onEvent(frame),
        onHeartbeat: handlers.onHeartbeat,
      });
      if (controller.signal.aborted) throw Object.assign(new Error('CONFIG_CHANGED'), { code: 'CONFIG_CHANGED' });
    } finally {
      if (this.subscription === controller) this.subscription = null;
    }
  }

  async shutdown() {
    this.abortSubscription();
    await this.runtime.shutdown();
  }
}