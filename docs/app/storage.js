// SPDX-License-Identifier: AGPL-3.0-only

import { maxBatch, maxBundleBytes, utf } from '../protocol/codec.js'
import { h, div, stack, btn, fine, strong, title, sub, p, note, warn, link } from './dom.js'

// AES-GCM uses a 16-byte tag. The history is unpadded base64url. This is
// the exact size checked in snapshot(), before encryption and browser overhead.
export function usage(s) {
  const length = s.vault?.history?.data?.length ?? 0
  const bytes =
    s.vault?.history?.format === 2
      ? s.vault.history.bytes
      : Math.max(0, Math.floor((length * 3) / 4) - 16)
  const records = s.net.events.size
  return {
    bytes,
    records,
    near: bytes >= maxBundleBytes * 0.8 || records >= maxBatch * 0.8,
    full: bytes >= maxBundleBytes || records >= maxBatch,
  }
}

export const size = (n) =>
  n < 1024
    ? n + ' B'
    : n < 1048576
      ? (n / 1024).toFixed(1) + ' KiB'
      : (n / 1048576).toFixed(2).replace(/\.00$/, '') + ' MiB'

export function relayUsage(s) {
  const space = s.restricted && !s.offline && s.serviceAccess?.space
  if (!space) return
  const ratio = Math.max(space.bytes / space.byteLimit, space.records / space.recordLimit)
  return { ...space, near: ratio >= 0.8, full: ratio >= 1 }
}

export function capacityNotice(a) {
  if (a.s.demo) return null
  const shared = !a.s.serviceAccess?.service && relayUsage(a.s)
  const { near, full } = usage(a.s)
  if (!near && !shared?.near) return null
  const label = shared?.near
    ? shared.full
      ? 'Shared history has reached its limit. '
      : 'Shared history is almost full. '
    : full
      ? 'A pilot limit has been reached. '
      : 'Approaching a pilot limit. '
  return div(
    'warning',
    strong(label),
    shared?.near && 'Contact the organizer. ',
    'Keep a current backup. ',
    btn('Review storage', () => a.show('storage'), 'text'),
  )
}

// Never infer a successful backup from a click on Download. This reminder
// lives in the encrypted profile, is ignored on restore and never syncs.
export function backupStatus(s) {
  const remembered = s.prefs.backupCheck
  const time = remembered.get('time')
  if (!Number.isSafeInteger(time) || time <= 0 || time > 8640000000000000) return null
  const reason =
    remembered.get('salt') !== s.vault.password.salt
      ? 'Your passphrase changed.'
      : remembered.get('head') !== s.signingHead
        ? 'This device has signed more changes.'
        : remembered.get('tip') !== s.net.tip
          ? 'Your network history changed.'
          : remembered.get('changed')
            ? 'Your private data changed.'
            : ''
  return { time, reason }
}

export function backupNote(s) {
  const status = backupStatus(s)
  if (!status) return fine('No backup check remembered on this device.')
  return div(
    'notice',
    strong('Backup checked ' + new Date(status.time).toLocaleDateString() + '. '),
    status.reason
      ? status.reason + ' Save a fresh copy.'
      : 'No changes detected here since that check.',
  )
}

export function rememberBackup(s, result) {
  return s.changePreferences((prefs) => {
    if (
      !result.current ||
      s.frozen ||
      result.iv !== s.vault.history.iv ||
      result.salt !== s.vault.password.salt
    )
      throw Error('This device changed. Check the file again.')
    prefs.backupCheck = new Map([
      ['time', Date.now()],
      ['iv', result.iv],
      ['head', s.signingHead],
      ['tip', s.net.tip],
      ['salt', result.salt],
    ])
  })
}

function persistence(signal) {
  const box = div('stack')
  const manager = navigator.storage
  const missing = () =>
    box.replaceChildren(
      fine('This browser didn’t confirm persistent storage. Keep a separate backup.'),
    )
  const show = (persisted, requested = false) => {
    if (signal.aborted) return
    if (persisted)
      box.replaceChildren(
        note(
          'Persistent storage is on for this site. Clearing site data will still remove this copy.',
        ),
      )
    else if (requested || !manager?.persist) missing()
    else
      box.replaceChildren(
        p(
          'Your browser may clear site data when space runs low. You can ask it to keep this site’s data.',
        ),
        btn(
          'Ask browser to keep data',
          async () => {
            try {
              show(await manager.persist(), true)
            } catch {
              if (!signal.aborted) missing()
            }
          },
          'secondary',
          'HardDrive',
        ),
      )
  }
  if (!manager?.persisted) missing()
  else
    void manager
      .persisted()
      .then((value) => show(value))
      .catch(() => {
        if (!signal.aborted) missing()
      })
  return box
}

function measure(name, used, limit, format) {
  const text = format(used) + ' of ' + format(limit)
  return div(
    'storageMeasure',
    div('row', strong(name), fine(text)),
    h(
      'meter',
      {
        min: 0,
        max: limit,
        low: limit * 0.8,
        high: limit * 0.95,
        optimum: 0,
        value: Math.min(used, limit),
        'aria-label': name,
        'aria-valuetext': text,
      },
      text,
    ),
  )
}
export function storage(a, m, signal) {
  const { s } = a
  const { bytes, records, near, full } = usage(s)
  const shared = relayUsage(s)
  const data = (field) => {
    const values = s.prefs[field]
    return values.size ? size(utf(JSON.stringify([...values])).length) : 'None'
  }
  const count = (n) => n.toLocaleString()
  return stack(
    title('Storage and backups'),
    backupNote(s),
    div(
      'row wrapRow',
      btn('Back up profile', () => a.show('backup'), 'primary', 'Download'),
      btn('Check a backup file', () => a.show('checkBackup'), 'secondary', 'ShieldCheck'),
    ),
    s.restricted &&
      stack(
        sub('Shared with everyone on this service'),
        s.serviceAccess?.service &&
          btn('Service status', () => a.show('serviceStatus'), 'text', 'Radio'),
        shared
          ? stack(
              measure('Shared history', shared.bytes, shared.byteLimit, size),
              measure('Shared records', shared.records, shared.recordLimit, count),
              s.fileStorage &&
                measure('Temporary files', s.fileStorage.bytes, s.fileStorage.byteLimit, size),
              s.fileStorage &&
                fine(
                  'The service offers up to ' +
                    s.fileStorage.days +
                    (s.fileStorage.days === 1 ? ' day' : ' days') +
                    ' for new files. Profile backups keep captions and descriptions. Save a separate copy of files you need.',
                ),
              shared.near &&
                warn(
                  shared.full
                    ? 'The service reports no room for new conversations or posts. Keep your draft and contact the organizer.'
                    : 'At least 80% full. Ask the organizer about space before sending large updates.',
                ),
              fine(
                'Your service reports these estimates at each update. It may reserve extra space for unlinking and device removal. Removing a post keeps its signed record.',
              ),
            )
          : fine('No current estimate from this service.'),
      ),
    sub('Local pilot limits'),
    measure('Local profile', bytes, maxBundleBytes, size),
    measure('Signed records', records, maxBatch, count),
    near &&
      warn(
        full
          ? 'At least one limit has been reached. New saves or complete updates may fail. Back up now.'
          : 'One of these limits is at least 80% full. Save a fresh backup before accepting a large update.',
      ),
    fine(
      'The local limit counts history and private data before encryption. A complete exchange can carry up to 25,000 signed records and 24 MiB including its envelope. Browser storage limits are separate.',
    ),
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'What takes up space?'),
      stack(
        p('Saved writer pages · ', strong(data('cards'))),
        p('Unsent drafts · ', strong(data('drafts'))),
        s.prefs.draftBranches.size > 0 &&
          p('Draft versions and sync history · ', strong(data('draftBranches'))),
        p('Older messages and restricted items · ', strong(data('historyKeys'))),
        p('Recent exchanges · ', strong(data('exchangeHints'))),
        s.prefs.exchangeHints.size > 0 &&
          btn(
            'Clear exchange hints',
            () => s.changePreferences((prefs) => prefs.exchangeHints.clear()),
            'text',
          ),
        fine(
          'Exchange hints help make smaller encrypted files. Clearing them keeps your messages and may make the next file larger.',
        ),
        fine(
          'These are approximate sizes. You can unfollow a writer or clear an unwanted draft. Those changes sync to paired devices. Removing a post keeps its signed record.',
        ),
      ),
    ),
    sub('On this device'),
    persistence(signal),
    fine(
      'A lost device or cleared browser can still cost you the profile. Keep an encrypted backup somewhere else.',
    ),
    link('guide.html#storage', 'How storage works'),
  )
}
