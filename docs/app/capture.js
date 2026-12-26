// SPDX-License-Identifier: AGPL-3.0-only
import { maxVoiceMs, maxAttachmentBytes } from '../protocol/mail.js'
import { encode } from '../protocol/fields.js'
import { usualPhotoLength } from './portraits.js'

// Only send a fresh JPEG made from the pixels. This also omits the source
// file name, camera information and GPS metadata.
export async function photo(file, limit = 420000) {
  if (!['image/jpeg', 'image/webp', 'image/png'].includes(file.type) || file.size > 10000000)
    throw Error('Choose a JPEG, PNG or WebP under 10 MB.')
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height))
    for (const size of [1, 0.75, 0.5, 0.375, 0.25]) {
      canvas.width = Math.max(1, Math.floor(bitmap.width * scale * size))
      canvas.height = Math.max(1, Math.floor(bitmap.height * scale * size))
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const jpeg = canvas.toDataURL('image/jpeg', 0.81)
      if (jpeg.length <= limit) return jpeg
    }
    throw Error('Choose a smaller photo.')
  } finally {
    bitmap.close()
  }
}

// A centered square for a small circle beside a name. Drawing the pixels again
// drops the file name, camera details and location, as it does for a post.
export async function portrait(file) {
  if (file.size > 25000000) throw Error('Choose a photo under 25 MB.')
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error('This browser can’t open that file as a photo. Try a JPEG, PNG or WebP.')
  })
  try {
    const side = Math.min(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    for (const size of [256, 224, 192, 160, 128]) {
      canvas.width = canvas.height = Math.min(size, side)
      const ctx = canvas.getContext('2d')
      ctx.imageSmoothingQuality = 'high'
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, size, size)
      ctx.drawImage(
        bitmap,
        (bitmap.width - side) / 2,
        (bitmap.height - side) / 2,
        side,
        side,
        0,
        0,
        canvas.width,
        canvas.height,
      )
      for (const quality of [0.8, 0.7, 0.6, 0.5]) {
        const jpeg = canvas.toDataURL('image/jpeg', quality)
        if (jpeg.length <= usualPhotoLength) return jpeg
      }
    }
    throw Error('Choose a different photo.')
  } finally {
    bitmap.close()
  }
}

export async function privatePhoto(file) {
  const prefix = 'data:image/jpeg;base64,'
  const url = await photo(file, prefix.length + Math.floor((maxAttachmentBytes * 4) / 3))
  if (!url.startsWith(prefix)) throw Error('This browser can’t prepare that photo.')
  const data = url.slice(prefix.length).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  return { mode: 'photo', mime: 'image/jpeg', data }
}

export function recordingType() {
  if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder?.isTypeSupported) return
  return ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((type) =>
    MediaRecorder.isTypeSupported(type),
  )
}

export async function recordNote(signal, ready, progress) {
  const mimeType = recordingType()
  if (!mimeType) throw Error('Voice recording is unavailable here. You can still write a message.')
  signal.throwIfAborted()
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const release = () => stream.getTracks().forEach((track) => track.stop())
  // Closing a permission prompt or leaving the page can race its resolution.
  try {
    signal.throwIfAborted()
    const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 24000 })
    const chunks = []
    let size = 0
    let elapsed = 0
    let timer, deadline, started
    const clear = () => {
      clearInterval(timer)
      clearTimeout(deadline)
    }
    const finish = () => {
      if (recorder.state !== 'recording') return
      elapsed = Math.max(1, Math.min(maxVoiceMs, Math.round(performance.now() - started)))
      clear()
      recorder.stop()
      release()
    }
    const limit = 'This note is too large. Try a shorter recording.'
    let stoppedEarly = false
    try {
      await new Promise((resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            release()
            reject(signal.reason)
          },
          { once: true },
        )
        recorder.onerror = () => reject(Error('Recording stopped. Please check the microphone.'))
        recorder.ondataavailable = ({ data }) => {
          if (signal.aborted || !data.size) return
          size += data.size
          if (size > maxAttachmentBytes) return reject(Error(limit))
          chunks.push(data)
          if (size > maxAttachmentBytes * 0.85 && recorder.state === 'recording') {
            stoppedEarly = true
            finish()
          }
        }
        recorder.onstop = () =>
          elapsed ? resolve() : reject(Error('Microphone disconnected. Try again.'))
        recorder.start(250)
        started = performance.now()
        // Periodic chunks are not a reliable clock on mobile browsers.
        timer = setInterval(() => progress(Math.min(maxVoiceMs, performance.now() - started)), 200)
        deadline = setTimeout(finish, maxVoiceMs)
        ready(finish)
      })
    } finally {
      clear()
      if (recorder.state === 'recording') recorder.stop()
    }
    if (size < 12) throw Error('That was too short. Try recording for a little longer.')
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())
    signal.throwIfAborted()
    return {
      media: {
        mode: 'voice',
        mime: mimeType.split(';')[0],
        data: encode(bytes),
        duration: elapsed,
      },
      stoppedEarly,
    }
  } finally {
    release()
  }
}
