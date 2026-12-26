// 主题偏好的受控输入与本地存储：只接受受控外观模式与动效枚举。
import { APPEARANCES, MOTIONS } from './resolver.js';

/** 仅本安装实例（本浏览器）保存；不进入 PAT、云 Bot description、消息缓存、QCA 请求或 HTTP/SSE 协议。 */
export const THEME_STORAGE_KEY = 'qoderbot:theme:v1';

export const DEFAULT_PREFERENCES = Object.freeze({
  profile: 'console', appearance: 'system', motion: 'system',
});

/**
 * 把任意输入收敛为合法偏好。未知键、旧版主色键与非法枚举一律忽略或回退默认值，不抛异常。
 */
export function normalizePreferences(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { value: DEFAULT_PREFERENCES, valid: false };
  const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
  const value = {
    profile: input.profile === DEFAULT_PREFERENCES.profile ? input.profile : DEFAULT_PREFERENCES.profile,
    appearance: pick(input.appearance, APPEARANCES, DEFAULT_PREFERENCES.appearance),
    motion: pick(input.motion, MOTIONS, DEFAULT_PREFERENCES.motion),
  };
  const knownKeys = Object.keys(DEFAULT_PREFERENCES);
  const valid = knownKeys.every(key => input[key] === undefined || input[key] === value[key])
    && Object.keys(input).every(key => knownKeys.includes(key));
  return { value, valid };
}

/** 读取浏览器可能拒绝访问的 localStorage；不可用时返回 null。 */
export function themeStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export function readPreferences(storage = themeStorage()) {
  if (!storage) return { value: DEFAULT_PREFERENCES, corrupted: false };
  let raw = null;
  try { raw = storage.getItem(THEME_STORAGE_KEY); } catch { return { value: DEFAULT_PREFERENCES, corrupted: false }; }
  if (!raw) return { value: DEFAULT_PREFERENCES, corrupted: false };
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return { value: DEFAULT_PREFERENCES, corrupted: true }; }
  const { value, valid } = normalizePreferences(parsed);
  return { value, corrupted: !valid };
}

/** 写入失败（禁用存储、配额已满等）返回 false，由界面提示；本次运行仍使用临时选择。 */
export function writePreferences(value, storage = themeStorage()) {
  if (!storage) return false;
  try {
    storage.setItem(THEME_STORAGE_KEY, JSON.stringify(normalizePreferences(value).value));
    return true;
  } catch { return false; }
}
