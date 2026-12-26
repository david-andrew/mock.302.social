// SPDX-License-Identifier: AGPL-3.0-only
import { h, div, fine } from './dom.js'

export async function openCrop(file) {
  const saved = typeof file === 'string'
  if (saved) {
    const image = new Image()
    image.src = file
    await image.decode()
    file = image
  } else if (file.size > 25000000) throw Error('Choose a photo under 25 MB.')
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error('This browser can’t open that file as a photo. Try a JPEG, PNG or WebP.')
  })
  const { width, height } = bitmap
  return { bitmap, saved, x: width / 2, y: height / 2, side: Math.min(width, height) }
}

// Keep the selection in original image coordinates through layout changes.
// The ring spans 80% of the canvas width, including on narrow screens.
export function cropEditor(crop) {
  const { bitmap } = crop
  const { width, height } = bitmap
  const maxSide = Math.min(width, height)
  const canvas = h('canvas', {
    width: 800,
    height: 700,
    tabindex: 0,
    role: 'group',
    'aria-label': 'Move photo with the arrow keys. Hold Shift for bigger steps.',
  })
  const ctx = canvas.getContext('2d')
  const zoom = h('input', { type: 'range', min: 100, max: 500, step: 1, 'aria-label': 'Zoom' })
  const reset = h(
    'button',
    { type: 'button', class: 'text', onclick: () => move(width / 2, height / 2, maxSide) },
    'Reset',
  )
  const pointers = new Map()
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  function draw() {
    const scale = (canvas.width * 0.8) / crop.side
    const w = width * scale,
      h = height * scale
    const left = canvas.width / 2 - crop.x * scale,
      top = canvas.height / 2 - crop.y * scale
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = 'white'
    ctx.fillRect(left, top, w, h)
    ctx.drawImage(bitmap, left, top, w, h)
    zoom.value = Math.round((100 * maxSide) / crop.side)
    zoom.setAttribute('aria-valuetext', zoom.value + '%')
    reset.disabled = crop.side === maxSide && crop.x === width / 2 && crop.y === height / 2
  }
  function move(x, y, side = crop.side) {
    if (zoom.disabled) return
    const r = side / 2
    if (crop.saved) {
      // A previous crop only has pixels inside its own circle.
      const dx = x - width / 2,
        dy = y - height / 2
      const distance = Math.hypot(dx, dy)
      const scale = distance ? Math.min(1, (maxSide / 2 - r) / distance) : 1
      x = width / 2 + dx * scale
      y = height / 2 + dy * scale
    }
    crop.side = side
    crop.x = clamp(x, r, width - r)
    crop.y = clamp(y, r, height - r)
    draw()
  }
  zoom.oninput = () => move(crop.x, crop.y, (100 * maxSide) / zoom.valueAsNumber)
  canvas.onkeydown = (e) => {
    const direction = {
      ArrowRight: [1, 0],
      ArrowLeft: [-1, 0],
      ArrowDown: [0, 1],
      ArrowUp: [0, -1],
    }[e.key]
    if (!direction || e.altKey || e.metaKey || e.ctrlKey) return
    e.preventDefault()
    const step = crop.side / (e.shiftKey ? 10 : 100)
    move(crop.x - direction[0] * step, crop.y - direction[1] * step)
  }
  // Track the source pixel beneath the midpoint of the fingers. A second
  // finger can join or leave without moving the picture.
  function gesture() {
    const [a, b = a] = pointers.values()
    const rect = canvas.getBoundingClientRect()
    const diameter = rect.width * 0.8
    return {
      x: ((a.clientX + b.clientX - rect.width) / 2 - rect.left) / diameter,
      y: ((a.clientY + b.clientY - rect.height) / 2 - rect.top) / diameter,
      distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    }
  }
  let tap
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || pointers.size >= 2 || zoom.disabled) return
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, e)
    tap = pointers.size === 1 ? e : null
  }
  canvas.onpointermove = (e) => {
    if (!pointers.has(e.pointerId)) return
    if (tap && Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) < 4) return
    tap = null
    const before = gesture()
    pointers.set(e.pointerId, e)
    const after = gesture()
    const side = clamp((crop.side * before.distance) / after.distance, maxSide / 5, maxSide)
    move(
      crop.x + before.x * crop.side - after.x * side,
      crop.y + before.y * crop.side - after.y * side,
      side,
    )
  }
  canvas.onpointerup = (e) => {
    if (!pointers.has(e.pointerId)) return
    if (tap) {
      const point = gesture()
      move(crop.x + point.x * crop.side, crop.y + point.y * crop.side)
    }
    pointers.delete(e.pointerId)
    tap = null
  }
  canvas.onpointercancel = canvas.onlostpointercapture = (e) => {
    pointers.delete(e.pointerId)
    tap = null
  }
  draw()
  return div(
    'portraitPreview cropEditor',
    div('cropFrame', canvas),
    div('cropControls', h('label', {}, 'Zoom', zoom), reset),
    fine(
      crop.saved
        ? 'Zoom in and drag. For a wider view, choose the original photo again.'
        : width === height
          ? 'Zoom in, then drag to position the photo.'
          : 'Drag or tap to move. Pinch to zoom.',
    ),
  )
}
