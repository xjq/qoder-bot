// 主题状态源：本地偏好 + 系统深浅/减少动态效果 → 解析结果。换主题只更新表现层，
// 不触发会话、SSE、分页或草稿的任何业务状态。
import { useSyncExternalStore } from 'react';
import { applyTheme } from './css-vars.js';
import { normalizePreferences, readPreferences, themeStorage, writePreferences } from './preferences.js';
import { resolveTheme } from './resolver.js';

const DARK_QUERY = '(prefers-color-scheme: dark)';
const REDUCE_QUERY = '(prefers-reduced-motion: reduce)';

/** 每个输入键对应一个系统媒体查询；`window` 缺失或不支持时视为未匹配。 */
function watchMedia(window, onMediaChange) {
  if (!window?.matchMedia) return null;
  const lists = { systemScheme: window.matchMedia(DARK_QUERY), systemReducedMotion: window.matchMedia(REDUCE_QUERY) };
  for (const list of Object.values(lists)) list.addEventListener?.('change', onMediaChange);
  return {
    read: () => ({ systemScheme: lists.systemScheme.matches ? 'dark' : 'light', systemReducedMotion: lists.systemReducedMotion.matches }),
    stop: () => { for (const list of Object.values(lists)) list.removeEventListener?.('change', onMediaChange); },
  };
}

export function createThemeController({ root = globalThis.document?.documentElement, storage = themeStorage(), window = globalThis.window } = {}) {
  const listeners = new Set();
  const { value: stored } = readPreferences(storage);
  let preferences = stored;
  let saved = true;
  let snapshot = null;
  const media = watchMedia(window, () => refresh());

  const resolve = () => {
    const system = media?.read() ?? { systemScheme: 'light', systemReducedMotion: false };
    return resolveTheme({ ...preferences, ...system });
  };
  // 首次调用即把主题写入文档，React 渲染前生效。
  const publish = theme => {
    if (root) applyTheme(root, theme, root.ownerDocument?.body);
    snapshot = Object.freeze({
      preferences: Object.freeze({ ...preferences }),
      mode: theme.mode,
      systemReducedMotion: media?.read().systemReducedMotion ?? false,
      static: theme.static,
      saved,
    });
    for (const listener of listeners) listener();
  };
  const refresh = () => publish(resolve());

  return {
    getSnapshot: () => { if (!snapshot) refresh(); return snapshot; },
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    /** 任意改动即时生效且不关闭弹窗；返回是否已持久化，由界面决定是否提示。 */
    setPreference(patch) {
      preferences = normalizePreferences({ ...preferences, ...patch }).value;
      saved = writePreferences(preferences, storage);
      refresh();
      return saved;
    },
    refresh,
  };
}

let controller = null;
/** 应用启动时调用一次；重复调用返回同一控制器。 */
export function startTheme() {
  controller ??= createThemeController();
  controller.refresh();
  return controller;
}
const instance = () => (controller ??= startTheme());
export const subscribeTheme = listener => instance().subscribe(listener);
export const getThemeSnapshot = () => instance().getSnapshot();
export const setThemePreference = patch => instance().setPreference(patch);

/** 主题状态 Hook；组件只在主题相关状态变化时重渲染。 */
export function useTheme() {
  return useSyncExternalStore(subscribeTheme, getThemeSnapshot, getThemeSnapshot);
}
