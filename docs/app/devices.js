// SPDX-License-Identifier: AGPL-3.0-only
import { deviceName, publicDeviceName, distinctName } from './device-names.js'
import { trace, traced } from './diagnostics.js'
import { syncEnabled, hasOtherDevice, automaticSync, canOfferInbox } from './device-sync.js'
import { mailChoice } from './message-delivery.js'
import { inboxURL } from './inbox-service.js'
import { startPairing, inspectDevice, inspectApproval, maxDeviceFile } from '../protocol/pairing.js'
import { devicesFor, maxDevices } from '../protocol/devices.js'
import { lockStatus } from '../protocol/locks.js'
import { receiveApproval, sendApproval } from '../protocol/device-return.js'
import { service, stun } from './live.js'
import { optionalRelay } from './relay-settings.js'
import { Session } from './session.js'
import { methodSummary, testUnlock, confirmDevice } from './unlock-settings.js'
import { accessSummary, quickMethods } from './access-methods.js'
import { lockLabel } from './session-lock.js'
import { lockAll } from './store.js'
import { openApprovalData } from './device-state.js'
import { comparison } from './compare.js'
import { shareTextFile } from './carrier.js'
import { camera, qr } from './qr.js'
import { nearby } from './nearby.js'
import { nearbyPrefix, readNearby } from '../protocol/nearby.js'
import { updateQr, updateCamera } from './qr-series.js'
import {
  h,
  div,
  stack,
  title,
  strong,
  p,
  fine,
  btn,
  input,
  area,
  label,
  fileButton,
  check,
  copyText,
  download,
  form,
  submit,
  toast,
  warn,
  errorText,
  note,
  icon,
  link,
} from './dom.js'

const until = (request) =>
  fine('Use by ' + new Date(request.until).toLocaleTimeString() + '. Keep both screens open.')
function showCode(code, what, signal, next, introduction) {
  const large = !introduction && what === 'Approval' && code.length > 2200
  const fileName = '302-' + what.toLowerCase().replaceAll(' ', '-') + '.302device'
  return div(
    'exchange stack',
    introduction ?? (!large && updateQr(signal, code, what)),
    next,
    h(
      'details',
      { class: 'localSetup', open: large },
      h('summary', null, 'Copy text or send a file'),
      div(
        'transferActions',
        btn('Copy ' + what.toLowerCase(), () => copyText(code), 'secondary compact', 'Copy'),
        btn(
          'Save file',
          () => download(fileName, code, 'text/plain'),
          'secondary compact',
          'Download',
        ),
        shareTextFile(fileName + '.txt', code),
      ),
      area('deviceCode', '', {
        readonly: true,
        rows: 3,
        spellcheck: 'false',
        value: code,
        'aria-label': what,
      }),
    ),
    large &&
      h(
        'details',
        { class: 'localSetup' },
        h('summary', null, 'Use the camera instead'),
        updateQr(signal, code, what),
      ),
  )
}
function receive(signal, what, apply, { scan = false, limit = maxDeviceFile, alternative } = {}) {
  let active = false
  const progress = h('small', { role: 'status', hidden: true }, 'Receiving your approval…')
  const read = async (value) => {
    if (signal.aborted || active) return
    active = true
    try {
      if (value.length > limit) throw Error('This file is too big for a ' + what + '.')
      if (what === 'approval' && value.trim().startsWith(nearbyPrefix)) progress.hidden = false
      await apply(value.trim())
    } finally {
      progress.hidden = true
      active = false
    }
  }
  const scanner = div('deviceScanner')
  const start = () =>
    what === 'device request' ? camera(signal, read) : updateCamera(signal, read, ['private'])
  if (scan) scanner.append(start())
  else
    scanner.append(
      btn(
        'Scan ' + what,
        () => {
          scanner.replaceChildren(start())
          scanner.scrollIntoView({ block: 'nearest' })
        },
        what === 'approval' ? 'primary' : 'secondary',
        'ScanQrCode',
      ),
    )
  return div(
    'stack deviceInput',
    progress,
    scanner,
    alternative,
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'Open a file or paste ' + what),
      fileButton('Open ' + what + ' file', '.302device,.txt,text/plain', async (file) => {
        if (file.size > limit) throw Error('Choose the smaller ' + what + ' file.')
        await read(await file.text())
      }),
      form(
        (d) => read(d.get('incoming')),
        area('incoming', 'Paste the ' + what + ' here', {
          required: true,
          autocapitalize: 'none',
          spellcheck: 'false',
          autocomplete: 'off',
          'aria-label': 'Paste ' + what,
        }),
        submit('Open pasted ' + what, 'ArrowRight', 'secondary'),
      ),
    ),
  )
}
// A check applies only to the exact request or approval in front of us.
// Advancing never grants access. The next screen has its own explicit submit.
function checkWords(a, m, packet, signal) {
  let available = false
  const match = btn(
    'All eight words match',
    () => {
      if (signal.aborted || !visibleCheck()) return
      m.checked = packet
      a.renderModal()
    },
    'primary pairMatch',
  )
  const words = comparison(packet.print, (m.words ??= {}), signal, {
    ready(ok) {
      available = ok
      if (ok) reflect()
      else match.disabled = true
    },
  })
  const alternate = words.querySelector('.wordAlternate')
  function visibleCheck() {
    return available && (alternate.open || words.querySelectorAll('.wordList b').length === 8)
  }
  function reflect() {
    match.disabled = !visibleCheck()
    match.textContent = alternate.open ? 'All five groups match' : 'All eight words match'
  }
  alternate.addEventListener('toggle', reflect, { signal })
  return [words, match]
}

function checkAgain(a, m) {
  return btn(
    'Check words again',
    () => {
      delete m.checked
      a.renderModal()
    },
    'text',
    'ArrowLeft',
  )
}
export async function newDevice(a, m) {
  const signal = a.signal
  const pending = await traced('request', () => startPairing())
  if (signal.aborted) return
  if (window.RTCPeerConnection) {
    // This offer spans the code and comparison screens. It is never saved.
    const scope = new AbortController()
    m.dispose = () => {
      scope.abort()
      delete m.local
    }
    try {
      const link = nearby(
        pending.me,
        { request: pending.code },
        scope.signal,
        (link) => m.onConnect?.(link),
        () => m.dispose(),
      )
      await link.prepare()
      if (signal.aborted) return m.dispose()
      scope.signal.throwIfAborted()
      m.local = link
      const timeout = setTimeout(m.dispose, Math.max(0, pending.request.until - Date.now()))
      scope.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true })
    } catch {
      m.dispose()
    }
  }
  if (signal.aborted) return
  m.pending = pending
  a.renderModal()
}

// Each device keeps its original request or approval when switching views.
// Redrawing aborts any scanner, transfer or rotating codes on the old view.
function pairView(a, m, comparing) {
  if (comparing) trace('compare')
  delete m.wifi
  m.comparing = comparing
  a.renderModal()
}

function focusWords(m, signal, print, label) {
  const words = comparison(print, (m.words ??= {}), signal)
  words.tabIndex = -1
  words.setAttribute('role', 'group')
  words.setAttribute('aria-label', label)
  words.setAttribute('autofocus', '')
  return words
}

function wifiChoice(a, m) {
  if (!canReturn() && !m.wifi) return null
  return btn(
    m.wifi ? 'Use a code or file instead' : 'Connect online',
    () => {
      if (!m.wifi && !canReturn()) throw Error('Check your connection and try again.')
      m.wifi = !m.wifi
      a.renderModal()
    },
    'text wifiChoice',
    m.wifi ? 'ArrowLeft' : 'Wifi',
  )
}

function devicePassphrase(field) {
  const options = div('stack')
  function draw(saved) {
    const input = field('password', 'Passphrase for this device', { saved })
    options.replaceChildren(
      input,
      fine(
        saved
          ? 'Use your saved 302 passphrase here. Changes stay on this device.'
          : 'Save this passphrase separately. Changing it here only affects this browser.',
      ),
      btn(
        saved ? 'Choose a different passphrase' : 'Use my saved 302 passphrase',
        () => {
          draw(!saved)
          options.querySelector('[name=password]').focus()
        },
        'text',
      ),
    )
  }
  draw(true)
  return options
}

const canReturn = () =>
  !!(window.RTCPeerConnection && window.WebSocket && navigator.onLine !== false)

// The original answers only after the normal device grant. The code returns
// connection details, never the approval or older messages.
function localApproval(a, m, signal) {
  const panel = div('stack', fine('Preparing your code…'))
  const scope = new AbortController()
  const stop = () => scope.abort()
  signal.addEventListener('abort', stop, { once: true })
  const fail = () => {
    if (scope.signal.aborted) return
    stop()
    panel.replaceChildren(
      fine('Couldn’t connect. Save the approval file below and open it on your new device.'),
    )
  }
  async function send(link) {
    const { channel } = link
    const timer = setTimeout(fail, 10000)
    scope.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
    channel.onmessage = async ({ data }) => {
      channel.onmessage = null
      clearTimeout(timer)
      if (data !== 'ready') return fail()
      try {
        panel.replaceChildren(fine('Sending approval…'))
        await a.s.refresh()
        if (scope.signal.aborted || a.s.frozen) return fail()
        await sendApproval(a.s.net, a.s.me, m.grant, m.invite.code, m.sent.file, {
          signal: scope.signal,
          nearby: link,
        })
        if (signal.aborted) return
        m.received = true
        pairView(a, m, true)
      } catch {
        fail()
      }
    }
  }
  async function prepare() {
    const { remote, raw } = m.nearbyOffer
    const link = nearby(a.s.me, { request: m.invite.code }, scope.signal, send, fail)
    const code = await link.prepare(remote, raw)
    if (!scope.signal.aborted)
      panel.replaceChildren(
        qr(code, 'Approval'),
        fine('Use the same Wi-Fi or one device’s hotspot.'),
      )
  }
  void prepare().catch(fail)
  return panel
}

async function acceptLocal(m, raw, signal) {
  const link = m.local
  if (!link) throw Error('Open the approval file instead or start over.')
  const remote = await readNearby(raw, {
    purpose: 'approve',
    offer: link.code,
    request: m.pending.code,
  })
  signal.throwIfAborted()
  try {
    await new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        delete m.onConnect
      }
      const cancel = () => {
        done()
        reject(Error('Couldn’t connect. Open the approval file instead.'))
      }
      const timer = setTimeout(cancel, 10000)
      signal.addEventListener('abort', cancel, { once: true })
      m.onConnect = () => {
        done()
        resolve()
      }
      void link.accept(remote).catch(cancel)
    })
    signal.throwIfAborted()
    return await receiveApproval(m.pending, {
      signal,
      nearby: link,
      connected: () => link.channel.send('ready'),
    })
  } finally {
    m.dispose()
  }
}

// A direct return and a file carry exactly the same signed approval.
// Closing either screen releases the connection, including while waiting.
function directReturn(a, m, signal, automatic = false) {
  if (!canReturn()) return null
  const sending = !!m.sent
  const pane = div('stack directReturn')
  const idle = (error) => {
    const run = async (data) => {
      const stop = new AbortController()
      const cancel = () => stop.abort()
      const state = h(
        'span',
        { role: 'status' },
        sending ? 'Finding your new device…' : 'Opening a return path…',
      )
      pane.replaceChildren(
        note(state),
        btn('Cancel transfer', cancel, 'text', 'X'),
        fine(
          'Cancel stops the transfer. To remove access, use Settings → Devices on the original.',
        ),
      )
      signal.addEventListener('abort', cancel, { once: true })
      window.addEventListener('pagehide', cancel, { once: true })
      const options = {
        url: service,
        signal: stop.signal,
        iceServers: data.get('stun') ? [{ urls: stun }] : [],
        ready: () => {
          state.textContent = 'Waiting for your original device. Choose Send directly there.'
        },
        connected: () => {
          state.textContent = sending
            ? 'Sending your encrypted approval…'
            : 'Checking your encrypted approval…'
        },
      }
      try {
        if (sending) {
          await a.s.refresh()
          stop.signal.throwIfAborted()
          if (a.s.frozen) throw Error('This device is currently paused.')
          await traced('sendApproval', () =>
            sendApproval(a.s.net, a.s.me, m.grant, m.invite.code, m.sent.file, options),
          )
          if (!signal.aborted && !stop.signal.aborted) {
            m.received = true
            pairView(a, m, true)
          }
        } else {
          const approved = await traced('receiveApproval', () =>
            receiveApproval(m.pending, options),
          )
          if (signal.aborted || stop.signal.aborted) return
          m.dispose?.()
          m.approved = { ...approved, ...openApprovalData(approved.applicationData) }
          a.renderModal()
        }
      } catch (e) {
        if (!signal.aborted) idle(stop.signal.aborted ? null : errorText(e))
      } finally {
        signal.removeEventListener('abort', cancel)
        window.removeEventListener('pagehide', cancel)
      }
    }
    if (automatic) {
      automatic = false
      // Only the explicit choice on this approval authorizes this one attempt.
      // Never opt in to a third-party STUN service or retry on a redraw.
      queueMicrotask(() => {
        if (pane.isConnected && !signal.aborted) void run(new FormData())
      })
      return
    }
    pane.replaceChildren(
      form(
        run,
        error && warn(error),
        fine(
          sending
            ? 'Choose Receive directly on your new device first.'
            : 'Choose Send directly on your original device after approving.',
        ),
        fine('The connection service sees both devices’ network addresses.'),
        check('stun', 'Let Google help across networks. It sees my network address.'),
        submit(sending ? 'Send directly' : 'Receive directly', 'Wifi', 'secondary'),
      ),
    )
  }
  idle()
  return pane
}
function automaticChoice(checked) {
  return div(
    'autoReturn',
    check('automatic', 'Keep my devices in sync', { checked }),
    fine(
      'Encrypted updates wait up to 7 days for your other devices. You can turn this off in Devices.',
    ),
  )
}

// Older approvals and profiles without a service keep the manual option.
function deliveryChoice(service) {
  if (!service) return optionalRelay({ linked: true })
  return h(
    'fieldset',
    { class: 'deviceDelivery' },
    h('legend', null, 'Get updates on this device?'),
    p('Check this address against the one on your original device.'),
    h('bdi', { dir: 'ltr', class: 'selectable' }, service.origin),
    service.origin.startsWith('http:') &&
      fine('This local address works only on the same computer.'),
    fine(
      service.restricted
        ? 'Only people admitted to this service can download its history. They can see profiles, public posts, links and who messaged whom.'
        : 'Anyone with this address can download profiles, public posts, links and who messaged whom.',
    ),
    check('delivery', 'Use this service for messages and updates', {
      type: 'radio',
      value: 'connect',
      required: true,
    }),
    check('delivery', 'Keep this device offline for now', {
      type: 'radio',
      value: 'local',
      required: true,
    }),
    fine('You can change this in Settings → Chats and sharing → Shared relay.'),
  )
}
function deliverySettings(data, service, choicePanel) {
  if (service) {
    const choice = data.get('delivery')
    if (choice === 'local') return { address: '', restricted: false }
    if (choice !== 'connect') throw Error('Choose whether to use the service or stay offline.')
    return { address: service.origin, restricted: service.restricted }
  }
  if (!choicePanel.open) return { address: '', restricted: false }
  const address = data.get('relay').trim()
  if (address && !data.get('publish'))
    throw Error('Confirm the relay address on your original device.')
  if (!address && data.get('restricted'))
    throw Error('Enter the address of your invitation-only service.')
  return { address, restricted: !!data.get('restricted') }
}

// This runs before opening a profile. Keep pending private keys only in
// the active welcome dialog. The request QR contains public material only.
export function enrollment(a, m, newPassphrase) {
  const { pending, approved } = m,
    signal = a.signal
  const cancel = btn('Start over', () => a.restart(), 'text')
  if (!approved) {
    if (!m.comparing)
      return div(
        'stack pairStep',
        title('Link this device'),
        p(
          'On your original device, choose ',
          strong('Settings → Devices → Add device'),
          ' and scan this code.',
        ),
        showCode(
          pending.code,
          'Device request',
          signal,
          btn('Compare words', () => pairView(a, m, true), 'primary pairJump', 'ArrowRight'),
          m.local && qr(m.local.code, 'Device request'),
        ),
        until(pending.request),
        m.local &&
          fine('Show only your own device. This code can include a local network address.'),
        cancel,
      )
    if (m.wifi)
      return div(
        'stack pairStep',
        title('Receive approval'),
        directReturn(a, m, signal) ?? warn('Check your connection or use the code instead.'),
        wifiChoice(a, m),
        until(pending.request),
        cancel,
      )
    return div(
      'stack pairStep',
      title('Check both screens'),
      focusWords(m, signal, pending.print, 'Compare words'),
      p('If they match, approve on your original device. Then scan its code here.'),
      receive(
        signal,
        'approval',
        async (raw) => {
          if (raw.startsWith(nearbyPrefix)) {
            const approved = await acceptLocal(m, raw, signal)
            if (signal.aborted) return
            m.approved = { ...approved, ...openApprovalData(approved.applicationData) }
            a.renderModal()
            return
          }
          const approved = await traced('receiveApproval', () => inspectApproval(raw, pending))
          if (signal.aborted) return
          m.dispose?.()
          m.approved = { ...approved, ...openApprovalData(approved.applicationData) }
          a.renderModal()
        },
        { alternative: wifiChoice(a, m) },
      ),
      btn('Show my code again', () => pairView(a, m, false), 'text', 'ArrowLeft'),
      until(pending.request),
      cancel,
    )
  }
  const name = h('bdi', null, approved.net.people.get(approved.me.id).name)
  if (m.checked !== approved)
    return div(
      'stack pairStep',
      title('Is this your profile?'),
      p(strong(name), ' · Stop if the name or the new words differ.'),
      checkWords(a, m, approved, signal),
      until(pending.request),
      cancel,
    )
  const delivery = deliveryChoice(approved.service)
  const messages = !approved.service && mailChoice()
  return div(
    'stack pairStep',
    title('Finish linking'),
    p('Set up ', strong(name), ' on this device.'),
    form(
      async (d) => {
        if (signal.aborted || m.checked !== approved || m.approved !== approved)
          throw Error('Compare the words first.')
        const { address, restricted } = deliverySettings(d, approved.service, delivery)
        const session = await traced('install', () =>
          Session.install(
            approved,
            d.get('password'),
            address,
            signal,
            restricted,
            approved.automatic && inboxURL ? d.has('automatic') : undefined,
            messages ? d.has('mailDelivery') : undefined,
          ),
        )
        if (signal.aborted) return session.close()
        a.open(session)
        toast(
          automaticSync(session)
            ? 'Device linked. Sync is on.'
            : 'Device linked. For sync, see Settings → Devices.',
        )
      },
      devicePassphrase(newPassphrase),
      approved.automatic && inboxURL && automaticChoice(true),
      messages,
      delivery,
      submit('Finish linking', 'Check', 'primary', 'Linking device…'),
      checkAgain(a, m),
    ),
    until(pending.request),
    cancel,
  )
}

function oneDevice(a, d) {
  const s = a.s,
    slot = d.grant,
    here = slot === s.slot,
    original = slot === s.user
  const live = d.state === 'active',
    canShare = live && !s.frozen && !here
  const name = deviceName(s, slot)
  const report = here ? accessSummary(s.vault) : s.prefs.unlockReports.get(slot)
  const count = report?.methods.length
  return h(
    'section',
    { class: 'deviceItem', 'aria-label': name, 'data-current': here },
    div(
      'row',
      icon('MonitorSmartphone'),
      div(
        '',
        strong(name),
        fine(
          [
            here && 'This device',
            !here && !!s.prefs.labels.get(slot) && publicDeviceName(s, s.user, slot),
            original && 'Manages access',
            !original &&
              !here &&
              (d.state === 'conflict'
                ? 'Paused'
                : d.state === 'revoked'
                  ? 'Removed'
                  : 'Added ' + new Date(d.since).toLocaleDateString()),
          ]
            .filter(Boolean)
            .join(' · '),
        ),
        live &&
          fine(
            report
              ? (here ? '' : 'Last shared · ') +
                  (count
                    ? 'Passphrase + ' + count + (count === 1 ? ' other way' : ' other ways')
                    : report.mode === 'stay'
                      ? 'Passphrase'
                      : 'Passphrase only') +
                  (report.mode === 'stay' ? ' · Can stay signed in' : '')
              : 'Sign-in methods haven’t been shared yet',
          ),
      ),
    ),
    div(
      'row wrapRow',
      live &&
        btn(
          here ? 'Sign-in methods' : 'View sign-in methods',
          () => a.show('deviceAccess', { slot }),
          'secondary compact',
          'KeyRound',
          { 'aria-description': name },
        ),
      live &&
        here &&
        !s.frozen &&
        btn(
          'Compare this device',
          () => a.show('deviceWords', { owner: s.user, slot }),
          'text',
          'ShieldCheck',
        ),
      canShare &&
        btn('Send update', () => a.show('sendDevice', { slot }), 'secondary compact', 'Send', {
          'aria-description': name,
        }),
      s.primary &&
        !original &&
        !s.frozen &&
        d.state !== 'revoked' &&
        btn('Remove', () => a.show('removeDevice', { slot }), 'text danger', 'Trash2', {
          'aria-label': 'Remove ' + name,
        }),
    ),
  )
}
export function deviceAccess(a, m, signal) {
  const { s } = a
  const here = m.slot === s.slot
  const original = m.slot === s.user
  const device = s.net.devices.get(m.slot)
  if (!original && (device?.owner !== s.user || device.state !== 'active'))
    return stack(title('Device removed'), p('This device no longer has access.'))
  const report = here ? accessSummary(s.vault) : s.prefs.unlockReports.get(m.slot)
  const name = deviceName(s, m.slot)
  m.keep = () =>
    here ||
    a.dialog.querySelector('details[open]') ||
    (s.prefs.unlockReports.get(m.slot) === report && s.net.tip === m.tip)
  m.tip = s.net.tip
  const remote = !here && s.primary && !s.frozen && !s.demo
  const requests = here
    ? []
    : [...lockStatus(s.net).requests].filter(([, r]) => r.owner === s.user && r.slot === m.slot)
  const received = new Set(report?.requests)
  const waiting = requests.some(([id]) => !received.has(id))
  const requested = new Set(requests.map(([, r]) => r.method).filter(Boolean))
  return stack(
    title(name),
    fine(
      [
        here && 'This device',
        name !== publicDeviceName(s, s.user, m.slot) && publicDeviceName(s, s.user, m.slot),
        original && 'Manages access',
      ]
        .filter(Boolean)
        .join(' · ') || 'Linked device',
    ),
    !!requests.length &&
      (waiting
        ? warn(
            'Lock or removal requested. No private update from this device has included all the requests yet.',
          )
        : note(
            'A private update from this device included the request. This can’t prove that it locked.',
          )),
    !here &&
      (report
        ? note(
            'Last shared on ' +
              new Date(report.received).toLocaleString(undefined, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }) +
              '. Settings may have changed.',
          )
        : note(
            'No sign-in update from this device yet. Turn on sync on both devices or send a private update from that one.',
          )),
    !here && !s.frozen && btn('Sync my devices', () => a.show('deviceSync'), 'text', 'RefreshCw'),
    div(
      'unlockMethod',
      strong('Passphrase'),
      here && fine('Changes apply to this browser only.'),
      here && !s.frozen && btn('Change passphrase', () => a.show('changePassphrase'), 'text'),
    ),
    report?.methods.map((method, i) =>
      methodSummary(
        method,
        here && !s.frozen
          ? [
              testUnlock(a, quickMethods(s.vault)[i], signal),
              btn(
                'Remove this method',
                () => a.show('unlockSettings', { removing: quickMethods(s.vault)[i] }),
                'text danger',
              ),
            ]
          : remote &&
              method.removal &&
              (requested.has(method.removal)
                ? fine('Removal requested. Get a new private update to check.')
                : btn(
                    'Remove this method',
                    () => a.show('lockAction', { op: 'remote', slot: m.slot, method }),
                    'text danger',
                  )),
      ),
    ),
    report && !report.methods.length && fine('No quick unlock methods set up.'),
    report && fine('Automatic lock · ' + lockLabel(report.mode, report.minutes)),
    here &&
      !s.frozen &&
      btn(
        s.vault.passkey ? 'Manage quick unlock' : 'Remember this device',
        () => a.show('unlockSettings'),
        'secondary',
        'Fingerprint',
      ),
    here &&
      !s.frozen &&
      btn('Change automatic lock', () => a.show('unlockSettings', { timer: true }), 'text', 'Lock'),
    here && btn('Lock this device', lockAll, 'text', 'Lock'),
    remote &&
      btn(
        'Request a lock',
        () => a.show('lockAction', { op: 'remote', slot: m.slot }),
        'secondary',
        'Lock',
      ),
    !s.demo &&
      !s.frozen &&
      btn(
        'Who can lock this device?',
        () => a.show('lockHelpers', { slot: m.slot }),
        'text',
        'Users',
      ),
    !here &&
      !s.frozen &&
      btn('Receive private update', () => a.show('receiveDevice'), 'text', 'FileUp'),
    !s.frozen &&
      h(
        'details',
        { class: 'localSetup' },
        h('summary', null, 'Rename device'),
        fine(
          'Only your devices see this name. Others see “' +
            publicDeviceName(s, s.user, m.slot) +
            '”.',
        ),
        form(
          async (d) => {
            const label = d.get('deviceLabel').trim()
            if (!label || invalidLabel(label) || label.length > 48)
              throw Error('Choose a short name for this device.')
            distinctName(s, m.slot, label)
            await s.changePreferences((p) => p.labels.set(m.slot, label))
            if (a.modal === m) a.back()
          },
          label(
            'Private device name',
            input('deviceLabel', 'For example, home laptop', {
              value: s.prefs.labels.get(m.slot) || '',
              required: true,
              maxlength: 48,
            }),
          ),
          submit('Save name', 'Check'),
        ),
      ),
    !here &&
      s.primary &&
      !s.frozen &&
      btn(
        'Remove this device',
        () => a.show('removeDevice', { slot: m.slot }),
        'text danger',
        'Trash2',
      ),
    !here && !s.primary && fine('Use the original device to remove a linked device.'),
  )
}
export function devices(a) {
  const s = a.s
  const rows = devicesFor(s.net, s.user)
  const present = rows.filter((d) => d.state !== 'revoked')
  const removed = rows.filter((d) => d.state === 'revoked')
  const original = { grant: s.user, state: 'active' }
  const available = [original, ...present]
  const current = available.find((d) => d.grant === s.slot)
  return stack(
    title('Devices'),
    btn('Lost a device?', () => a.show('lostDevice', { id: s.user }), 'text', 'Smartphone'),
    s.restoring
      ? btn('Finish restoring', () => a.show('recovery'), 'secondary', 'History')
      : s.frozen
        ? warn('Access is paused on this device. Check your original device.')
        : null,
    !s.frozen &&
      div(
        'row wrapRow',
        s.primary &&
          (present.length < maxDevices
            ? btn('Add device', () => a.show('addDevice'), 'primary', 'Plus')
            : note('Remove a device before adding another.')),
        (hasOtherDevice(s) || syncEnabled(s.prefs) || automaticSync(s)) &&
          btn('Sync my devices', () => a.show('deviceSync'), 'secondary', 'RefreshCw'),
      ),
    !s.frozen &&
      hasOtherDevice(s) &&
      (automaticSync(s)
        ? fine('Automatic sync is on here.')
        : syncEnabled(s.prefs) &&
          fine('Device sync is on here. Both devices need to be open and unlocked.')),
    div(
      'deviceList',
      current && oneDevice(a, current),
      available.filter((d) => d !== current).map((d) => oneDevice(a, d)),
    ),
    present.length > 0 &&
      !s.frozen &&
      btn('Receive private update', () => a.show('receiveDevice'), 'secondary', 'FileUp'),
    removed.length > 0 &&
      h(
        'details',
        { class: 'localSetup' },
        h('summary', null, 'Removed devices'),
        removed.map((d) => oneDevice(a, d)),
      ),
    link('guide.html#devices', 'How devices and recovery work'),
  )
}
const historyChoice = () =>
  check('history', 'Include older messages and restricted items I can read.', { checked: true })
const invalidLabel = (value) => /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)
export function addDevice(a, m, signal) {
  const { s } = a
  if (!s.primary || s.frozen)
    return stack(title('Add device'), warn('Use your original device to add another.'))
  if (m.grant) {
    const active = () => s.net.devices.get(m.grant)?.state === 'active'
    const current = () => !s.frozen && active() && m.invite.request.until > Date.now()
    const remove = btn(
      'Remove unfinished device',
      () => a.show('removeDevice', { slot: m.grant, setup: true }),
      'text danger',
      'Trash2',
    )
    if (!current())
      return stack(
        title('Approval unavailable'),
        warn(
          active()
            ? 'This request expired. The device still has access. Remove it here if you didn’t finish.'
            : 'This device no longer has access.',
        ),
        active() && remove,
        btn('Back to devices', () => a.back(), 'secondary'),
      )
    const checkStatus = () => {
      if (!current() && !signal.aborted) a.renderModal()
    }
    const watch = s.subscribe(checkStatus)
    const expiry = setTimeout(checkStatus, m.invite.request.until - Date.now() + 10)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(expiry)
        watch()
      },
      { once: true },
    )
    if (!m.sent)
      return stack(
        title('Device approved'),
        warn(
          'This device has permission, but its transfer isn’t ready. Remove the device if you don’t finish.',
        ),
        m.problem && p(m.problem),
        btn(
          'Try without older messages and restricted items',
          async () => {
            m.sent = await s.privateUpdate(m.grant, {
              request: m.invite.code,
              history: false,
              service: m.service,
            })
            if (!signal.aborted) a.renderModal()
          },
          'secondary',
          'RefreshCw',
        ),
        remove,
      )
    const unfinished = fine('The new device already has permission. Remove it if you don’t finish.')
    if (!m.comparing) {
      const automatic = m.sendOnce && canReturn()
      delete m.sendOnce
      if (automatic) m.wifi = true
      if (m.wifi)
        return div(
          'stack pairStep',
          title('Send approval'),
          directReturn(a, m, signal, automatic) ??
            warn('Check your connection or use the code instead.'),
          wifiChoice(a, m),
          until(m.invite.request),
          unfinished,
          remove,
        )
      const intro = m.nearbyOffer && localApproval(a, m, signal)
      const code = showCode(m.sent.file, 'Approval', signal, null, intro || undefined)
      const scan = intro || code.querySelector(':scope > .qrChoice, :scope > canvas')
      return div(
        'stack pairStep',
        title('Open this approval'),
        scan
          ? p('On your new device, choose ', strong('Scan approval'), ' and point it here.')
          : p('Send this file to your new device. Choose “Open a file or paste approval” there.'),
        code,
        wifiChoice(a, m),
        btn('Compare new words', () => pairView(a, m, true), 'secondary pairJump', 'ArrowRight'),
        until(m.invite.request),
        unfinished,
        remove,
      )
    }
    return div(
      'stack pairStep',
      title('Check the new words'),
      m.received && note('Approval received.'),
      focusWords(m, signal, m.sent.print, 'Compare new words'),
      p('If they match, finish linking on the new device.'),
      m.service
        ? note(
            'On your new device, check that the service address is ',
            h('bdi', { dir: 'ltr' }, m.service.origin),
            ' before connecting.',
          )
        : !s.browser && note('For automatic updates, enter ' + s.base + ' on the new device.'),
      btn('Done', () => a.back(), 'primary', 'Check'),
      btn('Show approval again', () => pairView(a, m, false), 'text', 'ArrowLeft'),
      until(m.invite.request),
      unfinished,
      remove,
    )
  }
  if (!m.invite)
    return stack(
      title('Add device'),
      p(
        'On your other device, open 302.social and choose ',
        strong('I have a profile → Link this device'),
        '. Scan its request here.',
      ),
      warn('Only scan your own device.'),
      receive(
        signal,
        'device request',
        async (raw) => {
          const remote = raw.startsWith(nearbyPrefix)
            ? await readNearby(raw, { purpose: 'approve' })
            : null
          const invite = remote?.peer ?? (await traced('scan', () => inspectDevice(raw)))
          if (signal.aborted) return
          if (remote) m.nearbyOffer = { remote, raw }
          m.invite = invite
          a.renderModal()
        },
        { scan: true, limit: 2200 },
      ),
      s.canJoinInvitation &&
        div(
          'joinFirst',
          btn('I have a group invitation', () => a.show('openInvitation'), 'text'),
          fine('Use it before adding a device. It won’t work afterward.'),
        ),
    )
  const { invite } = m
  if (m.checked !== invite)
    return div(
      'stack pairStep',
      title('Check both screens'),
      p('Tap ', strong('Compare words'), ' on your new device. Stop if anything differs.'),
      checkWords(a, m, invite, signal),
      until(invite.request),
    )
  const offer = s.serviceOffer
  const suggestSync = canOfferInbox(s) && !automaticSync(s)
  const confirm = confirmDevice(s, 'Your current passphrase')
  return div(
    'stack pairStep',
    title('Approve this device?'),
    p('It can post and message as you. Only add a device you control.'),
    form(
      async (d) => {
        if (signal.aborted || m.checked !== invite || m.invite !== invite)
          throw Error('Compare the words first.')
        const label = d.get('label').trim()
        if (!label || invalidLabel(label)) throw Error('Choose a short name for this device.')
        try {
          distinctName(s, null, label)
          m.service = d.get('includeService') ? offer : null
          m.grant = await traced('grant', () =>
            s.grant(
              m.invite,
              label,
              confirm.read(d),
              signal,
              suggestSync ? d.has('automatic') : undefined,
            ),
          )
          if (!signal.aborted)
            m.sent = await s.privateUpdate(m.grant, {
              request: m.invite.code,
              service: m.service,
              history: !!d.get('history'),
            })
          m.sendOnce = !!m.sent && !!d.get('sendOnce')
        } catch (e) {
          m.grant ??= devicesFor(s.net, s.user).find(
            (d) =>
              d.key === m.invite.request.key &&
              d.box === m.invite.request.box &&
              d.state === 'active',
          )?.grant
          if (!m.grant) throw e
          m.problem = errorText(e)
        }
        if (a.modal === m) a.renderModal()
        else if (!s.closed)
          toast('Device approved. Remove it under Settings → Devices if you didn’t finish.')
      },
      label(
        'Private device name',
        input('label', 'For example, my laptop', { maxlength: 48, required: true }),
      ),
      historyChoice(),
      suggestSync && automaticChoice(!s.prefs.transport.has('inbox')),
      automaticSync(s) &&
        fine('Automatic sync is on. Encrypted updates can wait up to 7 days for this device.'),
      canReturn() &&
        div(
          'autoReturn',
          check('sendOnce', 'Send approval automatically online'),
          fine(
            'On the new device, choose Connect online → Receive directly first. The connection service sees both network addresses.',
          ),
        ),
      offer &&
        check(
          'includeService',
          h(
            'span',
            { class: 'serviceOffer' },
            'Include the service address ',
            h('bdi', { dir: 'ltr' }, offer.origin),
            ' in the approval.',
          ),
          { checked: true },
        ),
      fine(
        'This device gets your drafts and settings. Others can see you added it, but its name stays private.',
      ),
      confirm.fields,
      submit('Approve my device', 'ShieldCheck', 'primary', 'Approving device…'),
      checkAgain(a, m),
    ),
    until(invite.request),
  )
}
export function sendDevice(a, m, signal) {
  if (m.sent)
    return stack(
      title('Update ready'),
      p(
        'On ',
        strong(deviceName(a.s, m.slot)),
        ', open Settings → Devices → Receive private update.',
      ),
      showCode(m.sent.file, 'Private update', signal),
      fine('Only that device can open this update. Send one back to get its changes here.'),
      btn('Done', () => a.back(), 'primary', 'Check'),
    )
  return stack(
    title('Send to ' + deviceName(a.s, m.slot)),
    p(
      'Copy this profile’s public history and private settings, including saved posts, follows and drafts. Only the selected device can open it.',
    ),
    form(
      async (d) => {
        m.sent = await a.s.privateUpdate(m.slot, { history: !!d.get('history') })
        if (a.modal === m) a.renderModal()
      },
      historyChoice(),
      submit('Prepare update', 'Lock'),
    ),
  )
}
export function receiveDevice(a, m, signal) {
  if (m.result)
    return stack(
      title('Devices synced'),
      note(
        'Received from ' +
          deviceName(a.s, m.result.from) +
          '. ' +
          (m.result.count ? m.result.count + ' changes saved.' : 'Already up to date.'),
      ),
      btn(
        'Send my changes back',
        () => a.show('sendDevice', { slot: m.result.from }),
        'primary',
        'Send',
      ),
      btn('Done', () => a.back(), 'text'),
    )
  return stack(
    title('Receive private update'),
    p('On your other device, choose Send update beside ', strong(deviceName(a.s, a.s.slot)), '.'),
    receive(signal, 'private update', async (raw) => {
      m.result = await a.s.acceptPrivate(raw)
      if (!signal.aborted) a.renderModal()
    }),
  )
}
export function removeDevice(a, m, signal) {
  const s = a.s
  const confirm = confirmDevice(s)
  if (m.done)
    return stack(
      title('Device removed'),
      note(
        automaticSync(s)
          ? 'Sync will try to tell the removed device to lock. Share the removal with your contacts so they stop sending to it. Earlier copies may remain.'
          : s.browser
            ? 'Send the new public history to your contacts and other devices. They can enforce the removal once they receive it.'
            : 'Your service has the change. Other people will stop sending to this device when they get the update. Copies already on it can’t be erased here.',
      ),
      s.browser && btn('Exchange updates', () => a.show('transfer'), 'primary', 'RefreshCw'),
      btn(
        'Done',
        () => {
          a.back()
          if (m.setup && a.modal?.kind === 'addDevice') a.back()
        },
        'text',
      ),
    )
  return stack(
    title('Remove ' + deviceName(s, m.slot) + '?'),
    s.prefs.labels.has(m.slot) && fine(publicDeviceName(s, s.user, m.slot)),
    warn(
      'This stops future access when others receive the change. It can’t erase messages or copies already on that device.',
    ),
    p(
      'Only changes you already have here will be kept. Sync first if you still have the other device and trust it.',
    ),
    form(
      async (d) => {
        await s.revoke(m.slot, confirm.read(d), signal)
        m.done = true
        if (a.modal === m) a.renderModal()
      },
      confirm.fields,
      submit('Remove device', 'Trash2', 'secondary danger', 'Removing…'),
    ),
    btn('Cancel', () => a.back(), 'text'),
  )
}
