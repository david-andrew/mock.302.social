// SPDX-License-Identifier: AGPL-3.0-only
import { publicDeviceName as visibleName, deviceName as ownName } from './device-names.js'
import { confirmDevice } from './unlock-settings.js'
import { methodName } from './access-methods.js'
import { syncEnabled, automaticSync } from './device-sync.js'
import { lockStatus, allowLock, cancelLock, requestLock, lockDevice } from '../protocol/locks.js'
import {
  h,
  div,
  stack,
  strong,
  p,
  fine,
  btn,
  title,
  sub,
  link,
  form,
  check,
  label,
  submit,
  warn,
  note,
  area,
  copyText,
  person,
} from './dom.js'

const permissions = (s) => [...lockStatus(s.net).permissions.values()]
export function lockShortcut(a, id) {
  if (
    a.s.demo ||
    a.s.frozen ||
    !permissions(a.s).some((p) => p.owner === id && p.helper === a.me && !p.used)
  )
    return null
  return btn('Help lock a device', () => a.show('lostDevice', { id }), 'secondary', 'Lock')
}
const name = (s, id) => s.person(id)?.name || 'Unknown profile'
const explanation =
  'When the update arrives, 302 locks every tab on that device and turns off quick unlock and staying signed in. Its passphrase still works.'
const delay = 'An offline or modified app might never lock. Copies of messages and keys can remain.'
function shareChange(a, op) {
  return a.s.browser
    ? [
        note(
          op === 'remote' && automaticSync(a.s)
            ? 'Saved here. Automatic sync will try to reach your other device. It needs to open 302 with sync on.'
            : a.s.prefs.live || (op === 'remote' && syncEnabled(a.s.prefs))
              ? 'Saved here. Connected devices can exchange the update while both are open. You can also send it by hand.'
              : 'Saved in this browser. Share the update so it reaches the other device.',
        ),
        btn('Exchange updates', () => a.show('transfer'), 'secondary', 'RefreshCw'),
      ]
    : fine('The service has the update. The other device still needs to receive it.')
}

function keepInstructions(a, slot) {
  const { s } = a
  const helpers = permissions(s).filter((p) => p.owner === s.user && p.slot === slot && !p.used)
  if (!helpers.length) return
  const visible = visibleName(s, s.user, slot),
    own = ownName(s, slot)
  const text = [
    '302.social · If I lose ' + own,
    'Saved ' + new Date().toLocaleDateString() + '. Check that the permission is still in place.',
    '',
    'In person or by phone, ask one of my helpers for a lock.',
    ...helpers.map((p) => '• ' + name(s, p.helper)),
    '',
    'Ask them to open my profile in 302.social and choose “Help lock a device”. Confirm the name “' +
      visible +
      '” with them. They must use their own screen lock, key or passphrase. Never share mine.',
    'Ask them to share the update. It can only lock a device that gets it. It can’t erase old copies.',
    '',
    slot === s.user
      ? 'If someone else may have the original keys, ask friends to block my old profile. Start a new profile and meet again.'
      : 'On my original device, open Settings → Devices and remove “' +
        own +
        '”. Share the update so friends stop sending new messages to it.',
    'https://302.social/guide.html#recovery',
  ].join('\n')
  return h(
    'details',
    { class: 'localSetup' },
    h('summary', null, 'Keep instructions for later'),
    stack(
      fine(
        'Save this note somewhere you can reach without this device. It includes names. It can’t unlock or restore your profile.',
      ),
      area('lockNote', '', {
        readonly: true,
        rows: 7,
        value: text,
        'aria-label': 'My lost-device instructions',
      }),
      btn('Copy my instructions', () => copyText(text), 'text', 'Copy'),
    ),
  )
}
function instructions(a, entry) {
  const { s } = a
  const label = visibleName(s, s.user, entry.slot)
  const text =
    'I lost my device (' +
    label +
    '). Please check with me another way before you act. In 302.social, open my profile → Help lock a device. Choose this device and request a lock. Please share the update.'
  return btn('Copy what to ask ' + name(s, entry.helper), () => copyText(text), 'text', 'Copy')
}
export function askForLock(a) {
  const { s } = a
  const mine = permissions(s).filter((p) => p.owner === s.user && !p.used)
  if (!mine.length) return
  return [
    sub('Ask for a lock'),
    p(
      'Contact someone you chose by phone or in person. Use a different way to reach them if the missing device can read your messages.',
    ),
    mine.map((entry) =>
      div(
        'unlockMethod',
        strong(ownName(s, entry.slot)),
        fine(
          'Shown to ' + name(s, entry.helper) + ' as “' + visibleName(s, s.user, entry.slot) + '”.',
        ),
        instructions(a, entry),
      ),
    ),
    fine(explanation + ' ' + delay),
  ]
}
export function helpFriend(a, id) {
  const { s } = a
  if (s.demo || s.frozen) return
  const choices = permissions(s).filter((p) => p.owner === id && p.helper === s.user)
  if (!choices.length) return
  return [
    sub('They chose you to help'),
    choices.map((entry) =>
      div(
        'unlockMethod',
        strong(visibleName(s, id, entry.slot)),
        entry.used
          ? fine('Lock requested. Delivery is unconfirmed.')
          : btn(
              'Help lock this device',
              () => a.show('lockAction', { op: 'help', entry }),
              'secondary',
              'Lock',
            ),
      ),
    ),
  ]
}

export function lockHelpers(a, m) {
  const { s } = a,
    { slot } = m
  const here = slot === s.slot
  const current = permissions(s).filter((p) => p.owner === s.user && p.slot === slot && !p.used)
  const chosen = new Set(current.map((p) => p.helper))
  const candidates = [...(s.net.edges.get(s.user) ?? [])]
    .filter((id) => !chosen.has(id) && !s.net.blocked(s.user, id))
    .sort((a, b) => name(s, a).localeCompare(name(s, b)))
  const select = h(
    'select',
    { name: 'helper', required: true },
    h('option', { value: '' }, 'Choose a person'),
    candidates.map((id) => h('option', { value: id }, name(s, id))),
  )
  return stack(
    title('Who can lock this device?'),
    strong(ownName(s, slot)),
    fine(
      'Others see “' + visibleName(s, s.user, slot) + '”. Your private device name stays private.',
    ),
    p(
      'If you lose it, call someone you chose. They can ask this device to lock once. This gives them no access to your messages or passphrase.',
    ),
    current.length
      ? current.map((entry) =>
          div(
            'unlockMethod',
            strong(name(s, entry.helper)),
            instructions(a, entry),
            !s.frozen &&
              (here || s.primary) &&
              btn(
                'Stop allowing ' + name(s, entry.helper),
                () => a.show('lockAction', { op: 'cancel', entry }),
                'text danger',
              ),
          ),
        )
      : note('Nobody has permission to help yet.'),
    !!current.length && keepInstructions(a, slot),
    !here
      ? fine('Choose someone on the device you want them to help lock.')
      : !s.frozen &&
          (candidates.length
            ? form(
                (d) => a.show('lockAction', { op: 'allow', helper: d.get('helper'), slot }),
                label('Someone you’ve met and linked with', select),
                submit('Review permission', 'ShieldCheck', 'secondary'),
              )
            : fine(
                current.length
                  ? 'Everyone you’re directly linked to is listed.'
                  : 'Link with someone you trust in person first.',
              )),
    link('guide.html#lock-help', 'How help with a lock works'),
  )
}

export function lockAction(a, m, signal) {
  const { s } = a
  const { op, entry, method } = m
  const helper = m.helper ?? entry?.helper
  const slot = entry?.slot ?? m.slot
  const partner = helper && name(s, helper)
  const device = op === 'help' ? visibleName(s, entry.owner, slot) : ownName(s, slot)
  const permission = op === 'allow' || op === 'cancel'
  if (m.saved)
    return stack(
      title(
        permission
          ? op === 'allow'
            ? 'Permission saved'
            : 'Permission withdrawn'
          : method
            ? 'Removal requested'
            : 'Lock requested',
      ),
      strong(device),
      shareChange(a, op),
      op === 'allow' &&
        p(
          'If you ever lose it, ask ' +
            partner +
            ' to open your profile and choose Help lock a device.',
        ),
      op === 'allow' && keepInstructions(a, slot),
      !permission && warn('A request can’t confirm that the other device locked. ' + delay),
      op === 'remote' && btn('Lost a device?', () => a.show('lostDevice', { id: s.user }), 'text'),
      btn('Done', () => a.dismiss(), 'primary'),
    )
  if (s.frozen || s.demo)
    return stack(title('Device unavailable'), warn('Open your active profile to continue.'))
  const confirm = confirmDevice(
    s,
    op === 'help' ? 'Your own passphrase on this device' : 'Passphrase for the device you’re using',
  )
  let heading, action, details, build
  if (op === 'allow') {
    if (!s.net.edges.get(s.user)?.has(helper))
      return stack(title('Link unavailable'), warn('Choose a current direct link.'))
    heading = 'Let ' + partner + ' lock this device?'
    action = 'Allow one lock'
    details = [
      person(a, helper),
      p(
        'Only choose someone you trust. They could use this permission even if you didn’t ask them to.',
      ),
      p(explanation),
      warn(
        'Anyone with a copy of the network can see who you chose and which device they can lock.',
      ),
      fine('You can withdraw permission here. Ending your direct link also ends it.'),
    ]
    build = (net, me) => allowLock(net, me, helper)
  } else if (op === 'cancel') {
    heading = 'Stop allowing ' + partner + '?'
    action = 'Withdraw permission'
    details = p(
      'This change travels in public updates. It can’t undo a lock that already reached this device.',
    )
    build = (net, me) => cancelLock(net, me, entry.id)
  } else if (op === 'help') {
    heading = 'Request a lock for ' + name(s, entry.owner) + '?'
    action = 'Request a lock'
    details = [
      warn('Check with them in person or another way you trust. Confirm which device they lost.'),
      p(explanation),
      fine('This uses your one permission. ' + delay),
    ]
    build = (net, me) => requestLock(net, me, entry.id)
  } else {
    heading = method ? 'Remove this way to unlock?' : 'Lock this device?'
    action = method ? 'Request removal' : 'Request a lock'
    details = [
      method
        ? p(
            'When the device gets the update it will lock and remove “' +
              methodName(method) +
              '”. Its passphrase and other ways to unlock still work.',
          )
        : p(explanation),
      warn('For a lost device, remove its access from Devices to stop new messages. ' + delay),
    ]
    build = (net, me) => lockDevice(net, me, slot, method?.removal)
  }
  return stack(
    title(heading),
    strong(device),
    op !== 'help' && s.prefs.labels.has(slot) && fine(visibleName(s, s.user, slot)),
    details,
    !permission &&
      fine(
        'Anyone with a copy of the network can see that you made a request for this device. Login names stay private.',
      ),
    form(
      async (d) => {
        if (op === 'help' && !d.has('confirmed'))
          throw Error('Check with them before requesting a lock.')
        await s.signedControl(confirm.read(d), build, signal)
        if (signal.aborted) return
        m.saved = true
        a.renderModal()
      },
      op === 'help' &&
        check('confirmed', 'I checked with them another way and confirmed this device.', {
          required: true,
        }),
      confirm.fields,
      submit(action, 'Lock', 'primary', 'Saving…'),
      btn('Cancel', () => a.back(), 'text'),
    ),
  )
}
