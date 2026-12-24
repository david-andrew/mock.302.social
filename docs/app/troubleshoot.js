// SPDX-License-Identifier: AGPL-3.0-only
import {
  h,
  div,
  stack,
  title,
  p,
  fine,
  link,
  btn,
  tool,
  form,
  check,
  submit,
  copyText,
  download,
  area,
  note,
  warn,
  strong,
  logo,
} from './dom.js'
import {
  trace,
  traceFailure,
  traceState,
  tracing,
  currentTrace,
  restoreRecording,
  startRecording,
  stopRecording,
  endTime,
  mayShare,
  subscribeTrace,
  formatReport,
} from './diagnostics.js'
import {
  diagnosticSource,
  diagnosticViewer,
  readViewer,
  viewerLink,
  checkCode,
  diagnosticPipe,
} from './diagnostic-channel.js'
import { freshNonce } from '../protocol/live.js'
import { id } from '../protocol/fields.js'
import { syncEnabled } from './device-sync.js'
import { quickMethods } from './access-methods.js'
import { profiles } from './profile-items.js'
import { qr } from './qr.js'

const destinationKey = '302-diagnostic-destination'
let app, active, status, badge, dialog
const until = (n) => new Date(n).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const iceChoice = () =>
  check('ice', 'Use Google to help connect across networks. It sees my network address.')
const privacy =
  'Sloppy helps the browsers find each other. The service and the other browser can see your network address.'
const summary =
  'Includes the app version, browser family, steps, error types, timings, device settings and account counts. No names, passwords, keys, contacts, message text or photos.'
const statusLine = () => h('small', { role: 'status', class: 'debugStatus' }, status)
function setStatus(text) {
  status = text
  document.querySelectorAll('.debugStatus').forEach((el) => (el.textContent = text))
  drawBadge()
}
export function captureState(a) {
  if (!tracing() || !a || a.s.demo || a.s.closed || !a.v) return
  const s = a.s,
    v = s.vault,
    methods = quickMethods(v)
  const data = {
    screen: s.primary ? 2 : 3,
    transport: s.browser ? 0 : s.restricted ? 2 : 1,
    methods: methods.length,
    browserKeys: methods.filter((x) => x.browserKey).length,
    mode: v.sessionMode === 'stay' ? 2 : v.sessionMode === 'away' ? 1 : 0,
    idleMinutes: v.idleMinutes || 0,
    savedLogin: Number(!!v.loginId),
    live: Number(!!s.prefs.live),
    deviceSync: Number(syncEnabled(s.prefs)),
    connected: a.live.peers.size,
    pendingSends: Number(s.prefs.transport.has('publication')),
    links: [...a.v.paths.values()].filter((path) => path.length === 2).length,
    reachable: Math.max(0, a.v.paths.size - 1),
    posts: a.v.posts.length,
    chats: a.threads.size,
    devices:
      1 +
      [...s.net.devices.values()].filter((d) => d.owner === s.user && d.state === 'active').length,
    service: s.frozen ? 2 : s.offline ? 1 : 0,
    invitations: Number(!!s.serviceAccess?.canInvite && s.primary),
  }
  const view = a.v
  void profiles(a)
    .then((book) => {
      if (!s.closed && a.v === view && tracing()) {
        data.pets = [...book.cards.values()].filter(
          (c) => c.kind === 'pet' && c.people.has(s.user),
        ).length
        traceState(data)
      }
    })
    .catch(() => {
      if (!s.closed && a.v === view) traceState(data)
    })
}
function snapshot() {
  const a = app?.()
  if (a && !a.s.closed) captureState(a)
  else traceState({ screen: document.querySelector('.gate') ? 1 : 0 })
}
export function drawBadge() {
  if (!badge) return
  badge.hidden = !tracing()
  if (tracing()) {
    const host = document.querySelector('#app dialog[open]:not(.diagnosticWindow)') || document.body
    if (badge.parentElement !== host) host.prepend(badge)
    badge.firstElementChild.textContent =
      (active ? status : 'Recording here') + ' · until ' + until(endTime())
    badge.lastElementChild.textContent = active ? 'Stop sharing' : 'Stop recording'
  }
}
function disconnect() {
  const prior = active
  active = null
  try {
    sessionStorage.removeItem(destinationKey)
  } catch {}
  prior?.close?.()
  setStatus('')
}
function finish(clear = false) {
  disconnect()
  stopRecording(clear)
  if (dialog?.open) showControls()
}
function connect(route, marker, ice) {
  const dest = { address: route.address, marker, ice, until: endTime() }
  try {
    sessionStorage.setItem(destinationKey, JSON.stringify(dest))
  } catch {}
  active = dest
  dest.close = diagnosticPipe(route, { ice, marker, status: setStatus })
}
function start(route, ice) {
  disconnect()
  startRecording(route?.address.until)
  if (route) connect(route, freshNonce(), ice)
  snapshot()
  dialog?.close()
  drawBadge()
}
export function setupDiagnostics(current) {
  app = current
  restoreRecording()
  badge = div(
    'debugBadge',
    btn('Recording here', () => openDiagnostics(), 'text'),
    btn('Stop recording', () => finish(), 'text danger'),
  )
  badge.hidden = true
  document.body.prepend(badge)
  subscribeTrace(() => {
    if (!tracing() && active) disconnect()
    if (!currentTrace() && dialog?.open && dialog.querySelector('.debugReport')) showControls()
    drawBadge()
  })
  window.addEventListener('error', (e) => traceFailure('crash', e.error))
  window.addEventListener('unhandledrejection', (e) => traceFailure('crash', e.reason))
  window.addEventListener('online', () => trace('online'))
  window.addEventListener('offline', () => trace('offline'))
  document.addEventListener('visibilitychange', () => trace(document.hidden ? 'hide' : 'show'))
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && tracing()) finish()
  })
  if (!mayShare()) return
  trace('visit')
  // Same-tab reloads include the normal lock/unlock transition. A copied
  // URL or a new tab must always go through the consent screen.
  if (performance.getEntriesByType('navigation')[0]?.type !== 'reload') {
    disconnect()
    return
  }
  try {
    const dest = JSON.parse(sessionStorage.getItem(destinationKey))
    if (dest && id(dest.marker) && dest.until === endTime() && typeof dest.ice === 'boolean') {
      void diagnosticSource(dest.address)
        .then((route) => {
          if (mayShare() && !active && dest.until === endTime())
            connect(route, dest.marker, dest.ice)
        })
        .catch(() => disconnect())
    }
  } catch {}
}
function reportActions(report) {
  const text = formatReport(report)
  return stack(
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'Review report'),
      h('pre', { class: 'debugReport' }, text),
    ),
    div(
      'row wrapRow',
      btn('Copy report', () => copyText(text), 'secondary', 'Copy'),
      btn(
        'Save report',
        () => download('302-report.txt', text, 'text/plain'),
        'secondary',
        'Download',
      ),
      navigator.share &&
        btn(
          'Share report',
          () => navigator.share({ title: '302.social troubleshooting', text }),
          'text',
        ),
    ),
  )
}
function showControls(route) {
  const report = currentTrace()
  const content = route
    ? stack(
        title('Share troubleshooting live?'),
        p(
          'Compare this code with the person helping you. Only continue if you trust them and it matches.',
        ),
        h('code', { class: 'debugCode', dir: 'ltr' }, checkCode(route.address)),
        p(summary),
        fine(
          'Only new activity in this tab is sent, including on the lock screen and after a reload. Stops after 30 minutes or when you choose Stop sharing. The viewer can keep a copy.',
        ),
        fine(privacy),
        form(
          (d) => {
            if (!d.has('agree') || !route.valid())
              throw Error('Check the code or ask for a fresh viewer link.')
            start(route, d.has('ice'))
          },
          iceChoice(),
          check('agree', 'The code matches and I trust this viewer.', { required: true }),
          submit('Start sharing', 'Radio'),
        ),
        btn('Cancel', () => dialog.close(), 'text'),
      )
    : stack(
        title('Troubleshooting'),
        tracing()
          ? note(
              strong(active ? 'Sharing troubleshooting' : 'Recording on this device'),
              active && statusLine(),
              p('This tab only, including the lock screen. Ends at ' + until(endTime()) + '.'),
              btn(active ? 'Stop sharing' : 'Stop recording', () => finish(), 'secondary danger'),
            )
          : report && note('Stopped. This tab keeps a copy until ' + until(endTime()) + '.'),
        p(summary),
        report && reportActions(report),
        report && btn('Clear report', () => finish(true), 'text danger'),
        !report && [
          p(
            'Record the problem, then come back here to review it. Anyone using this tab can see the report for 30 minutes, even while 302 is locked.',
          ),
          btn('Record on this device', () => start(), 'primary'),
          fine(
            'For live help, open the viewer link from someone you trust. You choose when to start sharing.',
          ),
          h(
            'a',
            {
              href: './#diagnostic-viewer',
              class: 'text',
              target: '_blank',
              rel: 'noopener noreferrer',
            },
            'Open a viewer to help someone else',
          ),
        ],
      )
  dialog.replaceChildren(
    div(
      'dialogBody',
      div(
        'dialogTools',
        tool('Close', 'X', () => dialog.close()),
      ),
      content,
    ),
  )
  dialog.setAttribute('aria-label', 'Troubleshooting')
  dialog.scrollTop = 0
}
export function openDiagnostics(route) {
  if (dialog?.open) dialog.close()
  const box = (dialog = h('dialog', { class: 'diagnosticWindow' }))
  document.getElementById('app').append(box)
  box.addEventListener('close', () => box.remove(), { once: true })
  showControls(route)
  box.showModal()
}
export async function reviewViewer() {
  if (!location.hash.startsWith('#diagnostics=')) return false
  const fragment = location.hash
  history.replaceState(history.state, '', location.pathname + location.search)
  const route = await diagnosticSource(readViewer(fragment))
  if (active)
    throw Error('Stop the current troubleshooting session before choosing another viewer.')
  openDiagnostics(route)
  return true
}

// This page can receive a report before 302 has even opened its own storage.
// No app data, account or participant list is loaded on the viewer.
export function viewerPage(root) {
  const panel = stack()
  const intro = () => {
    panel.replaceChildren(
      title('Troubleshooting viewer'),
      p(
        'Use this screen to help someone who wants to show you what went wrong. It won’t give you access to their account.',
      ),
      fine(privacy),
      form(
        async (d) => {
          const route = await diagnosticViewer()
          const url = viewerLink(route.address)
          const label = h('p', { role: 'status' })
          const output = h('pre', { class: 'debugReport', 'aria-label': 'Incoming report' })
          const close = diagnosticPipe(route, {
            ice: d.has('ice'),
            status: (s) => {
              label.textContent = s
            },
            receive: (report) => {
              output.textContent = formatReport(report)
            },
          })
          const info = h(
            'details',
            { class: 'localSetup', open: true },
            h('summary', null, 'Connect a reporting device'),
            p('Open this link on the other device. Compare the code before sharing.'),
            div('exchange', qr(url, 'Troubleshooting viewer link')),
            area('viewerLink', '', {
              value: url,
              readonly: true,
              rows: 2,
              'aria-label': 'Viewer link',
            }),
            btn('Copy viewer link', () => copyText(url), 'secondary', 'Copy'),
          )
          panel.replaceChildren(
            title('Troubleshooting viewer'),
            label,
            h('code', { class: 'debugCode' }, checkCode(route.address)),
            fine(
              'Viewer closes at ' +
                until(route.address.until) +
                '. This connection does not verify who sent the report.',
            ),
            btn(
              'Close viewer',
              () => {
                close()
                intro()
              },
              'text danger',
            ),
            output,
            info,
          )
        },
        iceChoice(),
        submit('Start viewer', 'Radio'),
      ),
      link('./', 'Back to 302.social'),
    )
  }
  intro()
  root.replaceChildren(h('main', { class: 'gate' }, logo(), panel))
}
