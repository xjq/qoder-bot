import { useEffect, useState } from 'react';
import tokens from '../theme/design-tokens.json' with { type: 'json' };
import { useTheme } from '../theme/store.js';
// 权威源 assets/brand/mascot-blink.svg 的同步副本（scripts/sync-assets.mjs 校验逐字节一致）。
import mascotSource from '../assets/mascot-blink.svg?raw';

// 工作区空态形象（设计系统 §6/§7.3）：品牌图标去掉白色底板后的角色本体。
// 参考稿自带 5.2s 固定周期的演示动画，这里只取图形：去掉演示样式，把两眼标记为可独立缩放的图层。
const MARKUP = mascotSource
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<style>[\s\S]*?<\/style>/, '')
  .replace(/^[\s\S]*?<svg[^>]*>/, '')
  .replace(/<\/svg>\s*$/, '')
  .replaceAll('class="eye eye-l"', 'class="qb-mascot-eye"')
  .replaceAll('class="eye eye-r"', 'class="qb-mascot-eye"');
const BLINK = tokens.motion.blink;

/**
 * 眨眼调度：首次延迟 → 随机间隔 → 闭合/保持/睁开；20% 概率二连眨。
 * 页面不可见或静态模式（motion=off 或系统减少动态效果）时停止并保持睁眼。
 */
export function useBlink(random = Math.random) {
  const { static: staticMode } = useTheme();
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (staticMode) { setClosed(false); return undefined; }
    let timer = null;
    let alive = true;
    const later = (delay, task) => { clearTimeout(timer); timer = setTimeout(() => { if (alive) task(); }, delay); };
    const interval = () => BLINK.intervalMs[0] + random() * (BLINK.intervalMs[1] - BLINK.intervalMs[0]);
    const blink = allowDouble => {
      setClosed(true);
      later(BLINK.closeMs + BLINK.holdMs, () => {
        setClosed(false);
        if (allowDouble && random() < BLINK.doubleBlinkChance) later(BLINK.doubleBlinkGapMs, () => blink(false));
        else later(interval(), () => blink(true));
      });
    };
    const start = () => { setClosed(false); later(BLINK.initialDelayMs, () => blink(true)); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') { clearTimeout(timer); setClosed(false); } else start(); };
    document.addEventListener('visibilitychange', onVisibility);
    start();
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [staticMode, random]);
  return closed;
}

// 装饰性元素：辅助技术不可感知、不可点击；品牌绿与眼睛黑白为固定色，不随主题主色变化。
export function WorkspaceMascot({ random = Math.random }) {
  const closed = useBlink(random);
  const size = tokens.size.workspaceMascot.desktop;
  return <svg className="qb-mascot" viewBox="192 192 640 640" width={size} height={size} aria-hidden="true" focusable="false"
    data-closed={closed || undefined} dangerouslySetInnerHTML={{ __html: MARKUP }} />;
}
