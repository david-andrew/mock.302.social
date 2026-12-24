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
import { qr } from './qr.js'
import { scanPanel, scanOptions } from './scan.js'
import { scanPrefix } from '../protocol/relay-access.js'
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
function stopMeeting(m) {
  m.dispose?.()
  m.keep = m.dispose = m.encounter = undefined
}
function reset(a, m, { offline = false, resume = false } = {}) {
  stopMeeting(m)
  if (offline && m.guest) m.expected = invitationOwner(m.guest)
  delete m.guest
  m.offline = offline
  if (resume) a.back()
  else a.renderModal()
}
const step = (done, text) =>
  div('step' + (done ? ' done' : ''), icon(done ? 'CircleCheck' : 'CircleDot'), text)
const offlineWarning =
  'Both choose this option. Your code or file immediately shares all public history, including profiles, posts, links, reports, blocks and who messaged whom.'
function offlineExchange(a, m) {
  return stack(
    fine(offlineWarning),
    btn('Use offline exchange', () => reset(a, m, { offline: true }), 'secondary', 'FileUp'),
    btn(
      'Get ready to meet offline',
      () =>
        a.show('offline', {
          resume: () => reset(a, m, { offline: true, resume: true }),
        }),
      'text',
      'WifiOff',
    ),
  )
}
function joinFirst(a) {
  return (
    a.s.canJoinInvitation &&
    div(
      'joinFirst',
      btn('I have a group invitation', () => a.show('openInvitation'), 'text'),
      fine('Use it before linking. It won’t work afterward.'),
    )
  )
}
function privacy(a, m) {
  const ice = check('stun', 'Let Google help across networks. It sees my IP address.', {
    checked: m.ice,
    onchange: (e) => {
      m.ice = e.target.checked
      m.encounter?.setIce(m.ice)
    },
  })
  return stack(
    fine(
      'The connection service sees your IP address and can recognize repeat visits. ',
      'Your friend sees your name, public keys and IP address. ',
      !a.s.primary && 'The code also shows when you linked this device. ',
      'Camera images stay on this device.',
    ),
    ice,
  )
}

export function linkChoice(a, m, signal) {
  if (m.encounter) return m.encounter.render(signal)
  const { s } = a
  const guest = m.guest
  m.ice ??= s.prefs.transport.get('ice') === true
  function start() {
    if (signal.aborted || a.modal !== m || m.encounter) return
    if (guest) ensureGuest(s, guest)
    const meeting = new Meeting(a, m)
    m.keep = () => true
    m.dispose = () => meeting.close()
    m.encounter = meeting
    void meeting.start(guest).catch((e) => meeting.fail(e))
    return meeting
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
  if (navigator.onLine === false || !window.RTCPeerConnection || !window.WebSocket)
    return stack(
      title('Link up offline'),
      m.replacing && note('Meet their new profile in person. The old profile stays blocked.'),
      pendingButton(a, signal, { id: m.id }),
      p('Use a file, text or QR code when a direct connection is unavailable.'),
      offlineExchange(a, m),
      joinFirst(a),
    )
  // Only the in-app Link up action starts the scanner. A link opened by
  // a browser or another app must never dial or request camera permission.
  if (!guest) return start().render(signal)
  return stack(
    title('Meet ' + guest.name + '?'),
    p('Continue only if you’re together. Anyone can choose this name. You’ll check both screens.'),
    btn('Connect screens', () => start()?.draw(), 'primary', 'Link2'),
    btn('Decline meeting', () => a.dismiss(), 'text'),
    scanOptions(
      'More options',
      'localSetup meetingOptions',
      fine('Meeting code expires at ' + new Date(guest.expires).toLocaleTimeString() + '.'),
      privacy(a, m),
      joinFirst(a),
      scanOptions('Meet offline', 'meetOffline', offlineExchange(a, m)),
    ),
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
  state = 'scan'
  constructor(a, m) {
    this.a = a
    this.m = m
    this.s = a.s
    this.options = {
      url: service,
      iceServers: [],
      signal: this.sockets.signal,
    }
    this.setIce(m.ice)
    this.codeChecked = new Promise((resolve) => {
      this.finishScan = resolve
    })
  }
  setIce(on) {
    const servers = this.options.iceServers
    servers.length = 0
    if (on) servers.push({ urls: stun })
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
      this.ready = true
      return this.scan(invitationText(guest), true)
    }
    await hostMeeting(s.net, s.me, ticket, key, {
      ...this.options,
      allow: (peer) => this.allow(peer, false),
      ready: () => {
        this.ready = true
        this.updateScan?.()
      },
      waitForCode: (peer) => this.incoming === peer && this.codeChecked,
      failed: (reason, peer) => {
        if (peer && peer === this.incoming && !this.connection)
          this.fail(descriptions[reason] ?? descriptions.disconnected)
      },
      opened: (c) => this.open(c),
      ended: (reason) => this.fail(descriptions[reason] ?? descriptions.unavailable),
    })
  }
  allow(peer, outgoing) {
    if (this.closed || this.error || this.connection || this.s.closed || !peer) return false
    if (this.m.id && this.m.id !== invitationOwner(peer)) return false
    if (this.target && invitationText(this.target) !== invitationText(peer)) return false
    if (outgoing) return !this.incoming
    if (this.incoming) return peer === this.incoming
    // A signed knock proves the other device has our code. It doesn't
    // replace reading their code or give either device access to history.
    if (this.dialing && this.ticket.slot < peer.slot) return false
    this.incoming = this.target = peer
    this.updateScan?.()
    return true
  }
  acceptCode(manual) {
    this.scanned = true
    this.manual = manual
    this.finishScan(true)
    this.updateScan?.()
  }
  // Keep an unrelated code in view without repeatedly interrupting the
  // scanner. A group invitation can be reviewed but never joins by itself.
  explainCode(raw) {
    if (!this.hint) return false
    const code = localCode(raw)
    const update = code.startsWith(transferPrefix) || code.startsWith(partPrefix)
    const kind = update
      ? 'update'
      : code.startsWith(scanPrefix)
        ? 'group'
        : code.startsWith(groupPrefix)
          ? code
          : null
    if (kind === this.lastHint) return !!kind
    this.lastHint = kind
    this.hint.hidden = !kind
    this.hint.replaceChildren()
    if (!kind) return false
    if (kind === 'group') {
      this.hint.textContent =
        'That code is for people using the same group service. Check which profile is open on each screen.'
    } else if (update) {
      this.hint.textContent =
        'That looks like an update. Ask your friend to open Link up, or both choose “Use offline exchange”.'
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
        stopMeeting(this.m)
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
  async scan(raw, manual = false) {
    if (
      !this.ready ||
      this.closed ||
      this.error ||
      this.state !== 'scan' ||
      this.scanning ||
      this.scanned
    )
      return
    this.scanning = true
    try {
      const value = raw.trim()
      if (this.explainCode(value)) return
      const peer = await readInvitation(value)
      if (this.state !== 'scan' || this.closed || this.error || this.scanned) return
      ensureGuest(this.s, peer)
      if (this.m.id && this.m.id !== invitationOwner(peer))
        throw Error('You’re checking a different person.')
      if (this.incoming && invitationText(this.incoming) !== invitationText(peer))
        throw Error('That code doesn’t match the other screen. Start again together.')
      this.target = this.incoming || peer
      this.acceptCode(manual)
      if (this.incoming) return
      this.dialing = true
      await joinMeeting(this.s.net, this.s.me, this.ticket, peer, {
        ...this.options,
        allow: (other) => this.allow(other, true),
        readyForCode: () => {
          if (!this.m.guest || this.closed || this.error) return
          this.returnReady = true
          this.draw()
        },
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
    } catch (error) {
      if (this.dialing) this.fail(error)
      else throw error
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
    this.finishScan(false)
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
  scanView(signal) {
    const { a, m } = this
    const panel = scanPanel(
      signal,
      (data) => this.scan(data),
      'Camera unavailable. Your friend can scan your code.',
      () => this.updateScan(),
    )
    this.hint = panel.hint
    this.lastHint = null
    const text = scanOptions('Use text', 'meetingText', fine('Preparing your code…'))
    const connection = privacy(a, m)
    const oneCode = btn(
      'Continue with one code',
      () => {
        if (signal.aborted || !this.incoming || this.scanned) return
        ensureGuest(this.s, this.incoming)
        this.acceptCode(true)
      },
      'secondary',
      'Link2',
    )
    const fallback = div('oneCamera', oneCode)
    const options = scanOptions(
      'More options',
      'localSetup meetingOptions',
      fallback,
      text,
      scanOptions('Meet offline', 'meetOffline', offlineExchange(a, m)),
      scanOptions('Connection and privacy', 'meetPrivacy', connection),
      joinFirst(a),
      btn('Start again', () => reset(a, m), 'text', 'RefreshCw'),
    )
    let displayed = false
    signal.addEventListener(
      'abort',
      () => {
        if (a.modal !== m && m.encounter === this) stopMeeting(m)
      },
      { once: true },
    )
    this.updateScan = () => {
      if (signal.aborted || this.closed || this.error) return
      if (this.ready && !displayed) {
        displayed = true
        const raw = invitationText(this.ticket)
        let link
        try {
          link = invitationLink(this.ticket, new URL('./', location.href).href)
        } catch {
          // A long site path can still use the raw code with an in-app scanner.
        }
        panel.code.replaceChildren(qr(link ?? raw, 'Your five-minute meeting code'))
        text.lastElementChild.replaceWith(this.textOptions(raw, link))
      }
      const read = this.scanned
      const received = !!this.incoming
      panel.checks(received, read, this.manual)
      fallback.hidden = read || !received
      if (!fallback.hidden && panel.unavailable) panel.reader.replaceChildren(fallback)
      connection.querySelector('input').disabled = read || received
      const paste = text.querySelector('form')
      if (paste) paste.hidden = read
      if (read) {
        options.open = false
        panel.wait(
          received,
          received ? 'Connecting…' : 'Keep showing your code to ' + this.target.name + '.',
        )
      }
    }
    this.updateScan()
    if (!this.scanned && !m.guest) panel.start()
    return panel.view(
      m.replacing && note('Meet their new profile in person. The old profile stays blocked.'),
      pendingButton(a, signal, { id: m.id }),
      options,
    )
  }
  textOptions(code, link) {
    return stack(
      label('My meeting code', area('invitation', '', { value: code, readonly: true, rows: 2 })),
      btn('Copy meeting code', () => copyText(code), 'secondary', 'Copy'),
      link && btn('Copy link for a browser', () => copyText(link), 'text', 'Link2'),
      form(
        (d, form) => {
          form.elements.invite.value = ''
          return this.scan(d.get('invite'), true)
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
      fine('Code expires at ' + new Date(this.ticket.expires).toLocaleTimeString() + '.'),
    )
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
        !this.m.ice &&
          !this.connection &&
          [descriptions.timeout, descriptions.unavailable, descriptions.disconnected].includes(
            this.error,
          ) &&
          stack(
            fine(
              'On different networks? Google can help connect your devices. It sees your IP address.',
            ),
            btn(
              'Try with Google’s help',
              () => {
                this.m.ice = true
                reset(this.a, this.m)
              },
              'secondary',
            ),
          ),
        offlineExchange(this.a, this.m),
      )
    // A phone opened from an external camera joins the other screen's
    // room. Its own code can only be recognized on this connection.
    if (this.state === 'scan' && this.m.guest && !this.returnReady)
      return stack(title('Connecting to ' + this.m.guest.name + '…'), cancel)
    if (this.state === 'scan') return this.scanView(signal)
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
    return div(
      'stack meetingCompare',
      title(mine ? 'Waiting for ' + name : 'Compare with ' + name),
      (mine || theirs) && steps,
      comparison(this.connection.meeting.print, this.compare, signal, {
        meeting: true,
        ready: (ok) => (button.disabled = !ok),
      }),
      !mine &&
        fine(
          'When you both confirm, you share public history, including profiles, posts, links, reports, blocks and who messaged whom.',
        ),
      !mine && button,
      mine && fine('Your public history waits for both confirmations. Keep this screen open.'),
      btn('Something doesn’t match', () => this.a.dismiss(), 'text danger'),
    )
  }
}
