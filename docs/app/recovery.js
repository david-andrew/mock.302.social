// SPDX-License-Identifier: AGPL-3.0-only

import { canSign, compareCopies, signingHead } from '../protocol/devices.js'
import { maxBundleBytes } from '../protocol/codec.js'
import { readBackup, maxBackupBytes, unlock } from './vault.js'
import { openSnapshot } from './local.js'
import { personal, privateChanges } from './device-state.js'
import { rememberBackup } from './storage.js'
import { updateCamera } from './qr-series.js'
import {
  h,
  stack,
  p,
  strong,
  fine,
  title,
  note,
  warn,
  btn,
  label,
  input,
  area,
  fileButton,
  form,
  check,
  submit,
  link,
  toast,
} from './dom.js'

function lastChange(net, owner, slot) {
  const e = net.events.get(signingHead(net, owner, slot))
  if (!e) return fine('No signing history found.')
  const b = e.body
  const kinds = {
    profile: 'Profile',
    device: b.action === 'grant' ? 'Device added' : 'Device removed',
    meet: 'Link confirmation',
    cut: b.block ? 'Block' : 'Link change',
    post: 'Post',
    reply: 'Reply',
    report: 'Report change',
    vote: 'Vote',
    remove: 'Removal',
    mail: 'Message',
    dm: 'Message',
    app: 'Shared activity',
  }
  return note(
    strong('Last change on this device'),
    p(kinds[b.type] + ' · ' + new Date(e.time).toLocaleString()),
    (b.type === 'post' || b.type === 'reply') &&
      p(
        h(
          'bdi',
          null,
          Array.from(b.text).slice(0, 110).join('') + (Array.from(b.text).length > 110 ? '…' : ''),
        ),
      ),
    b.to && fine('With ', h('bdi', null, net.people.get(b.to)?.name || 'Unknown person')),
  )
}

const comparisons = {
  newer: 'This update brought in newer changes from your device. Check that you recognize them.',
  older:
    'This copy is older than the changes you already have. Try another person for a more recent update.',
  same: 'Your copies agree on the last change from this device. Someone else may have later updates.',
}

export function recovery(a, m, signal) {
  const { s } = a
  m.keep = () => m.importing || m.receiving
  const help = link('guide.html#recovery', 'Lost or stolen device?')
  if (!s.restoring)
    return stack(
      title('Restore complete'),
      btn('Done', () => a.dismiss(), 'primary'),
    )
  if (!canSign(s.net, s.me))
    return stack(
      title('This copy can’t publish'),
      warn(
        s.net.forks.has(s.user)
          ? 'Two different histories were signed for this profile. Neither copy can safely continue. Make a new profile and ask your contacts to remove the old one and link again.'
          : 'This linked device was removed or recorded conflicting changes. Link a fresh device from your original instead.',
      ),
      help,
      btn('Stay read-only', () => a.dismiss(), 'secondary'),
    )
  const prefs = s.prefs.recovery
  const sender = prefs.get('sender')
  const checkedRelay = prefs.get('checkedRelay')
  const head = s.signingHead
  async function receive(raw) {
    if (signal.aborted || m.receiving) return
    m.receiving = true
    try {
      await s.receive(raw, undefined, true)
      if (a.modal !== m) return
      m.importing = false
      m.camera = false
      a.renderModal()
    } finally {
      m.receiving = false
    }
  }
  if (m.importing)
    return stack(
      title('Check with a contact'),
      p(
        'Ask a person you trust, or use another device on this profile. On their screen, open Settings → Chats and sharing → Exchange updates. Get their latest file, copied update or QR code.',
      ),
      note(
        'You’re only receiving a signed update. Keep your backup file and passphrase to yourself.',
      ),
      fileButton('Open signed update', '.llap,application/json', async (file) => {
        if (file.size > maxBundleBytes) throw Error('This update is over 24 MiB.')
        await receive(new Uint8Array(await file.arrayBuffer()))
      }),
      m.camera
        ? updateCamera(
            signal,
            async (text) => {
              if (text === m.last) return
              m.last = text
              await receive(text)
            },
            ['transfer'],
          )
        : btn(
            'Scan update',
            () => {
              m.camera = true
              m.last = null
              a.renderModal()
            },
            'secondary',
            'ScanQrCode',
          ),
      form(
        (d) => receive(d.get('update').trim()),
        label(
          'Or paste their update',
          area('update', 'Signed update', {
            required: true,
            rows: 3,
            maxlength: Math.ceil(maxBundleBytes * 1.4),
            spellcheck: 'false',
          }),
        ),
        submit('Check and add changes', 'RefreshCw'),
      ),
      btn(
        'Back to review',
        () => {
          m.importing = false
          m.camera = false
          a.renderModal()
        },
        'text',
        'ArrowLeft',
      ),
    )
  return stack(
    title(s.moving ? 'Review your latest change' : 'Finish restoring'),
    s.moving
      ? note(
          s.browser
            ? 'This device stopped using the relay. Your profile and drafts stayed here.'
            : 'The relay has a newer signed change from your device. Check that you recognize it.',
        )
      : null,
    p(
      s.moving
        ? 'Check for anything missing before you publish again. Two versions of the same history can freeze your profile.'
        : 'You can read your backup now. Before you publish, check that your most recent changes are here. Two versions of the same history can freeze a profile.',
    ),
    lastChange(s.net, s.user, s.slot),
    (sender || checkedRelay) &&
      note(
        strong('Checked with '),
        h('bdi', null, sender ? s.person(sender).name : checkedRelay),
        p(comparisons[prefs.get('comparison')]),
      ),
    s.browser &&
      btn(
        sender ? 'Check with another contact' : 'Check with a contact',
        () => {
          m.importing = true
          a.renderModal()
        },
        'secondary',
        'RefreshCw',
      ),
    s.browser
      ? btn('Check with a relay', () => a.show('relaySettings'), 'text', 'Network')
      : btn('Shared relay', () => a.show('relaySettings'), 'secondary', 'Network'),
    s.browser &&
      fine(
        'A contact only knows the updates they received. If you’re unsure, stay read-only and check with someone else.',
      ),
    s.offline &&
      warn('Check your relay connection or leave the relay to continue in this browser.'),
    form(
      async () => {
        await s.finishRestore(head)
        if (a.modal === m) {
          a.dismiss()
          toast('Ready to publish. Direct connections are still off.')
        }
      },
      check(
        'retired',
        s.moving
          ? 'I recognize my latest changes. No other device is using this copy of my signing key.'
          : 'The device this replaces can no longer use this copy. I recognize my latest changes here.',
        { required: true },
      ),
      submit('Resume using this profile', 'Check'),
    ),
    btn('Stay read-only', () => a.dismiss(), 'text'),
    help,
  )
}

const verdict = {
  same: 'The file includes the latest signed change from this device that this browser knows about.',
  older: 'This backup is missing newer changes signed by this device. Download a fresh backup.',
  newer:
    'This file contains later changes than this browser. Avoid publishing from an older copy. Check with your contacts first.',
  conflict:
    'This file and your current device have conflicting histories. Keep both safe and avoid using the two copies.',
  revoked: 'That device has been removed. The backup can’t restore access.',
  unknown: 'There is no matching device history to check.',
}

export function checkBackup(a, m, signal) {
  if (m.result) {
    const { status, short, description, differentPassword, changes, current } = m.result
    return stack(
      title('Backup checked'),
      p(
        'Your passphrase opened this file and the signed history was checked. Nothing was replaced.',
      ),
      status === 'same' ? note(verdict[status]) : warn(verdict[status]),
      description,
      short > 0 &&
        fine(
          'Your browser has ' +
            short +
            ' more signed ' +
            (short === 1 ? 'record' : 'records') +
            ' missing from the backup. Private settings and drafts can also change.',
        ),
      differentPassword &&
        fine(
          'The passphrase protection has changed since this file was saved. Keep the passphrase that opens this file.',
        ),
      changes.length
        ? warn(
            'Private data differs in ' +
              changes.join(', ') +
              '. Save a fresh copy if you want to keep changes here.',
          )
        : fine('Your preferences, drafts and access to older messages and restricted items match.'),
      current &&
        !m.remembered && [
          fine('You can keep a private reminder here. It won’t be shared with your other devices.'),
          btn(
            'Remember this check',
            async () => {
              await rememberBackup(a.s, m.result)
              m.remembered = true
              if (a.modal === m) a.renderModal(true)
            },
            'secondary',
            'Clock',
          ),
        ],
      m.remembered && note('Check remembered on this device.'),
      btn('Back to backups', () => a.back(), 'secondary', 'ArrowLeft'),
    )
  }
  return stack(
    title('Check a backup file'),
    p(
      'Check that your passphrase works and compare the saved history with this device. Everything stays here. This won’t restore or replace anything.',
    ),
    fileButton(
      m.file ? 'Choose a different backup' : 'Choose backup',
      '.302backup,application/json',
      async (file) => {
        if (file.size > maxBackupBytes) throw Error('This file is too large.')
        const sealed = readBackup(new Uint8Array(await file.arrayBuffer()))
        if (sealed.id !== a.me) throw Error('This backup belongs to another profile.')
        if (signal.aborted) return
        m.file = sealed
        m.name = file.name
        a.renderModal()
      },
    ),
    m.file &&
      form(
        async (d) => {
          const file = m.file,
            me = await unlock(file, d.get('filePassword'))
          if ((me.grant ?? me.id) !== a.s.slot)
            throw Error('This backup is for another device. Open it there to compare its history.')
          const { net, state } = await openSnapshot(me, file.history)
          await a.s.serialize(() => a.s.readDevice())
          if (signal.aborted) return
          const status = compareCopies(a.s.net, net, a.me, a.s.slot)
          let short = 0
          for (const id of a.s.net.events.keys()) if (!net.events.has(id)) short++
          const changes = privateChanges(personal(state), a.s.prefs)
          const differentPassword = file.password.data !== a.s.vault.password.data
          m.result = {
            status,
            short,
            changes,
            current:
              !a.s.frozen &&
              status === 'same' &&
              !differentPassword &&
              !changes.length &&
              net.tip === a.s.net.tip,
            iv: a.s.vault.history.iv,
            salt: a.s.vault.password.salt,
            description: lastChange(net, a.me, a.s.slot),
            differentPassword,
          }
          m.file = null
          a.renderModal()
        },
        strong(h('bdi', null, m.name)),
        label(
          'Passphrase for this file',
          input('filePassword', 'Backup passphrase', {
            type: 'password',
            required: true,
            autocomplete: 'off',
            autofocus: true,
          }),
        ),
        submit('Check file', 'ShieldCheck'),
      ),
  )
}
