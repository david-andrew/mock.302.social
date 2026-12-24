// SPDX-License-Identifier: AGPL-3.0-only
// The public post owns the image. A card refers to it without copying bytes,
// granting posting rights on another profile, or creating a pet identity.
import { extension } from '../protocol/extensions.js'
import { matches, literal, id } from '../protocol/fields.js'
import { encode, hash } from '../protocol/events.js'
import { bondBook } from '../protocol/bonds.js'

const pair = { card: id, post: id }
export const petPhotos = extension('social.302.pet-photos.v1', (v) => {
  if (
    matches(v, { type: literal('add'), ...pair, member: id, after: (v) => v === null || id(v) }) ||
    matches(v, { type: literal('remove'), ...pair })
  )
    return v
  throw Error('Choose a public photo and a pet.')
})

export function membership(card, person) {
  if (card?.kind !== 'pet') return
  return card.owner === person ? card.id : card.people.get(person)?.offers[0]
}
function eligible(card, author, member) {
  return author === card.owner
    ? member === card.id
    : card.people.get(author)?.offers.includes(member)
}
function picture(net, id) {
  const post = net.events.get(id)
  if (
    post?.body.type === 'post' &&
    post.body.image &&
    !net.removed.has(id) &&
    !net.archived.has(id) &&
    !net.withdrawn.has(id) &&
    !net.forks.has(post.author)
  )
    return post
}
// A removal applies to all copies of this association, including a second
// add made offline. Re-adding requires having observed every active removal.
async function generation(removals) {
  if (!removals?.length) return null
  return encode(await hash('302.pet-photos.removals.v1\n' + removals.slice().sort().join('\n')))
}
const recent = (a, b) => b.time - a.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

export async function profileBook(net, viewer) {
  const tip = net.tip
  const book = await bondBook(net, viewer)
  let pets = false
  for (const card of book.cards.values()) {
    if (card.kind !== 'pet') continue
    pets = true
    card.photos = new Map()
    card.removals = new Map()
  }
  if (!pets) return book
  const additions = []
  for (const event of petPhotos.read(net, viewer)) {
    const { author, value: v } = event
    const card = book.cards.get(v.card)
    if (card?.kind !== 'pet') continue
    const post = picture(net, v.post)
    if (!post) continue
    if (v.type === 'remove') {
      if (author !== post.author && author !== card.owner) continue
      if (!card.removals.has(post.id)) card.removals.set(post.id, [])
      card.removals.get(post.id).push(event.id)
    } else if (post.author === author && eligible(card, author, v.member)) {
      additions.push({ ...event, post, card })
    }
  }
  // A signed order independent of a relay's arrival order. Compute each
  // removal set at most once even if two devices add the same photo.
  const generations = new Map()
  for (const { id, post, card, value } of additions.sort(recent)) {
    if (card.photos.has(post.id)) continue
    const removed = card.removals.get(post.id)
    if (removed && !generations.has(removed)) generations.set(removed, await generation(removed))
    if (value.after === (generations.get(removed) ?? null)) card.photos.set(post.id, { id, post })
  }
  if (net.tip !== tip) throw Error('The network changed. Check the photos again.')
  return book
}

export async function requireCaregiver(net, user, id, member) {
  const card = (await profileBook(net, user)).cards.get(id)
  if (card?.kind !== 'pet' || !member || !eligible(card, user, member))
    throw Error('You’re no longer listed for this pet. Check your profile.')
  return card
}

export async function addPhoto(net, user, id, member, post, expected) {
  const card = await requireCaregiver(net, user, id, member)
  if (picture(net, post)?.author !== user)
    throw Error('Choose a photo from one of your own public posts.')
  if (card.photos.has(post)) throw Error('That photo is already here.')
  const after = await generation(card.removals.get(post))
  if (after !== (await generation(expected))) throw Error('This photo changed. Choose it again.')
  return petPhotos.event({ type: 'add', card: id, post, member, after })
}

export async function removePhoto(net, user, id, post, entry) {
  const card = (await profileBook(net, user)).cards.get(id)
  const photo = card?.photos?.get(post)
  if (!photo || photo.id !== entry || (user !== card.owner && user !== photo.post.author))
    throw Error('This photo changed. Check the pet’s profile.')
  return petPhotos.event({ type: 'remove', card: id, post })
}
