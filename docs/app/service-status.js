// SPDX-License-Identifier: AGPL-3.0-only

import {
  h,
  div,
  p,
  btn,
  title,
  sub,
  icon,
  stack,
  note,
  strong,
  fine,
  copyText,
  toast,
} from './dom.js'
import { relayUsage } from './storage.js'
import { comparison } from './compare.js'
import { fingerprint } from '../protocol/words.js'
import { decode } from '../protocol/events.js'

// A service can deny a removed device before it gets the signed change.
// Denial alone doesn't tell us whether the device or the group lost access.
export function accessPaused(s) {
  return s.primary
    ? 'This service couldn’t confirm access. Messages and calls are paused. Check with the person who runs the service.'
    : 'This device can’t reach the group. Check Settings → Devices on your original device. If this one is still listed, ask the person who runs the service.'
}

const effects = {
  normal: ['Working normally', 'The service isn’t reporting any delays.'],
  busy: ['Older updates may take longer', 'New messages go first while the service catches up.'],
  light: [
    'Files and invites paused',
    'You can still send short messages and read older files. Larger changes will have to wait.',
  ],
  chat: [
    'Chat has priority',
    'Short messages and links between people still work. Posts, replies, files and new invitations are paused.',
  ],
  safety: [
    'Sending is paused',
    'Keep your drafts. The service is saving its remaining room for blocking, unlinking, removals and device revocation. Even these can fail if it fills up.',
  ],
}
const reasons = {
  disk: [
    'The shared computer is low on disk space.',
    'Check free space on the drive holding the service. Move unrelated files and old backups to another drive. Keep the live database and its companion files together.',
  ],
  memory: [
    'The shared computer needs more memory.',
    'Try closing other programs. Check the memory allowance and leave room for the rest of the computer.',
  ],
  slow: [
    'The shared computer is taking longer to respond.',
    'Let other work on this computer finish. If delays keep coming back, check its processor load.',
  ],
  traffic: [
    'Several people are catching up at once.',
    'Give downloads a chance to finish. If this happens often, check the upload speed and connections on the shared computer.',
  ],
  history: [
    'The group is running low on space for signed history.',
    'Make a backup, then check the group’s limit and what everyone’s devices can hold. Removing posts won’t shrink the signed history.',
  ],
  storage: [
    'The service had trouble saving a change.',
    'Check whether the database drive is connected, has free space and allows the service to write. Look for a confirmed save before trying again.',
  ],
}
const forecast = (days) =>
  'At this pace, the space for new history could run out ' +
  (days < 2 ? 'within a day.' : 'in about ' + days + ' days.') +
  ' This is an estimate. Older messages won’t be deleted to make room.'
export const pausedFiles = (s) =>
  !s.offline && ['light', 'chat', 'safety'].includes(s.serviceAccess?.service?.level)
function situation(s) {
  if (!s.restricted) return
  const report = s.serviceAccess?.service
  if (!report) return
  const { contact, level, reason, days, seen, lasting, recovering } = report
  const mine = contact === s.user
  const known =
    contact &&
    !s.net.blocked(s.user, contact) &&
    !s.prefs.muted.has(contact) &&
    s.net.people.get(contact)
  const name = known?.name
  const history = relayUsage(s)
  const files = s.fileStorage
  const fullFiles = files?.bytes >= files?.byteLimit
  const nearFiles = files?.bytes >= 0.8 * files?.byteLimit
  const offline = s.offline
  const issue = !offline && (level !== 'normal' || days !== null || history?.near || nearFiles)
  const headline = offline
    ? 'Waiting for a connection'
    : level !== 'normal'
      ? effects[level][0]
      : history?.full
        ? 'Shared history has reached its limit.'
        : history?.near
          ? 'Shared history is almost full.'
          : days !== null
            ? 'Plan for more history space'
            : fullFiles
              ? 'Temporary file space is full'
              : nearFiles
                ? 'Temporary file space is almost full'
                : effects.normal[0]
  const detail = offline
    ? 'We can’t check the service right now. Try again when you have a connection.'
    : level !== 'normal'
      ? effects[level][1]
      : days !== null
        ? forecast(days)
        : history?.near
          ? 'Keep a current backup. Removing posts won’t free this space.'
          : nearFiles
            ? 'You can keep sending text. Files expire on their own schedule.'
            : effects.normal[1]
  const attention =
    issue &&
    !recovering &&
    (lasting ||
      reason === 'disk' ||
      reason === 'storage' ||
      reason === 'history' ||
      level === 'safety' ||
      history?.near ||
      nearFiles ||
      days !== null)
  return {
    ...report,
    name,
    mine,
    offline,
    headline,
    detail,
    issue,
    attention,
    history,
    nearFiles,
    informed: !!(seen && name && !offline),
  }
}
function byline(x) {
  if (x.offline) return 'Check with the friend who invited you in another app.'
  if (x.recovering) return 'Recovering. Things will come back a little at a time.'
  if (x.informed)
    return x.mine
      ? 'You’ve let everyone know you saw this.'
      : [h('bdi', null, x.name), ' has seen this. No need to follow up right now.']
  if (!x.attention) return 'Give it a moment. It will adjust on its own.'
  if (x.mine) return 'Please check with whoever runs the shared computer.'
  if (x.name) return ['Let ', h('bdi', null, x.name), ' know if they haven’t heard.']
  return 'Let the person who invited you know.'
}

// Update just this small region while a person is typing, recording,
// reviewing a photo or reading a conversation. Never rebuild their form.
function paint(a, region) {
  const x = situation(a.s)
  const inside = region.dataset.serviceNotice === 'inside'
  region.hidden = !x?.issue
  if (region.hidden) return region.replaceChildren()
  const label = inside ? x.headline : [strong(x.headline), h('span', null, byline(x))]
  const description = inside ? 'active-service-notice' : 'main-service-notice'
  const button = btn(
    [
      h('span', { id: description }, label),
      h('span', { class: 'statusMore' }, 'Details', icon('ChevronRight')),
    ],
    () => a.show('serviceStatus'),
    'statusButton' + (x.recovering ? ' easing' : ''),
    x.recovering ? 'RefreshCw' : 'CircleAlert',
    { 'aria-label': 'Service status', 'aria-describedby': description },
  )
  region.replaceChildren(button)
  if (!inside && x.history?.near)
    region.append(btn('Review storage', () => a.show('storage'), 'text'))
}
export function serviceNotice(a, inside = false) {
  if (!a.s.restricted) return
  const region = h('div', {
    'data-service-notice': inside ? 'inside' : 'main',
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  })
  paint(a, region)
  return region
}
export function updateService(a) {
  const status = a.s.serviceAccess?.service
  const current = a.modal
  const back = a.lastLevel && a.lastLevel !== 'normal' && status?.level === 'normal' && !a.s.offline
  a.lastLevel = status?.level
  for (const node of document.querySelectorAll('[data-service-notice]')) paint(a, node)
  if (current?.kind === 'serviceStatus' && !current.saving) a.renderModal(true)
  if (current?.kind === 'invitePerson' && !current.invite) a.renderModal(true)
  if (back && !document.querySelector('.toast'))
    toast('Service back to normal. Check your draft before sending.')
}

function copyNote(x) {
  const text =
    'Could you check the group’s 302.social service? ' +
    (x.offline
      ? 'I can’t reach it at the moment.'
      : (reasons[x.reason]?.[0] ?? x.headline) + (x.days !== null ? ' ' + forecast(x.days) : ''))
  return h(
    'details',
    { class: 'localSetup' },
    h('summary', null, 'Share a note with the organizer'),
    p(text),
    btn('Copy note', () => copyText(text), 'text', 'Copy'),
    fine('Share this yourself. Nothing is sent automatically.'),
  )
}
function help(a, m, signal, x) {
  const { s } = a
  const owner = s.primary && !s.frozen && s.serviceAccess.canInvite && !x.offline
  const talk = x.name && !x.mine && s.canTalk(x.contact) && x.level !== 'safety'
  const save = async (operation) => {
    if (m.saving) return
    m.saving = true
    try {
      await operation()
    } finally {
      m.saving = false
      if (a.modal === m) a.renderModal(true)
    }
  }
  const open = () => {
    const prev = a.modals.at(-2)
    if (prev?.kind === 'chat' && prev.members.length === 2 && prev.members.includes(x.contact))
      a.back()
    else if (s.canTalk(x.contact)) a.show('chat', { id: x.contact })
  }
  if (x.mine)
    return stack(
      sub('You’re the service contact'),
      x.offline
        ? fine('You can update this when the service is back.')
        : p(
            'Everyone on this service can see your name and public profile key here. Only people connected to you can message you.',
          ),
      x.issue &&
        x.incident &&
        !x.seen &&
        owner && [
          btn(
            'Let people know I’ve seen this',
            () => save(() => s.serviceAccess.acknowledge(x.incident, signal)),
            'primary',
            'Check',
          ),
          fine(
            'Shows a note here for up to two hours. A new or worsening issue needs a fresh check.',
          ),
        ],
      owner
        ? btn(
            'Stop being the contact',
            () => save(() => s.serviceAccess.setContact(false, signal)),
            'text',
          )
        : !x.offline && fine('Use your original device to change this.'),
    )
  if (x.name)
    return stack(
      sub('Who can help'),
      p(
        h('bdi', null, x.name),
        x.offline ? ' was the last listed contact.' : ' is listed by this service.',
      ),
      talk && !x.informed && btn('Open conversation', open, 'secondary', 'MessageCircle'),
      !talk && fine('Use the way you got your invitation to reach them.'),
      (x.offline || (x.attention && !x.informed)) && copyNote(x),
    )
  return stack(
    sub('Who can help'),
    p('Ask the person who invited you. They can reach whoever runs the shared computer.'),
    owner &&
      !x.contact && [
        fine(
          'You can volunteer. Everyone on this service, including people you haven’t linked with, will see your name and public profile key. You can withdraw anytime.',
        ),
        btn(
          'Be the service contact',
          () => save(() => s.serviceAccess.setContact(true, signal)),
          'secondary',
          'UserRound',
        ),
      ],
    (x.offline || x.attention) && copyNote(x),
  )
}

export function serviceStatus(a, m, signal) {
  const { s } = a
  const x = situation(s)
  const compare =
    s.restricted &&
    s.net.tip &&
    btn('Compare saved history', () => a.show('compareHistory'), 'text', 'ShieldCheck')
  m.keep = () => m.saving
  if (!x)
    return stack(
      title('Service status'),
      p('No current report. Ask the person who invited you if you need help.'),
      compare,
      btn('Check for updates', () => s.refresh(), 'secondary', 'RefreshCw'),
    )
  const reason = reasons[x.reason]
  const host = x.mine || s.serviceAccess.canInvite
  const box = x.issue || x.offline ? 'warning' : 'notice'
  return stack(
    title('Service status'),
    div(
      box + ' serviceSummary',
      strong(x.headline),
      p(x.detail),
      (x.issue || x.offline) && p(byline(x)),
    ),
    !x.offline && reason && p(reason[0]),
    !x.offline && x.days !== null && x.detail !== forecast(x.days) && p(forecast(x.days)),
    help(a, m, signal, x),
    !x.offline &&
      x.history && [
        sub('Group allowance used'),
        div(
          'serviceUsage',
          space(
            'History',
            Math.max(
              x.history.bytes / x.history.byteLimit,
              x.history.records / x.history.recordLimit,
            ),
          ),
          s.fileStorage && space('Files', s.fileStorage.bytes / s.fileStorage.byteLimit),
        ),
        x.reason === 'disk' &&
          fine(
            'The computer needs space for other things too. Its drive can fill up before your group reaches these limits.',
          ),
        btn('Storage and backups', () => a.show('storage'), 'text', 'HardDrive'),
      ],
    (x.issue || host || x.offline) &&
      h(
        'details',
        { class: 'localSetup', open: host && x.attention },
        h('summary', null, 'If you run this service'),
        stack(
          x.offline
            ? p(
                'Check that the computer is awake, online and running the service. Check its secure address from another connection.',
              )
            : reason
              ? p(reason[1])
              : x.nearFiles
                ? p(
                    'Check the file allowance and the free space on the drive. Save important files separately before they expire.',
                  )
                : x.issue
                  ? p(reasons.history[1])
                  : p(
                      'Keep the computer awake and make a separate, protected backup of the database.',
                    ),
          fine(
            'A new volunteer can host another group. Your group’s history stays on the current service unless you arrange a move together.',
          ),
          h(
            'a',
            { href: 'host.html#care', class: 'text', target: '_blank', rel: 'noreferrer' },
            'Host, back up or move a group',
          ),
        ),
      ),
    x.offline && btn('Try again', () => s.refresh(), 'secondary', 'RefreshCw'),
    compare,
    fine(
      'Reported by ',
      h('bdi', { dir: 'ltr', class: 'selectable' }, s.base),
      '. Check with someone you know before sharing private information.',
    ),
  )
}
export function compareHistory(a, m, signal) {
  const { s } = a
  const titleNode = title('Compare saved history')
  const position = s.prefs.transport.get('relayPosition')
  // People can join a service after their device made its own profile first.
  // Only the service's order of the same verified events matches its backup.
  const tip = position?.tip ?? s.net.tip
  if (
    !s.restricted ||
    !tip ||
    (position && (position.source !== s.base || position.local !== s.net.tip))
  )
    return stack(titleNode, p('Check your service and saved history before comparing.'))
  return stack(
    titleNode,
    p(
      'Use this check with someone restoring your group’s service. Confirm the address and number of saved changes first.',
    ),
    note(
      h('bdi', { dir: 'ltr', class: 'selectable' }, s.base),
      p(
        strong(
          s.net.events.size.toLocaleString() +
            ' signed ' +
            (s.net.events.size === 1 ? 'change' : 'changes'),
        ),
      ),
    ),
    s.offline &&
      fine('This is the last copy on this device. Ask everyone if there have been later changes.'),
    comparison(fingerprint(decode(tip)), (m.history ??= {}), signal, { history: true }),
    p(
      'Give the volunteer only these public words. Never share a passphrase, invitation or profile backup.',
    ),
    fine(
      'If the words match, the two copies agree on signed history. Check for newer changes and removed devices with the group before anyone reconnects.',
    ),
  )
}
function space(name, ratio) {
  const value = Math.min(100, Math.floor(ratio * 100))
  return div(
    'serviceMeter',
    h('span', null, name),
    h('meter', { value, min: 0, max: 100, 'aria-label': name + ' used' }),
    strong(value === 0 && ratio > 0 ? '<1%' : value + '%'),
  )
}
