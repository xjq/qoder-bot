// QoderBot geometric avatars (Issue #138).
//
// Pure, locally controlled vector data: twenty silhouettes in a transparent 100×100 box,
// each drawn with one of twelve four-slot palettes [primary, light, shadow, accent]. The
// path data and the face are lifted unchanged from the offline picker page that shipped
// with the artwork (docs/design/bot-avatars/index.html at commit 9131ebc3c21), so every
// {shape, color} pair here draws the same picture as assets/bot-avatars/SVG.
//
// A layer is [tone, path]; tone indexes the palette. `under` sits behind the body, `paint`
// is cropped to the body, `over` sits on top. Nothing here reads from the network, from
// the cloud description, or from anything a user typed: callers pass a whitelisted shape
// and color, and an id made only of [A-Za-z0-9_-].

const DEFAULT_SHAPE = 'star';
const DEFAULT_COLOR = 'blue';
const ID = '%ID%';
const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

const COLORS = {
  black: ['#32323F', '#9393B1', '#58586F', '#C6FF59'],
  brown: ['#B86436', '#FFAD56', '#7B3729', '#FFDB72'],
  red: ['#F92948', '#FF8490', '#BE0D45', '#FFBC40'],
  orange: ['#FF761B', '#FFBE57', '#ED4520', '#FFE36B'],
  yellow: ['#FFC508', '#FFE977', '#FF8C0A', '#FF6438'],
  green: ['#2ADB5C', '#A2F65B', '#00A765', '#067452'],
  cyan: ['#00BADE', '#76F2F3', '#0086CD', '#2456FF'],
  blue: ['#2456FF', '#83ACFF', '#1533CE', '#55DFFF'],
  violet: ['#7536F5', '#C3A2FF', '#4F18BE', '#FF9CDF'],
  magenta: ['#FF308F', '#FF94CD', '#C90C6C', '#FFBB65'],
  gray: ['#8592A6', '#C4D3E7', '#566180', '#C5FD6A'],
  aurora: ['#00DDBF', '#92FFD9', '#058EDB', '#2658FA'],
};

const SHAPES = {

  whale: { eyes: [65, 55, 0.116],
    body: 'M30 59C31 39 43 26 62 26C80 26 95 40 95 60C95 78 81 91 59 91C37 91 14 81 14 55Q24 66 30 59Z',
    under: [
      [2, 'M15 61C1 57 0 38 10 39Q14 39 17 46C24 33 37 46 22 56Q23 61 28 62L23 70Z'],
      [0, 'M52 22C42 22 35 19 36 14C37 5 49 7 52 22Z'],
      [1, 'M56 22C53 15 53 6 60 5C69 3 74 16 56 22Z'],
    ],
    paint: [
      [2, 'M10 55Q39 101 100 62V100H8Z'],
      [1, 'M27 85Q61 74 97 79V100H27Z'],
    ]},
  star: { eyes: [53, 51, 0.126],
    body: 'M43 10Q50 -1 58 10L70 27L89 31Q101 34 93 45L77 62L77 84Q77 96 65 91L47 82L26 90Q13 95 15 81L19 60L6 43Q-2 32 12 30L33 27Z',
    paint: [[1, 'M38 88L81 59L90 100H40Z']]},
  moon: { eyes: [38.5, 55.5, 0.11],
    body: 'M50 8C19 9 1 34 9 61C18 99 72 105 91 66Q95 58 86 59C60 62 48 38 56 16Q59 7 50 8Z',
    paint: [[2, 'M3 33Q15 91 65 76Q84 71 98 54L82 97H8Z']],
    over: [[3, 'M76 9C79 22 81 24 93 27C81 30 79 32 76 45C73 32 71 30 59 27C71 24 73 22 76 9Z']]},
  wave: { eyes: [52, 40, 0.11],
    body: 'M5 44C5 24 23 13 35 25Q50 10 65 25C78 13 96 24 96 44C96 60 80 69 66 55Q51 70 35 55C22 69 5 61 5 44Z',
    under: [[2, 'M7 62Q21 72 35 61Q50 73 66 61Q80 73 94 62C99 83 78 94 65 79Q50 94 35 79C21 94 2 83 7 62Z']]},
  squircle: { eyes: [51, 53, 0.138],
    curl: true,
    body: 'M8 42C8 20 31 1 50 9L82 26Q92 31 92 45V85Q92 94 83 90L76 87Q62 97 50 91L18 74Q8 69 8 55Z',
    paint: [[2, 'M6 50Q6 62 22 70L54 87Q65 93 76 87L86 91L78 105H4Z']]},
  zed: { eyes: [52, 55, 0.132],
    body: 'M14 49Q9 23 36 23H64Q91 23 86 49L80 69Q74 90 50 90Q26 90 20 69Z',
    under: [[1, 'M29 49C9 48 -1 29 8 13Q11 8 13 15Q16 29 33 28Z M71 49C91 48 101 29 92 13Q89 8 87 15Q84 29 67 28Z']],
    paint: [
      [2, 'M12 61Q32 80 57 78Q77 76 89 54L71 98H29Z'],
      [3, 'M35 19H58L44 34Z'],
    ]},
  hex: { eyes: [52, 51, 0.133],
    body: 'M32 22C30 -3 72 -1 68 24C90 11 107 46 84 52C105 62 85 95 66 79C67 105 26 101 32 77C10 90 -6 54 16 48C-5 37 15 6 32 22Z',
    paint: [
      [2, 'M-4 36Q-1 62 23 49Q4 71 32 77Q10 101 -3 82Z'],
      [1, 'M68 24Q88 23 89 46L103 22L70 6Z'],
    ]},
  gumdrop: { eyes: [52, 60, 0.121],
    curl: true,
    body: 'M31 20Q41 -1 56 17L91 62Q101 75 86 81L73 89H23Q3 89 10 70Z',
    paint: [
      [1, 'M64 94V85Q64 71 77 71H102V97Z'],
      [2, 'M64 89L95 71V92Z'],
    ]},
  peanut: { eyes: [50, 50, 0.122],
    body: 'M13 38C7 12 38 -3 56 13Q64 19 67 28Q69 37 77 42C103 60 82 103 52 91Q39 87 34 74Q31 65 23 59Q14 52 13 38Z',
    paint: [
      [1, 'M6 24Q25 46 53 21L79 1H1Z'],
      [2, 'M28 84Q55 58 89 68L90 97H34Z'],
    ]},
  saucer: { eyes: [48, 42.5, 0.113],
    body: 'M17 64Q10 23 43 18Q74 13 82 49Q62 71 17 64Z',
    under: [[2, 'M4 65C-1 51 87 27 95 44C103 57 78 77 55 82C32 87 9 81 4 65Z']],
    paint: [[2, 'M13 58Q68 51 69 26L86 47V69H11Z']],
    over: [
      [1, 'M4 65Q2 58 16 50L16.6 62Q53 65 81.5 47L77.4 36Q95 35 96 44C100 63 8 86 4 65Z'],
      [2, 'M30 67A3.25 3.25 0 1 1 23.5 67A3.25 3.25 0 1 1 30 67M56 63A3.25 3.25 0 1 1 49.5 63A3.25 3.25 0 1 1 56 63M81 54A3.25 3.25 0 1 1 74.5 54A3.25 3.25 0 1 1 81 54'],
    ]},
  bunny: { eyes: [55, 63, 0.129],
    body: 'M12 65C12 46 29 31 49 31C72 31 86 44 86 64C86 82 70 94 49 94C28 94 12 83 12 65Z',
    under: [
      [2, 'M48 40L61 15Q68 3 79 11L92 23C103 35 90 45 73 31L64 48Z'],
      [0, 'M27 46L16 22C9 3 34 -3 39 15L45 42Z'],
    ],
    paint: [[1, 'M6 43Q12 86 50 97H2Z']],
    over: [[1, 'M69 9Q74 7 80 11L92 23C103 35 90 45 73 31L67 26Q57 18 69 9Z']]},
  kitty: { eyes: [54, 56, 0.139],
    body: 'M12 42L15 18Q16 8 25 13L42 23Q50 21 59 23L77 12Q84 8 85 18L88 42C102 73 80 90 50 90C18 90 -1 70 12 42Z',
    paint: [
      [2, 'M11 13L32 28Q20 31 11 48Z'],
      [2, 'M87 10L68 27Q82 32 89 46Z'],
      [1, 'M35 16H44L43 33Q39 39 35 33Z M48 17H57L56 30Q52 36 48 30Z'],
    ]},
  beacon: { eyes: [53, 57, 0.137],
    body: 'M13 45Q13 27 31 27H69Q87 27 87 45V69Q87 87 69 87H31Q13 87 13 69Z',
    under: [
      [2, 'M33 32L27 15L34 13L42 32Z M18 42H12Q5 42 5 49V62Q5 69 12 69H18Z M82 42H88Q95 42 95 49V62Q95 69 88 69H82Z'],
      [3, 'M38 14A9 9 0 1 1 20 14A9 9 0 1 1 38 14Z'],
    ],
    paint: [
      [2, 'M11 63Q19 78 34 78H90V92H10Z'],
      [1, 'M13 47Q25 35 45 35H91V19H9Z'],
    ]},
  plus: { eyes: [51, 51, 0.119],
    body: 'M36 32L40 14Q42 4 52 6L68 10Q78 12 76 22L72 40L88 44Q97 46 95 56L91 70Q89 80 79 78L63 74L59 89Q57 97 48 95L31 91Q21 89 24 79L28 65L12 61Q3 59 5 49L9 34Q11 26 20 28Z',
    paint: [
      [2, 'M17 62L64 74L54 110H15Z'],
      [1, 'M69 7Q56 27 72 40L89 26L77 6Z'],
    ]},
  magnet: { eyes: [53, 66, 0.119],
    body: 'M10 19Q10 12 17 12H34Q41 12 41 19V40A9 9 0 0 0 59 40V19Q59 12 66 12H83Q90 12 90 19V52A40 40 0 0 1 10 52Z',
    paint: [
      [1, 'M6 5H95V30H6Z'],
      [2, 'M6 41Q12 77 45 83C67 87 92 74 93 43V98H4Z'],
    ],
    over: [[3, 'M53 4L43 17H49L47 26L57 13H51Z']]},
  acorn: { eyes: [52, 62, 0.123],
    body: 'M19 39L82 33L84 50Q85 74 67 84Q60 87 57 93Q54 98 49 93L41 90Q20 85 18 59Z',
    under: [[2, 'M38 26L34 14Q31 6 39 5Q44 4 45 10L49 23Z']],
    paint: [[1, 'M10 48Q17 90 69 84L49 103L8 80Z']],
    over: [
      [2, 'M9 43C10 15 72 3 87 30Q94 42 81 44L20 53Q8 55 9 43Z'],
      [1, 'M23 36Q25 29 35 27Q40 27 38 31L28 39Q21 43 23 36Z'],
    ]},
  pebbles: { eyes: [52, 39, 0.111],
    body: 'M15 28L42 12Q50 7 59 12L87 28Q100 36 87 45L60 62Q50 68 41 62L14 45Q1 37 15 28Z',
    under: [
      [2, 'M15 53L43 38Q51 33 59 38L86 54Q100 62 86 71L60 88Q51 94 41 88L14 71Q1 62 15 53Z'],
      [1, 'M15 40L43 25Q51 20 59 25L86 41Q100 49 86 58L60 75Q51 81 41 75L14 58Q1 49 15 40Z'],
    ]},
  cushion: { eyes: [52, 53, 0.135],
    curl: true,
    body: 'M9 27Q7 14 20 12L68 6Q81 4 83 17L91 71Q93 84 80 86L32 93Q19 95 17 82Z',
    paint: [
      [2, 'M9 43L46 91L12 101Z'],
      [1, 'M52 5L92 44V-3Z'],
    ]},
  ring: { eyes: [52, 43.5, 0.119],
    body: 'M86 50A36 36 0 1 1 14 50A36 36 0 1 1 86 50Z',
    under: [[2, 'M3.197 71.116A49.5 19.5 -19 0 1 96.803 38.884L96.95 39.5L90.15 41.9L89.995 41.229A42.3 10.3 -19 0 0 10.005 68.771L10.35 69.5L3.6 72Z']],
    paint: [[2, 'M32 85Q81 74 83 38L96 39V94H32Z']],
    over: [[1, 'M96.803 38.884A49.5 19.5 -19 0 1 3.197 71.116L10.005 68.771A42.3 10.3 -19 0 0 89.995 41.229Z']]},
  gem: { eyes: [52, 50, 0.124],
    body: 'M43 8Q50 1 57 8L92 43Q99 50 92 57L57 92Q50 99 43 92L8 57Q1 50 8 43Z',
    paint: [
      [1, 'M16 28H86L51 -2Z'],
      [2, 'M2 54L72 80L51 104Z'],
      [3, 'M49 71.457L72 80L50 98Z'],
    ]},
};

const AURORA = [["0%","#85FB72"],["47%","#00E1BC"],["100%","#2188FF"]];

const CURL = 'M380.444 337.413C439.37 416.894 534.611 415.744 582.574 354.762C606.554 324.273 579.148 273.91 551.055 302.688C514.651 339.98 566.815 415.524 642.87 425.116';

// The brand face: two white eyes with pupils set to the right, both tilted 10°, the right
// eye a touch lower. The group moves and scales as one, so the pupils always agree.
const FACE = `<g transform="translate(%X% %Y%) scale(%SCALE%) translate(-513.2875 -533.09)">
<ellipse cx="433.889" cy="528.444" rx="79.4815" ry="116.481" transform="rotate(10 433.889 528.444)" fill="white"/>
<ellipse cx="476.837" cy="537.409" rx="35.6296" ry="65.7778" transform="rotate(10 476.837 537.409)" fill="black"/>
<ellipse cx="592.686" cy="537.736" rx="79.4815" ry="116.481" transform="rotate(10 592.686 537.736)" fill="white"/>
<ellipse cx="635.633" cy="546.7" rx="35.6296" ry="65.7778" transform="rotate(10 635.633 546.7)" fill="black"/>
%CURL%
</g>`;

const freezePalette = slots => Object.freeze([...slots]);
const freezeShape = ({ eyes, body, curl, under, paint, over }) => Object.freeze({
  eyes: Object.freeze([...eyes]),
  body,
  ...(curl ? { curl } : {}),
  ...(under ? { under: Object.freeze(under.map(freezePalette)) } : {}),
  ...(paint ? { paint: Object.freeze(paint.map(freezePalette)) } : {}),
  ...(over ? { over: Object.freeze(over.map(freezePalette)) } : {}),
});

/** The twelve palettes in AVATAR_COLORS order, each [primary, light, shadow, accent]. */
export const GEOMETRIC_COLORS = Object.freeze(Object.fromEntries(
  Object.entries(COLORS).map(([color, slots]) => [color, freezePalette(slots)])));
/** Stops of the `aurora` gradient, which stands in for the primary slot of that palette. */
export const AURORA_STOPS = Object.freeze(AURORA.map(Object.freeze));
/** The twenty silhouettes in AVATAR_SHAPES order. */
export const GEOMETRIC_SHAPES = Object.freeze(Object.fromEntries(
  Object.keys(SHAPES).map(shape => [shape, freezeShape(SHAPES[shape])])));

const templates = new Map();
const silhouettes = new Map();

function template(shape, color) {
  const key = `${shape}|${color}`;
  if (templates.has(key)) return templates.get(key);
  const def = SHAPES[shape];
  const palette = COLORS[color];
  const primary = color === 'aurora' ? `url(#${ID}g)` : palette[0];
  const ink = [primary, palette[1], palette[2], palette[3]];
  const layers = paths => paths.map(([tone, d]) => `<path fill="${ink[tone]}" d="${d}"/>`).join('');
  const defs = color === 'aurora' || def.paint
    ? `<defs>${color === 'aurora' ? `<linearGradient id="${ID}g" x1="22" y1="7" x2="72" y2="92" gradientUnits="userSpaceOnUse">${AURORA.map(([offset, value]) => `<stop offset="${offset}" stop-color="${value}"/>`).join('')}</linearGradient>` : ''}${def.paint ? `<clipPath id="${ID}"><path d="${def.body}"/></clipPath>` : ''}</defs>`
    : '';
  const markup = `${defs}${def.under ? layers(def.under) : ''}<path d="${def.body}" fill="${primary}"/>${def.paint ? `<g clip-path="url(#${ID})">${layers(def.paint)}</g>` : ''}${def.over ? layers(def.over) : ''}`
    + FACE.replace('%X%', def.eyes[0]).replace('%Y%', def.eyes[1]).replace('%SCALE%', def.eyes[2])
      .replace('%CURL%', def.curl ? `<path d="${CURL}" fill="none" stroke="${color === 'black' ? '#FFFFFF' : '#000000'}" stroke-width="30"/>` : '');
  templates.set(key, markup);
  return markup;
}

/**
 * Inner SVG markup for one avatar, in a 0 0 100 100 viewBox. `id` becomes the local
 * clipPath and gradient id, so it must be unique among the SVGs on the page. Shapes and
 * colors outside the whitelist fall back to the default look.
 */
export function geometricAvatarMarkup(shape, color, id) {
  if (!ID_PATTERN.test(id)) throw new Error('Invalid avatar mask ID');
  return template(Object.hasOwn(SHAPES, shape) ? shape : DEFAULT_SHAPE, Object.hasOwn(COLORS, color) ? color : DEFAULT_COLOR).replaceAll(ID, id);
}

/** The background value of the color swatch for a picker button. */
export function geometricColorCss(color) {
  if (color === 'aurora') return `linear-gradient(135deg,${AURORA.map(([offset, value]) => `${value} ${offset}`).join(',')})`;
  return COLORS[Object.hasOwn(COLORS, color) ? color : DEFAULT_COLOR][0];
}

/**
 * Every closed outline that sticks out of or makes up a silhouette (under, body and over
 * layers, never the cropped paint), as bare <path d> elements that inherit fill and stroke
 * from their parent. The default nonzero fill rule keeps overlapping parts solid.
 */
export function geometricSilhouettePaths(shape) {
  const key = Object.hasOwn(SHAPES, shape) ? shape : DEFAULT_SHAPE;
  if (silhouettes.has(key)) return silhouettes.get(key);
  const { body, under, over } = SHAPES[key];
  const paths = [...(under ?? []).map(([, d]) => d), body, ...(over ?? []).map(([, d]) => d)]
    .map(d => `<path d="${d}"/>`).join('');
  silhouettes.set(key, paths);
  return paths;
}
