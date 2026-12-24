// SPDX-License-Identifier: AGPL-3.0-only
import { h, div, stack, btn, fine, p, title, note, warn, strong, face } from './dom.js'
import { status } from './live-view.js'
import { displayNames } from './conversations.js'
import { endpoint } from '../protocol/live.js'
import { checkAudience } from '../protocol/audience.js'

function end(a) {
  return btn(
    a.calls.incoming ? 'Decline' : 'End call',
    () => a.calls.stop(a.calls.incoming ? 'Call declined.' : 'Call ended.'),
    'hangUp',
    'PhoneOff',
  )
}
export function callBar(a) {
  const { calls } = a
  const c = calls.current
  if (!c || a.modal?.kind === 'call') return null
  const heading = calls.incoming
    ? c.names.get(c.data.host) + ' is calling'
    : calls.active
      ? (calls.mic ? 'Mic on' : 'Muted') + (calls.video ? ' · Camera on' : ' · Voice')
      : 'Starting call…'
  return div(
    'callBar',
    h('span', { role: 'status' }, heading),
    btn(
      calls.incoming ? 'View call' : 'Return to call',
      () => a.show('call', { id: c.data.id }),
      'text',
      'Phone',
    ),
    end(a),
  )
}
export function callActions(a, m, access) {
  if (a.s.demo) return null
  const open = (video) => {
    if (a.calls.current) return a.show('call', { id: a.calls.current.data.id })
    if (access.changed) return access.review()
    a.show('placeCall', { members: m.members, video, expected: access.slots })
  }
  return div(
    'row callActions',
    btn(
      h('span', null, 'Voice', h('span', null, ' call')),
      () => open(false),
      'secondary compact',
      'Phone',
      { 'aria-label': 'Voice call' },
    ),
    btn(
      h('span', null, 'Video', h('span', null, ' call')),
      () => open(true),
      'secondary compact',
      'Video',
      { 'aria-label': 'Video call' },
    ),
  )
}
export function placeCall(a, m, signal) {
  const { calls, live, s } = a
  const names = displayNames(
    s,
    m.members.filter((k) => k !== s.user),
  )
  const heading = m.video ? 'Video call' : 'Voice call'
  if (!s.canChat(m.members))
    return stack(title(heading), warn('Everyone needs a current path to everyone else.'))
  try {
    checkAudience(s.net, m.members, m.expected)
  } catch {
    return stack(
      title(heading),
      warn('The devices changed. Return to the conversation to check them.'),
      btn('Back to messages', () => a.back(), 'text'),
    )
  }
  if (!s.prefs.live)
    return stack(
      title(heading),
      p(
        'Set up direct connections on both devices to call ',
        strong(names),
        '. The microphone and camera stay off until you start a call.',
      ),
      btn('Set up direct connections', () => a.show('live'), 'primary', 'Radio'),
      btn('Back to messages', () => a.back(), 'text'),
    )
  const availability = div('')
  const call = btn(
    'Start ' + heading.toLowerCase(),
    async () => {
      if (calls.current) return
      if (a.modal !== m) return
      checkAudience(s.net, m.members, m.expected)
      // The original user gesture is preserved while starting the call.
      const job = calls.start(m.members, m.video)
      try {
        await job
      } finally {
        if (a.modal === m && calls.current) {
          m.kind = 'call'
          m.id = calls.current.data.id
          a.renderModal()
        }
      }
    },
    'primary',
    m.video ? 'Video' : 'Phone',
  )
  const retry = () => {
    for (const id of m.members) if (id !== s.user) live.reach(id, true)
  }
  retry()
  status(live, signal, () => {
    const { absent } = calls.route(m.members)
    call.disabled = !!absent.length || !!calls.current
    availability.replaceChildren(
      absent.length
        ? note(
            'Waiting for a direct connection to ' +
              displayNames(s, absent) +
              '. Ask them to open 302.social with direct connections on. ',
            btn('Try again', retry, 'text'),
          )
        : note('Everyone is connected.'),
    )
  })
  return stack(
    title(heading),
    p('Call ', strong(names), '?'),
    availability,
    p(
      m.video
        ? 'This uses your microphone and camera. You can turn either off during the call.'
        : 'This uses your microphone. You can add video later.',
    ),
    fine(
      'Only people who answer receive your audio or video. A participant can still record what they see and hear.',
    ),
    call,
    btn('Back to messages', () => a.back(), 'text'),
  )
}

function tile(a, c, slot, signal) {
  const own = slot === a.s.slot
  const member = c.joins.get(slot)
  const showVideo = own ? a.calls.video : member?.video
  const video = h('video', {
    playsinline: true,
    muted: true,
    autoplay: true,
    'aria-label': own ? 'Your camera' : c.names.get(slot) + ' camera',
  })
  const state = c.left.has(slot)
    ? 'Left'
    : !own && !member
      ? 'Waiting'
      : (own ? a.calls.mic : member.mic)
        ? 'Mic on'
        : 'Muted'
  const stream = own ? c.stream : member?.videoStream
  if (showVideo && stream) {
    video.muted = true
    video.srcObject = stream
    signal.addEventListener(
      'abort',
      () => {
        video.srcObject = null
      },
      { once: true },
    )
    void video.play().catch(() => {})
  }
  const who = endpoint(a.s.net, slot)?.owner
  return div(
    'callTile' + (own ? ' self' : ''),
    showVideo ? video : face(a.s, who, 54),
    div('tileLabel', strong(own ? 'You' : c.names.get(slot)), fine(state)),
  )
}
export function call(a, m, signal) {
  const { calls } = a
  const c = calls.current
  if (!c || m.id !== c.data.id) {
    return stack(
      title('Call finished'),
      note(calls.last || 'This call is over.'),
      btn('Done', () => a.back(), 'primary', 'Check'),
    )
  }
  const names = c.others.map((slot) => c.names.get(slot)).join(', ')
  if (calls.incoming)
    return stack(
      title('Incoming ' + (c.data.video ? 'video' : 'voice') + ' call'),
      p(strong(c.names.get(c.data.host)), ' is calling.'),
      c.others.length > 1 && p('Invited with you · ', names),
      fine(
        'Join with voice to leave your camera off. Other participants can see who joins and can record the call.',
      ),
      btn('Answer with voice', () => calls.accept(false), 'primary', 'Phone'),
      c.data.video && btn('Answer with video', () => calls.accept(true), 'secondary', 'Video'),
      end(a),
    )
  if (!c.stream)
    return stack(title('Starting call'), p('Check your browser’s permission request.'), end(a))
  return stack(
    title(c.phase === 'waiting' ? 'Waiting for an answer' : 'In a call'),
    fine(names),
    div(
      'callGrid',
      [a.s.slot, ...c.others].map((slot) => tile(a, c, slot, signal)),
    ),
    !!c.blockedAudio.size && btn('Play call audio', () => calls.play(), 'secondary', 'Volume2'),
    div(
      'row wrapRow callButtons',
      btn(
        calls.mic ? 'Mute' : 'Unmute',
        () => calls.mute(),
        'secondary compact',
        calls.mic ? 'Mic' : 'MicOff',
      ),
      btn(
        calls.video ? 'Camera off' : 'Camera on',
        () => calls.camera(),
        'secondary compact',
        calls.video ? 'VideoOff' : 'Video',
      ),
      end(a),
    ),
    btn(
      'Message during call',
      () => {
        const back = a.modals.at(-2)
        if (back?.kind === 'chat') a.back()
        else a.show('chat', { members: c.members })
      },
      'text',
      'MessageCircle',
    ),
    fine('Closing this panel keeps the call going. Choose End call to stop sharing.'),
  )
}
