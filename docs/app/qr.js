// SPDX-License-Identifier: AGPL-3.0-only
import { h, div, icon, fine, toast, errorText } from './dom.js'
import { QrCode } from '../vendor/qrcodegen.js'

export function qr(text, label) {
  const code = QrCode.encodeText(text, QrCode.Ecc.LOW)
  const units = code.size + 8
  const canvas = h('canvas', {
    width: units * 5,
    height: units * 5,
    role: 'img',
    'aria-label': label,
  })
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#101d19'
  for (let x = 0; x < code.size; x++)
    for (let y = 0; y < code.size; y++)
      if (code.getModule(x, y)) ctx.fillRect((x + 4) * 5, (y + 4) * 5, 5, 5)
  return canvas
}

// No camera image leaves this device. A native reader is optional.
export function camera(signal, read, fallback = 'Use the manual option.') {
  const video = h('video', {
    class: 'camera',
    playsinline: true,
    muted: true,
    'aria-label': 'Looking for the other code',
  })
  video.muted = true
  const opening =
    typeof fallback === 'function'
      ? h('small', { class: 'openingCamera', role: 'status' }, 'Opening camera…')
      : null
  const panel = div(
    'liveScan',
    video,
    opening ?? fine('Point your camera at the other screen. You can go first.'),
  )
  let stream,
    timer,
    stopped = false
  function stop() {
    stopped = true
    clearTimeout(timer)
    stream?.getTracks().forEach((t) => t.stop())
    video.srcObject = null
  }
  signal.addEventListener('abort', stop, { once: true })
  async function start() {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
      audio: false,
    })
    if (signal.aborted) return stop()
    video.srcObject = stream
    stream.getVideoTracks()[0]?.addEventListener('ended', failed, { once: true })
    await video.play()
    opening?.remove()
    let detector
    try {
      if (
        globalThis.BarcodeDetector &&
        (await BarcodeDetector.getSupportedFormats()).includes('qr_code')
      )
        detector = new BarcodeDetector({ formats: ['qr_code'] })
    } catch {}
    const canvas = h('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const tick = async () => {
      if (stopped) return
      let data
      if (video.videoWidth && video.videoHeight && video.readyState >= 2) {
        if (detector) {
          try {
            data = (await detector.detect(video))[0]?.rawValue
          } catch {
            detector = null
          }
        } else {
          if (!globalThis.jsQR) await import('../vendor/jsQR.js')
          if (stopped) return
          const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight))
          canvas.width = Math.floor(video.videoWidth * scale)
          canvas.height = Math.floor(video.videoHeight * scale)
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
          const frame = ctx.getImageData(0, 0, canvas.width, canvas.height)
          data = globalThis.jsQR(frame.data, frame.width, frame.height, {
            inversionAttempts: 'dontInvert',
          })?.data
        }
      }
      if (data && !stopped) {
        try {
          await read(data)
        } catch (error) {
          toast(errorText(error), true)
        }
      }
      if (!stopped) timer = setTimeout(() => tick().catch(failed), 350)
    }
    await tick()
  }
  function failed() {
    if (stopped) return
    stop()
    if (typeof fallback === 'function') panel.replaceChildren(fallback())
    else panel.replaceChildren(icon('CameraOff'), fine('Camera unavailable. ' + fallback))
  }
  void start().catch(failed)
  return panel
}
