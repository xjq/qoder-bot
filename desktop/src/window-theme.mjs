// 桌面壳层窗口底色（跨平台设计系统 v0.2.0）：与 docs/design-tokens.json 的 surface.canvas 一致。
// 纯辅助模块：不导入 Electron，便于回归测试；main.mjs 注入 nativeTheme 与窗口访问器。

/** v0.2.0 画布色：浅色 #FFFFFF / 深色 #171716（消除深色冷启动白闪）。 */
export const WINDOW_BACKGROUND = Object.freeze({ light: '#FFFFFF', dark: '#171716' });

export function resolveWindowBackgroundColor(shouldUseDarkColors) {
  return shouldUseDarkColors ? WINDOW_BACKGROUND.dark : WINDOW_BACKGROUND.light;
}

/**
 * 订阅系统深浅变化并同步现存窗口底色；返回解除订阅函数（退出时调用，避免监听泄漏）。
 * @param {{shouldUseDarkColors: boolean, on: Function, removeListener: Function}} nativeTheme
 * @param {() => ({setBackgroundColor: Function, isDestroyed?: Function} | null | undefined)} getWindow
 */
export function watchNativeTheme(nativeTheme, getWindow) {
  const onUpdated = () => {
    const target = getWindow();
    if (!target || target.isDestroyed?.()) return;
    target.setBackgroundColor(resolveWindowBackgroundColor(nativeTheme.shouldUseDarkColors));
  };
  nativeTheme.on('updated', onUpdated);
  return () => nativeTheme.removeListener('updated', onUpdated);
}