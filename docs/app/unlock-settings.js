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
import { support } from './unlock-support.js'
import { delays, modes, lockLabel } from './session-lock.js'
import {
  quickMethods,
  unlockLabel,
  maxMethods,
  availableLabel,
  methodName,
  methodKind,
} from './access-methods.js'

export function confirmDevice(s, prompt = 'Passphrase for this device') {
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
  const field = label(prompt, password)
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
  return h(
    'div',
    { class: 'unlockMethod', role: 'group', 'aria-label': methodName(method) },
    strong(methodName(method)),
    method.label && fine(methodKind(method)),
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

function lockChoices(s, timer) {
  const initial = s.vault.sessionMode ?? 'tab'
  const choices = h(
    'select',
    { name: 'sessionMode' },
    [...modes].map(([value, text]) => h('option', { value }, text)),
  )
  choices.value = initial
  const idle = h('select', { name: 'idleMinutes' })
  const details = h('small', { 'aria-live': 'polite' })
  const timeout = h('span')
  const times = { tab: timer ? 0 : 15, stay: 120, away: 5 }
  if (delays.has(s.vault.idleMinutes)) times[initial] = s.vault.idleMinutes
  let previous
  const update = () => {
    const mode = choices.value
    if (previous === mode) return
    if (previous) times[previous] = Number(idle.value)
    previous = mode
    details.textContent =
      mode === 'stay'
        ? 'Anyone using this browser can open your profile, even after a restart. Only use this on a device you control.'
        : mode === 'away'
          ? 'Unlock again when you return from another app or tab.'
          : 'Unlock again in a new tab or after a reload.'
    timeout.textContent = mode === 'stay' ? 'Lock when idle' : 'Also lock when idle'
    idle.replaceChildren(
      ...[...delays]
        .filter(([value]) => value)
        .map(([value, text]) => h('option', { value }, text)),
      h('option', { value: 0 }, mode === 'stay' ? 'Only when I lock it' : 'No idle timer'),
    )
    idle.value = String(times[mode])
  }
  choices.addEventListener('input', update)
  choices.addEventListener('change', update)
  update()
  return {
    fields: [label('On this device', choices), details, label(timeout, idle)],
    read: () => ({ mode: choices.value, minutes: Number(idle.value) }),
  }
}

export function unlockSettings(a, m, signal) {
  const { s } = a
  const methods = quickMethods(s.vault)
  const item = methods[0]
  const timing = lockChoices(s, m.timer)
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
      if (action === 'enable' && !availableLabel(methods, name))
        throw Error('Choose a different short name for this way to unlock.')
      await s.updateUnlock(d.get('currentPassword'), {
        action,
        ...timing.read(),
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
          : e.name === 'DataCloneError' && timing.read().mode === 'stay'
            ? 'This browser can’t save a sign-in. Choose another lock option to continue.'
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
          : p(lockLabel(s.vault.sessionMode, s.vault.idleMinutes)),
      s.vault.loginId && fine('Use Settings → Lock this device to lock all tabs in this browser.'),
      m.saved === 'timer' &&
        s.vault.sessionMode === 'away' &&
        !item &&
        btn('Set up screen lock', () => a.show('unlockSettings'), 'secondary', 'Fingerprint'),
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
      form(
        (d) => change(d, 'timer'),
        timing.fields,
        fine(
          'Locking ends calls and clears unsaved changes. Your other devices keep their own settings.',
        ),
        inputPass,
        error,
        submit('Save lock time', 'Lock', 'primary', 'Saving…'),
      ),
      link('guide.html#automatic-lock', 'How staying signed in works'),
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
    h('summary', null, 'More unlock options'),
    stack(
      p(
        'Your browser checks your screen lock or security key to open the encrypted profile here. 302 never receives your fingerprint, face or PIN.',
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
      'Use your screen lock or a security key. Anyone who can pass that check can open this profile.',
    ),
    !s.browser &&
      fine(
        'Quick unlock checks your service for lock requests. If the service is unavailable, use your passphrase.',
      ),
    form(
      (d) => change(d, 'enable'),
      item && methodName,
      options,
      timing.fields,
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
