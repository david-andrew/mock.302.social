// SPDX-License-Identifier: AGPL-3.0-only
import { encode } from '../protocol/fields.js'
import { maxStickerBytes, stickerPixels } from '../protocol/mail.js'
import { div, h } from './dom.js'

function surface(edge, count = 1) {
  const canvas = document.createElement('canvas')
  canvas.width = edge
  canvas.height = edge * count
  return canvas.getContext('2d', { willReadFrequently: true })
}

// The browser decodes the pixels. Split GIF frames locally so browsers without
// ImageDecoder can also sample the animation. Discard comments and extensions.
async function gifFrames(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let cursor = 0
  const take = (length) => {
    const start = cursor
    cursor += length
    if (cursor > bytes.length) throw Error('This GIF is incomplete.')
    return bytes.subarray(start, cursor)
  }
  const byte = () => take(1)[0]
  const word = () => byte() + 256 * byte()
  const table = (flags) => (flags & 128 ? take(6 << (flags & 7)) : [])
  const blocks = () => {
    for (let n = byte(); n; n = byte()) take(n)
  }
  if (!/^GIF8[79]a$/.test(new TextDecoder().decode(take(6)))) throw Error('Choose a GIF.')
  const width = word(),
    height = word(),
    flags = byte()
  take(2)
  const global = table(flags)
  const frames = []
  let control,
    duration = 0,
    area = 0
  while (cursor < bytes.length && duration < 5000) {
    const marker = byte()
    if (marker === 59) break
    if (marker === 33) {
      const kind = byte()
      const start = cursor - 2
      blocks()
      if (kind === 249 && cursor - start === 8 && bytes[start + 2] === 4)
        control = bytes.subarray(start, cursor)
      continue
    }
    if (marker !== 44) throw Error('This GIF could not be read.')
    const x = word(),
      y = word(),
      w = word(),
      h = word()
    if (!w || !h || x + w > width || y + h > height) throw Error('Check the GIF dimensions.')
    area += w * h
    if (width > 2048 || height > 2048 || area > 60000000 || frames.length >= 240)
      throw Error('Choose a smaller GIF.')
    const start = cursor
    table(byte())
    byte()
    blocks()
    const size = [w & 255, w >> 8, h & 255, h >> 8]
    const header = new Uint8Array([71, 73, 70, 56, 57, 97, ...size, flags, 0, 0, ...global])
    const descriptor = new Uint8Array([44, 0, 0, 0, 0, ...size])
    const blob = new Blob(
      [
        header,
        control ?? new Uint8Array(),
        descriptor,
        bytes.subarray(start, cursor),
        new Uint8Array([59]),
      ],
      { type: 'image/gif' },
    )
    const delay = control ? control[4] + control[5] * 256 : 0
    duration += delay < 2 ? 100 : delay * 10
    frames.push({ blob, x, y, w, h, until: duration, disposal: (control?.[3] >> 2) & 7 })
    control = null
  }
  if (!frames.length) throw Error('This GIF has no pictures.')
  return { frames, width, height, ms: Math.min(duration, 5000) }
}

async function drawFrames(file, signal) {
  const gif = file.type === 'image/gif'
  const still = gif ? null : await createImageBitmap(file)
  const { frames, width, height, ms } = gif
    ? await gifFrames(file)
    : {
        frames: [{ x: 0, y: 0, w: still.width, h: still.height, until: 100 }],
        width: still.width,
        height: still.height,
        ms: 100,
      }
  const count = Math.min(24, frames.length, Math.max(2, Math.ceil(ms / 100)))
  const scale = 64 / Math.max(width, height)
  const left = (64 - width * scale) / 2,
    top = (64 - height * scale) / 2
  const ctx = surface(64),
    result = surface(64, count)
  let next = 0
  for (const { blob, x, y, w, h, disposal, until } of frames) {
    const bitmap = still ?? (await createImageBitmap(blob))
    const prior = disposal === 3 && ctx.getImageData(0, 0, 64, 64)
    const bounds = [left + x * scale, top + y * scale, w * scale, h * scale]
    try {
      signal.throwIfAborted()
      ctx.drawImage(bitmap, ...bounds)
    } finally {
      bitmap.close()
    }
    while (next < count && (next * ms) / count < until) result.drawImage(ctx.canvas, 0, 64 * next++)
    if (prior) ctx.putImageData(prior, 0, 0)
    if (disposal === 2) ctx.clearRect(...bounds)
    if (next === count) break
  }
  return { canvas: result.canvas, count, ms: Math.max(count * 100, ms) }
}

// Resample locally until even a busy clip fits a small encrypted message.
// Never send the source file, its name or location metadata.
export async function prepareSticker(file, signal) {
  if (
    !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) ||
    file.size > 10000000
  )
    throw Error('Choose a JPEG, PNG, WebP or GIF up to 10 MB.')
  const { canvas, count, ms } = await drawFrames(file, signal)
  for (const [edge, max] of [
    [64, 24],
    [48, 20],
    [40, 16],
    [32, 14],
  ]) {
    signal.throwIfAborted()
    const frames = Math.min(count, max)
    const ctx = surface(edge, frames)
    for (let i = 0; i < frames; i++)
      ctx.drawImage(
        canvas,
        0,
        64 * Math.floor((i * count) / frames),
        64,
        64,
        0,
        i * edge,
        edge,
        edge,
      )
    const raw = ctx.getImageData(0, 0, edge, edge * frames).data
    const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
    if (bytes.length <= maxStickerBytes)
      return { name: frames > 1 ? 'GIF' : 'Sticker', edge, frames, ms, pixels: encode(bytes) }
  }
  throw Error('Choose a smaller image.')
}

export function stickerView(image, signal) {
  const box = div('sticker', h('span', null, image.name))
  box.setAttribute('role', 'img')
  box.setAttribute('aria-label', image.name)
  const { edge, frames, ms } = image
  stickerPixels(image)
    .then((pixels) => {
      if (signal.aborted) return
      const ctx = surface(edge, frames)
      ctx.putImageData(new ImageData(pixels, edge), 0, 0)
      const canvas = ctx.canvas
      box.replaceChildren(canvas)
      if (frames > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const animation = canvas.animate(
          [{ transform: 'translateY(0)' }, { transform: 'translateY(-100%)' }],
          { duration: ms, iterations: Math.floor(5000 / ms), easing: 'steps(' + frames + ')' },
        )
        signal.addEventListener('abort', () => animation.cancel(), { once: true })
      }
    })
    .catch(() => {
      box.classList.add('unavailable')
    })
  return box
}
