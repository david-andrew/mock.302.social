// SPDX-License-Identifier: AGPL-3.0-only
import { acceptsCall } from './known.js'
import { presenceLabel } from './presence.js'
import { automaticCalls } from './inbox-service.js'
import { mailEnabled } from './message-inbox.js'
import { ownPhotos } from './public-photos.js'
import { photoTransfer } from './photo-transfer.js'
import { contentLabel } from '../protocol/content-channel.js'
import { trace } from './diagnostics.js'
import { privateStamp } from './drafts.js'
import { canConnect, syncEnabled, setDeviceSync, hasOtherDevice } from './device-sync.js'
import { dial, listen } from '../protocol/rendezvous.js'
import { permitted, endpoint, freshNonce } from '../protocol/live.js'
import { devicesFor } from '../protocol/devices.js'
import { frames, inventory, knownIds, missing } from '../protocol/channel.js'
import { receipts } from '../protocol/receipts.js'
import { matches, literal } from '../protocol/fields.js'
import { parseJson } from '../protocol/codec.js'

export const service = 'wss://matchmaking.sloppy-lang.org'
export const stun = 'stun:stun.l.google.com:19302'
const boolean = (value) => typeof value === 'boolean'
const maxLinks = 16
const maxWaiting = 4
export function endpoints(s, id) {
  if (!s.net.people.has(id) || s.net.forks.has(id)) return []
  const slots = [
    id,
    ...devicesFor(s.net, id)
      .filter((d) => d.state === 'active')
      .map((d) => d.grant),
  ]
  return slots.filter((slot) => permitted(s.net, s.me, slot))
}
export function enableLive(
  s,
  active,
  { devices = false, ice = false, calls = 'network', confirmSaves = false } = {},
) {
  if (s.demo || (!s.vault && active)) throw Error('Use your own profile for direct connections.')
  if (active && (!globalThis.RTCPeerConnection || !globalThis.WebSocket || s.frozen))
    throw Error('Direct connections are unavailable on this device.')
  return s.changePreferences((p) => {
    p.live = active
    p.transport.set('confirmSaves', active && s.browser && confirmSaves === true)
    if (!active) return
    if (!p.transport.has('room')) p.transport.set('room', freshNonce())
    setDeviceSync(p, devices)
    p.transport.set('ice', ice)
    p.transport.set('calls', calls)
  })
}

class Peer {
  constructor(live, connection) {
    Object.assign(this, connection)
    this.live = live
    this.s = live.s
    this.slot = this.peer.slot
    this.same = this.peer.owner === this.s.user
    this.privateSync = this.same && syncEnabled(this.s.prefs)
    this.stream = frames(
      this.channel,
      (type, value) => this.receive(type, value),
      () => this.close('invalid'),
    )
    this.channel.onclose = this.channel.onerror = () => this.close()
    this.pc.onconnectionstatechange = () => {
      if (['closed', 'failed', 'disconnected'].includes(this.pc.connectionState)) this.close()
    }
    this.receipts = receipts(this.pc, {
      local: this.s.slot,
      remote: this.slot,
      network: () => (this.canRelay && !this.same && this.valid() ? this.s.net : null),
      share: () => this.s.prefs.transport.get('confirmSaves') === true,
      confirmed: (key, owner) => live.confirmed(key, owner),
    })
    this.photos = photoTransfer(
      this.s,
      this.pc,
      this.slot,
      () => this.valid() && this.canRelay && !this.same,
    )
    this.pc.ondatachannel = ({ channel }) => {
      if (channel.label === presenceLabel && this.live.presence)
        return this.live.presence.accept(this, channel)
      if (channel.label === contentLabel) this.photos.accept(channel)
      else this.receipts.accept(channel)
    }
    this.lastSeen = Date.now()
    // A call alone never advertises inventory, photos or device sync.
    this.share = this.s.browser && (this.same || this.s.prefs.live)
    this.send('hello', JSON.stringify({ v: 1, browser: this.share, devices: this.privateSync }))
  }
  valid() {
    return !this.closed && this.live.allowed(this.peer)
  }
  send(type, value, compress = false, onSent) {
    if (!this.valid()) return this.close()
    void this.stream
      .send(type, value, compress)
      .then(() => {
        if (this.valid()) onSent?.()
      })
      .catch(() => this.close('unavailable'))
  }
  async receive(type, value) {
    if (!this.valid()) return this.close()
    this.lastSeen = Date.now()
    if (type === 'hello' && !this.hello) {
      const data = parseJson(value, 256)
      if (!matches(data, { v: literal(1), browser: boolean, devices: boolean }))
        throw Error('Unknown live client.')
      this.hello = true
      this.live.presence?.connect(this)
      this.canRelay = this.share && data.browser
      if (!this.same && !this.canRelay) {
        this.idle = setInterval(() => {
          if (!this.live.calling(this.peer.owner) && Date.now() - this.lastSeen >= 20000)
            this.close()
        }, 10000)
      }
      this.sameMode = this.s.browser === data.browser
      this.privateSync = this.privateSync && data.devices && this.sameMode
      if (this.canRelay) this.send('inventory', inventory(this.s.net), true)
      this.update()
      this.live.changed()
      return
    }
    if (!this.hello) throw Error('Wait for connection setup.')
    if (type === 'inventory' && this.canRelay && !this.known) {
      this.known = knownIds(value)
      this.update()
      return
    }
    if (type === 'events' && this.known) {
      this.receiving = true
      try {
        const ids = await this.s.acceptChanges(this.slot, value)
        for (const id of ids) this.known.add(id)
        this.live.stats.received += ids.length
        this.receipts.saved(ids)
      } finally {
        this.receiving = false
      }
      this.update()
      this.live.changed()
      return
    }
    if (type === 'private' && this.privateSync && this.same) {
      await this.s.acceptPrivate(value, this.slot)
      this.receivedPrivate = true
      this.live.stats.private++
      this.live.changed()
      return
    }
    if (type === 'call' && !this.same && this.live.calls) {
      await this.live.calls.receive(this, parseJson(value, 2048))
      return
    }
    throw Error('Unknown live update.')
  }
  update() {
    if (!this.valid()) return this.close()
    if (!this.hello || this.receiving) return
    if (this.known && this.tip !== this.s.net.tip) {
      const diff = missing(this.s.net, this.known)
      if (diff) {
        const mail = []
        for (const [id, e] of this.s.net.events) {
          if (this.known.has(id)) continue
          this.known.add(id)
          if (!this.same && e.body.type === 'mail' && e.author === this.s.user) mail.push(e)
        }
        this.send('events', diff, true, () => {
          for (const event of mail) this.receipts.offer(event)
        })
      }
      this.tip = this.s.net.tip
      this.photos.refresh()
    }
    if (this.privateSync) {
      const snapshot = JSON.stringify([
        this.s.vault?.unlockRevision ?? 0,
        privateStamp(this.s.prefs),
        ownPhotos(this.s.net, this.s.prefs, this.s.user),
      ])
      if (snapshot !== this.versions) {
        this.versions = snapshot
        clearTimeout(this.timer)
        this.timer = setTimeout(() => void this.sync(snapshot), 600)
      }
    }
  }
  async sync(snapshot) {
    try {
      if (!this.valid()) return
      // Ordered, reliable stream only. A new connection starts with no
      // assumptions about which originals the other device saved.
      const photos = ownPhotos(this.s.net, this.s.prefs, this.s.user)
      const { file } = await this.s.privateUpdate(this.slot, {
        history: false,
        sentPhotos: this.sentPhotos,
      })
      if (snapshot === this.versions && this.valid() && syncEnabled(this.s.prefs))
        this.send('private', file, false, () => {
          this.sentPhotos = new Set(photos)
        })
    } catch {
      this.close('unavailable')
    }
  }
  close(reason) {
    if (this.closed) return
    this.closed = true
    this.stopPresence?.()
    clearInterval(this.idle)
    clearTimeout(this.timer)
    this.live.disconnected(this, reason)
    this.photos.close()
    this.receipts.close()
    this.stream.close()
    this.pc.close()
  }
}

export class Live {
  state = 'off'
  copies = new Map()
  listeners = new Set()
  peers = new Map()
  pending = new Map()
  recent = new Map()
  todo = new Set()
  stats = { attempts: 0, connections: 0, received: 0, private: 0, busy: 0, failed: 0 }
  constructor(s) {
    this.s = s
    if (s.demo) return
    this.unwatch = s.subscribe(() => this.update())
    this.stop = () => this.suspend('off')
    this.wake = () => this.update()
    this.offline = () => this.suspend('offline')
    addEventListener('pagehide', this.stop)
    addEventListener('pageshow', this.wake)
    addEventListener('offline', this.offline)
    addEventListener('online', this.wake)
    this.update()
  }
  subscribe(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  changed() {
    for (const fn of this.listeners) fn()
  }
  confirmed(key, owner) {
    const copies = this.copies.get(key) ?? new Set()
    if (copies.has(owner)) return
    copies.add(owner)
    this.copies.delete(key)
    this.copies.set(key, copies)
    while (this.copies.size > 256) this.copies.delete(this.copies.keys().next().value)
    this.changed()
  }
  set(state) {
    if (state !== this.state) trace('live', state)
    this.state = state
    this.changed()
  }
  get automatic() {
    return (
      automaticCalls &&
      mailEnabled(this.s) &&
      !!globalThis.RTCPeerConnection &&
      !!globalThis.WebSocket
    )
  }
  get listening() {
    return this.automatic && this.s.paths.size > 1 && this.s.prefs.transport.get('calls') !== 'off'
  }
  calling(id) {
    return this.dialing?.includes(id) || this.calls?.current?.members.includes(id)
  }
  canCall(peer) {
    if (peer.owner === this.s.user || !permitted(this.s.net, this.s.me, peer.slot)) return false
    if (this.calling(peer.owner)) return true
    return this.listening && acceptsCall(this.s, peer.owner)
  }
  get enabled() {
    const { s } = this
    return (
      !s.demo &&
      !s.closed &&
      !s.frozen &&
      (s.prefs.live ||
        this.listening ||
        this.dialing ||
        this.calls?.current ||
        (syncEnabled(s.prefs) && hasOtherDevice(s)))
    )
  }
  get online() {
    return this.enabled && !this.s.offline && navigator.onLine !== false && !!this.controller
  }
  allowed(peer) {
    return (
      !!peer &&
      this.online &&
      (canConnect(this.s, peer.slot) || this.canCall(peer)) &&
      (this.peers.has(peer.slot) || this.peers.size < maxLinks)
    )
  }
  connected(id) {
    return [...this.peers.values()].filter((p) => p.hello && p.peer.owner === id && p.valid())
  }
  options() {
    return {
      url: service,
      signal: this.controller.signal,
      iceServers: this.ice ? [{ urls: stun }] : [],
      // The room service can also carry encrypted media when direct ICE
      // checks fail. Never give a room permission to choose a new host.
      turnURL:
        automaticCalls && this.ice ? 'turn:' + new URL(service).hostname + ':3478' : undefined,
      useRelay: (peer) => peer.owner !== this.s.user && (!this.general || this.calling(peer.owner)),
      connecting: (peer) => this.dialProgress?.(peer.owner, 'connecting'),
      allow: (peer) => this.allowed(peer),
      opened: (c) => this.open(c),
    }
  }
  update() {
    const general = this.s.prefs.live,
      sync = syncEnabled(this.s.prefs),
      ice = this.s.prefs.transport.get('ice') ?? true
    // A change of audience also changes what inbound handshakes may do.
    // Cancel queued dials and old listener options before reopening.
    if (this.controller && (this.general !== general || this.ice !== ice)) this.suspend('off')
    this.general = general
    this.ice = ice
    if (this.controller && this.sync !== sync) {
      // Renegotiate only our own channels. A call to a friend may be in progress.
      for (const peer of this.peers.values()) if (peer.same) peer.close()
      for (const slot of endpoints(this.s, this.s.user)) this.recent.delete(slot)
      this.tip = null
    }
    this.sync = sync
    if (!this.enabled) return this.suspend('off')
    if (this.s.offline || navigator.onLine === false) return this.suspend('offline')
    if (!this.controller) {
      if (this.state !== 'taken' && this.state !== 'tab' && !this.retry) this.start()
      return
    }
    for (const peer of this.peers.values()) {
      try {
        peer.update()
      } catch {
        peer.close('unavailable')
      }
    }
    this.calls?.check()
    if (this.state === 'on' && this.tip !== this.s.net.tip) {
      this.tip = this.s.net.tip
      this.refresh()
    }
  }
  start() {
    if (this.controller || !this.enabled) return
    this.set('starting')
    const control = (this.controller = new AbortController())
    const begin = async () => {
      if (control.signal.aborted) return
      try {
        // Persist the server's room key before advertising. A fresh key on
        // each unlock would strand the same profile in a reserved room.
        if (!this.s.prefs.transport.has('room')) {
          await this.s.changePreferences(
            (p) => {
              if (!p.transport.has('room')) p.transport.set('room', freshNonce())
            },
            { inboxOnly: true },
          )
          if (control.signal.aborted) return
        }
        await listen(this.s.net, this.s.me, this.s.prefs.transport.get('room'), {
          ...this.options(),
          ready: () => {
            if (!this.online) return
            this.backoff = 0
            this.set('on')
            this.refresh()
            this.timer = setInterval(() => this.refresh(), 90000)
          },
          failed: (why) => this.failed(why),
          ended: (why) => {
            if (!control.signal.aborted) this.unavailable(why)
          },
        })
      } catch {
        if (!control.signal.aborted) this.unavailable('unavailable')
      }
    }
    if (!navigator.locks) {
      void begin()
      return
    }
    // Reopening with a different audience can happen in the same task as
    // aborting our old listener. Let this tab finish releasing its own lock
    // before asking whether a different tab owns it.
    this.lastLock = (this.lastLock ?? Promise.resolve())
      .then(() => {
        if (control.signal.aborted) return
        return navigator.locks.request('302-live', { ifAvailable: true }, (lock) => {
          if (control.signal.aborted) return
          if (!lock) return this.suspend('tab')
          const done = new Promise((resolve) =>
            control.signal.addEventListener('abort', () => resolve(), { once: true }),
          )
          void begin()
          return done
        })
      })
      .catch(() => {
        if (!control.signal.aborted) this.unavailable('unavailable')
      })
  }
  failed(why) {
    if (why === 'busy') this.stats.busy++
    else if (!['gone', 'away', 'closed'].includes(why)) this.stats.failed++
    this.changed()
  }
  unavailable(why) {
    this.failed(why)
    const state = why === 'replaced' ? 'tab' : why
    this.suspend(state)
    if (!['tab', 'taken'].includes(state) && this.enabled) {
      this.backoff = Math.min(300000, Math.max(15000, (this.backoff || 0) * 2))
      this.retry = setTimeout(() => {
        this.retry = null
        this.update()
      }, this.backoff)
    }
  }
  refresh(force = false) {
    if (!this.online || this.state !== 'on') return
    const users = this.s.prefs.live || syncEnabled(this.s.prefs) ? [this.s.user] : []
    if (this.s.prefs.live) users.push(...(this.s.net.edges.get(this.s.user) ?? []))
    const slots = users.flatMap((owner) => endpoints(this.s, owner))
    slots.sort((a, b) => (this.recent.get(a) ?? 0) - (this.recent.get(b) ?? 0))
    this.request(slots.slice(0, 6), force)
  }
  retryDevices() {
    if (this.state === 'on') this.reach(this.s.user, true)
    else if (this.state !== 'starting') {
      this.suspend('off')
      this.update()
    }
  }
  reach(id, force = false) {
    if (this.online && (id === this.s.user || this.s.prefs.live || this.calling(id)))
      this.request(endpoints(this.s, id), force)
  }
  request(slots, force = false) {
    for (const slot of slots) {
      if (this.peers.has(slot) || this.pending.has(slot)) continue
      if (Date.now() - (this.recent.get(slot) ?? 0) < (force ? 2500 : 60000)) continue
      if (this.todo.size < 32) this.todo.add(slot)
    }
    this.pump()
  }
  pump() {
    if (!this.online) return
    for (const slot of this.todo) {
      if (this.pending.size >= maxWaiting || this.pending.size + this.peers.size >= maxLinks) return
      this.todo.delete(slot)
      if (
        this.peers.has(slot) ||
        this.pending.has(slot) ||
        !this.allowed(endpoint(this.s.net, slot))
      )
        continue
      this.stats.attempts++
      this.recent.set(slot, Date.now())
      const token = {}
      this.pending.set(slot, token)
      const ended = (why) => {
        if (this.pending.get(slot) !== token) return
        this.pending.delete(slot)
        if (why) this.dialProgress?.(endpoint(this.s.net, slot)?.owner, why)
        if (why && why !== 'away') this.failed(why)
        this.changed()
        queueMicrotask(() => this.pump())
      }
      void dial(this.s.net, this.s.me, slot, { ...this.options(), ended }).catch(() =>
        ended('unavailable'),
      )
    }
  }
  open(c) {
    const prior = this.peers.get(c.peer.slot)
    // Simultaneous dials converge on the same channel at both ends.
    const preferredOutgoing = this.s.slot < c.peer.slot
    if (
      !this.allowed(c.peer) ||
      (prior && (prior.outgoing === preferredOutgoing || c.outgoing !== preferredOutgoing))
    ) {
      c.pc.close()
      return
    }
    const peer = new Peer(this, c)
    trace('contact')
    this.peers.set(peer.slot, peer)
    if (prior) this.calls?.replaced(prior)
    prior?.close()
    this.stats.connections++
    this.changed()
  }
  disconnected(peer, reason) {
    if (this.peers.get(peer.slot) === peer) {
      this.peers.delete(peer.slot)
      this.calls?.disconnected(peer)
      if (reason) this.failed(reason)
      this.changed()
    }
  }
  suspend(state) {
    if (state === 'off') this.copies.clear()
    if (this.state === state && !this.controller && !this.retry) return
    clearInterval(this.timer)
    clearTimeout(this.retry)
    this.retry = null
    const control = this.controller
    this.controller = null
    this.calls?.stop()
    this.todo.clear()
    this.pending.clear()
    this.recent.clear()
    control?.abort()
    for (const peer of this.peers.values()) peer.close()
    this.set(state)
    if (state === 'tab')
      this.retry = setTimeout(() => {
        this.retry = null
        if (this.enabled && this.state === 'tab') this.start()
      }, 4000)
  }
  close() {
    this.unwatch?.()
    if (!this.s.demo) {
      removeEventListener('pagehide', this.stop)
      removeEventListener('pageshow', this.wake)
      removeEventListener('offline', this.offline)
      removeEventListener('online', this.wake)
    }
    this.suspend('off')
    this.listeners.clear()
  }
}
