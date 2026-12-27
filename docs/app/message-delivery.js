// SPDX-License-Identifier: AGPL-3.0-only
import { canOfferInbox } from './device-sync.js'
import { configureMail, mailEnabled, deliveryState, retryMessage } from './message-inbox.js'
import { h, fine, btn, title, stack, p, toast } from './dom.js'

const detail =
  'Each send includes a network update for the recipients, including public posts, links and who messaged whom. The service sees internet addresses, timing and sizes. Senders can see when a device saves a copy. Reading stays private.'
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

export function deliverySettings(a, m, signal) {
  const { s } = a
  const enabled = mailEnabled(s)
  return stack(
    title('Message delivery'),
    pickupNotice(a, signal),
    p(
      'You can write at different times. The service holds encrypted updates for seven days. Each person needs delivery on and must open and unlock 302 to pick them up.',
    ),
    fine(detail),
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
      fine('Turning this off stops pickup and retries here. Copies already sent can still arrive.'),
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
      'primary',
    ),
    enabled &&
      btn(
        'Check now',
        () => {
          a.messages.missed.clear()
          a.messages.wake()
          a.back()
        },
        'secondary',
        'RefreshCw',
      ),
  )
}
function savedOnThisDevice(a, t) {
  const e = t.latest
  return e?.body.type === 'mail' && (e.grant ?? e.author) === a.s.slot
}
export function previewStatus(a, t) {
  if (!mailEnabled(a.s) || !savedOnThisDevice(a, t)) return
  const line = fine()
  line.className = 'outboundState'
  const update = () => {
    const label = deliveryState(a.messages, t.latest)
    const text = label.endsWith('Saved here') ? label + ' · Open to send' : label
    if (line.textContent !== text) line.textContent = text
  }
  a.pageLifetime.signal.addEventListener('abort', a.messages.subscribe(update), { once: true })
  update()
  return line
}

export function queuedStatus(a, event, signal, latest) {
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
    const label = deliveryState(a.messages, event)
    if (label === summary.textContent) return
    summary.textContent = label
    panel.classList.toggle('confirmed', label === 'Delivered')
    retry.hidden = !label.endsWith('Pickup expired') && !label.endsWith('Saved here')
    if (initial && latest && !retry.hidden) panel.open = true
    if (!initial && retry.hidden) panel.open = false
    initial = false
    info.textContent =
      label === 'Delivered'
        ? 'A device for each recipient saved a copy. This doesn’t mean anyone read it.'
        : !retry.hidden
          ? 'Includes earlier messages and public updates.'
          : label === 'Sending…'
            ? 'Keep 302 open until the update is ready for pickup.'
            : label.includes('retry')
              ? 'Saved on this device. Keep 302 open to try again, or send via another app.'
              : 'Waiting for your friends to open 302. Messages stay available for seven days.'
  }
  signal.addEventListener('abort', a.messages.subscribe(draw), { once: true })
  draw()
  return panel
}
