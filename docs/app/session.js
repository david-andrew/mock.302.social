// SPDX-License-Identifier: AGPL-3.0-only
import {
  sendReadReceipts,
  mailEnabled,
  defaultMail,
  configureMail,
  queueMail,
  pruneMail,
} from './message-inbox.js'
import { trace, traced } from './diagnostics.js'
import { identity, decrypt } from '../protocol/events.js'
import { updateAuthor } from '../protocol/author.js'
import {
  prepareMail,
  conversationTarget,
  openMail,
  roster,
  prepareFileMail,
  openFileMail,
  canOpen,
} from '../protocol/mail.js'
import {
  draftChoices,
  draftRows,
  draftStamp,
  editDraft,
  requireDraft,
  writingKey,
} from './drafts.js'
import { audienceSlots, checkAudience } from '../protocol/audience.js'
import { shareNamespace, prepareShare } from '../protocol/sharing.js'
import { emptyVisibility, readVisibility, shown, publication } from './visibility.js'
import { available, photoOffer } from './public-photos.js'
import { isPortraitRecord } from './portraits.js'
import {
  prepareDelivery,
  openDelivery,
  deliveryPrefix,
  prepareChanges,
  openChanges,
  changesPrefix,
} from '../protocol/delivery.js'
import { historyTips } from '../protocol/changes.js'
import {
  canConnect,
  syncEnabled,
  setDeviceSync,
  setAutomatic,
  trackInbox,
  automaticSync,
  canOfferInbox,
} from './device-sync.js'
import { reconcile } from '../protocol/channel.js'
import {
  ownsKeys,
  canSign,
  currentDevice,
  revokeDevice,
  compareCopies,
  signingHead,
  devicesFor,
} from '../protocol/devices.js'
import { grantFor, deviceFile, receiveDeviceFile } from '../protocol/pairing.js'
import {
  personal,
  versionChanges,
  importPrivate,
  exportPrivate,
  privateChanges,
  withReceipt,
} from './device-state.js'
import { Network, wireOf } from '../protocol/network.js'
import { linkStatus, lapsedConfirmations, lapseConfirmation } from '../protocol/links.js'
import { accessOrigin, RelayAccess, RelayDenied } from '../protocol/relay-access.js'
import { RelayView, seriesRequest } from '../protocol/relay-view.js'
import { pack, merge, readTransferText, unpack } from '../protocol/transfer.js'
import { parseJson, readBounded, TransferLimit } from '../protocol/codec.js'
import { example } from './demo.js'
import { protect, unlock, backup, enablePasskey, makeLogin, openLogin } from './vault.js'
import { snapshot, SnapshotLimit } from './local.js'
import { deviceSnapshot, openDeviceSnapshot, checkDeviceSpace } from './device-pages.js'
import { accessSummary, addMethod, removeMethod, validLabel } from './access-methods.js'
import { delays, modes, watchIdle, currentLogin } from './session-lock.js'
import {
  stored,
  create,
  replace,
  lockAll,
  savedLogin,
  loginClock,
  endLogin,
  recordActivity,
} from './store.js'
import { pendingLock } from './remote-lock.js'

export function relayOrigin(address) {
  if (!address) return ''
  const u = new URL(address)
  const local = u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
  if (
    (u.protocol !== 'https:' && !local) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== '/'
  )
    throw Error('Enter a relay such as https://relay.example.org with no path or login.')
  return u.origin
}

// Apply local blocks consistently whether they arrived on this tab, from a
// second device or from a relay. Unblocking must never restore a subscription.
function afterBlocks(net, me, prefs) {
  let next = prefs
  for (const id of prefs.following) {
    if (!net.blocks.has(me.id + '/' + id)) continue
    if (next === prefs) next = personal(prefs)
    next.following.delete(id)
    next.cards.delete(id)
    next.sources.delete(id)
  }
  if (next !== prefs) versionChanges(prefs, next, me)
  return next
}

// A receipt can arrive after an edit in another tab, or after the sending
// tab is gone. Only retire the revision that went into this signed event.
function afterPublication(me, prefs, publication) {
  if (!publication) return prefs
  const { key, revision } = publication
  const next = personal(prefs)
  next.transport.delete('publication')
  const current = draftRows(prefs, key, me.id)
  if (prefs.drafts.has(key) && draftStamp(current) === revision)
    editDraft(next, key, me, null, current)
  return next
}

class LockCheckUnavailable extends Error {}

export class Session {
  net = new Network()
  shared = emptyVisibility()
  listeners = new Set()
  queue = Promise.resolve()
  offline = false
  closed = false
  constructor(me, vault) {
    this.me = me
    this.vault = vault
    this.prefs = personal()
  }
  get browser() {
    return !!this.vault?.browser
  }
  get base() {
    return this.vault?.relay ?? ''
  }
  get restricted() {
    return !this.browser && this.prefs.transport.has('authorizedOrigin')
  }
  // Invitations can take a person's own first posts and photo, never import a network.
  // Use an allowlist so a new record type cannot become shareable by accident.
  get canJoinInvitation() {
    if (
      !this.browser ||
      this.demo ||
      !this.primary ||
      this.frozen ||
      this.closed ||
      this.net.people.size !== 1 ||
      !this.net.people.has(this.user)
    )
      return false
    for (const event of this.net.events.values()) {
      if (
        event.v !== 1 ||
        event.author !== this.user ||
        (!['profile', 'post'].includes(event.body.type) &&
          !isPortraitRecord(event) &&
          !photoOffer(event))
      )
        return false
    }
    return true
  }
  get interruptedJoin() {
    const origin = this.prefs.transport.get('joining')
    if (this.canJoinInvitation && accessOrigin(origin)) return origin
  }
  get access() {
    if (!this.restricted || this.closed) return
    if (this.prefs.transport.get('authorizedOrigin') !== this.base)
      throw new RelayDenied('The saved invitation does not match this service. Check your profile.')
    return (this.serviceAccess ??= new RelayAccess(this.base, this.me))
  }
  get frozen() {
    return this.restoring || this.vault?.lockReason === 'revoked' || !canSign(this.net, this.me)
  }
  get restoring() {
    return this.prefs.recovery.has('restoring')
  }
  get moving() {
    return this.prefs.recovery.get('move')
  }
  get signingHead() {
    return signingHead(this.net, this.user, this.slot)
  }
  requireReady() {
    if (this.closed || this.locking) throw Error('This tab is locked.')
    if (this.vault?.lockReason === 'revoked') throw Error('This device no longer has access.')
    if (this.restoring) throw Error('Finish restoring before signing or sharing changes.')
  }
  get slot() {
    return this.me.grant ?? this.me.id
  }
  get primary() {
    return !this.me.device
  }
  get saved() {
    return this.prefs.saved
  }
  get following() {
    return this.prefs.following
  }
  get user() {
    return this.me.id
  }
  get paths() {
    return this.net.paths(this.user)
  }
  canTalk(id) {
    return !this.closed && !this.offline && !this.frozen && this.net.canMessage(this.user, id)
  }
  canChat(members) {
    return !this.offline && this.canKeepDraft(members)
  }
  // While disconnected, an open editor can finish saving its own words
  // privately. Reading, sending and syncing still require current links.
  canKeepDraft(members) {
    return (
      !this.closed && !this.frozen && members.includes(this.user) && this.net.canConverse(members)
    )
  }
  awaitingConfirmation(key) {
    const pending = this.prefs.transport.get('publication')
    return (
      pending?.key === key &&
      this.prefs.drafts.has(key) &&
      draftStamp(draftRows(this.prefs, key, this.user)) === pending.revision
    )
  }
  person(id) {
    return this.net.people.get(id) ?? this.prefs.cards.get(id)?.profile
  }
  // The profile photo this person may see now, if there is one.
  picture(id) {
    const entry = this.shared.portraits.get(id)
    if (!entry || this.net.blocked(this.user, id) || !shown(this, id, entry.id)) return
    return entry.image
  }
  async refreshContent() {
    if (
      this.closed ||
      (this.contentTip === this.net.tip && this.keyCount === this.prefs.historyKeys.size)
    )
      return
    const next = await readVisibility(this.net, this.me, this.prefs, this.shared)
    if (this.closed) return
    this.shared = next
    this.contentTip = this.net.tip
    this.keyCount = this.prefs.historyKeys.size
  }
  serialize(work, signing = false) {
    const ready = () => {
      if (this.closed || (this.locking && signing)) throw Error('This tab is locked.')
      return work()
    }
    // Keep a submission in another tab from straddling a service change.
    // The durable history compare-and-swap is still required on every write.
    const run = () =>
      signing && !this.demo && globalThis.navigator?.locks
        ? navigator.locks.request('302-publish', ready)
        : ready()
    const job = this.queue.then(run, run)
    this.queue = job.catch(() => {})
    return job
  }
  notify(options = {}) {
    for (const fn of this.listeners) fn(options)
  }
  subscribe(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  state(prefs = this.prefs) {
    const output = {}
    for (const [key, value] of Object.entries(prefs))
      output[key] = typeof value === 'boolean' ? value : [...value]
    return output
  }
  async enforceLocks(net, prefs, move = {}, retired = false) {
    if (this.demo || this.fresh) return
    const prior = this.vault
    const locked = pendingLock(net, this.me, prior, retired)
    if (!locked) return
    trace('remoteLock')
    try {
      const { history, writes } = await deviceSnapshot(
        this.me,
        net,
        this.state(prefs),
        prior.history,
      )
      await replace(prior, { ...locked, ...move, history }, writes)
    } catch {
      // A full disk must not leave the old wrappers usable just because the
      // new network did not fit. Still check the generation of the vault.
      await replace(prior, locked)
    } finally {
      this.close()
      globalThis.document?.getElementById('app')?.replaceChildren()
      await lockAll()
    }
    throw Error('This device was locked. Unlock the profile again.')
  }
  // An unanswered first confirmation ends with its ten minutes. The original
  // device resets it, so an answer that turns up later cannot complete it.
  expired = new Set()
  get lapsed() {
    if (this.demo || this.closed || !this.me || !this.vault || this.restoring) return []
    return lapsedConfirmations(this.net, this.me)
  }
  // Halves another of this profile's devices left unanswered. That device may
  // hold an answer this one has not seen, so only the person clears these.
  lapsedElsewhere(peer) {
    if (!this.primary || !this.me || this.demo) return []
    return devicesFor(this.net, this.user)
      .flatMap((d) => lapsedConfirmations(this.net, { id: this.user, grant: d.grant }))
      .filter((entry) => entry.peer === peer)
  }
  async #lapse(net) {
    if (!this.browser || !this.primary) return net
    let next = net
    for (const { peer, half } of this.lapsed) {
      try {
        const body = lapseConfirmation(next, this.me, peer, half)
        if (next === net) next = net.copy()
        await next.ingest(await next.make(this.me, body))
        this.expired.add(peer)
      } catch {
        // The pair changed first, for example through a cut from the other side.
      }
    }
    return next
  }
  async resetLapsed() {
    if (!this.primary || this.frozen) return []
    const held = this.lapsed
    if (!held.length) return []
    if (this.browser) await this.serialize(() => this.persist(this.net), true)
    else
      for (const { peer, half } of held)
        await this.send(() => lapseConfirmation(this.net, this.me, peer, half)).then(
          () => this.expired.add(peer),
          () => {},
        )
    return held.map(({ peer }) => peer).filter((peer) => this.expired.has(peer))
  }
  clearLapsed(peer, half) {
    return this.send(() => lapseConfirmation(this.net, this.me, peer, half))
  }
  async persist(net, prefs = this.prefs, options) {
    if (this.closed) throw Error('This tab is locked.')
    net = await this.#lapse(net)
    prefs = afterBlocks(net, this.me, prefs)
    if (net !== this.net && mailEnabled(this)) prefs = pruneMail(net, this.me, prefs)
    if (prefs.photoFiles.size && net !== this.net) {
      const files = new Map()
      for (const [key, image] of prefs.photoFiles)
        if (available(net, this.user, key)) files.set(key, image)
      if (files.size !== prefs.photoFiles.size) prefs = { ...prefs, photoFiles: files }
    }
    if (options?.receipt) prefs = withReceipt(prefs, options.receipt)
    if (
      prefs !== this.prefs &&
      prefs.backupCheck.has('time') &&
      !prefs.backupCheck.get('changed') &&
      prefs.backupCheck.get('iv') === this.prefs.backupCheck.get('iv') &&
      privateChanges(this.prefs, prefs).length
    ) {
      prefs = { ...prefs, backupCheck: new Map(prefs.backupCheck).set('changed', true) }
    }
    if (!this.demo) {
      if (net !== this.net) await this.enforceLocks(net, prefs)
      let saved
      const prepare = () => deviceSnapshot(this.me, net, this.state(prefs), this.vault.history)
      try {
        saved = await prepare()
      } catch (error) {
        // An optional size optimization must never crowd out signed records.
        if (!(error instanceof SnapshotLimit)) throw error
        const originals = new Map(
          [...prefs.photoFiles].filter(([key]) => net.events.get(key)?.author === this.user),
        )
        if (!prefs.exchangeHints.size && originals.size === prefs.photoFiles.size) throw error
        prefs = { ...prefs, exchangeHints: new Map(), photoFiles: originals }
        saved = await prepare()
      }
      if (this.closed) throw Error('This tab is locked.')
      const next = { ...this.vault, history: saved.history }
      if (this.fresh) {
        this.vault = await create(next, saved.writes)
        this.fresh = false
      } else this.vault = await replace(this.vault, next, saved.writes)
      this.channel?.postMessage('changed')
    }
    if (this.net !== net) this.net.replace(net)
    this.prefs = prefs
    await this.refreshContent()
    this.notify(options)
  }
  changePreferences(change, options) {
    return this.serialize(async () => {
      await this.readDevice()
      const prefs = personal(this.state())
      const result = await change(prefs)
      versionChanges(this.prefs, prefs, this.me)
      await this.persist(this.net, prefs, options)
      return result
    })
  }
  toggle(key, id) {
    return this.changePreferences((prefs) => {
      const set = prefs[key]
      if (set.has(id)) {
        set.delete(id)
        if (key === 'following') {
          prefs.cards.delete(id)
          prefs.sources.delete(id)
        }
      } else {
        if (
          key === 'following' &&
          (id === this.user || !this.person(id) || this.net.blocked(this.user, id))
        )
          throw Error('Choose an available person to follow.')
        set.add(id)
      }
    })
  }
  saveAuthor(page, source, refresh = false) {
    return this.changePreferences(
      async (prefs) => {
        const id = page.author
        if (this.user === id || this.net.blocked(this.user, id))
          throw Error('Choose another available writer.')
        if (refresh && (!prefs.following.has(id) || prefs.sources.get(id) !== source))
          throw Error('Your subscription changed. The update was cancelled.')
        const checked = await updateAuthor(prefs.cards.get(id), page)
        if (checked.author !== id) throw Error('This writer changed while you were reading.')
        prefs.following.add(id)
        prefs.cards.set(id, checked)
        if (source) prefs.sources.set(id, source)
      },
      { revealPosts: true },
    )
  }
  async readDevice() {
    if (this.demo || this.fresh) return
    const latest = await stored()
    if (
      !latest ||
      latest.id !== this.me.id ||
      latest.loginId !== this.vault.loginId ||
      latest.unlockRevision !== this.vault.unlockRevision ||
      latest.password.data !== this.vault.password.data
    ) {
      this.lockHere()
      throw Error('How you unlock this browser changed. Unlock it again.')
    }
    if (!!latest.browser !== this.browser || (latest.relay ?? '') !== this.base) {
      this.offline = true
      this.stream?.close()
      this.notify()
      this.close()
      globalThis.location?.reload()
      throw Error('Your relay changed on another tab. Unlock this profile again.')
    }
    if (latest.history?.iv !== this.vault.history?.iv) {
      const { net, state } = await openDeviceSnapshot(this.me, latest.history)
      this.net.replace(net)
      this.prefs = personal(state)
      if (this.browser) defaultMail(this.prefs, this)
      this.vault = latest
      await this.refreshContent()
      this.notify()
    } else {
      // Retain the already verified page index for this exact generation.
      this.vault = { ...latest, history: this.vault.history }
    }
  }
  async load() {
    await this.readDevice()
    if (!this.browser && !this.demo) {
      try {
        const source = (this.relayView ??= new RelayView(this.base, this.access))
        const { next, position } = await source.refresh(
          this.net,
          this.prefs.transport.get('relayPosition'),
        )
        const notify = this.offline
        this.refreshIssue = null
        // On creation, install profile and history only after the signed profile comes back.
        const pending = this.prefs.transport.get('publication')
        let prefs =
          pending && next.events.has(pending.id)
            ? afterPublication(this.me, this.prefs, pending)
            : this.prefs
        if (position && next.tip !== this.net.tip) {
          prefs = personal(prefs)
          prefs.transport.set('relayPosition', position)
        }
        if (
          (next.tip !== this.net.tip || prefs !== this.prefs) &&
          (!this.fresh || next.people.has(this.user))
        )
          await this.persist(next, prefs)
        else if (this.fresh) this.net.replace(next)
        this.offline = false
        this.connectedOnce = true
        if (notify) this.notify()
      } catch (error) {
        // Even a successful download can exceed local storage. Pause all
        // contact until the verified copy (including any cuts) is durable.
        this.offline = true
        this.checkDenial(error)
        this.refreshIssue =
          error instanceof RelayDenied
            ? 'access'
            : error instanceof TransferLimit
              ? 'relay'
              : error instanceof SnapshotLimit || error?.name === 'QuotaExceededError'
                ? 'storage'
                : null
        this.notify()
        throw error
      }
    }
  }
  refresh() {
    return this.serialize(() => this.load())
  }
  async relayHistory(address, access) {
    if (!this.browser || !address || this.demo) throw Error('Choose a shared relay address.')
    if (!this.net.tip) throw Error('Check your local history before switching.')
    return new RelayView(address, access).join(this.net)
  }
  checkRelay(address, restricted = false, signal) {
    const base = relayOrigin(address)
    return this.serialize(async () => {
      await this.readDevice()
      const access = restricted ? new RelayAccess(base, this.me) : undefined
      try {
        if (access) await access.connect(null, signal)
        const { next, position, tip } = await this.relayHistory(base, access)
        return Object.freeze({
          base,
          restricted: !!restricted,
          tip: this.net.tip,
          target: tip,
          differentOrder: !!position,
          added: next.events.size - this.net.events.size,
          active: canSign(next, this.me),
          changed: signingHead(next, this.user, this.slot) !== this.signingHead,
        })
      } finally {
        access?.close()
      }
    })
  }
  // Send only the signed records the person reviewed, in order. An interruption
  // can leave a prefix at the service. On retry, verify it before continuing.
  async joinInvitation(invitation, signal, resume, review) {
    const base = relayOrigin(invitation?.origin ?? resume)
    const access = new RelayAccess(base, this.me)
    try {
      const plan = await this.serialize(async () => {
        await this.readDevice()
        const tip = this.net.tip
        if (
          !this.canJoinInvitation ||
          review?.tip !== tip ||
          review.origin !== base ||
          (this.net.events.size > 1 && review.shareEarlier !== true)
        )
          throw Error('Your profile changed. Review what the group will receive before joining.')
        // Keep only the service address, inside the encrypted local copy.
        // After a lost response, the original key can ask that same service
        // to finish an admission. Never keep or guess an invitation code.
        if (invitation === null) {
          if (this.interruptedJoin !== base) throw Error('Open the original invitation again.')
        } else if (this.interruptedJoin !== base) {
          const prefs = personal(this.state())
          prefs.transport.set('joining', base)
          await this.persist(this.net, prefs)
        }
        signal?.throwIfAborted()
        await access.connect(invitation, signal)
        signal?.throwIfAborted()
        if (this.closed) throw Error('Unlock this profile again.')
        const already = new Set()
        if (this.net.events.size > 1) {
          const { next: remote } = await new RelayView(base, access).join(new Network())
          signal?.throwIfAborted()
          for (const event of remote.events.values()) {
            if (event.author !== this.user) continue
            if (!this.net.events.has(event.id))
              throw Error(
                'This service already has other changes from your profile. Check your other devices before moving.',
              )
            already.add(event.id)
          }
          const { next } = await merge(this.net, remote)
          checkDeviceSpace(next, this.state(), this.vault.history)
        }
        for (const event of this.net.events.values()) {
          if (already.has(event.id)) continue
          signal?.throwIfAborted()
          if (this.closed || this.net.tip !== tip) throw Error('Review your profile again.')
          const response = await access.request(base + '/v1/events', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(wireOf(event)),
            signal: AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])]),
          })
          const receipt = parseJson(await readBounded(response.body, 4096), 4096)
          if (!response.ok || receipt?.id !== event.id)
            throw Error(
              response.status === 429
                ? 'The service needs a break. Wait a minute, then try again.'
                : 'Couldn’t confirm the change on this service. Keep this copy and check with the organizer.',
            )
        }
        signal?.throwIfAborted()
        const { tip: target } = await this.relayHistory(base, access)
        return { base, tip, target, restricted: true }
      }, true)
      return await this.moveRelay(plan.tip, plan, signal, access)
    } catch (error) {
      access.close()
      throw error
    }
  }
  // A restored or disconnected profile can check a relay without choosing
  // it as a destination or making any signed changes.
  inspectRelay(plan, signal) {
    return this.serialize(async () => {
      await this.readDevice()
      if (!this.restoring || plan.tip !== this.net.tip)
        throw Error('Check your latest history again.')
      const address = relayOrigin(plan.base)
      const access = plan.restricted ? new RelayAccess(address, this.me) : undefined
      let result
      try {
        if (access) await access.connect(null, signal)
        result = await this.relayHistory(address, access)
      } finally {
        access?.close()
      }
      const { next, tip } = result
      if (tip !== plan.target) throw Error('The relay changed. Check its history again.')
      signal?.throwIfAborted()
      const prefs = personal(this.state())
      prefs.recovery.set('checkedRelay', address)
      prefs.recovery.delete('sender')
      prefs.recovery.set('comparison', compareCopies(this.net, next, this.user, this.slot))
      await this.persist(next, prefs)
    })
  }
  moveRelay(tip, plan, signal, existing) {
    return this.serialize(async () => {
      await this.readDevice()
      if (
        this.demo ||
        (this.browser && this.frozen) ||
        !tip ||
        this.net.tip !== tip ||
        this.browser !== !!plan
      )
        throw Error('Your profile changed. Review the move again.')
      const base = plan ? relayOrigin(plan.base) : ''
      const access = plan?.restricted ? (existing ?? new RelayAccess(base, this.me)) : undefined
      if (access) await access.connect(null, signal)
      try {
        const {
          next: net,
          tip: target,
          position,
        } = plan ? await this.relayHistory(base, access) : { next: this.net }
        if (plan && (tip !== plan.tip || target !== plan.target))
          throw Error('The relay changed. Check its history again.')
        const prefs = afterBlocks(net, this.me, personal(this.state()))
        prefs.live = false
        setDeviceSync(prefs, false)
        setAutomatic(prefs, false, { held: true })
        configureMail(prefs, false)
        prefs.transport.delete('deliveryHelp')
        prefs.transport.delete('confirmSaves')
        prefs.transport.delete('joining')
        if (access) prefs.transport.set('authorizedOrigin', base)
        else prefs.transport.delete('authorizedOrigin')
        if (position) prefs.transport.set('relayPosition', position)
        else prefs.transport.delete('relayPosition')
        prefs.exchangeHints.clear()
        if (
          canSign(net, this.me) &&
          (!plan || signingHead(net, this.user, this.slot) !== this.signingHead)
        ) {
          prefs.recovery.clear()
          prefs.recovery.set('restoring', this.signingHead)
          prefs.recovery.set('move', plan ? 'joined' : 'left')
        }
        // Update the server choice, encrypted history and read-only marker
        // atomically. Keep passphrase, passkey and independent device identity.
        await this.enforceLocks(net, prefs, { browser: !plan, relay: base })
        const { history, writes } = await deviceSnapshot(
          this.me,
          net,
          this.state(prefs),
          this.vault.history,
        )
        signal?.throwIfAborted()
        if (this.closed) throw Error('This tab is locked.')
        const vault = await replace(
          this.vault,
          {
            ...this.vault,
            browser: !plan,
            relay: base,
            history,
          },
          writes,
        )
        if (this.closed) throw Error('Unlock the profile again to review your relay.')
        this.channel?.postMessage('lock')
        this.close()
        const next = new Session(this.me, vault)
        next.net = net
        next.prefs = prefs
        next.serviceAccess = access
        await next.refreshContent()
        return next
      } catch (error) {
        access?.close()
        throw error
      }
    }, true)
  }
  lockHere(expiredAt) {
    if (this.closed) return
    trace('lock')
    this.close()
    globalThis.document?.getElementById('app')?.replaceChildren()
    // The other tab may have just saved a new unlock setting. Don't use
    // its newly issued login to reopen a tab that was told to lock.
    const reload = (extended = false) => {
      // If the same sign-in is still in use, repeat the full startup
      // checks. A changed or unavailable session always needs an unlock.
      if (!extended) {
        try {
          sessionStorage.setItem('302-locked', 'true')
        } catch {}
      }
      globalThis.location?.reload()
    }
    if (expiredAt && this.vault.loginId)
      void endLogin(this.vault.loginId, expiredAt).then(reload, () => reload())
    else reload()
  }
  checkDenial(error) {
    // An invitation-only service may stop returning history as soon as the
    // grant ends. Protect the open tab, but never delete local data or infer
    // a signed revocation from a server error. A passphrase can open it offline.
    if (
      !(error instanceof RelayDenied) ||
      this.primary ||
      !this.restricted ||
      this.closed ||
      !this.watching ||
      !this.connectedOnce
    )
      return
    try {
      sessionStorage.setItem('302-access-paused', 'true')
    } catch {}
    this.close()
    globalThis.document?.getElementById('app')?.replaceChildren()
    void lockAll()
  }
  scheduleLock() {
    this.cancelIdle?.()
    const { idleMinutes, sessionMode, loginId } = this.vault
    const current = () => !this.closed && this.vault.loginId === loginId
    const lost = () => {
      if (current()) this.lockHere(Infinity)
    }
    const lock = (at) => {
      if (sessionMode === 'away' && document.hidden && this.lockOnHide) void this.lockOnHide()
      else this.lockHere(at)
    }
    this.cancelIdle = watchIdle(idleMinutes, lock, {
      away: sessionMode === 'away',
      last: loginId ? this.lastActivity : undefined,
      save:
        loginId &&
        ((at) => {
          void recordActivity(loginId, at).then((saved) => {
            if (!saved) return lost()
            if (current()) this.channel?.postMessage({ loginId, at })
          }, lost)
        }),
      checkLogin:
        loginId &&
        (() => {
          void loginClock().then((login) => {
            if (!current()) return
            if (!currentLogin(this.vault, login)) return lost()
            this.cancelIdle?.activity(login.last)
          }, lost)
        }),
    })
  }
  watch(lockOnHide) {
    if (this.demo) return
    this.lockOnHide = lockOnHide
    this.watching = true
    if (!this.offline) this.connectedOnce = true
    this.scheduleLock()
    if (this.closed) return
    const channel = (this.channel = globalThis.BroadcastChannel
      ? new BroadcastChannel('302-device')
      : null)
    if (channel)
      channel.onmessage = (event) => {
        if (event.data === 'lock') {
          this.lockHere()
          return
        }
        if (event.data?.loginId) {
          if (this.vault.loginId === event.data.loginId) this.cancelIdle?.activity(event.data.at)
          return
        }
        void this.serialize(() => this.readDevice()).catch(() => {
          this.offline = true
          this.notify()
        })
      }
    if (!this.browser) {
      let latestCount,
        scheduled = false
      const changed = (count) => {
        // Several counts can arrive during a save. Check the newest one
        // after the write finishes, when our own receipt may have caught up.
        latestCount = count
        if (scheduled || (!this.offline && count === this.net.events.size)) return
        scheduled = true
        void this.serialize(() => {
          scheduled = false
          if (this.offline || latestCount !== this.net.events.size) return this.load()
        }).catch(() => {})
      }
      const paused = (error) => {
        if (error instanceof RelayDenied) this.refreshIssue = 'access'
        this.offline = true
        this.checkDenial(error)
        this.notify()
      }
      if (this.restricted) {
        this.stream = this.access.watch(changed, paused, () =>
          this.notify({ serviceChanged: true }),
        )
        // A sleeping phone may still have an apparently healthy connection
        // to its old network. Get a new count without replacing the screen.
        this.waking = new AbortController()
        const options = { signal: this.waking.signal }
        let hiddenAt = document.hidden ? Date.now() : null
        const wake = () => this.stream.wake()
        window.addEventListener('online', wake, options)
        window.addEventListener(
          'pageshow',
          (e) => {
            if (e.persisted) wake()
          },
          options,
        )
        document.addEventListener(
          'visibilitychange',
          () => {
            if (document.hidden) hiddenAt = Date.now()
            else {
              if (this.offline || (hiddenAt !== null && Date.now() - hiddenAt >= 15000)) wake()
              hiddenAt = null
            }
          },
          options,
        )
      } else {
        this.stream = new EventSource(this.base + '/v1/updates')
        this.stream.onmessage = (e) => changed(Number(e.data))
        this.stream.onerror = paused
      }
    }
  }
  stopWatching() {
    this.locking = true
    this.lockOnHide = null
    this.cancelIdle?.()
    this.waking?.abort()
    this.stream?.close()
    this.serviceAccess?.close()
    this.channel?.close()
    this.channel = null
    this.listeners.clear()
  }
  close() {
    this.closed = true
    this.shared = emptyVisibility()
    this.stopWatching()
  }
  async post(wire, event, upload, series = false) {
    let response, receipt
    try {
      if (this.closed) throw Error('This profile is locked.')
      const request = this.access?.request ?? fetch
      const path = upload ? '/v1/media' : series ? '/v1/events?series=1' : '/v1/events'
      response = await request(this.base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(upload ? { event: wire, ...upload } : wire),
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(15000),
      })
      receipt = parseJson(await readBounded(response.body, 4096), 4096)
    } catch {
      // A missing receipt can follow a successful write. Look for this
      // exact signed record in the refreshed log without sending it again.
      await this.load().catch(() => {})
      if (this.net.events.has(event.id)) return event
      throw Error('Couldn’t confirm delivery. Check for updates before trying again.')
    }
    if (!response.ok && receipt?.code === 'relay-busy')
      throw Error(
        'The service is busy. Keep your draft and check Service status before trying again.',
      )
    if (!response.ok && receipt?.code === 'author-capacity')
      throw Error(
        this.paths.size > 1
          ? 'Your profile has reached its share of this service’s space. Ask its operator for help. Your copy is unchanged.'
          : 'This service keeps only a little space for a profile with no link here. Link with someone, then try again. Your copy is unchanged.',
      )
    if (!response.ok && receipt?.code === 'history-capacity')
      throw Error(
        'The relay has too little space for this change. Ask its operator for help. Your copy is unchanged.',
      )
    if (upload && !response.ok && receipt?.code === 'media-capacity')
      throw Error('The shared file space is full. Nothing was sent. Send text or try again later.')
    if (!response.ok)
      throw Error(
        typeof receipt?.error === 'string'
          ? receipt.error.slice(0, 200)
          : 'Couldn’t send this. Please try again.',
      )
    try {
      await this.load()
    } catch {
      if (receipt?.id !== event.id)
        throw Error('Couldn’t confirm delivery. Check for updates before trying again.')
      throw Error(
        'The relay accepted this change but this browser couldn’t save the update. Check for updates before trying again.',
      )
    }
    if (receipt?.id !== event.id || !this.net.events.has(event.id))
      throw Error('Couldn’t confirm delivery. Check for updates before retrying.')
    return event
  }
  send(body, as = this.me, draft) {
    return traced('publish', () =>
      this.#publish(
        async () => ({ body: typeof body === 'function' ? await body() : body }),
        as,
        draft,
      ),
    )
  }
  publishSeries(build, draft) {
    return traced('publish', () => this.#publish(build, this.me, draft))
  }
  #publish(build, as = this.me, draft) {
    return this.serialize(async () => {
      await this.load()
      this.requireReady()
      const built = await build()
      const { upload, review, writing } = built
      const series = built.series ?? [built.body]
      const body = series.at(-1)
      if (!body || (upload && series.length !== 1)) throw Error('Check what you want to share.')
      if (upload && (!this.restricted || this.demo || !this.access))
        throw Error('This file needs an invitation-only service.')
      if (draft) {
        const { key, base } = draft
        if (
          as !== this.me ||
          !(
            (body.type === 'post' && writingKey(key) && key.startsWith('post.')) ||
            (body.type === 'reply' && writingKey(key) && key === 'reply.' + body.parent) ||
            (body.type === 'app' &&
              body.namespace === shareNamespace &&
              writingKey(key) &&
              ((writing === 'post' && key.startsWith('post.')) ||
                (writing === 'reply' && key.startsWith('reply.')))) ||
            (body.type === 'mail' && !upload && key === body.members.join('.'))
          )
        )
          throw Error('Check which draft you want to publish.')
        requireDraft(this.prefs, key, this.user, base)
        if (draftChoices(base).length > 1) throw Error('Choose a draft before publishing.')
      }
      const next = this.net.copy()
      const records = []
      for (const content of series) {
        const wire = await next.make(as, content)
        const event = await next.ingest(wire, true)
        records.push({ wire, event })
      }
      const { event } = records.at(-1)
      review?.()
      const pending = draft && { id: event.id, key: draft.key, revision: draftStamp(draft.base) }
      let saved = afterPublication(this.me, this.prefs, pending)
      if (body.type === 'mail' && as === this.me && mailEnabled(this))
        saved = queueMail(this, saved, event)
      if (built.photoFile) {
        if (!this.browser || !available(next, this.user, event.id))
          throw Error('Check the photo post.')
        saved = { ...saved, photoFiles: new Map(saved.photoFiles).set(event.id, built.photoFile) }
      }
      if (!this.browser && !this.demo) {
        const prefs = afterBlocks(next, this.me, saved)
        // Reject a known local size failure before releasing a signature.
        // Discardable exchange hints get the same treatment as in persist().
        checkDeviceSpace(
          next,
          this.state({ ...prefs, exchangeHints: new Map() }),
          this.vault.history,
        )
        const batch = records.length > 1
        if (batch && !this.relayView?.series)
          throw Error('Your host needs an update to save these changes together. Nothing was sent.')
        const wire = batch
          ? seriesRequest(
              this.prefs.transport.get('relayPosition')?.tip ?? this.net.tip,
              records.map((r) => r.wire),
            )
          : records[0].wire
        if (pending) {
          // One serialized sender per device, refreshed before every send.
          // The encrypted local marker contains neither text nor a request
          // to replay. A missing event always leaves the draft in place.
          const prefs = personal(this.prefs)
          prefs.transport.set('publication', pending)
          await this.persist(this.net, prefs)
        }
        if (this.closed) throw Error('This tab is locked.')
        review?.()
        return this.post(wire, event, upload, batch)
      }
      await this.persist(next, saved)
      return event
    }, true)
  }
  async message(to, text) {
    return this.mail([this.user, to], { mode: 'message', text })
  }
  async mail(members, data, expected = audienceSlots(this.net, members), editing) {
    const group = roster(members)
    const slots = [...expected]
    const draft = structuredClone(data)
    if (!this.canChat(group)) throw Error('Everyone needs a current link or path to talk.')
    return this.send(
      () => prepareMail(this.net, this.me, group, draft, slots),
      this.me,
      editing && { key: group.join('.'), base: editing },
    )
  }
  // Check the device list again inside the signing queue. Reading a message
  // must never bypass a device review, enable a transport or publish a draft.
  sendSeen(members, ids, slots) {
    const group = roster(members)
    return this.publishSeries(async () => {
      if (!this.canChat(group) || !sendReadReceipts(this)) throw Error('Read receipts are off.')
      checkAudience(this.net, group, slots)
      const targets = ids
        .filter(
          (id) =>
            !this.shared.readers.get(id)?.has(this.user) &&
            !this.shared.mailControls.get(id) &&
            this.prefs.seenActivity.has(id) &&
            this.net.events.get(id)?.author !== this.user &&
            conversationTarget(this.net, group, id),
        )
        .sort()
      if (!targets.length) throw Error('No new messages to confirm.')
      if (this.browser)
        return {
          body: await prepareMail(this.net, this.me, group, { mode: 'seen', targets }, slots),
        }
      // Hosted services alert on every mail envelope. Use a quiet encrypted
      // share for the same exact group instead of waking everyone's phone.
      const audience = { members: group, slots, rule: group.filter((id) => id !== this.user) }
      return {
        series: await prepareShare(
          this.net,
          this.me,
          publication,
          { kind: 'seen', targets },
          audience,
        ),
      }
    })
  }
  get fileStorage() {
    if (this.restricted && !this.closed && !this.offline && !this.demo)
      return this.serviceAccess?.media
  }
  async sendFile(members, data, expected, days) {
    const group = roster(members)
    const slots = [...expected]
    const draft = structuredClone(data)
    const service = this.base
    return this.#publish(() => {
      if (!this.canChat(group)) throw Error('Everyone needs a current link or path to talk.')
      if (!this.fileStorage || this.fileStorage.days !== days || service !== this.base)
        throw Error('The file storage period changed. Choose the file again to review it.')
      return prepareFileMail(this.net, this.me, group, draft, slots, service, days)
    })
  }
  async openFile(e, signal) {
    const access = this.access
    const available = () =>
      access &&
      access === this.access &&
      canOpen(this.net, this.me, e) &&
      this.canChat(e.body.members)
    if (!available()) throw Error('This file needs the original conversation service.')
    const data = await openFileMail(
      this.net,
      this.me,
      e,
      this.prefs.historyKeys.get(e.id),
      access,
      signal,
    )
    if (!available()) throw Error('This conversation is unavailable.')
    return data
  }
  async openMessage(e) {
    if (e.body.type === 'mail') {
      if (!this.canChat(e.body.members)) throw Error('This conversation is unavailable.')
      const data = await openMail(this.net, this.me, e, this.prefs.historyKeys.get(e.id))
      if (!data.file) return data
      // Previews and search need a description, never the file key.
      const { bytes, days } = data.file
      return Object.freeze({ ...data, file: Object.freeze({ bytes, days }) })
    }
    const peer = e.author === this.user ? e.body.to : e.author
    if (
      !this.primary ||
      e.body.type !== 'dm' ||
      (e.author !== this.user && e.body.to !== this.user) ||
      !this.canTalk(peer) ||
      this.net.events.get(e.id) !== e ||
      this.net.archived.has(e.id)
    )
      throw Error('This message is only available on the original device.')
    const text = await decrypt(this.me, this.person(peer).box, e)
    if (!this.canTalk(peer)) throw Error('This conversation is unavailable.')
    return { mode: 'message', text }
  }
  meet(to, as = this.me) {
    return this.send({ type: 'meet', to, epoch: this.net.epoch(as.id, to) }, as)
  }
  async backup() {
    if (!this.vault) throw Error('No personal profile to back up.')
    await this.serialize(async () => {
      await this.readDevice()
      const file =
        this.vault.history?.format >= 2
          ? await snapshot(this.me, this.net, this.state())
          : this.vault.history
      if (this.closed) throw Error('This tab is locked.')
      backup(this.vault, file)
    })
  }
  async updateUnlock(
    current,
    {
      action,
      minutes,
      mode = this.vault.sessionMode ?? 'tab',
      attachment,
      browserSetup,
      single,
      label = '',
      credential,
      signal,
    },
  ) {
    const prior = this.vault
    if (
      this.closed ||
      this.demo ||
      !prior ||
      this.frozen ||
      !current ||
      !['enable', 'timer', 'remove'].includes(action) ||
      !modes.has(mode) ||
      !delays.has(minutes)
    )
      throw Error('Unlock your active profile and enter your current passphrase.')
    if (!validLabel(label)) throw Error('Choose a short name for this way to unlock.')
    const me = await unlock(prior, current)
    if (me.signKey !== this.me.signKey || me.boxKey !== this.me.boxKey)
      throw Error('The profile changed. Unlock it again.')
    signal.throwIfAborted()
    const next =
      action === 'enable'
        ? await enablePasskey(me, this.person(this.user).name, {
            attachment,
            browserSetup,
            single,
            signal,
          })
        : null
    // Never hold up incoming security updates during the platform prompt.
    return this.serialize(async () => {
      await this.readDevice()
      signal.throwIfAborted()
      const v = this.vault
      if (
        this.closed ||
        this.frozen ||
        v.password.data !== prior.password.data ||
        v.unlockRevision !== prior.unlockRevision ||
        v.passkey?.credential !== prior.passkey?.credential ||
        v.idleMinutes !== prior.idleMinutes
      )
        throw Error('The device settings changed. Unlock this profile again.')
      const updated = {
        ...v,
        sessionMode: mode,
        idleMinutes: minutes,
        unlockRevision: (v.unlockRevision ?? 0) + 1,
      }
      if (action === 'remove') removeMethod(updated, credential)
      if (next) addMethod(updated, next, label)
      const remember = mode === 'stay' && action !== 'remove'
      if (remember && this.offline)
        throw Error('Reconnect to check for lock requests before staying signed in.')
      const login = remember ? await makeLogin(this.me, updated) : null
      signal.throwIfAborted()
      if (this.closed) throw Error('Unlock this profile again.')
      this.vault = await replace(v, updated, [], login)
      this.lastActivity = login?.last
      this.scheduleLock()
      this.channel?.postMessage('lock')
      this.notify()
    }, true)
  }
  // A session left open on a lost phone must not be enough to change
  // a helper or ask another device to forget a way to sign in.
  async confirmUnlock(authorization, signal) {
    const credential = authorization?.credential
    const password = typeof authorization === 'string' ? authorization : undefined
    if (this.demo || this.closed || this.frozen || (!password && !credential))
      throw Error('Enter the passphrase for this device.')
    const before = this.vault
    const me = await unlock(before, password, credential, signal)
    if (me.signKey !== this.me.signKey || me.boxKey !== this.me.boxKey)
      throw Error('The profile changed. Unlock it again.')
    signal?.throwIfAborted()
    if (this.closed) throw Error('This tab is locked.')
    return before
  }
  async signedControl(authorization, build, signal) {
    const before = await this.confirmUnlock(authorization, signal)
    return this.send(() => {
      signal?.throwIfAborted()
      if (
        this.closed ||
        this.frozen ||
        this.vault.password.data !== before.password.data ||
        this.vault.unlockRevision !== before.unlockRevision
      )
        throw Error('The device settings changed. Try again.')
      return build(this.net, this.me)
    })
  }
  changePassphrase(current, next) {
    return this.serialize(async () => {
      if (this.demo || !this.vault)
        throw Error('Use your personal profile to change its passphrase.')
      await this.readDevice()
      const prior = this.vault
      if (!current || typeof current !== 'string') throw Error('Enter your current passphrase.')
      const me = await unlock(prior, current)
      if (me.signKey !== this.me.signKey || me.boxKey !== this.me.boxKey)
        throw Error('The profile changed. Unlock it again.')
      if (next === current) throw Error('Choose a different passphrase.')
      const { password } = await protect(me, next)
      if (this.closed) throw Error('This tab is locked.')
      this.vault = await replace(prior, { ...prior, password })
      this.scheduleLock()
      this.channel?.postMessage('lock')
      this.notify()
    })
  }
  packet() {
    this.requireReady()
    return pack(this.net, this.me)
  }
  async grant(invite, label, authorization, signal, automatic) {
    const event = await this.signedControl(authorization, () => grantFor(invite), signal)
    if (label || automatic !== undefined)
      await this.changePreferences((prefs) => {
        if (label) prefs.labels.set(event.id, label)
        if (automatic !== undefined && canOfferInbox(this) && !automaticSync(this))
          setAutomatic(prefs, automatic)
        if (automaticSync(this) || (automatic && canOfferInbox(this))) trackInbox(prefs, event.id)
      })
    return event.id
  }
  revoke(grant, authorization, signal) {
    return this.signedControl(authorization, () => revokeDevice(this.net, grant), signal)
  }
  get serviceOffer() {
    if (this.demo || this.browser || !this.primary || !accessOrigin(this.base)) return null
    return Object.freeze({ origin: this.base, restricted: this.restricted })
  }
  privateUpdate(target, { request = null, history = true, service = null, sentPhotos } = {}) {
    return this.serialize(async () => {
      await this.load()
      this.requireReady()
      if (service !== null) {
        const current = this.serviceOffer
        if (
          !request ||
          !current ||
          current.origin !== service.origin ||
          current.restricted !== service.restricted
        )
          throw Error('The service changed. Review it before approving another device.')
      }
      const content = await exportPrivate(
        this.net,
        this.me,
        this.prefs,
        target,
        history,
        service,
        accessSummary(this.vault),
        sentPhotos,
      )
      // Only the reviewed new-device screen can accept this suggestion.
      // Never put a service URL or a standing permission in a synced setting.
      const offer =
        request && automaticSync(this)
          ? JSON.stringify({
              format: '302.approval/2',
              automatic: true,
              preferences: JSON.parse(content),
            })
          : content
      return deviceFile(this.net, this.me, target, offer, request)
    })
  }
  acceptPrivate(raw, expectedSlot = null) {
    return this.serialize(async () => {
      await this.load()
      this.requireReady()
      const { source, next, records, applicationData, from } = await receiveDeviceFile(
        raw,
        this.net,
        this.me,
      )
      if (expectedSlot && (!syncEnabled(this.prefs) || expectedSlot !== from))
        throw Error('This update doesn’t match the connected device.')
      if (!this.browser && records.length)
        throw Error('Sync your public history through the same relay first.')
      const { prefs, changes } = await importPrivate(
        next,
        this.me,
        this.prefs,
        applicationData,
        from,
        source,
      )
      if (records.length || changes) await this.persist(next, prefs, { revealPosts: !expectedSlot })
      return { from, count: records.length + changes }
    })
  }
  acceptChanges(slot, text) {
    return this.serialize(async () => {
      await this.readDevice()
      if (!this.browser || !canConnect(this, slot)) throw Error('The connection ended.')
      const { next, received } = await reconcile(this.net, text)
      if (received.length) await this.persist(next)
      return received
    })
  }
  finishRestore(head) {
    return this.changePreferences((prefs) => {
      if (!this.restoring || this.offline || !canSign(this.net, this.me))
        throw Error('This device can’t resume signing.')
      if (!head || this.signingHead !== head)
        throw Error('The latest changes just moved. Review them once more.')
      prefs.recovery.clear()
    })
  }
  delivery(members, compact = false, expected = audienceSlots(this.net, members)) {
    const group = roster(members)
    const slots = [...expected]
    return this.serialize(async () => {
      await this.readDevice()
      if (!this.browser || !this.canChat(group)) throw Error('Check your conversation links first.')
      checkAudience(this.net, group, slots)
      const tip = this.net.tip
      const code = compact
        ? await prepareChanges(this.net, this.me, group, this.prefs.exchangeHints)
        : await prepareDelivery(this.net, this.me, group)
      if (!this.canChat(group) || this.net.tip !== tip) throw Error('Prepare a fresh update.')
      checkAudience(this.net, group, slots)
      return { tip, code, compact }
    })
  }
  receiveChanges(text, expected) {
    return this.serialize(async () => {
      await this.readDevice()
      this.requireReady()
      if (!this.browser || this.frozen) throw Error('This device can’t open a conversation update.')
      const { next, sender, slot, members, received, tips } = await openChanges(
        this.net,
        this.me,
        text,
      )
      if (expected && expected !== sender) throw Error('This update is from a different person.')
      if (!this.canChat(members)) throw Error('This conversation is no longer available.')
      const prefs = withReceipt(this.prefs, { slot, tips })
      if (received.length || prefs !== this.prefs)
        await this.persist(next, prefs, { revealPosts: true })
      return { sender, count: received.length, members }
    })
  }
  async receive(input, expected, recovery = false) {
    if (!this.browser) throw Error('This profile gets updates from its relay.')
    const start =
      typeof input === 'string'
        ? input
        : new TextDecoder().decode(input.subarray(0, deliveryPrefix.length))
    if (start.startsWith(deliveryPrefix) || start.startsWith(changesPrefix)) {
      if (recovery || this.restoring)
        throw Error('Ask your contact for an ordinary signed update from Settings.')
      const text =
        typeof input === 'string'
          ? input
          : new TextDecoder('utf-8', { fatal: true }).decode(input).trim()
      if (start.startsWith(changesPrefix)) return this.receiveChanges(text, expected)
      return this.merge(await openDelivery(this.net, this.me, text), expected)
    }
    const remote = typeof input === 'string' ? await readTransferText(input) : await unpack(input)
    return this.merge(remote, expected, recovery)
  }
  merge(remote, expected, recovery = false) {
    return this.serialize(async () => {
      await this.readDevice()
      if (recovery !== this.restoring) throw Error('This device changed. Open the update again.')
      const { sender } = remote
      if (sender === this.user && (remote.grant ?? sender) === this.slot)
        throw Error('This is your own code. Use the other person’s update.')
      if (expected && sender !== expected) throw Error('This update is from a different person.')
      if (this.net.blocked(this.user, sender))
        throw Error('This profile is blocked or unavailable.')
      if (remote.members && !this.canChat(remote.members))
        throw Error('The group is no longer connected.')
      const { next, records } = await merge(this.net, remote.net)
      if (remote.device && !currentDevice(next, sender, remote.device, remote.grant))
        throw Error('This update came from a device that no longer has access.')
      if (remote.members && (!canSign(next, this.me) || !next.canConverse(remote.members)))
        throw Error('The update no longer has a current path for every participant.')
      if (recovery) {
        if (sender !== this.user && !this.paths.has(sender) && !next.paths(this.user).has(sender))
          throw Error(
            'Choose an update from a contact in your network or one of your other devices.',
          )
        const result = compareCopies(this.net, remote.net, this.user, this.slot)
        if (result === 'unknown')
          throw Error('This update has no record of this device. Try another contact.')
        const prefs = personal(this.state())
        prefs.recovery.set('sender', sender)
        prefs.recovery.delete('checkedRelay')
        prefs.recovery.set('comparison', result)
        await this.persist(next, prefs, { revealPosts: true })
      } else {
        const prefs =
          sender === this.user
            ? this.prefs
            : withReceipt(this.prefs, {
                slot: remote.grant ?? sender,
                tips: historyTips(remote.net),
              })
        if (records.length || prefs !== this.prefs)
          await this.persist(next, prefs, { revealPosts: true })
      }
      // Only the sender’s own signed update can tell the meeting screen
      // which pair of confirmations they have already received.
      const linkMatch = linkStatus(remote.net, this.user, sender).match
      return { sender, count: records.length, members: remote.members, linkMatch }
    })
  }
  static async sample() {
    const demo = await example()
    const s = new Session(demo.me)
    s.demo = demo
    s.net = demo.net
    s.prefs.following = new Set(demo.following)
    await s.refreshContent()
    return s
  }
  static async create(name, password, address = '') {
    if (await stored()) throw Error('A profile is already saved here. Reload to unlock it.')
    const relay = relayOrigin(address)
    const me = await identity().catch((error) => {
      if (error?.name !== 'OperationError') throw error
      throw Error(
        'Your browser couldn’t create this profile. Nothing was saved. Try again or update your browser.',
      )
    })
    const protectedKeys = await protect(me, password)
    const s = new Session(me, { ...protectedKeys, browser: !relay, relay })
    if (!relay) defaultMail(s.prefs)
    s.fresh = true
    await s.send({ type: 'profile', kind: 'person', name, box: me.box, bio: '' })
    return s
  }
  static async install(approval, password, address = '', signal, restricted = false, automatic) {
    if (await stored()) throw Error('A profile is already saved here. Reload to unlock it.')
    const { me, net, applicationData } = approval
    const relay = relayOrigin(address)
    if (
      relay &&
      approval.service &&
      (approval.service.origin !== relay || approval.service.restricted !== restricted)
    )
      throw Error('Use the service approved by your original device or keep this copy offline.')
    const s = new Session(me, { ...(await protect(me, password)), browser: !relay, relay })
    try {
      signal?.throwIfAborted()
      const { prefs } = await importPrivate(net, me, s.prefs, applicationData, approval.from, net)
      if (!relay) defaultMail(prefs)
      if (!relay && automatic !== undefined && approval.automatic === true)
        setAutomatic(prefs, automatic)
      if (relay) {
        signal?.throwIfAborted()
        if (restricted) {
          prefs.transport.set('authorizedOrigin', relay)
          s.serviceAccess = new RelayAccess(relay, me)
          await s.serviceAccess.connect(null, signal)
        }
        const { next, position } = await new RelayView(relay, s.serviceAccess).join(net)
        net.replace(next)
        if (position) prefs.transport.set('relayPosition', position)
      }
      if (!canSign(net, me)) throw Error('This device no longer has access.')
      signal?.throwIfAborted()
      approval.confirm()
      s.fresh = true
      await s.persist(net, prefs)
      return s
    } catch (error) {
      s.close()
      throw error
    }
  }
  static async resume(v, password, restore = false, credential) {
    const me = await unlock(v, password, credential)
    const s = await Session.openProfile(v, me, restore, password === undefined)
    if (v.sessionMode === 'stay' && !restore && !s.frozen && !s.offline && !v.lockReason) {
      try {
        // Another tab might have already signed in while this one was
        // locked. Don't replace its session out from under it.
        if (v.loginId && currentLogin(s.vault, await loginClock())) {
          s.lastActivity = Date.now()
          if (!(await recordActivity(v.loginId, s.lastActivity))) throw Error()
        } else {
          const login = await makeLogin(me, s.vault)
          s.vault = await replace(s.vault, s.vault, [], login)
          s.lastActivity = login.last
        }
      } catch {
        // Losing support for persistent keys must not prevent signing in.
        s.loginUnavailable = true
      }
    }
    return s
  }
  static async reopen(v) {
    if (v.sessionMode !== 'stay' || !v.loginId) return {}
    let s
    try {
      const login = await savedLogin()
      if (!currentLogin(v, login)) throw Error()
      const me = await openLogin(v, login)
      // Use the same verified history and mandatory relay check as a
      // screen-lock sign-in. Never downgrade to offline access by accident.
      s = await Session.openProfile(v, me, false, true)
      const latest = await loginClock()
      if (s.frozen || s.closed || !currentLogin(v, latest)) throw Error()
      s.lastActivity = latest.last
      return { session: s }
    } catch (error) {
      s?.close()
      await endLogin(v.loginId)
      return error instanceof LockCheckUnavailable ? { notice: error.message } : {}
    }
  }
  static async openProfile(v, me, restore, requireOnline) {
    const s = new Session(me, v)
    if (v.history) {
      const { net, state, missingPhotos } = await openDeviceSnapshot(me, v.history)
      s.missingPhotos = missingPhotos
      s.net = net
      s.prefs = personal(state)
      if (s.browser && !restore) defaultMail(s.prefs, s)
      if (restore) {
        s.prefs.backupCheck.clear()
        s.prefs.exchangeHints.clear()
        s.prefs.live = false
        setDeviceSync(s.prefs, false)
        setAutomatic(s.prefs, false, { held: true })
        configureMail(s.prefs, false)
        s.prefs.transport.delete('deliveryHelp')
        s.prefs.transport.delete('confirmSaves')
        s.prefs.transport.delete('relayPosition')
        s.prefs.transport.delete('authorizedOrigin')
        s.prefs.transport.delete('joining')
        s.prefs.transport.delete('publication')
        s.prefs.recovery.clear()
        s.prefs.recovery.set('restoring', s.signingHead)
        s.fresh = true
        await s.persist(net)
      }
      await s.enforceLocks(net, s.prefs)
      await s.refreshContent()
    } else if (restore || v.browser) throw Error('This file needs a copy of your network history.')
    if (!s.browser) {
      if (v.relay) relayOrigin(v.relay)
      try {
        await traced('service', () => s.refresh())
      } catch (error) {
        if (!v.history || s.closed) throw error
        if (requireOnline) {
          s.close()
          throw new LockCheckUnavailable(
            'Couldn’t check for a lock or removal. Try again online or use your passphrase to open the saved copy.',
          )
        }
      }
    }
    if (!ownsKeys(s.net, me))
      throw Error('This network doesn’t know your profile yet. Try the site where you created it.')
    if (s.vault.lockReason && s.vault.lockReason !== 'revoked') {
      const next = { ...s.vault }
      delete next.lockReason
      s.vault = await replace(s.vault, next)
    }
    return s
  }
}
