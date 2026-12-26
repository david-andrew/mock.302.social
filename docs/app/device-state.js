// SPDX-License-Identifier: AGPL-3.0-only
// A private entry is addressed by field and key. A deletion has a version
// too, so reopening an old update cannot bring a removed bookmark back.
import { checkPhoto, available, reference } from './public-photos.js'
import { validSummary } from './access-methods.js'
import { lockStatus } from '../protocol/locks.js'
import { id, instant, matches, literal, string, isRecord } from '../protocol/fields.js'
import { accessOrigin } from '../protocol/relay-access.js'
import { maxBundleBytes, parseJson } from '../protocol/codec.js'
import { verifyAuthor } from '../protocol/author.js'
import { conversationId, canOpen, openMail, messageKeyForSync } from '../protocol/mail.js'
import { shares, canReadShare, openShare, shareKeyForSync } from '../protocol/sharing.js'
import { agreementApp } from '../protocol/agreements.js'
import { publication, validDefault } from './visibility.js'
import { validGuide } from './discovery.js'
import { draftRows, editDraft, mergeDraft, writingKey, validWriting } from './drafts.js'

const lists = [
  'saved',
  'following',
  'muted',
  'hidden',
  'reviewed',
  'pinnedTools',
  'watching',
  'seenActivity',
]
const synced = [...lists, 'labels', 'options', 'drafts', 'read', 'cards', 'reminders', 'guides']
const maps = [
  ...synced.slice(lists.length),
  'versions',
  'draftBranches',
  'photoFiles',
  'historyKeys',
  'transport',
  'sources',
  'recovery',
  'backupCheck',
  'exchangeHints',
  'unlockReports',
]
export function personal(state = {}) {
  const prefs = { live: state.live === true }
  for (const name of lists)
    prefs[name] =
      state[name] instanceof Set
        ? new Set(state[name])
        : new Set(Array.isArray(state[name]) ? state[name].filter(id) : [])
  for (const name of maps) prefs[name] = new Map(state[name] ?? [])
  return prefs
}

// Local, encrypted transport hints. A newly linked device has its own history.
// Limit the number of peers and evict the oldest entries first.
export function withReceipt(prefs, { slot, tips }) {
  const prior = prefs.exchangeHints.get(slot)
  if (prior?.length === tips.length && tips.every((id, i) => id === prior[i])) return prefs
  const hints = new Map(prefs.exchangeHints)
  hints.delete(slot)
  hints.set(slot, tips.slice())
  while (hints.size > 64) hints.delete(hints.keys().next().value)
  return { ...prefs, exchangeHints: hints }
}
const address = (field, key) => field + '/' + key
const valueAt = (prefs, field, key) =>
  prefs[field] instanceof Set
    ? prefs[field].has(key)
      ? true
      : null
    : (prefs[field].get(key) ?? null)
const slot = (me) => me.grant ?? me.id
const known = (net, owner, who) => who === owner || net.devices.get(who)?.owner === owner

function valid(field, key, value, net, owner) {
  if (!synced.includes(field) || !string(352, true)(key)) return false
  if (field === 'drafts' && writingKey(key)) return validWriting(net, key, value)
  if (lists.includes(field)) return id(key) && (value === true || value === null)
  if (field === 'guides') return validGuide(key, value)
  if (field === 'cards')
    return id(key) && key !== owner && (value === null || value?.author === key)
  if (field === 'reminders')
    return (
      id(key) && key !== owner && (value === null || (instant(value) && value <= 8640000000000000))
    )
  if (field === 'options' && key === 'pauseReports')
    return value === null || [1, 2, 3, 4].includes(value)
  if (field === 'options' && key === 'audience') return value === null || validDefault(value)
  if (field === 'labels')
    return (
      known(net, owner, key) &&
      (value === null ||
        (string(48, true)(value) && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)))
    )
  if (field === 'options')
    return (
      key === 'language' &&
      (value === null || (string(64, true)(value) && /^[a-z0-9-]+$/i.test(value)))
    )
  const peers = key.split('.')
  if (
    !peers.includes(owner) ||
    conversationId(peers) !== key ||
    peers.some((k) => !net.people.has(k))
  )
    return false
  if (value === null) return true
  if (field === 'read') return instant(value)
  return matches(value, {
    text: string(64000),
    mode: (m) => ['message', 'letter'].includes(m),
    subject: string(150),
    group: string(64),
    reply: (v) => v === null || id(v),
  })
}

export function versionChanges(previous, next, me) {
  for (const field of synced) {
    for (const key of new Set([...previous[field].keys(), ...next[field].keys()])) {
      if (valueAt(previous, field, key) === valueAt(next, field, key)) continue
      const entry = address(field, key)
      const prior = previous.versions.get(entry)
      if (field === 'drafts') {
        // A composer can supply its actual editing baseline instead of
        // consuming newer changes that arrived behind its back.
        if (next.versions.get(entry) === prior) {
          const base = draftRows(previous, key, me.id)
          editDraft(next, key, me, valueAt(next, field, key), base, base)
        }
        continue
      }
      next.versions.set(entry, [(prior?.[0] ?? 0) + 1, slot(me)])
    }
  }
}
function entries(prefs, owner) {
  const stamps = new Map(prefs.versions)
  // Existing preferences created by pre-sync clients belong to the original device.
  for (const field of synced) {
    for (const key of prefs[field].keys()) {
      const entry = address(field, key)
      if (!stamps.has(entry)) stamps.set(entry, [0, owner])
    }
  }
  return [...stamps].map(([entry, [n, who]]) => {
    const [field, key] = entry.split('/')
    const row = [field, key, valueAt(prefs, field, key), n, who]
    if (field === 'drafts' && prefs.draftBranches.has(key)) row.push(prefs.draftBranches.get(key))
    return row
  })
}
// The optional service address belongs to this one approval. Ordinary sync
// packets and backup preferences must never change another device’s transport.
const serviceShape = (value) =>
  matches(value, { origin: accessOrigin, restricted: (entry) => typeof entry === 'boolean' })

export function openApprovalData(raw) {
  const data = parseJson(raw, maxBundleBytes)
  if (data?.format === '302.approval/2') {
    if (
      !matches(data, {
        format: literal('302.approval/2'),
        automatic: literal(true),
        preferences: isRecord,
      })
    )
      invalid()
    return { applicationData: JSON.stringify(data.preferences), service: null, automatic: true }
  }
  if (data?.format !== '302.approval/1') return { applicationData: raw, service: null }
  if (
    !matches(data, {
      format: literal('302.approval/1'),
      service: serviceShape,
      preferences: isRecord,
    })
  )
    invalid()
  return { applicationData: JSON.stringify(data.preferences), service: Object.freeze(data.service) }
}
export async function exportPrivate(
  net,
  me,
  prefs,
  target,
  withHistory = true,
  service = null,
  access = null,
  savedPhotos = new Set(),
) {
  const keys = []
  if (withHistory) {
    for (const e of net.activeEvents()) {
      if (!canOpen(net, me, e) || e.body.box.keys.some((k) => k.slot === target)) continue
      const retained = prefs.historyKeys.get(e.id)
      if (!retained && !e.body.box.keys.some((k) => k.slot === slot(me))) continue
      try {
        const key = retained ?? (await messageKeyForSync(net, me, e))
        keys.push([e.id, key])
      } catch {
        // A single unreadable message must not prevent adding a device.
      }
    }
    for (const e of [...shares(net, publication), ...shares(net, agreementApp)]) {
      if (!canReadShare(net, me, e) || e.box.keys.some((k) => k.slot === target)) continue
      try {
        const key = prefs.historyKeys.get(e.id) ?? (await shareKeyForSync(net, me, e))
        keys.push([e.id, key])
      } catch {
        // This device may itself still be waiting for the earlier key.
      }
    }
  }
  const rows = entries(prefs, me.id)
  const format = rows.some(([field, key]) => field === 'drafts' && writingKey(key))
    ? '302.private/3'
    : prefs.draftBranches.size
      ? '302.private/2'
      : '302.private/1'
  const preferences = {
    format: access?.mode
      ? '302.private/6'
      : access?.methods.some((m) => m.removal)
        ? '302.private/5'
        : access
          ? '302.private/4'
          : format,
    entries: rows,
    keys,
    ...(access ? { access } : {}),
  }
  // A graph receipt does not imply that the full photo was delivered.
  // Only skip an original the receiving device separately acknowledged.
  const photos = []
  for (const [key, image] of prefs.photoFiles) {
    if (
      net.events.get(key)?.author === me.id &&
      !savedPhotos.has(key) &&
      available(net, me.id, key)
    )
      photos.push([key, image])
  }
  if (photos.length) {
    preferences.format = '302.private/7'
    preferences.photos = photos
  }
  if (service === null) return JSON.stringify(preferences)
  if (!serviceShape(service)) invalid()
  return JSON.stringify({ format: '302.approval/1', service, preferences })
}

function invalid() {
  throw Error('The private data is incomplete or uses a newer format. Nothing was saved.')
}
const privateFormats = [1, 2, 3, 4, 5, 6, 7].map((n) => '302.private/' + n)
const bounded = (rows) => Array.isArray(rows) && rows.length <= 100000
export async function importPrivate(net, me, prefs, raw, from, source) {
  const data = parseJson(raw, maxBundleBytes)
  const version = privateFormats.indexOf(data?.format) + 1
  if (
    !version ||
    !matches(
      data,
      {
        format: literal(privateFormats[version - 1]),
        ...(version === 7 ? { photos: (rows) => Array.isArray(rows) && rows.length <= 400 } : {}),
        ...(version >= 4 && version < 7
          ? { access: (summary) => validSummary(summary, version) }
          : {}),
        entries: bounded,
        keys: bounded,
      },
      version === 7 ? { access: (summary) => validSummary(summary, summary?.mode ? 6 : 5) } : {},
    )
  )
    invalid()
  const seen = new Set()
  const updated = personal(prefs)
  let changes = 0
  if (version === 7) {
    const files = new Set()
    for (const row of data.photos) {
      if (!Array.isArray(row) || row.length !== 2) invalid()
      const [key, image] = row
      if (
        !id(key) ||
        files.has(key) ||
        net.events.get(key)?.author !== me.id ||
        !reference(net, key)
      )
        invalid()
      files.add(key)
      if (!available(net, me.id, key)) continue
      await checkPhoto(net, key, image)
      if (updated.photoFiles.has(key)) continue
      updated.photoFiles.set(key, image)
      changes++
    }
  }
  // The verified envelope, never a claim inside the description, identifies
  // the source. A report does not enroll, remove or authorize any method.
  if (version >= 4 && data.access) {
    if (!id(from) || from === slot(me) || !known(net, me.id, from)) invalid()
    const previous = prefs.unlockReports.get(from)
    if (!previous || previous.revision <= data.access.revision) {
      // Only use the signed source before merging, never our local union.
      // This is evidence of what arrived, not proof of a lock taking effect.
      const requests = new Set(previous?.requests)
      const priorCount = requests.size
      if (source) {
        for (const [id, r] of lockStatus(source).requests)
          if (r.slot === from && r.owner === me.id) requests.add(id)
      }
      if (!previous || previous.revision < data.access.revision) {
        updated.unlockReports.set(from, {
          ...data.access,
          received: Date.now(),
          requests: [...requests],
        })
        changes++
      } else if (requests.size > priorCount) {
        // A method might have been removed before the request arrived.
        // Keep the original report and timestamp at the same revision.
        updated.unlockReports.set(from, { ...previous, requests: [...requests] })
        changes++
      }
    }
  }
  for (const row of data.entries) {
    if (
      !Array.isArray(row) ||
      (row.length !== 5 && !(version >= 2 && row.length === 6 && row[0] === 'drafts'))
    )
      invalid()
    const [field, key, value, n, who, extra = []] = row
    if (
      !instant(n) ||
      n > 1e12 ||
      !id(who) ||
      !known(net, me.id, who) ||
      !valid(field, key, value, net, me.id)
    )
      invalid()
    const name = address(field, key)
    if (seen.has(name)) invalid()
    seen.add(name)
    if (field === 'drafts') {
      if (version < 3 && writingKey(key)) invalid()
      if (!bounded(extra) || (row.length === 6 && !extra.length)) invalid()
      const slots = new Set([who])
      for (const r of extra) {
        if (!Array.isArray(r) || ![2, 3].includes(r.length)) invalid()
        const [other, counter, edit] = r
        if (
          !id(other) ||
          !known(net, me.id, other) ||
          slots.has(other) ||
          !instant(counter) ||
          counter > 1e12 ||
          (r.length === 3 && !valid(field, key, edit, net, me.id))
        )
          invalid()
        slots.add(other)
      }
      if (mergeDraft(updated, key, me.id, [[who, n, value], ...extra])) changes++
      continue
    }
    const prev = prefs.versions.get(name) ?? (prefs[field].has(key) ? [0, me.id] : null)
    const stale = prev && (prev[0] > n || (prev[0] === n && prev[1] >= who))
    if (field === 'cards' && value !== null) {
      const current = prefs.cards.get(key)
      // A newer signed edition can arrive through a device with a lower
      // counter. A deletion still competes by version like any other setting.
      if (stale && (!current || current.issued >= value.issued)) continue
      const checked = await verifyAuthor(value, key)
      if (current?.issued === checked.issued && current.sig !== checked.sig) invalid()
      if (!current || current.issued < checked.issued) updated.cards.set(key, checked)
      if (!stale) updated.versions.set(name, [n, who])
      changes++
      continue
    }
    if (stale) continue
    updated.versions.set(name, [n, who])
    if (value === null) updated[field].delete(key)
    else if (lists.includes(field)) updated[field].add(key)
    else updated[field].set(key, value)
    changes++
  }
  for (const key of updated.cards.keys())
    if (!updated.following.has(key) || net.blocked(me.id, key)) updated.cards.delete(key)
  for (const key of updated.sources.keys())
    if (!updated.cards.has(key) || !updated.following.has(key)) updated.sources.delete(key)
  const restricted = new Map(
    [...shares(net, publication), ...shares(net, agreementApp)].map((e) => [e.id, e]),
  )
  for (const row of data.keys) {
    if (!Array.isArray(row) || row.length !== 2 || !row.every(id)) invalid()
    const [eventId, key] = row
    const share = restricted.get(eventId)
    if (share) {
      if (
        !canReadShare(net, me, share) ||
        updated.historyKeys.has(eventId) ||
        share.box.keys.some((k) => k.slot === slot(me))
      )
        continue
      await openShare(net, me, share, key)
      updated.historyKeys.set(eventId, key)
      changes++
      continue
    }
    const event = net.events.get(eventId)
    if (
      !canOpen(net, me, event) ||
      updated.historyKeys.has(eventId) ||
      event.body.box.keys.some((k) => k.slot === slot(me))
    )
      continue
    await openMail(net, me, event, key)
    updated.historyKeys.set(eventId, key)
    changes++
  }
  return { prefs: updated, changes }
}

// The caller has opened the file and replayed the signed history. Compare
// private content too. A complete signing chain can still lack newer drafts.
export function privateChanges(previous, next) {
  const changes = new Set()
  // Each key already commits to one verified image. Comparing IDs avoids
  // serializing every full JPEG again during a backup check.
  if (
    previous.photoFiles.size !== next.photoFiles.size ||
    [...next.photoFiles.keys()].some((key) => !previous.photoFiles.has(key))
  )
    changes.add('larger photos')
  const labels = {
    drafts: 'drafts',
    draftBranches: 'drafts',
    historyKeys: 'access to older messages and restricted items',
    saved: 'saved posts',
    cards: 'writer pages',
    following: 'follows',
    guides: 'saved topics and places',
    read: 'reading position',
    muted: 'muted profiles',
    hidden: 'hidden posts',
    watching: 'followed discussions',
    seenActivity: 'catch-up history',
    reviewed: 'report reviews',
    pinnedTools: 'saved tools',
    labels: 'device names',
    transport: 'connection settings',
    live: 'direct connections',
    reminders: 'reminders',
    sources: 'writer addresses',
    options: 'preferences',
    recovery: 'recovery status',
  }
  for (const key of Object.keys(labels)) {
    const current = next[key],
      prior = previous[key]
    if (
      typeof current === 'boolean'
        ? current !== prior
        : current.size !== prior.size ||
          [...current.keys()].some(
            (k) =>
              !prior.has(k) ||
              (current instanceof Map &&
                JSON.stringify(current.get(k)) !== JSON.stringify(prior.get(k))),
          )
    )
      changes.add(labels[key])
  }
  if (
    !changes.size &&
    JSON.stringify([...previous.versions]) !== JSON.stringify([...next.versions])
  )
    changes.add('sync history')
  return [...changes]
}
