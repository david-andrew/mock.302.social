// SPDX-License-Identifier: AGPL-3.0-only
import {
  inboxAddresses,
  prepareInbox,
  receiveInbox,
  retireInbox,
  MissingBase,
} from '../protocol/device-inbox.js'
import { devicesFor } from '../protocol/devices.js'
import { endpoint } from '../protocol/live.js'
import { ancestors, historyTips } from '../protocol/changes.js'
import { hash, encode } from '../protocol/events.js'
import { id, matches, isRecord } from '../protocol/fields.js'
import { parseJson, maxBundleBytes, TransferLimit } from '../protocol/codec.js'
import { SnapshotLimit } from './local.js'
import { ownPhotos } from './public-photos.js'
import { privateStamp } from './drafts.js'
import { accessSummary } from './access-methods.js'
import { automaticSync, inboxKey as key } from './device-sync.js'
import { exportPrivate, importPrivate } from './device-state.js'
import { inboxURL } from './inbox-service.js'
import { exchange, tagFor, SyncIssue } from './inbox-transport.js'

const progress = (s, slot) => s.prefs.transport.get(key(slot)) ?? {}
const version = (s) =>
  JSON.stringify([
    s.net.tip,
    s.vault.unlockRevision ?? 0,
    privateStamp(s.prefs),
    ownPhotos(s.net, s.prefs, s.user),
  ])
const stamp = async (s) => encode(await hash(version(s)))
const current = (s) => automaticSync(s) && !s.offline && !s.locking
const active = (s, slot) => slot !== s.slot && endpoint(s.net, slot)?.owner === s.user
const slots = (s) =>
  [s.user, ...devicesFor(s.net, s.user).map((d) => d.grant)].filter((slot) => active(s, slot))

function check(s, slot, signal) {
  signal.throwIfAborted()
  if (!current(s) || (slot && !active(s, slot))) throw new SyncIssue('changed')
}

// Transport bookkeeping lives inside this device's encrypted snapshot.
// Changing it must neither wake another exchange nor replace an open editor.
function remember(s, slot, before, after, signal) {
  return s.changePreferences(
    (prefs) => {
      check(s, null, signal)
      if (JSON.stringify(progress(s, slot)) !== JSON.stringify(before))
        throw new SyncIssue('changed')
      prefs.transport.set(key(slot), after)
    },
    { inboxOnly: true },
  )
}

async function accept(s, slot, data, signal) {
  return s.serialize(async () => {
    await s.readDevice()
    check(s, slot, signal)
    const update = await receiveInbox(s.net, s.me, slot, data)
    check(s, slot, signal)
    if (update.retire) {
      await s.enforceLocks(s.net, s.prefs, {}, true)
      throw new SyncIssue('changed')
    }
    const { next, received, claimed, applicationData, receipt } = update
    const content = parseJson(applicationData, maxBundleBytes)
    if (
      !matches(content, { welcome: id, preferences: isRecord }) ||
      !Array.isArray(content.preferences.keys) ||
      content.preferences.keys.length
    )
      throw new SyncIssue('invalid')
    // Only count lock requests the sender actually included. The receiver
    // can have concurrent local records the other device hasn't seen yet.
    const source = Object.create(next)
    source.activeEvents = function* () {
      for (const e of next.activeEvents()) if (claimed.has(e.id)) yield e
    }
    const { prefs, changes } = await importPrivate(
      next,
      s.me,
      s.prefs,
      JSON.stringify(content.preferences),
      slot,
      source,
    )
    const before = progress(s, slot)
    const welcome = content.welcome
    const after = { ...before, welcome, remote: historyTips(next, claimed) }
    // A file received from this slot need not be sent straight back.
    // Never infer that from preview records or from another device's state.
    const supplied = new Set(before.welcome === welcome ? before.supplied : [])
    for (const [key] of content.preferences.photos ?? []) supplied.add(key)
    after.supplied = ownPhotos(next, prefs, s.user).filter((key) => supplied.has(key))
    // A re-enabled device or restored backup may be missing older updates
    // even if this browser hasn't changed. Send an answer once per welcome.
    if (before.welcome && welcome !== before.welcome) {
      delete after.saved
      delete after.pending
    }
    prefs.transport.set(key(slot), after)
    check(s, slot, signal)
    if (received.length || changes || JSON.stringify(after) !== JSON.stringify(before))
      await s.persist(next, prefs, { inboxOnly: !received.length && !changes })
    check(s, slot, signal)
    return receipt
  })
}

async function pull(s, slot, address, signal) {
  check(s, slot, signal)
  const remote = await exchange('GET', address, signal)
  if (!remote.data) return
  let receipt
  try {
    receipt = await accept(s, slot, remote.data, signal)
  } catch (error) {
    if (error instanceof MissingBase) receipt = 'full'
    else if (error instanceof SnapshotLimit || error?.name === 'QuotaExceededError')
      throw new SyncIssue('storage')
    else if (error instanceof SyncIssue || signal.aborted) throw error
    else throw new SyncIssue('invalid')
  }
  check(s, slot, signal)
  await exchange('DELETE', address, signal, { tag: remote.tag, receipt })
}

// Take an immutable view for compression and encryption. Never hold the
// session write queue over a network request.
async function prepare(s, slot, known, signal, savedPhotos) {
  const { net, me, prefs, access, revision } = await s.serialize(async () => {
    await s.readDevice()
    check(s, slot, signal)
    return {
      net: s.net.copy(),
      me: s.me,
      prefs: s.prefs,
      access: accessSummary(s.vault),
      revision: await stamp(s),
    }
  })
  const raw = await exportPrivate(net, me, prefs, slot, false, null, access, new Set(savedPhotos))
  const app = JSON.stringify({
    welcome: prefs.transport.get('inbox:welcome'),
    preferences: JSON.parse(raw),
  })
  const update = await prepareInbox(net, me, slot, app, known)
  check(s, slot, signal)
  return {
    ...update,
    photos: ownPhotos(net, prefs, me.id),
    revision,
    tag: await tagFor(update.data),
  }
}

async function push(s, slot, address, signal) {
  check(s, slot, signal)
  const before = progress(s, slot)
  const revision = await stamp(s)
  let { pending, saved } = before
  if (!pending && saved?.revision === revision) return 'saved'
  const remote = await exchange('HEAD', address, signal)
  check(s, slot, signal)
  const full = remote.receipt === 'full'
  if (pending && remote.tag === pending.tag) {
    if (remote.receipt === pending.receipt) {
      saved = { revision: pending.revision, tips: pending.tips, photos: pending.photos }
      if (pending.revision === revision) {
        const after = { ...before, saved }
        delete after.pending
        await remember(s, slot, before, after, signal)
        return 'saved'
      }
    } else if (remote.waiting && pending.revision === revision) return 'waiting'
  }
  // The peer already holds both what it sent and what it acknowledged.
  // An old inbound hint must not make us repeatedly upload a saved photo.
  let known = null
  if (!full) {
    const ids = ancestors(s.net, saved?.tips) ?? new Set()
    for (const id of ancestors(s.net, before.remote) ?? []) ids.add(id)
    if (ids.size) known = historyTips(s.net, ids)
  }
  const copy = await prepare(
    s,
    slot,
    known,
    signal,
    full ? [] : [...(saved?.photos ?? []), ...(before.supplied ?? [])],
  )
  pending = {
    photos: copy.photos,
    tag: copy.tag,
    receipt: copy.receipt,
    tips: copy.tips,
    revision: copy.revision,
  }
  // Save the expected receipt first. An interrupted write is retried on
  // unlock, and a stale tab cannot overwrite a newer successful upload.
  await remember(s, slot, before, { ...before, saved, pending }, signal)
  if (copy.revision !== (await stamp(s))) throw new SyncIssue('changed')
  check(s, slot, signal)
  const sent = await exchange('PUT', address, signal, { tag: remote.tag, data: copy.data })
  if (sent.tag !== copy.tag) throw new SyncIssue('unavailable')
  return 'waiting'
}

function removals(s) {
  if (!s.primary) return []
  return devicesFor(s.net, s.user)
    .filter(
      (d) =>
        d.state === 'revoked' &&
        s.prefs.transport.has(key(d.grant)) &&
        !progress(s, d.grant).retired,
    )
    .map((d) => d.grant)
}
async function stopCopy(s, slot, signal) {
  const before = progress(s, slot)
  const { outbound, data } = await retireInbox(s.net, s.me, slot, inboxURL)
  check(s, null, signal)
  const { tag } = await exchange('HEAD', outbound, signal)
  check(s, null, signal)
  await exchange('PUT', outbound, signal, { tag, data })
  await remember(s, slot, before, { retired: true }, signal)
}

function issue(error) {
  if (error instanceof SyncIssue) return error.state
  if (error instanceof TransferLimit) return 'size'
  if (error instanceof SnapshotLimit || error?.name === 'QuotaExceededError') return 'storage'
  return 'unavailable'
}

// The durable record of an outstanding send is its encrypted local history.
// A page can disappear at any step. On the next unlock compare that history
// to the last receipt before deciding whether to upload again.
export class DeviceInbox {
  state = 'off'
  details = new Map()
  listeners = new Set()
  lifetime = new AbortController()
  constructor(s) {
    this.s = s
    if (s.demo || !inboxURL) return
    const options = { signal: this.lifetime.signal }
    this.unwatch = s.subscribe(({ inboxOnly }) => {
      if (!inboxOnly) this.changed()
    })
    addEventListener('online', () => this.retry(), options)
    addEventListener('offline', () => this.pause('offline'), options)
    addEventListener('pagehide', () => this.pause('off'), options)
    addEventListener('pageshow', () => this.retry(), options)
    document.addEventListener(
      'visibilitychange',
      () => {
        if (!document.hidden) this.retry()
      },
      options,
    )
    this.changed()
  }
  subscribe(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  report(state, details = this.details) {
    if (
      state === this.state &&
      details.size === this.details.size &&
      [...details].every(([slot, value]) => this.details.get(slot) === value)
    )
      return
    this.state = state
    this.details = details
    for (const fn of this.listeners) fn()
  }
  pause(state) {
    clearTimeout(this.timer)
    this.running?.abort()
    this.running = null
    this.dirty = false
    this.last = null
    this.report(state, new Map())
  }
  close() {
    this.lifetime.abort()
    this.unwatch?.()
    this.listeners.clear()
    this.pause('off')
  }
  available() {
    const { s } = this
    if (this.lifetime.signal.aborted || !current(s) || (!slots(s).length && !removals(s).length)) {
      this.pause('off')
      return false
    }
    if (navigator.onLine === false) {
      this.pause('offline')
      return false
    }
    return true
  }
  changed() {
    if (!this.available()) return
    const value = version(this.s)
    if (value === this.last) return
    const immediate = this.tip !== this.s.net.tip || !this.last
    this.tip = this.s.net.tip
    this.last = value
    this.dirty = true
    this.report('sending')
    if (!this.running) this.schedule(immediate ? 0 : 1200)
  }
  schedule(delay) {
    clearTimeout(this.timer)
    const wait = Math.max(delay, (this.until ?? 0) - Date.now())
    this.timer = setTimeout(() => this.run(), wait)
  }
  retry() {
    if (!this.available()) return
    this.dirty = true
    this.schedule(0)
  }
  // A manual check gives the button a completion point even if the state
  // stays the same. Respect the service's retry delay and any active check.
  async checkNow() {
    if (this.until > Date.now()) return 'busy'
    if (this.running) return 'checking'
    clearTimeout(this.timer)
    await this.run()
    return this.state
  }
  async run() {
    if (this.running || !this.available()) return
    if (document.hidden && !this.dirty) return
    this.dirty = false
    const controller = (this.running = new AbortController())
    const { signal } = controller
    try {
      if (navigator.locks) {
        await navigator.locks.request('302-inbox', { ifAvailable: true }, (lock) => {
          if (lock) return this.exchange(signal)
          this.report('tab')
        })
      } else await this.exchange(signal)
    } catch (error) {
      if (!signal.aborted) this.report(issue(error))
    } finally {
      if (this.running === controller) {
        this.running = null
        if (this.available()) {
          const problem = ['invalid', 'unavailable', 'size', 'storage', 'busy'].includes(this.state)
          this.failures = problem ? Math.min(5, (this.failures ?? 0) + 1) : 0
          const again = this.dirty || this.state === 'changed'
          if (again || !document.hidden)
            this.schedule(
              again
                ? 250
                : problem
                  ? 4000 * 2 ** this.failures
                  : this.state === 'tab'
                    ? 3000
                    : 8000,
            )
        }
      }
    }
  }
  async exchange(signal) {
    const s = this.s
    await s.serialize(() => s.readDevice())
    check(s, null, signal)
    const details = new Map()
    const failed = (slot, error) => {
      if (error.retry) this.until = Date.now() + error.retry
      details.set(slot, issue(error))
    }
    for (const slot of removals(s)) {
      try {
        await stopCopy(s, slot, signal)
      } catch (error) {
        failed(slot, error)
      }
    }
    // Check the original device first, including requests to lock or retire
    // this copy. Recompute the roster after each merge.
    const routes = new Map()
    for (const slot of slots(s)) {
      check(s, null, signal)
      if (!active(s, slot)) continue
      try {
        const addresses = await inboxAddresses(s.net, s.me, slot, inboxURL)
        routes.set(slot, addresses)
        await pull(s, slot, addresses.inbound, signal)
      } catch (error) {
        failed(slot, error)
      }
    }
    // The local user can keep writing while requests are in flight. Do
    // not show a receipt for an earlier post as covering a newer one.
    check(s, null, signal)
    const outgoing = version(s)
    // A merge can wake changed() during the reads above. This same pass
    // already sends the merged version. Only repeat for a missed removal,
    // a new peer, or an edit made while sending.
    this.dirty = removals(s).some((slot) => !details.has(slot))
    for (const slot of slots(s)) {
      check(s, null, signal)
      if (!routes.has(slot) || details.has(slot)) continue
      try {
        const state = await push(s, slot, routes.get(slot).outbound, signal)
        details.set(slot, state)
      } catch (error) {
        failed(slot, error)
      }
    }
    check(s, null, signal)
    if (version(s) !== outgoing || slots(s).some((slot) => !details.has(slot))) {
      this.dirty = true
      this.report('sending', new Map())
      return
    }
    const states = new Set(details.values())
    const priority = [
      'storage',
      'size',
      'invalid',
      'busy',
      'unavailable',
      'changed',
      'waiting',
      'saved',
    ]
    const result = priority.find((name) => states.has(name)) ?? 'off'
    this.report(result, details)
  }
}
