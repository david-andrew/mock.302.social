// SPDX-License-Identifier: AGPL-3.0-only
import { openDiagnostics } from './troubleshoot.js'
import { traced } from './diagnostics.js'
import { quickMethods, unlockLabel } from './access-methods.js'
import { lockExplanation } from './remote-lock.js'
import { duration } from './session-lock.js'
import { Session } from './session.js'
import { enrollment, newDevice } from './devices.js'
import { generatePhrase } from './passphrase.js'
import { appUpdates } from './offline.js'
import { forget, lockAll, stored } from './store.js'
import { leaveAlerts } from './alerts.js'
import { backupNote } from './storage.js'
import { readBackup, maxBackupBytes, passphraseIssue, minPassphrase } from './vault.js'
import { parseJson } from '../protocol/codec.js'
import { canon } from '../protocol/events.js'
import { readRequest, answerRequest } from '../protocol/membership.js'
import {
  h,
  div,
  stack,
  p,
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

export function newPassphrase(name = 'password', caption = 'Passphrase') {
  const help = 'length-' + name
  // HTML maxlength counts UTF-16 units and silently truncates pasted phrases.
  // Validate the complete input here and at the vault boundary instead.
  const field = input(name, 'At least ' + minPassphrase + ' characters', {
    type: 'password',
    autocomplete: 'new-password',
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
    div('phraseTools', suggestions, generatedHelp),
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
        : p(notice || 'Unlock the profile saved in this browser.'),
    !restore &&
      quickMethods(v).map((item, i) =>
        btn(
          unlockLabel(item),
          () => unlock(undefined, item.credential),
          i ? 'secondary' : 'primary',
          'Fingerprint',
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
          : 'This browser will stay signed in until you choose Lock this device.',
      ),
    !v.passkey &&
      v.sessionMode !== 'stay' &&
      !v.lockReason &&
      !restore &&
      fine(
        'In Settings, choose Automatic lock to stay signed in or Remember this device to use your screen lock.',
      ),
    form(
      (d) => unlock(d.get('password')),
      passphraseField('Passphrase', pass),
      problem,
      submit('Unlock', 'LockKeyhole', 'primary', restore ? 'Restoring profile…' : 'Unlocking…'),
    ),
  )
  if (!restore)
    content.append(
      h(
        'details',
        { class: 'unlockHelp' },
        h('summary', null, 'Can’t unlock your profile?'),
        !v.passkey &&
          p(
            'Expecting a fingerprint prompt? No quick unlock method is set up in this browser. After you unlock, choose Settings → Remember this device and finish both checks.',
          ),
        p(
          'Use the passphrase you chose for this device. Check your password manager or try another device you linked.',
        ),
        link('guide.html#recovery', 'Help with a lost device'),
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
export function start(a, m) {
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
  const signup = form(
    async (d) => {
      problem.hidden = true
      let session
      try {
        const displayName = d.get('name').trim()
        if (!displayName) throw Error('Enter a name your friends will recognize.')
        if (!d.get('consent')) throw Error('Confirm this is your personal profile.')
        const relay = m.invited ? '' : d.get('relay').trim()
        if (relay && !d.get('publish')) throw Error('Review the sharing terms for this relay.')
        session = await Session.create(displayName, d.get('password'), relay)
      } catch (e) {
        if (!problem.isConnected) throw e
        problem.textContent = errorText(e)
        problem.hidden = false
        problem.scrollIntoView({ block: 'nearest' })
        return
      }
      a.open(session, true)
    },
    label('Your name', name),
    newPassphrase(),
    fine('Save your passphrase. Nobody can reset it.'),
    check(
      'consent',
      'This profile is for me. I understand that anyone who gets my updates can copy my profile, links and public activity.',
      { required: true },
    ),
    !m.invited &&
      h(
        'details',
        { class: 'localSetup signupSetup' },
        h('summary', null, 'Advanced setup (optional)'),
        p(
          'Leave this blank unless your group uses a public relay. Linking up, live sharing and device sync work without a relay address.',
        ),
        p('Have a group invitation? Open it before linking a person or adding a device.'),
        label(
          'Public relay address',
          input('relay', 'https://relay.example.org', { type: 'url', autocomplete: 'off' }),
        ),
        check(
          'publish',
          'I understand anyone can download my profile, posts, links, reports and blocks from this relay and see who messaged whom.',
        ),
      ),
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
        ? p(
            'You’ll use this browser to sign in. You’ll review the group invitation before sharing anything.',
          )
        : p('You’ll use this browser to sign in. No email, phone number or server needed.'),
    m.existing && btn('Link this device', () => newDevice(a, m), 'primary', 'MonitorSmartphone'),
    m.existing &&
      fine('Replacing a device? Use its backup file and passphrase. Stop using the old copy.'),
    !m.existing && fine('This is an early test. Leave out sensitive details.'),
    !m.existing && signup,
    fileButton('Restore from a backup', '.302backup,application/json', async (file) => {
      if (file.size > maxBackupBytes) throw Error('This backup is too large for this browser.')
      m.restore = readBackup(new Uint8Array(await file.arrayBuffer()))
      a.renderModal()
    }),
    link('guide.html#safety', 'What’s shared and what stays private?'),
  )
}
function settingsGroup(name, ...choices) {
  if (!choices.some(Boolean)) return null
  return h('section', { class: 'actions' }, sub(name), choices)
}

export function settings(a, m, signal) {
  const s = a.s
  const updates = !s.demo && appUpdates(a, signal)
  return stack(
    title('Settings'),
    updates && updates.notice,
    s.demo && a.startButton(),
    settingsGroup(
      s.person(a.me).name,
      !s.demo &&
        s.restoring &&
        btn(
          s.moving ? 'Review changes' : 'Finish restoring',
          () => a.show('recovery'),
          '',
          'History',
        ),
      s.primary
        ? btn('Edit profile', () => a.show('edit'), '', 'Pencil')
        : fine(
            'Use your original device to edit your profile, block people or verify for another app.',
          ),
      !s.demo && btn('Lock this device', lockAll, '', 'Lock'),
      !s.demo &&
        s.vault.loginId &&
        fine(
          s.vault.idleMinutes
            ? 'Signed in until ' + duration(s.vault.idleMinutes) + ' after your last activity.'
            : 'This browser stays signed in until you lock it.',
        ),
    ),
    !s.demo &&
      settingsGroup(
        'Devices and backups',
        btn('Devices', () => a.show('devices'), '', 'MonitorSmartphone'),
        !s.frozen &&
          btn(
            s.vault.passkey ? 'Unlock on this device' : 'Remember this device',
            () => a.show('unlockSettings'),
            '',
            'Fingerprint',
          ),
        !s.frozen &&
          btn('Automatic lock', () => a.show('unlockSettings', { timer: true }), '', 'Lock'),
        btn('Back up profile', () => a.show('backup'), '', 'Download'),
        btn('Storage and backups', () => a.show('storage'), '', 'HardDrive'),
        btn('Use offline', () => a.show('offline'), '', 'WifiOff'),
      ),
    !s.demo &&
      settingsGroup(
        'Chats and sharing',
        s.canJoinInvitation &&
          btn('I have an invitation', () => a.show('openInvitation'), '', 'Link2'),
        s.restricted &&
          s.primary &&
          !s.offline &&
          !s.frozen &&
          s.access?.canInvite &&
          btn('Invite a friend', () => a.show('invitePerson'), '', 'UserRoundPlus'),
        s.restricted &&
          (s.serviceAccess?.alerts || globalThis.Notification?.permission === 'granted') &&
          btn('Chat alerts', () => a.show('chatAlerts'), '', 'Bell'),
        !s.frozen && btn('Live sharing', () => a.show('live'), '', 'Radio'),
        s.browser &&
          !s.frozen &&
          btn('Exchange updates', () => a.show('transfer'), '', 'RefreshCw'),
        s.restricted && btn('Service status', () => a.show('serviceStatus'), '', 'Radio'),
        (!s.frozen || !s.browser) &&
          btn('Shared relay', () => a.show('relaySettings'), '', 'Network'),
        !s.browser && fine((s.restricted ? 'Invitation-only relay · ' : 'Relay · ') + s.base),
      ),
    settingsGroup(
      s.demo ? 'Privacy' : 'Privacy and sign-in',
      btn('Check-ins and reports', () => a.show('reviews'), '', 'ShieldCheck'),
      !s.demo && btn('Change passphrase', () => a.show('changePassphrase'), '', 'KeyRound'),
      link('guide.html#safety', 'Privacy and device loss'),
    ),
    settingsGroup(
      'Explore',
      btn('Consensus', () => a.go('Explore', 'Consensus'), '', 'MessagesSquare'),
      btn('Translations', () => a.go('Explore', 'Translations'), '', 'Globe'),
      btn('Network polls', () => a.show('polls'), '', 'ChartNoAxesColumn'),
    ),
    settingsGroup(
      'Other apps',
      !s.demo &&
        s.primary &&
        btn('Verify for another app', () => a.show('verify'), '', 'ShieldCheck'),
      btn('Copy public profile key', () => copyText(s.user), '', 'Copy'),
      h(
        'details',
        null,
        h('summary', null, 'View public profile key'),
        h('code', { class: 'selectable' }, s.user),
      ),
    ),
    settingsGroup(
      'About 302.social',
      updates && updates.check,
      !s.demo && btn('Troubleshooting', () => openDiagnostics(), '', 'CircleHelp'),
      link('guide.html#about', 'Why 302?'),
      link('protocol/protocol.md', 'Read the open protocol ↗'),
      link('source.html', 'Source & licenses'),
    ),
    !s.demo && btn('Forget this profile', () => a.show('forget'), 'text danger', 'Trash2'),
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
export function edit(a) {
  const me = a.s.person(a.me)
  return stack(
    title('Edit profile'),
    form(
      async (d) => {
        await a.s.send({
          type: 'profile',
          kind: 'person',
          name: d.get('name').trim(),
          bio: d.get('bio').trim(),
          box: me.box,
        })
        a.back()
        toast('Profile updated.')
      },
      label(
        'Your name',
        input('name', 'Your name', { value: me.name, required: true, maxlength: 48 }),
      ),
      label('About you', area('bio', 'What brings you here?', { value: me.bio, maxlength: 240 })),
      fine('All versions of a shared profile can stay in public history.'),
      submit('Save profile', 'Check'),
    ),
  )
}
export function backupDialog(a, m) {
  return stack(
    title(m.fresh ? 'Save a backup' : 'Back up profile'),
    !m.fresh && backupNote(a.s),
    p(
      'If you lose this device or clear your browser, you’ll need this file and your passphrase to get back in. Keep them in separate, safe places.',
    ),
    note(
      'The file holds an encrypted copy of your profile, keys, posts, messages, bookmarks, follows and drafts. Save a new copy after important changes.',
    ),
    fine(
      'Restoring replaces this device. To use two at once, choose Settings → Devices → Add device.',
    ),
    !a.s.primary &&
      warn(
        'This backup can only replace this linked device. Keep a separate backup of your original device to manage the profile.',
      ),
    btn(
      'Download backup',
      async () => {
        await a.s.backup()
        a.dismiss()
        toast('Backup requested. Check your downloads.')
      },
      'primary',
      'Download',
    ),
    m.fresh
      ? btn('Later in Settings', () => a.dismiss(), 'text')
      : btn('Check a backup file', () => a.show('checkBackup'), 'secondary', 'ShieldCheck'),
    link('guide.html#recovery', 'How recovery works'),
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
