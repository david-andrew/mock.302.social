// SPDX-License-Identifier: AGPL-3.0-only
// Never insert a decrypted body in Network, a writer page or a public event.
// This projection belongs to one unlocked session and one verified history.
import { known } from './known.js'
import { postPhoto, publicPhoto, reference } from './public-photos.js'
import {
  shares,
  shareRule,
  previewShare,
  checkShare,
  prepareShare,
  openShare,
  canReadShare,
  retireShare,
} from '../protocol/sharing.js'
import {
  encode,
  id,
  instant,
  literal,
  matches,
  postBody,
  string,
  sortedKeys,
} from '../protocol/fields.js'
import {
  friendships,
  possibleMailControl,
  conversationTarget,
  seenTargets,
  openMail,
  canOpen,
} from '../protocol/mail.js'
import { extension } from '../protocol/extensions.js'
import { parseJson } from '../protocol/codec.js'
import { archiveCard, bonds } from '../protocol/bonds.js'
import { agreementApp, readAgreements, includeAgreements } from '../protocol/agreements.js'
import { profileBook } from './pet-photos.js'
import { currentPortraits, photoUrl, portraitImage, portraitRecords } from './portraits.js'

export const publication = 'social.302.content.v1'
export const audienceRule = (v) => v === 'public' || v === 'known' || shareRule(v)
export const validDefault = (v) =>
  matches(
    v,
    { usual: audienceRule },
    {
      temporary: (t) =>
        matches(t, { rule: audienceRule, until: (n) => instant(n) && n <= 8640000000000000 }),
    },
  )
export function defaults(s, now = Date.now()) {
  const option = s.prefs.options.get('audience')
  if (!option) return { usual: 'public', rule: 'public' }
  if (!validDefault(option)) return { usual: 'self', rule: 'self' }
  const { usual, temporary } = option
  return temporary && temporary.until > now ? { usual, ...temporary } : { usual, rule: usual }
}
export function setDefault(s, rule, duration = 0) {
  return s.changePreferences((prefs) => {
    if (rule !== 'public') previewReaders(s, rule)
    if (![0, 3600000, 86400000, 604800000].includes(duration)) throw Error('Choose how long.')
    const option = duration
      ? {
          usual: defaults(s).usual,
          temporary: { rule, until: Date.now() + duration },
        }
      : { usual: rule }
    prefs.options.set('audience', option)
  })
}

const detailShape = { kind: literal('detail'), label: string(48, true), text: string(512, true) }
const details = extension('social.302.details.v1', (v) => {
  if (matches(v, detailShape) || matches(v, { kind: literal('remove'), target: id })) return v
  throw Error('Give this detail a short label and some text.')
})
// A temporary pause is an instruction to current clients, never a claim
// that a previously public or delivered object can be made unreadable.
function parsePause(v) {
  if (
    matches(
      v,
      {
        items: (list) => sortedKeys(list, 1, 64, (k) => k),
        until: (t) => instant(t) && t <= 8640000000000000,
        revision: (n) => instant(n) && n > 0 && n <= 1e12,
      },
      { readers: (list) => sortedKeys(list, 1, 71, (k) => k) },
    )
  )
    return v
  throw Error('Check which items to hide.')
}
const pauses = extension('social.302.pause.v1', parsePause)

// Both participants can hide an agreed role. Keep their choices separate
// so one person's "show again" can never clear the other person's limit.
function requestKey(event, author) {
  if (!event) return
  if (event.author === author) return event.id
  const { body } = event
  if (body.type !== 'app' || ![bonds.namespace, agreementApp].includes(body.namespace)) return
  try {
    const offer = parseJson(body.data, 16384)
    if (offer.type === 'offer' && offer.to === author) return event.id + '/' + author
  } catch {
    // Unknown application data cannot give someone else control of a record.
  }
}

// A reader can follow public posts without a path. Apply display requests
// from their authors even if ordinary network-only extensions are hidden.
function displayRequests(net, data) {
  for (const { id, author, body } of net.activeEvents()) {
    if (body.type !== 'app' || body.namespace !== pauses.namespace) continue
    let value
    try {
      value = parsePause(parseJson(body.data, 16384))
    } catch {
      continue
    }
    const request = {
      id,
      revision: value.revision,
      until: value.until,
      readers: value.readers ?? [],
    }
    for (const target of value.items) {
      const key = requestKey(net.events.get(target), author)
      if (!key) continue
      const old = data.paused.get(key)
      if (
        old &&
        (old.revision > value.revision || (old.revision === value.revision && old.id > id))
      )
        continue
      data.paused.set(key, request)
    }
  }
}

function validContent(value) {
  if (matches(value, { kind: literal('seen'), targets: seenTargets })) return true
  if (matches(value, { kind: literal('post'), body: postBody })) return true
  if (matches(value, { kind: literal('photo'), pet: id, post: id, member: id })) return true
  if (matches(value, { kind: literal('bio'), text: string(240, true) })) return true
  if (matches(value, detailShape)) return true
  if (matches(value, { kind: literal('portrait'), key: id, image: photoUrl })) return true
  if (matches(value, { kind: literal('reply'), root: id, parent: id, text: string(2000, true) }))
    return true
  if (matches(value, { kind: literal('card'), card: (v) => v?.type === 'card' })) {
    bonds.event(value.card)
    return true
  }
  return false
}
const later = (a, b) => !b || a.time > b.time || (a.time === b.time && a.id > b.id)
export function emptyVisibility() {
  return {
    records: new Map(),
    friends: new Map(),
    mailControls: new Map(),
    reactions: new Map(),
    readers: new Map(),
    agreements: new Map(),
    profiles: new Map(),
    bios: new Map(),
    details: new Map(),
    portraits: new Map(),
    photoPosts: new Map(),
    cards: new Map(),
    posts: new Map(),
    replies: new Map(),
    paused: new Map(),
    missing: new Set(),
  }
}

function indexSeen(net, me, data, author, members, targets) {
  if (!members.includes(me.id) || !net.canConverse(members)) return
  for (const id of targets) {
    const original = conversationTarget(net, members, id)
    if (!original || original.author === author || data.mailControls.get(id)) continue
    if (!data.readers.has(id)) data.readers.set(id, new Set())
    data.readers.get(id).add(author)
  }
}

// An ordinary message can have the same size. Only retain the authenticated
// choice or a negative result, never the text of a matching message.
async function indexMailControl(net, me, prefs, before, data, e) {
  if (!canOpen(net, me, e)) return
  let choice = before?.mailControls?.get(e.id)
  if (choice === undefined) {
    try {
      const payload = await openMail(net, me, e, prefs.historyKeys.get(e.id))
      choice = ['reaction', 'seen', 'friend'].includes(payload.mode) ? payload : null
    } catch {
      // The original device might share a missing history key later.
      return
    }
  }
  data.mailControls.set(e.id, choice)
  if (choice?.mode !== 'reaction' || !conversationTarget(net, e.body.members, choice.target)) return
  const entries = data.reactions.get(choice.target) ?? new Map()
  if (later(e, entries.get(e.author)))
    entries.set(e.author, { time: e.time, id: e.id, emoji: choice.emoji })
  data.reactions.set(choice.target, entries)
}

export async function readVisibility(net, me, prefs, before) {
  const data = emptyVisibility()
  data.agreements = await readAgreements(net, me, prefs.historyKeys)
  // Index once per view, alongside profiles. Opening several direct
  // connections should not require scanning the whole log per friend.
  for (const event of net.activeEvents()) {
    if (possibleMailControl(event)) await indexMailControl(net, me, prefs, before, data, event)
    if (event.body.type === 'profile') data.profiles.set(event.author, event.id)
    if (
      event.body.type === 'post' &&
      event.body.image &&
      !net.removed.has(event.id) &&
      reference(net, event.id)
    ) {
      const list = data.photoPosts.get(event.author) ?? []
      list.push(event.id)
      data.photoPosts.set(event.author, list)
    }
  }
  data.friends = friendships(net, me.id, data.mailControls)
  // Resolve after indexing, including when a receipt arrived before its target.
  for (const [key, control] of data.mailControls) {
    if (control?.mode !== 'seen') continue
    const event = net.events.get(key)
    indexSeen(net, me, data, event.author, event.body.members, control.targets)
  }
  const removed = new Set()
  for (const { author, id, value } of details.read(net, me.id)) {
    if (value.kind === 'remove') removed.add(author + '/' + value.target)
    else data.details.set(id, { id, author, value })
  }
  for (const [id, e] of data.details) if (removed.has(e.author + '/' + id)) data.details.delete(id)
  displayRequests(net, data)
  const portraits = currentPortraits(net)
  for (const [author, { id, event }] of portraits) {
    const old = before?.portraits.get(author)
    const image = old?.id === id ? old.image : portraitImage(net, event)
    if (image) data.portraits.set(author, { id, author, image })
  }
  for (const record of shares(net, publication)) {
    if (!canReadShare(net, me, record)) continue
    const { id, author, time } = record
    let entry = before?.records.get(id)
    if (!entry) {
      try {
        const opened = await openShare(net, me, record, prefs.historyKeys.get(id))
        if (!validContent(opened.value)) continue
        entry = { ...opened, id, author, time, record }
      } catch {
        if (author === me.id) data.missing.add(id)
        continue
      }
    }
    data.records.set(id, entry)
    const { value } = entry
    const projected = { id, author, time, access: entry }
    switch (value.kind) {
      case 'seen':
        indexSeen(net, me, data, author, entry.members, value.targets)
        break
      case 'post':
        data.posts.set(id, { ...projected, body: value.body })
        break
      case 'reply':
        data.replies.set(id, {
          ...projected,
          body: { type: 'reply', parent: value.parent, text: value.text },
        })
        break
      case 'bio':
        if (
          author === record.slot &&
          !net.people.get(author).bio &&
          later(entry, data.bios.get(author))
        )
          data.bios.set(author, entry)
        break
      case 'detail':
        data.details.set(id, { ...projected, value })
        break
      case 'portrait':
        // Every reader follows the same public record, so a copy that lost to
        // a change on another device stays out of sight for all of them.
        if (portraits.get(author)?.value.key === value.key)
          data.portraits.set(author, { ...projected, image: value.image })
        break
      case 'card':
        data.cards.set(id, { ...projected, owner: author, ...value.card })
        break
    }
  }
  return data
}

export function pausedUntil(s, id, now = Date.now()) {
  const pause = s.shared?.paused.get(id)
  return pause?.until > now && !pause.readers.includes(s.user) ? pause.until : 0
}
export function ownLimit(s, id) {
  const key = requestKey(s.net.events.get(id), s.user)
  const pause = s.shared.paused.get(key)
  return pause?.until > Date.now() ? pause : null
}
function agreementVisible(s, from, to, id) {
  return s.user === from || s.user === to || (!pausedUntil(s, id) && !pausedUntil(s, id + '/' + to))
}
export function shown(s, author, id) {
  return author === s.user || !pausedUntil(s, id)
}
export function about(s, owner) {
  const access = s.shared.bios.get(owner)
  const profile = s.shared.profiles.get(owner)
  const id = access?.id ?? profile
  const text = access?.value.text ?? s.person(owner)?.bio ?? ''
  return { id, profile, access, text: shown(s, owner, id) ? text : '' }
}

// A visitor with a copy of the public history may open a profile without
// having a path. Show only that person's own records. Never project someone
// else's network, invitations, membership list, private data or comments.
export function publicProfileItems(s, owner) {
  const { net, user } = s
  if (!net.people.has(owner) || net.blocked(user, owner)) return []
  const entries = []
  const removed = new Set()
  for (const { author, id, value } of details.read(net, owner)) {
    if (author !== owner) continue
    if (value.kind === 'remove') removed.add(value.target)
    else entries.push({ id, author, value })
  }
  for (const { author, id, value } of bonds.read(net, owner)) {
    if (author !== owner) continue
    if (value.type === 'archive') removed.add(value.card)
    else if (value.type === 'card') entries.push({ id, author, value })
  }
  return entries.filter(({ id }) => !removed.has(id) && shown(s, owner, id))
}

// Add the unlocked person's own projections to the profile view. A private
// card has a single author. It can never stand in for another person's consent.
export function includeRestricted(s, book) {
  for (const [id, c] of book.cards) if (!shown(s, c.owner, id)) book.cards.delete(id)
  const byOwner = new Map()
  for (const c of s.shared.cards.values()) {
    if (!shown(s, c.owner, c.id)) continue
    const card = {
      ...c,
      people: new Map([[c.owner, { role: c.role, offers: [] }]]),
      photos: new Map(),
      removals: new Map(),
    }
    book.cards.set(c.id, card)
    byOwner.set(c.owner + '/' + c.access.record.item, card)
  }
  includeAgreements(book, s.shared.agreements)
  for (const [id, o] of book.relationships)
    if (!agreementVisible(s, o.from, o.to, id)) book.relationships.delete(id)
  for (const card of book.cards.values()) {
    for (const [person, member] of card.people) {
      if (!member.offers.some((id) => !agreementVisible(s, card.owner, person, id))) continue
      card.people.delete(person)
      for (const [id, ref] of card.photos ?? [])
        if (ref.post.author === person) card.photos.delete(id)
    }
  }
  const posts = new Map()
  for (const post of s.shared.posts.values())
    posts.set(post.author + '/' + post.access.record.item, post)
  for (const ref of s.shared.records.values()) {
    if (ref.value.kind !== 'photo') continue
    const { pet, post: source, member } = ref.value
    const owner = s.shared.agreements.get(member)?.from ?? ref.author
    const card = byOwner.get(owner + '/' + pet) ?? book.cards.get(pet)
    const post = posts.get(ref.author + '/' + source) ?? s.net.events.get(source)
    if (
      card?.kind !== 'pet' ||
      post?.body.type !== 'post' ||
      !post.body.image ||
      post.author !== ref.author ||
      !shown(s, post.author, post.id) ||
      s.net.removed.has(post.id) ||
      s.net.archived.has(post.id) ||
      s.net.withdrawn.has(post.id)
    )
      continue
    if (
      card.owner === ref.author
        ? member !== pet
        : !card.people.get(ref.author)?.offers.includes(member)
    )
      continue
    if (!card.photos.has(post.id)) card.photos.set(post.id, { id: ref.id, post, access: ref })
  }
  return book
}

// The association is itself encrypted when either object is restricted.
// It never sends the post again or gives a reader the other object's key.
export function photoAudience(s, card, post) {
  const audience = card.people.get(s.user)?.agreement ?? card.access ?? post.access
  if (!audience) return 'public'
  const others = audience.members.filter(
    (id) =>
      id !== s.user &&
      (!card.access || card.access.members.includes(id)) &&
      (!post.access || post.access.members.includes(id)) &&
      s.net.canMessage(s.user, id),
  )
  return previewShare(s.net, s.user, others.length ? others : 'self')
}
export function attachRestricted(s, card, post, member, signal) {
  const audience = photoAudience(s, card, post)
  const pet = card.access?.record.item ?? card.id
  const value = {
    kind: 'photo',
    pet,
    post: post.access?.record.item ?? post.id,
    member: card.owner === s.user ? pet : member,
  }
  return publishContent(s, value, audience, null, async () => {
    const current = includeRestricted(s, await profileBook(s.net, s.user)).cards.get(card.id)
    if (
      !current ||
      current.photos.has(post.id) ||
      (current.owner !== s.user && !current.people.get(s.user)?.offers.includes(member)) ||
      (post.access && !s.shared.posts.has(post.id)) ||
      s.net.removed.has(post.id)
    )
      throw Error('The pet or photo changed. Check your profile again.')
    signal.throwIfAborted()
  })
}

// Resolve a private list locally. The wire only needs the reviewed names.
export function previewReaders(s, rule) {
  if (rule !== 'known') return previewShare(s.net, s.user, rule)
  const ids = [...s.paths.keys()]
    .filter((id) => id !== s.user && known(s, id) && s.net.canMessage(s.user, id))
    .sort()
  if (ids.length > 71) throw Error('This reaches too many people. Choose a smaller group.')
  return Object.freeze({ ...previewShare(s.net, s.user, ids.length ? ids : 'self'), known: true })
}
export function reviewAudience(s, audience) {
  if (audience?.known && previewReaders(s, 'known').members.join() !== audience.members.join())
    throw Error('The people you know have changed. Review the names again.')
  if (audience !== 'public') checkShare(s.net, s.user, audience)
}
async function write(s, value, audience, previous) {
  if (!validContent(value)) throw Error('Check what you want to share.')
  if (audience === 'public') {
    if (value.kind === 'post') return [value.body]
    if (value.kind === 'detail') return [details.event(value)]
    if (value.kind === 'card') return [bonds.event(value.card)]
    throw Error('This needs a restricted audience.')
  }
  return prepareShare(s.net, s.me, publication, value, audience, previous?.record)
}
export function publishContent(s, value, audience, draft, validate) {
  const checked = structuredClone(value)
  return s.publishSeries(async () => {
    await validate?.()
    if (
      s.browser &&
      !s.demo &&
      audience === 'public' &&
      checked.kind === 'post' &&
      validContent(checked)
    ) {
      const split = await publicPhoto(checked.body)
      if (split) return split
    }
    return {
      series: await write(s, checked, audience),
      review: () => reviewAudience(s, audience),
      writing: checked.kind,
    }
  }, draft)
}

export function removeRestricted(s, id) {
  return s.send(() => {
    const item = s.shared.records.get(id)
    if (item?.author !== s.user) throw Error('This item is no longer available.')
    return retireShare(s.net, s.me, item.record)
  })
}

async function profileChanges(s, expected, name, bio, audience) {
  const current = about(s, s.user)
  if (!s.primary || current.id !== expected.id || current.profile !== expected.profile)
    throw Error('Your profile changed. Check the latest version before saving.')
  const pub = s.net.people.get(s.user)
  const visible = audience === 'public' ? bio : ''
  const profile = { type: 'profile', kind: 'person', name, box: pub.box, bio: visible }
  const series = []
  if (bio && audience !== 'public')
    series.push(...(await write(s, { kind: 'bio', text: bio }, audience, current.access)))
  if (name !== pub.name || visible !== pub.bio || !series.length) series.push(profile)
  if ((!bio || audience === 'public') && current.access)
    series.push(retireShare(s.net, s.me, current.access.record))
  return series
}
export function saveProfile(s, expected, name, bio, audience) {
  return s.publishSeries(async () => ({
    series: await profileChanges(s, expected, name, bio, audience),
    review: () => reviewAudience(s, audience),
  }))
}

// Any device can set the photo. Name and bio changes need the original one.
async function portraitChanges(s, expected, image, audience) {
  const current = s.shared.portraits.get(s.user)
  if (current?.id !== expected)
    throw Error('Your photo changed. Check the latest one before saving.')
  const series = []
  const key = encode(crypto.getRandomValues(new Uint8Array(32)))
  const limited = image && audience !== 'public'
  if (limited)
    series.push(...(await write(s, { kind: 'portrait', key, image }, audience, current?.access)))
  series.push(...portraitRecords(s.net, s.user, image && !limited ? { image } : { key }))
  // Also close any restricted copy another device added at the same time.
  for (const entry of s.shared.records.values())
    if (
      entry.author === s.user &&
      entry.value.kind === 'portrait' &&
      !(limited && entry.id === current?.id)
    )
      series.push(retireShare(s.net, s.me, entry.record))
  return series
}
export function savePortrait(s, expected, image, audience) {
  return s.publishSeries(async () => ({
    series: await portraitChanges(s, expected, image, audience),
    review: () => reviewAudience(s, audience),
  }))
}
export const removePortrait = (s, expected) => savePortrait(s, expected, null, 'public')

export async function ownItems(s, book) {
  const entries = []
  function add(id, value, access, title, extra) {
    entries.push({ id, value, title, access, rule: access?.rule ?? 'public', ...extra })
  }
  const current = about(s, s.user)
  if (current.text)
    add(current.id, { kind: 'bio', text: current.text }, current.access, 'About you', {
      current,
      original: !s.primary,
    })
  const portrait = s.shared.portraits.get(s.user)
  if (portrait)
    add(portrait.id, { kind: 'portrait', image: portrait.image }, portrait.access, 'Profile photo')
  for (const item of s.shared.details.values())
    if (item.author === s.user) add(item.id, item.value, item.access, item.value.label)
  book ??= includeRestricted(s, await profileBook(s.net, s.user))
  function agreement(id, other, role, card) {
    const readers = s.shared.agreements.get(id)?.members
    const access = readers && { members: readers, rule: readers.filter((k) => k !== s.user) }
    const person = s.person(other)?.name ?? 'Unknown profile'
    const title = card
      ? card.name + ' · ' + (other === card.owner ? 'You' : person) + ' · ' + role
      : person + ' · ' + role
    add(id, { kind: 'agreement' }, access, title, { multiple: true, joint: true, card: card?.id })
  }
  for (const o of book.relationships.values()) {
    if (o.from === s.user) agreement(o.id, o.to, o.toRole)
    else if (o.to === s.user) agreement(o.id, o.from, o.fromRole)
  }
  const inAlbum = new Set()
  for (const c of book.cards.values()) {
    for (const [person, { offers, role }] of c.people)
      if (person === s.user || c.owner === s.user)
        for (const id of offers) agreement(id, person === s.user ? c.owner : person, role, c)
    for (const id of c.photos?.keys() ?? []) inAlbum.add(id)
    if (c.owner !== s.user) continue
    const { type, kind, name, about, role } = c
    add(c.id, { kind: 'card', card: { type, kind, name, about, role } }, c.access, name, {
      multiple: c.people.size > 1,
      album: !!c.photos?.size,
    })
  }
  const posts = [...s.shared.posts.values()].filter((e) => e.author === s.user)
  for (const event of s.net.activeEvents())
    if (event.author === s.user && event.body.type === 'post' && !s.net.removed.has(event.id))
      posts.push(event)
  posts.sort((a, b) => b.time - a.time || a.id.localeCompare(b.id))
  for (const e of posts)
    add(
      e.id,
      e.access?.value ?? {
        kind: 'post',
        body: e.body.image ? { ...e.body, image: postPhoto(s, e) } : e.body,
      },
      e.access,
      e.body.text,
      {
        time: e.time,
        inAlbum: inAlbum.has(e.id),
      },
    )
  return entries
}

function withdraw(s, item) {
  if (item.access) return retireShare(s.net, s.me, item.access.record)
  if (item.value.kind === 'post') return { type: 'remove', parent: item.id }
  if (item.value.kind === 'detail') return details.event({ kind: 'remove', target: item.id })
  if (item.value.kind === 'card') return archiveCard(s.net, s.me, item.id)
  throw Error('Choose a current item.')
}

export function removeDetail(s, target) {
  return s.send(() => {
    const item = s.shared.details.get(target)
    if (item?.author !== s.user) throw Error('Check your latest profile.')
    return withdraw(s, item)
  })
}

export function sameAudience(item, audience) {
  if (!item.access || audience === 'public') return !item.access && audience === 'public'
  return (
    JSON.stringify(item.rule) === JSON.stringify(audience.rule) &&
    item.access.record.box.keys.map((k) => k.slot).join() === audience.slots.join()
  )
}

function temporarily(s, items, audience, duration) {
  if (![0, 3600000, 86400000, 604800000].includes(duration)) throw Error('Choose how long.')
  const until = duration ? Date.now() + duration : 0
  const revision =
    Math.max(
      ...items.map(
        (item) => s.shared.paused.get(requestKey(s.net.events.get(item.id), s.user))?.revision ?? 0,
      ),
    ) + 1
  const readers =
    !duration || !audience
      ? []
      : checkShare(s.net, s.user, audience).members.filter(
          (id) => id !== s.user && items.some((e) => !e.access || e.access.members.includes(id)),
        )
  const ids = items.map((item) => item.id).sort()
  // Allow for both arrays and the rest of the signed value within 4096 bytes.
  const count = Math.min(64, 84 - readers.length)
  const series = []
  for (let i = 0; i < ids.length; i += count)
    series.push(
      pauses.event({
        revision,
        until,
        items: ids.slice(i, i + count),
        ...(readers.length ? { readers } : {}),
      }),
    )
  return {
    series,
    review: () => {
      if (duration && audience) reviewAudience(s, audience)
    },
  }
}

// A public card or photo is addressed by signed event ID. Its encrypted
// replacement has a stable item ID instead. Carry the author's associations
// across that boundary in the same transaction, without widening any private
// association or automatically publishing one in the opposite direction.
async function carryAlbum(s, book, moved, audience) {
  const series = []
  for (const card of book.cards.values()) {
    for (const entry of card.photos?.values() ?? []) {
      const { post, access } = entry
      if (post.author !== s.user || (!moved.has(card.id) && !moved.has(post.id))) continue
      const pet = moved.get(card.id) ?? card.access?.record.item ?? card.id
      const member = card.owner === s.user ? pet : (access?.value ?? entry.value).member
      const value = {
        kind: 'photo',
        pet,
        member,
        post: moved.get(post.id) ?? post.access?.record.item ?? post.id,
      }
      const others = audience.members.filter(
        (id) =>
          id !== s.user &&
          (!access || access.members.includes(id)) &&
          (!card.access || card.access.members.includes(id)) &&
          (!post.access || post.access.members.includes(id)),
      )
      const expected = previewShare(s.net, s.user, others.length ? others : 'self')
      series.push(...(await write(s, value, expected, access)))
    }
  }
  return series
}

export function changeItems(s, selected, audience, duration) {
  return s.publishSeries(async () => {
    const book = includeRestricted(s, await profileBook(s.net, s.user))
    const current = new Map((await ownItems(s, book)).map((e) => [e.id, e]))
    const items = selected.map(({ id }) => current.get(id))
    if (!items.length || items.some((item) => !item || item.original))
      throw Error('These items changed. Choose them again.')
    if (duration !== undefined) return temporarily(s, items, audience, duration)
    reviewAudience(s, audience)
    const series = []
    const moved = new Map()
    for (const item of items) {
      const { value, access } = item
      if (item.multiple)
        throw Error('This card is shared with someone else. Review it on your profile.')
      if (sameAudience(item, audience)) continue
      if (value.kind === 'bio') {
        series.push(
          ...(await profileChanges(s, item.current, s.person(s.user).name, value.text, audience)),
        )
        continue
      }
      if (value.kind === 'portrait') {
        series.push(...(await portraitChanges(s, item.id, value.image, audience)))
        continue
      }
      const update = await write(s, value, audience, access)
      series.push(...update)
      if (!access && audience !== 'public' && (item.inAlbum || item.album))
        moved.set(item.id, JSON.parse(update.at(-1).data).item)
      if (!access || audience === 'public') series.push(withdraw(s, item))
    }
    if (moved.size) series.push(...(await carryAlbum(s, book, moved, audience)))
    if (!series.length) throw Error('These items already have that audience.')
    return { series, review: () => reviewAudience(s, audience) }
  })
}
