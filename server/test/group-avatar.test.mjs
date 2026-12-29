import test from 'node:test';
import assert from 'node:assert/strict';
import { GROUP_AVATAR_MAX_TILES, computeGroupAvatarLayout, resolveGroupAvatarTiles, sanitizeGroupAvatar } from '../group-avatar.mjs';

const ids = count => Array.from({ length: count }, (_, index) => `agent_${index}`);
const points = count => computeGroupAvatarLayout(count).map(({ x, y, size }) => [x, y, size]);

test('a member collage lays 1-9 tiles out inside the 8% margin, without overlap', () => {
  assert.equal(GROUP_AVATAR_MAX_TILES, 9);
  assert.deepEqual(computeGroupAvatarLayout(0), []);
  for (const count of [-1, 1.5, NaN, null, undefined, '3']) assert.deepEqual(computeGroupAvatarLayout(count), [], String(count));
  assert.deepEqual(points(1), [[18, 18, 64]]);
  assert.deepEqual(points(2), [[8, 30, 40], [52, 30, 40]]);
  assert.deepEqual(points(3), [[30, 8, 40], [8, 52, 40], [52, 52, 40]]);
  assert.deepEqual(points(4), [[8, 8, 40], [52, 8, 40], [8, 52, 40], [52, 52, 40]]);
  const row = (count, y, columns) => {
    const width = columns * 26 + (columns - 1) * 3;
    const start = (100 - width) / 2;
    return Array.from({ length: columns }, (_, column) => [start + column * 29, y, 26]);
  };
  // Two grid rows are 55 high and sit centred on 22.5; three rows are 84 high and start at 8.
  assert.deepEqual(points(5), [...row(5, 22.5, 2), ...row(5, 51.5, 3)]);
  assert.deepEqual(points(6), [...row(6, 22.5, 3), ...row(6, 51.5, 3)]);
  assert.deepEqual(points(7), [...row(7, 8, 1), ...row(7, 37, 3), ...row(7, 66, 3)]);
  assert.deepEqual(points(8), [...row(8, 8, 2), ...row(8, 37, 3), ...row(8, 66, 3)]);
  assert.deepEqual(points(9), [...row(9, 8, 3), ...row(9, 37, 3), ...row(9, 66, 3)]);
  // More members than tiles (the roster cap is 10) shows the first nine.
  assert.deepEqual(points(10), points(9));
  for (let count = 1; count <= 12; count++) {
    const tiles = computeGroupAvatarLayout(count);
    assert.equal(tiles.length, Math.min(count, GROUP_AVATAR_MAX_TILES));
    for (const [index, a] of tiles.entries()) {
      for (const edge of [a.x, a.y, a.x + a.size, a.y + a.size]) {
        assert.ok(edge >= 8 && edge <= 92, `${count}: ${edge}`);
        assert.ok(Number.isFinite(edge) && Math.abs(edge * 1000 - Math.round(edge * 1000)) < 1e-6, `${count}: ${edge}`);
      }
      for (const b of tiles.slice(index + 1)) {
        const apart = a.x + a.size <= b.x || b.x + b.size <= a.x || a.y + a.size <= b.y || b.y + b.size <= a.y;
        assert.ok(apart, `${count}: tiles ${index} overlap`);
      }
    }
    const xs = tiles.map(tile => tile.x + tile.size / 2), ys = tiles.map(tile => tile.y + tile.size / 2);
    assert.ok(Math.abs(Math.min(...xs) - (100 - Math.max(...xs))) < 1e-9, `${count}: not centred horizontally`);
    assert.ok(Math.abs(Math.min(...ys) - (100 - Math.max(...ys))) < 1e-9, `${count}: not centred vertically`);
  }
});

test('only whitelisted member avatars become tiles; anything else is a neutral placeholder', () => {
  assert.deepEqual(sanitizeGroupAvatar({ shape: 'gem', color: 'aurora' }), { shape: 'gem', color: 'aurora' });
  for (const value of [null, undefined, 'star', {}, { shape: 'gem' }, [], { shape: '<script>', color: 'red' },
    { shape: 'star', color: 'url(javascript:1)' }, { shape: 'STAR', color: 'blue' }, { shape: 'star' },
    { color: 'blue' }, { shape: '__proto__', color: 'blue' }]) {
    assert.equal(sanitizeGroupAvatar(value), null, JSON.stringify(value));
  }
  // Only the two whitelisted fields survive; any other key is dropped.
  assert.deepEqual(sanitizeGroupAvatar({ shape: 'star', color: 'blue', fill: '<img onerror=1>' }), { shape: 'star', color: 'blue' });
});

test('tiles follow roster order, are deduplicated, capped at nine and fall back to the loaded Bot', () => {
  assert.deepEqual(resolveGroupAvatarTiles(null), []);
  assert.deepEqual(resolveGroupAvatarTiles('agent_a'), []);
  const bots = [{ id: 'agent_b', kind: 'chat', avatar: { shape: 'moon', color: 'cyan' } },
    { id: 'agent_evil', kind: 'chat', avatar: { shape: 'nope', color: 'blue' } },
    { id: 'agent_c', kind: 'group', avatar: { shape: 'star', color: 'blue' } }];
  const members = [
    { botId: 'agent_a', name: 'a', avatar: { shape: 'whale', color: 'green' } },
    // A summary without an avatar borrows the loaded Bot of the same id.
    { botId: 'agent_b', name: null, avatar: null },
    // A group Bot, a hostile avatar and an unknown member never supply a character.
    { botId: 'agent_c', name: 'c', avatar: null },
    { botId: 'agent_evil', name: 'evil', avatar: { shape: '<svg onload=1>', color: 'red' } },
    { botId: 'agent_a', name: 'dup', avatar: { shape: 'hex', color: 'red' } },
    { id: 'agent_d', name: 'd', avatar: { shape: 'kitty', color: 'gray' } },
    { botId: '', name: 'no id' }, null, 42,
  ];
  assert.deepEqual(resolveGroupAvatarTiles(members, bots), [
    { key: 'agent_a', avatar: { shape: 'whale', color: 'green' } },
    { key: 'agent_b', avatar: { shape: 'moon', color: 'cyan' } },
    { key: 'agent_c', avatar: null },
    { key: 'agent_evil', avatar: null },
    { key: 'agent_d', avatar: { shape: 'kitty', color: 'gray' } },
  ]);
  const ten = ids(10).map(botId => ({ botId, name: botId, avatar: { shape: 'star', color: 'blue' } }));
  assert.deepEqual(resolveGroupAvatarTiles(ten).map(tile => tile.key), ids(9));
  // Without a loaded Bot list a missing avatar stays a placeholder.
  assert.deepEqual(resolveGroupAvatarTiles([{ botId: 'agent_b', name: null, avatar: null }]), [{ key: 'agent_b', avatar: null }]);
});
