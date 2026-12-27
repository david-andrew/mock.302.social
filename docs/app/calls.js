// SPDX-License-Identifier: AGPL-3.0-only
import { trace, traceFailure } from './diagnostics.js'
import {
  invite,
  participants,
  readInvitation,
  allowedControl,
  readControl,
} from '../protocol/call.js'
export const stopMedia = (stream) => stream?.getTracks().forEach((t) => t.stop())
const localVideo = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20 } }
const track = (stream, kind) =>
  stream?.getTracks().find((t) => t.kind === kind && t.readyState === 'live')
// Invoke directly from a tap, before dialing, signing or waiting on a peer.
export async function requestCallMedia(video) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: video ? localVideo : false,
  })
  if (!track(stream, 'audio') || (video && !track(stream, 'video'))) {
    stopMedia(stream)
    throw new DOMException('Missing media input.', 'NotFoundError')
  }
  return stream
}
const transceiver = (peer, kind) =>
  peer.pc.getTransceivers().find((t) => t.receiver.track.kind === kind)
const ringMs = 45000
export class Calls {
  recent = new Map()
  listeners = new Set()
  constructor(live, audio) {
    this.live = live
    this.s = live.s
    this.audio = audio
    live.calls = this
    this.watch = live.subscribe(() => this.check())
  }
  subscribe(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  changed() {
    for (const fn of this.listeners) fn()
  }
  get mic() {
    return !!track(this.current?.stream, 'audio')?.enabled
  }
  get video() {
    return !!track(this.current?.stream, 'video')?.enabled
  }
  get incoming() {
    return this.current?.phase === 'incoming'
  }
  get active() {
    return !!this.current?.stream
  }
  route(members) {
    const peers = []
    const absent = []
    for (const id of members)
      if (id !== this.s.user) {
        const peer = this.live.connected(id)[0]
        if (peer) peers.push(peer)
        else absent.push(id)
      }
    return { peers, absent }
  }
  create(data, phase) {
    const primary = data.host === this.s.slot
    const members = participants(this.s.net, this.s.me, data.slots)
    if (!members || !this.live.online) throw Error('This conversation is no longer available.')
    const c = {
      data,
      primary,
      phase,
      members,
      others: data.slots.filter((k) => k !== this.s.slot),
      names: new Map(data.slots.map((k, i) => [k, this.s.person(members[i]).name])),
      joins: new Map(),
      invited: new Set(),
      left: new Set(),
      blockedAudio: new Set(),
    }
    this.current = c
    this.last = ''
    c.deadline = setTimeout(() => {
      if (!c.joins.size && this.current === c) this.stop('No one answered in time.')
    }, ringMs)
    this.changed()
    return c
  }
  async start(members, video, signal, stream, created) {
    if (this.current || this.starting) throw Error('Finish the current call first.')
    if (!this.live.online || !this.s.canChat(members))
      throw Error('Can’t reach this conversation right now.')
    const { peers, absent } = this.route(members)
    if (absent.length) throw Error('Wait for everyone to be online or send a message instead.')
    this.starting = true
    try {
      const data = await invite(
        this.s.net,
        this.s.me,
        [this.s.slot, ...peers.map((p) => p.slot)],
        video,
      )
      signal?.throwIfAborted()
      if (this.current || !this.live.online || peers.some((p) => !p.valid()))
        throw Error('Someone went offline. Please try again.')
      if (!track(stream, 'audio') || (video && !track(stream, 'video')))
        throw Error('The microphone or camera disconnected. Try again.')
      const c = this.create(data, 'preparing')
      created(c)
      this.attach(c, stream)
    } finally {
      this.starting = false
    }
  }
  async accept(video) {
    const c = this.current
    if (!this.incoming) return
    c.phase = 'preparing'
    c.issue = null
    this.changed()
    try {
      const stream = await requestCallMedia(video)
      if (this.current !== c) return stopMedia(stream)
      this.attach(c, stream)
    } catch (error) {
      if (this.current !== c) return
      traceFailure('call', error)
      c.phase = 'incoming'
      c.issue = { name: error.name, video }
      this.changed()
    }
  }
  attach(c, stream) {
    if (this.current !== c) return stopMedia(stream)
    c.stream = stream
    for (const t of stream.getTracks()) this.watchTrack(c, t)
    c.phase = 'waiting'
    // Each pair needs one dial. The host is connected already.
    if (!c.primary)
      this.live.request(
        c.others.filter((slot) => slot !== c.data.host && this.s.slot < slot),
        true,
      )
    this.check()
    this.changed()
  }
  watchTrack(c, t) {
    t.addEventListener(
      'ended',
      () => {
        if (this.current !== c) return
        if (t.kind === 'audio') this.stop('Microphone disconnected.')
        else this.broadcast()
      },
      { once: true },
    )
  }
  send(peer, kind) {
    const c = this.current
    if (!c || !peer?.valid()) return
    const data = kind === 'invite' ? c.data : { v: 1, kind, id: c.data.id }
    if (['join', 'state'].includes(kind)) Object.assign(data, { mic: this.mic, video: this.video })
    peer.send('call', JSON.stringify(data))
  }
  check() {
    const c = this.current
    if (!c) return
    if (!this.live.online || !participants(this.s.net, this.s.me, c.data.slots))
      return this.stop('The group is no longer connected.')
    if (!c.stream) return
    for (const slot of c.others) {
      const peer = this.live.peers.get(slot)
      if (!peer?.hello || !peer.valid() || c.left.has(slot) || c.invited.has(slot)) continue
      c.invited.add(slot)
      this.send(peer, c.primary ? 'invite' : 'join')
    }
  }
  async receive(peer, packet) {
    const { net, me } = this.s
    const data = readControl(packet)
    const slot = peer.slot
    if (data.kind === 'invite') {
      const call = await readInvitation(net, me, slot, data)
      if (!peer.valid()) return
      if (this.current?.data.id === call.id) return
      const caller = peer.peer.owner
      const now = Date.now()
      const scope = this.s.prefs.transport.get('calls')
      if (
        scope === 'off' ||
        (scope === 'direct' && !net.edges.get(me.id)?.has(caller)) ||
        this.current ||
        this.starting ||
        now - (this.recent.get(caller) ?? 0) < 15000
      ) {
        peer.send('call', JSON.stringify({ v: 1, id: data.id, kind: 'decline' }))
        return
      }
      this.recent.set(caller, now)
      this.create(call, 'incoming')
      return
    }
    const c = this.current
    if (!c || !allowedControl(net, me, c.data, slot, data) || !peer.valid() || c.left.has(slot))
      return
    if (data.kind === 'leave' || data.kind === 'decline') {
      this.drop(peer, data.kind === 'decline' ? 'Call declined.' : 'Call ended.')
      return
    }
    if (!c.stream) return
    let participant = c.joins.get(slot)
    if (data.kind === 'join' && !participant) {
      // Only this peer can authorize media on this particular connection.
      c.invited.add(slot)
      participant = { peer }
      c.joins.set(slot, participant)
      c.phase = 'connected'
      trace('call', 'ok')
      this.send(peer, 'join')
      const audio = document.createElement('audio')
      audio.autoplay = true
      const tracks = peer.pc.getReceivers().map((r) => r.track)
      participant.videoStream = new MediaStream(tracks.filter((t) => t.kind === 'video'))
      audio.srcObject = new MediaStream(tracks.filter((t) => t.kind === 'audio'))
      this.audio.append(audio)
      participant.audio = audio
      void audio.play().catch(() => {
        if (this.current !== c || !c.joins.has(slot)) return
        c.blockedAudio.add(slot)
        this.changed()
      })
      await this.share(c, peer)
    }
    if (this.current !== c || participant?.peer !== peer || !peer.valid()) return
    participant.video = data.video
    participant.mic = data.mic
    this.changed()
  }
  async share(c, peer) {
    for (const kind of ['audio', 'video']) {
      if (this.current !== c || !peer.valid() || c.joins.get(peer.slot)?.peer !== peer) return
      const sender = transceiver(peer, kind)?.sender
      if (!sender) throw Error('This browser could not set up media.')
      const next = track(c.stream, kind) ?? null
      if (sender.track !== next) await sender.replaceTrack(next)
    }
  }
  async play() {
    const c = this.current
    for (const slot of c.blockedAudio) {
      await c.joins.get(slot)?.audio?.play()
      c.blockedAudio.delete(slot)
    }
    this.changed()
  }
  broadcast() {
    const c = this.current
    if (!c) return
    for (const { peer } of c.joins.values()) {
      void this.share(c, peer).catch(() => this.drop(peer, 'Media unavailable.'))
      this.send(peer, 'state')
    }
    this.changed()
  }
  mute() {
    const mic = track(this.current?.stream, 'audio')
    if (mic) mic.enabled = !mic.enabled
    this.broadcast()
  }
  async camera() {
    const c = this.current
    if (!c?.stream || c.requesting) return
    const current = track(c.stream, 'video')
    if (current) {
      current.stop()
      c.stream.removeTrack(current)
    } else {
      c.requesting = true
      c.cameraError = null
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: localVideo,
          audio: false,
        })
        if (this.current !== c) {
          stopMedia(stream)
          return
        }
        const camera = track(stream, 'video')
        if (!camera) throw Error('No camera available.')
        this.watchTrack(c, camera)
        c.stream.addTrack(camera)
      } catch (error) {
        if (this.current !== c) return
        traceFailure('call', error)
        c.cameraError = error.name
      } finally {
        c.requesting = false
      }
    }
    this.broadcast()
  }
  replaced(peer) {
    const c = this.current
    if (!c?.others.includes(peer.slot)) return
    // A simultaneous dial can replace the transport during a join. Drop
    // the old senders and require a new mutual join on the winning channel.
    this.detach(c, peer.slot)
    c.invited.delete(peer.slot)
    if (c.phase === 'connected' && !c.joins.size) c.phase = 'waiting'
    this.changed()
  }
  disconnected(peer) {
    const c = this.current
    if (c?.others.includes(peer.slot)) this.drop(peer, 'Connection lost.')
  }
  detach(c, slot) {
    const member = c.joins.get(slot)
    if (!member) return
    c.joins.delete(slot)
    c.blockedAudio.delete(slot)
    if (member.audio) {
      member.audio.srcObject = null
      member.audio.remove()
    }
    for (const sender of member.peer.pc.getSenders()) {
      if (sender.track) void sender.replaceTrack(null).catch(() => member.peer.close())
    }
  }
  drop(peer, reason) {
    const c = this.current
    if (!c || !c.others.includes(peer.slot)) return
    this.detach(c, peer.slot)
    c.left.add(peer.slot)
    if (peer.slot === c.data.host || c.left.size === c.others.length) this.stop(reason)
    else this.changed()
  }
  stop(reason = 'Call ended.') {
    const c = this.current
    if (!c) return
    clearTimeout(c.deadline)
    stopMedia(c.stream)
    for (const slot of c.others) {
      const peer = this.live.peers.get(slot)
      if (!c.left.has(slot) && (c.invited.has(slot) || slot === c.data.host))
        this.send(peer, c.stream ? 'leave' : 'decline')
      this.detach(c, slot)
    }
    this.current = null
    this.last = reason
    this.changed()
    if (!this.live.enabled && this.live.controller) queueMicrotask(() => this.live.update())
  }
  close() {
    this.stop()
    this.watch()
    this.listeners.clear()
  }
}
