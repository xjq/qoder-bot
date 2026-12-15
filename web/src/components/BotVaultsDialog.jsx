import { useEffect, useState } from 'react';
import { sameIdSet, toggleMember } from '../group-chat.js';
import { VAULT_IDS_MAX, validVaultSelection } from '../vaults.js';
import { Dialog } from './Dialog.jsx';

// C181: read-only vault discovery + declarative full-set binding (v19). All names and URLs
// render as plain React text — never HTML, never clickable links, never secret bodies.
export function BotVaultsDialog({ bot, vaultItems, nextPage, listLoading, listError, entriesByVaultId = {}, onLoadEntries, onLoadMore, onReloadList, onUpdate, onCheck, onReloadBinding, bindingLoading, onClose, busy, error, unknown }) {
  const [selected, setSelected] = useState([]);
  const [touched, setTouched] = useState(false);
  const [expanded, setExpanded] = useState([]);
  const boundIds = Array.isArray(bot.vaultIds) ? bot.vaultIds : [];
  useEffect(() => {
    setSelected(Array.isArray(bot.vaultIds) ? bot.vaultIds : []);
    setTouched(false);
  }, [bot]);
  const loadedIds = Array.isArray(vaultItems) ? vaultItems.map(vault => vault.id) : [];
  const complete = Array.isArray(vaultItems) && nextPage === null;
  const missing = boundIds.filter(id => !loadedIds.includes(id));
  // Opening the dialog is never a pending change: only an explicit edit makes it dirty.
  const dirty = touched && !sameIdSet(selected, boundIds);
  const valid = validVaultSelection(selected);
  const toggle = vaultId => { setTouched(true); setSelected(toggleMember(selected, vaultId)); };
  const toggleSummary = vaultId => {
    const open = !expanded.includes(vaultId);
    setExpanded(before => open ? [...before, vaultId] : before.filter(id => id !== vaultId));
    const summary = entriesByVaultId[vaultId];
    if (open && (!summary || summary.status === 'error')) onLoadEntries?.(vaultId);
  };
  const submit = event => {
    event.preventDefault();
    if (!dirty || !valid || busy || unknown || bindingLoading) return;
    void onUpdate(bot, selected);
  };
  return <Dialog title="管理 Vaults" onClose={onClose} busy={busy} className="qb-create-dialog">
    <form className="qb-form" onSubmit={submit}>
      <p className="qb-note">「{bot.name}」的 Vault 变更仅对之后新建的会话生效；当前会话沿用创建时快照，不会被重置或打断。</p>
      {listLoading && !Array.isArray(vaultItems) && <p className="qb-note" role="status">正在加载 Vault 列表…</p>}
      {listError && <><p role="alert" className="qb-error">{listError.message}</p><button type="button" className="qb-secondary" disabled={listLoading || busy} onClick={() => onReloadList?.()}>重新加载</button></>}
      {Array.isArray(vaultItems) && <div className="qb-member-block">
        <span className="bt-field-label">可用 Vaults（已选 {selected.length}/{VAULT_IDS_MAX}）</span>
        {complete && !vaultItems.length && <p className="qb-note">QCA 平台暂无可用 Vault，请先在 QCA 平台配置。</p>}
        <div className="qb-member-choices" role="group" aria-label="可用 Vaults">
          {vaultItems.map(vault => {
            const summary = entriesByVaultId[vault.id];
            const open = expanded.includes(vault.id);
            return <div key={vault.id} className="qb-vault-item">
              <label className="qb-member-choice">
                <input type="checkbox" aria-label={`选择 Vault ${vault.displayName}`} checked={selected.includes(vault.id)} disabled={busy || unknown} onChange={() => toggle(vault.id)} />
                <span className="qb-member-name">{vault.displayName}</span><span className="qb-vault-id">{vault.id}</span>
              </label>
              <button type="button" className="qb-secondary qb-vault-summary-toggle" aria-expanded={open} onClick={() => toggleSummary(vault.id)}>凭据摘要</button>
              {open && <div className="qb-vault-summary">
                {(!summary || summary.status === 'loading') && <p className="qb-note" role="status">正在读取凭据摘要…</p>}
                {summary?.status === 'error' && <><p role="alert" className="qb-error">{summary.error.message}</p><button type="button" className="qb-secondary" onClick={() => onLoadEntries?.(vault.id)}>重试摘要</button></>}
                {summary?.status === 'ready' && <>
                  <p className="qb-note">共 {summary.entries.length} 条凭据（仅元数据，不含任何秘密正文）</p>
                  {summary.entries.map(entry => <p key={entry.id} className="qb-vault-entry">
                    <span className="qb-vault-entry-name">{entry.displayName}</span>
                    <span className="qb-vault-entry-kind">{entry.authKind}</span>
                    <span className="qb-vault-entry-url">{entry.mcpServerUrl}</span>
                  </p>)}
                </>}
              </div>}
            </div>;
          })}
        </div>
        {nextPage && <button type="button" className="qb-secondary" disabled={listLoading || busy || unknown} onClick={() => onLoadMore?.()}>加载更多 Vaults</button>}
      </div>}
      {missing.length > 0 && <div className="qb-member-block">
        <span className="bt-field-label">待核对 Vault</span>
        <div className="qb-member-choices" role="group" aria-label="待核对 Vault">
          {missing.map(id => <label key={id} className="qb-member-choice" data-missing="true">
            <input type="checkbox" aria-label={`保留绑定 ${id}`} checked={selected.includes(id)} disabled={busy || unknown} onChange={() => toggle(id)} />
            <span className="qb-vault-id">{id}</span>
            <span className="qb-speaker-archived">{complete ? '未知/已移除' : '未在已加载页中找到'}</span>
          </label>)}
        </div>
        <p className="qb-note">{complete ? '这些绑定不在当前 Vault 列表中，可能已被移除；取消勾选并保存即可解绑。' : '列表尚未完整加载，暂不能断定这些绑定已移除；保存会按全量集合保留勾选的绑定。'}</p>
      </div>}
      {!valid && <p role="alert" className="qb-error">Vault 绑定需为 0–{VAULT_IDS_MAX} 个不重复的标识</p>}
      {error && <p role="alert" className="qb-error">{error.message}</p>}
      {error?.code === 'BOT_UPDATE_CONFLICT' && <button type="button" className="qb-secondary" disabled={busy || bindingLoading} onClick={() => void onReloadBinding?.(bot)}>{bindingLoading ? '正在重新读取云端绑定' : '重新读取云端绑定（丢弃草稿）'}</button>}
      {unknown && <button type="button" className="qb-secondary" disabled={busy} onClick={() => void onCheck(bot)}>{busy ? '正在核对 Vaults' : '核对 Vaults'}</button>}
      {busy && !unknown && <p className="qb-note" role="status">正在保存 Vault 绑定…</p>}
      <div className="qb-dialog-actions">
        <button type="button" className="qb-secondary" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className="qb-primary" disabled={!dirty || !valid || busy || unknown || bindingLoading}>{busy && !unknown ? '正在保存' : '保存绑定'}</button>
      </div>
    </form>
  </Dialog>;
}