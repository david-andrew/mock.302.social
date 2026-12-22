// SPDX-License-Identifier: AGPL-3.0-only
export const delays = new Map([
  [0, 'Only when I close this tab'],
  [1, 'After 1 minute'],
  [5, 'After 5 minutes'],
  [15, 'After 15 minutes'],
  [60, 'After 1 hour'],
])

// Count activity in this tab only. Background timers are often suspended,
// so check the deadline before handling input and whenever the page returns.
export function watchIdle(minutes, lock) {
  if (!minutes || !delays.has(minutes)) return
  const controller = new AbortController()
  const { signal } = controller
  const interval = minutes * 60000
  let last = Date.now(),
    tick = performance.now(),
    timer
  const check = () => {
    const elapsed = Math.max(Date.now() - last, performance.now() - tick)
    if (elapsed >= interval || Date.now() < last) {
      controller.abort()
      lock()
      return true
    }
    clearTimeout(timer)
    timer = setTimeout(check, interval - elapsed)
    return false
  }
  const active = (e) => {
    if (!e.isTrusted) return
    if (check()) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    last = Date.now()
    tick = performance.now()
  }
  for (const type of ['keydown', 'pointerdown', 'wheel', 'touchstart', 'input'])
    window.addEventListener(type, active, { signal, capture: true, passive: false })
  document.addEventListener('visibilitychange', check, { signal })
  window.addEventListener('pageshow', check, { signal })
  window.addEventListener('focus', check, { signal })
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  check()
  return () => controller.abort()
}
