// SPDX-License-Identifier: AGPL-3.0-only
import { enableLive } from './live.js'
import { deviceName } from './devices.js'
import {
  h,
  btn,
  p,
  stack,
  div,
  form,
  check,
  title,
  sub,
  note,
  fine,
  label,
  toast,
  link,
  submit,
  strong,
} from './dom.js'

export function sharingLabel(live) {
  const count = [...live.peers.values()].filter((p) => p.hello).length
  return (
    {
      off: 'Live sharing off',
      starting: 'Connecting…',
      on: count
        ? 'Live · ' + count + (count === 1 ? ' device connected' : ' devices connected')
        : 'Live · Waiting for others',
      tab: 'Live sharing is open in another tab',
      taken: 'Live address unavailable',
      busy: 'Matchmaking is busy',
      offline: 'Live sharing paused offline',
    }[live.state] ?? 'Live sharing interrupted'
  )
}
export function status(live, signal, render) {
  const unsub = live.subscribe(render)
  signal.addEventListener('abort', unsub, { once: true })
  render()
}

// A confirmed meeting and an open channel are separate things. In particular,
// a connection to another one of my own devices says nothing about this person.
export function afterMeeting(a, id, signal) {
  const { s, live } = a
  const members = [s.user, id]
  if (s.demo || !s.canChat(members)) return null
  const name = s.person(id).name
  function open(kind, options) {
    if (signal.aborted || !s.canChat(members)) return
    a.dismiss()
    a.show(kind, options)
  }
  const presence = h('p', { role: 'status' })
  const setup = s.browser && !s.prefs.live && window.RTCPeerConnection && window.WebSocket
  const message = btn(
    'Message ' + name,
    () => open('chat', { id }),
    setup ? 'secondary' : 'primary',
    'MessageCircle',
  )
  const group =
    [...s.paths.keys()].some(
      (other) => !members.includes(other) && s.canChat([...members, other]),
    ) && btn('Start a group chat', () => open('newGroup', { members }), 'secondary', 'UsersRound')
  const controls = stack(
    presence,
    setup && btn('Set up live sharing', () => a.show('live', { contact: id }), 'primary', 'Radio'),
    message,
    group,
  )
  if (!s.browser)
    presence.textContent =
      'You can message each other now. Your shared relay keeps messages for whoever comes back later.'
  else if (!s.prefs.live)
    presence.textContent = setup
      ? 'To exchange messages directly, turn on live sharing on both screens. Otherwise, send an encrypted update through another app.'
      : 'To deliver your messages, send an encrypted update through another app.'
  else {
    live.reach(id, true)
    status(live, signal, () => {
      controls.hidden = !s.canChat(members)
      if (controls.hidden) return
      const connected = live.connected(id).length > 0
      const detail = connected
        ? 'Connected to ' + name + '. Keep both screens open to exchange messages.'
        : live.state === 'on' || live.state === 'starting'
          ? 'Waiting for ' + name + '. Keep both screens open with live sharing on.'
          : sharingLabel(live) + '. You can still send an encrypted update.'
      if (presence.textContent !== detail) presence.textContent = detail
    })
  }
  return controls
}
export function liveSettings(a, m, signal) {
  const { s, live } = a
  const panel = div('stack')
  const stats = h('p')
  status(live, signal, () => {
    const names = []
    for (const item of live.peers.values()) {
      if (!item.hello || !item.valid()) continue
      names.push(item.same ? deviceName(s, item.slot) : s.person(item.peer.owner).name)
    }
    panel.replaceChildren(
      note(strong(sharingLabel(live)), names.length > 0 && p(names.join(' · '))),
    )
    const n = live.stats
    stats.textContent =
      n.attempts +
      ' outgoing attempts · ' +
      n.connections +
      ' connections opened · ' +
      n.received +
      ' public records received · ' +
      n.private +
      ' private updates · ' +
      n.busy +
      ' busy responses · ' +
      n.failed +
      ' interruptions'
  })
  const settings = s.prefs.transport
  const saves =
    s.browser &&
    check(
      'confirmSaves',
      'Let senders know when this device saves a message directly from them. Opening it stays private.',
      {
        checked: s.prefs.live && settings.get('confirmSaves') === true,
        onchange:
          s.prefs.live &&
          (async (event) => {
            const input = event.currentTarget
            const choice = input.checked
            input.disabled = true
            try {
              await s.changePreferences((p) => p.transport.set('confirmSaves', p.live && choice))
              toast(choice ? 'Save confirmations on for this device.' : 'Save confirmations off.')
            } catch {
              input.checked = s.prefs.transport.get('confirmSaves') === true
              toast('Couldn’t save that choice.', true)
            } finally {
              input.disabled = false
            }
          }),
      },
    )
  const calls = h(
    'select',
    { name: 'calls' },
    h('option', { value: 'network' }, 'Anyone in my network'),
    h('option', { value: 'direct' }, 'My direct links only'),
    h('option', { value: 'off' }, 'No incoming calls'),
  )
  calls.value = settings.get('calls') ?? 'network'
  if (s.prefs.live)
    calls.onchange = () => {
      const value = calls.value
      void s
        .changePreferences((p) => p.transport.set('calls', value))
        .then(() => toast('Incoming calls updated.'))
        .catch(() => {
          calls.value = settings.get('calls') ?? 'network'
          toast('Couldn’t save that choice.', true)
        })
    }
  return stack(
    title('Live sharing'),
    panel,
    m.contact && s.prefs.live && afterMeeting(a, m.contact, signal),
    s.prefs.live
      ? [
          p(
            'Keep this tab open and unlocked. Direct links and your other devices are checked first. Open a conversation to reach someone else in your network.',
          ),
          s.browser &&
            fine(
              'If someone isn’t online, send them an update later. Exchange files any time, even when live sharing is off.',
            ),
          div(
            'row wrapRow',
            btn(
              'Check now',
              () => {
                if (live.state === 'on') live.refresh(true)
                else {
                  live.suspend('off')
                  live.update()
                }
              },
              'secondary',
              'RefreshCw',
            ),
            s.browser && btn('Exchange updates', () => a.show('transfer'), 'text', 'FileUp'),
          ),
          note(
            settings.get('devices')
              ? 'Private sync with your devices is on.'
              : 'Private sync with your devices is off.',
          ),
          label('Who can call this device?', calls),
          saves,
          btn(
            'Turn off live sharing',
            async () => {
              await enableLive(s, false)
              if (a.modal === m) a.renderModal()
            },
            'secondary danger',
            'CircleStop',
          ),
          fine('Turn it off and on again to change your choices.'),
        ]
      : [
          p(
            'Find people in your network while you both have the app open. Use a direct connection to catch up and talk.',
          ),
          s.browser
            ? p(
                'When you connect, your browsers exchange all missing public history, including names, links, reports, blocks, posts and message addresses. Message contents stay encrypted.',
              )
            : p(
                'Your chosen LLAP relay still carries posts and messages. Live sharing lets you connect directly for calls.',
              ),
          p(
            'Anyone with a current two-way path can connect. The other device can learn your network address. Sloppy’s matchmaking service sees your address and room traffic.',
          ),
          form(
            async (d) => {
              if (!d.get('accept')) throw Error('Review what you share before continuing.')
              await enableLive(s, true, {
                devices: !!d.get('devices'),
                ice: !!d.get('ice'),
                calls: d.get('calls'),
                confirmSaves: !!d.get('confirmSaves'),
              })
              if (a.modal === m) a.renderModal()
            },
            label('Who can call this device?', calls),
            saves,
            check(
              'devices',
              'Also sync saved posts, follows, drafts and preferences privately with my other linked devices.',
              { checked: settings.get('devices') ?? false },
            ),
            check(
              'ice',
              'Use Google’s STUN service to help connect across networks. It sees my network address.',
              { checked: settings.get('ice') ?? true },
            ),
            check('accept', 'I understand what will be shared while this profile is open.', {
              required: true,
            }),
            submit('Turn on live sharing', 'Radio'),
          ),
        ],
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'Connection details'),
      sub('This session'),
      stats,
      fine(
        'Counts stay on this device. The app retries when the service is busy. Some networks don’t allow direct connections. Manual updates still work.',
      ),
    ),
    link('guide.html#live', 'How live sharing works'),
  )
}
export function copyStatus(a, event, signal, latest) {
  const { s, live } = a
  if (s.demo || event.body.type !== 'mail') return null
  if (!s.browser) {
    // A shared history is checked against the service before chat opens.
    // Show the latest outgoing entry once, without implying a read receipt.
    if (!latest || s.offline) return null
    return h(
      'details',
      { class: 'copyStatus' },
      h('summary', null, 'Saved by the service'),
      fine('Others can pick it up when they connect. You can’t tell who has read it.'),
    )
  }
  if ((event.grant ?? event.author) !== s.slot) return null
  if (!s.prefs.live)
    return latest
      ? fine('Saved here. To deliver, choose Send via another app or Live sharing.')
      : null
  const others = event.body.members.filter((id) => id !== s.user)
  const label = h('summary')
  const info = fine()
  const panel = h('details', { class: 'copyStatus' }, label, info)
  let previous
  status(live, signal, () => {
    panel.hidden = !s.prefs.live || !s.canChat(event.body.members)
    if (panel.hidden) return
    const confirmed = others.filter((id) => live.copies.get(event.id)?.has(id))
    const names = confirmed.map((id) => s.person(id).name)
    const current = JSON.stringify(names)
    if (current === previous) return
    previous = current
    label.textContent =
      confirmed.length === 0
        ? 'Saved here'
        : others.length === 1
          ? 'Copy confirmed'
          : confirmed.length + ' of ' + others.length + ' confirmed'
    panel.classList.toggle('confirmed', confirmed.length > 0)
    info.textContent = [
      names.length
        ? (names.length === 1
            ? 'A device confirmed saving a copy for '
            : 'Devices confirmed saving copies for ') +
          new Intl.ListFormat('en').format(names) +
          '. This doesn’t tell you if anyone read it.'
        : '',
      confirmed.length < others.length
        ? 'Confirmations are optional. A message can arrive without one.'
        : '',
    ]
      .filter(Boolean)
      .join(' ')
  })
  return panel
}
export function conversationStatus(a, m, signal) {
  if (a.s.demo) return null
  const { s, live } = a
  const others = m.members.filter((id) => id !== s.user)
  if (!s.prefs.live)
    return div(
      'chatPresence',
      fine(
        s.browser
          ? 'New messages stay here until you share them.'
          : 'Messages use your shared service.',
      ),
      btn('Live sharing', () => a.show('live'), 'text', 'Radio'),
    )
  const text = h('small')
  for (const id of others) live.reach(id, true)
  status(live, signal, () => {
    const connected = others.filter((id) => live.connected(id).length > 0)
    text.textContent = !s.browser
      ? 'Messages use your shared service.'
      : connected.length === others.length
        ? 'Connected now · Sharing updates directly.'
        : connected.length
          ? connected.length +
            ' of ' +
            others.length +
            ' connected. Send an update to reach the others.'
          : 'No direct connection yet. Messages stay here until an update reaches them.'
  })
  return div(
    'chatPresence',
    text,
    btn('Live sharing', () => a.show('live'), 'text', 'Radio'),
  )
}
