// SPDX-License-Identifier: AGPL-3.0-only
import {
  mailInboxAddresses,
  mailTarget,
  prepareMailInbox,
  receiveMailInbox,
  MissingBase,
} from '../protocol/device-inbox.js'
import { trace, traceFailure } from './diagnostics.js'
import { TransferLimit } from '../protocol/codec.js'
import { withReceipt } from './device-state.js'
import { canOfferInbox, syncHeld, syncEnabled } from './device-sync.js'
import { inboxURL } from './inbox-service.js'
import { exchange, tagFor, SyncIssue } from './inbox-transport.js'

const prefix = 'outgoing:'
const week = 7 * 86400000
const get = (s, slot) => s.prefs.transport.get(prefix + slot)
export const mailEnabled = (s) => canOfferInbox(s) && s.prefs.transport.get('mail') === inboxURL
// Automatic delivery and hosted groups share seen marks by default. For
// direct-only profiles, keep the existing private default unless opted in.
export function sendReadReceipts(s) {
  const choice = s.prefs.transport.get('readReceipts')
  return (
    !s.demo &&
    choice !== false &&
    (!s.browser || mailEnabled(s) || (s.prefs.live && choice === true))
  )
}
// Normal browser profiles send and receive automatically. An explicit off
// switch, Private, a restored copy or a different service never opts back in.
export function defaultMail(prefs, session) {
  const settings = prefs.transport
  if (!inboxURL || settings.has('outboxReady')) return
  if (!settings.has('mail')) {
    const prior = settings.get('inbox')
    const moved = typeof prior === 'string' && prior !== inboxURL
    const privateMode =
      !prior && settings.get('ice') === false && !prefs.live && !syncEnabled(prefs)
    configureMail(prefs, !privateMode && !moved && !syncHeld(prefs))
  }
  settings.set('outboxReady', true)
  if (!session || !mailEnabled(session)) return

  // Repair the beta's missing outbox once. Only this device's signed chat
  // messages qualify, never drafts, imported device copies or new recipients.
  // Each packet already covers the sender's earlier signed prefix.
  const since = Date.now() - week
  const latest = new Map()
  for (const e of session.net.activeEvents()) {
    if (e.body.type !== 'mail' || e.time < since || (e.grant ?? e.author) !== session.slot) continue
    for (const { slot } of e.body.box.keys) {
      if (
        slot === session.user ||
        session.net.devices.get(slot)?.owner === session.user ||
        settings.has(prefix + slot)
      )
        continue
      try {
        mailTarget(session.net, session.me, slot, e.id)
        latest.set(slot, e)
      } catch {
        // A block, a removed device or a lost path stops delivery.
      }
    }
  }
  for (const [slot, e] of latest) settings.set(prefix + slot, { key: e.id, until: e.time + week })
}
export function configureMail(prefs, enabled) {
  if (enabled && !inboxURL) throw Error('This site has no message inbox.')
  if (enabled && prefs.transport.get('mail') === inboxURL) return
  prefs.transport.set('mail', enabled ? inboxURL : false)
  prefs.transport.set('outboxReady', true)
  for (const key of prefs.transport.keys())
    if (typeof key === 'string' && key.startsWith(prefix)) prefs.transport.delete(key)
}

// Queue in the same encrypted write as the message. A single high water
// mark per target covers preceding sends from this signing device.
export function queueMail(s, prefs, event) {
  const transport = new Map(prefs.transport)
  for (const { slot } of event.body.box.keys) {
    if (slot === s.user || s.net.devices.get(slot)?.owner === s.user) continue
    const name = prefix + slot
    const prior = transport.get(name)
    transport.set(name, { ...prior, key: event.id, until: Date.now() + week })
  }
  return { ...prefs, transport }
}

export function pruneMail(net, me, prefs) {
  let transport
  for (const [name, state] of prefs.transport) {
    if (typeof name !== 'string' || !name.startsWith(prefix)) continue
    try {
      mailTarget(net, me, name.slice(prefix.length), state.key)
    } catch {
      transport ??= new Map(prefs.transport)
      transport.delete(name)
    }
  }
  return transport ? { ...prefs, transport } : prefs
}

function check(s, signal) {
  signal.throwIfAborted()
  if (!mailEnabled(s) || s.offline || s.locking) throw new SyncIssue('changed')
}
async function pull(s, slot, pair, signal, presence, retry = true) {
  const address = pair.inbound
  check(s, signal)
  const online = await presence?.outgoing(slot, pair).catch(() => undefined)
  check(s, signal)
  // An optional extension must never get in the way of picking up mail.
  let remote
  try {
    remote = await exchange('GET', address, signal, { online })
  } catch (error) {
    if (!online || signal.aborted || !(error instanceof TypeError)) throw error
    presence.supported = false
    remote = await exchange('GET', address, signal)
  }
  if (presence && remote.online) {
    presence.supported = true
    if (remote.online !== 'v1') await presence.receive(slot, remote.online).catch(() => {})
  }
  if (!remote.data) return
  let receipt
  try {
    receipt = await s.serialize(async () => {
      await s.readDevice()
      check(s, signal)
      const update = await receiveMailInbox(s.net, s.me, slot, remote.data)
      check(s, signal)
      const prefs = withReceipt(s.prefs, { slot, tips: update.tips })
      if (update.received.length || prefs !== s.prefs)
        await s.persist(update.next, prefs, { inboxOnly: !update.received.length })
      return update.receipt
    })
  } catch (error) {
    if (!(error instanceof MissingBase)) throw error
    receipt = 'full'
  }
  check(s, signal)
  try {
    await exchange('DELETE', address, signal, { tag: remote.tag, receipt })
  } catch (error) {
    // A newer cumulative send can replace the one we just saved. Read it
    // once without the usual outage backoff. Never acknowledge its new tag
    // using the proof for the older packet.
    if (!(error instanceof SyncIssue) || error.state !== 'changed') throw error
    if (retry) return pull(s, slot, pair, signal, presence, false)
  }
  return receipt === 'full' ? 'incomplete' : 'pickup'
}

async function push(s, slot, address, signal) {
  const state = get(s, slot)
  if (!state || state.saved === state.key || state.until <= Date.now()) return
  const { key, pending } = state
  function valid() {
    check(s, signal)
    if (JSON.stringify(get(s, slot)) !== JSON.stringify(state)) throw new SyncIssue('changed')
    mailTarget(s.net, s.me, slot, key)
  }
  function store(next) {
    return s.changePreferences(
      (prefs) => {
        valid()
        prefs.transport.set(prefix + slot, next)
      },
      { inboxOnly: true },
    )
  }
  valid()
  const remote = await exchange('HEAD', address, signal)
  valid()
  let { saved, tips } = state
  if (pending && remote.tag === pending.tag) {
    if (remote.receipt === pending.receipt) {
      saved = pending.key
      tips = pending.tips
      if (saved === key) return store({ key, saved, tips })
    } else if (remote.waiting && pending.key === key) {
      if (!pending.uploaded) await store({ ...state, pending: { ...pending, uploaded: true } })
      return
    }
  }
  // A missing base must be answered with a complete prefix, even if
  // this device previously learned a hint in a face-to-face meeting.
  const known = remote.receipt === 'full' ? null : (tips ?? s.prefs.exchangeHints.get(slot))
  const packet = await prepareMailInbox(s.net.copy(), s.me, slot, key, known)
  const expected = {
    key,
    tag: await tagFor(packet.data),
    receipt: packet.receipt,
    tips: packet.tips,
  }
  const after = { ...state, tips, saved, pending: expected }
  await store(after)
  check(s, signal)
  if (get(s, slot)?.pending?.tag !== expected.tag) throw new SyncIssue('changed')
  const sent = await exchange('PUT', address, signal, { tag: remote.tag, data: packet.data })
  if (sent.tag !== expected.tag) throw new SyncIssue('unavailable')
  await s.changePreferences(
    (prefs) => {
      check(s, signal)
      const now = get(s, slot)
      if (now?.pending?.tag !== expected.tag) throw new SyncIssue('changed')
      prefs.transport.set(prefix + slot, { ...now, pending: { ...expected, uploaded: true } })
    },
    { inboxOnly: true },
  )
}

export class MessageInbox {
  lifetime = new AbortController()
  listeners = new Set()
  errors = new Map()
  missed = new Map()
  lastPull = new Map()
  due = new Map()
  routes = new Map()
  // Coarse milestones for the current unlocked session only. No addresses,
  // message IDs, contact names, text or raw exception messages.
  health = {
    opened: Date.now(),
    lastCheck: 0,
    lastPickup: 0,
    lastUpload: 0,
    lastReceipt: 0,
    lastIssue: 0,
    problem: 'none',
    pickups: 0,
    receipts: 0,
  }
  focus = []
  cursor = 0
  constructor(s) {
    this.s = s
    if (!inboxURL || s.demo || !s.browser) return
    const options = { signal: this.lifetime.signal }
    this.unsubscribe = s.subscribe(({ inboxOnly }) => {
      if (inboxOnly) return
      if (!this.active()) return this.pause()
      if (this.tip !== s.net.tip || this.last !== this.version()) this.wake()
    })
    addEventListener('online', () => this.wake(), options)
    addEventListener('offline', () => this.pause(), options)
    addEventListener('pagehide', () => this.pause(), options)
    addEventListener('pageshow', () => this.wake(), options)
    document.addEventListener(
      'visibilitychange',
      () => {
        if (!document.hidden) this.wake()
      },
      options,
    )
    this.wake()
  }
  active() {
    return (
      !this.lifetime.signal.aborted &&
      mailEnabled(this.s) &&
      !this.s.offline &&
      !this.s.locking &&
      navigator.onLine !== false
    )
  }
  version() {
    return [...this.s.prefs.transport]
      .filter(([k]) => typeof k === 'string' && k.startsWith(prefix))
      .map(([, v]) => v.key)
      .join()
  }
  watch(members, signal) {
    if (!mailEnabled(this.s)) return
    const prior = this.focus
    this.focus = members.filter((id) => id !== this.s.user)
    const focus = this.focus
    signal.addEventListener(
      'abort',
      () => {
        if (this.focus === focus) this.focus = []
      },
      { once: true },
    )
    if (focus.join() !== prior.join()) {
      if (Date.now() - (this.checked ?? 0) > 1000) this.wake()
      else if (!this.running && !this.dirty) this.schedule(1200)
    }
  }
  subscribe(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  update() {
    for (const fn of this.listeners) fn()
  }
  pause() {
    this.running?.abort()
    clearTimeout(this.timer)
    this.routes.clear()
    this.due.clear()
    this.errors.clear()
    this.missed.clear()
    this.lastPull.clear()
    this.tip = null
    this.update()
  }
  close() {
    this.lifetime.abort()
    this.unsubscribe?.()
    this.listeners.clear()
    this.pause()
  }
  wake() {
    if (!this.active()) return
    this.tip = this.s.net.tip
    this.last = this.version()
    this.dirty = true
    if (!this.running) this.schedule(0)
  }
  schedule(delay) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.run(), Math.max(delay, (this.until ?? 0) - Date.now()))
  }
  // Check one normal batch. Only a successful read clears that device's
  // warning, even if a manual check skips the local retry delay.
  async checkNow() {
    if (!this.active()) return 'offline'
    if (this.until > Date.now()) return 'busy'
    if (this.running) return 'checking'
    clearTimeout(this.timer)
    const previous = this.health.lastCheck
    const result = await this.run(true)
    if (!this.active()) return 'offline'
    if (this.until > Date.now()) return 'busy'
    if (result === 'tab') return 'tab'
    if (result === 'failed' || this.missed.size) return 'failed'
    return this.health.lastCheck !== previous ? 'checked' : 'checking'
  }
  async run(manual = false) {
    if (this.running || !this.active() || (!this.dirty && document.hidden)) return
    const controller = (this.running = new AbortController())
    const { signal } = controller
    this.dirty = false
    let delay = 10000
    try {
      const pass = async () => {
        delay = await this.poll(signal, manual)
      }
      if (navigator.locks)
        return await navigator.locks.request('302-messages', { ifAvailable: true }, (lock) => {
          if (lock) return pass()
          delay = 1500
          return 'tab'
        })
      await pass()
    } catch {
      delay = 5000
      return 'failed'
    } finally {
      this.running = null
      this.update()
      if (this.active() && (this.dirty || !document.hidden)) this.schedule(this.dirty ? 50 : delay)
    }
  }
  async poll(signal, manual) {
    const s = this.s
    await s.serialize(() => s.readDevice())
    check(s, signal)
    // Build once per graph revision, in linear time even for many devices.
    if (this.revision !== s.net.tip || !this.slots) {
      this.revision = s.net.tip
      const owners = new Set(s.paths.keys())
      owners.delete(s.user)
      for (const owner of s.net.forks.keys()) owners.delete(owner)
      this.slots = Array.from(owners, (owner) => ({ owner, slot: owner }))
      for (const d of s.net.devices.values())
        if (d.state === 'active' && owners.has(d.owner))
          this.slots.push({ owner: d.owner, slot: d.grant })
      const active = new Set(this.slots.map((d) => d.slot))
      for (const map of [this.routes, this.due, this.errors, this.missed, this.lastPull])
        for (const slot of map.keys()) if (!active.has(slot)) map.delete(slot)
    }
    const slots = this.slots
    if (!slots.length) return 30000
    this.checked = Date.now()
    // A burst of taps, receipts and incoming changes can wake the inbox
    // repeatedly. Push immediately, but don't read a just-checked slot again
    // on every wake. A manual check always runs, even during this interval.
    let nextRead = Infinity
    const attempt = async ({ slot, owner }, send) => {
      if (!s.canTalk(owner)) return
      const key = get(s, slot)?.key
      if (!send && !manual) {
        if (this.missed.get(slot) > Date.now()) return
        const wait = (this.lastPull.get(slot) ?? 0) + 1500 - Date.now()
        if (wait > 0) {
          nextRead = Math.min(nextRead, wait)
          return
        }
      }
      try {
        check(s, signal)
        if (!this.routes.has(slot)) {
          const pair = await mailInboxAddresses(s.net, s.me, slot, inboxURL)
          check(s, signal)
          if (this.routes.size >= 64) this.routes.delete(this.routes.keys().next().value)
          this.routes.set(slot, pair)
        }
        const pair = this.routes.get(slot)
        if (send) {
          const before = get(s, slot)
          await push(s, slot, pair.outbound, signal)
          const after = get(s, slot)
          if (after?.saved && before?.saved !== after.saved) {
            this.health.lastReceipt = Date.now()
            this.health.receipts++
            trace('mailReceipt', 'ok')
          }
          const uploaded =
            after?.pending?.uploaded &&
            (after.pending.tag !== before?.pending?.tag || !before.pending.uploaded)
          if (uploaded) {
            this.health.lastUpload = Date.now()
            trace('mailUpload', 'ok')
          }
          this.errors.delete(slot)
          // Check once on the next open-chat poll, then back off as usual.
          const soon = uploaded && this.focus.includes(owner) && !s.shared.mailControls.get(key)
          this.due.set(slot, { key, time: Date.now() + (soon ? 1800 : 8000) })
        } else {
          const started = Date.now()
          const result = await pull(s, slot, pair, signal, this.presence)
          this.lastPull.set(slot, started)
          this.health.lastCheck = Date.now()
          if (result === 'pickup') {
            this.health.lastPickup = Date.now()
            this.health.pickups++
            trace('mailPickup', 'ok')
          } else if (result === 'incomplete') {
            this.health.lastIssue = Date.now()
            this.health.problem = 'incomplete'
            trace('mailPickup', 'interrupted')
          }
          if (result === 'incomplete') this.missed.set(slot, Date.now())
          else this.missed.delete(slot)
        }
      } catch (error) {
        if (signal.aborted) throw error
        this.health.lastIssue = Date.now()
        this.health.problem =
          error instanceof TransferLimit
            ? 'size'
            : error.name === 'QuotaExceededError'
              ? 'storage'
              : error instanceof SyncIssue
                ? error.state
                : error instanceof TypeError
                  ? 'unavailable'
                  : 'rejected'
        if (!(send ? this.errors : this.missed).has(slot))
          traceFailure(send ? 'mailUpload' : 'mailCheck', error)
        if (error.retry) this.until = Date.now() + error.retry
        if (send) {
          this.errors.set(slot, error instanceof TransferLimit ? 'size' : (error.state ?? 'retry'))
          this.due.set(slot, { key, time: Date.now() + 5000 })
        } else this.missed.set(slot, Date.now() + 10000)
        if (error.retry) throw error
      }
      this.update()
    }
    // Send first so closing the app needn't wait behind idle polls.
    for (const device of slots) {
      const state = get(s, device.slot),
        due = this.due.get(device.slot)
      if (
        state &&
        state.key !== state.saved &&
        state.until > Date.now() &&
        (state.key !== due?.key || Date.now() >= due.time)
      )
        await attempt(device, true)
    }
    // A small rotating budget. Prefer the open chat while still checking
    // for new senders, including people who have never written before.
    if (this.dirty) return 0
    const focused = slots.filter((d) => this.focus.includes(d.owner))
    const batch = new Set()
    if (focused.length) batch.add(focused[this.cursor % focused.length])
    const limit = focused.length ? 2 : 4
    for (let n = 0; n < slots.length && batch.size < limit; n++)
      batch.add(slots[this.cursor++ % slots.length])
    for (const device of batch) {
      if (this.dirty) break
      await attempt(device, false)
    }
    // A conversation may have opened while the home screen check was in flight.
    return Math.min(nextRead, this.focus.length ? 2000 : 6500)
  }
}

// Only count a later packet if it really includes this signed predecessor.
function covers(net, head, id) {
  for (let key = head; key; key = net.events.get(key)?.prev) if (key === id) return true
  return false
}

export function deliveryProgress(inbox, event) {
  const { s } = inbox
  const owners = new Map()
  for (const slot of event.body.box.keys.map((k) => k.slot)) {
    const owner = s.net.devices.get(slot)?.owner ?? slot
    if (owner === s.user) continue
    const state = get(s, slot)
    let progress = 0
    if (covers(s.net, state?.saved, event.id)) progress = 5
    else if (covers(s.net, state?.key, event.id)) {
      if (state.until <= Date.now()) progress = 1
      else if (state.pending?.uploaded && covers(s.net, state.pending.key, event.id)) progress = 4
      else if (inbox.errors.has(slot) || navigator.onLine === false) progress = 2
      else progress = 3
    }
    owners.set(owner, Math.max(progress, owners.get(owner) ?? 0))
  }
  return owners
}

export function deliveryState(inbox, event, owners = deliveryProgress(inbox, event)) {
  const values = [...owners.values()]
  const ready = values.filter((n) => n >= 4).length
  const delivered = values.filter((n) => n === 5).length
  const n = values.length
  if (n && delivered === n) return 'Delivered'
  if (ready === n) return delivered ? delivered + ' of ' + n + ' delivered' : 'Ready for pickup'
  if (ready) {
    const rest = values.includes(1)
      ? 'Pickup expired'
      : values.includes(0)
        ? 'Saved here'
        : 'Others waiting'
    return ready + ' of ' + n + ' ready · ' + rest
  }
  if (values.includes(3)) return 'Sending…'
  if (values.includes(2))
    return navigator.onLine === false ? 'Offline · Will retry' : 'Waiting to retry'
  if (values.includes(1)) return 'Pickup expired'
  return 'Saved here'
}

export async function retryMessage(s, event) {
  await s.changePreferences((prefs) => {
    if (
      !mailEnabled(s) ||
      !s.canChat(event.body.members) ||
      (event.grant ?? event.author) !== s.slot ||
      !s.net.events.has(event.id)
    )
      throw Error('Check this conversation again.')
    const queued = queueMail(s, prefs, event)
    for (const [name, state] of queued.transport) {
      if (typeof name !== 'string' || !name.startsWith(prefix) || state.key !== event.id) continue
      const slot = name.slice(prefix.length)
      mailTarget(s.net, s.me, slot, event.id)
      const prior = get(s, slot)
      if (prior?.key !== event.id && covers(s.net, prior?.key, event.id)) continue
      prefs.transport.set(name, { ...state, pending: undefined })
    }
  })
}
