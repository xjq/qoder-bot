import { geometricAvatarMarkup, geometricColorCss, geometricSilhouettePaths } from './bot-avatars.js';

export const AVATAR_SHAPES = Object.freeze(['whale', 'star', 'moon', 'wave', 'squircle', 'zed', 'hex', 'gumdrop', 'peanut', 'saucer', 'bunny', 'kitty', 'beacon', 'plus', 'magnet', 'acorn', 'pebbles', 'cushion', 'ring', 'gem']);
export const AVATAR_COLORS = Object.freeze(['black', 'brown', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora']);
export const DEFAULT_AVATAR = Object.freeze({ shape: 'star', color: 'blue' });

const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export function normalizeAvatar(avatar) {
  if (!avatar || !AVATAR_SHAPES.includes(avatar.shape) || !AVATAR_COLORS.includes(avatar.color)) return { ...DEFAULT_AVATAR };
  return { shape: avatar.shape, color: avatar.color };
}

export function avatarMarkup(avatar, maskId) {
  if (!ID_PATTERN.test(maskId)) throw new Error('Invalid avatar mask ID');
  const { shape, color } = normalizeAvatar(avatar);
  return geometricAvatarMarkup(shape, color, maskId);
}

// The swatch behind one color button of the picker.
export function avatarColorCss(color) {
  return geometricColorCss(color);
}

// Issue #138: the selection ring of a shape button. It is the silhouette's complete
// outline (every part that sticks out, the body and the parts laid on top) stroked in
// `currentColor` and hollowed by the same outline, so the ring hugs the new geometric
// forms instead of the old characters. The paint layers stay out: they are cropped to
// the body and would otherwise widen the outline. The default nonzero fill rule keeps
// overlapping parts solid.
export function avatarRingMarkup(shape, maskId, size = 36) {
  if (!ID_PATTERN.test(maskId)) throw new Error('Invalid avatar mask ID');
  if (!Number.isFinite(size) || size <= 0) throw new Error('Invalid avatar ring size');
  const unit = 100 / size;
  const paths = geometricSilhouettePaths(AVATAR_SHAPES.includes(shape) ? shape : DEFAULT_AVATAR.shape);
  return `<defs><mask id="${maskId}" maskUnits="userSpaceOnUse" x="-100" y="-100" width="300" height="300"><rect x="-100" y="-100" width="300" height="300" fill="#fff"/><g fill="#000" stroke="#000" stroke-width="${6 * unit}" stroke-linejoin="round" stroke-linecap="round">${paths}</g></mask></defs><g mask="url(#${maskId})" fill="currentColor" stroke="currentColor" stroke-width="${8 * unit}" stroke-linejoin="round" stroke-linecap="round">${paths}</g>`;
}
