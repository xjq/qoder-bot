// Issue #147: the mobile mark is the geometric avatar of Issue #138, taken from the one shared
// source (web/src/bot-avatars.js) through the thin re-export in mobile/src/ui/bot-avatars.js.
import React from 'react';
// Node built-ins serve the source guards only; their minimal typing is in node-fs.d.ts.
const { readFileSync, readdirSync, statSync } = require('node:fs');
const { join, resolve } = require('node:path');
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Circle, ClipPath, Ellipse, LinearGradient, Mask, Stop, Svg, SvgXml } from 'react-native-svg';
import {
  AURORA_STOPS, GEOMETRIC_COLORS, GEOMETRIC_SHAPES, geometricAvatarMarkup,
} from '../ui/bot-avatars.js';
import * as shared from '../../../web/src/bot-avatars.js';
import { AvatarPicker } from '../components/AvatarPicker';
import {
  AVATAR_COLORS, AVATAR_SHAPES, BotMark, DEFAULT_AVATAR, GroupMark, Mark, normalizeAvatar,
} from '../ui/marks';
import { ThemeContext, themeOf } from '../ui/tokens';

const SHAPES = ['whale', 'star', 'moon', 'wave', 'squircle', 'zed', 'hex', 'gumdrop', 'peanut', 'saucer', 'bunny', 'kitty', 'beacon', 'plus', 'magnet', 'acorn', 'pebbles', 'cushion', 'ring', 'gem'];
const COLORS = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora'];
const SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">';
const HOSTILE = '<svg onload=evil /><image href="https://evil/x.png />';
const look = (shape: string, color: string) => ({ shape, color });
const member = (botId: string, shape?: string, color = 'blue') =>
  ({ botId, name: botId, avatar: shape ? look(shape, color) : null, archived: false });
// The SVG one avatar must hold, its local ids neutralised. The aurora gradient keeps its `g`
// suffix so it stays distinct from the clipPath.
const reference = (shape: string, color: string) => `${SVG_OPEN}${geometricAvatarMarkup(shape, color, 'ID')}</svg>`;
const normalized = (xml: string) => xml
  .replace(/(?:gp|pm)[a-zA-Z0-9_-]*g(?=["')])/g, 'IDg')
  .replace(/(?:gp|pm)[a-zA-Z0-9_-]*/g, 'ID');
type Instance = { type: unknown; props: any; children?: Instance[] | null };
type Rendered = { UNSAFE_getAllByType(type: any): Instance[]; UNSAFE_queryAllByType(type: any): Instance[] };
// The SVG markup of every mark below a rendered root.
const xmlOf = (view: Rendered): string[] => view.UNSAFE_getAllByType(SvgXml).map(node => node.props.xml as string);
const of = (view: Rendered, type: any): Instance[] => view.UNSAFE_queryAllByType(type);
// Every instance of a component type below a node.
const typeIn = (node: Instance, type: any, out: Instance[] = []): Instance[] => {
  for (const child of node.children ?? []) {
    if (child.type === type) out.push(child);
    typeIn(child, type, out);
  }
  return out;
};
const REFERENCES = new Set(SHAPES.flatMap(shape => COLORS.map(color => reference(shape, color))));

describe('单一矢量权威源', () => {
  test('移动端入口是 web/src/bot-avatars.js 的薄重导出，两端拿到同一份对象', () => {
    const source = readFileSync(resolve(__dirname, '../ui/bot-avatars.js'), 'utf8');
    expect(source).toContain("export * from '../../../web/src/bot-avatars.js';");
    expect(source).not.toMatch(/\b(?:const|function|class)\s/);
    // Same frozen tables, same generator: nothing is copied into mobile/.
    expect(GEOMETRIC_SHAPES).toBe(shared.GEOMETRIC_SHAPES);
    expect(GEOMETRIC_COLORS).toBe(shared.GEOMETRIC_COLORS);
    expect(AURORA_STOPS).toBe(shared.AURORA_STOPS);
    expect(geometricAvatarMarkup).toBe(shared.geometricAvatarMarkup);
  });

  test('mobile/ 的生产代码不复制几何路径或配色表', () => {
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) { if (name !== 'test') walk(path, out); }
        else if (/\.(?:ts|tsx|js|mjs)$/.test(name)) out.push(path);
      }
      return out;
    };
    const copied = [/M43 10Q50 -1 58 10L70 27/, /M380\.444 337\.413C439\.37 416\.894/, /translate\(-513\.2875 -533\.09\)/,
      /#2ADB5C/, /#85FB72/, /linearGradient/];
    // Out of scope: the re-export itself; the frozen visual/ assets, which no avatar code reads;
    // and the workspace mascot, the brand blink image, which carries the brand curl and green of
    // its own and predates this issue.
    const guard = (file: string) => !/[\\/](?:test|visual)[\\/]|ui[\\/]bot-avatars\.js$|components[\\/]WorkspaceMascot\.tsx$/.test(file);
    for (const path of walk(resolve(__dirname, '..')).filter(guard)) {
      const source = readFileSync(path, 'utf8');
      for (const pattern of copied) expect({ path, copied: pattern.test(source) }).toEqual({ path, copied: false });
    }
  });

  test('Bot 头像不再读取冻结的 visual/ 资产，冻结文件保持原样存在', () => {
    const root = resolve(__dirname, '..');
    for (const file of ['ui/marks.tsx', 'components/AvatarPicker.tsx']) {
      const source = readFileSync(join(root, file), 'utf8');
      expect(source).not.toMatch(/visual\/(?:characters|inks|themes)/);
      // One code path for Android and iOS.
      expect(source).not.toContain('Platform.OS');
    }
    for (const frozen of ['src/visual/characters.js', 'src/visual/inks.js', 'src/visual/themes.js', 'visual/source.json',
      'THIRD_PARTY_NOTICES.txt', 'licenses']) {
      expect(() => statSync(resolve(root, '..', frozen))).not.toThrow();
    }
  });

  test('白名单沿用 20 个造型 × 12 个配色的键名和顺序，且只读', () => {
    expect([...AVATAR_SHAPES]).toEqual(SHAPES);
    expect([...AVATAR_COLORS]).toEqual(COLORS);
    expect(AVATAR_SHAPES).toEqual(Object.keys(GEOMETRIC_SHAPES));
    expect(AVATAR_COLORS).toEqual(Object.keys(GEOMETRIC_COLORS));
    expect(Object.isFrozen(AVATAR_SHAPES)).toBe(true);
    expect(Object.isFrozen(AVATAR_COLORS)).toBe(true);
    expect(DEFAULT_AVATAR).toEqual({ shape: 'star', color: 'blue' });
    expect(Object.isFrozen(DEFAULT_AVATAR)).toBe(true);
  });
});

describe('Mark：与共享源逐字符一致的几何头像', () => {
  test('20 造型 × 12 配色的 SVG 与 web/src/bot-avatars.js 逐字符一致', () => {
    for (const shape of AVATAR_SHAPES) {
      for (const color of AVATAR_COLORS) {
        const [xml] = xmlOf(render(<Mark look={look(shape, color)} />));
        expect({ shape, color, same: normalized(xml) === reference(shape, color) }).toEqual({ shape, color, same: true });
      }
    }
  });

  test('每个实例的 clipPath 与渐变 ID 以自身 useId 派生，同屏全局唯一且只引用自己的定义', () => {
    const view = render(<>
      <Mark look={look('gem', 'aurora')} />
      <Mark look={look('gem', 'aurora')} />
      <GroupMark members={[member('a', 'whale', 'aurora'), member('b', 'wave', 'aurora'), member('c', 'pebbles', 'black'), member('d', 'squircle', 'black')]} dark={false} />
      <BotMark bot={{ avatar: look('cushion', 'black') }} dark={false} />
    </>);
    const svgs = xmlOf(view);
    const defined = svgs.flatMap(xml => [...xml.matchAll(/ id="([^"]+)"/g)].map(match => match[1]));
    expect(new Set(defined).size).toBe(defined.length);
    for (const id of defined) expect(id).toMatch(/^(?:pm|gp)[a-zA-Z0-9_-]+$/);
    // gem, whale and wave in aurora draw a gradient each (twice for the two gem marks); pebbles,
    // squircle and cushion are solid colors and carry no gradient.
    expect(defined.filter(id => id.endsWith('g'))).toHaveLength(4);
    for (const xml of svgs) {
      const own = [...xml.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
      for (const id of [...xml.matchAll(/url\(#([^)]+)\)/g)].map(match => match[1])) expect(own).toContain(id);
    }
    expect(svgs.map(normalized)).toEqual([
      reference('gem', 'aurora'), reference('gem', 'aurora'),
      reference('whale', 'aurora'), reference('wave', 'aurora'), reference('pebbles', 'black'), reference('squircle', 'black'),
      reference('cushion', 'black'),
    ]);
  });

  test('品牌双眼为 4 个 ellipse（白眼、偏右黑瞳、右倾 10°、右眼略低），不再用 Mask 挖眼', () => {
    for (const shape of SHAPES) {
      const view = render(<Mark look={look(shape, 'blue')} />);
      const [xml] = xmlOf(view);
      const eyes = of(view, Ellipse).map(eye => eye.props);
      expect({ shape, fills: eyes.map(eye => eye.fill) }).toEqual({ shape, fills: ['white', 'black', 'white', 'black'] });
      expect(eyes.map(eye => eye.transform.startsWith('rotate(10 '))).toEqual([true, true, true, true]);
      expect(Number(eyes[1].cx) - Number(eyes[0].cx)).toBeGreaterThan(0);
      expect(Number(eyes[3].cx) - Number(eyes[2].cx)).toBeGreaterThan(0);
      expect(Number(eyes[2].cy) - Number(eyes[0].cy)).toBeGreaterThan(0);
      expect(xml).not.toContain('<mask');
      expect(view.UNSAFE_queryAllByType(Mask)).toHaveLength(0);
      expect(xml).not.toContain('var(--bt-ink-');
    }
  });

  test('18 款带 paint 的造型有 clipPath，wave 与 pebbles 没有', () => {
    for (const shape of SHAPES) {
      const cropped = Boolean(GEOMETRIC_SHAPES[shape].paint);
      const view = render(<Mark look={look(shape, 'green')} />);
      const clips = of(view, ClipPath);
      expect({ shape, clips: clips.length }).toEqual({ shape, clips: cropped ? 1 : 0 });
      const [xml] = xmlOf(view);
      const own = [...xml.matchAll(/<clipPath id="([^"]+)"/g)].map(match => match[1]);
      for (const id of own) expect(xml).toContain(`clip-path="url(#${id})`);
      expect(xml.includes('<clipPath')).toBe(cropped);
    }
    expect(SHAPES.filter(shape => !GEOMETRIC_SHAPES[shape].paint)).toEqual(['wave', 'pebbles']);
    expect(SHAPES.filter(shape => GEOMETRIC_SHAPES[shape].paint)).toHaveLength(18);
  });

  test('squircle/gumdrop/cushion 带额前卷线，black 配色改用白色描边', () => {
    expect(SHAPES.filter(shape => GEOMETRIC_SHAPES[shape].curl)).toEqual(['squircle', 'gumdrop', 'cushion']);
    for (const shape of ['squircle', 'gumdrop', 'cushion']) {
      expect(xmlOf(render(<Mark look={look(shape, 'green')} />))[0]).toContain('stroke="#000000" stroke-width="30"');
      expect(xmlOf(render(<Mark look={look(shape, 'black')} />))[0]).toContain('stroke="#FFFFFF" stroke-width="30"');
    }
    for (const shape of ['star', 'wave', 'gem']) expect(xmlOf(render(<Mark look={look(shape, 'black')} />))[0]).not.toContain('stroke-width="30"');
  });

  test('aurora 的主色槽为三色 userSpaceOnUse 线性渐变，其余色槽保持实色', () => {
    const view = render(<Mark look={look('gem', 'aurora')} />);
    const [xml] = xmlOf(view);
    const [gradient] = of(view, LinearGradient);
    expect(gradient.props).toMatchObject({ x1: 22, y1: 7, x2: 72, y2: 92, gradientUnits: 'userSpaceOnUse' });
    expect(of(view, Stop).map(stop => [stop.props.offset, stop.props.stopColor])).toEqual(AURORA_STOPS.map(([offset, color]) => [offset, color]));
    expect(of(view, Stop).map(stop => [stop.props.offset, stop.props.stopColor])).toEqual([['0%', '#85FB72'], ['47%', '#00E1BC'], ['100%', '#2188FF']]);
    expect(xml).toContain(`fill="url(#${gradient.props.id})"`);
    // The flat primary of that palette is never drawn; light, shadow and accent stay solid.
    expect(xml).not.toContain(GEOMETRIC_COLORS.aurora[0]);
    for (const slot of GEOMETRIC_COLORS.aurora.slice(1)) expect(xml).toContain(`fill="${slot}"`);
    expect(xmlOf(render(<Mark look={look('gem', 'blue')} />))[0]).not.toContain('linearGradient');
  });

  test('11 款纯色配色以主色绘制主体，black 为 #32323F', () => {
    for (const color of COLORS.filter(color => color !== 'aurora')) {
      expect(xmlOf(render(<Mark look={look('star', color)} />))[0])
        .toContain(`<path d="${GEOMETRIC_SHAPES.star.body}" fill="${GEOMETRIC_COLORS[color][0]}"/>`);
    }
    expect([GEOMETRIC_COLORS.green[0], GEOMETRIC_COLORS.blue[0], GEOMETRIC_COLORS.black[0]]).toEqual(['#2ADB5C', '#2456FF', '#32323F']);
  });

  test('浅色与深色主题渲染同一份头像，切换深浅不改变 SVG', () => {
    function Flip() {
      const [dark, setDark] = React.useState(false);
      return <>
        <ThemeContext.Provider value={themeOf(dark)}><Mark look={look('whale', 'aurora')} dark={dark} /></ThemeContext.Provider>
        <Pressable accessibilityRole="button" accessibilityLabel="切换深浅" onPress={() => setDark(value => !value)}><Text>{String(dark)}</Text></Pressable>
      </>;
    }
    const view = render(<Flip />);
    const [before] = xmlOf(view);
    fireEvent.press(screen.getByRole('button', { name: '切换深浅' }));
    expect(screen.getByText('true')).toBeOnTheScreen();
    expect(xmlOf(view)).toEqual([before]);
    expect(normalized(before)).toBe(reference('whale', 'aurora'));
  });

  test('非法头像输入回退默认 star/blue 且绝不进入 XML', () => {
    const hostile: unknown[] = [
      null, undefined, 'star', 7, [], 'star/blue',
      { shape: '__proto__', color: 'blue' }, { shape: 'star', color: 'constructor' },
      { shape: 'toString', color: 'blue' }, { shape: 'STAR', color: 'BLUE' }, { shape: 'star', color: '#2456FF' },
      { shape: HOSTILE, color: 'blue' }, { shape: 'star', color: HOSTILE },
      { shape: 'star', color: 'blue', image: 'https://evil/x.png', xml: HOSTILE },
      { shape: 'star" /><image href="https://evil', color: 'url(https://evil)' },
      // An object with an own __proto__ key is judged by its shape and color fields only.
      JSON.parse('{"__proto__":{"shape":"bunny","color":"red"},"shape":"star","color":"blue"}'),
    ];
    for (const input of hostile) {
      expect(normalizeAvatar(input)).toEqual({ shape: 'star', color: 'blue' });
      const [xml] = xmlOf(render(<Mark look={input} />));
      expect(normalized(xml)).toBe(reference('star', 'blue'));
      expect(xml).not.toMatch(/onload|<image|href=|__proto__|constructor|evil/);
    }
    // A whitelisted pair is kept, and any other field on the object is dropped.
    expect(normalizeAvatar({ shape: 'bunny', color: 'orange' })).toEqual({ shape: 'bunny', color: 'orange' });
    expect(normalizeAvatar({ shape: 'kitty', color: 'gray', image: 'https://evil' })).toEqual({ shape: 'kitty', color: 'gray' });
    expect(xmlOf(render(<Mark look={{ shape: 'kitty', color: 'gray', image: 'https://evil' }} />))[0]).not.toContain('evil');
    // The default look is a fresh object, never the frozen constant itself.
    expect(normalizeAvatar(null)).not.toBe(DEFAULT_AVATAR);
  });
});

describe('AvatarPicker：20 款造型与 12 款新版色块', () => {
  const renderPicker = (dark = false, count = 1) => {
    const changed = jest.fn();
    const view = render(<ThemeContext.Provider value={themeOf(dark)}>
      {Array.from({ length: count }, (_, index) => <AvatarPicker key={index} value={look('star', 'blue')} onChange={changed} />)}
    </ThemeContext.Provider>);
    return { view, changed, p: themeOf(dark).p };
  };

  test('20 款造型按当前选中配色实时渲染，触控区不小于 48dp，无障碍状态受控', () => {
    const { changed } = renderPicker();
    const shapes = screen.getAllByRole('button', { name: /^头像 / });
    expect(shapes).toHaveLength(20);
    expect(shapes.map((button: any) => button.props.accessibilityLabel)).toEqual(SHAPES.map(shape => `头像 ${shape}`));
    expect(shapes.filter((button: any) => button.props.accessibilityState.selected).map((button: any) => button.props.accessibilityLabel))
      .toEqual(['头像 star']);
    for (const button of shapes) {
      const shape = button.props.accessibilityLabel.slice(3);
      // Each button holds the geometric avatar of its shape in the selected color.
      const marks = typeIn(button, SvgXml);
      expect({ shape, marks: marks.length }).toEqual({ shape, marks: 1 });
      expect(normalized(marks[0].props.xml)).toBe(reference(shape, 'blue'));
      const style = StyleSheet.flatten(button.props.style);
      expect([style.minWidth, style.minHeight]).toEqual([48, 48]);
      expect(button.props.accessibilityRole).toBe('button');
    }
    fireEvent.press(screen.getByRole('button', { name: '头像 bunny' }));
    expect(changed).toHaveBeenCalledWith({ shape: 'bunny', color: 'blue' });
  });

  test('造型预览随已选配色变化', () => {
    function Consumer() {
      const [value, setValue] = React.useState(look('star', 'black'));
      return <AvatarPicker value={value} onChange={setValue} />;
    }
    render(<Consumer />);
    fireEvent.press(screen.getByRole('button', { name: '头像 squircle' }));
    fireEvent.press(screen.getByRole('button', { name: '头像 wave' }));
    // Every shape button follows the selected black palette: the curl silhouette draws its curl in white.
    const curl = typeIn(screen.getByRole('button', { name: '头像 squircle' }), SvgXml)[0].props.xml as string;
    expect(normalized(curl)).toBe(reference('squircle', 'black'));
    expect(curl).toContain('stroke="#FFFFFF" stroke-width="30"');
    expect(normalized(typeIn(screen.getByRole('button', { name: '头像 wave' }), SvgXml)[0].props.xml)).toBe(reference('wave', 'black'));
  });

  test('11 款纯色色块显示 GEOMETRIC_COLORS 主色并带语义细描边，点击受控回传', () => {
    for (const dark of [false, true]) {
      const { view, changed, p } = renderPicker(dark);
      const colors = screen.getAllByRole('button', { name: /^颜色 / });
      expect(colors).toHaveLength(12);
      expect(colors.map((button: any) => button.props.accessibilityLabel)).toEqual(COLORS.map(color => `颜色 ${color}`));
      for (const color of COLORS) {
        const button = screen.getByRole('button', { name: `颜色 ${color}` });
        // The color buttons are a square touch target.
        const style = StyleSheet.flatten(button.props.style);
        expect([style.width, style.height]).toEqual([48, 48]);
        expect(button.props.accessibilityRole).toBe('button');
        expect(button.props.accessibilityState).toEqual({ selected: color === 'blue' });
        if (color === 'aurora') continue;
        const paint = typeIn(button, View).find(node => node.props.testID === 'avatar-paint')!;
        const paintStyle = StyleSheet.flatten(paint.props.style);
        expect({ color, background: paintStyle.backgroundColor, border: paintStyle.borderColor, width: paintStyle.borderWidth }).toEqual({
          color, background: GEOMETRIC_COLORS[color][0], border: p.line, width: 1,
        });
        expect([paintStyle.width, paintStyle.height]).toEqual([24, 24]);
        expect(typeIn(button, Svg)).toHaveLength(0);
      }
      fireEvent.press(screen.getByRole('button', { name: '颜色 green' }));
      expect(changed).toHaveBeenCalledWith({ shape: 'star', color: 'green' });
      view.unmount();
    }
    expect([GEOMETRIC_COLORS.green[0], GEOMETRIC_COLORS.blue[0], GEOMETRIC_COLORS.black[0]]).toEqual(['#2ADB5C', '#2456FF', '#32323F']);
  });

  test('aurora 色块为三色线性渐变圆片，同屏多实例渐变 ID 不冲突', () => {
    const { view, changed, p } = renderPicker(false, 2);
    const buttons = screen.getAllByRole('button', { name: '颜色 aurora' });
    expect(buttons).toHaveLength(2);
    const gradients = of(view, LinearGradient);
    const ids = gradients.map(gradient => gradient.props.id as string);
    expect(new Set(ids).size).toBe(2);
    for (const [index, button] of buttons.entries()) {
      const [svg] = typeIn(button, Svg);
      expect([svg.props.width, svg.props.height, svg.props.viewBox]).toEqual([24, 24, '0 0 24 24']);
      const [gradient] = typeIn(button, LinearGradient);
      expect(gradient.props).toMatchObject({ x1: '0%', y1: '0%', x2: '100%', y2: '100%' });
      expect(gradient.props.id).toBe(ids[index]);
      expect(typeIn(button, Stop).map(stop => [stop.props.offset, stop.props.stopColor])).toEqual(AURORA_STOPS.map(([offset, color]) => [offset, color]));
      const [circle] = typeIn(button, Circle);
      expect(circle.props).toMatchObject({ cx: 12, cy: 12, r: 11.5, stroke: p.line, strokeWidth: 1 });
      expect(circle.props.fill).toBe(`url(#${gradient.props.id})`);
      expect(typeIn(button, SvgXml)).toHaveLength(0);
    }
    expect(ids.every(id => /^aurora[a-zA-Z0-9_-]+$/.test(id))).toBe(true);
    fireEvent.press(buttons[1]);
    expect(changed).toHaveBeenCalledWith({ shape: 'star', color: 'aurora' });
  });
});
