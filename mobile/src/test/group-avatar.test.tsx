import React from 'react';
import { render } from '@testing-library/react-native';
import { View } from 'react-native';
import { Mask, SvgXml } from 'react-native-svg';
import type { Bot } from '../business/types';
import { geometricAvatarMarkup } from '../ui/bot-avatars.js';
import { BotMark, GroupMark, Mark } from '../ui/marks';
import { palette, ThemeContext, themeOf } from '../ui/tokens';
import { GROUP_AVATAR_MAX_TILES } from '../../../server/group-avatar.mjs';

const HOSTILE = '<script>globalThis.__x=1</script>';
const look = (shape: string, color: string) => ({ shape, color });
const member = (botId: string, shape?: string, color = 'blue') =>
  ({ botId, name: botId, avatar: shape ? look(shape, color) : null, archived: false });

type MarkView = ReturnType<typeof render>;
const collages = (view: MarkView) => view.UNSAFE_getAllByType<any>(View).filter((node: any) => node.props.testID === 'group-avatar');
const tileNodes = (node: any): any[] => [node.props.children].flat();
const tilesOf = (node: any) => ({
  drawn: tileNodes(node).filter((child: any) => child.props.testID === 'group-avatar-tile').length,
  fallbacks: tileNodes(node).filter((child: any) => child.props.testID === 'group-avatar-fallback').length,
  empty: tileNodes(node).some((child: any) => child.props.testID === 'group-avatar-empty'),
});

// Every id defined or referenced by the SVGs on screen: duplicates across marks or tiles are a bug.
function svgIds(view: MarkView) {
  const svgs = view.UNSAFE_getAllByType(SvgXml).map((node: any) => node.props.xml as string);
  const defined = svgs.flatMap(xml => [...xml.matchAll(/ id="([^"]+)"/g)].map(match => match[1]));
  const referenced = svgs.flatMap(xml => [...xml.matchAll(/url\(#([^)]+)\)/g)].map(match => match[1]));
  return { svgs, defined, referenced };
}
// Every mark instance scopes its own ids; they are replaced so two renders of the same avatar compare equal.
// The aurora gradient keeps its `g` suffix (`IDg`) so it stays distinct from the clipPath.
const normalized = (xml: string) => xml
  .replace(/(?:gp|pm)[a-zA-Z0-9_-]*g(?=["')])/g, 'IDg')
  .replace(/(?:gp|pm)[a-zA-Z0-9_-]*/g, 'ID');
// The SVG a tile must hold for a whitelisted avatar: the geometric avatar of the shared source
// (Issue #147). It is the same in light and dark schemes; the palettes already hold on both.
function reference(shape: string, color: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${geometricAvatarMarkup(shape, color, 'ID')}</svg>`;
}

describe('GroupMark：复用共享核心的群聊拼接头像', () => {
  test('0 格空态只显示群聊占位图标，不伪造任何角色', () => {
    const view = render(<GroupMark members={[]} dark={false} size={64} label="新群聊头像" />);
    const [empty] = collages(view);
    expect(tilesOf(empty)).toEqual({ drawn: 0, fallbacks: 0, empty: true });
    expect(view.getByLabelText('新群聊头像')).toBeTruthy();
    expect(view.getByTestId('group-avatar-empty')).toBeTruthy();
    expect(view.UNSAFE_queryAllByType(SvgXml)).toHaveLength(0);
    // A geometric avatar never carries a mask; the placeholder icon has none either.
    expect(view.UNSAFE_queryAllByType(Mask)).toHaveLength(0);
    const { width, height, borderRadius } = empty.props.style;
    expect([width, height, borderRadius]).toEqual([64, 64, Math.round(64 * 0.22)]);
  });

  test.each([
    [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8], [9, 9],
  ])('%i 个成员按共享核心布局落位，同屏两个拼接的 clipPath 与渐变 ID 全局唯一', (count) => {
    const shapes = ['whale', 'star', 'moon', 'bunny', 'kitty', 'gem', 'hex', 'ring', 'peanut'];
    // Odd positions are aurora members, so every collage of two or more carries a gradient.
    const members = shapes.map((shape, index) => member(`agent_${index}`, shape, index % 2 ? 'aurora' : 'blue'));
    const bots = members.map((entry) => ({ id: entry.botId, kind: 'chat' as const, avatar: entry.avatar! }));
    // The second collage repeats the first, but its second member has no avatar of its own and
    // takes it from the loaded Bot list.
    const withoutSecond = members.slice(0, count).map((entry, index) => (index === 1 ? member(entry.botId) : entry));
    const view = render(<>
      <GroupMark members={members.slice(0, count)} dark={false} label="甲群头像" />
      <GroupMark members={withoutSecond} bots={bots} dark={false} label="乙群头像" />
    </>);
    const [first, second] = collages(view);
    for (const collage of [first, second]) expect(tilesOf(collage)).toEqual({ drawn: count, fallbacks: 0, empty: false });
    const { svgs, defined, referenced } = svgIds(view);
    expect(svgs).toHaveLength(count * 2);
    expect(new Set(defined).size).toBe(defined.length);
    // Every reference resolves to a definition of its own tile.
    for (const xml of svgs) {
      const own = [...xml.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
      for (const id of [...xml.matchAll(/url\(#([^)]+)\)/g)].map((match) => match[1])) expect(own).toContain(id);
    }
    expect(referenced.length).toBeGreaterThan(0);
    // Tiles sit at their own rectangle: no two share a position.
    const places = tileNodes(first).map((child: any) => `${child.props.style.left},${child.props.style.top}`);
    expect(new Set(places).size).toBe(count);
  });

  test('超过 9 个成员截断为 9 格；重复成员只保留首个；单格居中放大', () => {
    const members = Array.from({ length: 14 }, (_, index) => member(`agent_${index}`, 'star'));
    const view = render(<GroupMark members={[...members, members[0], members[1]]} dark={false} />);
    const [collage] = collages(view);
    expect(tilesOf(collage).drawn).toBe(GROUP_AVATAR_MAX_TILES);
    // A single tile is the roster's first member, centred at 18/18 of a 64 square.
    const single = render(<GroupMark members={[member('agent_a', 'star'), member('agent_a', 'bunny')]} dark={false} size={100} />);
    const [one] = collages(single);
    const tile = tileNodes(one)[0];
    expect(tilesOf(one).drawn).toBe(1);
    expect([tile.props.style.left, tile.props.style.top, tile.props.style.width]).toEqual([18, 18, 64]);
  });

  test('缺失头像或恶意头像字段的成员是中性占位块，绝不进入 SVG 生成器', () => {
    const members = [
      member('agent_a', 'star'),
      member('agent_b'),
      { botId: 'agent_c', name: 'c', avatar: { shape: HOSTILE, color: 'red' }, archived: false },
      { botId: 'agent_d', name: 'd', avatar: { shape: 'star', color: HOSTILE }, archived: false },
      { botId: 'agent_e', name: 'e', avatar: { shape: 'star', color: 'blue', extra: 'x' }, archived: false },
      { botId: '', name: 'no id', avatar: look('bunny', 'blue'), archived: false },
    ];
    const view = render(<GroupMark members={members} dark={false} label="恶意群" />);
    const [collage] = collages(view);
    // The member without an id is skipped. Of the other five, only the clean whitelist pairs draw a
    // character; the three hostile fields and the member with no avatar are neutral blocks.
    expect(tilesOf(collage)).toEqual({ drawn: 2, fallbacks: 3, empty: false });
    const { svgs } = svgIds(view);
    expect(svgs).toHaveLength(2);
    for (const xml of svgs) expect(xml).not.toContain(HOSTILE);
    for (const xml of svgs) expect(xml).not.toContain('onload');
    // A fallback block is a plain rounded View, with no SVG child.
    for (const child of tileNodes(collage)) {
      if (child.props.testID === 'group-avatar-fallback') {
        expect(child.props.children.some((node: any) => node?.type === SvgXml)).toBe(false);
      }
    }
  });
});

describe('BotMark 分派', () => {
  test('群聊忽略云端旧自选头像，单聊 Bot 保持单头像', () => {
    const legacy: Bot = {
      id: 'agent_group', name: '研发群', avatar: look('gem', 'violet'), group: null, kind: 'group',
      members: [{ botId: 'agent_a', name: 'a', avatar: look('star', 'blue'), state: 'active' }],
    };
    const view = render(<><BotMark bot={legacy} dark={false} size={28} />
      <BotMark bot={{ avatar: look('bunny', 'orange') }} dark={false} size={28} /></>);
    const [collage] = collages(view);
    expect(tilesOf(collage)).toEqual({ drawn: 1, fallbacks: 0, empty: false });
    const { svgs } = svgIds(view);
    // The group draws its member's star, never the gem of the cloud description.
    expect(normalized(svgs[0])).toBe(reference('star', 'blue'));
    // The chat Bot stays a single mark: no collage anywhere else, and its own character.
    expect(collages(view)).toHaveLength(1);
    expect(normalized(svgs[1])).toBe(reference('bunny', 'orange'));
    // A group with no member yet shows the placeholder instead of borrowing a default character.
    const bare = render(<BotMark bot={{ avatar: look('gem', 'violet'), kind: 'group' }} dark={false} />);
    expect(tilesOf(collages(bare)[0])).toEqual({ drawn: 0, fallbacks: 0, empty: true });
    expect(bare.UNSAFE_queryAllByType(SvgXml)).toHaveLength(0);
    // Members passed by the caller win over the Bot's own summary.
    const authoritative = render(<BotMark bot={{ avatar: look('gem', 'violet'), kind: 'group',
      members: [member('agent_a')] }} members={[member('agent_x', 'kitty', 'gray'), member('agent_y', 'whale', 'cyan')]} dark={false} />);
    expect(tilesOf(collages(authoritative)[0])).toEqual({ drawn: 2, fallbacks: 0, empty: false });
    const xml = authoritative.UNSAFE_getAllByType(SvgXml).map((node: any) => normalized(node.props.xml));
    expect(xml).toEqual([reference('kitty', 'gray'), reference('whale', 'cyan')]);
  });

  test('无标签时不参与无障碍树；有标签时为 image', () => {
    const hidden = render(<GroupMark members={[member('agent_a', 'star')]} dark={false} />);
    const [node] = collages(hidden);
    expect(node.props.accessible).toBe(false);
    expect(node.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(hidden.queryByLabelText(/头像/)).toBeNull();
    const named = render(<GroupMark members={[member('agent_a', 'star')]} dark={false} label="研发群头像" />);
    expect(named.getByLabelText('研发群头像')).toBeTruthy();
    expect(collages(named)[0].props.accessibilityRole).toBe('image');
  });

  test('浅色与深色主题下容器语义色切换，几何头像本身不随主题变化', () => {
    const members = [member('agent_a', 'star'), member('agent_b', 'bunny', 'orange')];
    const light = render(<GroupMark members={members} dark={false} />);
    const dark = render(<GroupMark members={members} dark />);
    const container = (view: MarkView) => {
      const { backgroundColor, borderColor } = collages(view)[0].props.style;
      return { backgroundColor, borderColor };
    };
    expect(container(light)).toEqual({ backgroundColor: palette(false).hover, borderColor: palette(false).lineStrong });
    expect(container(dark)).toEqual({ backgroundColor: palette(true).hover, borderColor: palette(true).lineStrong });
    // The geometric palette already reads on light and dark surfaces, so every tile draws the
    // same picture in both schemes.
    const expected = [reference('star', 'blue'), reference('bunny', 'orange')];
    expect(svgIds(light).svgs.map(normalized)).toEqual(expected);
    expect(svgIds(dark).svgs.map(normalized)).toEqual(expected);
    const single = (darkScheme: boolean) => render(<Mark look={look('star', 'blue')} dark={darkScheme} />);
    expect(normalized(single(false).UNSAFE_getAllByType(SvgXml)[0].props.xml)).toBe(reference('star', 'blue'));
    expect(normalized(single(true).UNSAFE_getAllByType(SvgXml)[0].props.xml)).toBe(reference('star', 'blue'));
  });

  test('Mark 的 dark 已是可选项：省略时与显式传参渲染一致', () => {
    const xml = () => render(<Mark look={look('gem', 'aurora')} />).UNSAFE_getAllByType(SvgXml)[0].props.xml;
    expect(normalized(xml())).toBe(reference('gem', 'aurora'));
  });

  test('ThemeProvider 实时主题与请求的明暗一致时复用其色板', () => {
    const members = [member('agent_a', 'star')];
    const view = render(<ThemeContext.Provider value={themeOf(true)}><GroupMark members={members} dark /></ThemeContext.Provider>);
    const { backgroundColor } = collages(view)[0].props.style;
    expect(backgroundColor).toBe(palette(true).hover);
  });
});
