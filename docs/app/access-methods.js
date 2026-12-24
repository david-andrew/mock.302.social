// SPDX-License-Identifier: AGPL-3.0-only
import { matches, id, encode } from '../protocol/fields.js'
import { delays, modes } from './session-lock.js'

// Preserve a previously enrolled credential as the first local method.
export const quickMethods = (v) => (v?.passkey ? [v.passkey, ...(v.extraUnlocks ?? [])] : [])
export const maxMethods = 5
export const validLabel = (s) =>
  typeof s === 'string' &&
  s === s.trim() &&
  s.length <= 36 &&
  !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s)
const unlockTarget = (item) =>
  item.label || (item.binding?.attachment === 'cross-platform' ? 'your key' : 'this device')
export const unlockLabel = (item) => 'Unlock with ' + unlockTarget(item)
export function methodKind(method) {
  return method.kind === 'external'
    ? 'Security key or phone'
    : method.kind === 'built-in'
      ? 'Screen lock'
      : 'Quick unlock'
}
export const methodName = (method) => method.label || methodKind(method)
export function availableLabel(methods, label) {
  if (!validLabel(label)) return false
  if (!label) return !methods.length
  const normalized = (text) => text.normalize('NFC').toLowerCase()
  const taken = ['Passphrase', 'Use my passphrase', ...methods.map(unlockTarget)]
  for (const m of methods) if (!m.label) taken.push(methodKind({ kind: providerKind(m) }))
  return !taken.some((name) => normalized(name) === normalized(label))
}
const providerKind = (item) =>
  item.binding?.attachment === 'cross-platform'
    ? 'external'
    : item.binding?.attachment === 'platform'
      ? 'built-in'
      : 'other'
export function addMethod(v, item, label) {
  const methods = quickMethods(v)
  if (methods.length >= maxMethods) throw Error('Remove one way to unlock before adding another.')
  if (!availableLabel(methods, label))
    throw Error('Choose a different short name for this way to unlock.')
  if (methods.some((m) => m.credential === item.credential))
    throw Error('This way to unlock is already saved here.')
  if (label) item.label = label
  // A single-use reference for remote removal. Never reveal a provider's credential ID.
  item.removal = encode(crypto.getRandomValues(new Uint8Array(32)))
  if (!v.passkey) v.passkey = item
  else v.extraUnlocks = [...methods.slice(1), item]
}
export function removeMethod(v, credential) {
  const methods = quickMethods(v)
  const keep = methods.filter((m) => m.credential !== credential)
  if (keep.length === methods.length) throw Error('This way to unlock has already changed.')
  delete v.passkey
  delete v.extraUnlocks
  if (keep.length) v.passkey = keep[0]
  if (keep.length > 1) v.extraUnlocks = keep.slice(1)
}

// This allowlist is the only description sent in an encrypted device update.
// It is advisory. Never copy authentication settings back from a summary.
export function accessSummary(v) {
  const mode = v.sessionMode ?? 'tab'
  return {
    revision: v.unlockRevision ?? 0,
    minutes: v.idleMinutes ?? 0,
    ...(mode !== 'tab' || v.idleMinutes > 60 ? { mode } : {}),
    methods: quickMethods(v).map((item) => ({
      label: item.label || '',
      ...(item.removal ? { removal: item.removal } : {}),
      kind: providerKind(item),
      sync: item.binding?.eligible ?? null,
    })),
  }
}
export function validSummary(v, version = 4) {
  return matches(v, {
    revision: (n) => Number.isSafeInteger(n) && n >= 0,
    minutes: (n) => delays.has(n) && (version >= 6 || n <= 60),
    ...(version >= 6 ? { mode: (value) => modes.has(value) } : {}),
    methods: (rows) =>
      Array.isArray(rows) &&
      rows.length <= maxMethods &&
      rows.every((row) =>
        matches(
          row,
          {
            label: validLabel,
            kind: (k) => ['external', 'built-in', 'other'].includes(k),
            sync: (yes) => yes === null || typeof yes === 'boolean',
          },
          version >= 5 ? { removal: id } : {},
        ),
      ),
  })
}
