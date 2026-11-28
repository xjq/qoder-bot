import { characterMarkup } from './dsbot-ui/characters.js';

export const AVATAR_SHAPES = Object.freeze(['whale', 'star', 'moon', 'wave', 'squircle', 'zed', 'hex', 'gumdrop', 'peanut', 'saucer', 'bunny', 'kitty', 'beacon', 'plus', 'magnet', 'acorn', 'pebbles', 'cushion', 'ring', 'gem']);
export const AVATAR_COLORS = Object.freeze(['black', 'brown', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora']);
export const DEFAULT_AVATAR = Object.freeze({ shape: 'star', color: 'blue' });

export function normalizeAvatar(avatar) {
  if (!avatar || !AVATAR_SHAPES.includes(avatar.shape) || !AVATAR_COLORS.includes(avatar.color)) return { ...DEFAULT_AVATAR };
  return { shape: avatar.shape, color: avatar.color };
}

export function avatarMarkup(avatar, maskId) {
  if (!/^[a-zA-Z0-9_-]+$/.test(maskId)) throw new Error('Invalid avatar mask ID');
  const { shape, color } = normalizeAvatar(avatar);
  return characterMarkup(shape, color).replaceAll('%MASK%', maskId);
}
