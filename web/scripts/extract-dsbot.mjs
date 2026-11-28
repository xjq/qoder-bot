import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const commit = 'd104d9ca18d69a35460f14e15dff4d553181433a';
const reference = fileURLToPath(new URL('../../DS-Bot/', import.meta.url));
const root = new URL('../', import.meta.url);
const sources = {};
const read = path => {
  const text = execFileSync('git', ['-C', reference, 'show', `${commit}:${path}`], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  sources[path] = createHash('sha256').update(text).digest('hex');
  return text;
};
const outputs = {};
const save = (path, text) => {
  writeFileSync(new URL(path, root), text);
  outputs[path] = createHash('sha256').update(text).digest('hex');
};
const banner = path => `// Adapted from DS-Bot ${commit}, ${path}; Apache-2.0, Copyright 2026 Fei2411 and contributors.\n`;
for (const [from, to] of [
  ['ds-bot/src/client/characters.js', 'characters.js'],
  ['ds-bot/src/client/inks.js', 'inks.js'],
  ['ds-bot/src/client/icons.js', 'icons.jsx'],
]) save(`src/dsbot-ui/${to}`, banner(from) + read(from));

read('ds-bot/src/client/bot-settings.js');
const motionSource = read('ds-bot/src/client/motion.js').split('\n').slice(34, 74).join('\n');
const curves = await import(`data:text/javascript;base64,${Buffer.from(motionSource).toString('base64')}`);
const expand = text => text.replace(/\$\{([^}]+)\}/g, (_, expression) => {
  const property = /^(SPRING_\w+)\.(duration|easing)$/.exec(expression);
  if (property) return curves[property[1]][property[2]];
  const call = /^spring\((SPRING_\w+),\s*'([^']+)'\)$/.exec(expression);
  if (call) return curves.spring(curves[call[1]], call[2]);
  throw new Error(`Unrecognized frozen style expression: ${expression}`);
});
const styleLines = read('ds-bot/src/client/styles.js').split('\n');
const selected = ranges => expand(ranges.map(([start, end]) => styleLines.slice(start - 1, end).join('\n')).join('\n'));
const cssBanner = '/* Adapted from DS-Bot ' + commit + '; selected original rules; Apache-2.0. */\n';
const { INKS } = await import(new URL('src/dsbot-ui/inks.js', root).href);
const inkVariables = 'body{' + Object.entries(INKS).map(([name, [light]]) => `--bt-ink-${name}:${light}`).join(';') + '}';
save('src/dsbot-ui/base.css', cssBanner + selected([[17, 17], [24, 29], [120, 155], [226, 226], [395, 408], [410, 414], [416, 416], [419, 424], [515, 535], [552, 562], [1540, 1541], [1567, 1567]]) + '\n' + inkVariables + '\n');
save('src/dsbot-ui/chat.css', cssBanner + selected([[212, 216], [237, 245], [1719, 1722], [1724, 1724]]) + '\n');
save('src/dsbot-ui/frame.css', cssBanner + read('app/ui/src/app.css'));

const light = read('ds-bot/src/client/themes.js').match(/deepseek:\s*\{\s*label:[\s\S]*?light:\s*\{([^}]+)\}/)[1];
const colors = Object.fromEntries([...light.matchAll(/(\w+):\s*'(#[0-9a-f]+)'/gi)].map(match => [match[1], match[2]]));
if (Object.keys(colors).length !== 8) throw new Error('Frozen theme schema changed');
const palette = { main: colors.bg, sidebar: colors.sidebar, bubble: colors.bubble, card: colors.card, ink: colors.text, user: colors.user, userInk: colors.userText, accent: colors.accent };
save('src/dsbot-ui/tokens.js', banner('ds-bot/src/client/themes.js') + `export const palette = Object.freeze(${JSON.stringify(palette, null, 2)});\n`);
save('licenses/DS-Bot-Apache-2.0.txt', read('LICENSE'));
save('THIRD_PARTY_NOTICES.txt', `QoderBot visual elements adapted from DS-Bot\nCopyright 2026 Fei2411 and the DS Bot contributors\nSource commit: ${commit}\nLicense: Apache License 2.0; see licenses/DS-Bot-Apache-2.0.txt.\n\nChanges: selected visual modules and CSS rules are extracted; QoderBot provides its own state, API and accessible component composition. No DSH engine, pairing, Relay, brand logos or user data are included.\nSource and extracted-file hashes are in visual/source.json.\n\nReact and React DOM: MIT, Copyright Meta Platforms, Inc. and affiliates.\n`);
save('licenses/React-MIT.txt', readFileSync(new URL('node_modules/react/LICENSE', root), 'utf8'));
save('visual/source.json', JSON.stringify({ project: 'DS-Bot', commit, sources, outputs, theme: 'deepseek.light', extractedAt: new Date().toISOString() }, null, 2) + '\n');
console.log(`Extracted frozen DS-Bot visual sources at ${commit}`);
