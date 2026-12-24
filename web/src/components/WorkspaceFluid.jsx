import { memo, useEffect, useState } from 'react';

// 工作区主题色流体背景（设计系统 §7.2）。颜色与轨迹全部由 CSS 变量/关键帧驱动，
// 本组件不读取聊天状态：组件经 memo 隔离，SSE 增量、输入草稿与消息列表重渲染都不会重建流体层。
// 唯一的 React 状态是页面可见性，用于在不可见时暂停循环。
export const WorkspaceFluid = memo(function WorkspaceFluid() {
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden');
  useEffect(() => {
    const sync = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);
  return <div className="qb-fluid" aria-hidden="true" data-paused={hidden || undefined}>
    <span className="qb-fluid-layer" data-layer="a" />
    <span className="qb-fluid-layer" data-layer="b" />
  </div>;
});
