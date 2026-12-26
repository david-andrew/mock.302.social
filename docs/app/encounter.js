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
import { photoTransfer } from './photo-transfer.js'
import { nearbyPrefix, readNearby } from '../protocol/nearby.js'
import { nearby, authenticate } from './nearby.js'
import { hostMeeting, joinMeeting } from '../protocol/rendezvous.js'
import { freshNonce } from '../protocol/live.js'
import { frames } from '../protocol/channel.js'
import { transferPrefix } from '../protocol/transfer.js'
import { maxBundleBytes } from '../protocol/codec.js'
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
  download,
  fileButton,
  icon,
  strong,
} from './dom.js'

// Reasons to finish a meeting by scanning alone. Both ways start from the same
// two codes, so nobody has to restart or agree on anything first.
const causes = {
  offline: 'You’re offline, so you’ll take turns scanning each other’s screens.',
  service: 'There’s no connection right now, so you’ll take turns scanning each other’s screens.',
  apart: 'Your devices couldn’t connect, so you’ll take turns scanning each other’s screens.',
}
const serviceWait = 4000,
  peerWait = 8000,
  assistedWait = 16000
const disconnected = 'The other device disconnected.'
export function stopMeeting(m) {
  m.dispose?.()
  m.keep = m.dispose = m.encounter = undefined
}
export function restart(a, m) {
  stopMeeting(m)
  // Keep only who this screen was opened for. Everything read so far goes.
  const read = [
    'guest',
    'files',
    'direct',
    'peer',
    'peerMatch',
    'code',
    'approved',
    'received',
    'last',
  ]
  const progress = ['baseline', 'comparison', 'deadline', 'waited', 'expired']
  for (const key of [...read, ...progress]) delete m[key]
  a.renderModal()
}
const step = (done, text) =>
  div('step' + (done ? ' done' : ''), icon(done ? 'CircleCheck' : 'CircleDot'), text)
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

// Only name the reason. The app always picks how the two devices talk.
const cannotConnect = () =>
  navigator.onLine === false
    ? 'offline'
    : !window.RTCPeerConnection || !window.WebSocket
      ? 'service'
      : null

// `receive` opens a signed history found in place of a meeting code. `compare`
// takes over with both codes read and no connection between the devices.
export function linkChoice(a, m, signal, paths) {
  if (m.encounter) return m.encounter.render(signal)
  const { s } = a
  const guest = m.guest
  m.ice ??= s.prefs.transport.get('ice') === true
  function start() {
    if (signal.aborted || a.modal !== m || m.encounter) return
    if (guest) ensureGuest(s, guest)
    const meeting = new Meeting(a, m, paths)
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
        btn('Start a new meeting', () => restart(a, m), 'secondary', 'QrCode'),
        btn('Close', () => a.dismiss(), 'text'),
      )
    }
    refreshAt(signal, guest.expires, () => a.renderModal())
  }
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
  local = new AbortController()
  makeLink() {
    return nearby(
      this.s.me,
      { ticket: this.ticket },
      this.local.signal,
      (link) => this.connected(link),
      (link) => {
        if (link === this.active) this.fail(disconnected)
        else if (link === this.response || (link === this.offer && !this.response)) this.fallback()
      },
    )
  }
  async prepareLocal() {
    try {
      this.offer = this.makeLink()
      await this.offer.prepare()
    } catch {
      this.offer?.close()
      this.offer = null
    }
    if (this.local.signal.aborted || this.scanned) return
    this.ready = true
    this.updateScan?.()
  }
  fallback() {
    if (this.local.signal.aborted || this.active) return
    clearTimeout(this.localTimer)
    this.local.abort()
    this.offer = this.response = null
    if (this.scanned) this.m.files = true
    this.connecting = false
    this.ready = true
    this.updateScan?.()
  }
  async localScan(remote, code) {
    if (this.target && invitationText(this.target) !== invitationText(remote.peer))
      throw Error('That’s a different person. Start again together.')
    if (this.incoming || this.m.guest) throw Error('Start again together to switch connections.')
    this.target ??= remote.peer
    this.scanned = true
    if (!this.direct) this.goDirect('apart', true)
    try {
      if (remote.answer) {
        // When both cameras read offers simultaneously, keep one channel.
        if (this.response && this.ticket.slot > remote.peer.slot) return
        this.response?.close()
        this.response = null
        this.connecting = true
        this.localTimer = setTimeout(() => this.fallback(), 9000)
        this.updateScan?.()
        await this.offer.accept(remote)
      } else {
        if (this.response) return
        this.response = this.makeLink()
        await this.response.prepare(remote, code)
        this.updateScan?.()
      }
    } catch {
      this.fallback()
    }
  }
  connected(link) {
    if (
      this.active ||
      this.local.signal.aborted ||
      !this.target ||
      this.closed ||
      this.error ||
      (link !== this.offer && link !== this.response)
    )
      return link.close()
    this.active = link
    for (const other of [this.offer, this.response]) if (other && link !== other) other.close()
    clearTimeout(this.localTimer)
    this.localTimer = setTimeout(() => this.fail(disconnected), 10000)
    try {
      authenticate(
        this.s,
        this.ticket,
        link,
        (c) => this.open(c, true),
        (e) => this.fail(e),
      )
    } catch (e) {
      this.fail(e)
    }
  }
  work = Promise.resolve()
  compare = {}
  state = 'scan'
  constructor(a, m, paths) {
    this.a = a
    this.m = m
    this.paths = paths
    this.s = a.s
    this.options = {
      url: service,
      reuseHistory: true,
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
    const cause = cannotConnect()
    if (cause) this.goDirect(cause)
    else
      window.addEventListener('offline', () => this.goDirect('offline'), {
        signal: this.sockets.signal,
      })
    if (guest) {
      this.ready = true
      return this.scan(invitationText(guest), true)
    }
    if (this.direct) return
    this.waiting = setTimeout(() => this.goDirect('service'), serviceWait)
    await hostMeeting(s.net, s.me, ticket, key, {
      ...this.options,
      allow: (peer) => this.allow(peer, false),
      ready: () => {
        clearTimeout(this.waiting)
        this.ready = true
        this.updateScan?.()
      },
      waitForCode: (peer) => this.incoming === peer && this.codeChecked,
      failed: (reason, peer) => {
        if (peer && peer === this.incoming) this.goDirect('apart')
      },
      opened: (c) => this.open(c),
      ended: (reason) => {
        if (reason === 'replaced') this.fail('This meeting was opened in another tab.')
        else this.goDirect('service')
      },
    }).catch(() => this.goDirect('service'))
  }
  // Without a connection the codes already on screen still name both people.
  // Closing our room tells a friend who dials it to carry on the same way.
  goDirect(cause, switching = false) {
    if (this.closed || this.error || this.connection || this.direct) return
    this.direct = cause
    this.ready = true
    this.finishScan(false)
    clearTimeout(this.waiting)
    clearTimeout(this.grace)
    this.sockets.abort()
    if (switching) return
    if (this.m.guest) {
      this.returnReady = true
      this.draw()
    }
    if (!this.m.guest && !this.target && !this.scanned && window.RTCPeerConnection) {
      this.ready = false
      void this.prepareLocal()
      return
    }
    if (!this.settle()) this.updateScan?.()
  }
  // Each person has read the other’s code, so the words can come next.
  settle(checked = !!this.incoming) {
    if (!this.direct || !this.scanned || !checked || this.a.modal !== this.m) return false
    const { a, m, target, ticket } = this
    m.code = { text: this.codeText(), expires: ticket.expires }
    stopMeeting(m)
    this.paths.compare(target)
    return true
  }
  allow(peer, outgoing) {
    if (this.closed || this.error || this.connection || this.direct || this.s.closed || !peer)
      return false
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
  get awaitingResponse() {
    return !!this.offer?.code && !this.manual && !this.connecting && !this.local.signal.aborted
  }
  acceptCode(manual) {
    this.scanned = true
    this.manual = manual
    this.finishScan(true)
    if (!this.settle()) this.updateScan?.()
  }
  // Keep an unrelated code in view without repeatedly interrupting the
  // scanner. A group invitation can be reviewed but never joins by itself.
  explainCode(raw) {
    if (!this.hint) return false
    const code = localCode(raw)
    const kind = code.startsWith(scanPrefix) ? 'group' : code.startsWith(groupPrefix) ? code : null
    if (kind === this.lastHint) return !!kind
    this.lastHint = kind
    this.hint.hidden = !kind
    this.hint.replaceChildren()
    if (!kind) return false
    if (kind === 'group') {
      this.hint.textContent =
        'That code is for people using the same group service. Check which profile is open on each screen.'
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
      this.active ||
      this.connecting ||
      (this.scanned && !this.response && !this.awaitingResponse)
    )
      return false
    this.scanning = true
    try {
      const value = typeof raw === 'string' ? raw.trim() : raw
      if (typeof value === 'string' && value.startsWith(nearbyPrefix)) {
        if (this.local.signal.aborted) return
        const remote = await readNearby(value, { offer: this.offer?.code })
        if (this.closed || this.error || this.active || this.state !== 'scan') return
        ensureGuest(this.s, remote.peer)
        if (this.m.id && this.m.id !== invitationOwner(remote.peer))
          throw Error('You’re checking a different person.')
        return await this.localScan(remote, value)
      }
      if (this.scanned) return
      // Their screen is already further along. Its code holds the same
      // identity as a meeting code, so carry on from there.
      if (typeof value !== 'string' || value.startsWith(transferPrefix)) {
        await this.paths.receive(value, this.incoming && invitationOwner(this.incoming))
        return
      }
      if (this.explainCode(value)) return
      const peer = await readInvitation(value).catch((error) => {
        if (!/expired/.test(error.message)) throw error
        throw Error(
          'That code ran out, or the clocks on your two devices don’t agree. Check the time on both, then start again together.',
        )
      })
      if (this.state !== 'scan' || this.closed || this.error || this.scanned) return
      ensureGuest(this.s, peer)
      if (this.m.id && this.m.id !== invitationOwner(peer))
        throw Error('You’re checking a different person.')
      if (this.incoming && invitationText(this.incoming) !== invitationText(peer)) {
        if (!this.direct)
          throw Error('That code doesn’t match the other screen. Start again together.')
        this.incoming = null
      }
      this.target = this.incoming || peer
      this.acceptCode(manual)
      if (this.incoming || this.direct) return
      this.dialing = true
      this.waiting = setTimeout(
        () => this.goDirect('apart'),
        this.options.iceServers.length ? assistedWait : peerWait,
      )
      await joinMeeting(this.s.net, this.s.me, this.ticket, peer, {
        ...this.options,
        allow: (other) => this.allow(other, true),
        readyForCode: () => {
          clearTimeout(this.waiting)
          if (!this.m.guest || this.closed || this.error) return
          this.returnReady = true
          this.draw()
        },
        opened: (c) => this.open(c),
        ended: (reason) => {
          if (!reason || this.closed || this.connection || this.error || this.direct) return
          // Nobody is in the room, so no knock can be on its way either.
          if (reason === 'away' && !this.incoming) return this.goDirect('apart')
          // A simultaneous inbound knock can trail the other host's refusal.
          this.grace = setTimeout(() => {
            if (!this.incoming) this.goDirect('apart')
          }, 2000)
        },
      })
    } catch (error) {
      if (this.dialing) this.goDirect('apart')
      else throw error
    } finally {
      this.scanning = false
    }
  }
  open(connection, local = false) {
    if (
      local
        ? this.closed ||
          this.error ||
          this.s.closed ||
          this.connection ||
          connection.pc !== this.active?.pc
        : !this.allow(connection.peer, connection.outgoing)
    ) {
      connection.pc.close()
      return
    }
    clearTimeout(this.localTimer)
    this.local.abort()
    this.connection = connection
    this.sockets.abort()
    clearTimeout(this.waiting)
    clearTimeout(this.grace)
    const { meeting, pc, channel } = connection
    try {
      this.gate = ceremony(this.s.net, this.s.me, meeting)
      this.stream = frames(
        channel,
        (type, text) => this.enqueue(() => this.receive(type, text)),
        (e) => this.fail(e),
      )
      this.photos = photoTransfer(
        this.s,
        pc,
        meeting.peer.slot,
        () => this.linked && !this.closed && !this.error,
      )
      pc.ondatachannel = (e) => this.photos.accept(e.channel)
      pc.onconnectionstatechange = () => {
        if (['closed', 'failed', 'disconnected'].includes(pc.connectionState))
          this.fail(disconnected)
      }
      channel.onclose = channel.onerror = () => this.fail(disconnected)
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
    if (this.gate.reuse) {
      this.state = 'inventory'
      this.draw()
      await this.stream.send('have', await this.checked(() => this.gate.inventory()), true)
    } else await this.sendHistory()
  }
  async sendHistory(have) {
    this.state = 'exchanging'
    this.draw()
    await this.stream.send('history', await this.checked(() => this.gate.share(have)), true)
  }
  async receive(type, text) {
    const { s, gate } = this
    if (type === 'accept' && this.state === 'compare') {
      await gate.accept(text)
      return this.share()
    }
    if (type === 'have' && this.state === 'inventory') return this.sendHistory(text)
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
      this.photos.refresh()
      clearTimeout(this.timer)
      this.draw()
      return
    }
    throw Error('Unexpected update. Start a fresh meeting.')
  }
  release() {
    this.finishScan(false)
    clearTimeout(this.timer)
    clearTimeout(this.waiting)
    clearTimeout(this.grace)
    this.sockets.abort()
    this.local.abort()
    clearTimeout(this.localTimer)
    this.photos?.close()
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
  // A long site path can still use the raw code with an in-app scanner.
  codeText() {
    try {
      return invitationLink(this.ticket, new URL('./', location.href).href)
    } catch {
      return invitationText(this.ticket)
    }
  }
  scanView(signal) {
    const { a, m } = this
    const camera = () =>
      this.direct
        ? 'Camera unavailable. Open “Can’t scan?” below.'
        : 'Camera unavailable. Your friend can scan your code.'
    const panel = scanPanel(signal, (data) => this.scan(data), camera, {
      onUnavailable: () => this.updateScan(),
      kinds: ['transfer'],
    })
    this.hint = panel.hint
    this.lastHint = null
    const status = h('p', { class: 'meetingStatus', role: 'status', hidden: true })
    const connection = scanOptions('Connection and privacy', 'meetPrivacy', privacy(a, m))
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
    const text = div('meetingText', fine('Preparing your code…'))
    const manual = scanOptions('Can’t scan?', 'localSetup meetingOptions', fallback, text)
    const localPrivacy = fine(
      'Your code includes your name, public keys and local connection details, which can include your IP address. Camera images stay here.',
    )
    const options = scanOptions(
      'More options',
      'localSetup meetingOptions meetingMore',
      connection,
      localPrivacy,
      joinFirst(a),
      btn('Start again', () => restart(a, m), 'text', 'RefreshCw'),
    )
    let displayed
    const noRoute = btn(
      'Use files instead',
      () => {
        if (!this.active) {
          m.files = true
          this.settle(true)
        }
      },
      'text',
    )
    noRoute.hidden = true
    signal.addEventListener(
      'abort',
      () => {
        if (a.modal !== m && m.encounter === this) stopMeeting(m)
      },
      { once: true },
    )
    this.updateScan = () => {
      if (signal.aborted || this.closed || this.error) return
      if (this.ready) {
        const code = this.response?.code ?? this.offer?.code ?? this.codeText()
        if (displayed !== code) {
          panel.code.replaceChildren(qr(code, 'Your five-minute meeting code'))
          if (!displayed)
            text.replaceChildren(this.textOptions(invitationText(this.ticket), this.codeText()))
          displayed = code
        }
      }
      const read = this.scanned
      const received = !!this.incoming || !!this.connecting
      panel.checks(received, read, this.manual)
      status.hidden = !this.direct
      status.textContent = causes[this.direct] ?? ''
      if (this.response?.code || this.connecting)
        status.textContent = this.connecting
          ? 'Connecting over Wi-Fi…'
          : 'Let ' +
            this.target.name +
            ' scan your new code. Keep both cameras pointed at the screens.'
      else if (this.offer?.code && !read)
        status.textContent =
          (this.direct === 'offline' ? 'You’re offline. ' : '') +
          'Use the same Wi-Fi or join one phone’s hotspot.'
      noRoute.hidden = !(this.response?.code || this.connecting || (read && this.awaitingResponse))
      connection.hidden = !!this.direct
      localPrivacy.hidden = !(this.response?.code || this.offer?.code)
      fallback.hidden = read || !received
      if (panel.unavailable && !read) {
        if (received) panel.reader.replaceChildren(fallback)
        else {
          const reason = panel.reader.querySelector('.cameraFallback small')
          if (reason) reason.textContent = camera()
        }
      }
      connection.querySelector('input').disabled = read || received
      const paste = text.querySelector('form')
      if (paste) paste.hidden = read
      if (!read) return
      options.open = false
      if (this.response || this.awaitingResponse) {
        if (!this.response)
          status.textContent = 'Keep showing your code to ' + this.target.name + '.'
        return
      }
      if (this.connecting) return panel.wait(true, 'Connecting…')
      if (this.direct)
        panel.wait(
          false,
          'Now let ' + this.target.name + ' scan your code.',
          btn('They’ve scanned it', () => this.settle(true), 'primary', 'ArrowRight'),
        )
      else
        panel.wait(
          received,
          received ? 'Connecting…' : 'Keep showing your code to ' + this.target.name + '.',
        )
    }
    this.updateScan()
    if ((!this.scanned || this.response || this.awaitingResponse) && !m.guest) panel.start()
    return panel.view(
      [
        m.replacing && note('Meet their new profile in person. The old profile stays blocked.'),
        status,
      ],
      noRoute,
      pendingButton(a, signal, { id: m.id }),
      manual,
      options,
    )
  }
  textOptions(code, link) {
    return stack(
      p('Swap codes as text or files, any way that works between your two devices.'),
      label('My meeting code', area('invitation', '', { value: code, readonly: true, rows: 2 })),
      div(
        'transferActions',
        btn('Copy my code', () => copyText(code), 'secondary', 'Copy'),
        btn(
          'Save my code',
          () => download('302-code.txt', code, 'text/plain'),
          'secondary',
          'Download',
        ),
      ),
      link !== code && btn('Copy link for a browser', () => copyText(link), 'text', 'Link2'),
      form(
        (d, form) => {
          form.elements.invite.value = ''
          return this.scan(d.get('invite'), true)
        },
        label(
          'Their code',
          area('invite', 'Paste their code', {
            oninput: () => {
              this.lastHint = null
              this.hint.hidden = true
              this.hint.replaceChildren()
            },
            maxlength: Math.ceil(maxBundleBytes * 1.4),
            required: true,
            rows: 2,
          }),
        ),
        div(
          'transferActions',
          submit('Use this code', 'ArrowRight'),
          fileButton('Open their file', '.llap,.txt,application/json,text/plain', async (file) => {
            if (file.size > maxBundleBytes) throw Error('This file is too large.')
            const bytes = new Uint8Array(await file.arrayBuffer())
            const text = new TextDecoder().decode(bytes).trim()
            await this.scan(text.startsWith('{') ? bytes : text, true)
          }),
        ),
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
            'You signed an update. Check both screens. If one is still waiting, open Link up again together.',
          ),
        btn('Start again', () => restart(this.a, this.m), 'primary', 'RefreshCw'),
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
    if (this.state === 'exchanging' || this.state === 'inventory')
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
