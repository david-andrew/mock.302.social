// SPDX-License-Identifier: AGPL-3.0-only
// A multi-value register per roster, post draft or reply target. A row [slot,counter,draft]
// is an edit (null for a deletion). A row [slot,counter] remembers an
// observed edit that a later writer has replaced. Keep one row per slot.
import { canon } from '../protocol/events.js'
import { id, matches, sortedKeys, string } from '../protocol/fields.js'
import { shareNamespace } from '../protocol/sharing.js'
import { audienceRule } from './visibility.js'

// Conversation addresses consist entirely of public keys. These prefixes
// are disjoint from them. The suffix is a random local ID or an exact parent.
export const writingKey = (key) =>
  typeof key === 'string' && /^(post|reply)\./.test(key) && id(key.slice(key.indexOf('.') + 1))
export function validWriting(net, key, value) {
  if (!writingKey(key)) return false
  if (key.startsWith('post.'))
    return (
      value === null ||
      matches(
        value,
        {
          text: string(4000),
          topic: string(40),
          place: string(80),
          alt: string(200),
          photo: (value) => typeof value === 'boolean',
        },
        {
          audience: (v) => audienceRule(v) || (Array.isArray(v) && !v.length),
          slots: (v) => sortedKeys(v, 0, 72, (k) => k),
        },
      )
    )
  const parent = net.events.get(key.slice(6))
  return (
    (['post', 'reply'].includes(parent?.body.type) ||
      (parent?.body.type === 'app' && parent.body.namespace === shareNamespace)) &&
    (value === null || matches(value, { text: string(2000) }))
  )
}

const name = (key) => 'drafts/' + key
const bySlot = (a, b) => (a[0] < b[0] ? -1 : a[0] === b[0] ? 0 : 1)
const active = (row) => row.length === 3
export function draftRows(prefs, key, owner) {
  const [number, who] = prefs.versions.get(name(key)) ?? (prefs.drafts.has(key) ? [0, owner] : [])
  if (who === undefined) return []
  return [
    [who, number, prefs.drafts.get(key) ?? null],
    ...(prefs.draftBranches.get(key) ?? []),
  ].sort(bySlot)
}
export function draftStamp(rows) {
  return JSON.stringify(rows.map((row) => [row[0], row[1], active(row)]))
}
export function draftChoices(rows) {
  const byValue = new Map()
  for (const row of rows) if (active(row)) byValue.set(canon(row[2]), row)
  return [...byValue.values()]
}
function mergeRows(left, right) {
  const seen = new Map(left.map((row) => [row[0], row]))
  for (const row of right) {
    const prev = seen.get(row[0])
    if (!prev || prev[1] < row[1] || (prev[1] === row[1] && !active(row))) seen.set(row[0], row)
    else if (prev[1] === row[1] && active(prev) && canon(prev[2]) !== canon(row[2]))
      throw Error(
        'Two different drafts have the same device revision. Check the original device before syncing again.',
      )
  }
  const rows = [...seen.values()].sort(bySlot)
  if (!rows.some(active)) throw Error('This private update has inconsistent draft history.')
  return rows
}
function store(prefs, key, rows) {
  // The preview is deterministic. Prefer an edit over a deletion so a
  // conflict stays discoverable even when a conversation has no messages.
  const current = rows
    .filter(active)
    .sort((a, b) => Number(!!b[2]) - Number(!!a[2]) || b[1] - a[1] || bySlot(b, a))[0]
  const [who, n, value] = current
  if (value === null) prefs.drafts.delete(key)
  else prefs.drafts.set(key, value)
  prefs.versions.set(name(key), [n, who])
  if (rows.length === 1) prefs.draftBranches.delete(key)
  else
    prefs.draftBranches.set(
      key,
      rows.filter((r) => r !== current),
    )
}
export function mergeDraft(prefs, key, owner, incoming) {
  const before = draftRows(prefs, key, owner)
  const after = mergeRows(before, incoming)
  if (draftStamp(before) === draftStamp(after)) return false
  store(prefs, key, after)
  return true
}

export function requireDraft(prefs, key, owner, expected) {
  const current = draftRows(prefs, key, owner)
  if (draftStamp(current) !== draftStamp(expected))
    throw Error('Your draft changed. Review the latest version before continuing.')
}
export function editDraft(
  prefs,
  key,
  me,
  value,
  base = draftRows(prefs, key, me.id),
  current = draftRows(prefs, key, me.id),
) {
  const slot = me.grant ?? me.id
  const prior = base.find((row) => row[0] === slot)
  const local = current.find((row) => row[0] === slot)
  if (local && (!prior || local[1] !== prior[1]))
    throw Error(
      'This draft also changed in another tab. Copy your words before reopening the conversation.',
    )
  // Only consume edits the writer actually saw. A new edit from a
  // different device arriving during the save window must survive.
  const n = base.reduce((max, row) => Math.max(row[1], max), 0) + 1
  if (n > 1e12) throw Error('This draft has reached its revision limit.')
  const next = base.filter((row) => row[0] !== slot).map((row) => row.slice(0, 2))
  next.push([slot, n, value])
  const merged = mergeRows(current, next)
  store(prefs, key, merged)
  return next.sort(bySlot)
}

export function privateStamp(prefs) {
  return JSON.stringify([
    [...prefs.versions],
    [...prefs.draftBranches].map(([id, rows]) => [id, draftStamp(rows)]),
  ])
}
