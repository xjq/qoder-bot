import { useEffect, useRef, useState } from 'react';
import { AppearanceSection } from './AppearanceSection.jsx';
import { Dialog } from './Dialog.jsx';
import { UpdateStatus } from './UpdateDialog.jsx';

export function ConfigDialog({ configured, disconnectedNotice = false, onSubmit, onDisconnect, onClose, onRetry, error, busy = false }) {
  const [pat, setPat] = useState('');
  const [pending, setPending] = useState(false);
  const guard = useRef(false);
  useEffect(() => {
    if ((error?.code === 'CLOUD_ERROR' && error.status === 0) || error?.name === 'AbortError') setPat('');
  }, [error]);
  const submit = async event => {
    event.preventDefault();
    if (guard.current || !pat.trim()) return;
    guard.current = true; setPending(true);
    try { if (await onSubmit(pat.trim())) setPat(''); }
    finally { guard.current = false; setPending(false); }
  };
  const waiting = pending || busy;
  const desktop = globalThis.qoderbot !== undefined;
  // 未连接：不可关闭的强制连接弹窗，保留重试、清除已保存 PAT、外观与桌面应用更新入口。
  // 已连接：只用于「更新 PAT」的紧凑小窗，外观、更新与断开连接均由侧栏设置菜单承担。
  return <Dialog title={configured ? '更新 PAT' : '连接 Qoder Cloud Agents'} className={configured ? 'qb-pat-dialog' : undefined} onClose={configured ? onClose : undefined} busy={waiting}>
    <form onSubmit={submit} className="qb-form">
      <p className="qb-note">{desktop
        ? '连接成功后，PAT 将由桌面客户端通过系统保护加密（Windows 使用 DPAPI），本机仅保存密文，重启验证后恢复。系统保护不能防御同一用户下的所有恶意程序；界面不会保存或回填凭据。'
        : '连接成功后，PAT 将由后端明文保存到本机 SQLite，重启自动恢复。可读取数据库文件的人也能读取 PAT；界面不会保存或回填凭据。'}</p>
      <label className="bt-field"><span className="bt-field-label">Qoder PAT</span><input className="bt-input" aria-label="Qoder PAT" type="password" value={pat} onChange={event => setPat(event.target.value)} autoComplete="off" spellCheck={false} disabled={waiting} required /></label>
      {error && <p role="alert" className="qb-error">{error.message}</p>}
      {error && onRetry && <button type="button" className="qb-secondary" disabled={waiting} onClick={onRetry}>{desktop ? '重新检查连接' : '重新检查后端'}</button>}
      <button className="qb-primary" type="submit" disabled={waiting || !pat.trim()}>{waiting ? '正在验证并同步云端状态' : configured ? '更新连接' : '连接'}</button>
      {disconnectedNotice && !error && <p role="status" className="qb-note">已删除本机保存的 PAT；聊天缓存仍保留，云端任务可能继续执行或计费。</p>}
      {!configured && onDisconnect && <div className="qb-disconnect"><p className="qb-note">删除本机保存的 PAT，但保留聊天缓存；不会撤销云端 PAT 或停止已提交云任务。</p><button type="button" className="qb-danger-button" disabled={waiting} onClick={() => void onDisconnect()}>清除已保存的 PAT</button></div>}
    </form>
    {!configured && <AppearanceSection />}
    {!configured && desktop && <section className="qb-appearance"><h3 className="qb-appearance-title">应用更新</h3><UpdateStatus /></section>}
  </Dialog>;
}
