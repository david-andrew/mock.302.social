// SPDX-License-Identifier: AGPL-3.0-only

import { hash } from '../protocol/events.js'
import { decode, encode } from '../protocol/fields.js'
import { alertDays, alertMinutes, maxAlertChats, pushEndpoint } from '../protocol/alerts.js'
import { alertRegistration } from './offline.js'
import { displayNames } from './conversations.js'
import {
  h,
  div,
  stack,
  btn,
  p,
  title,
  fine,
  strong,
  note,
  warn,
  toast,
  link,
  errorText,
} from './dom.js'

const selected = (s, members) =>
  s.serviceAccess?.alerts?.watches.find(
    ({ event, until }) =>
      until > Date.now() && s.net.events.get(event)?.body.members?.join('.') === members.join('.'),
  )
const quiet = (a, members) => members.some((id) => a.s.prefs.muted.has(id) || a.v.pause(id))
const endpointId = async (endpoint) => encode(await hash(endpoint))
const manages = (sub, key) => {
  const current = sub.options?.applicationServerKey
  return current && encode(new Uint8Array(current)) === key && pushEndpoint(sub.endpoint)
}

export function alertButton(a, thread) {
  if (!thread?.items.length || !a.s.restricted || !a.s.serviceAccess?.alerts) return
  const active = !!selected(a.s, thread.members)
  return btn(
    null,
    () => a.show('chatAlerts', { members: thread.members }),
    'secondary compact chatBell',
    'Bell',
    {
      title: active ? 'Chat alerts on' : 'Chat alerts',
      'aria-label': 'Chat alerts',
      'aria-pressed': String(active),
    },
  )
}

// No subscriptions or selections enter profile storage or a paired update.
// When leaving, also try to stop local delivery if the relay is unreachable.
async function unsubscribe() {
  const reg = await navigator.serviceWorker?.getRegistration()
  if (!reg?.pushManager) return
  const sub = await reg.pushManager.getSubscription()
  if (sub) await sub.unsubscribe()
  for (const item of (await reg.getNotifications?.({ tag: '302-inbox' })) ?? []) item.close()
}
export async function leaveAlerts(s) {
  const access = s?.serviceAccess
  const stop = access?.alerts?.device
    ? access.editAlerts({ action: 'clear' }, AbortSignal.timeout(3500))
    : null
  if (!stop && globalThis.Notification?.permission !== 'granted') return
  let timer
  try {
    await Promise.race([
      Promise.allSettled([stop, unsubscribe()]),
      new Promise((resolve) => {
        timer = setTimeout(resolve, 4000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

// Muting and review pauses are private. Only retire existing selections on
// this device. The reason and ignored profile keys never leave the browser.
export function stopFilteredAlerts(a) {
  const { s } = a
  const access = s.serviceAccess
  if (
    !s.restricted ||
    s.closed ||
    s.frozen ||
    s.offline ||
    !access?.alerts?.device ||
    a.retiringAlerts
  )
    return
  const remove = access.alerts.watches.filter(({ event }) => {
    const e = s.net.events.get(event)
    return e?.body.type === 'mail' && e.body.members.includes(s.user) && quiet(a, e.body.members)
  })
  if (!remove.length) return
  a.retiringAlerts = true
  void s
    .serialize(async () => {
      for (const { event } of remove) await access.editAlerts({ action: 'stop', event })
      if (!access.alerts?.device) await unsubscribe()
    }, true)
    .then(() => {
      if (s.closed) return
      s.notify()
      toast('Stopped alerts for a conversation with a muted or paused person.')
    })
    .catch(() => {
      if (!s.closed)
        toast('Check Chat alerts in Settings. An alert change could not be confirmed.', true)
    })
    .finally(() => {
      a.retiringAlerts = false
    })
}

async function addChoice(a, m, signal, reg, existing, key, event) {
  const { s } = a
  // Start subscribe directly in the tap handler. No browser prompt on load.
  const sub =
    existing ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decode(key) }))
  let saved = false
  try {
    if (!manages(sub, key)) throw Error('This browser uses an unsupported notification service.')
    const device = await endpointId(sub.endpoint)
    await s.serialize(async () => {
      signal.throwIfAborted()
      const access = s.access
      const current = access?.alerts
      if (
        a.modal !== m ||
        !s.canChat(m.members) ||
        quiet(a, m.members) ||
        current?.key !== key ||
        (current.device && current.device !== device)
      )
        throw Error('Check your conversation and alert settings again.')
      const next = await access.editAlerts(
        { action: 'watch', key, event, endpoint: sub.endpoint },
        signal,
      )
      if (next.device !== device || !selected(s, m.members))
        throw Error('Couldn’t confirm this choice.')
      saved = true
    }, true)
  } finally {
    // Avoid leaving a newly issued subscription behind on cancellation.
    if (!saved && !existing) await sub.unsubscribe().catch(() => {})
  }
}
const checkSubscription = async (signal, state) => {
  if (!globalThis.Notification || !navigator.serviceWorker) return {}
  const reg = await alertRegistration(signal)
  if (!reg) return {}
  const sub = await reg.pushManager.getSubscription()
  const conflict =
    !!(sub && !manages(sub, state?.key)) ||
    !!(state?.device && (!sub || (await endpointId(sub.endpoint)) !== state.device))
  return { reg, sub, conflict }
}

export function chatAlerts(a, m, signal) {
  const { s } = a
  const service = s.serviceAccess
  const state = service?.alerts
  const connected = state && !s.closed && !s.frozen && !s.offline
  const thread = m.members && a.threads.get(m.members.join('.'))
  const current = () => !signal.aborted && a.modal === m && !s.closed
  const heading = title('Chat alerts')
  if (m.members && (!thread || !s.canChat(m.members)))
    return stack(heading, warn('This conversation is unavailable.'))
  const mode = div('stack', fine('Checking this browser…'))
  const choices = state?.watches ?? []
  const on = thread && selected(s, thread.members)
  const fail = (err) => {
    if (!current()) return
    m.issue =
      err?.name === 'NotAllowedError'
        ? 'Notifications weren’t allowed. You can change this in your browser’s site settings.'
        : errorText(err)
    a.renderModal(true)
  }
  const done = (text) => {
    if (!current()) return
    delete m.issue
    if (m.confirmClear) a.back()
    else a.renderModal()
    toast(text)
  }
  const stop = async (event) => {
    let remote = !!connected
    if (connected) {
      try {
        await s.serialize(
          () => service.editAlerts(event ? { action: 'stop', event } : { action: 'clear' }, signal),
          true,
        )
      } catch (err) {
        if (event) return fail(err)
        remote = false
      }
    }
    if (!event || !service?.alerts?.device) {
      try {
        await unsubscribe()
      } catch {
        return fail(Error('Check notification permissions in your browser to stop delivery.'))
      }
    }
    if (!remote)
      return fail(
        Error('Stopped this browser’s subscription. Reconnect to remove the service’s copy.'),
      )
    done(event ? 'Chat alert stopped.' : 'All chat alerts stopped on this device.')
  }
  const list =
    !thread &&
    connected &&
    choices.map(({ event, until }) => {
      const e = s.net.events.get(event)
      const members = e?.body.type === 'mail' && e.body.members
      const label =
        members && s.canChat(members)
          ? displayNames(
              s,
              members.filter((id) => id !== s.user),
            )
          : 'Unavailable conversation'
      return div(
        'alertChoice',
        div('', strong(label), fine('Until ' + new Date(until).toLocaleDateString())),
        btn('Turn off', () => stop(event), 'text', null, {
          'aria-label': 'Turn off alerts for ' + label,
        }),
      )
    })
  const stopAll = btn(
    'Turn off all alerts on this device',
    () => a.show('chatAlerts', { confirmClear: true }),
    'text danger',
    'BellOff',
  )
  if (m.confirmClear)
    return stack(
      title('Stop all chat alerts?'),
      p(
        'This stops alerts on this browser. Your messages, unread counts and other devices stay as they are.',
      ),
      m.issue && warn(m.issue),
      btn('Stop all alerts', () => stop(), 'primary', 'BellOff'),
      btn('Cancel', () => a.back(), 'text'),
    )
  void checkSubscription(signal, state)
    .then(({ reg, sub, conflict }) => {
      if (!current()) return
      const options = []
      if (!connected)
        options.push(
          warn(
            'The service isn’t offering alerts here. Check the connection or ask the organizer.',
          ),
        )
      else if (!reg)
        options.push(
          note(
            'Alerts need browser support. On iPhone or iPad, add the site to your Home Screen and open it there.',
          ),
        )
      else if (Notification.permission === 'denied')
        options.push(
          warn(
            'Notifications are blocked. Check this site in your browser’s notification settings.',
          ),
        )
      else if (conflict)
        options.push(
          warn(
            'The browser and service have different settings. Turn off all alerts here before choosing chats again.',
          ),
        )
      else if (thread && !on) {
        const event = thread.items.findLast((e) => e.body.type === 'mail')
        if (!event) options.push(fine('Send one message to this chat first.'))
        else if (quiet(a, m.members))
          options.push(
            note(
              'A participant is muted or paused. Review that choice before enabling alerts here.',
            ),
          )
        else if (choices.length >= maxAlertChats)
          options.push(
            note(
              'Turn off another chat first. This device can follow up to ' + maxAlertChats + '.',
            ),
          )
        else
          options.push(
            btn(
              'Turn on alerts',
              async () => {
                try {
                  await addChoice(a, m, signal, reg, sub, state.key, event.id)
                  done('Chat alerts are on for this device.')
                } catch (err) {
                  fail(err)
                }
              },
              'primary',
              'Bell',
            ),
          )
      } else if (!thread)
        options.push(
          fine('Open a chat and choose the bell to turn on alerts for that conversation.'),
        )
      if (sub && !choices.length) options.push(stopAll)
      mode.replaceChildren(...options)
    })
    .catch((err) => {
      if (current()) mode.replaceChildren(warn(errorText(err)))
    })
  return stack(
    heading,
    thread && strong(displayNames(s, thread.others)),
    on
      ? note('Selected on this device until ' + new Date(on.until).toLocaleDateString() + '.')
      : !thread && choices.length
        ? strong('Selected on this device')
        : fine(thread ? 'Off for this chat on this device.' : 'No chats selected here.'),
    thread &&
      on &&
      connected &&
      btn('Turn off alerts for this chat', () => stop(on.event), 'secondary', 'BellOff'),
    list,
    choices.length > 0 && stopAll,
    note(strong('302.social'), p('New activity in Messages.')),
    p('Your lock screen shows this notice without names or message text.'),
    fine(
      'Alerts last ' +
        alertDays +
        ' days. Expect at most one every ' +
        alertMinutes +
        ' minutes across your selected chats. They can arrive while the site is open or be missed.',
    ),
    fine(
      'Your relay learns which chats you select and your browser’s notification address. The browser’s push service sees timing. Muting or pausing someone stops alerts for those chats here when connected.',
    ),
    m.issue && warn(m.issue),
    mode,
    link('guide.html#alerts', 'How alerts work'),
  )
}
