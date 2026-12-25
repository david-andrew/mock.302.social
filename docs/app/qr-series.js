// SPDX-License-Identifier: AGPL-3.0-only

import { QrReader, partPrefix, qrPartCount, splitQr } from '../protocol/qr-parts.js'
import { qr, camera } from './qr.js'
import { h, div, btn, fine, note, errorText } from './dom.js'

const singleLimit = 2200

// Leave the usual single code alone unless someone requests smaller ones.
// A large update never begins cycling until the person chooses to show it.
export function updateQr(signal, value, label) {
  const single = value.length <= singleLimit
  const count = qrPartCount(value)
  if (!count || value.length < 700)
    return single
      ? qr(value, label)
      : note('This update is too large for scanning. Send the file or copy the text.')
  const panel = div('qrChoice')
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let timer,
    frames,
    at = 0,
    running = false
  const frame = div('qrFrame')
  const position = h('b', { 'aria-live': 'off' })
  const pause = btn('', () => play(!running), 'secondary compact')
  function stop() {
    clearTimeout(timer)
    running = false
  }
  function draw(index) {
    at = (index + count) % count
    const step = 'Code ' + (at + 1) + ' of ' + count
    position.textContent = step
    frame.replaceChildren(qr(frames[at], label + ' · ' + step))
  }
  function tick() {
    if (!running || signal.aborted || !panel.isConnected) return stop()
    if (!document.hidden && panel.getClientRects().length) draw(at + 1)
    timer = setTimeout(tick, 1050)
  }
  function play(on) {
    stop()
    running = on
    position.setAttribute('aria-live', on ? 'off' : 'polite')
    pause.textContent = on ? 'Pause' : 'Play'
    if (on) timer = setTimeout(tick, 1050)
  }
  function step(by) {
    play(false)
    draw(at + by)
  }
  async function start() {
    frames ??= await splitQr(value)
    if (signal.aborted || !panel.isConnected) return
    draw(0)
    play(!motion.matches)
    panel.replaceChildren(
      div(
        'qrSteps',
        position,
        btn(
          single ? 'One code' : 'Hide codes',
          () => {
            initial()
            show.focus({ preventScroll: true })
          },
          'text compact',
        ),
      ),
      frame,
      div(
        'qrControls',
        btn('Previous', () => step(-1), 'secondary compact', 'ChevronLeft', {
          'aria-label': 'Previous code',
        }),
        pause,
        btn('Next', () => step(1), 'secondary compact', 'ChevronRight', {
          'aria-label': 'Next code',
        }),
      ),
      fine('Keep both screens still. Codes repeat. Use Previous or Next if one was missed.'),
    )
    pause.focus({ preventScroll: true })
    if (!panel.closest('details:not([open])')) panel.scrollIntoView({ block: 'nearest' })
  }
  const show = btn(
    single ? 'Show smaller codes' : 'Show ' + count + ' codes',
    start,
    single ? 'text compact' : 'primary compact',
    'QrCode',
  )
  function initial() {
    stop()
    panel.replaceChildren(
      single
        ? qr(value, label)
        : fine(
            'This takes ' +
              count +
              ' scans. Keep the other camera pointed here as the codes change.',
          ),
      show,
    )
  }
  motion.addEventListener(
    'change',
    () => {
      if (motion.matches && running) play(false)
    },
    { signal },
  )
  signal.addEventListener('abort', stop, { once: true })
  initial()
  return panel
}

export function updateCamera(signal, read, kinds, fallback) {
  const { detect, progress } = partReader(signal, read, kinds)
  return div('qrScanner', camera(signal, detect, fallback), progress)
}

// One collection belongs to this screen. It never enters the profile or
// replaces a pending signed transfer. Delegate only the finished text.
// A read that returns false wasn’t ready for that code, so offer it again.
export function partReader(signal, read, kinds) {
  const reader = new QrReader(kinds)
  const status = h('b', { role: 'status' })
  const help = fine()
  const bar = h('progress', { 'aria-label': 'Codes scanned' })
  const restart = btn('Start scan again', () => clear(), 'text compact', 'ScanQrCode')
  const progress = div('qrProgress', status, bar, help, restart)
  let timer, last, finished
  function clear() {
    clearTimeout(timer)
    reader.reset()
    last = finished = null
    progress.hidden = true
    status.textContent = help.textContent = ''
  }
  clear()
  function display(message) {
    const info = reader.progress
    const reveal =
      progress.hidden && !document.activeElement?.matches('input,textarea,[contenteditable]')
    bar.hidden = !info
    progress.hidden = false
    if (info) {
      status.textContent = 'Scanned ' + info.have + ' of ' + info.count + ' codes'
      bar.max = info.count
      bar.value = info.have
      help.textContent =
        message || 'Waiting for code ' + info.next + '. Keep the other screen in view.'
      clearTimeout(timer)
      timer = setTimeout(
        () => {
          clear()
          display('Five minutes passed. Scan the latest codes from the other screen.')
        },
        Math.max(0, info.until - Date.now()),
      )
    } else {
      status.textContent = 'Check the codes'
      help.textContent = message
    }
    if (reveal) progress.scrollIntoView({ block: 'nearest' })
  }
  signal.addEventListener('abort', clear, { once: true })
  async function detect(data) {
    if (signal.aborted || data === last) return
    last = data
    if (!data.startsWith(partPrefix)) {
      if (reader.progress) {
        display('Finish this series or start the scan again to open a different code.')
        return
      }
      progress.hidden = true
      if ((await read(data)) === false) last = null
      return
    }
    const key = data.split(':', 5).join(':')
    if (key === finished) return
    let part
    try {
      part = await reader.read(data)
    } catch (error) {
      if (!signal.aborted) display(errorText(error))
      return
    }
    if (signal.aborted) return
    if (!part.value) return display()
    clear()
    finished = key
    await read(part.value)
  }
  return { detect, progress }
}
