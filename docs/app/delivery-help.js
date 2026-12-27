// SPDX-License-Identifier: AGPL-3.0-only
import {
  h,
  div,
  btn,
  input,
  label,
  title,
  stack,
  fine,
  p,
  check,
  form,
  submit,
  toast,
} from './dom.js'
import { camera } from './qr.js'
import { comparison } from './compare.js'
import { release, onDiagnosticStep } from './diagnostics.js'
import { automaticSync, canOfferInbox } from './device-sync.js'
import { mailEnabled, deliveryState } from './message-inbox.js'
import { inboxURL } from './inbox-service.js'
import { exchange } from './inbox-transport.js'
import {
  validViewer,
  readHelpLink,
  helpCode,
  helpAddress,
  sealReport,
  reasons,
  maxSteps,
  validRow,
  reportText,
} from './delivery-report.js'

const key = 'deliveryHelp'
function active(s) {
  const saved = s.prefs.transport.get(key)
  if (
    saved &&
    !s.locking &&
    canOfferInbox(s) &&
    saved.service === inboxURL &&
    validViewer(saved.viewer)
  )
    return saved.viewer
}
const same = (a, b) => !!a && !!b && a.box === b.box && a.until === b.until

// Count only the latest outbound on this device for each current conversation.
// A locally saved message could already have arrived via a different transport.
function localMail(s, thread) {
  return thread.items.findLast((e) => e.body.type === 'mail' && (e.grant ?? e.author) === s.slot)
}
function recent(rows = []) {
  const cutoff = Date.now() - 7 * 86400000
  return rows.filter((row) => validRow(row) && row[0] > cutoff).slice(-maxSteps)
}
function snapshot(a) {
  const { s, messages } = a
  const counts = { inbound: 0, savedHere: 0, sending: 0, waiting: 0, confirmed: 0 }
  for (const t of a.threads.values()) {
    for (const e of t.items) if (e.author !== s.user) counts.inbound++
    const latest = localMail(s, t)
    if (!latest) continue
    const label = deliveryState(messages, latest)
    if (label === 'Delivered') counts.confirmed++
    else if (label.endsWith('Saved here') || label.endsWith('Pickup expired')) counts.savedHere++
    else if (label === 'Ready for pickup' || label.endsWith('delivered')) counts.waiting++
    else counts.sending++
  }
  const health = messages.health
  const saved = s.prefs.transport.get(key)
  return {
    release,
    at: Date.now(),
    primary: s.primary,
    online: navigator.onLine !== false,
    delivery: mailEnabled(s),
    deviceSync: automaticSync(s),
    direct: !!s.prefs.live,
    links: s.net.edges.get(s.user)?.size ?? 0,
    reachable: Math.max(0, s.paths.size - 1),
    devices:
      1 +
      [...s.net.devices.values()].filter((d) => d.owner === s.user && d.state === 'active').length,
    ...counts,
    failedChecks: messages.missed.size,
    failedSends: messages.errors.size,
    ...health,
    ...(saved?.viewer.until === 0 ? { steps: recent(saved.steps) } : {}),
    problem: reasons.includes(health.problem) ? health.problem : 'rejected',
  }
}

// This never polls the viewer or accepts instructions. Only the most recent
// encrypted snapshot waits on the existing inbox service. No background worker.
export class DeliveryHelp {
  constructor(a) {
    this.app = a
    this.badge = div(
      'helpBadge',
      btn('Sharing delivery checks', () => a.show('deliveryHelp'), 'text'),
      btn('Stop sharing', () => this.stop(), 'text danger'),
    )
    this.badge.hidden = true
    this.lifetime = new AbortController()
    this.unsubscribe = a.messages.subscribe(() => this.changed())
    const options = { signal: this.lifetime.signal }
    document.addEventListener('visibilitychange', () => this.changed(), options)
    window.addEventListener('online', () => this.changed(), options)
    window.addEventListener('pagehide', () => this.pause(), options)
    window.addEventListener('pageshow', () => this.changed(), options)
  }
  close() {
    this.pause()
    this.unsubscribe()
    this.lifetime.abort()
    this.badge.remove()
  }
  pause() {
    this.unstep?.()
    this.unstep = null
    clearTimeout(this.saveTimer)
    this.saveTimer = null
    this.pending = []
    this.running?.abort()
    clearTimeout(this.timer)
    this.timer = null
    clearTimeout(this.renew)
    clearTimeout(this.expiry)
    this.expiry = null
    this.viewer = null
    this.badge.hidden = true
  }
  // Batch short bursts. Keep the trail inside this browser's encrypted
  // preferences so a failed upload survives going offline or reopening.
  record(name, result) {
    this.pending.push([Date.now(), release, name, result])
    if (this.pending.length > maxSteps) this.pending.shift()
    this.scheduleSave(350)
  }
  scheduleSave(delay) {
    if (this.saveTimer || !this.pending.length) return
    const viewer = this.viewer
    this.saveTimer = setTimeout(async () => {
      const rows = this.pending.splice(0)
      const { s } = this.app
      try {
        await s.changePreferences(
          (prefs) => {
            const saved = prefs.transport.get(key)
            if (viewer !== this.viewer || !same(viewer, active(s)) || !same(viewer, saved?.viewer))
              throw Error('Sharing ended.')
            prefs.transport.set(key, { ...saved, steps: recent([...(saved.steps ?? []), ...rows]) })
          },
          { inboxOnly: true },
        )
      } catch {
        if (viewer !== this.viewer) return
        this.pending = [...rows, ...this.pending].slice(-maxSteps)
        delay = 15000
      }
      if (viewer !== this.viewer) return
      this.saveTimer = null
      this.scheduleSave(delay)
      this.changed()
    }, delay)
  }
  status(text) {
    this.badge.firstElementChild.textContent = text
  }
  async stop() {
    const { s } = this.app
    this.stopping = true
    this.pause()
    try {
      await s.changePreferences((prefs) => prefs.transport.delete(key))
      if (this.app.modal?.kind === 'deliveryHelp') this.app.back()
      toast('Delivery sharing stopped.')
    } finally {
      this.stopping = false
      this.changed()
    }
  }
  changed() {
    if (this.lifetime.signal.aborted || this.stopping) return
    const { s, messages } = this.app
    const viewer = active(s)
    if (!viewer) return this.viewer && this.pause()
    if (!same(this.viewer, viewer)) {
      this.pause()
      this.viewer = viewer
      this.next = 0
      this.tag = null
      this.last = null
      this.badge.hidden = false
      this.status('Sharing delivery checks')
      this.lastShared = null
      const expire = () => {
        if (!validViewer(viewer)) return this.pause()
        this.expiry = setTimeout(expire, Math.min(86400000, viewer.until - Date.now()))
      }
      if (viewer.until) expire()
      else {
        this.unstep = onDiagnosticStep((name, result) => this.record(name, result))
      }
    }
    if (document.hidden || navigator.onLine === false || this.running || this.timer) return
    // Changes go out promptly, with a five-second minimum between
    // uploads. Empty mailbox checks do not trigger a report each time.
    const report = snapshot(this.app)
    const version = JSON.stringify({ ...report, at: 0, lastCheck: !!messages.health.lastCheck })
    if (version === this.last && Date.now() < this.heartbeat) return
    this.timer = setTimeout(
      () => {
        this.timer = null
        void this.send(viewer)
      },
      Math.max(100, this.next - Date.now()),
    )
  }
  async send(viewer) {
    const { s } = this.app
    const valid = () =>
      same(viewer, active(s)) &&
      same(viewer, this.viewer) &&
      !document.hidden &&
      !this.lifetime.signal.aborted
    if (!valid() || this.running || navigator.onLine === false) return
    const controller = (this.running = new AbortController())
    const { signal } = controller
    try {
      const report = snapshot(this.app)
      const data = await sealReport(viewer, report)
      const address = await helpAddress(viewer)
      if (!valid() || signal.aborted) return
      if (!this.tag) {
        const head = await exchange('HEAD', address, signal)
        if (!valid() || signal.aborted) return
        this.tag = head.tag
      }
      if (!valid() || signal.aborted) return
      const sent = await exchange('PUT', address, signal, { tag: this.tag, data })
      if (signal.aborted) return
      this.tag = sent.tag
      this.lastShared = Date.now()
      if (this.app.modal?.kind === 'deliveryHelp') this.app.renderModal(true)
      this.last = JSON.stringify({ ...report, at: 0, lastCheck: !!report.lastCheck })
      this.next = Date.now() + 5000
      this.heartbeat = Date.now() + 300000
      clearTimeout(this.renew)
      this.renew = setTimeout(() => this.changed(), 300010)
      this.status('Sharing delivery checks')
    } catch (error) {
      if (signal.aborted) return
      this.tag = null
      this.next = Date.now() + Math.max(15000, error.retry || 0)
      this.status('Delivery checks · Retrying')
    } finally {
      this.running = null
      this.changed()
    }
  }
}

function localChecks(a, m, signal) {
  const report = snapshot(a)
  const preview = h(
    'details',
    {},
    h('summary', {}, 'View local report'),
    h('pre', { class: 'debugReport' }, reportText(report)),
  )
  const read = (text) => {
    if (signal.aborted) return
    const value = text.trim()
    const viewer =
      value.startsWith(location.origin + '/#') &&
      readHelpLink(value.slice(location.origin.length + 1))
    if (!viewer) throw Error('Use a current 302.social diagnostics invitation.')
    m.viewer = viewer
    a.renderModal()
  }
  const scan = div(
    '',
    btn(
      'Scan invitation',
      () =>
        scan.replaceChildren(
          camera(signal, read, () => fine('Camera unavailable. Paste your invitation instead.')),
        ),
      'primary',
      'QrCode',
    ),
  )
  return stack(
    title('Diagnostics'),
    p('Version ' + release + ' · Sharing is off'),
    p(
      !report.delivery
        ? 'Automatic delivery is off.'
        : report.failedChecks || report.failedSends
          ? 'Some messages need another delivery attempt.'
          : report.lastCheck
            ? 'Last checked for messages at ' +
              new Date(report.lastCheck).toLocaleTimeString() +
              '.'
            : 'Waiting for the first message check.',
    ),
    preview,
    canOfferInbox(a.s) && [
      p('To share checks with a helper, scan or paste their invitation. You’ll review it first.'),
      scan,
      form(
        (d) => read(d.get('invitation')),
        label(
          'Invitation link',
          input('invitation', 'https://302.social/…', {
            required: true,
            autocomplete: 'off',
            spellcheck: 'false',
            autocapitalize: 'none',
          }),
        ),
        submit('Review invitation', null, 'secondary'),
      ),
    ],
  )
}

export function deliveryHelp(a, m, signal) {
  const { s } = a
  const current = active(s)
  const viewer = m.viewer ?? current
  if (!viewer) return localChecks(a, m, signal)
  if (!canOfferInbox(s) || !validViewer(viewer))
    return stack(
      title('Delivery checks unavailable'),
      p('Open a current invitation on your unlocked browser profile.'),
    )
  const sharing = same(current, viewer)
  let ready = false
  return stack(
    title(sharing ? 'Sharing delivery checks' : 'Share delivery checks?'),
    !current &&
      p(
        'Only continue if you asked for help. Check all eight words against the ones your helper sent.',
      ),
    !current &&
      comparison(helpCode(viewer), (m.comparison ??= { language: 'english' }), signal, {
        ready: (value) => {
          ready = value
        },
      }),
    sharing &&
      h(
        'small',
        { class: 'lastShared', role: 'status' },
        a.help.lastShared
          ? 'Last shared at ' + new Date(a.help.lastShared).toLocaleTimeString() + '.'
          : 'Waiting for the first report from this tab.',
      ),
    p(
      'Your helper can see this device’s app version, delivery and sync settings, counts of links, devices and messages, and when you opened 302, sent or picked up messages, or had a delivery problem.',
    ),
    !viewer.until &&
      p(
        'Until you stop sharing, your helper also sees the last 128 app actions and errors from the past week, including which screens you opened and when. Sharing resumes each time you unlock this browser.',
      ),
    sharing &&
      h(
        'details',
        {},
        h('summary', {}, 'What’s in my report?'),
        h('pre', { class: 'debugReport' }, reportText(snapshot(a))),
      ),
    fine(
      'No names, message contents, contact list or sign-in access. The service sees your internet address and holds the latest encrypted report for up to seven days. Your helper can keep a copy.',
    ),
    !!viewer.until &&
      fine(
        'Sharing resumes when you unlock this browser. You can stop at any time. Ends ' +
          new Date(viewer.until).toLocaleString() +
          '.',
      ),
    current
      ? [
          !sharing && p('Stop the current session before sharing with another helper.'),
          btn('Stop sharing', () => a.help.stop(), 'secondary danger'),
        ]
      : form(
          async (d) => {
            await s.changePreferences((prefs) => {
              if (
                !d.has('agree') ||
                !ready ||
                signal.aborted ||
                !validViewer(viewer) ||
                !canOfferInbox(s) ||
                active(s)
              )
                throw Error('Review the invitation again.')
              prefs.transport.set(key, { service: inboxURL, viewer })
            })
            if (a.modal === m) a.back()
          },
          check('agree', 'The words match and I trust this helper.', { required: true }),
          submit(viewer.until ? 'Share delivery checks' : 'Share until I stop'),
        ),
    !sharing && btn('Cancel', () => a.back(), 'text'),
  )
}
