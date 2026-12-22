// SPDX-License-Identifier: AGPL-3.0-only

import { h, stack, p, fine, title, sub, note, warn, strong, btn, icon } from './dom.js'

let setup, install
const script = new URL('../sw.js', import.meta.url).href
const events = new EventTarget()
const update = () => events.dispatchEvent(new Event('change'))
function watch(worker) {
  if (worker) worker.addEventListener('statechange', update)
}
function register() {
  if (!navigator.serviceWorker) return Promise.resolve(null)
  return (setup ??= navigator.serviceWorker
    .register(script)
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

// The landing page is saved too. A normal reload can give someone the
// previous release again while another tab is using it. Never reload over
// an invitation, a partially completed form, or a running conversation.
function watchRelease(reg) {
  if (!reg) return
  const draw = () => {
    const screen = document.querySelector('.welcome .intro, main.gate')
    if (!screen) {
      events.removeEventListener('change', draw)
      return
    }
    const hint = screen.querySelector('.updateHint')
    if (!reg.waiting || !navigator.serviceWorker.controller) hint?.remove()
    else if (!hint)
      screen.append(
        h(
          'small',
          { class: 'updateHint', role: 'status' },
          'A new version is ready. When you’re done, close all 302.social tabs and windows, then open it again.',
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
  navigator.serviceWorker?.addEventListener('controllerchange', update)
  void register().then(watchRelease)
}
function ask(worker, repair, signal) {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    const finish = (data) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      port1.close()
      resolve(data)
    }
    const stop = () => finish(null)
    const timer = setTimeout(stop, repair ? 25_000 : 4000)
    signal.addEventListener('abort', stop, { once: true })
    port1.onmessage = (e) => finish(e.data)
    try {
      worker.postMessage(repair ? '302.repair' : '302.check', [port2])
    } catch {
      stop()
    }
  })
}
// An older active worker may still be serving this tab.
export async function alertRegistration(signal) {
  const reg = await register()
  if (!reg?.pushManager || !reg.active || signal.aborted) return
  const status = await ask(reg.active, false, signal)
  if (!status?.alerts || !status.complete)
    throw Error(
      'Close other 302.social tabs and reopen this one to finish updating. Check Use offline if this continues.',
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
    const saved = worker?.scriptURL === script && (await ask(worker, repair, signal))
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
      reg.waiting
        ? fine(
            'An update is ready. Finish your work, then close all 302.social tabs and reopen the app.',
          )
        : reg.installing
          ? fine('The status will update here.')
          : !ready
            ? btn('Save offline files again', () => draw(true), 'secondary', 'Download')
            : refresh,
      ...(!ready || newCopy ? [refresh] : []),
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
            'Read what’s already here, write a post or send a message. Others see it after you share an update. Calls and live sharing need a connection.',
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
