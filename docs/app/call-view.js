// SPDX-License-Identifier: AGPL-3.0-only
import { h, div, stack, btn, fine, p, title, note, warn, strong, face } from './dom.js'
import { trace, traceFailure } from './diagnostics.js'
import { requestCallMedia, stopMedia } from './calls.js'
import { displayNames } from './conversations.js'
import { endpoint } from '../protocol/live.js'
import { checkAudience } from '../protocol/audience.js'

function permissionHelp(name, video, cameraOnly = false) {
  const inputs = cameraOnly ? 'camera' : video ? 'microphone and camera' : 'microphone'
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return warn('Couldn’t find your ' + inputs + '. Check your device and try again.')
  if (name === 'NotReadableError' || name === 'AbortError')
    return warn('Another app may be using your ' + inputs + '. Close it and try again.')
  if (!['NotAllowedError', 'SecurityError'].includes(name))
    return warn('Couldn’t start your ' + inputs + '. Check your device and try again.')
  return stack(
    p('Allow access to your ' + inputs + ' to continue.'),
    fine(
      'No prompt? Open the site controls next to the web address and clear any block for 302.social.',
    ),
    /Android/.test(navigator.userAgent) &&
      fine(
        'Also check Android Settings → Apps → ' +
          (/Firefox/.test(navigator.userAgent) ? 'Firefox' : 'your browser') +
          ' → Permissions.',
      ),
  )
}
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
    a.show('placeCall', { members: m.members, video, expected: access.slots, request: true })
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
  if (
    !globalThis.RTCPeerConnection ||
    !globalThis.WebSocket ||
    !navigator.mediaDevices?.getUserMedia
  )
    return stack(title(heading), warn('This browser can’t make calls. Try another device.'))
  const state = h('div', { role: 'status' }, 'Connecting…')
  const controls = div('row')
  const localStatus = fine()
  localStatus.hidden = true
  let busy = false,
    local
  const progress = new Map()
  let timer, deadline, unsubscribe
  let cancelled = false
  const alive = () =>
    !cancelled && !s.closed && !signal.aborted && a.modal === m && m.kind === 'placeCall'
  const stop = () => {
    localStatus.hidden = true
    stopMedia(local)
    local = null
    clearTimeout(deadline)
    clearInterval(timer)
    unsubscribe?.()
    if (live.dialing === m.members) {
      live.dialProgress = null
      live.dialing = null
      if (!live.enabled) live.suspend('off')
    }
  }
  signal.addEventListener('abort', stop, { once: true })
  window.addEventListener(
    'pagehide',
    () => {
      cancelled = true
      stop()
    },
    { signal, once: true },
  )
  const retry = (video) => {
    m.request = true
    m.video = video
    a.renderModal()
  }
  const failed = (message) => {
    stop()
    if (!alive()) return
    trace('call', 'failed')
    state.textContent = message
    controls.replaceChildren(
      btn('Try again', () => retry(m.video), 'primary'),
      btn('Back to chat', () => a.back(), 'text'),
    )
  }
  const connect = async () => {
    if (!alive() || busy) return
    if (!s.canChat(m.members)) return failed('This conversation is no longer available.')
    if (live.state === 'tab')
      return failed('Another tab is handling calls. Use that tab or close it and try again.')
    if (navigator.onLine === false || live.state === 'offline')
      return failed('You’re offline. Reconnect and try again.')
    if (live.state !== 'on') {
      state.textContent = 'Connecting to the call service…'
      return
    }
    const { absent } = calls.route(m.members)
    if (absent.length) {
      const missing = displayNames(s, absent)
      if (absent.every((id) => progress.get(id) === 'away'))
        state.textContent = 'Waiting for ' + missing + ' to open and unlock 302…'
      else if (absent.some((id) => progress.get(id) === 'connecting'))
        state.textContent = 'Setting up the call with ' + missing + '…'
      else state.textContent = 'Connecting to ' + missing + '…'
      for (const id of absent) live.reach(id, true)
      return
    }
    busy = true
    clearTimeout(deadline)
    state.textContent = 'Starting call…'
    try {
      checkAudience(s.net, m.members, m.expected)
      await calls.start(m.members, m.video, signal, local, (c) => {
        local = null
        m.kind = 'call'
        m.id = c.data.id
        a.renderModal()
      })
    } catch (error) {
      traceFailure('call', error)
      failed(error.message)
    }
  }
  m.keep = () => true
  controls.append(btn('Cancel', () => a.back(), 'secondary'))
  const prepare = async () => {
    if (navigator.onLine === false || live.state === 'offline')
      return failed('You’re offline. Reconnect and try again.')
    if (live.state === 'tab')
      return failed('Another tab is handling calls. Use that tab or close it and try again.')
    trace('call', 'begin')
    state.textContent = m.video
      ? 'Allow microphone and camera access to start video.'
      : 'Allow microphone access to start the call.'
    try {
      const stream = await requestCallMedia(m.video)
      if (!alive()) return stopMedia(stream)
      local = stream
      localStatus.hidden = false
      localStatus.textContent = m.video
        ? 'Your microphone and camera are on. No one can see or hear you until they answer.'
        : 'Your microphone is on. No one can hear you until they answer.'
    } catch (error) {
      if (!alive()) return
      traceFailure('call', error)
      state.replaceChildren(permissionHelp(error.name, m.video))
      controls.className = 'stack'
      controls.replaceChildren(
        btn('Ask again', () => retry(m.video), 'primary'),
        ...(m.video ? [btn('Use voice instead', () => retry(false), 'secondary', 'Phone')] : []),
        btn('Cancel', () => a.back(), 'text'),
      )
      return
    }
    if (calls.current) return failed('You have another call. Answer or decline it first.')
    state.textContent = 'Connecting…'
    live.dialing = m.members
    live.dialProgress = (owner, result) => {
      if (!alive() || busy || owner === s.user || !m.members.includes(owner)) return
      // A second device being away mustn't hide a responding phone.
      if (progress.get(owner) === 'connecting' || progress.get(owner) === result) return
      progress.set(owner, result)
      trace(
        'call',
        result === 'away' ? 'off' : result === 'connecting' ? 'starting' : 'NetworkError',
      )
      void connect()
    }
    if (!live.controller && live.state !== 'tab') live.suspend('off')
    live.update()
    deadline = setTimeout(() => {
      const { absent } = calls.route(m.members)
      if (absent.length && absent.every((id) => progress.get(id) === 'away'))
        failed(
          'No device answered for ' +
            displayNames(s, absent) +
            '. Ask them to open the latest 302 and unlock it.',
        )
      else if (absent.some((id) => progress.get(id) === 'connecting'))
        failed('A device responded, but the call couldn’t connect. Try another network.')
      else failed('Couldn’t reach the other devices. Check your connection and try again.')
    }, 30000)
    timer = setInterval(connect, 3000)
    unsubscribe = live.subscribe(connect)
    void connect()
  }
  // Rendering an old panel again must never reopen the camera.
  if (m.request) {
    m.request = false
    void prepare()
  } else failed('Call paused.')
  return stack(title(heading + ' · ' + names), state, localStatus, controls)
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
  if (calls.incoming && c.issue)
    return stack(
      title('Answer ' + c.names.get(c.data.host)),
      permissionHelp(c.issue.name, c.issue.video),
      btn('Ask again', () => calls.accept(c.issue.video), 'primary'),
      c.issue.video && btn('Use voice instead', () => calls.accept(false), 'secondary', 'Phone'),
      end(a),
    )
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
    c.cameraError && permissionHelp(c.cameraError, true, true),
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
        calls.video ? 'Camera off' : c.cameraError ? 'Ask again' : 'Camera on',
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
