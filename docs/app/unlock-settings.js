// SPDX-License-Identifier: AGPL-3.0-only
import {
  h,
  div,
  stack,
  title,
  btn,
  p,
  note,
  form,
  check,
  submit,
  link,
  input,
  label,
  fine,
  errorText,
  strong,
} from './dom.js'
import { support } from './device-unlock.js'
import { delays } from './session-lock.js'
import { quickMethods, unlockLabel, maxMethods, validLabel } from './access-methods.js'

export function confirmDevice(s) {
  const methods = quickMethods(s.vault)
  const choice = h(
    'select',
    { name: 'confirmMethod' },
    methods.map((method, i) => h('option', { value: String(i) }, unlockLabel(method))),
    h('option', { value: 'password' }, 'Use my passphrase'),
  )
  const password = input('currentPassword', 'Current passphrase', {
    type: 'password',
    required: true,
    autocomplete: 'current-password',
  })
  const field = label('Passphrase for this device', password)
  const sync = () => {
    field.hidden = password.disabled = choice.value !== 'password'
  }
  choice.addEventListener('change', sync)
  sync()
  return {
    fields: [!!methods.length && label('Confirm it’s you', choice), field],
    read(d) {
      const method = d.get('confirmMethod')
      return method && method !== 'password'
        ? { credential: methods[Number(method)]?.credential }
        : d.get('currentPassword')
    },
  }
}
export function testUnlock(a, method, signal) {
  const result = h('small', { role: 'status' })
  return div(
    '',
    btn(
      'Try it now',
      async () => {
        result.textContent = 'Checking…'
        try {
          await a.s.confirmUnlock({ credential: method.credential }, signal)
          if (!signal.aborted)
            result.textContent = method.binding
              ? 'It worked. Your device checked you and unlocked this copy.'
              : 'It worked. Set this up again to check whether it can sync.'
        } catch {
          if (!signal.aborted)
            result.textContent =
              'Couldn’t unlock this way. Check your screen lock or key. Keep your passphrase handy.'
        }
      },
      'text',
      'KeyRound',
    ),
    result,
  )
}

export function methodSummary(method, action) {
  const kind =
    method.kind === 'external'
      ? 'Security key or phone'
      : method.kind === 'built-in'
        ? 'Screen lock'
        : 'Quick unlock'
  return div(
    'unlockMethod',
    strong(method.label || kind),
    method.label && fine(kind),
    fine(
      method.sync === true
        ? 'Your provider can copy this way to unlock to other devices.'
        : method.sync === false
          ? 'Your provider says this stays on one device or key.'
          : 'Ask this device to check whether it can sync.',
    ),
    action,
  )
}

export function unlockSettings(a, m, signal) {
  const { s } = a
  const methods = quickMethods(s.vault)
  const item = methods[0]
  const idle = h(
    'select',
    { name: 'idleMinutes' },
    [...delays].map(([value, text]) => h('option', { value }, text)),
  )
  idle.value = String(s.vault.idleMinutes ?? (m.timer ? 0 : 15))
  const error = h('div', { class: 'warning', role: 'alert', hidden: true })
  const password = input('currentPassword', 'Your current passphrase', {
    type: 'password',
    autocomplete: 'current-password',
    required: true,
  })
  const change = async (d, action) => {
    if (signal.aborted) return
    error.hidden = true
    const name = (d.get('methodName') ?? '').trim()
    try {
      if (
        action === 'enable' &&
        (!validLabel(name) ||
          (item && !name) ||
          (name && methods.some((entry) => unlockLabel(entry) === 'Unlock with ' + name)))
      )
        throw Error('Choose a different short name for this way to unlock.')
      await s.updateUnlock(d.get('currentPassword'), {
        action,
        minutes: Number(idle.value),
        attachment: d.get('attachment'),
        single: d.has('single'),
        label: name,
        credential: m.removing?.credential,
        signal,
      })
      if (signal.aborted) return
      m.saved = action
      a.renderModal()
    } catch (e) {
      if (signal.aborted) return
      error.textContent =
        e.name === 'NotAllowedError'
          ? 'Setup didn’t finish. Check your screen lock or security key, or keep using your passphrase.'
          : errorText(e)
      error.hidden = false
      error.scrollIntoView({ block: 'nearest' })
    }
  }
  if (m.saved) {
    const added = methods.at(-1)
    return stack(
      title(
        m.saved === 'remove'
          ? item
            ? 'Method removed'
            : 'Quick unlock is off'
          : m.saved === 'timer'
            ? 'Lock time saved'
            : 'Device remembered',
      ),
      m.saved === 'enable'
        ? p(
            'Next time, choose “' +
              unlockLabel(added) +
              '”. Keep your passphrase and backup in case you lose this device.',
          )
        : m.saved === 'remove'
          ? p(
              item
                ? 'Your other ways to unlock still work.'
                : 'You’ll enter your passphrase to open this profile.',
            )
          : p(delays.get(s.vault.idleMinutes)),
      m.saved === 'enable' &&
        note(
          added.binding.eligible
            ? 'Your provider can copy this way to unlock to other devices.'
            : 'Your provider says this stays on one device or key.',
          fine('You’ll still need the profile saved in this browser.'),
        ),
      btn('Done', () => a.back(), 'primary', 'Check'),
    )
  }
  const inputPass = label('Current passphrase', password)
  if (m.removing) {
    const action = methods.length === 1 ? 'Turn off quick unlock' : 'Remove this method'
    return stack(
      title(action + '?'),
      strong(unlockLabel(m.removing)),
      p(
        'Your profile and passphrase stay here. You can delete the saved login separately in your device settings.',
      ),
      form(
        (d) => change(d, 'remove'),
        inputPass,
        error,
        submit(action, 'Lock', 'primary', 'Turning off…'),
      ),
      btn(
        'Cancel',
        () => {
          delete m.removing
          a.renderModal()
        },
        'text',
      ),
    )
  }
  if (m.timer)
    return stack(
      title('Automatic lock'),
      p('Choose how long this tab can sit unused. Locking ends calls and clears unsaved changes.'),
      form(
        (d) => change(d, 'timer'),
        label('Lock this tab', idle),
        inputPass,
        error,
        submit('Save lock time', 'Lock', 'primary', 'Saving…'),
      ),
    )
  const timerButton = btn(
    'Change automatic lock',
    () => {
      m.timer = true
      a.renderModal()
    },
    'text',
    'Lock',
  )
  if (item && !m.adding)
    return stack(
      title('Unlock on this device'),
      p('Your passphrase works here. You can also use any of these.'),
      methods.map((method) =>
        div(
          'unlockMethod',
          strong(unlockLabel(method)),
          fine(
            !method.binding
              ? 'Set up again to check whether this can sync.'
              : method.binding.eligible
                ? 'Your provider can sync this to other devices.'
                : 'Stays on this device or key, according to your provider.',
          ),
          btn(
            methods.length === 1
              ? 'Turn off quick unlock'
              : 'Remove ' + (method.label || 'this method'),
            () => {
              m.removing = method
              a.renderModal()
            },
            'text danger',
          ),
        ),
      ),
      methods.length < maxMethods &&
        btn(
          'Add another way to unlock',
          () => {
            m.adding = true
            a.renderModal()
          },
          'secondary',
          'Plus',
        ),
      timerButton,
      link('guide.html#unlock', 'How device unlock works'),
    )
  const advanced = h(
    'select',
    { name: 'attachment' },
    h('option', { value: '' }, 'Let my browser ask'),
    h('option', { value: 'platform' }, 'Built into this device'),
    h('option', { value: 'cross-platform' }, 'Separate key or phone'),
  )
  const methodName = label(
    item ? 'Name this way to unlock' : 'Private name (optional)',
    input('methodName', 'For example, Blue key', {
      maxlength: 36,
      required: !!item,
      autocomplete: 'off',
    }),
  )
  const options = h(
    'details',
    { class: 'localSetup' },
    h('summary', null, 'How this works and other options'),
    stack(
      p(
        'Your browser may call this a passkey. It checks your screen lock or security key and unlocks the encrypted profile here. 302 never receives your fingerprint, face or PIN.',
      ),
      p(
        'Some providers sync credentials. 302 can’t verify the exact computer, its disk encryption or who used its screen lock.',
      ),
      label('Where to check', advanced),
      check('single', 'Only accept a login that can’t sync to other devices.'),
      !item && methodName,
      fine(
        'Your provider may save a login even if the check fails. It won’t unlock this profile until setup succeeds.',
      ),
      link('guide.html#unlock', 'More about device unlock'),
    ),
  )
  const status = fine('Checking this browser…')
  const enable = submit(
    item ? 'Add this method' : 'Remember this device',
    'Fingerprint',
    'primary',
    'Checking device…',
  )
  void support().then((result) => {
    if (signal.aborted) return
    if (!result.available) {
      status.textContent =
        'Quick unlock isn’t available in this browser. You can still use your passphrase.'
      enable.disabled = true
    } else if (result.platform === false)
      status.textContent =
        'Your browser didn’t find a built-in screen lock. A separate security key may still work.'
    else if (result.prf === false)
      status.textContent =
        'This browser may not support encrypted unlock. You can try a different provider.'
    else status.textContent = 'Your browser may ask you to confirm twice.'
  })
  return stack(
    title(item ? 'Add a way to unlock' : 'Remember this device'),
    p(
      'Use your screen lock or a security key next time. Anyone who can pass that check could open this profile.',
    ),
    !s.browser &&
      fine(
        'Quick unlock checks your service for lock requests. If the service is unavailable, use your passphrase.',
      ),
    form(
      (d) => change(d, 'enable'),
      item && methodName,
      options,
      label('Lock this tab when idle', idle),
      fine('Locking ends calls and clears unsaved changes.'),
      inputPass,
      status,
      error,
      enable,
    ),
    !item && timerButton,
    fine('Your other devices can see this list in private updates. Each keeps its own login.'),
  )
}
