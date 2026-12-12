import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { macMenuTemplate } from '../src/menu.mjs';

test('mac menu keeps native app/edit/window roles in every build', () => {
  for (const isPackaged of [true, false]) {
    const roles = macMenuTemplate({ isPackaged }).map(item => item.role);
    assert.deepEqual(roles.slice(0, 3), ['appMenu', 'editMenu', 'windowMenu']);
  }
  assert.deepEqual(macMenuTemplate().map(item => item.role), ['appMenu', 'editMenu', 'windowMenu', 'viewMenu']);
});

test('production mac menu exposes no reload or DevTools entry; development keeps viewMenu', () => {
  const packaged = macMenuTemplate({ isPackaged: true });
  assert.equal(packaged.some(item => item.role === 'viewMenu'), false);
  assert.equal(JSON.stringify(packaged).includes('devtools'), false);
  const dev = macMenuTemplate({ isPackaged: false });
  assert.equal(dev.some(item => item.role === 'viewMenu'), true);
});

test('main wires the mac menu only on darwin and imports the updater for win32 and darwin', () => {
  const main = readFileSync(new URL('../src/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /if \(process\.platform === 'darwin'\) Menu\.setApplicationMenu\(Menu\.buildFromTemplate\(macMenuTemplate\(\{ isPackaged: app\.isPackaged \}\)\)\)/);
  assert.match(main, /if \(process\.platform === 'win32' \|\| process\.platform === 'darwin'\)/);
  // The Windows hidden-menu-bar scheme stays untouched for non-mac platforms.
  assert.match(main, /autoHideMenuBar: true/);
});