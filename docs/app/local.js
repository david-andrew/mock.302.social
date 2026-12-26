// SPDX-License-Identifier: AGPL-3.0-only
import { checkPhoto } from './public-photos.js'
import { decode, encode, utf } from '../protocol/events.js'
import { parseJson, maxBundleBytes } from '../protocol/codec.js'
import { Network, wireOf } from '../protocol/network.js'
import { ownsKeys } from '../protocol/devices.js'
import { verifyAuthor } from '../protocol/author.js'

const random = (n) => crypto.getRandomValues(new Uint8Array(n))

async function storageKey(me, salt) {
  const material = await crypto.subtle.importKey('raw', decode(me.boxKey), 'HKDF', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: utf('302.storage.v1/' + me.id) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}
function metadata(me, tip, scope) {
  const h = scope ? { version: 2, id: me.id, tip, scope } : { version: 1, id: me.id, tip }
  return utf(JSON.stringify(h))
}
export class SnapshotLimit extends Error {}
export function checkLength(length) {
  if (!Number.isSafeInteger(length) || length < 0 || length > maxBundleBytes)
    throw new SnapshotLimit(
      'This browser network has reached the 24 MiB pilot limit. Back up your profile and check Storage and backups.',
    )
}
export function snapshotBytes(net, state = {}) {
  const raw = utf(JSON.stringify({ ...state, events: Array.from(net.events.values(), wireOf) }))
  checkLength(raw.length)
  return raw
}
export async function snapshot(me, net, state = {}) {
  const tip = net.tip
  if (!tip) throw Error('There is no network to save yet.')
  return sealBytes(me, tip, snapshotBytes(net, state))
}
export async function sealBytes(me, tip, raw, scope) {
  checkLength(raw.length)
  const iv = random(12),
    salt = random(16)
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: metadata(me, tip, scope) },
    await storageKey(me, salt),
    raw,
  )
  return { iv: encode(iv), salt: encode(salt), tip, data: encode(new Uint8Array(data)) }
}
export async function openBytes(me, file, scope) {
  let raw
  try {
    raw = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: decode(file.iv), additionalData: metadata(me, file.tip, scope) },
      await storageKey(me, decode(file.salt)),
      decode(file.data),
    )
  } catch {
    throw Error(
      'Couldn’t verify this copy of your history. Try again. If it still won’t open, keep this copy and check your backup.',
    )
  }
  return new Uint8Array(raw)
}
export async function openSnapshot(me, file) {
  const data = parseJson(await openBytes(me, file), maxBundleBytes)
  const net = new Network()
  for (const event of data.events) await net.replay(event)
  const { events, ...state } = data
  return checkedCopy(me, net, file.tip, state)
}
export async function checkedCopy(me, net, tip, state) {
  if (!ownsKeys(net, me) || net.tip !== tip)
    throw Error('This copy doesn’t match the signed history.')
  if (state.photoFiles !== undefined) {
    const rows = state.photoFiles
    if (!Array.isArray(rows) || rows.length > 400 || new Map(rows).size !== rows.length)
      throw Error('Check the photos in this copy.')
    for (const [key, image] of rows) await checkPhoto(net, key, image)
  }
  for (const row of state.cards ?? []) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' || row[0] === me.id)
      throw Error('This copy has an invalid writer page.')
    row[1] = await verifyAuthor(row[1], row[0])
  }
  return { net, state }
}
