// Native Bot properties bottom sheet (Android/iOS), opened from the top-bar Bot pill of
// ChatScreen. Uses an 85%-height rounded bottom sheet with warm neutral surface + grouped cards
// and an inline dropdown for model selection (aligned with Web/Desktop, no stacked modal).
// A single-chat Bot shows its model (single choice, largest context window, hot sync of the
// current Session) and its scheduled routines (list, paging, pause/resume, read-only check).
// A group shows the authoritative member list only and never asks for a model or a routine.
import { useEffect, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { BusinessOwner } from '../business/owner';
import { formatContextWindow, formatNextRun, formatRoutineSchedule } from '../business/routine-schedule';
import type { Bot, GroupMember, ModelCatalogItem } from '../business/types';
import { BottomSheet } from '../components/BottomSheet';
import { CheckIcon, ChevronDownIcon, ClockIcon, CloseIcon } from '../ui/icons';
import { BotMark, Mark } from '../ui/marks';
import { layout, radius, type, useTheme } from '../ui/tokens';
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
  const properties = useBotProperties({ owner, bot, revision, routineVersion, onArchived });
  const [modelOpen, setModelOpen] = useState(false);
  const isGroup = bot.kind === 'group';

  // A different Bot or configuration never inherits an open dropdown.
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

  // Close the dropdown automatically if the trigger becomes disabled (e.g. saving or unknown outcome).
  useEffect(() => { if (modelDisabled) setModelOpen(false); }, [modelDisabled]);

  const pickModel = (item: ModelCatalogItem) => { setModelOpen(false); void selectModel(item.id); };

  // The Bot summary is only a fallback while the authoritative roster is still loading.
  const displayMembers: GroupMember[] = Array.isArray(members)
    ? members
    : Array.isArray(bot.members)
      ? bot.members.map(entry => ({ botId: entry.botId, name: entry.name, avatar: entry.avatar, archived: entry.state === 'archived' }))
      : [];

  const note = (text: string) => <Text style={[type.caption, { color: p.ink3, paddingHorizontal: 2 }]}>{text}</Text>;
  // Lightweight inline text link for section headers (keeps ≥48dp touch height without heavy borders).
  const linkAction = (label: string, text: string, onPress: () => void, disabled = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} accessibilityState={{ disabled }}
      onPress={onPress} style={[styles.linkAction, { opacity: disabled ? 0.45 : 1 }]}>
      <Text style={[type.small, { color: p.accent, fontWeight: '500' }]}>{text}</Text>
    </Pressable>
  );
  // Secondary pill/button for recovery checks and pagination.
  const secondaryAction = (label: string, text: string, onPress: () => void, disabled = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} accessibilityState={{ disabled }}
      onPress={onPress} style={[styles.action, { backgroundColor: p.card, borderColor: p.line2, opacity: disabled ? 0.45 : 1 }]}>
      <Text style={[type.button, { color: p.ink }]}>{text}</Text>
    </Pressable>
  );
  // Single-layer error box (fixes the nested double-border box issue).
  const errorBox = (message: string, actionNode?: React.ReactNode) => (
    <View style={[styles.feedback, { backgroundColor: status.danger.background, borderColor: status.danger.border }]}>
      <Text accessibilityRole="alert" style={[type.small, { color: status.danger.text }]}>{message}</Text>
      {actionNode ?? null}
    </View>
  );

  return (
    <BottomSheet mode="overlay" height="85%" onClose={onClose} closeLabel="关闭属性面板遮罩" testID="bot-properties-sheet">
      <View style={styles.header}>
        <Text style={[type.group, { color: p.ink2 }]}>{isGroup ? '群聊属性' : 'Bot 属性'}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭属性面板" onPress={onClose} style={styles.close}>
          <CloseIcon size={18} color={p.ink2} />
        </Pressable>
      </View>

      <ScrollView testID="bot-properties" keyboardShouldPersistTaps="handled" nestedScrollEnabled style={{ flex: 1 }} contentContainerStyle={styles.body}>
        {/* Compact 2-row Hero matching Web BotPropertiesPanel */}
        <View style={styles.hero}>
          <BotMark bot={bot} members={isGroup ? displayMembers : undefined} dark={dark} size={56} />
          <View style={styles.nameRow}>
            <Text numberOfLines={1} style={[type.title, { color: p.ink, flexShrink: 1 }]}>{bot.name}</Text>
            {isGroup ? (
              <View style={[styles.groupBadge, { backgroundColor: p.accentSoft }]}>
                <Text style={[type.caption, { color: p.accent }]}>群聊</Text>
              </View>
            ) : null}
          </View>
          <View style={styles.meta}>
            <View style={styles.conn}>
              <View style={[styles.dot, { backgroundColor: toneColor(connection.tone, p) }]} />
              <Text style={[type.caption, { color: p.ink2 }]}>{connection.text}</Text>
            </View>
            {bot.group?.name ? (
              <View style={[styles.tag, { backgroundColor: p.card, borderColor: p.line }]}>
                <Text style={[type.caption, { color: p.ink2 }]}>{bot.group.name}</Text>
              </View>
            ) : null}
          </View>
        </View>

        {isGroup ? (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <View style={styles.sectionLeft}>
                <Text style={[type.group, { color: p.ink2 }]}>群成员</Text>
                <View style={[styles.countBadge, { backgroundColor: p.hover }]}>
                  <Text style={[type.caption, { color: p.ink2 }]}>{displayMembers.length}</Text>
                </View>
              </View>
              {onOpenMembers ? linkAction('管理成员', '管理成员', () => { Keyboard.dismiss(); onOpenMembers(bot); }, membersDisabled) : null}
            </View>
            <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
              {membersLoading && !displayMembers.length ? (
                <Text style={[type.small, styles.emptyCard, { color: p.ink2 }]}>正在读取群成员…</Text>
              ) : displayMembers.length ? displayMembers.map((member, index) => (
                <View key={member.botId} style={[styles.memberRow, index > 0 ? [styles.divider, { borderColor: p.line }] : null]}>
                  <Mark look={member.avatar} dark={dark} size={28} />
                  <Text numberOfLines={1} style={[type.rowName, { color: member.archived ? p.ink3 : p.ink, flex: 1 }]}>{member.name || member.botId}</Text>
                  {member.archived ? (
                    <View style={[styles.countBadge, { backgroundColor: p.hover }]}>
                      <Text style={[type.caption, { color: p.ink3 }]}>已归档</Text>
                    </View>
                  ) : null}
                </View>
              )) : (
                <Text style={[type.small, styles.emptyCard, { color: p.ink3 }]}>暂无成员信息</Text>
              )}
            </View>
            {note(GROUP_NOTE)}
          </View>
        ) : (
          <>
            <View style={styles.section}>
              <View style={styles.sectionHead}>
                <Text style={[type.group, { color: p.ink2 }]}>模型</Text>
                {(modelsError || botModelError) ? linkAction('刷新模型', '刷新', () => void reloadModels(), modelsLoading || botModelLoading || modelSaving) : null}
              </View>
              <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="选择模型"
                  disabled={modelDisabled}
                  accessibilityState={{ disabled: modelDisabled, busy: modelSaving, expanded: modelOpen }}
                  onPress={() => { Keyboard.dismiss(); setModelOpen(open => !open); }}
                  style={[styles.modelTrigger, { opacity: modelDisabled ? 0.55 : 1 }]}
                >
                  <Text style={[type.rowName, { color: p.ink }]}>当前模型</Text>
                  <View style={styles.modelValue}>
                    <Text numberOfLines={1} style={[type.small, { color: p.ink2, flexShrink: 1, fontWeight: '500' }]}>
                      {modelSaving ? '保存中…' : activeModelName}
                    </Text>
                    <View style={{ transform: [{ rotate: modelOpen ? '180deg' : '0deg' }] }}>
                      <ChevronDownIcon size={16} color={p.ink3} />
                    </View>
                  </View>
                </Pressable>
                {modelOpen ? (
                  <View testID="bot-model-picker" style={[styles.dropdown, { borderColor: p.line }]}>
                    <ScrollView style={styles.dropdownScroll} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                      {modelsLoading && !models.length ? (
                        <Text style={[type.small, styles.emptyCard, { color: p.ink2 }]}>正在读取可用模型…</Text>
                      ) : models.length ? models.map(item => {
                        const selected = botModel?.id === item.id;
                        const ctxLabel = formatContextWindow(item.maxContextWindow ?? item.contextWindow);
                        return (
                          <Pressable
                            key={item.id}
                            accessibilityRole="button"
                            accessibilityLabel={`切换模型 ${item.displayName}`}
                            accessibilityState={{ selected }}
                            disabled={modelSaving}
                            onPress={() => pickModel(item)}
                            style={[styles.option, { backgroundColor: selected ? p.accentSoft : 'transparent' }]}
                          >
                            <View style={styles.modelInfo}>
                              <Text numberOfLines={1} style={[type.rowName, { color: selected ? p.accent : p.ink }]}>{item.displayName}</Text>
                              {ctxLabel ? <Text style={[type.caption, { color: p.ink2 }]}>自动最大上下文 {ctxLabel}</Text> : null}
                            </View>
                            {selected ? <CheckIcon /> : null}
                          </Pressable>
                        );
                      }) : (
                        <Text style={[type.small, styles.emptyCard, { color: p.ink3 }]}>
                          {modelsError ? '无法读取可用模型' : '暂无可选模型'}
                        </Text>
                      )}
                    </ScrollView>
                  </View>
                ) : null}
              </View>
              {modelNotice ? (
                <View style={[styles.noticeBox, {
                  backgroundColor: modelNotice.tone === 'warning' ? status.warning.background : p.accentSoft,
                  borderColor: modelNotice.tone === 'warning' ? status.warning.border : p.composerBorder,
                }]}>
                  <Text accessibilityLiveRegion="polite" style={[type.small, { color: modelNotice.tone === 'warning' ? status.warning.text : p.accent }]}>
                    {modelNotice.text}
                  </Text>
                </View>
              ) : null}
              {(modelsError || botModelError) ? errorBox(
                (botModelError || modelsError)?.message ?? '',
                modelUnknown ? secondaryAction('核对模型状态', modelSaving ? '正在核对…' : '核对模型状态', () => void checkModel(), modelSaving) : undefined,
              ) : null}
              {note(`自动使用该模型支持的最大上下文窗口${activeCtx ? `（当前 ${activeCtx}）` : ''}，并尝试同步至当前会话。${activeBusy ? ' 当前有回复生成中，切换可能等待或于新会话生效。' : ''}`)}
            </View>

            <View style={styles.section}>
              <View style={styles.sectionHead}>
                <View style={styles.sectionLeft}>
                  <Text style={[type.group, { color: p.ink2 }]}>定时任务</Text>
                  {!routinesLoading ? (
                    <View style={[styles.countBadge, { backgroundColor: p.hover }]}>
                      <Text style={[type.caption, { color: p.ink2 }]}>{routines.length}</Text>
                    </View>
                  ) : null}
                </View>
                {routinesError ? linkAction('重试定时任务', '重试', () => void reloadRoutines(), routinesLoading) : null}
              </View>
              <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
                {routinesLoading && !routines.length ? (
                  <Text style={[type.small, styles.emptyCard, { color: p.ink2 }]}>正在读取定时任务…</Text>
                ) : null}
                {!routinesLoading && routinesError && !routines.length ? (
                  <View style={{ padding: 12 }}>
                    {errorBox(routinesError.message)}
                  </View>
                ) : null}
                {routines.map((routine, index) => {
                  const busy = togglingIds.includes(routine.id);
                  const unknown = Boolean(unknownRoutines[routine.id]);
                  const rowError = routineErrors[routine.id];
                  const disabled = busy || blocked || routinesStale || unknown;
                  return (
                    <View key={routine.id} style={[styles.routineItem, index > 0 ? [styles.divider, { borderColor: p.line }] : null]}>
                      <View style={styles.routineRow}>
                        <View style={styles.routineIcon}>
                          <ClockIcon size={17} color={p.ink2} />
                        </View>
                        <View style={styles.routineInfo}>
                          <Text numberOfLines={1} style={[type.rowName, { color: routine.enabled ? p.ink : p.ink2 }]}>{routine.name}</Text>
                          <Text numberOfLines={1} style={[type.caption, { color: p.ink2 }]}>{formatRoutineSchedule(routine.cron, routine.timezone)}</Text>
                          <Text style={[type.caption, { color: routine.enabled ? p.accent : p.ink3 }]}>{formatNextRun(routine)}</Text>
                        </View>
                        <Pressable
                          accessibilityRole="switch"
                          accessibilityLabel={`${routine.enabled ? '暂停' : '开启'}定时任务 ${routine.name}`}
                          accessibilityState={{ checked: routine.enabled, disabled, busy }}
                          disabled={disabled}
                          onPress={() => void toggleRoutine(routine)}
                          // Track is 26dp high; hitSlop extends the touch area to 48dp.
                          hitSlop={{ top: 11, bottom: 11, left: 2, right: 2 }}
                          style={[styles.switch, { backgroundColor: routine.enabled ? (disabled ? p.primaryDisabledBg : p.green) : p.line2 }]}
                        >
                          <View style={[styles.knob, { backgroundColor: p.knob }, routine.enabled ? styles.knobOn : styles.knobOff]} />
                        </Pressable>
                      </View>
                      {rowError ? (
                        <View style={styles.routineError}>
                          {errorBox(
                            rowError.message,
                            unknown ? secondaryAction('核对状态', busy ? '核对中…' : '核对状态', () => void checkRoutine(routine.id), busy) : undefined,
                          )}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
                {!routinesLoading && !routinesError && !routines.length ? (
                  <Text style={[type.small, styles.emptyCard, { color: p.ink3 }]}>暂无定时任务</Text>
                ) : null}
              </View>
              {routinesStale ? note('当前展示离线缓存，恢复网络后可启停定时任务。') : null}
              {routinesNextPage ? secondaryAction('加载更多定时任务', routinesLoading ? '加载中…' : '加载更多定时任务', () => void loadMoreRoutines(), routinesLoading) : null}
              {routineNotice ? (
                <View style={[styles.noticeBox, { backgroundColor: p.accentSoft, borderColor: p.composerBorder }]}>
                  <Text accessibilityLiveRegion="polite" style={[type.small, { color: p.accent }]}>{routineNotice}</Text>
                </View>
              ) : null}
            </View>
          </>
        )}
      </ScrollView>

      {!isGroup ? (
        <View style={[styles.footer, { borderColor: p.line }]}>
          <Text style={[type.caption, { color: p.ink3 }]}>{ROUTINE_FOOTER}</Text>
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 18, paddingRight: 8, minHeight: 44 },
  close: { minHeight: layout.touchTarget, minWidth: layout.touchTarget, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 16, paddingTop: 4, gap: 18, paddingBottom: 16 },
  footer: { paddingHorizontal: 16, paddingTop: 10, borderTopWidth: 1 },
  hero: { alignItems: 'center', gap: 6, paddingBottom: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, maxWidth: '100%', marginTop: 2 },
  groupBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, overflow: 'hidden' },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8 },
  conn: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  tag: { paddingHorizontal: 8, paddingVertical: 1, borderRadius: radius.pill, borderWidth: 1 },
  section: { gap: 8 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2, minHeight: 32 },
  sectionLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  countBadge: { paddingHorizontal: 7, paddingVertical: 1, borderRadius: radius.pill, overflow: 'hidden' },
  linkAction: { minHeight: layout.touchTarget, justifyContent: 'center', paddingHorizontal: 8 },
  card: { borderWidth: 1, borderRadius: radius.card, overflow: 'hidden' },
  emptyCard: { textAlign: 'center', paddingVertical: 18, paddingHorizontal: 14 },
  divider: { borderTopWidth: 1 },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: layout.touchTarget, paddingHorizontal: 14, paddingVertical: 8 },
  modelTrigger: { minHeight: layout.touchTarget, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 14 },
  modelValue: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6 },
  dropdown: { borderTopWidth: 1, padding: 6 },
  dropdownScroll: { maxHeight: 240 },
  option: { minHeight: layout.touchTarget, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.control },
  modelInfo: { flex: 1, gap: 1 },
  routineItem: { paddingHorizontal: 14, paddingVertical: 10, gap: 8 },
  routineRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  routineIcon: { alignSelf: 'flex-start', marginTop: 3 },
  routineInfo: { flex: 1, gap: 2 },
  routineError: { paddingLeft: 27 },
  feedback: { gap: 8, borderWidth: 1, borderRadius: radius.card, paddingHorizontal: 12, paddingVertical: 10 },
  noticeBox: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: 12, paddingVertical: 8 },
  action: { minHeight: layout.touchTarget, borderWidth: 1, borderRadius: radius.control, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  switch: { width: 44, height: 26, borderRadius: 13, padding: 2, justifyContent: 'center' },
  knob: { width: 22, height: 22, borderRadius: 11 },
  knobOn: { alignSelf: 'flex-end' },
  knobOff: { alignSelf: 'flex-start' },
});
