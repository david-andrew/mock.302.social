// SPDX-License-Identifier: AGPL-3.0-only
// One profile photo per person, signed by any of their devices. A record holds
// 4096 characters, so a photo is a run of pieces closed by a final record.
// Each piece precedes the next in the same device's signed stream, so a
// partial upload never counts and nobody can swap a piece.
import { extension } from '../protocol/extensions.js'
import { parseJson } from '../protocol/codec.js'
import { id, instant, literal, matches } from '../protocol/fields.js'

const prefix = 'data:image/jpeg;base64,'
// Whole groups of base64, leaving room for the JSON around them.
const piece = 4092
const ending = 3800
export const maxPhotoBytes = 24 * 1024
// A new photo aims for three records. Everyone who gets this history carries
// them, including people linking up by scanning codes without a connection.
export const usualPhotoLength = prefix.length + 2 * piece + ending
const maxText = (maxPhotoBytes * 4) / 3
const maxPieces = Math.ceil(maxText / piece)
const base64 = (v) => typeof v === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(v)
const revision = (n) => instant(n) && n > 0 && n <= 1e12

export const photoUrl = (v) =>
  typeof v === 'string' &&
  v.startsWith(prefix + '/9j/') &&
  v.length <= prefix.length + maxText &&
  (v.length - prefix.length) % 4 === 0 &&
  base64(v.slice(prefix.length))

const pieces = extension('social.302.portrait.part.v1', (v) => {
  if (base64(v) && v.length <= piece) return v
  throw Error('Choose the photo again.')
})
// A record without a public image ends the one before it. Its key also names
// the only restricted copy that may be shown in its place. A removal carries
// an unused key, so the record alone doesn't tell the two apart.
function check(v) {
  if (
    matches(v, { revision, key: id }) ||
    matches(v, {
      revision,
      parts: (n) => instant(n) && n <= maxPieces,
      tail: (t) => base64(t) && t.length <= ending,
    })
  )
    return v
  throw Error('Choose the photo again.')
}
const portraits = extension('social.302.portrait.v1', check)

// Read records by namespace, as display requests are. A reader can see the
// public profile of someone they have no path to.
function parse({ body }) {
  if (body.type !== 'app' || body.namespace !== portraits.namespace) return
  try {
    return check(parseJson(body.data, 16384))
  } catch {
    // Another version or a damaged record has no effect.
  }
}
// The same device must have signed every piece, directly one after another.
export function portraitImage(net, event) {
  const value = parse(event)
  if (!value?.tail) return
  let text = value.tail
  let part = event
  for (let n = 0; n < value.parts; n++) {
    part = net.events.get(part.prev)
    if (
      part?.author !== event.author ||
      part.grant !== event.grant ||
      part.body.type !== 'app' ||
      part.body.namespace !== pieces.namespace ||
      net.archived.has(part.id) ||
      net.withdrawn.has(part.id)
    )
      return
    try {
      text = parseJson(part.body.data, 16384) + text
    } catch {
      return
    }
  }
  const image = prefix + text
  return photoUrl(image) ? image : undefined
}

// Two devices can change the photo without having met. The later revision wins.
// At the same revision a removal wins, then the greater record ID, so every
// copy of these records settles on one answer in any order.
const newer = (a, b) =>
  !b ||
  a.value.revision > b.value.revision ||
  (a.value.revision === b.value.revision &&
    (!!a.value.key !== !!b.value.key ? !!a.value.key : a.id > b.id))
export function currentPortraits(net) {
  const current = new Map()
  for (const event of net.activeEvents()) {
    const value = parse(event)
    if (!value) continue
    const row = { id: event.id, value, event }
    if (newer(row, current.get(event.author))) current.set(event.author, row)
  }
  return current
}

// Pass an image to make it public, or a key for a restricted copy or removal.
export function portraitRecords(net, author, { image, key }) {
  const revision = (currentPortraits(net).get(author)?.value.revision ?? 0) + 1
  if (!image) return [portraits.event({ revision, key })]
  if (!photoUrl(image)) throw Error('Choose the photo again.')
  const text = image.slice(prefix.length)
  const records = []
  let start = 0
  while (text.length - start > ending) {
    const size = Math.min(piece, text.length - start - 4)
    records.push(pieces.event(text.slice(start, start + size)))
    start += size
  }
  records.push(portraits.event({ revision, parts: records.length, tail: text.slice(start) }))
  return records
}

export const isPortraitPiece = ({ body }) =>
  body.type === 'app' && body.namespace === pieces.namespace
export const isPortraitRecord = ({ body }) =>
  body.type === 'app' && [pieces.namespace, portraits.namespace].includes(body.namespace)
