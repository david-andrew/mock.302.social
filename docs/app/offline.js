// SPDX-License-Identifier: AGPL-3.0-only

import { release } from './diagnostics.js'
import { h, div, stack, p, fine, title, sub, note, warn, strong, btn, icon } from './dom.js'

let setup,
  install,
  outdated = false,
  readyVersion
const script = new URL('../sw.js', import.meta.url).href
const events = new EventTarget()
const update = () => events.dispatchEvent(new Event('change'))
function watch(worker) {
  if (worker) worker.addEventListener('statechange', update)
}
function register() {
  if (!navigator.serviceWorker) return Promise.resolve(null)
  return (setup ??= navigator.serviceWorker
    .register(script, { updateViaCache: 'none' })
    .then((reg) => {
      watch(reg.installing)
      reg.addEventListener('updatefound', () => {
        watch(reg.installing)
        update()
      })
      return reg
    })
    .catch(() => {
      setup = null
      return null
    }))
}

// Self-hosted sites keep their own demo. The static link also works without
// scripts and the local copy is included in the offline cache.
export function demoTarget(origin, online) {
  return online && (origin === 'https://302.social' || origin === 'https://www.302.social')
    ? 'https://mock.302.social/'
    : 'mock/'
}

// New releases serve the next navigation. Never reload over an invitation,
// a partially completed form or a running conversation.
const reloadHint =
  'A new version is ready. Reload this tab when you’re done. Other windows can stay open.'
async function readRelease(worker = navigator.serviceWorker?.controller) {
  if (!worker || worker.scriptURL !== script) return
  // controllerchange can fire while the new worker is still recording
  // which release each existing window is using.
  if (worker.state === 'activating') {
    worker.addEventListener('statechange', () => void readRelease(), { once: true })
    return
  }
  if (worker.state !== 'activated') return
  const result = await ask(worker, '302.release')
  const controller = navigator.serviceWorker.controller
  if ((controller && worker !== controller) || typeof result?.outdated !== 'boolean') return
  // A hard refresh can leave this tab uncontrolled. Compare its own build
  // with the fully activated release, even without a window assignment.
  const number = Number(/^302-shell-(\d+)$/.exec(result.version)?.[1])
  const next = Number.isSafeInteger(number) ? number : undefined
  const available = next ? next > release : result.outdated
  if (outdated !== available || readyVersion !== next) {
    outdated = available
    readyVersion = next
    update()
  }
  return result
}
function watchRelease() {
  const draw = () => {
    const screen = document.querySelector('.welcome .intro, main.gate')
    if (!screen) {
      events.removeEventListener('change', draw)
      return
    }
    const hint = screen.querySelector('.updateHint')
    if (!outdated) hint?.remove()
    else if (!hint)
      screen.append(
        h(
          'div',
          { class: 'updateHint', role: 'status' },
          'A new version is ready.',
          btn('Reload this tab', () => location.reload(), 'text', 'RefreshCw'),
        ),
      )
  }
  events.addEventListener('change', draw)
  draw()
}

export function prepareOffline() {
  const routeDemo = () => {
    const link = document.querySelector('a.trySample')
    if (link) link.href = demoTarget(location.origin, navigator.onLine)
  }
  routeDemo()
  window.addEventListener('online', routeDemo)
  window.addEventListener('offline', routeDemo)
  // Never request installation at launch. An install prompt, where supported,
  // belongs to an explicit button in the offline guide.
  window.addEventListener('beforeinstallprompt', (event) => {
    if (typeof event.prompt !== 'function') return
    event.preventDefault()
    install = event
    update()
  })
  window.addEventListener('appinstalled', () => {
    install = null
    update()
  })
  navigator.serviceWorker?.addEventListener('controllerchange', () => {
    update()
    void readRelease()
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void readRelease()
  })
  watchRelease()
  void register().then(() => readRelease())
  watchCopy()
}
function ask(worker, message, signal) {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    const finish = (data) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      port1.close()
      resolve(data)
    }
    const stop = () => finish(null)
    const timer = setTimeout(stop, message === '302.repair' ? 25_000 : 4000)
    if (signal?.aborted) return stop()
    signal?.addEventListener('abort', stop, { once: true })
    port1.onmessage = (e) => finish(e.data)
    try {
      worker.postMessage(message, [port2])
    } catch {
      stop()
    }
  })
}
function waitForInstall(worker, signal) {
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      worker.removeEventListener('statechange', check)
      if (worker.state === 'activated') resolve()
      else reject(Error('The update didn’t finish.'))
    }
    const check = () => {
      if (signal?.aborted || ['activated', 'redundant'].includes(worker.state)) finish()
    }
    const timer = setTimeout(finish, 60000)
    worker.addEventListener('statechange', check)
    signal?.addEventListener('abort', finish, { once: true })
    check()
  })
}

export function appUpdates(a, signal) {
  const heading = strong('A new version is ready.')
  const notice = note(
    heading,
    p(
      a.s.vault.loginId
        ? 'Your other windows can stay open. Your sign-in stays on its usual timer.'
        : 'Your other windows can stay open. You’ll unlock this tab again after it reloads.',
    ),
    btn(
      'Reload this tab',
      async () => {
        await a.s.queue
        if (signal.aborted || a.s.closed) return
        if (a.calls.current || a.calls.starting) throw Error('Finish the call before reloading.')
        location.reload()
      },
      'secondary',
      'RefreshCw',
    ),
  )
  notice.classList.add('releaseReady')
  notice.setAttribute('role', 'status')
  const result = h('small', { role: 'status', hidden: true })
  const button = btn(
    'Check for updates',
    async () => {
      result.hidden = false
      result.textContent = 'Checking for updates…'
      try {
        if (navigator.onLine === false) {
          result.textContent = 'You’re offline. Connect to check for updates.'
          return
        }
        const reg = await registrationForUpdate()
        if (signal.aborted) return
        if (!reg) {
          result.textContent = 'This browser can’t check here. Reload this tab while online.'
          return
        }
        // Explicitly check the script over the network, bypassing the
        // browser cache (updateViaCache: 'none'). Never clear local data.
        if (!saving(reg)) await reg.update()
        if (signal.aborted) return
        const next = reg.installing || reg.waiting || reg.active
        if (next && next.state !== 'activated') {
          result.textContent = 'Saving the update…'
          await waitForInstall(next, signal)
        }
        if (signal.aborted) return
        const status = await readRelease(reg.active)
        if (signal.aborted) return
        if (outdated) {
          result.hidden = true
          notice.scrollIntoView({ block: 'nearest' })
          notice.querySelector('button').focus({ preventScroll: true })
        } else {
          result.textContent = status
            ? 'You’re using the latest version.'
            : 'Reload this tab while online to finish updating.'
        }
      } catch {
        if (!signal.aborted)
          result.textContent =
            'Couldn’t finish checking. Keep using this version and try again when you’re online.'
      }
    },
    'text',
    'RefreshCw',
  )
  const draw = () => {
    notice.hidden = !outdated
    heading.textContent = readyVersion
      ? 'Version ' + readyVersion + ' is ready.'
      : 'A new version is ready.'
    if (outdated) result.hidden = true
  }
  events.addEventListener('change', draw, { signal })
  draw()
  return div('appUpdates', div('versionRow', fine('Version ' + release), button), result, notice)
}

// Only enable notifications after checking that the active worker supports them.
export async function alertRegistration(signal) {
  const reg = await register()
  if (!reg?.pushManager || !reg.active || signal.aborted) return
  const status = await ask(reg.active, '302.check', signal)
  if (!status?.alerts || !status.complete)
    throw Error(
      'Reload this tab to finish updating. Check Settings → Storage and backups → Offline copy if this continues.',
    )
  return reg
}
function appInstall() {
  if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone)
    return fine('Opened from your home screen.')
  if (!install)
    return fine(
      'For a shortcut, look in your browser’s menu or sharing options for Install or Add to Home Screen.',
    )
  return btn(
    'Install 302.social',
    async () => {
      const event = install
      install = null
      try {
        await event?.prompt()
      } finally {
        update()
      }
    },
    'secondary',
    'Download',
  )
}

// Ask the active worker, not the one controlling this tab. A forced reload
// leaves a tab without a controller although the saved copy is complete.
async function askWorker(worker, message, signal) {
  const reply = await ask(worker, message, signal)
  return reply === null ? 'unknown' : reply?.complete === true ? 'ready' : 'missing'
}
async function inspect(signal) {
  const reg = await register()
  if (!reg) return 'unavailable'
  // A question to the active worker can hold back the release replacing it.
  if (saving(reg)) return 'saving'
  return reg.active ? askWorker(reg.active, '302.check', signal) : 'missing'
}
const saving = (reg) =>
  [reg.installing, reg.waiting].some((worker) => worker && worker.state !== 'redundant')
async function registrationForUpdate() {
  const reg = await register()
  // When a first download fails, the browser discards its registration. The
  // object left in this tab can't update, so register again.
  if (reg && !reg.active && !saving(reg)) {
    setup = null
    return register()
  }
  return reg
}
async function repair(signal) {
  const reg = await registrationForUpdate()
  if (!reg) return 'unavailable'
  if (!saving(reg)) await reg.update()
  const next = reg.installing || reg.waiting
  if (next) await waitForInstall(next, signal)
  return reg.active ? askWorker(reg.active, '302.repair', signal) : 'missing'
}

// The app saves itself without being asked. Only mention it when that
// didn't work and this device has a connection to try again with.
let copy = 'unknown'
let checks = 0
function setCopy(state) {
  if (state === copy) return
  copy = state
  events.dispatchEvent(new Event('copy'))
}
async function checkCopy() {
  const n = ++checks
  const state = await inspect()
  if (n === checks) setCopy(state)
}
function watchCopy() {
  events.addEventListener('change', () => void checkCopy())
  // A connection that dropped during the download is the usual cause.
  window.addEventListener('online', async () => {
    if (copy !== 'missing') return
    setCopy(await repair().catch(() => 'missing'))
  })
  void checkCopy()
}
export function offlineNotice(signal, open) {
  const text = h('span', { role: 'status' })
  const retry = btn(
    'Save it now',
    async () => {
      setCopy(await repair(signal).catch(() => 'missing'))
      if (copy !== 'ready' && !signal.aborted)
        throw Error('Couldn’t save the app. Check your connection and free some space, then retry.')
    },
    'text',
    'Download',
    { 'data-progress': 'Saving…' },
  )
  const details = btn('Details', open, 'text')
  const line = h('div', { class: 'offlineNotice' }, text, retry, details)
  const draw = () => {
    const blocked = copy === 'unavailable'
    line.hidden = navigator.onLine === false || (copy !== 'missing' && !blocked)
    retry.hidden = blocked
    details.hidden = !blocked
    text.textContent = blocked
      ? 'This browser won’t save the app, so it needs a connection to open.'
      : 'The app isn’t fully saved for offline use.'
  }
  events.addEventListener('copy', draw, { signal })
  window.addEventListener('online', draw, { signal })
  window.addEventListener('offline', draw, { signal })
  draw()
  return line
}

function status(signal) {
  const box = h('div', { class: 'stack offlineState', 'aria-live': 'polite' })
  let generation = 0
  async function draw(again = false) {
    const n = ++generation
    const stale = () => signal.aborted || generation !== n
    if (again || !box.childNodes.length)
      box.replaceChildren(fine(again ? 'Saving the app again…' : 'Checking saved files…'))
    let state,
      failed = false
    try {
      state = again ? await repair(signal) : await inspect(signal)
    } catch {
      failed = true
      state = 'missing'
    }
    if (stale()) return
    if (state !== 'unknown') setCopy(state)
    box.dataset.state = state
    box.replaceChildren(
      ...{
        ready: [
          note(
            icon('CircleCheck'),
            strong(' Saved in this browser. '),
            'The app, guide and comparison words open without a connection.',
          ),
        ],
        saving: [note('Saving the app in this browser. This updates when it’s done.')],
        unavailable: [
          warn(
            'This browser won’t save the app, so it needs a connection to open. Private windows and blocked site storage can cause this.',
          ),
        ],
        missing: [
          warn(
            failed
              ? 'Couldn’t save the app. Check your connection and free some space, then try again.'
              : 'Some of the app isn’t saved in this browser. It may not open without a connection.',
          ),
        ],
        unknown: [warn('Couldn’t check the saved copy.')],
      }[state],
      ...(outdated ? [fine(reloadHint)] : []),
      ...(state === 'missing' || state === 'unavailable'
        ? [btn('Save it again', () => draw(true), 'secondary', 'Download')]
        : []),
      ...(state === 'saving' ? [] : [btn('Check again', () => draw(), 'text', 'RefreshCw')]),
      appInstall(),
    )
  }
  const redraw = () => void draw()
  events.addEventListener('change', redraw, { signal })
  window.addEventListener('online', redraw, { signal })
  window.addEventListener('offline', redraw, { signal })
  redraw()
  return box
}

export function offline(a, m, signal) {
  return stack(
    title('Offline copy'),
    p(
      '302.social saves itself in your browser the first time you open it, then opens with or without a connection. There’s nothing to turn on.',
    ),
    status(signal),
    sub('Without a connection'),
    a.s.browser
      ? p(
          'You can link up in person, read what’s already here, write posts and save messages. Other people get them after you share an update. Calls and direct connections need a connection.',
        )
      : p(
          'You can read what’s already here. This profile uses a shared relay, so posting and messages need a connection to it.',
        ),
    fine(
      'Your browser can clear site data. The saved app is separate from a backup of your profile.',
    ),
    btn('Storage and backups', () => a.show('storage'), 'text', 'HardDrive'),
    h(
      'a',
      { href: 'guide.html#offline', class: 'text', target: '_blank', rel: 'noopener noreferrer' },
      'Open guide in a new tab ',
      icon('ArrowUpRight'),
    ),
  )
}
