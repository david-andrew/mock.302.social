// SPDX-License-Identifier: AGPL-3.0-only
import { enableLive, endpoints } from './live.js'
import { deviceName } from './device-names.js'
import { syncEnabled, enableDeviceSync, hasOtherDevice } from './device-sync.js'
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
  if (!live.s.prefs.live) return 'Live sharing off'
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
const useIce = (checked) =>
  check('ice', 'Let Google help connect across networks. It will see my network address.', {
    checked,
  })

export function deviceSync(a, m, signal) {
  const { s, live } = a
  const active = syncEnabled(s.prefs)
  const panel = h('div', { class: 'notice syncDevices', role: 'status' })
  const nextStep = p()
  const change = async (on, ice) => {
    await enableDeviceSync(s, on, ice)
    if (on && active) live.retryDevices()
    if (a.modal === m) a.renderModal()
  }
  if (s.demo || s.frozen)
    return stack(title('Sync my devices'), p('Open an active profile to sync your devices.'))
  if (!hasOtherDevice(s)) {
    if (active)
      return stack(
        title('Sync my devices'),
        p('There are no other active devices. Sync can resume if you add another one.'),
        btn('Turn off device sync', () => change(false), 'secondary', 'CircleStop'),
      )
    return stack(title('Sync my devices'), p('Link another device first.'))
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
      'Your devices exchange drafts, saved posts, preferences and a list of sign-in methods. Your passphrases and unlock keys stay on each device.',
    ),
    fine(
      s.browser
        ? 'Updates also carry public history and encrypted messages. To include older conversations, use Send update.'
        : 'Your shared service still handles posts and messages. Use the same service on both devices.',
    ),
    fine(
      'Sloppy’s connection service sees your network address and when you connect. It doesn’t receive the contents.',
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
    title('Sync my devices'),
    active && panel,
    active
      ? nextStep
      : p(
          'Keep your devices up to date while both are open and unlocked. Turn this on separately on each one.',
        ),
    !s.prefs.live &&
      fine(
        'Live sharing with other people and calls stay off. Your other devices keep their own sharing settings.',
      ),
    active
      ? h('details', { class: 'localSetup' }, h('summary', null, 'What gets shared?'), about)
      : about,
    active
      ? [
          btn('Check now', () => live.retryDevices(), 'secondary', 'RefreshCw'),
          fallback,
          btn('Turn off device sync', () => change(false), 'text danger', 'CircleStop'),
          s.prefs.live && fine('Live sharing can still exchange public updates.'),
        ]
      : [
          form(
            (d) => change(true, d.has('ice')),
            s.prefs.live
              ? fine('Uses your current live sharing connection settings.')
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
            syncEnabled(s.prefs)
              ? 'Private sync with your devices is on.'
              : 'Private sync with your devices is off.',
            hasOtherDevice(s) && btn('Sync my devices', () => a.show('deviceSync'), 'text'),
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
          settings.get('deviceSync') && fine('Turning off live sharing leaves device sync on.'),
        ]
      : [
          p(
            'Find people in your network while you both have the app open. Use a direct connection to catch up and talk.',
          ),
          s.browser
            ? p(
                'When you connect, both of you get any missing profiles, links, reports, blocks and posts. You can see who messaged whom and when. Message contents stay encrypted.',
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
              'Sync saved posts, drafts, preferences and a list of sign-in methods privately with my linked devices. Device sync stays on until I turn it off in Devices.',
              { checked: syncEnabled(s.prefs) },
            ),
            useIce(settings.get('ice') ?? true),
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
  if (!s.prefs.live)
    return div(
      'chatPresence',
      fine(
        s.browser
          ? syncEnabled(s.prefs)
            ? 'Your devices can sync. Exchange updates to reach other people.'
            : 'New messages stay here until you share them.'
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
