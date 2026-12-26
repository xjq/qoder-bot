// 主题偏好的受控输入与本地存储：只接受受控外观模式与动效枚举。
// 受控收敛算法位于跨端共享纯核心 core.js；本模块只负责浏览器本地存储。
import { DEFAULT_PREFERENCES, normalizePreferences } from './core.js';

export { DEFAULT_PREFERENCES, normalizePreferences };

/** 仅本安装实例（本浏览器）保存；不进入 PAT、云 Bot description、消息缓存、QCA 请求或 HTTP/SSE 协议。 */
export const THEME_STORAGE_KEY = 'qoderbot:theme:v1';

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