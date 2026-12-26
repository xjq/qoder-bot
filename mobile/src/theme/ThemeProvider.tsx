// 移动端主题状态源：安装级本地偏好 + 系统深浅/减少动态效果 → 共享核心解析结果。
// 换主题只更新 Context 值与 StatusBar，严禁重建 BusinessOwner、重置路由/会话/SSE 或清空草稿。
import { useCallback, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { AccessibilityInfo, StatusBar, useColorScheme } from 'react-native';
import { palette, ThemeContext, type Theme } from '../ui/tokens';
import { normalizePreferences, resolveTheme, type ThemePreferences } from './resolver';
import { createThemePrefStore, type ThemePrefStore } from './preferences';

export interface ThemeProviderProps {
  children: ReactNode;
  /** 可注入偏好存储（测试用）；缺省为安装级 SQLite 存储。 */
  store?: ThemePrefStore;
}

export function ThemeProvider({ children, store }: ThemeProviderProps) {
  const prefStore = useMemo(() => store ?? createThemePrefStore(), [store]);
  // 启动同步读取本地偏好，避免首帧闪烁；读取异常安全回退默认。
  const [preferences, setPreferences] = useState<ThemePreferences>(() => prefStore.load().value);
  const [saved, setSaved] = useState(true);
  const [systemReducedMotion, setSystemReducedMotion] = useState(false);
  const scheme = useColorScheme();

  useEffect(() => {
    let alive = true;
    try {
      const query = AccessibilityInfo.isReduceMotionEnabled?.();
      if (query && typeof query.then === 'function') {
        query.then(enabled => { if (alive) setSystemReducedMotion(enabled === true); }).catch(() => undefined);
      }
    } catch { /* 系统信号不可用时按未开启处理。 */ }
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
      setSystemReducedMotion(enabled === true);
    });
    return () => { alive = false; subscription.remove(); };
  }, []);

  const setPreference = useCallback((patch: Partial<ThemePreferences>) => {
    const next = normalizePreferences({ ...preferences, ...patch }).value;
    setPreferences(next);
    // 写入失败如实透出 saved=false（设置页展示提示），当次运行保持内存中的临时选择。
    setSaved(prefStore.save(next));
  }, [preferences, prefStore]);

  const resolved = useMemo(() => resolveTheme({
    ...preferences,
    systemScheme: scheme === 'dark' ? 'dark' : 'light',
    systemReducedMotion,
  }), [preferences, scheme, systemReducedMotion]);

  const value = useMemo<Theme>(() => {
    const dark = resolved.mode === 'dark';
    return {
      dark,
      mode: resolved.mode,
      static: resolved.static,
      preferences,
      saved,
      systemReducedMotion,
      setPreference,
      colors: resolved.colors,
      status: resolved.status,
      elevation: resolved.elevation,
      p: palette(dark),
    };
  }, [resolved, preferences, saved, systemReducedMotion, setPreference]);

  // backgroundColor 为 Android 专属属性（iOS 忽略）：RN 的 StatusBar 联合类型未暴露它，按平台语义透传。
  const statusBarProps = {
    barStyle: value.dark ? 'light-content' : 'dark-content',
    backgroundColor: value.colors['surface.canvas'],
    translucent: false,
  } as ComponentProps<typeof StatusBar>;

  return (
    <ThemeContext.Provider value={value}>
      <StatusBar {...statusBarProps} />
      {children}
    </ThemeContext.Provider>
  );
}