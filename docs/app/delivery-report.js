// SPDX-License-Identifier: AGPL-3.0-only
// One-way delivery health, independent of both the account and the temporary
// troubleshooting trace. The URL contains only a viewer public key and expiry.
import { sealSignal, openSignal } from '../protocol/live.js'
import { encode, hash, utf } from '../protocol/events.js'
import { fingerprint } from '../protocol/words.js'
import { id, matches } from '../protocol/fields.js'

export const reportLifetime = 30 * 86400000
export const helpPrefix = '#delivery-help='
export const validViewer = (v, now = Date.now()) =>
  matches(v, {
    box: id,
    until: (n) => Number.isSafeInteger(n) && n > now && n <= now + reportLifetime,
  })
export function readHelpLink(fragment) {
  if (!fragment.startsWith(helpPrefix)) return
  const [box, time, ...extra] = fragment.slice(helpPrefix.length).split('.')
  const viewer = { box, until: Number(time) }
  if (!extra.length && /^\d{13}$/.test(time) && validViewer(viewer)) return viewer
}
export const helpAddress = async ({ box, until }) =>
  encode(await hash('302.delivery-report.box.v1\n' + box + '.' + until))
export async function helpCode(viewer) {
  return fingerprint(await hash('302.delivery-report.check.v1\n' + (await helpAddress(viewer))))
}

const counts = [
  'release',
  'links',
  'reachable',
  'devices',
  'inbound',
  'savedHere',
  'sending',
  'waiting',
  'confirmed',
  'failedChecks',
  'failedSends',
  'pickups',
  'receipts',
]
const flags = ['primary', 'delivery', 'deviceSync', 'direct', 'online']
const times = ['at', 'opened', 'lastCheck', 'lastUpload', 'lastPickup', 'lastReceipt', 'lastIssue']
export const reasons = [
  'none',
  'offline',
  'busy',
  'unavailable',
  'changed',
  'invalid',
  'size',
  'storage',
  'incomplete',
  'rejected',
]
const zeroOrTime = (n) => Number.isSafeInteger(n) && n >= 0 && n < 1e13
const shape = {
  ...Object.fromEntries(
    counts.map((key) => [key, (n) => Number.isSafeInteger(n) && n >= 0 && n <= 10000000]),
  ),
  ...Object.fromEntries(flags.map((key) => [key, (b) => typeof b === 'boolean'])),
  ...Object.fromEntries(times.map((key) => [key, zeroOrTime])),
  problem: (value) => reasons.includes(value),
}
export function reportText(report) {
  if (!matches(report, shape)) throw Error('Unexpected delivery report.')
  return [
    '302.social ' + report.release,
    ...times.map((k) => k + ' ' + (report[k] ? new Date(report[k]).toISOString() : '—')),
    ...flags.map((k) => k + ' ' + (report[k] ? 'yes' : 'no')),
    ...counts.slice(1).map((k) => k + ' ' + report[k]),
    'problem ' + report.problem,
  ].join('\n')
}
const purpose = ({ box, until }) => ({ v: 1, purpose: '302.delivery-report', box, until })
export async function sealReport(viewer, report) {
  if (!validViewer(viewer) || !matches(report, shape)) throw Error('Check delivery sharing.')
  return utf(await sealSignal({ slot: viewer.box, box: viewer.box }, report, purpose(viewer)))
}
export async function readReport({ viewer, boxKey }, bytes) {
  if (!validViewer(viewer) || bytes.byteLength > 8192)
    throw Error('Check the viewer and its expiry.')
  const report = await openSignal(
    { id: viewer.box, boxKey },
    new TextDecoder().decode(bytes),
    purpose(viewer),
  )
  reportText(report)
  return report
}
