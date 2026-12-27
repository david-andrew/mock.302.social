// SPDX-License-Identifier: AGPL-3.0-only
// A short-lived hint, never an authorization decision or a history entry.
import { known } from './known.js'
import { signed, validate } from '../protocol/statement.js'
import { endpoint } from '../protocol/live.js'
import { encode, decode } from '../protocol/fields.js'

const lifetime = 35000
export const presenceLabel = '302-online/1'

export const audiences = new Map([
  ['off', 'Nobody'],
  ['known', 'People I know'],
  ['direct', 'In-person links only'],
  ['two', 'Up to 2 steps away'],
  ['three', 'Up to 3 steps away'],
  ['network', 'Anyone in my network'],
])
export function audience(s) {
  const value = s.prefs.transport.get('presence') ?? 'known'
  return audiences.has(value) ? value : 'off'
}

export class Presence {
  entries = new Map()
  constructor(s, changed) {
    this.s = s
    this.changed = changed
  }
  contact(slot) {
    const { s } = this
    if (
      this.closed ||
      s.closed ||
      s.locking ||
      s.offline ||
      s.frozen ||
      s.demo ||
      s.restoring ||
      navigator.onLine === false
    )
      return
    const peer = endpoint(s.net, slot)
    if (peer && peer.owner !== s.user && s.canTalk(peer.owner)) return peer
  }
  sharing(slot) {
    if (document.hidden) return false
    const peer = this.contact(slot)
    if (!peer) return false
    if (audience(this.s) === 'known') return known(this.s, peer.owner)
    const limit = { off: 0, direct: 1, two: 2, three: 3, network: Infinity }[audience(this.s)]
    const distance = this.s.paths.distance(peer.owner)
    return distance > 0 && distance <= limit
  }
  online(owner) {
    for (const [slot, entry] of this.entries)
      if (entry.owner === owner && Date.now() < entry.until && this.contact(slot)) return true
    return false
  }
  forget(slot) {
    const old = this.entries.get(slot)
    if (!old) return
    clearTimeout(old.timer)
    this.entries.delete(slot)
    this.changed()
  }
  prune(all = false) {
    if (all) this.closed = true
    for (const [slot, entry] of this.entries)
      if (all || Date.now() >= entry.until || !this.contact(slot)) this.forget(slot)
  }
  async proof(slot) {
    if (!this.sharing(slot)) return
    const { s } = this
    const at = Date.now()
    const { sig } = await signed('presence', s.me, { from: s.slot, to: slot, at })
    if (this.sharing(slot)) return at + '.' + sig
  }
  async receive(slot, value) {
    const peer = this.contact(slot)
    if (!peer || !/^[0-9]{13}\.[a-zA-Z0-9_-]{86}$/.test(value)) return
    const [stamp, sig] = value.split('.')
    const at = Number(stamp)
    const now = Date.now()
    if (at > now + 5000 || at + lifetime <= now || at <= (this.entries.get(slot)?.at ?? 0)) return
    await validate('presence', peer.key, { from: slot, to: this.s.slot, at, sig })
    const old = this.entries.get(slot)
    const until = Math.min(now, at) + lifetime
    if (!this.contact(slot) || at <= (old?.at ?? 0) || Date.now() >= until) return
    clearTimeout(old?.timer)
    const timer = setTimeout(() => this.forget(slot), until - Date.now())
    this.entries.set(slot, { owner: peer.owner, at, until, timer })
    if (!old) this.changed()
  }
  async outgoing(slot, pair) {
    if (!this.supported || !this.sharing(slot)) return
    // The opposite mailbox capability stays on the device.
    pair.destination ??= encode(
      new Uint8Array(await crypto.subtle.digest('SHA-256', decode(pair.outbound))),
    )
    const proof = await this.proof(slot)
    if (proof) return pair.destination + '.' + proof
  }
  // Optional one-way hints on connections already open for sharing or a call.
  // Never start WebRTC to find out whether someone is online.
  connect(peer) {
    const slot = peer.slot
    if (!this.contact(slot)) return
    let channel
    try {
      channel = peer.pc.createDataChannel(presenceLabel)
    } catch {
      return
    }
    const send = async () => {
      if (!peer.valid() || channel.readyState !== 'open' || channel.bufferedAmount) return
      try {
        const proof = await this.proof(slot)
        if (proof && peer.valid() && channel.readyState === 'open') channel.send(proof)
      } catch {
        /* A missing signal simply expires. */
      }
    }
    channel.onopen = send
    channel.onmessage = () => channel.close()
    const interval = setInterval(send, 12000)
    channel.onclose = () => clearInterval(interval)
    peer.stopPresence = () => {
      clearInterval(interval)
      channel.close()
    }
  }
  accept(peer, channel) {
    if (peer.presenceIn || !this.contact(peer.slot)) return channel.close()
    peer.presenceIn = channel
    let next = 0
    channel.onmessage = ({ data }) => {
      if (!peer.valid() || typeof data !== 'string' || data.length !== 100) return channel.close()
      if (Date.now() < next) return
      next = Date.now() + 2000
      void this.receive(peer.slot, data).catch(() => channel.close())
    }
  }
}
