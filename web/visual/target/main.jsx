import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AvatarPicker } from '../../src/components/AvatarPicker.jsx'
import { MessageList } from '../../src/components/MessageList.jsx'
import { Composer } from '../../src/components/Composer.jsx'
import '../../src/styles.css'
import '../reference/frame.css'

function TargetCapture() {
  const [look, setLook] = useState({ shape: 'star', color: 'blue' })
  return h('main', { className: 'reference-capture' },
    h(AvatarPicker, { value: look, onChange: setLook }))
}

function TargetMessagesCapture() {
  return h('main', { className: 'reference-capture' },
    h('div', { className: 'dsb-main' }, h('div', { className: 'dsb-chat' },
      h(MessageList, { messages: [{ id: 'visual-assistant', sessionId: 'visual-session', role: 'assistant', text: '从一个小目标开始。', createdAt: null }] }))))
}

function TargetComposerCapture() {
  const [draft, setDraft] = useState('你好')
  return h('main', { className: 'reference-capture' },
    h('div', { className: 'dsb-main' }, h('div', { className: 'dsb-chat' },
      h(Composer, { draft, onDraft: setDraft, ready: true, busy: false, canceling: false,
        onSend: () => {}, onCancel: () => {} }))))
}

const capture = new URLSearchParams(window.location.search).get('capture')
const Page = capture === 'messages' ? TargetMessagesCapture
  : capture === 'composer' ? TargetComposerCapture : TargetCapture
createRoot(document.getElementById('root')).render(h(Page))
