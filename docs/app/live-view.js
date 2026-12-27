// SPDX-License-Identifier: AGPL-3.0-only
import { queuedStatus } from './message-delivery.js'
import { mailEnabled } from './message-inbox.js'
import { enableLive, endpoints } from './live.js'
import { deviceName } from './device-names.js'
import {
  syncEnabled,
  enableDeviceSync,
  hasOtherDevice,
  canOfferInbox,
  automaticSync,
} from './device-sync.js'
import { inboxSettings } from './inbox-view.js'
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

export function syncLabel(live) {
  if (live.connected(live.s.user).some((p) => p.privateSync)) return 'My devices connected'
  if (live.state === 'on') return 'Waiting for my other device'
  if (live.state === 'starting') return 'Connecting my devices…'
  if (live.state === 'tab') return 'Sync in another tab'
  return 'Device sync paused'
}
export function sharingLabel(live) {
  if (!live.s.prefs.live) return 'Direct connections off'
  const count = [...live.peers.values()].filter((p) => p.hello).length
  return (
    {
      off: 'Direct connections off',
      starting: 'Connecting…',
      on: count
        ? 'On · ' + count + (count === 1 ? ' device connected' : ' devices connected')
        : 'On · Waiting for others',
      tab: 'Direct connections are open in another tab',
      taken: 'Connection address unavailable',
      busy: 'Matchmaking is busy',
      offline: 'Direct connections paused offline',
    }[live.state] ?? 'Direct connections interrupted'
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
  const setup =
    !mailEnabled(s) && s.browser && !s.prefs.live && window.RTCPeerConnection && window.WebSocket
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
  if (mailEnabled(s)) return stack(message, group)
  const controls = stack(
    presence,
    setup &&
      btn('Set up direct connections', () => a.show('live', { contact: id }), 'primary', 'Radio'),
    message,
    group,
  )
  if (!s.browser)
    presence.textContent =
      'You can message each other now. Your shared relay keeps messages for whoever comes back later.'
  else if (!s.prefs.live)
    presence.textContent = setup
      ? 'To chat now, turn on direct connections on both screens.'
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
          ? 'Waiting for ' + name + '. Keep both screens open with direct connections on.'
          : sharingLabel(live) + '. You can still send an encrypted update.'
      if (presence.textContent !== detail) presence.textContent = detail
    })
  }
  return controls
}
const useIce = (checked) =>
  check('ice', 'Let Google help me connect. It sees my IP address.', {
    checked,
  })

export function deviceSync(a, m, signal) {
  const { s, live } = a
  if (canOfferInbox(s) && !m.direct) return inboxSettings(a, m, signal)
  const heading = m.direct ? 'Direct device sync' : 'Sync my devices'
  const active = syncEnabled(s.prefs)
  const panel = h('div', { class: 'notice syncDevices', role: 'status' })
  const nextStep = p()
  const change = async (on, ice) => {
    await enableDeviceSync(s, on, ice)
    if (on && active) live.retryDevices()
    if (a.modal === m) a.renderModal()
  }
  if (s.demo || s.frozen)
    return stack(title(heading), p('Open an active profile to sync your devices.'))
  if (!hasOtherDevice(s)) {
    if (active)
      return stack(
        title(heading),
        p('There are no other active devices. Sync can resume if you add another one.'),
        btn('Turn off device sync', () => change(false), 'secondary', 'CircleStop'),
      )
    return stack(title(heading), p('Link another device first.'))
  }
  if (active)
    status(live, signal, () => {
      const peers = live.connected(s.user)
      const labels = peers.map((peer) => {
        const name = deviceName(s, peer.slot)
        if (!peer.sameMode)
          return fine(
            name + ' · Use the same sharing setup on both devices or send a private update.',
          )
        if (!peer.privateSync) return fine(name + ' · Turn on device sync there too.')
        return fine(name + (peer.receivedPrivate ? ' · Private update received' : ' · Connected'))
      })
      nextStep.textContent = peers.some((peer) => peer.privateSync)
        ? 'Keep both screens open and unlocked to exchange changes.'
        : m.direct
          ? 'On your other device, choose Other ways to sync → Connect while both devices are open. Keep both screens open.'
          : 'On your other device, open Settings → Devices → Sync my devices. Turn it on there too and keep both screens open.'
      panel.replaceChildren(
        strong(
          {
            on: labels.length ? 'Device sync is on' : 'Waiting for your other device',
            starting: 'Looking for your devices…',
            offline: 'Sync is paused while offline',
            tab: 'Device sync is open in another tab',
            busy: 'The connection service is busy',
            taken: 'This device is already connected elsewhere',
          }[live.state] || 'Couldn’t connect. Try again or send a private update.',
        ),
        ...labels,
      )
    })
  const about = stack(
    p(
      s.browser
        ? 'Sync posts, new messages, drafts, saved posts, settings and sign-in method names.'
        : 'Sync drafts, saved posts, settings and sign-in method names.',
    ),
    fine(
      s.browser
        ? 'For older messages and restricted items, use Send update.'
        : 'Use the same service on both devices. For older messages and restricted items, use Send update.',
    ),
    fine(
      'Passphrases and unlock keys stay here. Updates are encrypted. The connection service sees your IP address and when you connect.',
    ),
  )
  const fallback = h(
    'details',
    { class: 'localSetup syncFallback' },
    h('summary', null, 'Can’t connect?'),
    stack(
      p(
        'Check that both devices are unlocked and have device sync on. Try the same Wi-Fi. If either device uses a shared service, both need the same one.',
      ),
      !s.prefs.live &&
        form(
          (d) => change(true, d.has('ice')),
          useIce(s.prefs.transport.get('ice') === true),
          submit('Save and retry', 'RefreshCw', 'secondary', 'Saving…'),
        ),
      strong('Send an encrypted update instead'),
      fine(
        'Choose the other device here. On that device, choose Receive private update to scan the code or open the file.',
      ),
      endpoints(s, s.user).map((slot) =>
        btn(
          'Send to ' + deviceName(s, slot),
          () => a.show('sendDevice', { slot }),
          'secondary',
          'Send',
        ),
      ),
      btn('Receive private update', () => a.show('receiveDevice'), 'secondary', 'FileUp'),
    ),
  )
  return stack(
    title(heading),
    active && panel,
    active ? nextStep : p('Turn on sync on both devices. Keep 302 open and unlocked.'),
    !s.prefs.live && fine('Only your own devices connect.'),
    active
      ? h('details', { class: 'localSetup' }, h('summary', null, 'What gets shared?'), about)
      : about,
    active
      ? [
          btn('Check now', () => live.retryDevices(), 'secondary', 'RefreshCw'),
          fallback,
          btn('Turn off device sync', () => change(false), 'text danger', 'CircleStop'),
          s.prefs.live && fine('Direct connections can still exchange public updates.'),
        ]
      : [
          form(
            (d) => change(true, d.has('ice')),
            s.prefs.live
              ? fine('Uses your current direct connection settings.')
              : useIce(s.prefs.transport.get('ice') ?? false),
            submit('Turn on device sync', 'RefreshCw', 'primary', 'Turning on…'),
          ),
        ],
    btn('Done', () => a.back(), 'text'),
    link('guide.html#device-sync', 'How device sync works'),
  )
}

export function liveSettings(a, m, signal) {
  const { s, live } = a
  const panel = div('stack')
  const stats = h('p')
  status(live, signal, () => {
    const names = []
    for (const item of live.peers.values()) {
      if (!s.prefs.live || !item.hello || !item.valid()) continue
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
  const paired = hasOtherDevice(s) || syncEnabled(s.prefs)
  const saves =
    s.browser &&
    check('confirmSaves', 'Let senders know when a message arrives. Reading it stays private.', {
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
    })
  const calls = h(
    'select',
    { name: 'calls' },
    h('option', { value: 'network' }, 'Anyone in my network'),
    h('option', { value: 'direct' }, 'My direct links only'),
    h('option', { value: 'off' }, 'No incoming calls'),
  )
  const ice = live.automatic
    ? check(
        'ice',
        'Allow Google and the call relay to help across networks. They see your IP address.',
        { checked: settings.get('ice') ?? true },
      )
    : useIce(settings.get('ice') ?? true)
  if (live.automatic && !s.prefs.live)
    ice.onchange = async (event) => {
      const field = event.target
      const on = field.checked
      try {
        await s.changePreferences((p) => p.transport.set('ice', on))
      } catch {
        field.checked = !on
        toast('Couldn’t save the connection setting.', true)
      }
    }
  calls.value = settings.get('calls') ?? 'network'
  if (s.prefs.live || live.automatic)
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
    title('Direct connections'),
    !s.prefs.live &&
      live.automatic && [
        label('Who can call this device?', calls),
        fine(
          'Calls work while 302 is open and unlocked. The connection service and other participants can see your IP address.',
        ),
        ice,
        sub('Share updates directly'),
      ],
    s.prefs.live && panel,
    m.contact && s.prefs.live && afterMeeting(a, m.contact, signal),
    s.prefs.live
      ? [
          !m.contact &&
            p('Keep 302 open and unlocked. Open a chat to reach someone in your network.'),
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
          paired &&
            note(
              automaticSync(s)
                ? 'Automatic sync with your devices is on.'
                : syncEnabled(s.prefs)
                  ? 'Private sync with your devices is on.'
                  : 'Private sync with your devices is off.',
              hasOtherDevice(s) && btn('Sync my devices', () => a.show('deviceSync'), 'text'),
            ),
          label('Who can call this device?', calls),
          saves,
          btn(
            'Turn off direct connections',
            async () => {
              await enableLive(s, false)
              if (a.modal === m) a.renderModal()
            },
            'secondary danger',
            'CircleStop',
          ),
          (automaticSync(s) || settings.get('deviceSync')) &&
            fine('Turning off direct connections leaves device sync on.'),
        ]
      : [
          p(
            s.browser
              ? 'Exchange messages and public posts while you both have 302 open.'
              : 'Call while you both have 302 open. Your service still delivers messages.',
          ),
          s.browser &&
            fine(
              'You share profiles, posts, links, reports, blocks and who messaged whom. Messages stay encrypted.',
            ),
          fine(
            'Anyone in your network can connect. They and the connection service see your IP address.',
          ),
          form(
            async (d) => {
              if (!d.get('accept')) throw Error('Review what you share before continuing.')
              await enableLive(s, true, {
                devices: !!d.get('devices'),
                ice: live.automatic ? ice.querySelector('input').checked : !!d.get('ice'),
                calls: d.get('calls') ?? calls.value,
                confirmSaves: !!d.get('confirmSaves'),
              })
              if (a.modal === m) {
                if (m.returnToChat) a.back()
                else a.renderModal()
              }
            },
            !live.automatic && label('Who can call this device?', calls),
            !live.automatic && ice,
            check('accept', 'I understand what’s shared.', {
              required: true,
            }),
            submit('Turn on direct connections', 'Radio'),
            (saves || paired) &&
              h(
                'details',
                { class: 'localSetup directOptions' },
                h(
                  'summary',
                  null,
                  paired
                    ? saves
                      ? 'Delivery and device sync'
                      : 'Device sync'
                    : 'Delivery confirmations',
                ),
                stack(
                  saves,
                  paired &&
                    check(
                      'devices',
                      automaticSync(s)
                        ? 'Also sync directly with my devices while both are open.'
                        : 'Privately sync drafts, saved posts, settings and sign-in method names with my devices. Sync stays on until I turn it off in Devices.',
                      { checked: syncEnabled(s.prefs) },
                    ),
                ),
              ),
          ),
        ],
    s.prefs.live &&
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
    link('guide.html#live', 'How direct connections work'),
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
  if (mailEnabled(s)) return queuedStatus(a, event, signal, latest)
  if (!s.prefs.live) return null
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
  // Hosted conversations still need direct connections for calls. The
  // latest outgoing message already shows whether the service saved it.
  if (s.prefs.live) {
    for (const id of others) live.reach(id, true)
  }
  if (!s.browser) return null
  if (mailEnabled(s)) return null
  const label = h('span', null, 'Direct connections')
  const manage = btn(label, () => a.show('live'), 'text', 'Radio')
  if (!s.prefs.live)
    return div(
      'chatPresence',
      fine(
        automaticSync(s) || syncEnabled(s.prefs)
          ? 'Your devices can sync. Exchange updates to reach other people.'
          : 'New messages stay here until you share them.',
      ),
      manage,
    )
  const text = h('small')
  status(live, signal, () => {
    const connected = others.filter((id) => live.connected(id).length > 0)
    const ready = connected.length === others.length
    label.textContent = ready ? 'Connected now' : 'Direct connections'
    manage.title = ready ? 'Manage direct connections' : 'Direct connections'
    text.hidden = ready
    text.textContent = ready
      ? ''
      : connected.length
        ? connected.length +
          ' of ' +
          others.length +
          ' connected. Send an update to reach the others.'
        : 'No direct connection yet. Messages stay here until an update reaches them.'
  })
  return div('chatPresence', text, manage)
}
