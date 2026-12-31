// SPDX-License-Identifier: AGPL-3.0-only
// There is deliberately no free-text logging API. Validate on capture,
// storage read, export and receipt. Never serialize an Error, DOM or session.
export const release = 128
const key = '302-diagnostic-tab-v1'
const limit = 200
export const lifetime = 30 * 60000
const labels = {
  start: 'Recording started',
  stop: 'Recording stopped',
  visit: 'Page opened',
  hide: 'Tab hidden',
  show: 'Tab visible',
  online: 'Browser online',
  offline: 'Browser offline',
  crash: 'App error',
  action: 'Action',
  storage: 'Open local profile',
  welcome: 'New browser',
  gate: 'Unlock screen',
  open: 'Profile opened',
  automatic: 'Reopen saved sign-in',
  lock: 'Lock this tab',
  lockAll: 'Lock all tabs',
  remoteLock: 'Received device lock',
  password: 'Unlock by passphrase',
  createKey: 'Ask provider to save a login',
  registration: 'Check registration',
  biometric: 'Ask provider to verify user',
  assertion: 'Verify signed device response',
  noEncryption: 'Provider did not supply encryption key',
  encryption: 'Provider supplied encryption key',
  localKey: 'Opted into browser key',
  keyCheck: 'Open encrypted profile',
  api: 'Device unlock API',
  builtIn: 'Screen lock detected',
  prf: 'Browser encryption support',
  saveUnlock: 'Save sign-in method',
  testUnlock: 'Test sign-in method',
  unlockSettings: 'Sign-in settings',
  settings: 'Settings',
  devices: 'Devices',
  deviceAccess: 'Sign-in methods',
  addDevice: 'Add device',
  request: 'Create device request',
  scan: 'Read device request',
  grant: 'Approve device',
  sendApproval: 'Send approval',
  receiveApproval: 'Receive approval',
  install: 'Install linked device',
  camera: 'Start scanner',
  sync: 'Device sync',
  live: 'Direct connections',
  contact: 'Direct connection established',
  service: 'Check shared service',
  deliverySettings: 'Message delivery',
  mailUpload: 'Message upload',
  mailCheck: 'Check for messages',
  mailPickup: 'Saved incoming update',
  mailReceipt: 'Delivery confirmed',
  publish: 'Sign and save update',
  link: 'Link up',
  compare: 'Compare words',
  invitePerson: 'Invite a friend',
  openInvitation: 'Review invitation',
  joinService: 'Join group',
  bondCard: 'Shared profile card',
  bondCreate: 'Create profile card',
  petPhoto: 'Pet photo',
  profilePhoto: 'Profile photo',
  photo: 'Prepare image',
  chat: 'Open conversation',
  call: 'Call',
  write: 'Post editor',
  backup: 'Back up',
  restore: 'Restore backup',
  Home: 'Home',
  Network: 'My network',
  Messages: 'Messages',
  Saved: 'Saved',
  Profile: 'Profile',
  Explore: 'Explore',
}
const results = new Set([
  '',
  'begin',
  'ok',
  'failed',
  'yes',
  'no',
  'unknown',
  'off',
  'on',
  'starting',
  'interrupted',
  'NotAllowedError',
  'AbortError',
  'SecurityError',
  'ConstraintError',
  'NotSupportedError',
  'TypeError',
  'DataCloneError',
  'QuotaExceededError',
  'InvalidStateError',
  'OperationError',
  'InvalidAccessError',
  'NetworkError',
  'NotFoundError',
  'NotReadableError',
  'TimeoutError',
  'RangeError',
  'SyntaxError',
  'UnknownError',
])
const browserNames = ['Other', 'Firefox', 'Chrome', 'Safari', 'Edge']
const systems = ['Other', 'Android', 'iOS', 'Linux', 'macOS', 'Windows']
const fields = {
  screen: ['Browser only', 'Locked', 'Original device', 'Linked device'],
  transport: ['Local only', 'Public relay', 'Invitation-only'],
  methods: null,
  browserKeys: null,
  mode: ['On open', 'On switching away', 'Stay signed in'],
  idleMinutes: null,
  savedLogin: ['Off', 'On'],
  live: ['Off', 'On'],
  deviceSync: ['Off', 'On'],
  connected: null,
  pendingSends: null,
  links: null,
  reachable: null,
  posts: null,
  chats: null,
  pets: null,
  devices: null,
  service: ['Online', 'Offline', 'Paused'],
  invitations: ['Unavailable', 'Can invite'],
}
const count = (value, max = 100000000) => Number.isSafeInteger(value) && value >= 0 && value <= max
const eventOK = (row) =>
  Array.isArray(row) &&
  row.length === 3 &&
  count(row[0], lifetime) &&
  typeof row[1] === 'string' &&
  Object.hasOwn(labels, row[1]) &&
  results.has(row[2])
function cleanState(state) {
  const out = {}
  for (const [field, values] of Object.entries(fields)) {
    const n = state?.[field]
    if (count(n, values ? values.length - 1 : undefined)) out[field] = n
  }
  return out
}
export function cleanReport(report) {
  if (
    report?.v !== 1 ||
    !count(report.release, 99999) ||
    !count(report.browser, browserNames.length - 1) ||
    !count(report.major, 9999) ||
    !count(report.os, systems.length - 1) ||
    !count(report.ms, lifetime) ||
    !Array.isArray(report.steps) ||
    report.steps.length > limit ||
    !report.steps.every(eventOK)
  )
    return
  return {
    v: 1,
    release: report.release,
    browser: report.browser,
    major: report.major,
    os: report.os,
    ms: report.ms,
    state: cleanState(report.state),
    steps: report.steps.map(([t, n, r]) => [t, n, r]),
  }
}
function environment() {
  const ua = navigator.userAgent
  const match = /(Firefox|FxiOS|Edg|Chrome|CriOS|Version)\/(\d{1,4})/.exec(ua)
  const browser = match
    ? { Firefox: 1, FxiOS: 1, Chrome: 2, CriOS: 2, Version: 3, Edg: 4 }[match[1]]
    : 0
  const os = /Android/.test(ua)
    ? 1
    : /iPhone|iPad/.test(ua)
      ? 2
      : /Linux/.test(ua)
        ? 3
        : /Macintosh/.test(ua)
          ? 4
          : /Windows/.test(ua)
            ? 5
            : 0
  return { browser, major: match ? Number(match[2]) : 0, os }
}
const elapsed = (t) =>
  Math.floor(t / 60000) +
  ':' +
  String(Math.floor(t / 1000) % 60).padStart(2, '0') +
  '.' +
  String(Math.floor((t % 1000) / 100))
export function formatReport(report) {
  const r = cleanReport(report)
  if (!r) return ''
  const summary = Object.entries(r.state).map(
    ([name, value]) => name + ' · ' + (fields[name]?.[value] ?? value),
  )
  return [
    '302.social ' +
      r.release +
      ' · ' +
      browserNames[r.browser] +
      ' ' +
      (r.major || '') +
      ' · ' +
      systems[r.os],
    ...summary,
    '',
    ...r.steps.map(([ms, k, v]) => elapsed(ms) + '  ' + labels[k] + (v ? ' · ' + v : '')),
  ].join('\n')
}
let session, untilTick, timer
const observers = new Set()
export const subscribeTrace = (fn) => {
  observers.add(fn)
  return () => observers.delete(fn)
}
export const tracing = () => !!session?.running
export const currentTrace = () => session && cleanReport(session.report)
export const endTime = () => session?.until
function changed() {
  try {
    if (session) sessionStorage.setItem(key, JSON.stringify(session))
    else sessionStorage.removeItem(key)
  } catch {}
  for (const fn of observers) {
    try {
      fn()
    } catch {}
  }
}
function expire() {
  if (
    session &&
    (Date.now() < session.start || Date.now() >= session.until || performance.now() >= untilTick)
  ) {
    clearTimeout(timer)
    session = undefined
    changed()
    return true
  }
  return false
}
export const mayShare = () => !expire() && tracing()
function schedule() {
  clearTimeout(timer)
  const remaining = Math.min(lifetime, session.until - Date.now())
  untilTick = performance.now() + remaining
  timer = setTimeout(
    () => {
      if (session && !expire()) schedule()
    },
    Math.max(0, remaining),
  )
}
export function startRecording(until = Date.now() + lifetime) {
  const start = Date.now()
  if (!Number.isSafeInteger(until) || until <= start)
    throw Error('Choose a new troubleshooting session.')
  session = {
    start,
    until: Math.min(start + lifetime, until),
    running: true,
    report: { v: 1, release, ...environment(), ms: 0, state: {}, steps: [] },
  }
  schedule()
  trace('start')
}
export function stopRecording(clear = false) {
  if (tracing()) {
    session.running = false
    session.report.steps.push([session.report.ms, 'stop', ''])
    session.report.steps = session.report.steps.slice(-limit)
  }
  if (clear) {
    clearTimeout(timer)
    session = undefined
  }
  changed()
}
export function restoreRecording() {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw || raw.length > 32000) return
    const { start, until, running, report } = JSON.parse(raw)
    const clean = cleanReport(report)
    if (
      clean &&
      Number.isSafeInteger(start) &&
      Number.isSafeInteger(until) &&
      start <= Date.now() &&
      until > Date.now() &&
      until - start <= lifetime &&
      typeof running === 'boolean'
    ) {
      session = { start, until, running, report: { ...clean, release } }
      schedule()
    } else sessionStorage.removeItem(key)
  } catch {}
}
function time() {
  return Math.max(session.report.ms, Math.floor(Date.now() - session.start))
}
// Separate subscribers never start the lock-screen recorder or get its
// history. Hand over only the same fixed event codes, never an Error object.
const steps = new Set()
export function onDiagnosticStep(listener) {
  steps.add(listener)
  return () => steps.delete(listener)
}
export function validStep(name, result) {
  return typeof name === 'string' && Object.hasOwn(labels, name) && results.has(result)
}
export function trace(name, result = '') {
  const safe = results.has(result) ? result : 'failed'
  if (!validStep(name, safe)) return
  for (const listener of steps) {
    try {
      listener(name, safe)
    } catch {}
  }
  if (!tracing() || expire()) return
  const r = session.report
  r.ms = time()
  r.steps.push([r.ms, name, safe])
  if (r.steps.length > limit) r.steps.shift()
  changed()
}
export function traceFailure(name, error) {
  const code = error?.name
  trace(name, results.has(code) && code?.endsWith('Error') ? code : 'failed')
}
export async function traced(name, fn) {
  trace(name, 'begin')
  try {
    const value = await fn()
    trace(name, 'ok')
    return value
  } catch (error) {
    traceFailure(name, error)
    throw error
  }
}
export function traceState(state) {
  if (!tracing() || expire()) return
  const next = cleanState(state)
  if (JSON.stringify(next) === JSON.stringify(session.report.state)) return
  session.report.state = next
  session.report.ms = time()
  changed()
}
