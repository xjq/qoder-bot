import { useEffect, useRef, useState } from 'react';
import { AppearanceSection } from './AppearanceSection.jsx';
import { Dialog } from './Dialog.jsx';
import { apiRequest } from '../api.js';

const UPDATE_STATE_TEXT = {
  idle: '尚未检查更新',
  checking: '正在检查更新…',
  available: '发现新版本，准备下载',
  downloading: '正在下载新版本',
  downloaded: '新版本已下载并通过 sha512 校验',
  installing: '正在重启安装…',
  'up-to-date': '已是最新版本',
};
const UPDATE_ERROR_TEXT = {
  UPDATE_CHECK_FAILED: '检查更新失败，请稍后重试；当前版本不受影响。',
  UPDATE_DOWNLOAD_FAILED: '更新下载失败，当前版本与本机数据不受影响。',
  UPDATE_CHECKSUM_MISMATCH: '更新包 sha512 校验失败，已拒绝安装。',
  UPDATE_FEED_INVALID: '更新源信息无效，已拒绝安装。',
  UPDATE_REDIRECT_BLOCKED: '更新下载重定向越界，已中止且不会改用其他来源。',
  UPDATE_PLATFORM_UNSUPPORTED: '当前平台不支持应用内更新。',
  UPDATE_UNAVAILABLE: '更新组件不可用，请检查应用安装完整性。',
};

function UpdateSection() {
  const [info, setInfo] = useState(null);
  const [failure, setFailure] = useState(null);
  const [acting, setActing] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const data = await apiRequest('/api/desktop/update');
        if (alive) { setInfo(data); setFailure(null); }
      } catch (error) {
        if (alive && error?.name !== 'AbortError') setFailure(error);
      }
    };
    void load();
    // Local IPC state query only while the dialog is open; never polls the update feed.
    const timer = setInterval(load, 1000);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  const act = async path => {
    if (acting) return;
    setActing(true);
    try {
      const data = await apiRequest(path, { method: 'POST', body: {} });
      setInfo(data); setFailure(null);
    } catch (error) {
      if (error?.name !== 'AbortError') setFailure(error);
    } finally { setActing(false); }
  };
  const phase = info?.state;
  const busy = acting || ['checking', 'downloading', 'installing'].includes(phase);
  const statusText = phase === 'error'
    ? (UPDATE_ERROR_TEXT[info?.errorCode] ?? `更新异常（${info?.errorCode ?? '未知'}）`)
    : (UPDATE_STATE_TEXT[phase] ?? '正在读取更新状态…');
  return <div className="qb-disconnect">
    <p className="qb-note"><strong>应用更新</strong></p>
    <p className="qb-note">当前版本 {info?.currentVersion ?? '…'}{info?.version ? `，新版本 ${info.version}` : ''}。{statusText}{phase === 'downloading' && info?.progress !== null && info?.progress !== undefined ? `（${Math.round(info.progress)}%）` : ''}</p>
    {failure && <p role="alert" className="qb-error">{failure.message}</p>}
    <p className="qb-note">更新仅来自固定的 GitHub Releases 源并校验 sha512。安装包未签名，安装时 Windows SmartScreen 可能弹出警告，属预期现象。</p>
    <button type="button" className="qb-secondary" disabled={busy} onClick={() => void act('/api/desktop/update/check')}>{phase === 'checking' ? '正在检查…' : '检查更新'}</button>
    {phase === 'downloaded' && <button type="button" className="qb-primary" disabled={acting} onClick={() => void act('/api/desktop/update/install')}>重启安装新版本</button>}
  </div>;
}

export function ConfigDialog({ configured, onSubmit, onDisconnect, onClose, onRetry, error, busy = false }) {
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
  // 已连接后升级为「设置」：连接、外观与桌面应用更新同处一个弹窗；未连接时保持原有强制连接标题。
  return <Dialog title={configured ? '设置' : '连接 Qoder Cloud Agents'} onClose={configured ? onClose : undefined} busy={waiting}>
    <form onSubmit={submit} className="qb-form">
      <p className="qb-note">{desktop
        ? '连接成功后，PAT 将由桌面客户端通过系统保护加密（Windows 使用 DPAPI），本机仅保存密文，重启验证后恢复。系统保护不能防御同一用户下的所有恶意程序；界面不会保存或回填凭据。'
        : '连接成功后，PAT 将由后端明文保存到本机 SQLite，重启自动恢复。可读取数据库文件的人也能读取 PAT；界面不会保存或回填凭据。'}</p>
      <label className="bt-field"><span className="bt-field-label">Qoder PAT</span><input className="bt-input" aria-label="Qoder PAT" type="password" value={pat} onChange={event => setPat(event.target.value)} autoComplete="off" spellCheck={false} disabled={waiting} required /></label>
      {error && <p role="alert" className="qb-error">{error.message}</p>}
      {error && onRetry && <button type="button" className="qb-secondary" disabled={waiting} onClick={onRetry}>{desktop ? '重新检查连接' : '重新检查后端'}</button>}
      <button className="qb-primary" type="submit" disabled={waiting || !pat.trim()}>{waiting ? '正在验证并同步云端状态' : configured ? '更新连接' : '连接'}</button>
      {onDisconnect && <div className="qb-disconnect"><p className="qb-note">删除本机保存的 PAT，但保留聊天缓存；不会撤销云端 PAT 或停止已提交云任务。</p><button type="button" className="qb-danger-button" disabled={waiting} onClick={() => void onDisconnect()}>{configured ? '断开连接' : '清除已保存的 PAT'}</button></div>}
    </form>
    <AppearanceSection />
    {desktop && <UpdateSection />}
  </Dialog>;
}
