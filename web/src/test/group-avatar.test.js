import { describe, expect, it } from 'vitest';
import { GROUP_AVATAR_MAX_TILES, computeGroupAvatarLayout, resolveGroupAvatarTiles, sanitizeGroupAvatar } from '../group-avatar.js';

const ids = count => Array.from({ length: count }, (_, index) => `agent_${index}`);
const points = count => computeGroupAvatarLayout(count).map(({ x, y, size }) => [x, y, size]);

// The Web twin must stay geometrically identical to server/group-avatar.mjs.
describe('群聊拼接头像几何', () => {
  it('0–4 个成员：空态、居中单瓦片、并排、上一下二与 2×2', () => {
    expect(GROUP_AVATAR_MAX_TILES).toBe(9);
    expect(computeGroupAvatarLayout(0)).toEqual([]);
    for (const count of [-3, 2.5, NaN, null, undefined, '4']) expect(computeGroupAvatarLayout(count)).toEqual([]);
    expect(points(1)).toEqual([[18, 18, 64]]);
    expect(points(2)).toEqual([[8, 30, 40], [52, 30, 40]]);
    expect(points(3)).toEqual([[30, 8, 40], [8, 52, 40], [52, 52, 40]]);
    expect(points(4)).toEqual([[8, 8, 40], [52, 8, 40], [8, 52, 40], [52, 52, 40]]);
  });

  it('5–9 个成员：3 列微信式网格，整体居中', () => {
    const row = (y, columns) => {
      const start = (100 - (columns * 26 + (columns - 1) * 3)) / 2;
      return Array.from({ length: columns }, (_, column) => [start + column * 29, y, 26]);
    };
    // Two rows are 55 high and sit centred on 22.5; three rows are 84 high and start at 8.
    expect(points(5)).toEqual([...row(22.5, 2), ...row(51.5, 3)]);
    expect(points(6)).toEqual([...row(22.5, 3), ...row(51.5, 3)]);
    expect(points(7)).toEqual([...row(8, 1), ...row(37, 3), ...row(66, 3)]);
    expect(points(8)).toEqual([...row(8, 2), ...row(37, 3), ...row(66, 3)]);
    expect(points(9)).toEqual([...row(8, 3), ...row(37, 3), ...row(66, 3)]);
  });

  it('任何数量下瓦片都在 8% 边距内、互不重叠且对称居中，10 人只取前 9 格', () => {
    expect(computeGroupAvatarLayout(10)).toEqual(computeGroupAvatarLayout(9));
    for (let count = 1; count <= 12; count++) {
      const tiles = computeGroupAvatarLayout(count);
      expect(tiles).toHaveLength(Math.min(count, GROUP_AVATAR_MAX_TILES));
      tiles.forEach((tile, index) => {
        for (const edge of [tile.x, tile.y, tile.x + tile.size, tile.y + tile.size]) {
          expect(edge).toBeGreaterThanOrEqual(8);
          expect(edge).toBeLessThanOrEqual(92);
          expect(Math.abs(edge * 1000 - Math.round(edge * 1000))).toBeLessThan(1e-6);
        }
        for (const other of tiles.slice(index + 1)) {
          const apart = tile.x + tile.size <= other.x || other.x + other.size <= tile.x
            || tile.y + tile.size <= other.y || other.y + other.size <= tile.y;
          expect(apart).toBe(true);
        }
      });
      const xs = tiles.map(tile => tile.x + tile.size / 2), ys = tiles.map(tile => tile.y + tile.size / 2);
      expect(Math.abs(Math.min(...xs) - (100 - Math.max(...xs)))).toBeLessThan(1e-9);
      expect(Math.abs(Math.min(...ys) - (100 - Math.max(...ys)))).toBeLessThan(1e-9);
    }
  });
});

describe('群聊成员瓦片解析', () => {
  it('仅白名单头像进入瓦片，多余键被丢弃，恶意字段一律拦截', () => {
    expect(sanitizeGroupAvatar({ shape: 'gem', color: 'aurora' })).toEqual({ shape: 'gem', color: 'aurora' });
    expect(sanitizeGroupAvatar({ shape: 'star', color: 'blue', onload: 'alert(1)' })).toEqual({ shape: 'star', color: 'blue' });
    for (const value of [null, undefined, 'star', {}, { shape: 'gem' }, [], { shape: '<script>', color: 'red' },
      { shape: 'star', color: 'url(javascript:1)' }, { shape: 'STAR', color: 'blue' }, { shape: 'star' }, { color: 'blue' }]) {
      expect(sanitizeGroupAvatar(value)).toBeNull();
    }
  });

  it('按名录顺序取前 9 个并按成员 ID 去重，缺失头像回退到已加载 Bot，仍缺失则为中性占位', () => {
    expect(resolveGroupAvatarTiles(null)).toEqual([]);
    expect(resolveGroupAvatarTiles('agent_a')).toEqual([]);
    const bots = [
      { id: 'agent_b', kind: 'chat', avatar: { shape: 'moon', color: 'cyan' } },
      { id: 'agent_c', kind: 'group', avatar: { shape: 'star', color: 'blue' } },
      { id: 'agent_evil', kind: 'chat', avatar: { shape: '<svg onload=1>', color: 'red' } },
    ];
    expect(resolveGroupAvatarTiles([
      { botId: 'agent_a', name: 'a', avatar: { shape: 'whale', color: 'green' } },
      { botId: 'agent_b', name: null, avatar: null },
      { botId: 'agent_c', name: 'c', avatar: null },
      { botId: 'agent_evil', name: 'evil', avatar: null },
      { botId: 'agent_a', name: 'dup', avatar: { shape: 'hex', color: 'red' } },
      { id: 'agent_d', name: 'd', avatar: { shape: 'kitty', color: 'gray' } },
      { botId: '', name: '无 ID' }, null, 42,
    ], bots)).toEqual([
      { key: 'agent_a', avatar: { shape: 'whale', color: 'green' } },
      { key: 'agent_b', avatar: { shape: 'moon', color: 'cyan' } },
      { key: 'agent_c', avatar: null },
      { key: 'agent_evil', avatar: null },
      { key: 'agent_d', avatar: { shape: 'kitty', color: 'gray' } },
    ]);
    const ten = ids(10).map(botId => ({ botId, name: botId, avatar: { shape: 'star', color: 'blue' } }));
    expect(resolveGroupAvatarTiles(ten).map(tile => tile.key)).toEqual(ids(9));
    expect(resolveGroupAvatarTiles([{ botId: 'agent_b', name: null, avatar: null }]))
      .toEqual([{ key: 'agent_b', avatar: null }]);
  });
});
