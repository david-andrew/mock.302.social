// SPDX-License-Identifier: AGPL-3.0-only
// A small ordinary post works on every reader. Its immediate signed
// predecessor can offer a larger JPEG without putting it in the log.
import { describePublicContent, publicReference, readPublicContent } from '../protocol/content.js'
import { extension } from '../protocol/extensions.js'
import { parseJson } from '../protocol/codec.js'

const prefix = 'data:image/jpeg;base64,'
const photo = extension('social.302.photo.v1', publicReference)
const limit = 420000
const previewLimit = 32000

function bytes(image) {
  if (typeof image !== 'string' || image.length > limit || !image.startsWith(prefix + '/9j/'))
    throw Error('Check the photo.')
  const encoded = image.slice(prefix.length)
  if (Uint8Array.fromBase64 && Uint8Array.prototype.toBase64) {
    const file = Uint8Array.fromBase64(encoded)
    if (file.toBase64() !== encoded) throw Error('Check the photo.')
    return file
  }
  const raw = atob(encoded)
  if (btoa(raw) !== encoded) throw Error('Check the photo.')
  const file = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) file[i] = raw.charCodeAt(i)
  return file
}

const offers = new WeakMap()
export function photoOffer(event) {
  if (offers.has(event)) return offers.get(event)
  const { body } = event
  if (body.type !== 'app' || body.namespace !== photo.namespace) return
  try {
    const ref = publicReference(parseJson(body.data, 256))
    if (ref.bytes > 48000 && ref.bytes <= 314982) {
      if (Object.isFrozen(event) && Object.isFrozen(body)) offers.set(event, ref)
      return ref
    }
  } catch {
    // An unknown application record cannot change how a normal post reads.
  }
}

export function reference(net, key) {
  const post = net.events.get(key)
  if (post?.body.type !== 'post' || !post.body.image || post.body.image.length > previewLimit)
    return
  const offer = net.events.get(post.prev)
  if (offer?.author !== post.author || offer.grant !== post.grant) return
  return photoOffer(offer)
}

export function available(net, owner, key) {
  const post = net.events.get(key)
  return (
    post &&
    !net.removed.has(key) &&
    !net.archived.has(key) &&
    !net.withdrawn.has(key) &&
    !net.blocked(owner, post.author) &&
    reference(net, key)
  )
}

export async function checkPhoto(net, key, image) {
  const ref = reference(net, key)
  if (!ref) throw Error('Missing photo reference.')
  await readPublicContent(ref, () => bytes(image))
  return image
}

export const ownPhotos = (net, prefs, owner) =>
  [...prefs.photoFiles.keys()].filter((key) => net.events.get(key)?.author === owner).sort()

export function postPhoto(s, post) {
  return (!post.access && s.prefs.photoFiles?.get(post.id)) || post.body.image
}

export const largePhoto = (image) => image?.length >= 65000 && !!globalThis.createImageBitmap
export async function publicPhoto(body) {
  if (!largePhoto(body.image)) return
  const file = bytes(body.image)
  const bitmap = await createImageBitmap(new Blob([file], { type: 'image/jpeg' }))
  try {
    const canvas = document.createElement('canvas')
    for (const edge of [480, 360, 256, 192]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const image = canvas.toDataURL('image/jpeg', 0.72)
      if (image.startsWith(prefix) && image.length <= previewLimit) {
        const offer = photo.event(await describePublicContent(file))
        return { series: [offer, { ...body, image }], photoFile: body.image }
      }
    }
  } finally {
    bitmap.close()
  }
}
