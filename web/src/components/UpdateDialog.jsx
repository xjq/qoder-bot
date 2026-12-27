import { useEffect, useState } from 'react';
import { Dialog } from './Dialog.jsx';
import { apiRequest } from '../api.js';

export const UPDATE_STATE_TEXT = {
  idle: '尚未检查更新',
  checking: '正在检查更新…',
  available: '发现新版本，准备下载',
  downloading: '正在下载新版本',
  downloaded: '新版本已下载并通过 sha512 校验',
  installing: '正在重启安装…',
  'up-to-date': '已是最新版本',
};
export const UPDATE_ERROR_TEXT = {
  UPDATE_CHECK_FAILED: '检查更新失败，请稍后重试；当前版本不受影响。',
  UPDATE_DOWNLOAD_FAILED: '更新下载失败，当前版本与本机数据不受影响。',
  UPDATE_CHECKSUM_MISMATCH: '更新包 sha512 校验失败，已拒绝安装。',
  UPDATE_FEED_INVALID: '更新源信息无效，已拒绝安装。',
  UPDATE_REDIRECT_BLOCKED: '更新下载重定向越界，已中止且不会改用其他来源。',
  UPDATE_PLATFORM_UNSUPPORTED: '当前平台不支持应用内更新。',
  UPDATE_UNAVAILABLE: '更新组件不可用，请检查应用安装完整性。',
};

// 桌面应用更新区：打开后只读查询本机更新状态并每秒轮询，绝不自动触发检查，
// 以免把已下载（用户点了稍后）的更新重置回检查中，丢失「重启安装」入口。
export function UpdateStatus() {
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
  return <div className="qb-update-body">
    <p className="qb-note">当前版本 {info?.currentVersion ?? '…'}{info?.version ? `，新版本 ${info.version}` : ''}。{statusText}{phase === 'downloading' && info?.progress !== null && info?.progress !== undefined ? `（${Math.round(info.progress)}%）` : ''}</p>
    {failure && <p role="alert" className="qb-error">{failure.message}</p>}
    <p className="qb-note">更新仅来自固定的 GitHub Releases 源并校验 sha512。安装包未签名，安装时 Windows SmartScreen 可能弹出警告，属预期现象。</p>
    <div className="qb-update-actions">
      <button type="button" className="qb-secondary" disabled={busy} onClick={() => void act('/api/desktop/update/check')}>{phase === 'checking' ? '正在检查…' : '检查更新'}</button>
      {phase === 'downloaded' && <button type="button" className="qb-primary" disabled={acting} onClick={() => void act('/api/desktop/update/install')}>重启安装新版本</button>}
    </div>
  </div>;
}

/** 桌面端「应用更新」紧凑小窗；仅由设置菜单的「检查更新」打开，Web 形态不渲染。 */
export function UpdateDialog({ onClose }) {
  return <Dialog title="应用更新" className="qb-update-dialog" onClose={onClose}><UpdateStatus /></Dialog>;
}
