import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AVATAR_COLORS, AVATAR_SHAPES, DEFAULT_AVATAR, normalizeAvatar } from '../avatar.js';
import { AURORA_STOPS, GEOMETRIC_COLORS, GEOMETRIC_SHAPES, geometricAvatarMarkup, geometricColorCss, geometricSilhouettePaths } from '../bot-avatars.js';

const AURORA_CSS = 'linear-gradient(135deg,#85FB72 0%,#00E1BC 47%,#2188FF 100%)';

// Issue #147: the mobile client (Android/iOS, Metro and Hermes) takes its Bot avatars from this
// file through the re-export in mobile/src/ui/bot-avatars.js, the way it already takes the theme
// core from theme/core.js. So the file may not start importing anything, loading JSON with import
// attributes, or touching a platform global (same guard as theme-core.test.js), and the mobile
// entry has to stay a re-export rather than a second copy of the tables.
describe('跨端纯净度守卫（Issue #147）', () => {
  it('bot-avatars.js 零 import、零 JSON 导入属性、零 DOM/Node/React Native 依赖', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/bot-avatars.js'), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/^\s*export\s+[^;\n]*\bfrom\s/m);
    expect(source).not.toMatch(/with\s*\{\s*type/);
    expect(source).not.toMatch(/\bdocument\b|\bwindow\b|\bprocess\b|\bBuffer\b|\bglobalThis\b|\brequire\s*\(|node:|react-native|\bfetch\b/);
    // Only the seven documented exports leave the module.
    const exported = [...source.matchAll(/^export\s+(?:const|function)\s+(\w+)/gm)].map(match => match[1]).sort();
    expect(exported).toEqual(['AURORA_STOPS', 'GEOMETRIC_COLORS', 'GEOMETRIC_SHAPES', 'geometricAvatarMarkup', 'geometricColorCss', 'geometricSilhouettePaths'].sort());
  });

  it('移动端入口 bot-avatars.js 只是对本文件的重导出，不复制造型或配色表', () => {
    const entry = readFileSync(resolve(process.cwd(), '../mobile/src/ui/bot-avatars.js'), 'utf8');
    const statements = entry.split('\n').filter(line => line.trim() && !line.trim().startsWith('//'));
    expect(statements).toEqual(["export * from '../../../web/src/bot-avatars.js';"]);
    expect(entry).not.toMatch(/#2ADB5C|#2456FF|rotate\(10/);
  });
});

describe('几何头像数据（Issue #138）', () => {
  it('沿用既有 20 个造型与 12 个配色的键名和顺序', () => {
    expect(Object.keys(GEOMETRIC_SHAPES)).toEqual([...AVATAR_SHAPES]);
    expect(Object.keys(GEOMETRIC_COLORS)).toEqual([...AVATAR_COLORS]);
    expect(Object.keys(GEOMETRIC_SHAPES)).toHaveLength(20);
    expect(Object.keys(GEOMETRIC_COLORS)).toHaveLength(12);
  });

  it('12 组配色各含主色、亮部、暗部与点缀四槽，绿色主色为 #2ADB5C', () => {
    for (const slots of Object.values(GEOMETRIC_COLORS)) {
      expect(slots).toHaveLength(4);
      for (const slot of slots) expect(slot).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(GEOMETRIC_COLORS.green).toEqual(['#2ADB5C', '#A2F65B', '#00A765', '#067452']);
    expect(GEOMETRIC_COLORS.blue[0]).toBe('#2456FF');
    expect(GEOMETRIC_COLORS.black[0]).toBe('#32323F');
    expect(AURORA_STOPS).toEqual([['0%', '#85FB72'], ['47%', '#00E1BC'], ['100%', '#2188FF']]);
  });

  it('数据表只读，运行时无法篡改造型或配色', () => {
    expect(Object.isFrozen(GEOMETRIC_SHAPES)).toBe(true);
    expect(Object.isFrozen(GEOMETRIC_COLORS)).toBe(true);
    expect(() => { GEOMETRIC_SHAPES.star.body = 'M0 0'; }).toThrow();
    expect(() => { GEOMETRIC_COLORS.green[0] = '#000000'; }).toThrow();
  });

  it('20 个造型都有主体和双眼定位，仅三款带额前卷线', () => {
    for (const shape of AVATAR_SHAPES) {
      const def = GEOMETRIC_SHAPES[shape];
      expect(def.body).toMatch(/^M[\d.-]/);
      expect(def.eyes).toHaveLength(3);
      for (const value of def.eyes) expect(Number.isFinite(value)).toBe(true);
      for (const layer of ['under', 'paint', 'over']) {
        if (!def[layer]) continue;
        for (const [tone, path] of def[layer]) {
          expect(Number.isInteger(tone) && tone >= 0 && tone < 4).toBe(true);
          expect(path).toMatch(/^M/);
        }
      }
    }
    expect(AVATAR_SHAPES.filter(shape => GEOMETRIC_SHAPES[shape].curl)).toEqual(['squircle', 'gumdrop', 'cushion']);
    expect(AVATAR_SHAPES.filter(shape => !GEOMETRIC_SHAPES[shape].paint)).toEqual(['wave', 'pebbles']);
  });

  it.each(AVATAR_SHAPES)('%s 能以全部 12 个配色绘制，ID 只落在裁剪与渐变上', shape => {
    const cropped = Boolean(GEOMETRIC_SHAPES[shape].paint);
    for (const color of AVATAR_COLORS) {
      const markup = geometricAvatarMarkup(shape, color, `m_${shape}_${color}`);
      expect(markup).not.toMatch(/undefined|null|%ID%/);
      // Nothing but the clipPath and the aurora gradient ever carries an id.
      const own = [...(color === 'aurora' ? [`m_${shape}_${color}g`] : []), ...(cropped ? [`m_${shape}_${color}`] : [])];
      expect([...markup.matchAll(/ id="([^"]+)"/g)].map(match => match[1])).toEqual(own);
      expect(markup.includes(`<clipPath id="m_${shape}_${color}"><path d="${GEOMETRIC_SHAPES[shape].body}"/></clipPath>`)).toBe(cropped);
      expect(markup.includes(`clip-path="url(#m_${shape}_${color})"`)).toBe(cropped);
      expect(markup.includes(`<linearGradient id="m_${shape}_${color}g"`)).toBe(color === 'aurora');
    }
  });

  it('默认 star/blue 渲染电光蓝折星，配色调换后主体颜色随之改变', () => {
    const star = geometricAvatarMarkup('star', 'blue', 'x');
    expect(star).toContain(`<path d="${GEOMETRIC_SHAPES.star.body}" fill="#2456FF"/>`);
    expect(geometricAvatarMarkup('star', 'green', 'x')).toContain(`fill="#2ADB5C"/>`);
    expect(geometricAvatarMarkup('star', 'black', 'x')).toContain(`fill="#32323F"/>`);
    expect(geometricAvatarMarkup(null, undefined, 'x')).toBe(star);
    expect(normalizeAvatar(undefined)).toEqual({ ...DEFAULT_AVATAR });
  });

  it('squircle/green 为 Qoder 绿小卷，额前卷线在黑色配色下改用白色', () => {
    const small = geometricAvatarMarkup('squircle', 'green', 'x');
    expect(small).toContain(`<path d="${GEOMETRIC_SHAPES.squircle.body}" fill="#2ADB5C"/>`);
    expect(small).toContain('stroke="#000000" stroke-width="30"');
    expect(geometricAvatarMarkup('squircle', 'black', 'x')).toContain('stroke="#FFFFFF" stroke-width="30"');
    for (const color of ['green', 'black']) {
      const markup = geometricAvatarMarkup('squircle', color, 'x');
      expect(markup).toContain('M380.444 337.413C439.37 416.894 534.611 415.744');
    }
  });

  it('品牌双眼随造型整体平移缩放：白眼、偏右黑瞳、右倾 10°、右眼略低', () => {
    for (const shape of AVATAR_SHAPES) {
      const [x, y, scale] = GEOMETRIC_SHAPES[shape].eyes;
      const markup = geometricAvatarMarkup(shape, 'blue', 'x');
      expect(markup).toContain(`<g transform="translate(${x} ${y}) scale(${scale}) translate(-513.2875 -533.09)">`);
      // Each pupil sits to the right of its eye's centre; the right eye and pupil sit lower.
      const eyes = [...markup.matchAll(/<ellipse cx="([\d.]+)" cy="([\d.]+)" rx="([\d.]+)" ry="([\d.]+)" transform="rotate\(10 ([\d.]+) ([\d.]+)\)" fill="(white|black)"\/>/g)]
        .map(match => ({ cx: Number(match[1]), cy: Number(match[2]), rx: Number(match[3]), ry: Number(match[4]), pivotX: match[5], pivotY: match[6], fill: match[7] }));
      expect(eyes.map(eye => eye.fill)).toEqual(['white', 'black', 'white', 'black']);
      expect(eyes.map(eye => [eye.rx, eye.ry])).toEqual([[79.4815, 116.481], [35.6296, 65.7778], [79.4815, 116.481], [35.6296, 65.7778]]);
      for (const [eye, pupil] of [[eyes[0], eyes[1]], [eyes[2], eyes[3]]]) {
        expect(pupil.cx).toBeGreaterThan(eye.cx);
        expect(pupil.cy).toBeGreaterThan(eye.cy);
        expect([eye.pivotX, eye.pivotY]).toEqual([String(eye.cx), String(eye.cy)]);
        expect([pupil.pivotX, pupil.pivotY]).toEqual([String(pupil.cx), String(pupil.cy)]);
      }
      expect(eyes[2].cy).toBeCloseTo(eyes[0].cy + 9.292, 3);
      expect(markup.match(/<ellipse/g)).toHaveLength(4);
    }
  });

  it('极光的主色槽使用线性渐变，其余色槽保持实色', () => {
    const markup = geometricAvatarMarkup('whale', 'aurora', 'g_1');
    expect(markup).toContain('<linearGradient id="g_1g" x1="22" y1="7" x2="72" y2="92" gradientUnits="userSpaceOnUse">');
    expect(markup).toContain('<stop offset="0%" stop-color="#85FB72"/><stop offset="47%" stop-color="#00E1BC"/><stop offset="100%" stop-color="#2188FF"/>');
    // Every layer drawn in the primary slot takes the gradient: the spout and the body.
    const { whale } = GEOMETRIC_SHAPES;
    const primary = [...whale.under, [0, whale.body]].filter(([tone]) => tone === 0).length;
    expect(markup.match(/fill="url\(#g_1g\)"/g)).toHaveLength(primary);
    expect(markup).toContain('fill="#92FFD9"');
    expect(markup).toContain('fill="#058EDB"');
    expect(geometricAvatarMarkup('star', 'aurora', 'g_2')).toContain('<linearGradient id="g_2g"');
    expect(geometricAvatarMarkup('star', 'blue', 'g_3')).not.toContain('linearGradient');
  });

  it.each(['__proto__', 'constructor', 'toString', 'STAR', '<script>', '', null, 7, {}])('非法造型 %j 与非法配色回退默认', shape => {
    expect(geometricAvatarMarkup(shape, 'blue', 'x')).toBe(geometricAvatarMarkup('star', 'blue', 'x'));
    for (const color of ['__proto__', 'constructor', 'BLUE', 'red;background:url(x)', '', null, 9, {}]) {
      expect(geometricAvatarMarkup('star', color, 'x')).toBe(geometricAvatarMarkup('star', 'blue', 'x'));
    }
  });

  it('白名单之外的字符串不会进入标记', () => {
    const hostile = geometricAvatarMarkup('<img onerror=1>', 'x" onload="y', 'safe');
    expect(hostile).not.toMatch(/img|onerror|onload/);
    expect(hostile).toBe(geometricAvatarMarkup('star', 'blue', 'safe'));
  });

  it.each(['', 'a b', 'a"b', '<i>', '../x', 'a#b', 'url(x)'])('非法本地 ID %j 被拒绝', id => {
    expect(() => geometricAvatarMarkup('star', 'blue', id)).toThrow('Invalid avatar mask ID');
  });

  it('同一组合重复渲染只替换 ID，不同 ID 互不串用', () => {
    const first = geometricAvatarMarkup('gem', 'aurora', 'one');
    const second = geometricAvatarMarkup('gem', 'aurora', 'two');
    expect(first).toContain('clip-path="url(#one)"');
    expect(first).toContain('fill="url(#oneg)"');
    expect(second).toContain('clip-path="url(#two)"');
    expect(second).toContain('fill="url(#twog)"');
    expect(second).not.toContain('one');
    expect(first.replaceAll('one', 'two')).toBe(second);
  });

  it('色板按钮背景：极光为三色渐变，其余为主色', () => {
    expect(geometricColorCss('aurora')).toBe(AURORA_CSS);
    expect(AVATAR_COLORS.map(geometricColorCss)).toEqual(AVATAR_COLORS.map(color => (color === 'aurora' ? AURORA_CSS : GEOMETRIC_COLORS[color][0])));
    expect(geometricColorCss('green')).toBe('#2ADB5C');
    expect(geometricColorCss('blue')).toBe('#2456FF');
    expect(geometricColorCss('nope')).toBe('#2456FF');
    expect(geometricColorCss('__proto__')).toBe('#2456FF');
  });

  it('外轮廓并集只含底层、主体与顶层路径，排除内部配色块', () => {
    for (const shape of AVATAR_SHAPES) {
      const def = GEOMETRIC_SHAPES[shape];
      const expected = [...(def.under ?? []).map(([, d]) => d), def.body, ...(def.over ?? []).map(([, d]) => d)];
      expect(geometricSilhouettePaths(shape)).toBe(expected.map(d => `<path d="${d}"/>`).join(''));
      for (const [, d] of def.paint ?? []) expect(geometricSilhouettePaths(shape)).not.toContain(d);
    }
    expect(geometricSilhouettePaths('wave')).toBe(`<path d="${GEOMETRIC_SHAPES.wave.under[0][1]}"/><path d="${GEOMETRIC_SHAPES.wave.body}"/>`);
    expect(geometricSilhouettePaths('nope')).toBe(geometricSilhouettePaths('star'));
    expect(geometricSilhouettePaths('__proto__')).toBe(geometricSilhouettePaths('star'));
  });
});
