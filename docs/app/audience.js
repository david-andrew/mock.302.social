// SPDX-License-Identifier: AGPL-3.0-only
import { publicDeviceName } from './device-names.js'

import {
  activeDevices,
  deviceDelta,
  deviceFingerprint,
  checkAudience,
} from '../protocol/audience.js'
import { comparison } from './compare.js'
import { askForLock, helpFriend } from './lock-help.js'
import {
  h,
  div,
  stack,
  row,
  p,
  strong,
  fine,
  note,
  warn,
  btn,
  title,
  sub,
  face,
  link,
  icon,
} from './dom.js'

const deviceCount = (n) => n + (n === 1 ? ' device' : ' devices')
const contains = (rows, slot) => rows.some((d) => d.slot === slot)
const privacyNote = (s) =>
  fine(
    s.browser || s.demo
      ? 'Messages are encrypted. '
      : 'Your shared service carries encrypted messages. ',
    'Anyone with the shared history can see who chatted, when and the size of each message.',
  )

export function chatDevices(a, chat, messages) {
  const { s } = a
  const members = chat.members
  const previous = messages.findLast((e) => e.author === s.user && e.body.type === 'mail')
  // A copy of a previous envelope is only a baseline for this reminder.
  // Use the current graph to select recipients every time.
  const sentTo = previous?.body.box.keys.map((k) => k.slot).sort()
  chat.reviewed ??= sentTo
  const view = deviceDelta(s.net, members, chat.reviewed)
  chat.reviewed ??= view.slots
  const added = view.added.filter((d) => d.slot !== s.slot)
  const review = () => a.show('audience', { chat })
  const changed = added.length > 0
  // A review alone doesn't dismiss the reminder. Only shorten the header
  // if this device has already sent to this exact set of receiving devices.
  const repeat =
    previous &&
    (previous.grant ?? previous.author) === s.slot &&
    !changed &&
    sentTo.length === view.slots.length &&
    sentTo.every((slot, i) => slot === view.slots[i])
  const people = new Set(added.map((d) => d.owner))
  const names = [...people].map((k) => (k === s.user ? 'you' : s.person(k).name)).join(', ')
  const info = changed
    ? warn(
        strong(
          'New receiving ' + (added.length === 1 ? 'device' : 'devices') + ' for ' + names + '. ',
        ),
        'Check before sending anything else. Your draft stays here. ',
        btn('Review devices', review, 'text', 'ShieldCheck'),
      )
    : btn(
        [deviceCount(view.slots.length) + ' · Who can read this?', icon('ChevronRight')],
        review,
        'text deviceLine',
        'ShieldCheck',
        { 'aria-label': 'Who can read this?' },
      )
  return { info, privacy: !repeat && privacyNote(s), slots: view.slots, changed, review }
}

function card(a, device, added) {
  const { owner, slot } = device
  const own = owner === a.me
  return div(
    'deviceItem',
    row(
      icon(slot === owner ? 'MonitorSmartphone' : 'Smartphone'),
      div(
        '',
        strong(publicDeviceName(a.s, device.owner, device.slot)),
        added && fine('New for this conversation'),
        slot === a.s.slot && fine('This device'),
        device.since !== null && fine('Added ' + new Date(device.since).toLocaleDateString()),
      ),
    ),
    btn('Compare words', () => a.show('deviceWords', { owner, slot }), 'text', null, {
      'aria-label':
        'Compare ' +
        (own ? 'your' : a.s.person(owner).name + '’s') +
        ' ' +
        (slot === owner ? 'original' : 'linked') +
        ' device',
    }),
  )
}

function personDevices(a, id, devices, added, group) {
  const name = id === a.me ? 'You' : a.s.person(id).name
  const changed = devices.filter((d) => contains(added, d.slot))
  const list = div(
    'deviceList',
    devices.map((d) => card(a, d, contains(changed, d.slot))),
  )
  const summary = row(
    face(a.s, id, 34),
    strong(h('bdi', null, name)),
    fine(deviceCount(devices.length) + (changed.length ? ' · ' + changed.length + ' new' : '')),
  )
  return group
    ? h(
        'details',
        { class: 'localSetup', open: !!changed.length },
        h('summary', null, summary),
        list,
      )
    : stack(summary, list)
}

export function audience(a, m) {
  const { s } = a
  const chat = m.chat
  if (chat && !s.canChat(chat.members))
    return stack(title('Receiving devices'), warn('This conversation is no longer available.'))
  if (!chat && !a.v.linked(m.id))
    return stack(title('Receiving devices'), warn('This profile is outside your network.'))
  const members = chat
    ? [...chat.members.filter((id) => id !== a.me), a.me]
    : m.invitation
      ? [m.id, a.me]
      : [m.id]
  const view = deviceDelta(s.net, members, chat?.reviewed)
  const tip = s.net.tip
  m.keep = () => s.net.tip === tip && (!chat || s.canChat(members))
  const added = view.added.filter((d) => d.slot !== s.slot)
  const changed = !!added.length
  const accept = () => {
    if (a.modal !== m || !m.keep()) throw Error('Check the conversation again.')
    checkAudience(s.net, chat.members, view.slots)
    chat.reviewed = view.slots
    a.back()
  }
  return stack(
    title(
      m.invitation
        ? 'Who can read the invitation?'
        : chat
          ? 'Who can read this?'
          : 'Receiving devices',
    ),
    p(
      m.invitation
        ? 'The invitation goes to the active devices for both of you. Agreeing to share the details makes them public.'
        : chat
          ? 'Messages, letters and media go to every active device listed here, including yours.'
          : 'These devices can receive new messages for this profile.',
    ),
    chat && !m.invitation && privacyNote(s),
    changed &&
      warn(
        strong(deviceCount(added.length) + ' added. '),
        'If you weren’t expecting this, check with the person another way.',
      ),
    view.removed.length > 0 &&
      fine(deviceCount(view.removed.length) + ' removed. Copies already received can remain.'),
    members.map((id) =>
      personDevices(
        a,
        id,
        view.devices.filter((d) => d.owner === id),
        added,
        members.length > 2,
      ),
    ),
    fine(
      'Based on the signed updates you have. Other devices may be missing. Anyone with a backup may hold another copy of a key.',
    ),
    (changed || (m.attachment && (view.removed.length || view.added.length))) && [
      btn('Use these devices', accept, 'primary', 'Check'),
      fine('This returns you to your draft. Nothing is sent.'),
    ],
    !chat &&
      !m.invitation &&
      btn(
        'They lost a device',
        () => a.show('lostDevice', { id: m.id }),
        'secondary',
        'Smartphone',
      ),
    chat &&
      !s.demo &&
      btn('Manage my devices', () => a.show('devices'), 'text', 'MonitorSmartphone'),
    btn(
      m.invitation
        ? 'Back to invitation'
        : m.attachment
          ? 'Back to attachment'
          : chat
            ? 'Back to conversation'
            : 'Back to profile',
      () => a.back(),
      'text',
      'ArrowLeft',
    ),
    link('guide.html#device-words', 'About device words'),
  )
}

export function deviceWords(a, m, signal) {
  const { owner, slot } = m
  const { s } = a
  const own = owner === a.me
  if (s.net.forks.has(owner) || (!own && !a.v.linked(owner)))
    return stack(
      title('Device unavailable'),
      warn('Check the latest profile and link before comparing.'),
    )
  const device = activeDevices(s.net, owner).find((d) => d.slot === slot)
  if (!device)
    return stack(
      title('Device removed'),
      note('This device can no longer receive new messages here.'),
    )
  const here = slot === s.slot
  return stack(
    title(here ? 'This device' : 'Compare a device'),
    row(face(s, owner, 44), strong(s.person(owner).name)),
    sub(publicDeviceName(a.s, device.owner, device.slot)),
    p(
      here
        ? 'Ask your contact to open your profile, choose Receiving devices and find this device.'
        : 'Ask the person holding this device to open Settings → Devices → Compare this device.',
    ),
    comparison(deviceFingerprint(s.net, owner, slot), (m.comparison ??= {}), signal, {
      device: true,
    }),
    warn(
      'Stop if the words differ. These words identify the recorded keys. Anyone with the public record can display a copy. They can’t prove who controls the device.',
    ),
    btn('Done', () => a.back(), 'secondary', 'Check'),
    !own && btn('They lost a device', () => a.show('lostDevice', { id: owner }), 'text'),
  )
}

export function lostDevice(a, m) {
  const { s } = a
  const { id } = m
  if (id === a.me) {
    const linked =
      s.primary && !s.frozen ? activeDevices(s.net, id).filter((d) => d.slot !== id) : []
    return stack(
      title('Lost a device?'),
      askForLock(a),
      sub('A linked phone or computer'),
      p(
        'Use your original device to remove it. Send the update to your contacts so they stop sending new messages to it. Old copies can remain.',
      ),
      linked.map((d) =>
        btn(
          'Remove ' + (s.prefs.labels.get(d.slot) || publicDeviceName(s, d.owner, d.slot)),
          () => a.show('removeDevice', { slot: d.slot }),
          'secondary danger',
          'Trash2',
        ),
      ),
      s.primary &&
        !s.frozen &&
        !linked.length &&
        fine('There are no other active devices in this copy.'),
      sub('The original device'),
      warn(
        'A backup can’t disable a lost original. If someone else may have its keys, stop using that profile. Tell friends another way to block it.',
      ),
      p(
        'Make a new profile in a different browser or on a new device. Meet each friend again. Only restore a backup if the original and its keys are safe and the old copy is out of use.',
      ),
      link('guide.html#recovery', 'Read the recovery guide'),
      btn('Back to devices', () => a.back(), 'text', 'ArrowLeft'),
    )
  }
  if (!a.v.linked(id))
    return stack(title('Check the profile'), warn('This profile is no longer in your network.'))
  return stack(
    title('Help ' + s.person(id).name),
    warn(
      'First, check in person or another way you trust. Someone else might be using this profile. Avoid sending anything sensitive for now.',
    ),
    helpFriend(a, id),
    sub('They lost a linked device'),
    p(
      'Ask them to remove it from Settings → Devices on the original. Get their signed update. Check that the missing device is gone before you send another message.',
    ),
    s.browser &&
      !s.frozen &&
      btn('Exchange updates', () => a.show('transfer'), 'secondary', 'RefreshCw'),
    sub('The original may be unsafe'),
    p(
      'Only they can start a new profile. You can block the old one and link again in person. You can’t reset their keys or sign for them.',
    ),
    s.primary && !s.frozen
      ? btn(
          'Preview blocking the old profile',
          () => a.show('cut', { id, replacement: true }),
          'secondary',
          'ShieldCheck',
        )
      : fine('Open your original device to block the old profile.'),
    link('guide.html#recovery', 'More about recovery'),
  )
}

export function replacement(a, m) {
  const { s } = a
  const { id } = m
  if (!s.net.blocks.has(a.me + '/' + id))
    return stack(title('Check the old profile'), warn('This profile is no longer blocked.'))
  return stack(
    title('Old profile blocked'),
    p(
      'The old profile for ',
      strong(s.person(id).name),
      ' stays blocked. Share your update with your contacts. Copies of older messages may still be readable.',
    ),
    note(
      'Have them create a new profile. Meet in person and compare the words on your screens. A matching name alone tells you very little.',
    ),
    p(
      'You’ll start with a fresh link. Conversations, follows and other links stay with the old profile.',
    ),
    !s.frozen &&
      btn(
        'Meet their new profile',
        () => {
          if (!s.net.blocks.has(a.me + '/' + id)) throw Error('Check the old profile first.')
          a.show('link', { replacing: id })
        },
        'primary',
        'QrCode',
      ),
    fine('Come back later from My network → Blocked → Meet again.'),
    btn('Done', () => a.dismiss(), 'text', 'Check'),
  )
}
