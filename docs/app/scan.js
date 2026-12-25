// SPDX-License-Identifier: AGPL-3.0-only
import { h, div, title, fine, btn, icon, errorText } from './dom.js'
import { camera } from './qr.js'
import { partReader } from './qr-series.js'

const step = (done, text) =>
  div('step' + (done ? ' done' : ''), icon(done ? 'CircleCheck' : 'CircleDot'), text)

// Opening the menu at the bottom of a small screen should reveal its choices.
export function scanOptions(label, name, ...body) {
  return h(
    'details',
    {
      class: name,
      ontoggle(e) {
        if (e.target.open && e.target.isConnected)
          e.target.querySelector('summary').scrollIntoView({ block: 'start' })
      },
    },
    h('summary', null, label),
    ...body,
  )
}

// Update in place. A scan on the other phone must not move the QR code,
// restart the camera or interrupt someone entering a code by hand. Name the
// kinds of update this screen can also open from a series of smaller codes.
export function scanPanel(signal, read, withoutCamera, { onUnavailable, kinds } = {}) {
  const code = div('meetingCode', fine('Preparing your code…'))
  const reader = div('meetingReader')
  const progress = h('div', { class: 'scanProgress', role: 'status', 'aria-atomic': 'true' })
  const hint = h('div', { class: 'notice', role: 'status', hidden: true })
  let scanner,
    badCode,
    unavailable = false,
    finished = false
  async function detect(data) {
    if (data === badCode || finished || signal.aborted) return
    try {
      const result = await read(data)
      badCode = null
      return result
    } catch (error) {
      if (signal.aborted || finished) return
      badCode = data
      hint.replaceChildren(errorText(error))
      hint.hidden = false
    }
  }
  const parts = kinds && partReader(signal, detect, kinds)
  function start() {
    if (signal.aborted || finished) return
    scanner?.abort()
    scanner = new AbortController()
    unavailable = false
    badCode = null
    reader.replaceChildren(
      camera(scanner.signal, parts?.detect ?? detect, () => {
        unavailable = true
        if (onUnavailable)
          queueMicrotask(() => {
            if (!signal.aborted && unavailable && !finished) onUnavailable()
          })
        const retry = btn('Try camera again', start, 'text', 'Camera')
        return div(
          'cameraFallback',
          fine(typeof withoutCamera === 'function' ? withoutCamera() : withoutCamera),
          retry,
        )
      }),
    )
  }
  signal.addEventListener('abort', () => scanner?.abort(), { once: true })
  return {
    code,
    reader,
    hint,
    start,
    get unavailable() {
      return unavailable
    },
    checks(received, read, manual = false) {
      progress.replaceChildren(
        step(received, received ? 'They have yours' : 'Show yours'),
        step(read, read ? (manual ? 'Code received' : 'You scanned theirs') : 'Scan theirs'),
      )
    },
    wait(received, ...message) {
      scanner?.abort()
      finished = true
      hint.hidden = true
      if (parts) parts.progress.hidden = true
      reader.replaceChildren(
        h(
          'div',
          { class: 'scanWaiting', role: 'status' },
          icon(received ? 'CheckCheck' : 'Check'),
          ...message,
        ),
      )
    },
    view(before, ...after) {
      return div(
        'stack meetingScan',
        title('Scan each other’s codes'),
        before,
        progress,
        div('meetingCodes', code, reader),
        parts?.progress,
        hint,
        ...after,
      )
    },
  }
}
