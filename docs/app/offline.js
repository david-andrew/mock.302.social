// SPDX-License-Identifier: AGPL-3.0-only

import { h, stack, p, fine, title, sub, note, warn, strong, btn, icon } from './dom.js'

let setup,
  install,
  outdated = false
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
  if (worker !== navigator.serviceWorker.controller || typeof result?.outdated !== 'boolean') return
  if (result.outdated && !outdated) {
    outdated = true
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
      signal.removeEventListener('abort', finish)
      worker.removeEventListener('statechange', check)
      if (worker.state === 'activated') resolve()
      else reject(Error('The update didn’t finish.'))
    }
    const check = () => {
      if (signal.aborted || ['activated', 'redundant'].includes(worker.state)) finish()
    }
    const timer = setTimeout(finish, 60000)
    worker.addEventListener('statechange', check)
    signal.addEventListener('abort', finish, { once: true })
    check()
  })
}

export function appUpdates(a, signal) {
  const notice = note(
    strong('A new version is ready.'),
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
    'Check for app updates',
    async () => {
      result.hidden = false
      result.textContent = 'Checking for updates…'
      try {
        if (navigator.onLine === false) throw Error('Offline')
        const reg = await register()
        if (signal.aborted) return
        if (!reg) {
          result.textContent = 'This browser can’t check here. Reload this tab while online.'
          return
        }
        if (!reg.installing && !reg.waiting) await reg.update()
        if (signal.aborted) return
        const next = reg.installing || reg.waiting || reg.active
        if (next && next.state !== 'activated') {
          result.textContent = 'Saving the update…'
          await waitForInstall(next, signal)
        }
        if (signal.aborted) return
        const status = await readRelease()
        if (signal.aborted) return
        if (outdated) {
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
    '',
    'RefreshCw',
  )
  const draw = () => {
    notice.hidden = !outdated
    button.hidden = outdated
    if (outdated) result.hidden = true
  }
  events.addEventListener('change', draw, { signal })
  draw()
  return { notice, check: [button, result] }
}

// Only enable notifications after checking that the active worker supports them.
export async function alertRegistration(signal) {
  const reg = await register()
  if (!reg?.pushManager || !reg.active || signal.aborted) return
  const status = await ask(reg.active, '302.check', signal)
  if (!status?.alerts || !status.complete)
    throw Error('Reload this tab to finish updating. Check Use offline if this continues.')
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
function status(signal) {
  const box = h('div', { class: 'stack', 'aria-live': 'polite' })
  let generation = 0
  async function draw(repair = false) {
    const n = ++generation
    const stale = () => signal.aborted || generation !== n
    const refresh = btn('Check again', () => draw(), 'text', 'RefreshCw')
    if (repair || !box.childNodes.length)
      box.replaceChildren(fine(repair ? 'Saving the app again…' : 'Checking saved files…'))
    const reg = await register()
    if (stale()) return
    if (!reg) {
      box.replaceChildren(
        warn(
          'Offline access is unavailable here. Open the site online in a browser that allows site storage.',
        ),
        refresh,
      )
      return
    }
    if (repair) {
      try {
        await reg.update()
      } catch {
        if (!stale())
          box.replaceChildren(warn('Couldn’t check for updates. Reconnect and try again.'), refresh)
        return
      }
      if (stale()) return
    }
    const worker = navigator.serviceWorker.controller
    const saved =
      worker?.scriptURL === script &&
      (await ask(worker, repair ? '302.repair' : '302.check', signal))
    if (stale()) return
    const ready = saved?.complete === true
    const newCopy = reg.waiting || reg.installing
    box.replaceChildren(
      ready
        ? note(
            icon('CircleCheck'),
            strong(' Ready offline. '),
            'The app, guide and comparison words are saved in this browser.',
          )
        : reg.installing
          ? note('Saving offline files. Keep this page open.')
          : warn(
              'Offline files are missing or couldn’t be checked. Keep this tab open until you can connect again.',
            ),
      outdated
        ? fine(reloadHint)
        : newCopy
          ? fine('The status will update here.')
          : !ready
            ? btn('Save offline files again', () => draw(true), 'secondary', 'Download')
            : refresh,
      ...(!ready || newCopy || outdated ? [refresh] : []),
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
  const s = a.s
  return stack(
    title('Use offline'),
    status(signal),
    s.browser
      ? [
          sub('Meet without internet'),
          h(
            'ol',
            { class: 'offlineSteps' },
            h(
              'li',
              null,
              'Before leaving, open the app on both devices and check for Ready offline.',
            ),
            h(
              'li',
              null,
              'In person, choose Link up → Use offline exchange. Take turns scanning each other’s updates or exchange files.',
            ),
            h(
              'li',
              null,
              'Compare the eight words. You each have to confirm. Exchange the updated codes or files until both screens say you’re linked.',
            ),
          ),
          fine(
            'An update shows profiles, public posts, links, reports, blocks and who messaged whom. Only share with someone you trust. Keep your backup private.',
          ),
          !s.frozen &&
            btn(
              'Open offline exchange',
              m.resume ??
                (() => {
                  a.dismiss()
                  a.show('link', { offline: true })
                }),
              'secondary',
              'QrCode',
            ),
          sub('When you’re apart'),
          p(
            'Read what’s already here, write a post or send a message. Others see it after you share an update. Calls and direct connections need a connection.',
          ),
        ]
      : warn(
          'This profile uses a shared relay. You need a connection to that relay to publish changes and use messages.',
        ),
    fine(
      'Your browser can clear site data. A saved app is separate from a backup of your profile.',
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
