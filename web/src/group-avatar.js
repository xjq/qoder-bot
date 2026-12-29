// Issue #134: presentation-layer twin of server/group-avatar.mjs. A group Bot has no avatar
// of its own; its mark is the collage of its members' avatars. The geometry and the tile
// whitelist rule must stay identical to the shared core, which remains the authority.
import { AVATAR_SHAPES, AVATAR_COLORS } from './avatar.js';

export const GROUP_AVATAR_MAX_TILES = 9;

const GRID = Object.freeze({ 5: [2, 3], 6: [3, 3], 7: [1, 3, 3], 8: [2, 3, 3], 9: [3, 3, 3] });
const GRID_TILE = 26;
const GRID_GAP = 3;
const PAIR_TILE = 40;
const PAIR_GAP = 4;

// Tile rectangles in a normalised 0-100 square, in roster order. Every tile lies inside
// [8, 92] on both axes, tiles never overlap, and a collage is centred symmetrically.
// 0 tiles is the empty group: no tile at all, so the caller shows its own placeholder.
export function computeGroupAvatarLayout(count) {
  const total = Number.isSafeInteger(count) && count > 0 ? Math.min(count, GROUP_AVATAR_MAX_TILES) : 0;
  if (total === 0) return [];
  if (total === 1) return [{ x: 18, y: 18, size: 64 }];
  if (total <= 4) {
    const side = (100 - (PAIR_TILE * 2 + PAIR_GAP)) / 2;
    const lower = PAIR_TILE + PAIR_GAP;
    const rows = total === 2 ? [[side, side + lower]] : total === 3 ? [[(100 - PAIR_TILE) / 2], [side, side + lower]]
      : [[side, side + lower], [side, side + lower]];
    const top = (100 - (PAIR_TILE + (rows.length - 1) * lower)) / 2;
    return rows.flatMap((columns, row) => columns.map(x => ({ x, y: top + row * lower, size: PAIR_TILE })));
  }
  const rows = GRID[total];
  const step = GRID_TILE + GRID_GAP;
  const top = (100 - (rows.length * GRID_TILE + (rows.length - 1) * GRID_GAP)) / 2;
  return rows.flatMap((columns, row) => {
    const start = (100 - (columns * GRID_TILE + (columns - 1) * GRID_GAP)) / 2;
    return Array.from({ length: columns }, (_, column) => ({ x: start + column * step, y: top + row * step, size: GRID_TILE }));
  });
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const memberId = member => object(member) && typeof member.botId === 'string' && member.botId
  ? member.botId
  : object(member) && typeof member.id === 'string' && member.id ? member.id : null;

// Only a whitelisted {shape, color} pair passes; every other value, including a hostile
// object, yields null so that no member-supplied field reaches markup.
export function sanitizeGroupAvatar(avatar) {
  if (!object(avatar) || !AVATAR_SHAPES.includes(avatar.shape) || !AVATAR_COLORS.includes(avatar.color)) return null;
  return { shape: avatar.shape, color: avatar.color };
}

// One tile per roster member, in roster order, at most GROUP_AVATAR_MAX_TILES, keyed by
// member id (duplicates keep their first entry). A member without a usable avatar falls
// back to the loaded Bot of the same id; a tile whose avatar is still null stays a neutral
// placeholder and never borrows a default character.
export function resolveGroupAvatarTiles(members, bots = []) {
  const tiles = [];
  if (!Array.isArray(members)) return tiles;
  for (const member of members) {
    const key = memberId(member);
    if (!key || tiles.some(tile => tile.key === key)) continue;
    tiles.push({ key, avatar: sanitizeGroupAvatar(member?.avatar) ?? fallbackAvatar(bots, key) });
    if (tiles.length === GROUP_AVATAR_MAX_TILES) break;
  }
  return tiles;
}

function fallbackAvatar(bots, key) {
  if (!Array.isArray(bots)) return null;
  const bot = bots.find(item => object(item) && item.id === key && item.kind !== 'group');
  return bot ? sanitizeGroupAvatar(bot.avatar) : null;
}
