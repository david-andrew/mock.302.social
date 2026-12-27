// SPDX-License-Identifier: AGPL-3.0-only
import { inboxURL } from './inbox-service.js'
import { canOfferInbox } from './device-sync.js'
import { configureMail, mailEnabled, deliveryState, retryMessage } from './message-inbox.js'
import { h, div, fine, strong, btn, title, stack, check, p, toast } from './dom.js'

const detail =
  'Each send includes a network update for the recipients, including public posts, links and who messaged whom. The service sees internet addresses, timing and sizes. Senders can see when a device saves a copy. Reading stays private.'
export function mailChoice() {
  return (
    inboxURL &&
    div(
      'mailChoice',
      check('mailDelivery', 'Deliver messages when friends are away', { checked: true }),
      h('details', {}, h('summary', {}, 'Encrypted pickup for 7 days'), fine(detail)),
    )
  )
}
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
export function deliveryOffer(a) {
  const { s } = a
  if (!canOfferInbox(s) || s.prefs.transport.has('mail')) return null
  return div(
    'notice mailOffer',
    strong('Get messages when you come back'),
    fine('Turn on encrypted delivery on each device. Friends can leave messages for seven days.'),
    h('details', {}, h('summary', {}, 'What gets shared?'), fine(detail)),
    div(
      'row wrapRow',
      btn('Turn on message delivery', () => choose(s, true), 'primary compact'),
      btn('Keep off', () => choose(s, false), 'text'),
    ),
  )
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
          ? 'Send an encrypted update through this message, including earlier messages and public history.'
          : label === 'Sending…'
            ? 'Keep 302 open until the update is ready for pickup.'
            : label.includes('retry')
              ? 'Saved on this device. Keep 302 open to try again, or send via another app.'
              : 'Friends need message delivery on. They have seven days to open 302 and pick up the encrypted update.'
  }
  signal.addEventListener('abort', a.messages.subscribe(draw), { once: true })
  draw()
  return panel
}
