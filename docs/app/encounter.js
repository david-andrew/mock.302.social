// SPDX-License-Identifier: AGPL-3.0-only
import {
  invitation,
  invitationLink,
  invitationText,
  invitationOwner,
  availableInvitation,
  readInvitation,
  ceremony,
} from '../protocol/encounter.js'
import { hostMeeting, joinMeeting } from '../protocol/rendezvous.js'
import { freshNonce } from '../protocol/live.js'
import { frames } from '../protocol/channel.js'
import { transferPrefix } from '../protocol/transfer.js'
import { partPrefix } from '../protocol/qr-parts.js'
import { service, stun } from './live.js'
import { invitationPrefix as groupPrefix, localCode, readServiceInvite } from './service-invite.js'
import { afterMeeting } from './live-view.js'
import { comparison } from './compare.js'
import { pendingButton, refreshAt } from './pending.js'
import { qr, camera } from './qr.js'
import {
  h,
  div,
  stack,
  p,
  title,
  note,
  fine,
  warn,
  btn,
  form,
  submit,
  check,
  area,
  label,
  errorText,
  copyText,
  icon,
  strong,
} from './dom.js'

const descriptions = {
  busy: 'The meeting service is busy. Try again or use the offline option.',
  taken: 'This meeting is already open. Start again on one device.',
  replaced: 'This meeting was opened in another tab.',
  timeout: 'The connection took too long. Try a shared Wi-Fi network or exchange files.',
  away: 'The other device isn’t waiting. Ask them to show a new code.',
  invalid: 'The connection couldn’t be checked. Close both meeting screens and try again.',
  unavailable: 'No direct connection. Try the same Wi-Fi network or exchange files.',
  disconnected: 'The other device disconnected.',
}
function reset(a, m, offline = false) {
  m.dispose?.()
  m.keep = m.dispose = m.encounter = undefined
  if (offline && m.guest) m.expected = invitationOwner(m.guest)
  delete m.guest
  m.offline = offline
  a.renderModal()
}
const step = (done, text) =>
  div('step' + (done ? ' done' : ''), icon(done ? 'CircleCheck' : 'CircleDot'), text)
const offlineWarning =
  'Both choose this option. Your code or file immediately shares all public history, including profiles, posts, links, reports, blocks and who messaged whom.'
function offlineExchange(a, m, online) {
  const steps = stack(
    fine(offlineWarning),
    btn(
      'Use offline exchange',
      () => reset(a, m, true),
      online ? 'secondary' : 'primary',
      'FileUp',
    ),
    btn(
      'Get ready to meet offline',
      () =>
        a.show('offline', {
          resume: () => {
            a.back()
            reset(a, m, true)
          },
        }),
      'text',
      'WifiOff',
    ),
  )
  return online
    ? h(
        'details',
        { class: 'localSetup meetOffline' },
        h('summary', null, 'Meeting offline?'),
        steps,
      )
    : steps
}

export function linkChoice(a, m, signal) {
  if (m.encounter) return m.encounter.render(signal)
  const { s } = a
  const guest = m.guest
  const online = navigator.onLine !== false && window.RTCPeerConnection && window.WebSocket
  async function start(data) {
    if (signal.aborted || a.modal !== m || m.encounter) return
    if (guest) ensureGuest(s, guest)
    const meeting = new Meeting(a, m, !!data.get('stun'))
    m.keep = () => true
    m.dispose = () => meeting.close()
    m.encounter = meeting
    meeting.draw()
    try {
      await meeting.start(guest)
    } catch (e) {
      meeting.fail(e)
    }
  }
  if (guest) {
    try {
      ensureGuest(s, guest)
    } catch (e) {
      return stack(
        title('Meeting unavailable'),
        warn(errorText(e)),
        btn('Start a new meeting', () => reset(a, m), 'secondary', 'QrCode'),
        btn('Close', () => a.dismiss(), 'text'),
      )
    }
    refreshAt(signal, guest.expires, () => a.renderModal())
  }
  return stack(
    title(guest ? 'Meet ' + guest.name + '?' : 'Link up in person'),
    guest
      ? [
          p(
            'Continue only if you’re together. Anyone can choose this name. You’ll check both screens.',
          ),
          fine('Meeting code expires at ' + new Date(guest.expires).toLocaleTimeString() + '.'),
        ]
      : m.replacing
        ? note('Meet their new profile in person. The old profile stays blocked.')
        : pendingButton(a, signal, { id: m.id }),
    online
      ? [
          !guest && p('One of you shows a code. The other scans it.'),
          form(
            start,
            fine(
              'Your friend sees your name, public keys and IP address. ',
              !s.primary && 'Your code shows when you linked this device. ',
              'Sloppy helps you connect, sees your IP address and can recognize repeat visits.',
            ),
            check('stun', 'Let Google help us connect. Google sees my IP address.', {
              checked: s.prefs.transport.get('ice') ?? true,
            }),
            submit(guest ? 'Connect screens' : 'Show or scan a code', guest ? 'Link2' : 'QrCode'),
          ),
          guest && btn('Decline meeting', () => a.dismiss(), 'text'),
        ]
      : p('Use a file, text or QR code when a direct connection is unavailable.'),
    s.canJoinInvitation &&
      div(
        'joinFirst',
        btn('I have a group invitation', () => a.show('openInvitation'), 'text'),
        fine('Use it before linking. It won’t work afterward.'),
      ),
    offlineExchange(a, m, online),
  )
}

function ensureGuest(s, guest) {
  if (guest.expires <= Date.now())
    throw Error('This meeting code expired. Ask for a new code and scan again together.')
  if (invitationOwner(guest) === s.user)
    throw Error('That’s your own profile. Scan the other screen.')
  if (!availableInvitation(s.net, s.me, guest))
    throw Error('This profile or device is blocked or unavailable.')
}

class Meeting {
  sockets = new AbortController()
  work = Promise.resolve()
  compare = {}
  state = 'starting'
  constructor(a, m, ice) {
    this.a = a
    this.m = m
    this.s = a.s
    this.options = {
      url: service,
      iceServers: ice ? [{ urls: stun }] : [],
      signal: this.sockets.signal,
    }
  }
  draw(refresh = false) {
    if (!this.closed && this.a.modal === this.m) this.a.renderModal(refresh)
  }
  // Refresh the signed history before each release. Another tab may have
  // received a block or device removal since the comparison was opened.
  checked(work) {
    const { s } = this
    return s.serialize(async () => {
      await s.readDevice()
      s.requireReady()
      if (this.closed || this.error) throw Error('Meeting closed.')
      if (!s.browser || s.frozen) throw Error('Use an active device to link up.')
      return work()
    }, true)
  }
  async start(guest) {
    const { s } = this
    if (!s.browser || s.frozen) throw Error('Use an active device to link up.')
    if (!guest && !s.prefs.transport.has('meeting'))
      await s.changePreferences((p) => {
        if (!p.transport.has('meeting')) p.transport.set('meeting', freshNonce())
      })
    if (this.closed) return
    const key = guest ? freshNonce() : s.prefs.transport.get('meeting')
    const ticket = (this.ticket = await this.checked(() => invitation(s.net, s.me, key)))
    if (this.closed) return
    this.timer = setTimeout(
      () => this.fail('Meeting code expired. Start a new meeting together.'),
      Math.max(0, Math.min(ticket.expires, guest?.expires ?? Infinity) - Date.now()),
    )
    if (guest) {
      this.state = 'scan'
      return this.scan(invitationText(guest))
    }
    await hostMeeting(s.net, s.me, ticket, key, {
      ...this.options,
      allow: (peer) => this.allow(peer, false),
      ready: () => {
        this.state = 'scan'
        this.draw()
      },
      opened: (c) => this.open(c),
      ended: (reason) => this.fail(descriptions[reason] ?? descriptions.unavailable),
    })
  }
  allow(peer, outgoing) {
    if (this.closed || this.error || this.connection || this.s.closed || !peer) return false
    if (this.m.id && this.m.id !== invitationOwner(peer)) return false
    if (this.target && this.target.nonce !== peer.nonce) return false
    if (this.target && this.target.slot !== peer.slot) return false
    // Only one data channel may carry the approvals. With simultaneous scans
    // both sides keep the channel dialed by the lexically smaller slot.
    if (!outgoing) {
      if (this.dialing && this.ticket.slot < peer.slot) return false
      this.incoming = true
      this.target = peer
      this.connecting()
    } else if (this.incoming) return false
    return true
  }
  connecting() {
    if (this.state === 'connecting') return
    this.state = 'connecting'
    this.draw()
  }
  // Keep an unrelated code in view without repeatedly interrupting the
  // scanner. A group invitation can be reviewed but never joins by itself.
  explainCode(raw) {
    if (!this.hint) return false
    const code = localCode(raw)
    const update = code.startsWith(transferPrefix) || code.startsWith(partPrefix)
    const kind = update ? 'update' : code.startsWith(groupPrefix) ? code : null
    if (kind === this.lastHint) return !!kind
    this.lastHint = kind
    this.hint.hidden = !kind
    this.hint.replaceChildren()
    if (!kind) return false
    if (update) {
      this.hint.textContent =
        'That looks like an update. Ask your friend to choose “Show or scan a code”, or choose “Use offline exchange” on both screens.'
    } else {
      let invitation
      try {
        invitation = readServiceInvite(code)
      } catch (e) {
        this.hint.textContent = errorText(e)
        this.hint.scrollIntoView({ block: 'nearest' })
        return true
      }
      const review = () => {
        if (
          this.closed ||
          this.state !== 'scan' ||
          this.a.modal !== this.m ||
          this.lastHint !== kind
        )
          return
        reset(this.a, this.m)
        this.a.show('joinService', { invitation })
      }
      this.hint.append(
        this.s.canJoinInvitation
          ? stack(
              p('This is a group invitation. You can review it before linking up.'),
              btn('Review group invitation', review, 'secondary'),
            )
          : p('This is a group invitation. Ask your friend for the code under Link up.'),
      )
    }
    this.hint.scrollIntoView({ block: 'nearest' })
    return true
  }
  async scan(raw) {
    if (this.closed || this.state !== 'scan' || this.scanning) return
    this.scanning = true
    try {
      const value = raw.trim()
      if (this.explainCode(value)) return
      const peer = await readInvitation(value)
      if (this.state !== 'scan' || this.closed) return
      ensureGuest(this.s, peer)
      if (this.m.id && this.m.id !== invitationOwner(peer))
        throw Error('You’re checking a different person.')
      this.target = peer
      this.dialing = true
      this.connecting()
      await joinMeeting(this.s.net, this.s.me, this.ticket, peer, {
        ...this.options,
        allow: (other) => this.allow(other, true),
        opened: (c) => this.open(c),
        ended: (reason) => {
          if (!reason || this.closed || this.connection || this.error) return
          // A simultaneous inbound knock can trail the other host's refusal.
          this.grace = setTimeout(() => {
            if (!this.incoming && !this.connection)
              this.fail(descriptions[reason] ?? descriptions.unavailable)
          }, 2000)
        },
      })
    } finally {
      this.scanning = false
    }
  }
  open(connection) {
    if (!this.allow(connection.peer, connection.outgoing)) {
      connection.pc.close()
      return
    }
    this.connection = connection
    this.sockets.abort()
    clearTimeout(this.grace)
    const { meeting, pc, channel } = connection
    try {
      this.gate = ceremony(this.s.net, this.s.me, meeting)
      this.stream = frames(
        channel,
        (type, text) => this.enqueue(() => this.receive(type, text)),
        (e) => this.fail(e),
      )
      pc.ondatachannel = (e) => e.channel.close()
      pc.onconnectionstatechange = () => {
        if (['closed', 'failed', 'disconnected'].includes(pc.connectionState))
          this.fail(descriptions.disconnected)
      }
      channel.onclose = channel.onerror = () => this.fail(descriptions.disconnected)
      this.state = 'compare'
      this.draw()
    } catch (e) {
      this.fail(e)
    }
  }
  enqueue(fn) {
    const job = this.work.then(() => {
      if (this.closed || this.error || this.s.closed) return
      return fn()
    })
    this.work = job.catch((e) => this.fail(e))
    return this.work
  }
  async approve() {
    await this.stream.send('accept', await this.checked(() => this.gate.confirm()))
    await this.share()
  }
  async share() {
    if (!this.gate.mine || !this.gate.theirs) {
      this.draw(true)
      return
    }
    this.state = 'exchanging'
    this.draw()
    await this.stream.send('history', await this.checked(() => this.gate.share()), true)
  }
  async receive(type, text) {
    const { s, gate } = this
    if (type === 'accept' && this.state === 'compare') {
      await gate.accept(text)
      return this.share()
    }
    if (type === 'history' && this.state === 'exchanging') {
      const wire = await this.checked(async () => {
        const { next, wire, receipt } = await gate.prepare(text)
        if (this.closed || this.error) throw Error('Meeting closed.')
        await s.persist(next, undefined, { receipt })
        return wire
      })
      this.sent = true
      await this.stream.send('meet', JSON.stringify(wire))
      return
    }
    if (type === 'meet' && this.sent && !this.linked) {
      await this.checked(async () => {
        const next = await gate.finish(text)
        if (this.closed || this.error) throw Error('Meeting closed.')
        await s.persist(next)
      })
      this.linked = true
      await this.stream.send('saved', this.connection.meeting.session)
      return
    }
    if (type === 'saved' && this.linked && text === this.connection.meeting.session) {
      this.state = 'done'
      clearTimeout(this.timer)
      this.draw()
      return
    }
    throw Error('Unexpected update. Start a fresh meeting.')
  }
  release() {
    clearTimeout(this.timer)
    clearTimeout(this.grace)
    this.sockets.abort()
    this.gate?.close()
    this.stream?.close()
    this.connection?.pc.close()
  }
  close() {
    this.closed = true
    this.release()
  }
  fail(e) {
    if (this.closed || this.error || this.state === 'done') return
    this.error = typeof e === 'string' ? e : errorText(e)
    this.release()
    this.draw()
  }
  render(signal) {
    const name = this.target?.name
    const cancel = btn('Cancel meeting', () => this.a.dismiss(), 'text')
    if (this.error)
      return stack(
        title(this.linked ? 'Linked on this device' : 'Meeting stopped'),
        warn(this.error),
        this.sent &&
          note(
            'You signed an update. Check both screens. If one is still waiting, exchange your latest updates.',
          ),
        btn('Start again', () => reset(this.a, this.m), 'primary', 'RefreshCw'),
        fine(offlineWarning),
        btn('Use offline exchange', () => reset(this.a, this.m, true), 'secondary', 'FileUp'),
      )
    if (this.state === 'starting')
      return stack(title('Opening a meeting…'), fine('Waiting for the meeting service.'), cancel)
    if (this.state === 'scan') {
      if (this.ticket.expires <= Date.now())
        return stack(
          title('Meeting code expired'),
          btn('Start again', () => reset(this.a, this.m), 'secondary', 'RefreshCw'),
        )
      const code = invitationText(this.ticket)
      this.lastHint = null
      this.hint = h('div', { class: 'notice', role: 'status', hidden: true })
      let cameraCode
      try {
        cameraCode = invitationLink(this.ticket, new URL('./', location.href).href)
      } catch {
        // A very long site path can still use the raw code with an in-app scanner.
      }
      return stack(
        title('Show or scan a code'),
        p(
          cameraCode
            ? 'Hold one phone still. Scan its code with the other phone.'
            : 'Use Link up on both devices. Only one of you needs to scan.',
        ),
        this.hint,
        div(
          'exchange stack meetingCodes',
          qr(cameraCode ?? code, 'Your five-minute meeting code'),
          camera(
            signal,
            (data) => this.scan(data),
            'Your friend can still scan your code. Or choose “No camera? Use text” below.',
          ),
          fine(
            'Expires at ' + new Date(this.ticket.expires).toLocaleTimeString() + '. No link yet.',
          ),
          h(
            'details',
            { class: 'localSetup' },
            h('summary', null, 'No camera? Use text'),
            stack(
              label(
                'My meeting code',
                area('invitation', '', { value: code, readonly: true, rows: 2 }),
              ),
              btn('Copy meeting code', () => copyText(code), 'secondary', 'Copy'),
              cameraCode &&
                btn('Copy link for a browser', () => copyText(cameraCode), 'text', 'Link2'),
              form(
                (d, form) => {
                  form.elements.invite.value = ''
                  return this.scan(d.get('invite'))
                },
                label(
                  'Their meeting code',
                  area('invite', 'Paste their meeting code', {
                    oninput: () => {
                      this.lastHint = null
                      this.hint.hidden = true
                      this.hint.replaceChildren()
                    },
                    maxlength: 2048,
                    required: true,
                    rows: 2,
                  }),
                ),
                submit('Connect screens', 'Link2'),
              ),
            ),
          ),
        ),
        cancel,
      )
    }
    if (this.state === 'connecting')
      return stack(
        title('Connecting screens…'),
        p('Checking the meeting code from ' + name + '.'),
        fine('Keep both screens open. No link yet.'),
        cancel,
      )
    if (this.state === 'done')
      return stack(
        title('You’re linked!'),
        note(strong('Both screens confirmed. '), 'You and ' + name + ' now have a direct link.'),
        afterMeeting(this.a, invitationOwner(this.target), signal),
        btn('Done', () => this.a.dismiss(), 'secondary'),
      )
    const { mine, theirs } = this.gate
    const steps = div(
      'progressSteps',
      step(mine, mine ? 'You confirmed' : 'Your turn'),
      step(theirs, theirs ? name + ' confirmed' : 'Waiting for ' + name),
    )
    if (this.state === 'exchanging')
      return stack(title('Saving the link…'), steps, p('Keep both screens open.'), cancel)
    const button = btn(
      'Words match · Link and share',
      () => this.enqueue(() => this.approve()),
      'primary',
      'Link2',
      { disabled: true },
    )
    return stack(
      title(mine ? 'Waiting for ' + name : 'Are you with ' + name + '?'),
      steps,
      comparison(this.connection.meeting.print, this.compare, signal, {
        ready: (ok) => (button.disabled = !ok),
      }),
      !mine &&
        note(
          'Stop if any word differs. When you both confirm, you share all public history, including profiles, links, posts, reports, blocks and who messaged whom.',
        ),
      !mine && button,
      mine && fine('Your public history waits for both confirmations. Keep this screen open.'),
      btn('Something doesn’t match', () => this.a.dismiss(), 'text danger'),
    )
  }
}
