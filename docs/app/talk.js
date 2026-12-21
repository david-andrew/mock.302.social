// SPDX-License-Identifier: AGPL-3.0-only
import {
  h,
  div,
  stack,
  row,
  p,
  btn,
  icon,
  form,
  submit,
  area,
  title,
  sub,
  person,
  note,
  warn,
  fine,
  empty,
  toast,
} from './dom.js'
import { decrypt } from '../protocol/events.js'

function messages(a, peer) {
  const output = []
  for (const e of a.s.net.activeEvents())
    if (
      e.body.type === 'dm' &&
      ((e.body.to === a.me && e.author === peer) || (e.author === a.me && e.body.to === peer))
    )
      output.push(e)
  return output
}
export function inbox(a) {
  const { s, me, v } = a
  const people = [...v.paths.keys()].filter((id) => id !== me && s.canTalk(id))
  const latest = new Map()
  for (const e of s.net.activeEvents()) {
    if (e.body.type !== 'dm') continue
    if (e.author === me) latest.set(e.body.to, e.time)
    else if (e.body.to === me) latest.set(e.author, e.time)
  }
  people.sort((x, y) => (latest.get(y) || 0) - (latest.get(x) || 0))
  const limit = a.messageLimit ?? 25
  return stack(
    h('h1', null, 'Messages'),
    fine('Only people with a current path to you can message you.'),
    !people.length &&
      empty(
        'MessageCircle',
        'No conversations yet',
        'Link up with someone you know to start a conversation.',
        btn('Link up', () => a.show('link'), 'primary', 'QrCode'),
      ),
    people.length > 0 &&
      div(
        'panel stack',
        people.slice(0, limit).map((id) =>
          person(
            a,
            id,
            btn('Message', () => a.show('chat', { id }), 'secondary compact', 'MessageCircle'),
          ),
        ),
      ),
    people.length > limit &&
      btn(
        'Show more people',
        () => {
          a.messageLimit = limit + 25
          a.render()
        },
        'secondary',
      ),
  )
}
export function chat(a, m, signal) {
  const { s } = a,
    id = m.id
  if (!s.canTalk(id))
    return stack(title('Messages'), warn('You’re no longer connected. Messages are unavailable.'))
  const peer = s.person(id)
  const body = div('bubbles')
  const entries = messages(a, id)
  const limit = m.limit ?? 50
  for (const e of entries.slice(-limit)) {
    const line = h('p', { class: e.author === a.me ? 'mine' : '' }, 'Opening…')
    body.append(line)
    decrypt(s.me, peer.box, e)
      .then((text) => {
        if (!signal.aborted && s.canTalk(id)) line.textContent = text
        if (!signal.aborted) body.scrollTop = body.scrollHeight
      })
      .catch(() => {
        line.textContent = 'Couldn’t open this message.'
      })
  }
  const field = area('text', 'Write a message…', {
    value: m.text || '',
    rows: 2,
    required: true,
    maxlength: 2000,
    oninput: (e) => (m.text = e.target.value),
  })
  const compose = form(
    async (d) => {
      const saved = m.text
      field.disabled = true
      try {
        await s.message(id, d.get('text').trim())
        if (m.text === saved) m.text = ''
        if (a.modal === m) a.renderModal(true)
      } finally {
        field.disabled = false
      }
    },
    field,
    submit('Send message', 'Send'),
  )
  return stack(
    title(peer.name),
    fine('Encrypted text. Participants and times are public.'),
    s.browser && note('Saved here. Exchange updates for the other person to receive it.'),
    entries.length > limit &&
      btn(
        'Earlier messages',
        () => {
          m.limit = limit + 50
          a.renderModal(true)
        },
        'text',
      ),
    body,
    compose,
  )
}
export function newGroup(a) {
  return inbox(a)
}
