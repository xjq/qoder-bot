// Issue #127: the native Bot properties panel (Android/iOS), opened from the top-bar Bot pill of
// ChatScreen. A single-chat Bot shows its model (single choice, largest context window, hot sync of
// the current Session) and its scheduled routines (list, paging, pause/resume, read-only check).
// A group shows the authoritative member list only and never asks for a model or a routine.
// There is no form to create, edit or archive a routine, and nothing upstream-private is shown.
import { useEffect, useState } from 'react';
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import { formatContextWindow, formatNextRun, formatRoutineSchedule } from '../business/routine-schedule';
import type { Bot, GroupMember, ModelCatalogItem } from '../business/types';
import { CheckIcon, ChevronRightIcon, ClockIcon } from '../ui/icons';
import { BotMark, Mark } from '../ui/marks';
import { elevation, layout, radius, type, useTheme } from '../ui/tokens';
import { useBotProperties, type ChatConnectionState } from './useBotProperties';

export interface BotPropertiesScreenProps {
  owner: BusinessOwner;
  bot: Bot;
  revision: string;
  /** Bumped on every routine.result stream frame so the routine list follows the cloud. */
  routineVersion?: number;
  connection: ChatConnectionState;
  /** A Bot whose metadata write outcome is unknown, or that is being archived. */
  blocked?: boolean;
  chatStale?: boolean;
  activeBusy?: boolean;
  /** Authoritative group roster owned by the chat screen; null while it is not loaded. */
  members?: GroupMember[] | null;
  membersLoading?: boolean;
  membersDisabled?: boolean;
  onOpenMembers?: (bot: Bot) => void;
  onArchived?: (botId: string) => void;
  onClose: () => void;
}

const ROUTINE_FOOTER = '在对话中用自然语言创建或修改定时任务；重新开启仅恢复后续计划，不补跑。';
const GROUP_NOTE = '群聊不支持切换模型；增删群成员对之后新建会话生效。';

const toneColor = (tone: ChatConnectionState['tone'], p: ReturnType<typeof useTheme>['p']) =>
  ({ success: p.green, warning: p.warning, danger: p.danger, neutral: p.ink3 })[tone];

export function BotPropertiesScreen({
  owner, bot, revision, routineVersion = 0, connection, blocked = false, chatStale = false, activeBusy = false,
  members = null, membersLoading = false, membersDisabled = false, onOpenMembers, onArchived, onClose,
}: BotPropertiesScreenProps) {
  const { dark, p, status } = useTheme();
  const insets = useSafeAreaInsets();
  const properties = useBotProperties({ owner, bot, revision, routineVersion, onArchived });
  const [modelOpen, setModelOpen] = useState(false);
  const isGroup = bot.kind === 'group';

  // A different Bot or configuration never inherits an open picker.
  useEffect(() => { setModelOpen(false); }, [bot.id, revision]);

  const {
    models = [], modelsLoading = false, modelsError = null, reloadModels,
    botModel = null, botModelLoading = false, botModelError = null,
    modelSaving = false, modelNotice = null, modelUnknown = null, selectModel, checkModel,
    routines = [], routinesNextPage = null, routinesCache = null, routinesLoading = false,
    routinesError = null, reloadRoutines, loadMoreRoutines,
    togglingIds = [], routineNotice = null, routineErrors = {}, unknownRoutines = {},
    toggleRoutine, checkRoutine,
  } = properties;

  const matchedModel = botModel ? models.find(entry => entry.id === botModel.id) : null;
  const activeModelName = botModelLoading && !botModel
    ? '加载中…'
    : matchedModel?.displayName || botModel?.id || (botModelError ? '获取失败' : '未配置');
  const activeCtx = formatContextWindow(botModel?.contextWindow ?? null);
  const modelDisabled = blocked || chatStale || modelSaving || Boolean(modelUnknown) || (modelsLoading && !models.length);
  const routinesStale = routinesCache?.stale === true;

  const closeModel = () => setModelOpen(false);
  const pickModel = (item: ModelCatalogItem) => { closeModel(); void selectModel(item.id); };

  // The Bot summary is only a fallback while the authoritative roster is still loading.
  const displayMembers: GroupMember[] = Array.isArray(members)
    ? members
    : Array.isArray(bot.members)
      ? bot.members.map(entry => ({ botId: entry.botId, name: entry.name, avatar: entry.avatar, archived: entry.state === 'archived' }))
      : [];

  const note = (text: string) => <Text style={[type.small, { color: p.ink2 }]}>{text}</Text>;
  const action = (label: string, text: string, onPress: () => void, disabled = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} accessibilityState={{ disabled }}
      onPress={onPress} style={[styles.action, { borderColor: p.line2, opacity: disabled ? 0.45 : 1 }]}>
      <Text style={[type.button, { color: p.accent }]}>{text}</Text>
    </Pressable>
  );
  // A rejected or unknown outcome is framed by the theme's danger status, as the chat recovery card is.
  const feedback = (message: string) => <View style={[styles.feedback, { borderColor: status.danger.border }]}>
    <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{message}</Text>
  </View>;

  return <View style={{ flex: 1, backgroundColor: p.main }}>
    <View style={[styles.header, { paddingTop: insets.top, borderColor: p.line }]}>
      <Text style={[type.headerTitle, { color: p.ink }]}>{isGroup ? '群聊属性' : 'Bot 属性'}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="关闭属性面板" onPress={onClose} style={styles.close}>
        <Text style={[type.rowName, { color: p.ink2 }]}>关闭</Text>
      </Pressable>
    </View>

    <ScrollView testID="bot-properties" keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={styles.body}>
      <View style={styles.hero}>
        <BotMark bot={bot} dark={dark} size={60} />
        <Text style={[type.pageTitle, { color: p.ink }]}>{bot.name}</Text>
        {isGroup ? <View style={[styles.badge, { backgroundColor: p.tagBg }]}><Text style={[type.caption, { color: p.tagInk }]}>群聊</Text></View> : null}
        <View style={styles.meta}>
          <View style={[styles.dot, { backgroundColor: toneColor(connection.tone, p) }]} />
          <Text style={[type.small, { color: p.ink2 }]}>{connection.text}</Text>
        </View>
        {bot.group?.name ? <View style={[styles.badge, { backgroundColor: p.tagBg }]}><Text style={[type.caption, { color: p.tagInk }]}>{bot.group.name}</Text></View> : null}
      </View>

      {isGroup ? (
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <Text style={[type.rowName, { color: p.ink2 }]}>群成员</Text>
            <View style={[styles.badge, { backgroundColor: p.tagBg }]}><Text style={[type.caption, { color: p.tagInk }]}>{displayMembers.length}</Text></View>
            {onOpenMembers ? action('管理成员', '管理成员', () => { Keyboard.dismiss(); onOpenMembers(bot); }, membersDisabled) : null}
          </View>
          <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line, ...elevation('raised', dark) }]}>
            {membersLoading && !displayMembers.length ? note('正在读取群成员…') : displayMembers.length ? displayMembers.map(member => (
              <View key={member.botId} style={styles.row}>
                <Mark look={member.avatar} dark={dark} size={28} />
                <Text numberOfLines={1} style={[type.rowName, { color: p.ink, flex: 1 }]}>{member.name || member.botId}</Text>
                {member.archived ? <Text style={[type.caption, { color: p.ink3 }]}>已归档</Text> : null}
              </View>
            )) : note('暂无成员信息')}
          </View>
          {note(GROUP_NOTE)}
        </View>
      ) : (
        <>
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text style={[type.rowName, { color: p.ink2 }]}>模型</Text>
              {(modelsError || botModelError) ? action('刷新模型', '刷新', () => void reloadModels(), modelsLoading || botModelLoading || modelSaving) : null}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="选择模型" disabled={modelDisabled} accessibilityState={{ disabled: modelDisabled, busy: modelSaving }}
              onPress={() => { Keyboard.dismiss(); setModelOpen(true); }}
              style={[styles.card, styles.trigger, { backgroundColor: p.card, borderColor: p.line, opacity: modelDisabled ? 0.55 : 1, ...elevation('raised', dark) }]}>
              <Text style={[type.small, { color: p.ink2 }]}>当前模型</Text>
              <View style={styles.modelValue}>
                <Text numberOfLines={1} style={[type.rowName, { color: p.ink, flex: 1 }]}>{modelSaving ? '保存中…' : activeModelName}</Text>
                <Text accessible={false} style={[type.rowName, { color: p.ink2 }]}>▾</Text>
              </View>
            </Pressable>
            {modelNotice ? <Text accessibilityLiveRegion="polite" style={[type.small, { color: modelNotice.tone === 'warning' ? p.warning : p.green }]}>{modelNotice.text}</Text> : null}
            {(modelsError || botModelError) ? (
              <View style={styles.feedback}>
                {feedback((botModelError || modelsError)?.message ?? '')}
                {modelUnknown ? action('核对模型状态', modelSaving ? '正在核对…' : '核对模型状态', () => void checkModel(), modelSaving) : null}
              </View>
            ) : null}
            {note(`自动使用该模型支持的最大上下文窗口${activeCtx ? `（当前 ${activeCtx}）` : ''}，并尝试同步至当前会话。${activeBusy ? ' 当前有回复生成中，切换可能等待或于新会话生效。' : ''}`)}
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text style={[type.rowName, { color: p.ink2 }]}>定时任务</Text>
              {!routinesLoading ? <View style={[styles.badge, { backgroundColor: p.tagBg }]}><Text style={[type.caption, { color: p.tagInk }]}>{routines.length}</Text></View> : null}
              {routinesError ? action('重试定时任务', '重试', () => void reloadRoutines(), routinesLoading) : null}
            </View>
            <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line, ...elevation('raised', dark) }]}>
              {routinesLoading && !routines.length ? note('正在读取定时任务…') : null}
              {!routinesLoading && routinesError && !routines.length ? feedback(routinesError.message) : null}
              {routines.map(routine => {
                const busy = togglingIds.includes(routine.id);
                const unknown = Boolean(unknownRoutines[routine.id]);
                const rowError = routineErrors[routine.id];
                const disabled = busy || blocked || routinesStale || unknown;
                return <View key={routine.id} style={styles.routineItem}>
                  <View style={styles.row}>
                    <ClockIcon size={18} color={p.ink2} />
                    <View style={styles.routineInfo}>
                      <Text numberOfLines={1} style={[type.rowName, { color: routine.enabled ? p.ink : p.ink2 }]}>{routine.name}</Text>
                      <Text style={[type.small, { color: p.ink2 }]}>{formatRoutineSchedule(routine.cron, routine.timezone)}</Text>
                      <Text style={[type.small, { color: p.ink2 }]}>{formatNextRun(routine)}</Text>
                    </View>
                    <Pressable accessibilityRole="switch" accessibilityLabel={`${routine.enabled ? '暂停' : '开启'}定时任务 ${routine.name}`}
                      accessibilityState={{ checked: routine.enabled, disabled, busy }}
                      disabled={disabled} onPress={() => void toggleRoutine(routine)}
                      // The track is 28 high; the hit area is extended to the 48dp touch target.
                      hitSlop={{ top: 10, bottom: 10, left: 1, right: 1 }}
                      style={[styles.switch, { backgroundColor: routine.enabled ? (disabled ? p.primaryDisabledBg : p.accent) : p.line2 }]}>
                      <View style={[styles.knob, { backgroundColor: p.knob }, routine.enabled ? styles.knobOn : styles.knobOff]} />
                    </Pressable>
                  </View>
                  {rowError ? (
                    <View style={styles.feedback}>
                      {feedback(rowError.message)}
                      {unknown ? action('核对状态', busy ? '核对中…' : '核对状态', () => void checkRoutine(routine.id), busy) : null}
                    </View>
                  ) : null}
                </View>;
              })}
              {!routinesLoading && !routinesError && !routines.length ? note('暂无定时任务') : null}
            </View>
            {routinesStale ? note('当前展示离线缓存，恢复网络后可启停定时任务。') : null}
            {routinesNextPage ? action('加载更多定时任务', routinesLoading ? '加载中…' : '加载更多定时任务', () => void loadMoreRoutines(), routinesLoading) : null}
            {routineNotice ? <Text accessibilityLiveRegion="polite" style={[type.small, { color: p.green }]}>{routineNotice}</Text> : null}
          </View>
        </>
      )}
    </ScrollView>

    <View style={{ paddingBottom: Math.max(insets.bottom, 20) }}>
      {!isGroup ? <View style={[styles.footer, { borderColor: p.line }]}>{note(ROUTINE_FOOTER)}</View> : null}
    </View>

    <Modal visible={modelOpen} transparent animationType="fade" statusBarTranslucent onRequestClose={closeModel}>
      <View style={[styles.backdrop, { backgroundColor: p.scrim }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭弹窗" style={StyleSheet.absoluteFill} onPress={closeModel} />
        <View testID="bot-model-picker" style={[styles.sheet, { backgroundColor: p.card, borderColor: p.line, ...elevation('modal', dark) }]}>
          <Text style={[type.title, { color: p.ink }]}>选择模型</Text>
          <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
            {modelsLoading && !models.length ? note('正在读取可用模型…') : null}
            {models.map(item => {
              const selected = botModel?.id === item.id;
              const ctxLabel = formatContextWindow(item.maxContextWindow ?? item.contextWindow);
              return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`切换模型 ${item.displayName}`}
                accessibilityState={{ selected }} disabled={modelSaving} onPress={() => pickModel(item)}
                style={[styles.option, { backgroundColor: selected ? p.active : p.card }]}>
                <View style={styles.modelInfo}>
                  <Text numberOfLines={1} style={[type.rowName, { color: selected ? p.accent : p.ink }]}>{item.displayName}</Text>
                  {ctxLabel ? <Text style={[type.small, { color: p.ink2 }]}>自动最大上下文 {ctxLabel}</Text> : null}
                </View>
                {selected ? <CheckIcon /> : <ChevronRightIcon size={16} color={p.ink3} />}
              </Pressable>;
            })}
            {!modelsLoading && !models.length ? note(modelsError ? '无法读取可用模型' : '暂无可选模型') : null}
          </ScrollView>
          <Pressable accessibilityRole="button" accessibilityLabel="取消" onPress={closeModel} style={[styles.action, { borderColor: p.line2 }]}>
            <Text style={[type.button, { color: p.ink }]}>取消</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 8, borderBottomWidth: 1 },
  close: { minHeight: layout.touchTarget, minWidth: layout.touchTarget, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 20, paddingTop: 18, gap: 18, paddingBottom: 8 },
  footer: { paddingHorizontal: 20, paddingTop: 10, borderTopWidth: 1 },
  hero: { alignItems: 'center', gap: 8 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.control, overflow: 'hidden' },
  section: { gap: 10 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { borderWidth: 1, borderRadius: radius.card, paddingHorizontal: 14, paddingVertical: 10, gap: 8 },
  trigger: { minHeight: layout.touchTarget, gap: 2 },
  modelValue: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: layout.touchTarget },
  routineItem: { gap: 4, paddingVertical: 4 },
  routineInfo: { flex: 1, gap: 1 },
  feedback: { gap: 8, borderWidth: 1, borderRadius: radius.card, paddingHorizontal: 12, paddingVertical: 10 },
  action: { minHeight: layout.touchTarget, borderWidth: 1, borderRadius: radius.control, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  switch: { width: 46, height: 28, borderRadius: 14, padding: 3, justifyContent: 'center' },
  knob: { width: 22, height: 22, borderRadius: 11 },
  knobOn: { alignSelf: 'flex-end' },
  knobOff: { alignSelf: 'flex-start' },
  backdrop: { flex: 1, justifyContent: 'center', paddingHorizontal: layout.dialogPadding },
  sheet: { maxHeight: '72%', borderRadius: radius.dialog, borderWidth: 1, padding: layout.dialogPadding, gap: 14 },
  list: { flexGrow: 0, flexShrink: 1 },
  option: { minHeight: layout.touchTarget, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, borderRadius: radius.control },
  modelInfo: { flex: 1, gap: 1 },
});

