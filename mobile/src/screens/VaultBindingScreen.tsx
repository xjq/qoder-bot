import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import { toUiError, unknownOutcome } from '../business/errors';
import type { AuthEntry, Bot, Vault } from '../business/types';
import { radius, type, useTheme } from '../ui/tokens';

// C028 定案上限（VAULT_IDS_MAX）；共享核心校验仍是权威。
const VAULT_BINDINGS_MAX = 20;
const SNAPSHOT_NOTICE = 'Vault 绑定仅对之后新建的会话生效，既有会话沿用旧配置。';

export interface VaultBindingScreenProps {
  owner: BusinessOwner;
  bot: Bot;
  revision: string;
  onClose: () => void;
  onUpdated: (bot: Bot) => void;
}

const sameIdSet = (left: string[], right: string[]) =>
  left.length === right.length && left.every(id => right.includes(id));

export function VaultBindingScreen({ owner, bot, revision, onClose, onUpdated }: VaultBindingScreenProps) {
  const { p } = useTheme();
  const insets = useSafeAreaInsets();
  const [bound, setBound] = useState<string[]>(bot.vaultIds ?? []);
  const [target, setTarget] = useState<string[]>(bot.vaultIds ?? []);
  const [vaults, setVaults] = useState<Vault[]>([]);
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [listReady, setListReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [unknownTarget, setUnknownTarget] = useState<string[] | null>(null);
  const [authEntries, setAuthEntries] = useState<Record<string, AuthEntry[]>>({});
  const [authLoading, setAuthLoading] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const epoch = useRef(0);

  const load = useCallback(async (page?: string, append = false) => {
    const generation = ++epoch.current;
    setLoading(true);
    if (!append) setListReady(false);
    try {
      const list = await owner.listVaults(page);
      if (generation !== epoch.current) return;
      if (!append) {
        const initial = bot.vaultIds ?? [];
        setBound(initial);
        setTarget(initial);
      }
      setVaults(before => append
        ? [...new Map([...before, ...list.data.vaultItems].map(vault => [vault.id, vault])).values()]
        : list.data.vaultItems);
      setNextPage(list.data.nextPage);
      setListReady(true);
    } catch (caught) {
      if (generation === epoch.current) setError(toUiError(caught).message);
    } finally {
      if (generation === epoch.current) setLoading(false);
    }
  }, [owner, bot.id]);

  useEffect(() => {
    void load();
    return () => { epoch.current++; };
  }, [load, revision]);

  const vaultById = new Map(vaults.map(vault => [vault.id, vault]));
  // 仅在加载成功且分页完结时才把未出现的已绑定 ID 断言为失效；未加载/加载失败不代表不存在。
  const fullyLoaded = listReady && nextPage === null;
  const isInvalid = (id: string) => fullyLoaded && !vaultById.has(id);
  const changed = !sameIdSet(target, bound);
  const tooMany = target.length > VAULT_BINDINGS_MAX;
  const canSave = !busy && !checking && !unknownTarget && !loading && changed && !tooMany;
  const locked = busy || checking || Boolean(unknownTarget);

  const toggle = (id: string) => {
    if (locked) return;
    setError(null);
    if (target.includes(id)) { setTarget(target.filter(item => item !== id)); return; }
    if (isInvalid(id)) { setError('已失效 Vault 不能重新绑定，请先移除'); return; }
    setTarget([...target, id]);
  };

  const save = async () => {
    if (!canSave) return;
    if (target.some(isInvalid)) { setError('已失效 Vault 须先移除后再保存'); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await owner.updateBotVaults(bot.id, target);
      const nextBound = result.data.bot.vaultIds ?? [];
      onUpdated(result.data.bot);
      setBound(nextBound);
      setTarget(nextBound);
      setNotice(result.cacheWarning ? 'Vault 绑定已更新，本地缓存写入失败，请刷新同步' : 'Vault 绑定已更新');
    } catch (caught) {
      const ui = toUiError(caught);
      setError(ui.message);
      if (unknownOutcome(ui.code)) setUnknownTarget(target);
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    if (!unknownTarget || checking) return;
    setChecking(true); setError(null);
    try {
      const result = await owner.checkBotVaults(bot.id, unknownTarget);
      const data = result.data;
      if (data.archived) { setNotice('Bot 已归档'); onClose(); return; }
      if (data.confirmed) {
        const nextBound = data.bot.vaultIds ?? [];
        onUpdated(data.bot);
        setBound(nextBound);
        setTarget(nextBound);
        setUnknownTarget(null);
        setNotice('Vault 绑定更新已确认');
      } else {
        setNotice('尚未确认目标绑定，请稍后再次核对；不会自动重发更新');
      }
    } catch (caught) {
      setError(`无法核对 Vault 绑定：${toUiError(caught).message}`);
    } finally {
      setChecking(false);
    }
  };

  const loadAuth = async (vaultId: string) => {
    const generation = epoch.current;
    setAuthLoading(before => ({ ...before, [vaultId]: true }));
    try {
      const result = await owner.listVaultAuthEntries(vaultId);
      if (generation !== epoch.current) return;
      setAuthEntries(before => ({ ...before, [vaultId]: result.data.authEntries }));
    } catch (caught) {
      if (generation === epoch.current) setError(toUiError(caught).message);
    } finally {
      if (generation === epoch.current) setAuthLoading(before => ({ ...before, [vaultId]: false }));
    }
  };

  const toggleAuth = (vaultId: string) => {
    if (expanded[vaultId]) { setExpanded(before => ({ ...before, [vaultId]: false })); return; }
    setExpanded(before => ({ ...before, [vaultId]: true }));
    if (!authEntries[vaultId] && !authLoading[vaultId]) void loadAuth(vaultId);
  };

  const vaultRow = (id: string, kind: 'current' | 'add') => {
    const vault = vaultById.get(id);
    const name = vault?.displayName ?? id;
    const selected = target.includes(id);
    const invalid = kind === 'current' && isInvalid(id);
    const label = kind === 'current' ? `${selected ? '解绑' : '保留绑定'} ${name}` : `${selected ? '取消绑定' : '绑定'} ${name}`;
    const trailing = kind === 'current' ? (selected ? '保留' : '解绑') : (selected ? '已选' : '绑定');
    const isExpanded = Boolean(expanded[id]);
    const entries = authEntries[id];
    return (
      <View key={`${kind}-${id}`} style={styles.item}>
        <Pressable accessibilityRole="button" accessibilityLabel={label}
          accessibilityState={{ selected, disabled: locked }} disabled={locked} onPress={() => toggle(id)}
          style={[styles.row, { borderColor: selected ? p.accent : p.line2, backgroundColor: selected ? p.active : p.card, opacity: locked ? 0.5 : 1 }]}>
          <Text numberOfLines={1} style={[type.rowName, { color: p.ink, flex: 1 }]}>{name}</Text>
          {invalid ? <Text style={[type.caption, { color: p.danger }]}>已失效</Text> : null}
          <Text style={[type.small, { color: selected ? p.accent : p.ink3 }]}>{trailing}</Text>
        </Pressable>
        {vault ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`凭据摘要 ${name}`} accessibilityState={{ expanded: isExpanded }}
            onPress={() => toggleAuth(id)} style={styles.authToggle}>
            <Text style={[type.small, { color: p.accent }]}>{isExpanded ? '收起凭据摘要 ▴' : '凭据摘要 ▾'}</Text>
          </Pressable>
        ) : null}
        {vault && isExpanded ? (
          <View style={styles.authBlock}>
            {authLoading[id] ? <Text style={[type.small, { color: p.ink3 }]}>正在读取凭据摘要…</Text>
              : !entries || entries.length === 0 ? <Text style={[type.small, { color: p.ink3 }]}>暂无凭据条目</Text>
                : entries.map(entry => (
                  <Text key={entry.id} numberOfLines={1} style={[type.small, { color: p.ink2 }]}>
                    {entry.displayName ?? entry.id}{entry.authKind ? ` · ${entry.authKind}` : ''}
                  </Text>
                ))}
          </View>
        ) : null}
      </View>
    );
  };

  const addable = vaults.filter(vault => !bound.includes(vault.id));

  return <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1, backgroundColor: p.main }}
    contentContainerStyle={{ paddingTop: Math.max(insets.top, 16) }}>
    <View style={[styles.screen, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      <View style={styles.header}>
        <Text style={[type.headerTitle, { color: p.ink }]}>Vaults · {bot.name}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭 Vault 管理" disabled={busy} onPress={onClose} style={styles.close}>
          <Text style={[type.rowName, { color: p.ink2 }]}>关闭</Text>
        </Pressable>
      </View>
      <Text style={[type.caption, { color: p.ink2 }]}>{SNAPSHOT_NOTICE}</Text>
      {loading && vaults.length === 0 ? <Text style={[type.small, { color: p.ink3 }]}>正在读取 Vault…</Text> : null}
      <Text style={[type.small, { color: p.ink2 }]}>当前绑定（已选 {target.length}/{VAULT_BINDINGS_MAX}）</Text>
      {bound.length === 0 ? <Text style={[type.small, { color: p.ink3 }]}>尚未绑定任何 Vault</Text> : null}
      {bound.map(id => vaultRow(id, 'current'))}
      <Text style={[type.small, { color: p.ink2 }]}>可选 Vault</Text>
      {listReady && !loading && vaults.length === 0 ? <Text style={[type.small, { color: p.ink3 }]}>当前 PAT 下暂无 Vault，请先在 QCA 平台配置</Text> : null}
      {addable.length === 0 && vaults.length > 0 ? <Text style={[type.small, { color: p.ink3 }]}>暂无已加载的可绑定 Vault</Text> : null}
      {addable.map(vault => vaultRow(vault.id, 'add'))}
      {nextPage ? (
        <Pressable accessibilityRole="button" accessibilityLabel="加载更多 Vault" disabled={busy || loading}
          onPress={() => { if (nextPage) void load(nextPage, true); }}
          style={[styles.row, { borderColor: p.line2, opacity: busy || loading ? 0.4 : 1 }]}>
          <Text style={[type.small, { color: p.ink2 }]}>{loading ? '正在加载…' : '加载更多 Vault…'}</Text>
        </Pressable>
      ) : null}
      {tooMany ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>最多绑定 {VAULT_BINDINGS_MAX} 个 Vault</Text> : null}
      {error ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{error}</Text> : null}
      {notice ? <Text style={[type.small, { color: p.ink2 }]}>{notice}</Text> : null}
      {unknownTarget ? (
        <Pressable accessibilityRole="button" accessibilityLabel="核对 Vault 绑定" disabled={checking} onPress={() => void check()}
          style={[styles.save, { backgroundColor: 'transparent', borderWidth: 0.5, borderColor: p.line2, opacity: checking ? 0.35 : 1 }]}>
          <Text style={[type.rowName, { color: p.accent }]}>{checking ? '核对中…' : '核对 Vault 绑定（只读）'}</Text>
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel="保存 Vault 绑定" disabled={!canSave} accessibilityState={{ disabled: !canSave }} onPress={() => void save()}
        style={[styles.save, { backgroundColor: p.accent, opacity: canSave ? 1 : 0.35 }]}>
        <Text style={[type.rowName, { color: p.accentInk }]}>{busy ? '保存中…' : '保存 Vault 绑定'}</Text>
      </Pressable>
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { paddingHorizontal: 20, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  close: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  item: { gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, borderWidth: 0.5, borderRadius: radius.option, paddingHorizontal: 12 },
  authToggle: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  authBlock: { paddingHorizontal: 12, paddingBottom: 4, gap: 2 },
  save: { minHeight: 48, borderRadius: radius.option, alignItems: 'center', justifyContent: 'center' },
});
