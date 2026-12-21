// SPDX-License-Identifier: AGPL-3.0-only
import { startPairing, inspectDevice, inspectApproval, maxDeviceFile } from '../protocol/pairing.js'
import { devicesFor, maxDevices } from '../protocol/devices.js'
import { Session } from './session.js'
import { comparison } from './compare.js'
import { shareTextFile } from './carrier.js'
import { camera, qr } from './qr.js'
import {
  h,
  div,
  stack,
  title,
  sub,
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
  note,
  icon,
  link,
} from './dom.js'

const until = (request) =>
  fine('Use by ' + new Date(request.until).toLocaleTimeString() + '. Keep both screens open.')
function showCode(code, what) {
  const fileName = '302-' + what.toLowerCase().replaceAll(' ', '-') + '.302device'
  return div(
    'exchange stack',
    code.length <= 2200
      ? qr(code, what)
      : fine('This update is too big for one QR code. Send the file or copy it.'),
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
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'Select text manually'),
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
  if (scan) scanner.append(camera(signal, read))
  else
    scanner.append(
      btn(
        'Scan ' + what,
        () => scanner.replaceChildren(camera(signal, read)),
        'secondary',
        'ScanQrCode',
      ),
    )
  return div(
    'stack deviceInput',
    scanner,
    fileButton('Open ' + what + ' file', '.302device,.txt,text/plain', async (file) => {
      if (file.size > limit) throw Error('Choose the smaller ' + what + ' file.')
      await read(await file.text())
    }),
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'Paste ' + what),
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
  const ok = check(
    'matches',
    'I compared all eight words or all five code groups on my two screens. They match.',
    { required: true },
  )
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
  const pending = await startPairing()
  if (signal.aborted) return
  m.pending = pending
  a.renderModal()
}
// This runs before opening a profile. Keep pending private keys only in
// the active welcome dialog. The request QR contains public material only.
export function enrollment(a, m, newPassphrase) {
  const { pending, approved } = m,
    signal = a.signal
  const cancel = btn('Start over', () => a.restart(), 'text')
  if (!approved)
    return stack(
      title('Link this device'),
      p(
        'On your original device, open ',
        strong('Settings → Devices → Add device'),
        '. Scan this code there.',
      ),
      until(pending.request),
      showCode(pending.code, 'Device request'),
      comparison(pending.print, (m.words ??= {}), signal),
      sub('Get your approval'),
      p('After you compare the words, your original device will make an approval. Open it here.'),
      receive(signal, 'approval', async (raw) => {
        const approved = await inspectApproval(raw, pending)
        if (signal.aborted) return
        m.approved = approved
        a.renderModal()
      }),
      cancel,
    )
  const finish = submit('Finish linking', 'Check')
  return stack(
    title('Is this your profile?'),
    note(approved.net.people.get(approved.me.id).name),
    p(
      'Check this second set of words against the approval on your original device. Stop if anything differs.',
    ),
    until(pending.request),
    form(
      async (d) => {
        if (!d.get('matches')) throw Error('Compare the words first.')
        const address = d.get('relay').trim()
        if (address && !d.get('publish'))
          throw Error('Confirm the relay address on your original device.')
        const session = await Session.install(approved, d.get('password'), address)
        if (signal.aborted) return session.close()
        a.open(session)
        toast('Device linked. You can sync again in Settings → Devices.')
      },
      compareStep(m, signal, approved.print, finish),
      newPassphrase('password', 'Passphrase for this device'),
      fine('This unlocks this browser. Your original device keeps its own passphrase and keys.'),
      h(
        'details',
        { class: 'localSetup' },
        h('summary', null, 'Using a shared relay?'),
        p(
          'If your original profile uses a relay, enter the same address here for automatic public updates. Otherwise leave this blank.',
        ),
        label(
          'Relay address',
          input('relay', 'https://relay.example.org', { type: 'url', autocomplete: 'off' }),
        ),
        check(
          'publish',
          'I checked this address in Settings. Anyone can read public history and message addresses on this relay.',
        ),
      ),
      finish,
    ),
    cancel,
  )
}

export function deviceName(s, slot) {
  return (
    s.prefs.labels.get(slot) || (slot === s.user ? 'Original device' : 'Device ' + slot.slice(0, 6))
  )
}
function oneDevice(a, d) {
  const s = a.s,
    slot = d.grant,
    here = slot === s.slot,
    original = slot === s.user
  const live = d.state === 'active',
    canShare = live && !s.frozen && !here
  return div(
    'deviceItem',
    div(
      'row',
      icon(original ? 'MonitorSmartphone' : 'Smartphone'),
      div(
        '',
        strong(deviceName(s, slot)),
        fine(
          [
            here && 'This device',
            original && 'Manages access',
            !original &&
              (d.state === 'conflict'
                ? 'Paused'
                : d.state === 'revoked'
                  ? 'Removed'
                  : 'Added ' + new Date(d.since).toLocaleDateString()),
            slot.slice(0, 8),
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      ),
    ),
    div(
      'row wrapRow',
      canShare &&
        btn('Send update', () => a.show('sendDevice', { slot }), 'secondary compact', 'Send'),
      s.primary &&
        !original &&
        !s.frozen &&
        d.state !== 'revoked' &&
        btn('Remove', () => a.show('removeDevice', { slot }), 'text danger', 'Trash2'),
    ),
  )
}
export function devices(a) {
  const s = a.s
  const rows = devicesFor(s.net, s.user)
  const present = rows.filter((d) => d.state !== 'revoked')
  const removed = rows.filter((d) => d.state === 'revoked')
  return stack(
    title('Devices'),
    s.restoring
      ? btn('Finish restoring', () => a.show('recovery'), 'secondary', 'History')
      : s.frozen
        ? warn('Access is paused on this device. Check your original device.')
        : p(
            s.primary
              ? 'Use your profile on more than one device. Each gets its own keys and passphrase.'
              : 'You can post, link up and talk here. Use your original device to edit your profile, block people or manage access.',
          ),
    s.primary &&
      !s.frozen &&
      (present.length < maxDevices
        ? btn('Add device', () => a.show('addDevice'), 'primary', 'Plus')
        : note('Remove a device before adding another.')),
    div(
      'deviceList',
      oneDevice(a, { grant: s.user, state: 'active' }),
      present.map((d) => oneDevice(a, d)),
    ),
    present.length > 0 &&
      !s.frozen && [
        sub('Sync changes'),
        p(
          'Send an encrypted update from one device and open it on the other. Send one back to sync both ways.',
        ),
        btn('Receive private update', () => a.show('receiveDevice'), 'secondary', 'FileUp'),
        fine(
          'Private updates carry bookmarks, follows, mutes, hidden posts, drafts, reading progress, languages and public history. Each device keeps its own network settings.',
        ),
      ],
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
  if (m.sent)
    return stack(
      title('Open this approval on your new device'),
      until(m.invite.request),
      p(
        'Transfer this file to your new device. Check that these new words match there before finishing.',
      ),
      comparison(m.sent.print, (m.words ??= {}), signal),
      showCode(m.sent.file, 'Approval'),
      !s.browser && note('For automatic updates, enter ' + s.base + ' on the new device.'),
      fine(
        'Already authorized. If you don’t finish linking, remove this device from Settings → Devices.',
      ),
      btn('Done', () => a.back(), 'primary', 'Check'),
    )
  if (!m.invite)
    return stack(
      title('Add device'),
      p(
        'On your other device, open 302.social and choose ',
        strong('I have a profile → Link this device'),
        '. Scan its request here.',
      ),
      warn('Only scan a screen you own. Use Link up to meet a friend.'),
      receive(
        signal,
        'device request',
        async (raw) => {
          const invite = await inspectDevice(raw)
          if (signal.aborted) return
          m.invite = invite
          a.renderModal()
        },
        { scan: true, limit: 2048 },
      ),
    )
  const approve = submit('Approve my device', 'ShieldCheck')
  return stack(
    title('Check both screens'),
    until(m.invite.request),
    p(
      'This device will be able to post and message as you. Only approve it if the words match on your own new screen.',
    ),
    form(
      async (d) => {
        if (!d.get('matches')) throw Error('Compare the words first.')
        const label = d.get('label').trim()
        if (!label || invalidLabel(label)) throw Error('Choose a short name for this device.')
        m.grant ??= await s.grant(m.invite, label)
        m.sent = await s.privateUpdate(m.grant, {
          request: m.invite.code,
          history: !!d.get('history'),
        })
        if (a.modal === m) a.renderModal()
      },
      compareStep(m, signal, m.invite.print, approve),
      label(
        'Private device name',
        input('label', 'For example, my laptop', { maxlength: 48, required: true }),
      ),
      historyChoice(),
      fine(
        'Follows, bookmarks and drafts travel privately. Device keys and the fact that you added a device are public. Your original signing key stays here.',
      ),
      approve,
    ),
  )
}
export function sendDevice(a, m) {
  if (m.sent)
    return stack(
      title('Update ready'),
      p(
        'On ',
        strong(deviceName(a.s, m.slot)),
        ', open Settings → Devices → Receive private update.',
      ),
      showCode(m.sent.file, 'Private update'),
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
export function removeDevice(a, m) {
  const s = a.s
  if (m.done)
    return stack(
      title('Device removed'),
      note(
        'Send the new public history to your contacts and other devices. They can enforce the removal once they receive it.',
      ),
      s.browser && btn('Exchange updates', () => a.show('transfer'), 'primary', 'RefreshCw'),
      btn('Done', () => a.back(), 'text'),
    )
  return stack(
    title('Remove ' + deviceName(s, m.slot) + '?'),
    warn(
      'This stops future access when others receive the change. It can’t erase messages or copies already on that device.',
    ),
    p(
      'Only changes you already have here will be kept. Sync first if you still have the other device and trust it.',
    ),
    btn(
      'Remove device',
      async () => {
        await s.revoke(m.slot)
        m.done = true
        if (a.modal === m) a.renderModal()
      },
      'secondary danger',
      'Trash2',
    ),
    btn('Cancel', () => a.back(), 'text'),
  )
}
