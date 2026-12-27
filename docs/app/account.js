// SPDX-License-Identifier: AGPL-3.0-only
import { audiences, audience } from './presence.js'
import { deviceCheck, readReceiptControl } from './message-delivery.js'
import { canOfferInbox } from './device-sync.js'
import { savePortrait } from './visibility.js'
import { about, defaults, saveProfile } from './visibility.js'
import { picker } from './privacy.js'
import { presetControl } from './presets.js'
import { openDiagnostics } from './troubleshoot.js'
import { traced } from './diagnostics.js'
import { inviteButton } from './service-invite.js'
import { optionalRelay } from './relay-settings.js'
import { quickMethods, unlockLabel } from './access-methods.js'
import { lockExplanation } from './remote-lock.js'
import { duration, lockLabel } from './session-lock.js'
import { Session } from './session.js'
import { enrollment, newDevice, syncButton } from './devices.js'
import { generatePhrase } from './passphrase.js'
import { appUpdates } from './offline.js'
import { photoButton, signupPhoto } from './profile-photo.js'
import { forget, lockAll, stored } from './store.js'
import { leaveAlerts } from './alerts.js'
import { backupNote } from './storage.js'
import { readBackup, maxBackupBytes, passphraseIssue, minPassphrase } from './vault.js'
import { parseJson } from '../protocol/codec.js'
import { canon } from '../protocol/events.js'
import { readRequest, answerRequest } from '../protocol/membership.js'
import {
  h,
  icon,
  div,
  stack,
  p,
  row,
  face,
  fine,
  strong,
  btn,
  input,
  submit,
  form,
  label,
  title,
  sub,
  link,
  check,
  note,
  warn,
  area,
  fileButton,
  copyText,
  codeLabel,
  toast,
  errorText,
} from './dom.js'

function onlineControl(s) {
  const select = h(
    'select',
    { name: 'presence' },
    [...audiences].map(([value, text]) => h('option', { value }, text)),
  )
  select.value = audience(s)
  select.onchange = async () => {
    const value = select.value
    select.disabled = true
    try {
      await s.changePreferences((p) => p.transport.set('presence', value))
      toast('Saved on this device.')
    } catch {
      select.value = audience(s)
      toast('Couldn’t save that choice.', true)
    } finally {
      select.disabled = false
    }
  }
  return stack(
    label('Who can see when I’m online?', select),
    fine(
      '“People I know” includes anyone you linked with in person or exchanged confirmations with. This setting applies only to this device.',
    ),
  )
}

function visibility(field, caption, change) {
  const show = (visible) => {
    field.type = visible ? 'text' : 'password'
    reveal.textContent = visible ? 'Hide' : 'Show'
    reveal.setAttribute('aria-label', (visible ? 'Hide ' : 'Show ') + caption.toLowerCase())
    change?.(visible)
  }
  const reveal = btn('Show', () => show(field.type === 'password'), 'text', null, {
    'aria-label': 'Show ' + caption.toLowerCase(),
  })
  return { reveal, show }
}

function passphraseField(caption, field) {
  return div('phraseInput', label(caption, field), visibility(field, caption).reveal)
}

export function newPassphrase(name = 'password', caption = 'Passphrase', { saved = false } = {}) {
  const help = 'length-' + name
  // HTML maxlength counts UTF-16 units and silently truncates pasted phrases.
  // Validate the complete input here and at the vault boundary instead.
  const field = input(name, 'At least ' + minPassphrase + ' characters', {
    type: 'password',
    autocomplete: saved ? 'current-password' : 'new-password',
    required: true,
    minlength: minPassphrase,
    autocapitalize: 'none',
    spellcheck: 'false',
    'aria-describedby': help,
  })
  const counter = h('small', { id: help, class: 'phraseCount danger', 'aria-live': 'polite' })
  const update = () => {
    const issue = field.value ? passphraseIssue(field.value) : ''
    field.setCustomValidity(issue)
    counter.textContent = Array.from(field.value).length >= minPassphrase ? issue : ''
    counter.hidden = !counter.textContent
    field.setAttribute('aria-invalid', String(!counter.hidden))
  }
  const readable = h('code', { class: 'secretWords', hidden: true, dir: 'ltr' })
  const generatedHelp = div('generatedHelp')
  let generated = false
  const { reveal, show: showPhrase } = visibility(field, caption, (show) => {
    readable.hidden = !show || !generated
    readable.textContent = readable.hidden ? '' : field.value
  })
  const count = h(
    'select',
    { 'aria-label': 'Number of random words' },
    [5, 6, 7, 8].map((n) => h('option', { selected: n === 6, value: String(n) }, n + ' words')),
  )
  const generate = btn(
    'Generate words',
    async () => {
      const previous = field.value
      const phrase = await generatePhrase(Number(count.value))
      if (!field.isConnected || !suggestions.open || field.disabled || previous !== field.value)
        return
      field.value = phrase
      generated = true
      showPhrase(false)
      update()
      generate.textContent = 'Generate again'
      const saved = check('keptPhrase', 'I saved these private words somewhere safe.', {
        required: true,
      })
      generatedHelp.replaceChildren(
        fine(
          'Generated on this device. Use Show to read all the words. Keep them private. Never use the public words from Link up.',
        ),
        btn('Copy passphrase', () => copyText(field.value), 'text', 'Copy'),
        saved,
      )
    },
    'secondary compact',
  )
  const suggestions = h(
    'details',
    null,
    h('summary', null, 'Suggest a password for me'),
    fine('Use a password manager or let this device pick random words for you.'),
    div('row wrapRow', count, generate),
  )
  field.addEventListener('input', () => {
    generated = false
    generatedHelp.replaceChildren()
    readable.hidden = true
    readable.textContent = ''
    generate.textContent = field.value ? 'Replace with random words' : 'Generate words'
    update()
  })
  update()
  return div(
    'phraseInput',
    label(caption, field),
    reveal,
    counter,
    readable,
    // Keep the required save confirmation visible even with suggestions closed.
    !saved && div('phraseTools', suggestions, generatedHelp),
  )
}
export function gate(v, open, restore = false, notice) {
  let paused
  if (!restore) {
    try {
      paused = sessionStorage.getItem('302-access-paused')
      sessionStorage.removeItem('302-access-paused')
    } catch {}
  }
  const pass = input('password', 'Your passphrase', {
    required: true,
    type: 'password',
    autocomplete: 'current-password',
    autocapitalize: 'none',
    spellcheck: 'false',
    'aria-describedby': 'unlockProblem',
  })
  const problem = h('small', { id: 'unlockProblem', role: 'alert', class: 'danger', hidden: true })
  pass.addEventListener('input', () => {
    problem.hidden = true
  })
  const unlock = async (password, credential) => {
    if (content.hasAttribute('aria-busy')) return
    content.setAttribute('aria-busy', 'true')
    problem.hidden = true
    try {
      // The lock screen can stay open for days while another tab saves
      // changes. An imported backup must stay separate from browser data.
      const latest = restore ? v : await stored()
      if (!latest || latest.id !== v.id)
        throw Error('The saved profile changed. Reload this page before unlocking.')
      const session = await traced(
        restore ? 'restore' : password === undefined ? 'keyCheck' : 'password',
        () => Session.resume(latest, password, restore, credential),
      )
      if (!content.isConnected) return session.close()
      if (!restore) {
        const current = await stored()
        if (
          current?.id !== latest.id ||
          current.password.data !== latest.password.data ||
          current.loginId !== session.vault.loginId ||
          current.unlockRevision !== latest.unlockRevision
        ) {
          session.close()
          throw Error('Sign-in methods changed in another tab. Reload this page to continue.')
        }
      }
      open(session)
    } catch (e) {
      problem.textContent = errorText(e)
      problem.hidden = false
    } finally {
      content.removeAttribute('aria-busy')
    }
  }
  const quick = !restore && !!v.passkey
  const passwordForm = form(
    (d) => unlock(d.get('password')),
    passphraseField('Passphrase', pass),
    submit(
      'Unlock',
      'LockKeyhole',
      quick ? 'secondary' : 'primary',
      restore ? 'Restoring profile…' : 'Unlocking…',
    ),
  )
  const content = stack(
    title(restore ? 'Restore your profile' : 'Welcome back'),
    paused &&
      warn(
        'Your service stopped accepting this device, so 302 locked. Check Devices on the original or use your passphrase for the saved copy.',
      ),
    restore
      ? warn(
          'Restoring replaces a device. Keep only one active copy of that backup. For a second device, use Link this device instead. Exchange recent updates before posting.',
        )
      : lockExplanation(v.lockReason)
        ? warn(lockExplanation(v.lockReason))
        : notice && p(notice),
    !restore &&
      quickMethods(v).map((item, i) =>
        btn(
          unlockLabel(item),
          () => unlock(undefined, item.credential),
          i ? 'secondary' : 'primary',
          'Fingerprint',
          { 'data-progress': 'Unlocking…' },
        ),
      ),
    !restore &&
      !v.lockReason &&
      !paused &&
      !notice &&
      v.sessionMode === 'stay' &&
      fine(
        v.idleMinutes
          ? 'After you unlock, this browser stays signed in for ' +
              duration(v.idleMinutes) +
              ' after your last activity.'
          : 'This browser will stay signed in until you choose Lock 302 now.',
      ),
    quick
      ? h(
          'details',
          { class: 'unlockHelp usePassword' },
          h('summary', null, 'Use my passphrase'),
          passwordForm,
        )
      : passwordForm,
    problem,
  )
  if (!restore)
    content.append(
      h(
        'details',
        { class: 'unlockHelp' },
        h('summary', null, 'Can’t unlock your profile?'),
        !v.passkey &&
          p(
            'Expecting a fingerprint prompt? Unlock first, then choose Settings → Sign-in and lock → Remember this device.',
          ),
        p('Check your password manager or try another linked device.'),
        link('guide.html#recovery', 'Help with a lost device'),
        btn('Troubleshooting', () => openDiagnostics(), 'text'),
        btn(
          'Remove this profile from this browser',
          () => {
            if (!content.hasAttribute('aria-busy')) content.replaceChildren(erase(v))
          },
          'text danger',
        ),
      ),
    )
  return content
}
export function start(a, m, signal = a.signal) {
  if (m.pending) return enrollment(a, m, newPassphrase)
  if (m.restore)
    return stack(
      gate(m.restore, a.open, true),
      btn(
        'Choose another file',
        () => {
          delete m.restore
          a.renderModal()
        },
        'text',
      ),
    )
  const name = input('name', 'A name friends will recognize', {
    required: true,
    maxlength: 48,
    autocomplete: 'nickname',
    autofocus: true,
  })
  const problem = h('div', { class: 'warning', role: 'alert', hidden: true })
  const advanced =
    !m.invited &&
    optionalRelay({
      onClose: () => {
        problem.hidden = true
      },
    })
  const photo = signupPhoto(signal)
  const signup = form(
    async (d) => {
      problem.hidden = true
      let session
      let image
      try {
        const displayName = d.get('name').trim()
        if (!displayName) throw Error('Enter a name your friends will recognize.')
        if (!d.get('consent')) throw Error('Confirm this is your personal profile.')
        const relay = advanced?.open ? d.get('relay').trim() : ''
        if (relay && !d.get('publish')) throw Error('Review the sharing terms for this relay.')
        image = photo.get()
        session = await Session.create(displayName, d.get('password'), relay)
      } catch (e) {
        if (!problem.isConnected) throw e
        problem.textContent = errorText(e)
        problem.hidden = false
        problem.scrollIntoView({ block: 'nearest' })
        return
      }
      if (image) {
        try {
          await savePortrait(session, undefined, image, 'public')
        } catch {
          a.open(session, true)
          toast('Your profile is ready. Add your photo again in Edit profile.', true)
          return
        }
      }
      a.open(session, true)
    },
    label('Your name', name),
    photo.field,
    newPassphrase(),
    fine('Save it somewhere safe. 302 can’t reset it.'),
    check('consent', 'This profile is mine. Others can copy my profile, links and public posts.', {
      required: true,
    }),
    advanced,
    problem,
    submit('Create profile', 'ArrowRight', 'primary', 'Creating profile…'),
  )
  signup.addEventListener('input', () => {
    problem.hidden = true
  })
  return stack(
    title(m.existing ? 'Bring your profile here' : 'Create a profile'),
    m.existing
      ? p('Still have your other device? Link this one to use both.')
      : m.invited
        ? fine('You’ll review the invitation before sharing your profile.')
        : fine(
            'Your profile is kept on this device. You can add your phone or computer next. Leave out sensitive details.',
          ),
    m.existing && btn('Link this device', () => newDevice(a, m), 'primary', 'MonitorSmartphone'),
    m.existing &&
      fine('Replacing a device? Use its backup file and passphrase. Stop using the old copy.'),
    !m.existing && signup,
    m.existing &&
      fileButton('Restore from a backup', '.302backup,application/json', async (file) => {
        if (file.size > maxBackupBytes) throw Error('This backup is too large for this browser.')
        m.restore = readBackup(new Uint8Array(await file.arrayBuffer()))
        a.renderModal()
      }),
    link('guide.html#safety', 'What’s shared and what stays private?'),
  )
}
// Search the choices available to this profile only. Never index a display
// name, public key, address or other account data. The query lives in this dialog.
function settingsMenu(m, ...groups) {
  const search = input('findSetting', 'Find a setting', {
    type: 'search',
    'aria-label': 'Find a setting',
    autocomplete: 'off',
    spellcheck: 'false',
    value: m.find ?? '',
  })
  const empty = h(
    'small',
    { role: 'status', hidden: true },
    'No matching settings. Try a shorter word.',
  )
  const opened = (m.sections ??= new Set())
  const rows = []
  const blocks = []
  const section = ([heading, symbol, ...choices]) => {
    const content = div('actions')
    for (const [keywords, child, ...context] of choices) {
      if (!child) continue
      const row = div('settingRow', child, context)
      const text = child.matches('button,a')
        ? child.textContent
        : child.querySelector('summary')?.textContent
      rows.push({
        row,
        section: heading.toLowerCase(),
        words: [text, keywords].join(' ').toLowerCase(),
      })
      content.append(row)
    }
    if (!content.childElementCount) return
    const block = heading
      ? h(
          'details',
          {
            class: 'settingsMore',
            open: opened.has(heading),
            ontoggle: (e) => {
              if (!e.target.isConnected || m.find?.trim()) return
              if (!e.target.open) opened.delete(heading)
              else if (!opened.has(heading)) {
                opened.add(heading)
                // Reveal the choices even when the heading was at the bottom of a phone.
                e.target.scrollIntoView({ block: 'nearest' })
              }
            },
          },
          h('summary', null, icon(symbol), heading),
          content,
        )
      : content
    blocks.push({ block, content, heading })
    return block
  }
  const menu = div(
    'settingsMenu',
    div('search', icon('Search'), search),
    groups.map(section),
    empty,
  )
  const filter = () => {
    // A details toggle event can arrive after the first search input.
    // Remember the visible sections before search expands them all.
    if (!m.find?.trim() && search.value.trim()) {
      opened.clear()
      for (const { block, heading } of blocks) if (heading && block.open) opened.add(heading)
    }
    m.find = search.value
    const terms = m.find.trim().toLowerCase().split(/\s+/)
    const filtering = !!terms[0]
    // A search for "backup" should find Back up profile without also showing
    // Forget this profile just because it lives under Storage and backups.
    const matches = (text) => terms.every((term) => text.includes(term))
    const direct = rows.some(({ words }) => matches(words))
    for (const { row, words, section } of rows)
      row.hidden = !matches(direct ? words : section + ' ' + words)
    for (const { block, content, heading } of blocks) {
      block.hidden = !content.querySelector('.settingRow:not([hidden])')
      if (heading) block.open = filtering || opened.has(heading)
    }
    empty.hidden = rows.some((item) => !item.row.hidden)
  }
  search.addEventListener('input', filter)
  filter()
  return menu
}

export function settings(a, m, signal) {
  const s = a.s
  const real = !s.demo
  const active = real && !s.frozen
  const host = s.restricted && s.primary && !s.offline && s.access?.canInvite
  return stack(
    title('Settings'),
    s.demo && a.startButton(),
    real &&
      s.restoring &&
      btn(
        s.moving ? 'Review changes' : 'Finish restoring',
        () => a.show('recovery'),
        'primary',
        'History',
      ),
    settingsMenu(
      m,
      [
        '',
        null,
        [
          'name bio about photo picture avatar image',
          s.primary
            ? btn('Edit profile', () => a.show('edit'), '', 'Pencil')
            : !s.frozen && btn('Profile photo', () => a.show('profilePhoto'), '', 'Image'),
        ],
        [
          'audience public private posts pets who can see sharing visibility hide',
          btn('Privacy', () => a.show('privacy'), '', 'Eye'),
        ],
        [
          'phone laptop computer add link pair sync lost stolen missing remove revoke access rename',
          real && btn('Devices', () => a.show('devices'), '', 'MonitorSmartphone'),
        ],
        ['group invite invitation host', host && inviteButton(a)],
      ],
      [
        'Sign-in and lock',
        'KeyRound',
        [
          'fingerprint finger print face id touch biometric pin key passkey quick unlock remember sign in log in login screen',
          active &&
            btn(
              s.vault.passkey ? 'Unlock on this device' : 'Remember this device',
              () => a.show('unlockSettings'),
              '',
              'Fingerprint',
            ),
          active &&
            fine(
              s.vault.passkey
                ? 'Test or change quick unlock.'
                : 'Use a fingerprint, face, PIN or security key.',
            ),
        ],
        [
          'stay signed in timeout idle timer time switch away sign in log in login',
          active &&
            btn('Automatic lock', () => a.show('unlockSettings', { timer: true }), '', 'Clock'),
          active && fine(lockLabel(s.vault.sessionMode, s.vault.idleMinutes)),
        ],
        [
          'password security sign in log in login',
          real && btn('Change passphrase', () => a.show('changePassphrase'), '', 'KeyRound'),
        ],
      ],
      [
        'Chats and sharing',
        'MessagesSquare',
        ['friend invite invitation meet', !host && inviteButton(a)],
        [
          'join host private link',
          s.canJoinInvitation &&
            btn('I have a group invitation', () => a.show('openInvitation'), '', 'Link2'),
        ],
        [
          'privacy who can see online status presence visible active open friends people I know',
          active && onlineControl(s),
        ],
        [
          'chat media photos pictures voice notes automatic show tap',
          active &&
            deviceCheck(
              s,
              'chatMedia',
              'Show photos and voice controls automatically in chat.',
              s.prefs.transport.get('chatMedia') !== false,
            ),
        ],
        [
          'download temporary files chat media photos voice notes',
          active &&
            s.restricted &&
            s.prefs.transport.get('chatMedia') !== false &&
            deviceCheck(
              s,
              'chatDownloads',
              'Also load temporary files automatically. Your group service sees each request.',
              s.prefs.transport.get('chatDownloads') === true,
            ),
        ],
        [
          'notifications push',
          s.restricted &&
            (s.serviceAccess?.alerts || globalThis.Notification?.permission === 'granted') &&
            btn('Chat alerts', () => a.show('chatAlerts'), '', 'Bell'),
        ],
        [
          'messages inbox send receive delivery read receipts seen',
          canOfferInbox(s) &&
            btn('Message delivery', () => a.show('deliverySettings'), '', 'MessageCircle'),
        ],
        [
          'read receipts seen',
          active && !canOfferInbox(s) && (!s.browser || s.prefs.live) && readReceiptControl(s),
        ],
        [
          'live online call video voice chat who can call me',
          active && btn('Direct connections', () => a.show('live'), '', 'Radio'),
          active &&
            fine(
              s.prefs.live
                ? 'Sharing network updates while 302 is open.'
                : 'Choose who can call you and how to connect.',
            ),
        ],
      ],
      [
        'Storage and backups',
        'HardDrive',
        [
          'backups save download recovery restore check file',
          real && btn('Back up profile', () => a.show('backup'), '', 'Download'),
        ],
        [
          'capacity space usage full',
          real && btn('Storage space', () => a.show('storage'), '', 'HardDrive'),
        ],
        [
          'install download cache app use without internet connection saved',
          real && btn('Offline copy', () => a.show('offline'), '', 'WifiOff'),
        ],
        [
          'delete remove reset erase browser account',
          real && btn('Forget this profile', () => a.show('forget'), 'danger', 'Trash2'),
          real && fine('Removes your copy from this browser.'),
        ],
      ],
      [
        'Sync and servers',
        'Network',
        [
          'connection settings presets automatic private custom mode delivery how 302 runs on this device',
          presetControl(a),
        ],
        ['phone computer laptop automatic sync', syncButton(a)],
        [
          'manual file transfer send receive',
          s.browser && active && btn('Exchange updates', () => a.show('transfer'), '', 'FileUp'),
          fine('Share network history with another person by code or file.'),
        ],
        [
          'group host relay',
          s.restricted && btn('Service status', () => a.show('serviceStatus'), '', 'Radio'),
        ],
        [
          'server host message delivery group address',
          real &&
            (!s.frozen || !s.browser) &&
            btn('Shared relay', () => a.show('relaySettings'), '', 'Network'),
          real &&
            (s.browser
              ? fine('Connect to a server run by you or your group.')
              : fine((s.restricted ? 'Invitation-only · ' : '') + s.base)),
        ],
        [
          'host a group server self hosting setup invitation computer laptop',
          active &&
            h(
              'a',
              { href: 'host.html', class: 'text', target: '_blank', rel: 'noreferrer' },
              'How to host a group ↗',
            ),
        ],
      ],
      [
        'Tools and other apps',
        'Wrench',
        [
          'review safety bots check ins',
          btn('Check-ins and reports', () => a.show('reviews'), '', 'ShieldCheck'),
        ],
        [
          'explore debate',
          btn('Consensus', () => a.go('Explore', 'Consensus'), '', 'MessagesSquare'),
        ],
        [
          'explore languages',
          btn('Translations', () => a.go('Explore', 'Translations'), '', 'Globe'),
        ],
        ['vote survey', btn('Network polls', () => a.show('polls'), '', 'ChartNoAxesColumn')],
        [
          'proof',
          real &&
            s.primary &&
            btn('Verify for another app', () => a.show('verify'), '', 'ShieldCheck'),
        ],
        ['public key', btn('Copy public profile key', () => copyText(s.user), '', 'Copy')],
        [
          'public key',
          h(
            'details',
            null,
            h('summary', null, 'View public profile key'),
            h('code', { class: 'selectable' }, s.user),
          ),
        ],
      ],
      [
        'Help and updates',
        'CircleHelp',
        ['app version check for updates refresh reload upgrade', real && appUpdates(a, signal)],
        ['safety lost phone stolen', link('guide.html#recovery', 'Help with a lost device')],
        [
          'debug diagnostic record issue report',
          real && btn('Troubleshooting', () => openDiagnostics(), '', 'CircleHelp'),
        ],
        ['manual how', link('guide.html', 'Guide')],
        ['about', link('guide.html#about', 'Why 302?')],
        ['LLAP', link('protocol/protocol.md', 'Read the open protocol ↗')],
        ['code github', link('source.html', 'Source & licenses')],
      ],
      [
        '',
        null,
        [
          'sign out signout log out logout lock this device',
          real && btn('Lock 302 now', lockAll, 'lockNow', 'Lock'),
          real && fine('In every tab of this browser.'),
        ],
      ],
    ),
  )
}
export function changePassphrase(a, m) {
  if (m.saved)
    return stack(
      title('Passphrase changed'),
      note(
        'Use your new passphrase on this device. Download a new backup now. Existing backup files still use the passphrase they were saved with.',
      ),
      btn(
        'Download new backup',
        async () => {
          await a.s.backup()
          a.dismiss()
          toast('Backup requested. Check your downloads.')
        },
        'primary',
        'Download',
      ),
      btn('Done', () => a.dismiss(), 'text'),
    )
  return stack(
    title('Change passphrase'),
    p(
      'This changes how you unlock this browser and locks your other open tabs. Your profile, quick unlock and history stay the same.',
    ),
    form(
      async (d) => {
        const next = d.get('newPassword')
        if (next !== d.get('repeat')) throw Error('The two new passphrases don’t match.')
        await a.s.changePassphrase(d.get('currentPassword'), next)
        if (a.modal === m) {
          m.saved = true
          a.renderModal()
        }
      },
      passphraseField(
        'Current passphrase',
        input('currentPassword', 'Current passphrase', {
          type: 'password',
          autocomplete: 'current-password',
          autofocus: true,
          required: true,
        }),
      ),
      newPassphrase('newPassword', 'New passphrase'),
      passphraseField(
        'Repeat new passphrase',
        input('repeat', 'Enter it again', {
          type: 'password',
          autocomplete: 'new-password',
          required: true,
        }),
      ),
      fine('Older backups still unlock with their original passphrase.'),
      submit('Save passphrase', 'Check', 'primary', 'Saving passphrase…'),
    ),
  )
}
export function edit(a, m) {
  const me = a.s.person(a.me)
  const current = about(a.s, a.me)
  const audience = picker(a, {
    caption: 'Who can see your bio?',
    rule: m.rule ?? current.access?.rule ?? (current.text ? 'public' : defaults(a.s).rule),
    previousSlots: current.access?.record.box.keys.map((k) => k.slot),
    changed: (rule) => (m.rule = rule),
  })
  // Keep unsaved words while the photo is open on top of this.
  const keep = (e) => (m[e.target.name] = e.target.value)
  return stack(
    title('Edit profile'),
    row(face(a.s, a.me, 64), photoButton(a)),
    form(
      async (d) => {
        const bio = d.get('bio').trim()
        await saveProfile(a.s, current, d.get('name').trim(), bio, bio ? audience.get() : 'public')
        if (a.modal !== m) return
        a.back()
        toast('Profile updated.')
      },
      label(
        'Your name',
        input('name', 'Your name', {
          value: m.name ?? me.name,
          required: true,
          maxlength: 48,
          oninput: keep,
        }),
      ),
      fine('Your display name is public.'),
      label(
        'About you',
        area('bio', 'What brings you here?', {
          value: m.bio ?? current.text,
          maxlength: 240,
          oninput: keep,
        }),
      ),
      audience.field,
      current.text && fine('People can keep earlier copies of your bio.'),
      submit('Save profile', 'Check', 'primary', 'Saving…'),
    ),
  )
}
export function backupDialog(a, m) {
  const download = (after) =>
    btn(
      'Download backup',
      async () => {
        await a.s.backup()
        after()
        toast('Backup requested. Check your downloads.')
      },
      m.saved ? 'secondary' : 'primary',
      'Download',
    )
  const contents = h(
    'details',
    { class: 'localSetup' },
    h('summary', null, 'What’s in the backup?'),
    p(
      'An encrypted copy of your profile, keys, posts, messages, bookmarks, follows and drafts. Save a new copy after important changes.',
    ),
    p(
      'Restoring replaces this device. To use two at once, choose Settings → Devices → Add device.',
    ),
    link('guide.html#recovery', 'How recovery works'),
  )
  // A first visit answers where the profile lives before asking for a file.
  // The backup is a spare key. Linked devices are how people use two screens.
  if (m.fresh)
    return stack(
      title('Your profile is ready'),
      p('It’s kept on this device. No company holds your account, so two things are worth doing.'),
      h('h3', null, m.saved ? 'Backup saved' : '1. Save a backup file'),
      p(
        m.saved
          ? 'Keep the file anywhere safe, such as a password manager or cloud drive. You only need it if you lose every device.'
          : 'It’s a spare key. If you lose this device or clear this browser, the file and your passphrase get you back in. Keep it anywhere safe, such as a password manager or cloud drive.',
      ),
      download(() => {
        m.saved = true
        if (a.modal === m) a.renderModal()
      }),
      h('h3', null, '2. Add your phone or computer'),
      p(
        'Use the same profile on your other devices. They stay in sync by themselves, so a post made on one shows up on the others.',
      ),
      a.s.primary &&
        btn(
          'Add a device',
          () => a.show('addDevice'),
          m.saved ? 'primary' : 'secondary',
          'MonitorSmartphone',
        ),
      btn(m.saved ? 'Done' : 'Later in Settings', () => a.dismiss(), 'text'),
      contents,
    )
  return stack(
    title('Back up profile'),
    backupNote(a.s),
    p(
      'If you lose this device or clear your browser, you’ll need this file and your passphrase. Keep them in separate places.',
    ),
    !a.s.primary &&
      warn(
        'This backup can only replace this linked device. Keep a separate backup of your original device to manage the profile.',
      ),
    download(() => a.dismiss()),
    btn('Check a backup file', () => a.show('checkBackup'), 'secondary', 'ShieldCheck'),
    contents,
  )
}
function erase(v, s) {
  return stack(
    title('Remove this profile?'),
    warn(
      'This permanently deletes your keys and history from this browser. It cannot remove copies held by others. You’ll need a current backup and its passphrase to return.',
    ),
    v.relay &&
      fine(
        'This device will also try to stop its chat alerts. If you’re offline, check your browser’s notification settings too.',
      ),
    form(
      async () => {
        if (v.relay) await leaveAlerts(s)
        await forget(v)
      },
      check('accept', 'I have a backup or accept losing access.', { required: true }),
      submit('Remove from this browser', 'Trash2', 'secondary danger'),
    ),
    btn('Cancel', () => location.reload(), 'text'),
  )
}
export function forgetDialog(a) {
  return stack(erase(a.s.vault, a.s))
}
export function verify(a, m) {
  if (m.response)
    return stack(
      title('Your response'),
      p('Paste this only into the original request at ', strong(m.response.request.origin), '.'),
      area('response', '', {
        'aria-label': 'Verification response',
        readonly: true,
        value: canon(m.response),
        rows: 7,
      }),
      btn('Copy response', () => copyText(canon(m.response)), 'primary', 'Copy'),
    )
  const detail = div('notice')
  const value = area('request', 'Paste verification request', { required: true, maxlength: 2048 })
  const button = submit('Create response', 'ShieldCheck')
  const read = () => readRequest(parseJson(value.value, 2048))
  const update = () => {
    button.disabled = true
    try {
      const req = read()
      detail.replaceChildren(
        'For ',
        strong(req.origin),
        '. Expires at ' + new Date(req.until).toLocaleTimeString() + '.',
      )
      button.disabled = false
    } catch (error) {
      detail.textContent = value.value
        ? 'Check the request and its expiry.'
        : 'You’ll see the requesting site here.'
    }
  }
  value.oninput = update
  update()
  return stack(
    title('Verify for another app'),
    p(
      'Prove you control this key. The other app checks its own network. It receives your public ID and this one-time signature.',
    ),
    warn(
      'Anyone can write a site name in a request. Only answer a request you started yourself, on the site shown below.',
    ),
    form(
      async () => {
        m.response = await answerRequest(a.s.me, read())
        a.renderModal()
      },
      value,
      detail,
      button,
    ),
  )
}
