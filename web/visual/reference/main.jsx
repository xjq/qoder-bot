// Fixture host only. DS-Bot original components: Apache-2.0,
// Copyright 2026 Fei2411 and the DS Bot contributors.
// Changes: deterministic local state and source label; no business/API imports.
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CharacterGrid, ReferenceLooks, ReferenceTranscript, ReferenceComposer, SOURCE_COMMIT } from './generated-source.mjs'
import './source.css'
import './frame.css'

function ReferencePage() {
  const [look, setLook] = useState({ shape: 'star', color: 'blue' })
  const [drafts, setDrafts] = useState({ empty: '', single: '你好', multiline: '第一行\n第二行', common: '' })
  const composerScenes = [
    ['composer-empty', 'Original DOM adapter · empty · static source controls', 'empty', false, false],
    ['composer-single', 'Original DOM adapter · one line · static source controls', 'single', false, false],
    ['composer-multiline', 'Original DOM adapter · multiline · static source controls', 'multiline', false, false],
    ['composer-disabled', 'Original DOM adapter · disabled textarea/send', 'single', true, false],
    ['composer-common-only', 'Common-only adapter · plus/mic/voice removed · not the full source', 'common', false, true],
  ]
  return h('main', { className: 'reference-page' },
    h('header', { className: 'reference-label' },
      h('h1', null, 'DS-Bot original component reference'),
      h('p', null, `Source: ${SOURCE_COMMIT}`),
      h('p', null, 'CharacterGrid + ShapeRing + static BotMark · light · star / blue by default'),
      h('p', null, 'Message/composer sections are source-DOM adapters, not original business components. Plain paragraphs only; no Markdown, folding, reactions, audio, menu or transport.'),
      h('p', null, 'Source composer has no stop control. The common-only section is a separate adaptation, not a full-source golden image.'),
      h('p', null, 'Component fixture only — not the full DS-Bot app or a live backend.'),
      h('a', { href: '/licenses/DS-Bot-Apache-2.0.txt' }, 'Apache-2.0 · Copyright 2026 Fei2411 and the DS Bot contributors')),
    h('section', { className: 'reference-frame', 'aria-label': 'Frozen source component fixture', 'data-source-commit': SOURCE_COMMIT },
      h(ReferenceLooks, {
        look,
        onShape: shape => setLook(current => ({ ...current, shape })),
        onColor: color => setLook(current => ({ ...current, color })),
      })),
    ...[
      ['assistant-single', 'Assistant · source DOM adapter · one plain paragraph', '从一个小目标开始。', 'assistant'],
      ['assistant-long', 'Assistant · source DOM adapter · wrapped plain paragraph', '将复杂问题拆成三个简单步骤，每次完成一个可验证的小目标。'.repeat(12), 'assistant'],
      ['user-single', 'Desktop EarlierUser · source DOM adapter · one plain paragraph', '再给一个建议', 'user'],
    ].map(([id, title, text, role]) => h('section', { key: id, className: 'reference-chat-frame', 'data-reference': id },
      h('h2', { className: 'reference-section-title' }, title),
      h(ReferenceTranscript, { text, role }))),
    ...composerScenes.map(([id, title, key, disabled, commonOnly]) => h('section', { key: id, className: 'reference-chat-frame', 'data-reference': id },
      h('h2', { className: 'reference-section-title' }, title),
      h('div', { className: 'dsb-main' }, h('div', { className: 'dsb-composer-root' },
        h(ReferenceComposer, { text: drafts[key], placeholder: '输入消息…', disabled, commonOnly,
          onChange: text => setDrafts(current => ({ ...current, [key]: text })) }))))))
}

function ReferenceCapture() {
  const [look, setLook] = useState({ shape: 'star', color: 'blue' })
  return h('main', { className: 'reference-capture' },
    h('div', { className: 'bt-create-looks' }, h(CharacterGrid, {
      look,
      onShape: shape => setLook(current => ({ ...current, shape })),
      onColor: color => setLook(current => ({ ...current, color })),
    })))
}

function ReferenceMessagesCapture() {
  return h('main', { className: 'reference-capture' },
    h(ReferenceTranscript, { text: '从一个小目标开始。', role: 'assistant' }))
}

// Common-only source-DOM adapter, not the full original composer or Stop parity.
function ReferenceComposerCapture() {
  const [text, setText] = useState('你好')
  return h('main', { className: 'reference-capture' },
    h('div', { className: 'dsb-main' }, h('div', { className: 'dsb-chat' },
      h('div', { className: 'dsb-composer-root' },
        h(ReferenceComposer, { text, placeholder: '输入消息…', commonOnly: true, onChange: setText })))))
}

// Absence of the original dark-theme attribute selects all source light tokens.
const capture = new URLSearchParams(window.location.search).get('capture')
const Page = capture === 'avatars' ? ReferenceCapture
  : capture === 'messages' ? ReferenceMessagesCapture
  : capture === 'composer' ? ReferenceComposerCapture : ReferencePage
createRoot(document.getElementById('root')).render(h(Page))
