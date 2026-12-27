// SPDX-License-Identifier: AGPL-3.0-only
import { mailEnabled } from './message-inbox.js'
import { conversationId, roster } from '../protocol/mail.js'
import { editDraft, requireDraft, draftChoices, draftRows, writingKey } from './drafts.js'

// Saving a signed message is different from delivering it. Without a service
// or direct connections, every type of message needs a separate handoff.
export const manualDelivery = (s) => s.browser && !s.demo && !s.prefs.live && !mailEnabled(s)

// A group is the exact set of profile keys. A name changes only its label.
// A different audience starts with an empty thread and a separate draft.
export function audience(e) {
  if (e?.body.type === 'mail') return e.body.members
  if (e?.body.type === 'dm') return roster([e.author, e.body.to])
}
export function activeThreads(s) {
  const all = new Map()
  if (s.frozen || s.offline || s.closed) return all
  function get(members) {
    if (!members?.includes(s.user)) return
    const id = members.join('.')
    if (!all.has(id) && s.canChat(members)) {
      const others = members.filter((v) => v !== s.user)
      all.set(id, {
        id,
        members,
        others,
        group: others.length > 1,
        items: [],
        draft: s.prefs.drafts.get(id),
        conflict:
          s.prefs.draftBranches.has(id) && draftChoices(draftRows(s.prefs, id, s.user)).length > 1,
      })
    }
    return all.get(id)
  }
  for (const e of s.net.activeEvents()) {
    if (s.shared?.reactionRecords.get(e.id)) continue
    const thread = get(audience(e))
    if (thread) thread.items.push(e)
  }
  for (const id of s.prefs.drafts.keys()) if (!writingKey(id)) get(id.split('.'))
  for (const thread of all.values()) {
    thread.items.sort((a, b) => a.time - b.time || (a.id > b.id ? 1 : -1))
    thread.latest = thread.items.at(-1)
    // Older clients saved a time per conversation. For new arrivals use
    // exact IDs, so late updates and clocks a few minutes apart still count.
    const last = s.prefs.read.get(thread.id) ?? 0
    thread.unread = thread.items.filter(
      (e) => e.author !== s.user && e.time > last && !s.prefs.seenActivity.has(e.id),
    )
  }
  return all
}
export function unreadThreads(s, view, threads) {
  return [...threads.values()].filter(
    (t) => t.unread.length && !t.others.some((id) => s.prefs.muted.has(id) || view.pause(id)),
  )
}
export function unreadLabel(n) {
  return n === 1 ? '1 unread message' : n.toLocaleString() + ' unread messages'
}
export function threadOf(s, members) {
  const key = conversationId(members)
  return activeThreads(s).get(key)
}
export function blankDraft(group = '') {
  return { mode: 'message', subject: '', text: '', reply: null, group }
}
export function hasDraft(draft) {
  return !!(draft.text.trim() || draft.subject.trim() || draft.reply)
}
export function savedDraft(s, key, draft, base, resolve = false) {
  const copy = structuredClone(draft)
  return s.changePreferences((p) => {
    if (!s.canKeepDraft(key.split('.'))) throw Error('This conversation is unavailable.')
    if (resolve) requireDraft(p, key, s.user, base)
    return editDraft(p, key, s.me, hasDraft(copy) ? copy : null, base)
  })
}
export function displayNames(s, others) {
  return others.map((id) => s.person(id).name).join(', ')
}
export async function readLine(s, e) {
  const data = await s.openMessage(e)
  if (!data.reply) return data
  const source = s.net.events.get(data.reply)
  if (
    source &&
    !s.shared?.reactionRecords.get(source.id) &&
    !s.net.archived.has(source.id) &&
    !s.net.withdrawn.has(source.id) &&
    audience(source)?.join('.') === audience(e).join('.')
  )
    return data
  return { ...data, reply: null }
}

// Keep at most one page of decrypted content in the conversation. An anchor
// is a signed ID instead of a mutable index, so late arrivals don't change it.
export const pageSize = 40
export function conversationPage(m, thread) {
  const events = thread?.items ?? []
  if (m.firstNew === undefined) m.firstNew = thread?.unread[0]?.id ?? null
  const first = m.position === undefined && !m.pageEnd && !m.scrollToEnd
  const id = m.target ?? (first ? m.firstNew : null)
  let end =
    m.pageEnd && !m.scrollToEnd ? events.findIndex((e) => e.id === m.pageEnd) + 1 : events.length
  if (!end) end = events.length
  if (id) {
    const i = events.findIndex((e) => e.id === id)
    if (i >= 0 && (i < end - pageSize || i >= end))
      end = Math.min(events.length, Math.max(pageSize, i + pageSize - 4))
  }
  const start = Math.max(0, end - pageSize)
  m.pageEnd = end < events.length ? events[end - 1]?.id : null
  return { visible: events.slice(start, end), start, end }
}
