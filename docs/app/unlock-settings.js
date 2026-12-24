// SPDX-License-Identifier: AGPL-3.0-only
import { traced, trace } from './diagnostics.js'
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
  const result = h('small', { role: 'status', hidden: true })
  return div(
    'testUnlock',
    method.browserKey && fine('This browser holds the key. Your provider checks you each time.'),
    btn(
      'Try it now',
      async () => {
        result.hidden = false
        result.textContent = 'Checking…'
        try {
          await traced('testUnlock', () =>
            a.s.confirmUnlock({ credential: method.credential }, signal),
          )
          if (!signal.aborted)
            result.textContent = method.binding
              ? 'It worked. Your device checked you and unlocked this copy.'
              : 'It worked. Set this up again to check whether it can sync.'
        } catch (error) {
          if (!signal.aborted)
            result.textContent =
              error.name === 'NotAllowedError'
                ? 'The device check didn’t finish. Your passphrase still works.'
                : errorText(error)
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

function lockChoices(s) {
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
  const times = { tab: 0, stay: 120, away: 5 }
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
  const timing = lockChoices(s)
  const error = h('div', { class: 'warning', role: 'alert', hidden: true })
  const fallback = h('div', { class: 'stack', hidden: true })
  let browserSetup
  function resetSetup() {
    browserSetup = null
    fallback.replaceChildren()
    enable.hidden = options.hidden = false
    fallback.hidden = error.hidden = true
    options.open = true
    advanced.focus()
  }
  function offerBrowserKey(candidate) {
    browserSetup = candidate
    enable.hidden = options.hidden = true
    fallback.hidden = false
    fallback.replaceChildren(
      strong('Use a key saved in this browser?'),
      p(
        'Your provider can still check you each time. This browser would keep the key that opens your profile.',
      ),
      fine(
        'This gives less protection. Someone who controls your browser or can run code on this site could use the key without passing the check.',
      ),
      check('browserKeyConsent', 'I trust this browser to keep the key.', { required: true }),
      submit('Save a browser key', 'Fingerprint', 'primary', 'Checking device…'),
      btn('Choose a different provider', resetSetup, 'text'),
      btn('Keep using my passphrase', () => a.back(), 'text'),
    )
  }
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
      if (browserSetup && !d.has('browserKeyConsent'))
        throw Error('Choose whether to keep a key in this browser.')
      await traced('saveUnlock', () =>
        s.updateUnlock(d.get('currentPassword'), {
          action,
          ...timing.read(),
          attachment: d.get('attachment'),
          single: d.has('single'),
          browserSetup,
          label: name,
          credential: m.removing?.credential,
          signal,
        }),
      )
      if (signal.aborted) return
      m.saved = action
      a.renderModal()
    } catch (e) {
      if (signal.aborted) return
      if (e.browserSetup) {
        offerBrowserKey(e.browserSetup)
        error.replaceChildren(
          strong('Your login was saved. Setup isn’t finished.'),
          p(
            'Your provider didn’t supply the key needed to open your encrypted profile. Your passphrase still works.',
          ),
        )
      } else {
        error.textContent =
          e.name === 'NotAllowedError'
            ? 'The device check didn’t finish. Try again or use your passphrase.'
            : e.name === 'DataCloneError' && (browserSetup || timing.read().mode === 'stay')
              ? 'This browser can’t save a sign-in. Choose another lock option to continue.'
              : errorText(e)
      }
      if (action === 'enable' && !e.browserSetup)
        error.append(
          p(
            'Quick unlock wasn’t added. A login saved by your password manager can’t open 302 yet.',
          ),
        )
      error.hidden = false
      error.scrollIntoView({ block: e.browserSetup ? 'start' : 'nearest' })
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
            'On the lock screen, choose “' +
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
      m.saved === 'enable' && testUnlock(a, added, signal),
      m.saved === 'enable' &&
        fine('Automatic lock · ', lockLabel(s.vault.sessionMode, s.vault.idleMinutes)),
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
          p('You’ll still need the profile saved in this browser.'),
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
          testUnlock(a, method, signal),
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
      label('Where to check', advanced),
      check('single', 'Only accept a login that can’t sync to other devices.'),
      !item && methodName,
      timing.fields,
      fine(
        'Your fingerprint, face and PIN stay on your device. Linked devices can see this method’s name and lock time.',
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
    const hint = (v) => (v === undefined ? 'unknown' : v ? 'yes' : 'no')
    trace('api', hint(result.available))
    trace('builtIn', hint(result.platform))
    trace('prf', hint(result.prf))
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
    else status.textContent = 'You may be asked twice. Wait for 302 to confirm.'
  })
  return stack(
    title(item ? 'Add a way to unlock' : 'Remember this device'),
    p(
      'Next time, unlock with your fingerprint, face, PIN or security key. Your device chooses the check.',
    ),
    !s.browser &&
      fine(
        'Quick unlock checks your service for lock requests. If the service is unavailable, use your passphrase.',
      ),
    s.vault.sessionMode === 'stay' &&
      fine('Stay signed in is on. You’ll only be asked to unlock after 302 locks again.'),
    form(
      (d) => change(d, 'enable'),
      item && methodName,
      inputPass,
      status,
      error,
      enable,
      fallback,
      options,
    ),
  )
}
