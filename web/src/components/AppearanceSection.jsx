import { useId } from 'react';
import { APPEARANCES, MOTIONS } from '../theme/resolver.js';
import { setThemePreference, useTheme } from '../theme/store.js';

// 未连接弹窗内的「外观」分区（设计系统 §4.4）：固定浅/深色板，提供外观模式与动态效果设置。
// 任意改动即时生效且不关闭弹窗；偏好只存在于本浏览器，不进入 PAT、云端或任何请求。
// 已连接后外观改由侧栏设置菜单的二级菜单切换，文案常量由两处共用。
export const APPEARANCE_LABELS = { system: '跟随系统', light: '浅色', dark: '深色' };
export const MOTION_LABELS = { system: '跟随系统', off: '关闭动效' };

export function AppearanceSection() {
  const id = useId();
  const theme = useTheme();
  const { preferences } = theme;
  const choose = (event, patch) => { if (event.target.checked) setThemePreference(patch); };

  return <section className="qb-appearance" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`} className="qb-appearance-title">外观</h3>
    <fieldset className="qb-pref"><legend className="qb-pref-label">外观模式</legend>
      <div className="qb-segment">{APPEARANCES.map(value => <label key={value} className="qb-segment-option">
        <input type="radio" name={`${id}-appearance`} value={value} checked={preferences.appearance === value} onChange={event => choose(event, { appearance: value })} />
        <span>{APPEARANCE_LABELS[value]}</span>
      </label>)}</div>
    </fieldset>
    <fieldset className="qb-pref"><legend className="qb-pref-label">动态效果</legend>
      <div className="qb-segment">{MOTIONS.map(value => <label key={value} className="qb-segment-option">
        <input type="radio" name={`${id}-motion`} value={value} checked={preferences.motion === value} onChange={event => choose(event, { motion: value })} />
        <span>{MOTION_LABELS[value]}</span>
      </label>)}</div>
      {theme.systemReducedMotion && <p className="qb-note">系统已开启「减少动态效果」，当前以静态模式显示。</p>}
    </fieldset>
    {!theme.saved && <p role="alert" className="qb-error">外观偏好未能写入本浏览器的本地存储，本次选择仅在当前页面有效。</p>}
  </section>;
}
