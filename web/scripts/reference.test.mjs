import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { spawnSync, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const fixture = path.join(root, 'web/visual/reference')
const commit = 'd104d9ca18d69a35460f14e15dff4d553181433a'
const require = createRequire(path.join(root, 'web/package.json'))
const { createElement: h, Fragment } = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { JSDOM } = require('jsdom')
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const read = name => readFile(path.join(fixture, name), 'utf8')
const git = (...args) => execFileSync('git', ['-C', path.join(root, 'DS-Bot'), ...args])
const prepare = () => {
  const result = spawnSync(process.execPath, [path.join(root, 'web/scripts/prepare-reference.mjs')], { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, `Fixed-source generator must exist and succeed:\n${result.stderr}`)
}
let source
let css
let manifest
before(async () => {
  prepare()
  source = await import(pathToFileURL(path.join(fixture, 'generated-source.mjs')))
  css = await read('source.css')
  manifest = JSON.parse(await read('source.json'))
})
const dom = element => new JSDOM(renderToStaticMarkup(element)).window.document
const grid = (look = { shape: 'star', color: 'blue' }, extra = {}) => dom(h(source.CharacterGrid, { look, onShape() {}, onColor() {}, ...extra }))

const web = path.join(root, 'web')
const target = path.join(web, 'visual/target')
const readTarget = async name => {
  try { return await readFile(path.join(target, name), 'utf8') }
  catch (error) {
    if (error.code === 'ENOENT') assert.fail(`Isolated target entry is missing: ${name}`)
    throw error
  }
}
const imports = text => [...text.matchAll(/(?:\bfrom\s*|\bimport\s*|\bimport\s*\(\s*)['"]([^'"]+)['"]/g)].map(match => match[1])
const builds = new Map()
function buildEntry(entry) {
  if (!builds.has(entry)) builds.set(entry, (async () => {
    if (entry.startsWith('visual/target/')) await readTarget('index.html')
    const { build } = await import('vite')
    let modules
    const result = await build({
      root: web, configFile: path.join(web, 'vite.config.js'), configLoader: 'native',
      mode: 'production', logLevel: 'silent',
      plugins: [{ name: 'reference-module-audit', generateBundle() {
        modules = [...this.getModuleIds()].map(id => id.replaceAll('\\', '/'))
      } }],
      build: { write: false, copyPublicDir: false, minify: false,
        rolldownOptions: { input: path.join(web, entry) } },
    })
    assert.ok(!Array.isArray(result) && Array.isArray(result.output), 'One independent entry must produce an in-memory bundle')
    assert.ok(modules?.length, 'Audit must inspect the complete build module graph, including styles')
    const html = result.output.find(item => item.type === 'asset' && item.fileName === entry)
    assert.ok(html, `HTML entry did not compile: ${entry}`)
    return { output: result.output, modules }
  })())
  return builds.get(entry)
}
async function settle(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (check()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.fail('Compiled entry did not settle in the Node DOM')
}
async function entryDOM(t, entry, search = '') {
  const { output } = await buildEntry(entry)
  const chunks = output.filter(item => item.type === 'chunk')
  assert.equal(chunks.length, 1, 'Offline capture must not require other JavaScript chunks')
  assert.deepEqual(chunks[0].imports, [])
  assert.deepEqual(chunks[0].dynamicImports, [])
  // Node-only DOM execution of the in-memory bundle; no browser, CSS rasterizer or resource loader.
  const instance = new JSDOM('<!doctype html><div id="root"></div>', {
    url: `http://fixture.invalid/${entry}${search}`, runScripts: 'outside-only',
  })
  const effects = []
  const forbidden = name => function () {
    effects.push(name)
    throw new Error(`Capture entry attempted forbidden side effect: ${name}`)
  }
  t.after(() => {
    instance.window.close()
    assert.deepEqual(effects, [], 'Captures must not access network, storage or service workers')
  })
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']) instance.window[name] = forbidden(name)
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB', 'caches']) {
    Object.defineProperty(instance.window, name, { get: forbidden(name) })
  }
  instance.window.navigator.sendBeacon = forbidden('sendBeacon')
  Object.defineProperty(instance.window.navigator, 'serviceWorker', { get: forbidden('serviceWorker') })
  instance.window.eval(chunks[0].code)
  await settle(() => instance.window.document.querySelector('#root > main'))
  return instance.window.document
}

async function inputDraft(doc, value) {
  const field = doc.querySelector('textarea')
  assert.ok(field, 'Composer capture textarea is missing')
  const window = doc.defaultView
  Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, value)
  field.dispatchEvent(new window.Event('input', { bubbles: true }))
  // React updates defaultValue only after the controlled draft has round-tripped through local state.
  await settle(() => field.defaultValue === value)
  assert.equal(field.value, value)
}

// Capture host dimensions are specified from the frozen source card, never target output.
test('shared capture host adds only the source-card width and viewport margin, with no component overrides', async () => {
  const frame = await read('frame.css')
  const doc = new JSDOM(`<style>${frame}</style>`).window.document
  const rules = [...doc.styleSheets[0].cssRules]
  for (const rule of rules) assert.match(rule.selectorText, /^\.reference-[\w-]+(?: [hpa][\d]?)*$/, 'Host rules must not select bt-* or global elements')
  const capture = rules.find(rule => rule.selectorText === '.reference-capture')
  assert.ok(capture, 'Shared source-card capture host is missing')
  // jsdom's CSSOM expands the specified margin shorthand into four longhands.
  assert.deepEqual([...capture.style].sort(), ['margin-bottom', 'margin-left', 'margin-right', 'margin-top', 'max-width', 'width'])
  assert.equal(capture.style.width, '400px')
  assert.equal(capture.style.maxWidth, 'calc(100% - 48px)')
  assert.equal(capture.style.margin, '24px auto')
  assert.doesNotMatch(frame.replace(/\/\*[\s\S]*?\*\//g, ''), /transform|opacity|visibility|display\s*:\s*none|animation|filter|!important/)
})

test('source capture entry imports the original CharacterGrid and cannot import target visuals', async () => {
  const main = await read('main.jsx')
  assert.match(main, /import\s*\{[^}]*\bCharacterGrid\b[^}]*\}\s*from\s*['"]\.\/generated-source\.mjs['"]/)
  assert.deepEqual(imports(main).sort(), ['./frame.css', './generated-source.mjs', './source.css', 'react', 'react-dom/client'].sort())
  assert.doesNotMatch(main, /fetch\s*\(|WebSocket|EventSource|localStorage|sessionStorage/)
})

test('source avatars query renders only the unmodified original grid inside its looks container', async t => {
  const doc = await entryDOM(t, 'visual/reference/index.html', '?capture=avatars')
  assert.ok(doc.querySelector('#root > .reference-capture > .bt-create-looks > .bt-shapes'))
  assert.equal(doc.querySelector('#root').children.length, 1)
  assert.equal(doc.querySelector('.reference-capture').children.length, 1)
  assert.equal(doc.querySelector('.bt-create-looks').children.length, 2)
  assert.equal(doc.querySelectorAll('.reference-label,.reference-section-title,[data-reference],.bt-create,.bt-create-body,.bt-create-card').length, 0)
  assert.equal(doc.body.textContent, '')
  assert.deepEqual([...doc.querySelectorAll('.bt-shape-row')].map(row => row.children.length), [5, 5, 5, 5])
  assert.equal(doc.querySelectorAll('.bt-color').length, 12)
  assert.equal(doc.querySelector('.bt-shape[aria-pressed=true]').title, 'Star')
  assert.equal(doc.querySelector('.bt-color[aria-pressed=true]').title, 'Blue')
  for (const node of doc.querySelectorAll('.reference-capture,.bt-create-looks,.bt-shapes,.bt-colors')) assert.equal(node.getAttribute('style'), null)
})

test('source capture keeps independent controlled shape and color changes in local state', async t => {
  const doc = await entryDOM(t, 'visual/reference/index.html', '?capture=avatars')
  assert.ok(doc.querySelector('.reference-capture'), 'Source avatar capture mode is missing')
  doc.querySelector('.bt-shape[title=Bunny]').click()
  await settle(() => doc.querySelector('.bt-shape[aria-pressed=true]')?.title === 'Bunny')
  assert.equal(doc.querySelector('.bt-color[aria-pressed=true]').title, 'Blue')
  doc.querySelector('.bt-color[title=Red]').click()
  await settle(() => doc.querySelector('.bt-color[aria-pressed=true]')?.title === 'Red')
  assert.equal(doc.querySelector('.bt-shape[aria-pressed=true]').title, 'Bunny')
  assert.equal(doc.querySelectorAll('.bt-mark .bt-b path[fill="var(--bt-ink-red)"]').length, 20)
})

test('default and unrelated source queries preserve the labelled eight message/composer scenes', async t => {
  for (const search of ['', '?capture=other', '?avatars']) {
    const doc = await entryDOM(t, 'visual/reference/index.html', search)
    assert.ok(doc.querySelector('.reference-label h1'))
    assert.equal(doc.querySelector('.reference-capture'), null)
    assert.equal(doc.querySelector('.reference-label').textContent.includes(commit), true)
    assert.deepEqual([...doc.querySelectorAll('[data-reference]')].map(node => node.dataset.reference), [
      'assistant-single', 'assistant-long', 'user-single', 'composer-empty', 'composer-single',
      'composer-multiline', 'composer-disabled', 'composer-common-only',
    ])
    assert.ok(doc.querySelector('.reference-frame .bt-create-card .bt-create-looks'))
  }
})

test('target has its own offline HTML document with no styles or business bootstrap', async () => {
  const html = await readTarget('index.html')
  const doc = new JSDOM(html).window.document
  assert.equal(doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content.split(';').map(item => item.trim()).includes("connect-src 'none'"), true)
  assert.equal(doc.querySelectorAll('script').length, 1)
  assert.equal(doc.querySelector('script').getAttribute('type'), 'module')
  assert.equal(doc.querySelector('script').getAttribute('src'), './main.jsx')
  assert.ok(doc.querySelector('#root'))
  assert.equal(doc.querySelectorAll('link,style,iframe').length, 0)
  assert.doesNotMatch(html, /https?:\/\/|data-ds-dark-theme|hidden|visibility|display\s*:/)
})

test('target imports only real AvatarPicker, MessageList, Composer, React and the existing CSS hosts', async () => {
  const main = await readTarget('main.jsx')
  assert.deepEqual(imports(main).sort(), [
    'react', 'react-dom/client', '../../src/components/AvatarPicker.jsx', '../../src/components/MessageList.jsx',
    '../../src/components/Composer.jsx', '../../src/styles.css', '../reference/frame.css',
  ].sort())
  assert.doesNotMatch(main, /generated-source|source\.css|ReferenceLooks|CharacterGrid|fetch\s*\(|WebSocket|EventSource|localStorage|sessionStorage|serviceWorker/)
})

test('compiled target renders a bare picker with real controlled default and onChange updates', async t => {
  const doc = await entryDOM(t, 'visual/target/index.html')
  assert.ok(doc.querySelector('#root > .reference-capture > .bt-create-looks > .bt-shapes'))
  assert.equal(doc.querySelector('#root').children.length, 1)
  assert.equal(doc.querySelector('.reference-capture').children.length, 1)
  assert.equal(doc.body.textContent, '')
  assert.equal(doc.querySelectorAll('[data-reference],header,.bt-create-card').length, 0)
  assert.deepEqual([...doc.querySelectorAll('.bt-shape-row')].map(row => row.children.length), [5, 5, 5, 5])
  assert.equal(doc.querySelectorAll('.bt-color').length, 12)
  assert.equal(doc.querySelector('.bt-shape[aria-pressed=true]').getAttribute('aria-label'), '头像形状 star')
  assert.equal(doc.querySelector('.bt-color[aria-pressed=true]').getAttribute('aria-label'), '头像颜色 blue')
  doc.querySelector('.bt-shape[aria-label="头像形状 bunny"]').click()
  await settle(() => doc.querySelector('.bt-shape[aria-pressed=true]')?.getAttribute('aria-label') === '头像形状 bunny')
  assert.equal(doc.querySelector('.bt-color[aria-pressed=true]').getAttribute('aria-label'), '头像颜色 blue')
  doc.querySelector('.bt-color[aria-label="头像颜色 red"]').click()
  await settle(() => doc.querySelector('.bt-color[aria-pressed=true]')?.getAttribute('aria-label') === '头像颜色 red')
  assert.equal(doc.querySelector('.bt-shape[aria-pressed=true]').getAttribute('aria-label'), '头像形状 bunny')
  // Issue #138: the marks are the geometric avatars, so the red body is the palette's own hex.
  assert.equal(doc.querySelectorAll('.bt-mark[aria-label="bunny"] svg > path[fill="#F92948"]').length, 20)
  for (const node of doc.querySelectorAll('.reference-capture,.bt-create-looks,.bt-shapes,.bt-colors')) assert.equal(node.getAttribute('style'), null)
})

test('separate Vite source and target builds have isolated complete visual module graphs', async () => {
  const sourceBuild = await buildEntry('visual/reference/index.html')
  const targetBuild = await buildEntry('visual/target/index.html')
  const prefix = web.replaceAll('\\', '/') + '/'
  const local = bundle => bundle.modules.filter(id => id.startsWith(prefix) && !id.includes('/node_modules/')).map(id => id.slice(prefix.length)).sort()
  assert.deepEqual(local(sourceBuild), [
    'visual/reference/index.html', 'visual/reference/main.jsx', 'visual/reference/generated-source.mjs',
    'visual/reference/characters.js', 'visual/reference/inks.js', 'visual/reference/motion-data.mjs',
    'visual/reference/source.css', 'visual/reference/frame.css',
  ].sort())
  assert.deepEqual(local(targetBuild), [
    'visual/target/index.html', 'visual/target/main.jsx', 'visual/reference/frame.css',
    'src/components/AvatarPicker.jsx', 'src/components/BotAvatar.jsx', 'src/components/ShapeRing.jsx',
    'src/components/MessageList.jsx', 'src/components/Composer.jsx', 'src/dsbot-ui/icons.jsx',
    'src/components/MarkdownView.jsx', 'src/markdown.js', 'src/group-chat.js',
    'src/avatar.js', 'src/bot-avatars.js', 'src/styles.css',
  ].sort())
  for (const bundle of [sourceBuild, targetBuild]) {
    assert.ok(bundle.modules.every(id => !/\/node_modules\/(?:msw|@mswjs|@deepseek-ai)\//.test(id)))
    assert.ok(bundle.output.some(item => item.type === 'asset' && item.fileName.endsWith('.css')))
  }
})

test('production entry Vite build includes neither source nor target capture modules', async () => {
  const { modules } = await buildEntry('index.html')
  assert.ok(modules.some(id => id.endsWith('/src/main.jsx')), 'Must inspect the real production entry')
  assert.deepEqual(modules.filter(id => /\/visual\/(?:reference|target)\//.test(id)), [])
})

test('source manifest tracks the avatars-only host mode without changing the pinned object set', () => {
  assert.equal(Object.keys(manifest.sources).length, 19)
  assert.ok(manifest.changes.some(change => change.includes('?capture=avatars') && change.includes('400px') && change.includes('source')))
})

test('source messages query renders only an assistant plain-paragraph adapter with the original transcript framework', async t => {
  const doc = await entryDOM(t, 'visual/reference/index.html', '?capture=messages')
  const flow = doc.querySelector('#root > main.reference-capture > div.dsb-main > div.dsb-chat > div.dsb-scroll[data-conversation-scroll] > div.dsb-column > div.dsb-flow[data-chat-flow]')
  assert.ok(flow, 'Source messages capture mode is missing')
  assert.equal(flow.children.length, 1)
  assert.equal(flow.getAttribute('role'), 'feed')
  assert.equal(flow.querySelector('.bt-astack > .bt-msg > .bt-msg-line > .bt-bubble > .md_markdown.md-compact > p')?.textContent, '从一个小目标开始。')
  assert.equal(doc.body.textContent, '从一个小目标开始。')
  assert.equal(doc.querySelectorAll('.bt-shapes,.bt-urow,textarea,button,[data-reference],header').length, 0)
  for (const selector of ['.reference-capture', '.dsb-main', '.dsb-chat', '.dsb-scroll', '.dsb-column', '.dsb-flow']) assert.equal(doc.querySelectorAll(selector).length, 1)
})

test('target messages query renders the actual MessageList with an independent assistant fixture and its own framework', async t => {
  const doc = await entryDOM(t, 'visual/target/index.html', '?capture=messages')
  const flow = doc.querySelector('#root > main.reference-capture > div.dsb-main > div.dsb-chat > div.dsb-scroll > div.dsb-column > div.dsb-flow')
  assert.ok(flow, 'Target messages capture mode is missing')
  assert.equal(flow.children.length, 1)
  assert.equal(flow.getAttribute('role'), 'log')
  assert.equal(flow.getAttribute('aria-label'), '聊天消息')
  assert.equal(flow.getAttribute('aria-live'), 'polite')
  // U121：assistant 走受控基础 Markdown 段落，qb-plaintext 只保留在 user 与超预算降级路径。
  assert.equal(flow.querySelector('.bt-astack[data-message-id="visual-assistant"] > .bt-msg > .bt-msg-line > .bt-bubble > .md_markdown > p')?.textContent, '从一个小目标开始。')
  assert.equal(flow.querySelector('.bt-astack[data-message-id="visual-assistant"] .md_markdown.qb-plaintext'), null)
  assert.equal(doc.body.textContent, '从一个小目标开始。')
  assert.equal(doc.querySelectorAll('.bt-shapes,.bt-urow,textarea,button,[data-reference],header,.qb-empty-chat,.qb-interrupted').length, 0)
  for (const selector of ['.reference-capture', '.dsb-main', '.dsb-chat', '.dsb-scroll', '.dsb-column', '.dsb-flow']) assert.equal(doc.querySelectorAll(selector).length, 1)
  // Non-rendered metadata is also fixed at the host boundary, never borrowed from Source output.
  const main = await readTarget('main.jsx')
  assert.match(main, /messages:\s*\[\s*\{\s*id:\s*'visual-assistant',\s*sessionId:\s*'visual-session',\s*role:\s*'assistant',\s*text:\s*'从一个小目标开始。',\s*createdAt:\s*null\s*\}\s*\]/)
})

test('source composer query renders only the common-only adapter in a single composer root', async t => {
  const doc = await entryDOM(t, 'visual/reference/index.html', '?capture=composer')
  const card = doc.querySelector('#root > main.reference-capture > div.dsb-main > div.dsb-chat > div.dsb-composer-root > div.dsb-composer-wrap > div.dsb-composer[data-composer-card]')
  assert.ok(card, 'Source common-only composer capture mode is missing')
  assert.equal(card.children.length, 2)
  assert.equal(card.querySelector('.dsb-composer-input[data-input-scroll] > textarea[data-composer-input]')?.value, '你好')
  assert.equal(doc.querySelector('textarea').placeholder, '输入消息…')
  assert.equal(doc.querySelector('textarea').disabled, false)
  assert.equal(doc.querySelector('.dsb-send').disabled, false)
  assert.equal(doc.querySelectorAll('.dsb-composer-root,.dsb-composer-wrap,.dsb-composer').length, 3)
  assert.equal(doc.querySelectorAll('.bt-plus,.bt-mic,.bt-voice,.dsb-composer-tools,.qb-stop,.bt-shapes,.dsb-scroll,[data-reference],header').length, 0)
  assert.equal(doc.body.textContent, '你好')
})

test('source common-only composer input round-trips through local state without send effects or persistence', async t => {
  const doc = await entryDOM(t, 'visual/reference/index.html', '?capture=composer')
  await inputDraft(doc, '本地输入\n第二行')
  assert.equal(doc.querySelector('.dsb-composer').getAttribute('data-multiline'), 'true')
  doc.querySelector('.dsb-send').click()
  assert.equal(doc.querySelector('textarea').value, '本地输入\n第二行')
  await inputDraft(doc, '   ')
  assert.equal(doc.querySelector('.dsb-send').disabled, true)
  const fresh = await entryDOM(t, 'visual/reference/index.html', '?capture=composer')
  assert.equal(fresh.querySelector('textarea')?.value, '你好')
})

test('target composer query renders the actual ready idle Composer with its restored native markers and no duplicate root', async t => {
  const doc = await entryDOM(t, 'visual/target/index.html', '?capture=composer')
  const card = doc.querySelector('#root > main.reference-capture > div.dsb-main > div.dsb-chat > div.dsb-composer-root > div.dsb-composer-wrap > div.dsb-composer[data-composer-card]')
  assert.ok(card, 'Target actual Composer capture mode is missing')
  assert.equal(doc.querySelectorAll('.dsb-composer-root,.dsb-composer-wrap,.dsb-composer').length, 3)
  assert.equal(card.querySelector('.dsb-composer-input > textarea')?.value, '你好')
  assert.equal(doc.querySelector('textarea').placeholder, '输入消息…')
  assert.equal(doc.querySelector('textarea').getAttribute('aria-label'), '消息')
  assert.equal(doc.querySelector('textarea').disabled, false)
  assert.equal(doc.querySelector('textarea').rows, 1)
  assert.equal(doc.querySelector('.dsb-send').getAttribute('aria-label'), '发送')
  assert.equal(doc.querySelector('.dsb-send').disabled, false)
  assert.equal(doc.querySelector('.qb-composer-note')?.textContent, 'Enter 发送 · Shift+Enter 换行')
  assert.equal(doc.querySelectorAll('[data-composer-card],[data-composer-input],[data-input-scroll]').length, 3)
  assert.equal(card.querySelector('.dsb-composer-input[data-input-scroll] > textarea[data-composer-input]')?.value, '你好')
  assert.equal(doc.querySelectorAll('.qb-stop,.bt-shapes,.dsb-scroll,[data-reference],header').length, 0)
})

test('target actual Composer input round-trips through local state and send or Enter has no effects', async t => {
  const doc = await entryDOM(t, 'visual/target/index.html', '?capture=composer')
  await inputDraft(doc, '本地草稿\n第二行')
  assert.equal(doc.querySelector('.dsb-composer').getAttribute('data-multiline'), 'true')
  assert.equal(doc.querySelector('textarea').rows, 1)
  doc.querySelector('.dsb-send').click()
  const enter = new doc.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  doc.querySelector('textarea').dispatchEvent(enter)
  assert.equal(enter.defaultPrevented, true)
  assert.equal(doc.querySelector('textarea').value, '本地草稿\n第二行')
  assert.equal(doc.querySelector('.qb-stop'), null)
  await inputDraft(doc, '')
  assert.equal(doc.querySelector('.dsb-send').disabled, true)
  assert.equal(doc.querySelector('textarea').rows, 1)
  const fresh = await entryDOM(t, 'visual/target/index.html', '?capture=composer')
  assert.equal(fresh.querySelector('textarea')?.value, '你好')
})

test('target avatars and unrelated queries keep the previous picker-only capture behavior', async t => {
  for (const search of ['?capture=avatars', '?capture=other', '?avatars']) {
    const doc = await entryDOM(t, 'visual/target/index.html', search)
    assert.ok(doc.querySelector('#root > .reference-capture > .bt-create-looks > .bt-shapes'))
    assert.equal(doc.querySelectorAll('.dsb-main,.dsb-chat,.dsb-scroll,textarea,[data-reference],header').length, 0)
    assert.equal(doc.body.textContent, '')
  }
})

test('source manifest discloses the two independent adapter capture modes without adding source objects', () => {
  assert.equal(Object.keys(manifest.sources).length, 19)
  assert.ok(manifest.changes.some(change => change.includes('?capture=messages') && change.includes('ReferenceTranscript') && change.includes('plain paragraph')))
  assert.ok(manifest.changes.some(change => change.includes('?capture=composer') && change.includes('commonOnly') && change.includes('local state') && change.includes('not the full source') && change.includes('Stop')))
})

// Literals checked in frozen characters.js:10-42, not target UI or a shared expectation builder.
test('the frozen grid renders all 20 shapes in four rows of five and 12 swatches', () => {
  const doc = grid()
  assert.deepEqual([...doc.querySelectorAll('.bt-shape-row')].map(row => row.children.length), [5, 5, 5, 5])
  assert.deepEqual([...doc.querySelectorAll('.bt-shape')].map(node => node.title), [
    'Whale', 'Star', 'Moon', 'Wave', 'Squircle', 'Bull', 'Blossom', 'Gumdrop', 'Peanut', 'Saucer',
    'Bunny', 'Kitty', 'Beacon', 'Plus', 'Magnet', 'Acorn', 'Pebbles', 'Cushion', 'Ring', 'Gem',
  ])
  assert.deepEqual([...doc.querySelectorAll('.bt-color')].map(node => node.title), [
    'Black', 'Brown', 'Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Blue', 'Violet', 'Magenta', 'Gray', 'Aurora',
  ])
  assert.equal(doc.querySelector('.bt-shapes').getAttribute('aria-label'), 'Character shape')
  assert.equal(doc.querySelector('.bt-colors').getAttribute('aria-label'), 'Character color')
  assert.equal(doc.querySelector('.bt-shape[aria-pressed=true]').title, 'Star')
  assert.equal(doc.querySelector('.bt-color[aria-pressed=true]').title, 'Blue')
  assert.equal(doc.body.textContent, '')
})

test('selection ring executes the original expanded SVG mask and 6/8-unit strokes', () => {
  const doc = dom(h(source.ShapeRing, { shape: 'star', size: 36 }))
  const svg = doc.querySelector('svg.bt-ring')
  assert.equal(svg.getAttribute('viewBox'), '0 0 100 100')
  assert.equal(svg.getAttribute('aria-hidden'), 'true')
  const mask = svg.querySelector('defs > mask')
  for (const [name, value] of Object.entries({ maskUnits: 'userSpaceOnUse', x: '-100', y: '-100', width: '300', height: '300' })) {
    assert.equal(mask.getAttribute(name), value)
  }
  assert.equal(mask.querySelector('rect').getAttribute('fill'), '#fff')
  assert.equal(mask.querySelector('g[stroke]').getAttribute('stroke-width'), '16.666666666666664')
  assert.equal(mask.querySelector('g[stroke]').getAttribute('stroke'), '#000')
  const outer = svg.querySelector(':scope > g')
  assert.equal(outer.getAttribute('stroke-width'), '22.22222222222222')
  assert.equal(outer.getAttribute('stroke-linejoin'), 'round')
  assert.equal(outer.getAttribute('mask'), `url(#${mask.id})`)
  assert.equal(outer.querySelector('g').getAttribute('fill-rule'), 'evenodd')
  assert.match(outer.querySelector('path').getAttribute('d'), /^M40\.1 4\.4l1\.5-\.4 1\.9 \.1/)
  assert.equal(mask.querySelector('path').getAttribute('d'), outer.querySelector('path').getAttribute('d'))
})

test('each ring and mark owns its mask even across multiple grid instances', () => {
  const doc = dom(h(Fragment, null,
    h(source.CharacterGrid, { look: { shape: 'star', color: 'blue' }, onShape() {}, onColor() {} }),
    h(source.CharacterGrid, { look: { shape: 'ring', color: 'aurora' }, onShape() {}, onColor() {} })))
  const ids = [...doc.querySelectorAll('[id]')].map(node => node.id)
  assert.equal(doc.querySelectorAll('mask').length, 80)
  assert.equal(doc.querySelectorAll('linearGradient').length, 20)
  assert.equal(ids.length, 100)
  assert.equal(new Set(ids).size, 100)
  for (const node of doc.querySelectorAll('[mask]')) assert.ok(doc.getElementById(node.getAttribute('mask').slice(5, -1)))
})

test('BotMark is the original static character with eye holes and no live or gaze flags', () => {
  const doc = dom(h(source.BotMark, { look: { shape: 'star', color: 'blue' } }))
  const mark = doc.querySelector('.bt-mark')
  assert.equal(mark.getAttribute('data-state'), 'idle')
  assert.equal(mark.getAttribute('data-shape'), 'star')
  assert.equal(mark.getAttribute('style'), 'width:36px;height:36px')
  for (const name of ['data-live', 'data-gaze', 'data-poke', 'data-fidget']) assert.equal(mark.hasAttribute(name), false)
  assert.equal(mark.querySelectorAll('.bt-gaze .bt-eye').length, 2)
  assert.equal(mark.querySelectorAll('.bt-eye-happy').length, 2)
  assert.equal(mark.querySelector('.bt-eye').getAttribute('width'), '7.2')
  assert.equal(mark.querySelector('.bt-eye').getAttribute('height'), '18.8')
  assert.equal(mark.querySelector('.bt-b path').getAttribute('fill'), 'var(--bt-ink-blue)')
  assert.match(mark.querySelector('.bt-b path').getAttribute('d'), /^M40\.1 4\.4l1\.5-\.4/)
})

test('controlled look changes the selected shape, mark paint and color without photo selection', () => {
  const doc = grid({ shape: 'bunny', color: 'red' })
  assert.equal(doc.querySelector('.bt-shape[aria-pressed=true]').title, 'Bunny')
  assert.equal(doc.querySelector('.bt-color[aria-pressed=true]').title, 'Red')
  assert.equal(doc.querySelectorAll('.bt-mark .bt-b path[fill="var(--bt-ink-red)"]').length, 20)
  assert.equal(grid({ shape: 'star', color: 'blue' }, { hasPhoto: true }).querySelectorAll('.bt-shape[aria-pressed=true]').length, 0)
  const gradient = grid({ shape: 'star', color: 'aurora' }).querySelector('linearGradient')
  assert.deepEqual([...gradient.children].map(stop => [stop.getAttribute('offset'), stop.getAttribute('stop-color')]), [
    ['0', '#A4FFB0'], ['0.42', '#00F0E4'], ['1', '#2E9EF7'],
  ])
  // Read React's emitted attribute, not jsdom's RGB-normalized CSSOM serialization.
  assert.equal(doc.querySelector('.bt-color[title=Aurora] span').getAttribute('style'), 'background:linear-gradient(135deg,#A4FFB0 0%,#00F0E4 42%,#2E9EF7 100%)')
})

// Frozen styles.js:415/421/552-562, themes.js:13/37-50. These are source literals.
test('fixture uses the original create-card DOM with its 400px limit and unaltered looks rules', () => {
  const doc = dom(h(source.ReferenceLooks))
  assert.equal(doc.querySelector('.bt-create-body > .bt-create-card > .bt-create-looks > .bt-shapes').children.length, 4)
  assert.equal(doc.querySelector('.bt-create-card').getAttribute('style'), null)
  assert.match(css, /\.bt-create-card\{width:100%;max-width:400px;display:flex;flex-direction:column;gap:18px;/)
  assert.match(css, /\.bt-create-looks\{display:flex;flex-direction:column;gap:10px;padding:10px;border:1px solid var\(--bt-line\);border-radius:12px;background:var\(--bt-card\)\}/)
  assert.match(css, /\.bt-shape-row\{display:grid;grid-template-columns:repeat\(5,1fr\);gap:4px\}/)
  assert.match(css, /\.bt-colors\{display:grid;grid-template-columns:repeat\(6,1fr\);justify-items:center;gap:6px;padding-top:6px;border-top:\.5px solid var\(--bt-line\)\}/)
  assert.ok(css.indexOf('.bt-shape-row{display:grid') < css.lastIndexOf('.bt-shape-row{grid-template-columns:repeat(4,1fr)}'), 'original responsive override is retained after the base rule')
  assert.ok(css.indexOf('html,body,#root{height:100%;margin:0}') < css.indexOf('body{--bt-im-telegram:'), 'app.css precedes shell rules')
  assert.ok(css.indexOf('body{--bt-im-telegram:') < css.indexOf('/* CONVERSATION_CSS'), 'shell precedes conversation')
})

test('light mode retains all eight source palette values and the light character ink tokens', () => {
  assert.deepEqual(source.LIGHT_PALETTE, { bg: '#fcfcfc', sidebar: '#f7f7f7', bubble: '#eeeeee', card: '#ffffff', text: '#141414', user: '#070707', userText: '#fcfcfc', accent: '#4d6bfe' })
  assert.match(css, /body\{--bt-ink-blue:#2563EB\}/)
  assert.match(css, /body\[data-ds-dark-theme\]\{--bt-ink-blue:#3B82F6\}/)
  const theme = css.slice(css.indexOf('/* DEFAULT_THEME_CSS'))
  assert.match(theme, /html body\{--bt-ink:#141414;--bt-ink-2:rgba\(20,20,20,0\.6\)/)
  assert.match(theme, /--bt-main:var\(--bt-skin-main, #fcfcfc\)/)
  assert.match(theme, /--bt-card:var\(--bt-skin-card, #ffffff\)/)
  assert.match(theme, /--bt-line:rgba\(20,20,20,0\.08\)/)
  assert.match(theme, /--bt-accent:#4d6bfe;--bt-accent-ink:#ffffff/)
})

test('provenance independently verifies every pinned git object and every generated artifact', async () => {
  assert.equal(manifest.commit, commit)
  assert.equal(manifest.license, 'Apache-2.0')
  assert.equal(manifest.copyright, 'Copyright 2026 Fei2411 and the DS Bot contributors')
  for (const [file, record] of Object.entries(manifest.sources)) {
    const bytes = git('show', `${commit}:${file}`)
    assert.equal(record.sha256, sha256(bytes), file)
    assert.equal(record.gitBlob, git('rev-parse', `${commit}:${file}`).toString().trim(), file)
    assert.equal(record.commit, commit)
  }
  for (const name of ['ds-bot/src/client/bot-settings.js', 'ds-bot/src/client/mark.js', 'ds-bot/src/client/characters.js', 'ds-bot/src/client/inks.js', 'ds-bot/src/client/styles.js', 'ds-bot/src/client/motion.js', 'ds-bot/src/client/themes.js', 'ds-bot/src/client/text.js', 'ds-bot/src/client/frame-layout.js', 'app/ui/src/app.css']) assert.ok(manifest.sources[name], name)
  assert.deepEqual(manifest.components.ShapeRing, { path: 'ds-bot/src/client/bot-settings.js', start: 103, end: 110 })
  assert.deepEqual(manifest.components.CharacterGrid, { path: 'ds-bot/src/client/bot-settings.js', start: 113, end: 127 })
  assert.deepEqual(manifest.components.BotMark, { path: 'ds-bot/src/client/mark.js', start: 83, end: 113 })
  for (const [file, record] of Object.entries(manifest.files)) assert.equal(record.sha256, sha256(await readFile(path.join(root, file))), file)
  assert.equal(Object.values(manifest.files).filter(record => record.kind === 'generated').length, 5)
})

test('generated functions are verbatim git slices and local data modules contain no target imports', async () => {
  const generated = await read('generated-source.mjs')
  for (const { path: file, start, end } of Object.values(manifest.components)) {
    const original = git('show', `${commit}:${file}`).toString().split('\n').slice(start - 1, end).join('\n')
    assert.ok(generated.includes(original), file)
  }
  for (const name of ['inks.js', 'characters.js', 'motion-data.mjs', 'generated-source.mjs', 'main.jsx']) {
    const text = await read(name)
    assert.doesNotMatch(text, /dsbot-ui|reference-code|@deepseek-ai|fetch\s*\(|WebSocket|EventSource|localStorage|sessionStorage/)
    for (const match of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) assert.ok(['react', 'react-dom/client'].includes(match[1]) || match[1].startsWith('./'), match[1])
  }
  const html = await read('index.html')
  assert.match(html, /connect-src 'none'/)
  assert.doesNotMatch(html, /data-ds-dark-theme|https?:\/\//)
})

test('message fixtures use the source bubble and EarlierUser skeleton with a plain paragraph only', () => {
  assert.equal(typeof source.ReferenceMessage, 'function')
  const text = '<img src=x onerror=alert(1)>'
  const assistant = dom(h(source.ReferenceMessage, { text }))
  const paragraph = assistant.querySelector('.bt-astack > .bt-msg > .bt-msg-line > .bt-bubble > .md_markdown.md-compact > p')
  assert.equal(paragraph?.textContent, text)
  assert.equal(assistant.querySelector('img'), null)
  assert.equal(assistant.querySelector('button'), null)
  const user = dom(h(source.ReferenceMessage, { text: '你好', role: 'user' }))
  assert.equal(user.querySelector('.bt-urow > .bt-ububble[data-text-interaction-source] > .md_markdown.md-compact > p')?.textContent, '你好')
  assert.equal(manifest.adapters.ReferenceMessage.kind, 'fixture-adapter')
})

test('message capture retains the source scroll-column-flow context instead of a shrink-to-fit flex item', () => {
  assert.equal(typeof source.ReferenceTranscript, 'function')
  const doc = dom(h(source.ReferenceTranscript, { text: '从一个小目标开始。' }))
  assert.ok(doc.querySelector('.dsb-main > .dsb-chat > .dsb-scroll[data-conversation-scroll] > .dsb-column > .dsb-flow[data-chat-flow] > .bt-astack'))
})

test('composer retains the actual source attributes, icons and textarea without a fabricated stop control', () => {
  assert.equal(typeof source.ReferenceComposer, 'function')
  const doc = dom(h(source.ReferenceComposer, { text: '你好', placeholder: 'Message' }))
  const card = doc.querySelector('.dsb-composer[data-composer-card]')
  assert.ok(card)
  assert.equal(card.classList.contains('bt-nc-card'), false)
  assert.equal(doc.querySelector('.dsb-composer-input[data-input-scroll] > textarea[data-composer-input]')?.textContent, '你好')
  assert.equal(doc.querySelector('textarea').getAttribute('rows'), '1')
  assert.equal(doc.querySelector('.dsb-send').disabled, false)
  assert.equal(doc.querySelector('.dsb-send svg path').getAttribute('d'), 'M10 16V4M5 9l5-5 5 5')
  assert.equal(doc.querySelectorAll('.bt-plus,.bt-mic,.bt-voice').length, 3)
  assert.equal(doc.querySelector('.qb-stop'), null)
  assert.equal(card.hasAttribute('data-multiline'), false)
  const multiline = dom(h(source.ReferenceComposer, { text: '第一行\n第二行', disabled: true }))
  assert.equal(multiline.querySelector('.dsb-composer').hasAttribute('data-multiline'), true)
  assert.equal(multiline.querySelector('textarea').disabled, true)
  assert.equal(multiline.querySelector('.dsb-send').disabled, true)
  assert.equal(manifest.adapters.ReferenceComposer.kind, 'fixture-adapter')
})

test('common-only composer is explicitly separate from the full source controls', () => {
  assert.equal(typeof source.ReferenceComposer, 'function')
  const doc = dom(h(source.ReferenceComposer, { text: '', commonOnly: true }))
  assert.equal(doc.querySelector('.dsb-composer[data-composer-card]')?.children.length, 2)
  assert.equal(doc.querySelectorAll('.bt-plus,.bt-mic,.bt-voice,.dsb-composer-tools').length, 0)
  assert.equal(doc.querySelector('.dsb-send').disabled, true)
  assert.ok(manifest.adapters.ReferenceComposer.changes.some(change => change.includes('commonOnly')))
})

test('reference exports isolated message and composer fixtures with capture selectors', () => {
  assert.equal(typeof source.ReferenceMessage, 'function')
  assert.equal(typeof source.ReferenceComposer, 'function')
  assert.equal(manifest.captureSelectors.assistantBubble, '[data-reference="assistant-single"] .bt-bubble')
  assert.equal(manifest.captureSelectors.composer, '[data-reference="composer-single"] .dsb-composer[data-composer-card]')
})

test('formal screenshot tests keep Chromium sandbox explicitly enabled', async () => {
  const { default: config } = await import(pathToFileURL(path.join(root, 'web/playwright.config.js')))
  assert.equal(config.use.launchOptions?.chromiumSandbox, true)
})

test('regeneration is deterministic including the complete CSS and provenance hashes', async () => {
  const before = await Promise.all(['generated-source.mjs', 'characters.js', 'inks.js', 'motion-data.mjs', 'source.css', 'source.json'].map(read))
  prepare()
  const after = await Promise.all(['generated-source.mjs', 'characters.js', 'inks.js', 'motion-data.mjs', 'source.css', 'source.json'].map(read))
  assert.deepEqual(after, before)
})
