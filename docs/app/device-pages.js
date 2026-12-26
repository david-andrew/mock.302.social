// SPDX-License-Identifier: AGPL-3.0-only

// The signed history is append-only. Once a run of events fills a page,
// keep its ciphertext. Edits only replace the encrypted index, preferences
// and short tail, plus any new full pages. File backups remain version 1.
import { Network, wireOf } from '../protocol/network.js'
import { maxBatch, maxBundleBytes, parseJson, utf } from '../protocol/codec.js'
import { id, binary } from '../protocol/fields.js'
import { readPages, readPhotoPages } from './store.js'
import { checkLength, checkedCopy, sealBytes, openBytes, openSnapshot, snapshot } from './local.js'

const target = 128 * 1024
const verified = new WeakMap()
const originals = new WeakMap()
const photoScope = (key) => 'public-photo/' + key
const invalid = () => {
  throw Error(
    'This device’s saved history is incomplete or changed. Keep the original and check your backup.',
  )
}
const json = (value) => utf(JSON.stringify(value))
const indexScope = (bytes) => 'index/' + bytes
const pageScope = (index) => 'events/' + index
const endOf = (pages) => pages.at(-1)?.end ?? 0
function prefix(net, previous) {
  if (previous?.format !== 2 && previous?.format !== 3) return []
  if (previous.format === 3 && !originals.has(previous)) invalid()
  if (verified.get(previous)?.length === 0 && previous.format === 3) return []
  const pages = verified.get(previous)
  if (!pages?.length || net.checkpoints[endOf(pages) - 1] !== pages.at(-1).tip) invalid()
  return pages
}

// Exact byte cost of the portable JSON, including commas between pages.
// The outer [ ] are already charged to the empty array in the state.
function measure(state, pages, tail) {
  // A validated JPEG data URL uses only unescaped ASCII. Count its bytes
  // without copying large files through the encoder on every keystroke.
  const small = state.photoFiles
    ? { ...state, photoFiles: state.photoFiles.map(([key]) => [key, '']) }
    : state
  const bytes =
    (state.photoFiles?.reduce((n, [, image]) => n + image.length, 0) ?? 0) +
    json({ ...small, events: tail }).length +
    pages.reduce((sum, page) => sum + page.cost, 0) -
    (pages.length && !tail.length ? 1 : 0)
  checkLength(bytes)
  return bytes
}
function remaining(net, pages) {
  const count = endOf(pages)
  const tail = []
  let seen = 0
  for (const event of net.events.values()) if (++seen > count) tail.push(wireOf(event))
  return tail
}
export function checkDeviceSpace(net, state, previous) {
  const pages = prefix(net, previous)
  return measure(state, pages, remaining(net, pages))
}
export async function deviceSnapshot(me, net, state, previous) {
  const tip = net.tip
  if (!tip) throw Error('There is no network to save yet.')
  const pages = prefix(net, previous).slice()
  const events = remaining(net, pages)
  const bytes = measure(state, pages, events)
  const writes = []
  let start = 0,
    cost = 0
  // Keep the original representation for small networks.
  if (bytes >= target)
    for (const [i, event] of events.entries()) {
      cost += json(event).length + 1
      if (cost < target) continue
      const index = pages.length
      const end = endOf(pages) + i + 1 - start
      const raw = json(events.slice(start, i + 1))
      if (raw.length !== cost + 1) invalid()
      const { data, ...mark } = await sealBytes(me, net.checkpoints[end - 1], raw, pageScope(index))
      writes.push({ index, data })
      pages.push({ ...mark, end, cost })
      start = i + 1
      cost = 0
    }
  const hasPhotos = !!state.photoFiles?.length
  if (!pages.length && !hasPhotos) return { history: await snapshot(me, net, state), writes }
  const index = { ...state, pageIndex: pages, events: events.slice(start) }
  const marks = new Map()
  if (hasPhotos) {
    const prior = originals.get(previous)
    for (const [key, image] of state.photoFiles) {
      const old = prior?.get(key)
      if (old) marks.set(key, old)
      else {
        const { data, ...mark } = await sealBytes(me, tip, utf(image), photoScope(key))
        writes.push({ photo: mark.iv, data })
        marks.set(key, { ...mark, key, length: image.length })
      }
    }
    for (const [key, mark] of prior ?? []) if (!marks.has(key)) writes.push({ photo: mark.iv })
    delete index.photoFiles
    index.photoIndex = [...marks.values()]
  }
  const raw = json(index)
  const history = {
    format: hasPhotos ? 3 : 2,
    bytes,
    ...(await sealBytes(me, tip, raw, indexScope(bytes))),
  }
  if (hasPhotos) originals.set(history, marks)
  verified.set(history, pages)
  return { history, writes }
}
export async function openDeviceSnapshot(me, file) {
  if (file?.format !== 2 && file?.format !== 3) return openSnapshot(me, file)
  checkLength(file.bytes)
  const raw = await openBytes(me, file, indexScope(file.bytes))
  const { pageIndex: pages, photoIndex, events: tail, ...state } = parseJson(raw, maxBundleBytes)
  if (file.format === 3) {
    if (
      !Array.isArray(photoIndex) ||
      !photoIndex.length ||
      photoIndex.length > 400 ||
      !photoIndex.every(
        (m) =>
          id(m?.key) &&
          binary(12)(m.iv) &&
          binary(16)(m.salt) &&
          id(m.tip) &&
          Number.isSafeInteger(m.length) &&
          m.length > 64000 &&
          m.length <= 420000,
      ) ||
      new Set(photoIndex.map((m) => m.key)).size !== photoIndex.length
    )
      invalid()
    // The authenticated index lets us check the exact portable size even
    // if an optional page has gone missing. Never relax history checks.
    state.photoFiles = photoIndex.map((m) => [m.key, { length: m.length }])
  }
  if (
    !Array.isArray(pages) ||
    (!pages.length && file.format !== 3) ||
    pages.length > Math.floor(maxBundleBytes / target) ||
    !Array.isArray(tail) ||
    tail.length > maxBatch
  )
    invalid()
  let end = 0
  for (const mark of pages) {
    if (
      !mark ||
      !Number.isSafeInteger(mark.end) ||
      mark.end <= end ||
      mark.end > maxBatch ||
      !Number.isSafeInteger(mark.cost) ||
      mark.cost < target ||
      mark.cost > maxBundleBytes ||
      !id(mark.tip) ||
      !binary(12)(mark.iv) ||
      !binary(16)(mark.salt)
    )
      invalid()
    end = mark.end
  }
  if (end + tail.length > maxBatch || measure(state, pages, tail) !== file.bytes) invalid()
  const encrypted = pages.length ? await readPages(pages.length) : []
  if (encrypted.length !== pages.length) invalid()
  const net = new Network()
  for (const [i, mark] of pages.entries()) {
    const data = encrypted[i]
    if (typeof data !== 'string' || data.length !== Math.ceil(((mark.cost + 1 + 16) * 4) / 3))
      invalid()
    const raw = await openBytes(me, { ...mark, data }, pageScope(i))
    if (raw.length !== mark.cost + 1) invalid()
    const events = parseJson(raw, maxBundleBytes)
    if (!Array.isArray(events) || net.events.size + events.length !== mark.end) invalid()
    for (const event of events) await net.replay(event)
    if (net.events.size !== mark.end || net.tip !== mark.tip) invalid()
  }
  for (const event of tail) await net.replay(event)
  if (net.events.size !== end + tail.length) invalid()
  let missingPhotos = 0
  if (file.format === 3) {
    const files = await readPhotoPages(photoIndex)
    const good = new Map()
    state.photoFiles = []
    for (const [i, mark] of photoIndex.entries()) {
      try {
        const data = files[i]
        if (typeof data !== 'string' || data.length !== Math.ceil(((mark.length + 16) * 4) / 3))
          invalid()
        const image = await openBytes(me, { ...mark, data }, photoScope(mark.key))
        if (image.length !== mark.length) invalid()
        state.photoFiles.push([mark.key, new TextDecoder().decode(image)])
        good.set(mark.key, mark)
      } catch {
        missingPhotos++
      }
    }
    originals.set(file, good)
  }
  const copy = await checkedCopy(me, net, file.tip, state)
  if (missingPhotos) copy.missingPhotos = missingPhotos
  verified.set(file, pages)
  return copy
}
