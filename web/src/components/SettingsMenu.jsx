import { useEffect, useRef, useState } from 'react';
import { CheckIcon, ChevronRightIcon, GearIcon } from '../dsbot-ui/icons.jsx';
import { APPEARANCES, MOTIONS } from '../theme/resolver.js';
import { setThemePreference, useTheme } from '../theme/store.js';
import { APPEARANCE_LABELS, MOTION_LABELS } from './AppearanceSection.jsx';

// 侧栏底栏「设置」的原地紧凑菜单（Issue 113）：外观、动态效果各带一个二级菜单，
// 其后是更新 PAT 与断开连接；应用更新入口只在桌面壳（globalThis.qoderbot）内出现。
// 外观改动只走主题状态源，不触碰会话、SSE 或草稿。
const SUBMENUS = [
  { key: 'appearance', field: 'appearance', label: '外观', options: APPEARANCES, labels: APPEARANCE_LABELS, menuLabel: '外观选项' },
  { key: 'motion', field: 'motion', label: '动态效果', options: MOTIONS, labels: MOTION_LABELS, menuLabel: '动态效果选项' },
];
const MOVES = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
const isDesktop = () => globalThis.qoderbot !== undefined;

export function SettingsMenu({ disabled = false, open = false, onOpenChange, onUpdatePat, onCheckUpdate, onDisconnect }) {
  const [submenu, setSubmenu] = useState(null);
  const anchor = useRef(null);
  const menu = useRef(null);
  const trigger = useRef(null);
  // 当前二级菜单由什么带开：hover（鼠标移入）、click（触屏点按）、pointer（鼠标点击）或 keyboard（方向键/Enter）。
  // 只有触屏再次点按或键盘再次确认才会把它切换回去：鼠标移入已展开的二级菜单不应被同一菜单项上的点击收起。
  // 键盘展开时焦点在二级菜单内，鼠标移到别处也不抢走。
  const origin = useRef(null);
  // 键盘或点击打开二级菜单时记下目标，待二级菜单挂载后再把焦点移入。
  const focusInto = useRef(null);
  const theme = useTheme();

  const hideSubmenu = () => { origin.current = null; focusInto.current = null; setSubmenu(null); };
  const close = (focus = false) => { hideSubmenu(); onOpenChange?.(false); if (focus) trigger.current?.focus(); };
  const run = action => { close(true); action?.(); };
  // 鼠标移入带开的二级菜单不挪动焦点；键盘或点击带开时把焦点移入当前选中项。
  const openSubmenu = (key, by) => { origin.current = by; focusInto.current = by === 'hover' ? null : key; setSubmenu(key); };
  const toggleSubmenu = (key, event) => {
    if (submenu === key && ['click', 'keyboard'].includes(origin.current)) { hideSubmenu(); event.currentTarget.focus(); }
    else openSubmenu(key, event.detail === 0 ? 'keyboard' : submenu === key ? 'pointer' : 'click');
  };
  const focusWithin = () => menu.current?.querySelector('[data-submenu]')?.contains(document.activeElement);
  const hover = (key, entry) => {
    if (origin.current === 'keyboard' && focusWithin()) return;
    if (key !== submenu) {
      // 二级菜单即将卸载时把焦点挪到鼠标所在的菜单项，避免焦点落回 body。
      if (focusWithin()) entry.querySelector('[role="menuitem"]')?.focus({ preventScroll: true });
      if (key === null) hideSubmenu(); else openSubmenu(key, 'hover');
    }
  };

  useEffect(() => {
    if (!open) { hideSubmenu(); return; }
    menu.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
    const outside = event => { if (!anchor.current?.contains(event.target)) onOpenChange?.(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, onOpenChange]);
  useEffect(() => {
    if (!submenu || focusInto.current !== submenu) return;
    focusInto.current = null;
    const inner = menu.current?.querySelector(`[data-submenu="${submenu}"]`);
    (inner?.querySelector('[aria-checked="true"]') ?? inner?.querySelector('[role="menuitemradio"]'))?.focus();
  }, [submenu]);

  const keyDown = event => {
    if (event.key === 'Escape') {
      // 只收起菜单：不冒泡到外层（窄屏抽屉的 Escape 会关掉整个抽屉）。
      event.preventDefault(); event.stopPropagation();
      const scope = event.target.closest('[role="menu"]');
      const entry = scope !== event.currentTarget ? scope?.closest('.qb-settings-entry') : null;
      if (entry) { hideSubmenu(); entry.querySelector('[role="menuitem"]')?.focus(); }
      else close(true);
      return;
    }
    if (event.key === 'Tab') { close(); return; }
    const scope = event.target.closest('[role="menu"]');
    if (!scope) return;
    const inner = scope !== event.currentTarget;
    if (inner && event.key === 'ArrowLeft') {
      event.preventDefault(); hideSubmenu();
      scope.closest('.qb-settings-entry')?.querySelector('[role="menuitem"]')?.focus();
      return;
    }
    const entry = event.target.closest('.qb-settings-entry');
    if (!inner && event.key === 'ArrowRight' && entry) {
      event.preventDefault(); openSubmenu(entry.dataset.entry, 'keyboard');
      return;
    }
    if (!MOVES.includes(event.key)) return;
    event.preventDefault();
    const items = [...scope.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')].filter(item => !item.disabled && item.closest('[role="menu"]') === scope);
    if (!items.length) return;
    const current = items.indexOf(document.activeElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[index].focus();
  };

  return <div className="qb-settings-anchor" ref={anchor}>
    <button type="button" ref={trigger} className="bt-round" aria-label="设置" title="设置" aria-haspopup="menu" aria-expanded={open} onClick={() => { if (open) close(); else onOpenChange?.(true); }}><GearIcon /></button>
    {open && <div ref={menu} className="qb-settings-menu" role="menu" aria-label="设置菜单" onKeyDown={keyDown}>
      {SUBMENUS.map(sub => {
        const current = sub.labels[theme.preferences[sub.field]];
        return <div key={sub.key} className="qb-settings-entry" data-entry={sub.key} onMouseEnter={event => hover(sub.key, event.currentTarget)}>
          <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={submenu === sub.key} onClick={event => toggleSubmenu(sub.key, event)}>{sub.label}</button>
          {/* 当前取值简写放在菜单项之外并对辅助技术隐藏：菜单项名称恒为「外观」「动态效果」。 */}
          <span className="qb-settings-value" aria-hidden="true">{current}<ChevronRightIcon /></span>
          {submenu === sub.key && <div className="qb-settings-submenu" role="menu" aria-label={sub.menuLabel} data-submenu={sub.key}>
            {sub.options.map(value => {
              const checked = theme.preferences[sub.field] === value;
              return <button key={value} type="button" role="menuitemradio" aria-checked={checked} onClick={() => { setThemePreference({ [sub.field]: value }); }}>
                <span>{sub.labels[value]}</span>{checked && <CheckIcon />}
              </button>;
            })}
            {sub.key === 'motion' && theme.systemReducedMotion && <p className="qb-settings-hint">系统已开启减少动态效果</p>}
          </div>}
        </div>;
      })}
      <div role="separator" className="qb-settings-sep" />
      {isDesktop() && <button type="button" role="menuitem" onMouseEnter={event => hover(null, event.currentTarget)} onClick={() => run(onCheckUpdate)}>检查更新</button>}
      <button type="button" role="menuitem" disabled={disabled} onMouseEnter={event => hover(null, event.currentTarget)} onClick={() => run(onUpdatePat)}>更新 PAT</button>
      <button type="button" role="menuitem" className="qb-settings-danger" disabled={disabled} title="删除本机保存的 PAT，保留聊天缓存；不会撤销云端 PAT 或停止云任务" onMouseEnter={event => hover(null, event.currentTarget)} onClick={() => run(onDisconnect)}>断开连接</button>
      {!theme.saved && <p role="alert" className="qb-settings-alert">外观偏好未能写入本浏览器的本地存储，本次选择仅在当前页面有效。</p>}
    </div>}
  </div>;
}
