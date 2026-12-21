// SPDX-License-Identifier: AGPL-3.0-only
import { Session } from './session.js'
import { forget, lockAll } from './store.js'
import { readBackup, maxBackupBytes } from './vault.js'
import { parseJson } from '../protocol/codec.js'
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
  link,
  check,
  note,
  warn,
  area,
  fileButton,
  copyText,
  codeLabel,
  toast,
} from './dom.js'

export function gate(v, open, restore = false) {
  const pass = input('password', 'Your passphrase', {
    required: true,
    type: 'password',
    autocomplete: 'current-password',
  })
  const unlock = async (password) => open(await Session.resume(v, password, restore))
  const content = stack(
    title(restore ? 'Restore your profile' : 'Welcome back'),
    restore
      ? warn(
          'Use only one active device per profile. A second copy can freeze your links. Restoring brings back the history in this file. Get recent updates from friends before posting.',
        )
      : p('Your keys are locked in this browser.'),
    v.passkey &&
      !restore &&
      btn('Use a passkey', () => unlock(undefined), 'primary', 'Fingerprint'),
    form(
      (d) => unlock(d.get('password')),
      label('Passphrase', pass),
      submit('Unlock', 'LockKeyhole'),
    ),
  )
  if (!restore)
    content.append(
      btn(
        'Remove this profile from this browser',
        () => content.replaceChildren(erase(v)),
        'text danger',
      ),
    )
  return content
}
export function start(a, m) {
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
  const pass = input('password', 'At least 12 characters', {
    required: true,
    type: 'password',
    minlength: 12,
    maxlength: 512,
    autocomplete: 'new-password',
  })
  const signup = form(
    async (d) => {
      if (!d.get('consent')) throw Error('Confirm this is your personal profile.')
      const relay = d.get('relay').trim()
      if (relay && !d.get('publish')) throw Error('Review the sharing terms for this relay.')
      const session = await Session.create(d.get('name').trim(), d.get('password'), relay)
      a.open(session, true)
    },
    label('Your name', name),
    label('Passphrase', pass),
    fine('Use several unrelated words. You’ll need this and your backup if you lose this device.'),
    check(
      'consent',
      'This is my personal profile. I understand that people who receive my updates can copy my profile, links and public activity.',
      { required: true },
    ),
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'Optional shared relay'),
      p(
        'Leave blank to keep your network in this browser. Or choose a shared LLAP server to publish and receive updates automatically.',
      ),
      label(
        'Relay address',
        input('relay', 'https://relay.example.org', { type: 'url', autocomplete: 'off' }),
      ),
      check(
        'publish',
        'I trust this relay with public history, reports, block choices and message addresses. Anyone can download those records.',
      ),
    ),
    submit('Create my network', 'ArrowRight'),
  )
  return stack(
    title(m.existing ? 'Bring your profile here' : 'Start my network'),
    m.existing
      ? p('Use your encrypted backup to move your profile here. You’ll also need its passphrase.')
      : p('You’re the first person in it. Add someone you’ve met when you’re ready.'),
    !m.existing && fine('Early test. Use a spare profile and leave out sensitive details.'),
    !m.existing && signup,
    fileButton('Restore from a backup', '.302backup,application/json', async (file) => {
      if (file.size > maxBackupBytes) throw Error('This backup is too large for this browser.')
      m.restore = readBackup(new Uint8Array(await file.arrayBuffer()))
      a.renderModal()
    }),
    link('guide.html#safety', 'What’s shared and what stays private?'),
  )
}
export function settings(a) {
  const s = a.s
  const links = div('actions')
  if (s.demo) links.append(a.startButton())
  else
    links.append(
      btn('Back up profile', () => a.show('backup'), '', 'Download'),
      !s.vault.passkey
        ? btn(
            'Set up passkey',
            async () => {
              await s.usePasskey()
              toast('Passkey ready on this device. Keep your backup too.')
            },
            '',
            'Fingerprint',
          )
        : note('Passkey unlock is set up.'),
      s.browser
        ? btn('Exchange updates', () => a.show('transfer'), '', 'RefreshCw')
        : fine('Relay · ' + s.base),
      btn('Verify for another app', () => a.show('verify'), '', 'ShieldCheck'),
    )
  links.append(
    btn('Edit profile', () => a.show('edit'), '', 'Pencil'),
    btn('Consensus', () => a.go('Explore', 'Consensus'), '', 'MessagesSquare'),
    btn('Translations', () => a.go('Explore', 'Translations'), '', 'Globe'),
    btn('Network polls', () => a.show('polls'), '', 'ChartNoAxesColumn'),
    btn('Copy public profile key', () => copyText(s.user), '', 'Copy'),
  )
  if (!s.demo)
    links.append(
      btn('Lock this device', lockAll, '', 'Lock'),
      btn('Forget this profile', () => a.show('forget'), 'danger', 'Trash2'),
    )
  return stack(
    title('Settings'),
    strong(s.person(a.me).name),
    links,
    fine('Public profile key'),
    h('code', { class: 'selectable' }, s.user),
    link('guide.html#safety', 'Privacy, device loss and passkeys'),
    link('guide.html#about', 'Why 302?'),
    link('protocol/protocol.md', 'Read the open protocol ↗'),
    link('source.html', 'Source & licenses'),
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
    title(m.fresh ? 'Your network is ready' : 'Back up profile'),
    p(
      'Keep this encrypted file somewhere safe, separate from your passphrase. It includes your keys, public history, message history, bookmarks, follows and drafts.',
    ),
    note(
      'Download a fresh copy after important changes. Use the file only to move to a new device. Keep just one device active.',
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
    m.fresh ? btn('Later in Settings', () => a.dismiss(), 'text') : null,
    link('guide.html#recovery', 'How recovery works'),
  )
}
function erase(v) {
  return stack(
    title('Remove this profile?'),
    warn(
      'This permanently deletes your keys and history from this browser. It cannot remove copies held by others. You’ll need a current backup and its passphrase to return.',
    ),
    form(
      () => forget(v),
      check('accept', 'I have a backup or accept losing access.', { required: true }),
      submit('Remove from this browser', 'Trash2', 'secondary danger'),
    ),
    btn('Cancel', () => location.reload(), 'text'),
  )
}
export function forgetDialog(a) {
  return stack(erase(a.s.vault))
}
export function verify(a, m) {
  if (m.response)
    return stack(
      title('Your response'),
      p('Paste this only into the original request at ', strong(m.response.request.origin), '.'),
      area('response', '', {
        'aria-label': 'Verification response',
        readonly: true,
        value: JSON.stringify(m.response),
        rows: 7,
      }),
      btn('Copy response', () => copyText(JSON.stringify(m.response)), 'primary', 'Copy'),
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
