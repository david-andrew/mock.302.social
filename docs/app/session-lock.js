// SPDX-License-Identifier: AGPL-3.0-only
export const delays = new Map([
  [0, 'Unlock again in a new tab or after a reload'],
  [1, 'After 1 minute'],
  [5, 'After 5 minutes'],
  [15, 'After 15 minutes'],
  [60, 'After 1 hour'],
  [120, 'After 2 hours'],
  [480, 'After 8 hours'],
])
export const modes = new Map([
  ['tab', 'Ask each time I open 302'],
  ['away', 'Lock when I switch away'],
  ['stay', 'Stay signed in'],
])
export function duration(minutes) {
  const count = minutes < 60 ? minutes : minutes / 60
  return count + (minutes < 60 ? ' minute' : ' hour') + (count === 1 ? '' : 's')
}
export function lockLabel(mode, minutes) {
  if (mode === 'stay')
    return minutes
      ? 'Stay signed in for ' + duration(minutes) + ' after last use'
      : 'Stay signed in until I lock it'
  if (mode === 'away')
    return (
      'Lock when I switch away' +
      (minutes ? ' or after ' + duration(minutes) + ' without activity' : '')
    )
  return minutes && delays.has(minutes)
    ? delays.get(minutes) + ' of inactivity, or when I open or reload 302'
    : delays.get(0)
}
export function currentLogin(v, login, now = Date.now()) {
  return (
    v.sessionMode === 'stay' &&
    !v.lockReason &&
    !!v.loginId &&
    login?.token === v.loginId &&
    delays.has(v.idleMinutes) &&
    Number.isSafeInteger(login.last) &&
    login.last > 0 &&
    now >= login.last &&
    (!v.idleMinutes || now - login.last < v.idleMinutes * 60000)
  )
}

// Never count network traffic, focus, page loads or synthetic events as use.
// Background timers can be suspended. Recheck before input and on return.
export function watchIdle(minutes, lock, { away, last = Date.now(), save, checkLogin } = {}) {
  const controller = new AbortController()
  const { signal } = controller
  const interval = delays.has(minutes) && minutes * 60000
  let tick = performance.now() - (Date.now() - last)
  let timer,
    pending,
    written = last
  const flush = () => {
    clearTimeout(pending)
    pending = undefined
    if (save && written < last) {
      written = last
      save(last)
    }
  }
  const finish = () => {
    controller.abort()
    lock(last)
    return true
  }
  const check = () => {
    const elapsed = Math.max(Date.now() - last, performance.now() - tick)
    if (interval && (elapsed >= interval || Date.now() < last)) return finish()
    clearTimeout(timer)
    if (interval) timer = setTimeout(check, interval - elapsed)
    return false
  }
  const active = (e) => {
    if (!e.isTrusted) return
    if (check()) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    if (document.hidden) return
    last = Date.now()
    tick = performance.now()
    // Limit durable writes during typing and scrolling. Flush the last
    // interaction on leaving, even if the tab hasn't been idle for long.
    if (save) {
      if (last - written >= 10000) flush()
      else pending ??= setTimeout(flush, 10000 - (last - written))
    }
  }
  const returned = () => {
    if (!check()) checkLogin?.()
  }
  if (interval)
    for (const type of ['keydown', 'pointerdown', 'wheel', 'touchstart', 'input', 'click'])
      window.addEventListener(type, active, { signal, capture: true, passive: false })
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        if (away) finish()
        else if (!check()) flush()
      } else returned()
    },
    { signal },
  )
  window.addEventListener('pagehide', flush, { signal, capture: true })
  window.addEventListener('pageshow', returned, { signal })
  window.addEventListener('focus', returned, { signal })
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer)
      clearTimeout(pending)
    },
    { once: true },
  )
  const stop = () => controller.abort()
  // Other tabs share this timer only when staying signed in is enabled.
  stop.activity = (at) => {
    if (signal.aborted || !save || !Number.isSafeInteger(at) || at <= last || at > Date.now())
      return
    last = written = at
    tick = performance.now() - (Date.now() - at)
    check()
  }
  if (away && document.hidden) finish()
  else check()
  return stop
}
