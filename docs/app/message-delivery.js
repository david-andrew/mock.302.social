// SPDX-License-Identifier: AGPL-3.0-only
import { canOfferInbox } from './device-sync.js'
import {
  configureMail,
  mailEnabled,
  deliveryState,
  deliveryProgress,
  retryMessage,
  sendReadReceipts,
} from './message-inbox.js'
import { h, fine, btn, title, stack, p, toast, check, icon } from './dom.js'

const detail =
  'Each send includes a network update for the recipients, including public posts, links and who messaged whom. The service sees internet addresses, timing and sizes. Senders can see when a device saves a copy.'
function choose(s, enabled) {
  return s.changePreferences((prefs) => {
    if (!canOfferInbox(s)) throw Error('Check this device again.')
    configureMail(prefs, enabled)
  })
}
export function pickupNotice(a, signal) {
  if (!mailEnabled(a.s)) return null
  const notice = h('small', { role: 'status' })
  const draw = () => {
    const warning =
      navigator.onLine === false
        ? 'Offline. Messages will update when you reconnect.'
        : a.messages.missed.size
          ? 'Couldn’t check all messages. Retrying automatically.'
          : ''
    if (warning !== notice.textContent) notice.textContent = warning
    notice.hidden = !warning
  }
  signal.addEventListener('abort', a.messages.subscribe(draw), { once: true })
  draw()
  return notice
}

export function deviceCheck(s, key, label, checked) {
  return check(key, label, {
    checked,
    onchange: async (event) => {
      const box = event.currentTarget
      box.disabled = true
      const choice = box.checked
      try {
        await s.changePreferences((p) => p.transport.set(key, choice))
        toast(
          key === 'readReceipts'
            ? choice
              ? 'Read receipts on.'
              : 'Read receipts off.'
            : 'Saved on this device.',
        )
      } catch {
        box.checked = !choice
        toast('Couldn’t save that choice.', true)
      } finally {
        box.disabled = false
      }
    },
  })
}
export function readReceiptControl(s) {
  return deviceCheck(s, 'readReceipts', 'Send read receipts from this device.', sendReadReceipts(s))
}
export function deliverySettings(a, m, signal) {
  const { s } = a
  const enabled = mailEnabled(s)
  return stack(
    title('Message delivery'),
    pickupNotice(a, signal),
    p(
      'With delivery on, messages wait up to seven days for each person to open and unlock 302.',
    ),
    (enabled || s.prefs.live) && readReceiptControl(s),
    enabled ? h('details', {}, h('summary', {}, 'What gets shared?'), fine(detail)) : fine(detail),
    enabled &&
      h(
        'details',
        {},
        h('summary', {}, 'Missing a message?'),
        fine(
          'Check that both of you have delivery on. If the sender sees “Saved here”, they can tap it and choose “Send saved messages” on the device they used.',
        ),
      ),
    enabled &&
      s.paths.size > 1 &&
      btn(
        'Check now',
        async () => {
          const result = await a.messages.checkNow()
          if (signal.aborted || a.modal !== m) return
          toast(
            {
              offline: 'Reconnect to check your messages.',
              busy: 'The service is busy. We’ll try again automatically.',
              checking: 'Already checking for messages.',
              tab: 'Another tab is checking messages.',
              failed: 'Couldn’t finish checking. We’ll try again automatically.',
              checked: 'Checked just now. Delivery is on.',
            }[result],
          )
        },
        'secondary',
        'RefreshCw',
        { 'data-progress': 'Checking…' },
      ),
    btn(
      enabled ? 'Turn off message delivery' : 'Turn on message delivery',
      async () => {
        await choose(s, !enabled)
        if (a.modal === m) a.back()
        toast(
          enabled
            ? 'Message delivery is off on this device.'
            : 'Message delivery is on. Checking now…',
        )
      },
      enabled ? 'text danger' : 'primary',
    ),
    enabled &&
      fine('Turning this off stops pickup and retries here. Copies already sent can still arrive.'),
  )
}
// A mailbox upload is a promise of pickup. Only count a saved copy or
// a signed seen receipt as delivery, once per person across all devices.
function progress(a, event, latest) {
  const { s, live, messages } = a
  const local = (event.grant ?? event.author) === s.slot
  const queued = local && mailEnabled(s)
  const direct = local && s.browser && s.prefs.live
  const others = event.body.members.filter((id) => id !== s.user)
  const readers = s.shared.readers.get(event.id)
  const states = queued ? deliveryProgress(messages, event) : new Map()
  const seen = [],
    delivered = [],
    waiting = []
  for (const id of others) {
    if (readers?.has(id)) seen.push(id)
    else if (states.get(id) === 5 || (direct && live.copies.get(event.id)?.has(id)))
      delivered.push(id)
    else {
      waiting.push(id)
      continue
    }
    states.set(id, 5)
  }
  let label = queued
    ? deliveryState(messages, event, states)
    : direct
      ? 'Saved here'
      : !s.browser && latest && !s.offline
        ? 'Saved by the service'
        : ''
  const n = others.length
  const retry = queued && (label.endsWith('Pickup expired') || label.endsWith('Saved here'))
  const details = []
  const names = (ids) => new Intl.ListFormat('en').format(ids.map((id) => s.person(id).name))
  let mark
  if (seen.length) {
    label = n === 1 ? 'Seen' : 'Seen by ' + seen.length + ' of ' + n
    mark = 'seen'
    details.push('Seen by ' + names(seen) + '.')
  } else if (delivered.length) {
    label = waiting.length ? delivered.length + ' of ' + n + ' delivered' : 'Delivered'
    mark = 'delivered'
  } else if (label === 'Ready for pickup' || label === 'Saved by the service') mark = 'sent'
  if (delivered.length) details.push('Delivered to ' + names(delivered) + '.')
  if (waiting.length && (delivered.length || seen.length)) {
    details.push('No confirmation from ' + names(waiting) + '.')
    if (retry) label += ' · ' + ([...states.values()].includes(1) ? 'Pickup expired' : 'Saved here')
  }
  if (mark === 'seen') details.push('The message appeared in the chat.')
  else if (mark === 'delivered') details.push('A device saved a copy. Read receipts are optional.')
  else if (label === 'Saved by the service')
    details.push('Others can pick it up when they connect. The service can’t tell who has read it.')
  else if (label === 'Sending…') details.push('Keep 302 open until the update is ready for pickup.')
  else if (label.includes('retry'))
    details.push('Saved on this device. Keep 302 open to try again, or send via another app.')
  else if (retry) details.push('Includes earlier messages and public updates.')
  else if (queued)
    details.push('Waiting for your friends to open 302. Messages stay available for seven days.')
  else details.push('Delivery confirmations are optional. A message can arrive without one.')
  return { label, mark, retry, info: details.join(' ') }
}
function setMark(node, { label, mark }) {
  node.dataset.mark = mark ?? ''
  node.replaceChildren()
  if (mark) {
    node.append(
      h(
        'span',
        { class: 'messageTicks', 'aria-hidden': 'true' },
        icon('Check'),
        mark !== 'sent' && icon('Check'),
      ),
    )
  }
  node.append(label)
}
function observe(a, signal, draw) {
  signal.addEventListener('abort', a.messages.subscribe(draw), { once: true })
  if (a.s.prefs.live) signal.addEventListener('abort', a.live.subscribe(draw), { once: true })
  draw()
}
export function previewStatus(a, t) {
  if (a.s.demo || t.latest?.body.type !== 'mail' || t.latest.author !== a.s.user) return
  const line = fine()
  line.className = 'outboundState'
  const update = () => {
    const state = progress(a, t.latest, true)
    if (state.label.endsWith('Saved here') && state.retry) state.label += ' · Open to send'
    if (line.textContent !== state.label) setMark(line, state)
    line.hidden = !state.label
  }
  observe(a, a.pageLifetime.signal, update)
  return line
}
export function copyStatus(a, event, signal, latest) {
  if (a.s.demo || event.body.type !== 'mail') return
  const summary = h('summary', { 'aria-live': 'polite' })
  const info = fine()
  const retry = btn(
    'Send saved messages',
    async () => {
      await retryMessage(a.s, event)
      a.messages.wake()
    },
    'text',
    'Send',
  )
  const panel = h('details', { class: 'copyStatus' }, summary, info, retry)
  let initial = true
  const draw = () => {
    const state = progress(a, event, latest)
    if (!state.label || !a.s.canChat(event.body.members)) {
      panel.hidden = true
      return
    }
    panel.hidden = false
    if (state.label === summary.textContent && info.textContent === state.info) return
    setMark(summary, state)
    panel.classList.toggle('confirmed', state.mark === 'seen' || state.mark === 'delivered')
    if (initial && latest && state.retry) panel.open = true
    if (!initial && !retry.hidden && !state.retry) panel.open = false
    retry.hidden = !state.retry
    initial = false
    info.textContent = state.info
  }
  observe(a, signal, draw)
  return panel
}
