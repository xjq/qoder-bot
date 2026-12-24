import { useId, useRef, useState } from 'react';
import { ACCENTS, ACCENT_IDS, APPEARANCES, CUSTOM_ACCENT, MOTIONS, parseColor } from '../theme/resolver.js';
import { setThemePreference, useTheme } from '../theme/store.js';

// 设置弹窗内的「外观」分区（设计系统 §4.4）：外观模式、主题主色（5 预设 + 自定义）、动态效果。
// 任意改动即时生效且不关闭弹窗；主题只存在于本浏览器，不进入 PAT、云端或任何请求。
const APPEARANCE_LABELS = { system: '跟随系统', light: '浅色', dark: '深色' };
const MOTION_LABELS = { system: '跟随系统', off: '关闭动效' };
const CUSTOM_HINT = '#RRGGBB';

export function AppearanceSection() {
  const id = useId();
  const theme = useTheme();
  const { preferences } = theme;
  const [customText, setCustomText] = useState(() => preferences.customAccent ?? '');
  // 合法的 #RRGGBB（规范为大写）；非法输入保留原文，由下方提示表达。
  const customColor = parseColor(customText.trim()) ? customText.trim().toUpperCase() : null;
  const customValid = !!customColor;
  const picker = useRef(null);

  const choose = (event, patch) => { if (event.target.checked) setThemePreference(patch); };
  // 合法的 #RRGGBB 才生效并切换到自定义；非法输入保留原文并提示，不改动当前主色。
  const editCustom = text => {
    setCustomText(text);
    if (parseColor(text.trim())) setThemePreference({ accent: CUSTOM_ACCENT, customAccent: text.trim().toUpperCase() });
  };
  const chooseCustom = event => {
    if (!event.target.checked) return;
    if (customColor) setThemePreference({ accent: CUSTOM_ACCENT, customAccent: customColor });
    else picker.current?.click(); // 尚无合法自定义色：直接打开系统色盘，而不是选中一个没有颜色的选项
  };
  const customInvalid = customText.trim() !== '' && !customValid;

  return <section className="qb-appearance" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`} className="qb-appearance-title">外观</h3>
    <fieldset className="qb-pref"><legend className="qb-pref-label">外观模式</legend>
      <div className="qb-segment">{APPEARANCES.map(value => <label key={value} className="qb-segment-option">
        <input type="radio" name={`${id}-appearance`} value={value} checked={preferences.appearance === value} onChange={event => choose(event, { appearance: value })} />
        <span>{APPEARANCE_LABELS[value]}</span>
      </label>)}</div>
    </fieldset>
    <fieldset className="qb-pref"><legend className="qb-pref-label">主题主色</legend>
      <div className="qb-swatches">{[...ACCENT_IDS, CUSTOM_ACCENT].map(value => {
        const preset = ACCENTS[value];
        const color = preset?.seed ?? preferences.customAccent;
        return <label key={value} className="qb-swatch-option">
          <input type="radio" name={`${id}-accent`} value={value} checked={preferences.accent === value} onChange={event => (preset ? choose(event, { accent: value }) : chooseCustom(event))} />
          <span className="qb-swatch" style={{ '--qb-swatch': color ?? 'transparent' }} data-empty={color ? undefined : ''} aria-hidden="true" />
          <span className="qb-swatch-name">{preset?.label ?? '自定义'}</span>
        </label>;
      })}</div>
      <div className="qb-custom-color">
        <input ref={picker} type="color" aria-label="自定义颜色选择器" value={preferences.customAccent ?? '#888888'} onChange={event => editCustom(event.target.value)} />
        <input type="text" className="bt-input qb-custom-input" aria-label="自定义颜色" placeholder={CUSTOM_HINT} value={customText} spellCheck={false} autoComplete="off"
          aria-invalid={customInvalid || undefined} aria-describedby={customInvalid ? `${id}-custom-error` : undefined} onChange={event => editCustom(event.target.value)} />
      </div>
      {customInvalid && <p id={`${id}-custom-error`} role="alert" className="qb-error">请输入 6 位十六进制颜色，例如 #4169DC；当前主色未改变。</p>}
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
