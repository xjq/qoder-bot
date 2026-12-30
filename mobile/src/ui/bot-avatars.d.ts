// web/src/bot-avatars.js 的严格类型声明（移动端 tsc --noEmit 消费）。
// 运行时实现经 bot-avatars.js 重导出指向共享纯核心，本文件只描述类型，不含实现。

/** One colour layer of a silhouette: the palette slot (0 primary, 1 light, 2 shadow, 3 accent) and its path. */
export type GeometricLayer = readonly [tone: number, path: string];

export interface GeometricShapeDef {
  /** Where the brand face sits in the 100×100 box: [x, y, scale]. */
  readonly eyes: readonly [number, number, number];
  readonly body: string;
  /** Set for the three silhouettes that carry a curl on the forehead. */
  readonly curl?: true;
  readonly under?: readonly GeometricLayer[];
  /** Cropped to the body. Absent on `wave` and `pebbles`. */
  readonly paint?: readonly GeometricLayer[];
  readonly over?: readonly GeometricLayer[];
}

/** A stop of the `aurora` gradient: [offset, colour]. */
export type AuroraStop = readonly [offset: string, color: string];

/** The twelve palettes in AVATAR_COLORS order, each [primary, light, shadow, accent]. */
export const GEOMETRIC_COLORS: Readonly<Record<string, readonly [string, string, string, string]>>;
/** Stops of the `aurora` gradient, which stands in for the primary slot of that palette. */
export const AURORA_STOPS: readonly AuroraStop[];
/** The twenty silhouettes in AVATAR_SHAPES order. */
export const GEOMETRIC_SHAPES: Readonly<Record<string, GeometricShapeDef>>;

/**
 * Inner SVG markup for one avatar, in a 0 0 100 100 viewBox. `id` becomes the local clipPath and
 * gradient id, so it must be unique among the SVGs on screen and made only of [A-Za-z0-9_-].
 * Shapes and colors outside the whitelist fall back to the default look.
 */
export function geometricAvatarMarkup(shape: unknown, color: unknown, id: string): string;
/** The background value of a color swatch for a picker button. */
export function geometricColorCss(color: unknown): string;
/** Every closed outline of a silhouette as bare <path d> elements. */
export function geometricSilhouettePaths(shape: unknown): string;
