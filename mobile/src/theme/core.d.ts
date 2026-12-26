// web/src/theme/core.js 的严格类型声明（移动端 tsc --noEmit 消费）。
// 运行时实现经 core.js 重导出指向共享纯核心，本文件只描述类型，不含实现。

export type Appearance = 'system' | 'light' | 'dark';
export type Motion = 'system' | 'off';

export interface ThemePreferences {
  profile: string;
  appearance: Appearance;
  motion: Motion;
}

export interface ThemeInput {
  profile?: string;
  appearance?: string;
  systemScheme?: string;
  motion?: string;
  systemReducedMotion?: boolean;
}

export interface StatusEntry {
  seed: string;
  background: string;
  text: string;
  icon: string;
  border: string;
}

export interface ElevationEntry {
  x: number;
  y: number;
  blur: number;
  opacity: number;
}

export type StatusKind = 'success' | 'warning' | 'danger' | 'info';
export type ElevationLevel = 'flat' | 'raised' | 'popover' | 'modal';

export interface ResolvedTheme {
  version: string;
  profile: string;
  mode: 'light' | 'dark';
  appearance: string;
  colors: Record<string, string>;
  status: Record<StatusKind, StatusEntry>;
  elevation: Record<ElevationLevel, ElevationEntry>;
  static: boolean;
  fallbacks: { color: string; ratio: number; surfaces: string[] }[];
}

export interface EnsureResult {
  color: string;
  adjusted: boolean;
  fallback: boolean;
}

export interface ThemeResolver {
  resolveTheme(input?: ThemeInput): ResolvedTheme;
  ensure(color: string, surfaces: string[], ratio: number, mode: 'light' | 'dark'): EnsureResult;
  onColor(background: string): string;
}

export const APPEARANCES: readonly Appearance[];
export const MOTIONS: readonly Motion[];
export const DEFAULT_PREFERENCES: Readonly<ThemePreferences>;

export function parseColor(hex: string): [number, number, number] | null;
export function mix(colorA: string, colorB: string, t: number): string;
export function luminance(color: string): number;
export function contrast(colorA: string, colorB: string): number;
export function cssName(path: string): string;
export function normalizePreferences(input: unknown): { value: ThemePreferences; valid: boolean };
export function createThemeResolver(tokens: unknown): ThemeResolver;