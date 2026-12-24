// SPDX-License-Identifier: AGPL-3.0-only
import { deviceName, publicDeviceName, distinctName } from './device-names.js'
import { trace, traced } from './diagnostics.js'
import { syncEnabled, hasOtherDevice } from './device-sync.js'
import { startPairing, inspectDevice, inspectApproval, maxDeviceFile } from '../protocol/pairing.js'
import { devicesFor, maxDevices } from '../protocol/devices.js'
import { lockStatus } from '../protocol/locks.js'
import { receiveApproval, sendApproval } from '../protocol/device-return.js'
import { service, stun } from './live.js'
import { Session } from './session.js'
import { methodSummary, testUnlock, confirmDevice } from './unlock-settings.js'
import { accessSummary, quickMethods } from './access-methods.js'
import { lockLabel } from './session-lock.js'
import { lockAll } from './store.js'
import { openApprovalData } from './device-state.js'
import { comparison } from './compare.js'
import { shareTextFile } from './carrier.js'
import { camera } from './qr.js'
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
function showCode(code, what, signal) {
  const fileName = '302-' + what.toLowerCase().replaceAll(' ', '-') + '.302device'
  return div(
    'exchange stack',
    updateQr(signal, code, what),
    h(
      'details',
      { class: 'localSetup' },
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
  )
}
function receive(signal, what, apply, { scan = false, limit = maxDeviceFile } = {}) {
  let active = false
  const read = async (value) => {
    if (signal.aborted || active) return
    active = true
    try {
      if (value.length > limit) throw Error('This file is too big for a ' + what + '.')
      await apply(value.trim())
    } finally {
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
    scanner,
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
function compareStep(m, signal, print, button) {
  const ok = check('wordsMatch', 'All eight words or five code groups match on both screens.', {
    required: true,
  })
  const words = comparison(print, (m.words ??= {}), signal, {
    ready: (ready) => {
      button.disabled = !ready
      ok.querySelector('input').checked = false
    },
  })
  return [words, ok]
}
export async function newDevice(a, m) {
  const signal = a.signal
  const pending = await traced('request', () => startPairing())
  if (signal.aborted) return
  m.pending = pending
  a.renderModal()
}

function wordJump(words, label) {
  words.tabIndex = -1
  words.setAttribute('role', 'group')
  words.setAttribute('aria-label', label)
  return btn(
    label,
    () => {
      trace('compare')
      words.focus({ preventScroll: true })
      words.scrollIntoView({ block: 'start' })
    },
    'secondary pairJump',
    'ArrowDown',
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
          if (!signal.aborted)
            pane.replaceChildren(
              note('Approval received. Compare the new words, then finish on your other screen.'),
            )
        } else {
          const approved = await traced('receiveApproval', () =>
            receiveApproval(m.pending, options),
          )
          if (signal.aborted || stop.signal.aborted) return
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
            : 'Prefer one scan? Receive the approval over Wi-Fi.',
        ),
        fine('Sloppy helps connect your devices and sees their network addresses.'),
        check('stun', 'Let Google help across networks. It sees my network address.'),
        submit(sending ? 'Send directly' : 'Receive directly', 'Wifi', 'secondary'),
      ),
    )
  }
  idle()
  return pane
}
// Older approvals and profiles without a service keep the manual option.
function deliveryChoice(service) {
  if (!service)
    return h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'Using a shared relay?'),
      p(
        'If you use a shared service, enter the address from your original device. Otherwise leave this blank.',
      ),
      label(
        'Relay address',
        input('relay', 'https://relay.example.org', { type: 'url', autocomplete: 'off' }),
      ),
      check('restricted', 'My relay is invitation-only. Sign in with this linked device.'),
      check(
        'publish',
        'I checked this address in Settings. Anyone with relay access can see profiles, public posts, links and who messaged whom.',
      ),
    )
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
function deliverySettings(data, service) {
  if (service) {
    const choice = data.get('delivery')
    if (choice === 'local') return { address: '', restricted: false }
    if (choice !== 'connect') throw Error('Choose whether to use the service or stay offline.')
    return { address: service.origin, restricted: service.restricted }
  }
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
    const words = comparison(pending.print, (m.words ??= {}), signal)
    return stack(
      title('Link this device'),
      p(
        'On your original device, choose ',
        strong('Settings → Devices → Add device'),
        ' and scan this code.',
      ),
      wordJump(words, 'Compare words'),
      showCode(pending.code, 'Device request', signal),
      until(pending.request),
      words,
      p('If the words match, approve this device on the original screen. Then scan its code here.'),
      receive(signal, 'approval', async (raw) => {
        const approved = await traced('receiveApproval', () => inspectApproval(raw, pending))
        if (signal.aborted) return
        m.approved = { ...approved, ...openApprovalData(approved.applicationData) }
        a.renderModal()
      }),
      directReturn(a, m, signal),
      cancel,
    )
  }
  const finish = submit('Finish linking', 'Check', 'primary', 'Linking device…')
  return stack(
    title('Is this your profile?'),
    note(approved.net.people.get(approved.me.id).name),
    p('Compare the new words with your original device. Stop if anything differs.'),
    until(pending.request),
    form(
      async (d) => {
        if (!d.get('wordsMatch')) throw Error('Compare the words first.')
        const { address, restricted } = deliverySettings(d, approved.service)
        const session = await traced('install', () =>
          Session.install(approved, d.get('password'), address, signal, restricted),
        )
        if (signal.aborted) return session.close()
        a.open(session)
        toast('Device linked. You can sync again in Settings → Devices.')
      },
      compareStep(m, signal, approved.print, finish),
      devicePassphrase(newPassphrase),
      deliveryChoice(approved.service),
      finish,
    ),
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
    { class: 'deviceItem', 'aria-label': name },
    div(
      'row',
      icon('MonitorSmartphone'),
      div(
        '',
        strong(name),
        fine(
          [
            here && 'This device',
            !!s.prefs.labels.get(slot) && publicDeviceName(s, s.user, slot),
            original && 'Manages access',
            !original &&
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
          'Sign-in methods',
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
  return stack(
    title('Devices'),
    btn('Lost a device?', () => a.show('lostDevice', { id: s.user }), 'text', 'Smartphone'),
    s.restoring
      ? btn('Finish restoring', () => a.show('recovery'), 'secondary', 'History')
      : s.frozen
        ? warn('Access is paused on this device. Check your original device.')
        : !s.primary && fine('Use your original device to edit your profile or manage access.'),
    !s.frozen &&
      div(
        'row wrapRow',
        s.primary &&
          (present.length < maxDevices
            ? btn('Add device', () => a.show('addDevice'), 'primary', 'Plus')
            : note('Remove a device before adding another.')),
        (hasOtherDevice(s) || syncEnabled(s.prefs)) &&
          btn('Sync my devices', () => a.show('deviceSync'), 'secondary', 'RefreshCw'),
      ),
    !s.frozen &&
      hasOtherDevice(s) &&
      syncEnabled(s.prefs) &&
      fine('Device sync is on here. Both devices need to be open and unlocked.'),
    div(
      'deviceList',
      oneDevice(a, { grant: s.user, state: 'active' }),
      present.map((d) => oneDevice(a, d)),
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
  check('history', 'Include older encrypted conversations I can open.', { checked: true })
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
          'Try without older messages',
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
    const words = comparison(m.sent.print, (m.words ??= {}), signal)
    const automatic = m.sendOnce && canReturn()
    delete m.sendOnce
    const direct = directReturn(a, m, signal, automatic)
    const code = showCode(m.sent.file, 'Approval', signal)
    return stack(
      title('Open this approval'),
      !automatic && wordJump(words, 'Compare new words'),
      automatic
        ? direct
        : [
            p(
              code.querySelector('.qrChoice, canvas')
                ? 'On your new device, choose Scan approval. Keep the camera pointed here until the new words appear.'
                : 'This approval is too large to scan. Use a direct transfer or send the file.',
            ),
            code,
            direct,
          ],
      automatic && wordJump(words, 'Compare new words'),
      until(m.invite.request),
      words,
      fine(
        'The new device already has permission. If you don’t finish, remove it here or in Settings → Devices.',
      ),
      automatic &&
        h(
          'details',
          { class: 'localSetup' },
          h('summary', null, 'Scan or send a file instead'),
          code,
        ),
      m.service
        ? note(
            'On your new device, check that the service address is ',
            h('bdi', { dir: 'ltr' }, m.service.origin),
            ' before connecting.',
          )
        : !s.browser && note('For automatic updates, enter ' + s.base + ' on the new device.'),
      btn('Done', () => a.back(), 'primary', 'Check'),
      remove,
    )
  }
  if (!m.invite)
    return stack(
      title('Add device'),
      s.canJoinInvitation &&
        div(
          'joinFirst',
          fine('Use a group invitation before adding a device. It won’t work afterward.'),
          btn('I have a group invitation', () => a.show('openInvitation'), 'text'),
        ),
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
          const invite = await traced('scan', () => inspectDevice(raw))
          if (signal.aborted) return
          m.invite = invite
          a.renderModal()
        },
        { scan: true, limit: 2048 },
      ),
    )
  const offer = s.serviceOffer
  const approve = submit('Approve my device', 'ShieldCheck', 'primary', 'Approving device…')
  const confirm = confirmDevice(s)
  return stack(
    title('Check both screens'),
    until(m.invite.request),
    p('Tap Compare words on your new device. It will be able to post and message as you.'),
    form(
      async (d) => {
        if (!d.get('wordsMatch')) throw Error('Compare the words first.')
        const label = d.get('label').trim()
        if (!label || invalidLabel(label)) throw Error('Choose a short name for this device.')
        try {
          distinctName(s, null, label)
          m.service = d.get('includeService') ? offer : null
          m.grant = await traced('grant', () => s.grant(m.invite, label, confirm.read(d), signal))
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
      compareStep(m, signal, m.invite.print, approve),
      label(
        'Private device name',
        input('label', 'For example, my laptop', { maxlength: 48, required: true }),
      ),
      historyChoice(),
      canReturn() &&
        div(
          'autoReturn',
          check('sendOnce', 'Send approval automatically over Wi-Fi'),
          fine(
            'Choose Receive directly on the new device first. Sloppy sees both network addresses.',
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
      fine('Private settings and drafts go to this device. Adding it is public.'),
      confirm.fields,
      approve,
    ),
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
        s.browser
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
