// SPDX-License-Identifier: AGPL-3.0-only
import { conversationId, roster } from '../protocol/mail.js'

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
      })
    }
    return all.get(id)
  }
  for (const e of s.net.activeEvents()) {
    const thread = get(audience(e))
    if (thread) thread.items.push(e)
  }
  for (const id of s.prefs.drafts.keys()) get(id.split('.'))
  for (const thread of all.values()) {
    thread.items.sort((a, b) => a.time - b.time || (a.id > b.id ? 1 : -1))
    thread.latest = thread.items.at(-1)
    thread.unread = thread.items.some(
      (e) => e.author !== s.user && e.time > (s.prefs.read.get(thread.id) ?? 0),
    )
  }
  return all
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
export function savedDraft(s, key, draft) {
  const copy = structuredClone(draft)
  return s.changePreferences((p) => {
    if (hasDraft(copy)) p.drafts.set(key, copy)
    else p.drafts.delete(key)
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
    !s.net.archived.has(source.id) &&
    !s.net.withdrawn.has(source.id) &&
    audience(source)?.join('.') === audience(e).join('.')
  )
    return data
  return { ...data, reply: null }
}
