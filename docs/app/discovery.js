// SPDX-License-Identifier: AGPL-3.0-only
import { matches, string } from '../protocol/fields.js'

// Place names are labels people type. Only merge ordinary spelling variations.
// No coordinates or search terms leave this browser.
export const fold = (s) => s.trim().replace(/\s+/gu, ' ').toLowerCase().normalize('NFC')

export function guideKey(kind, name) {
  if (!['place', 'topic'].includes(kind) || !string(kind === 'place' ? 80 : 40, true)(name))
    return ''
  const label = fold(name)
  if (/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(label)) return ''
  return kind + '.' + label.replaceAll('%', '%25').replaceAll('/', '%2F')
}

export function validGuide(key, value) {
  if (!/^(place|topic)\.[^/\x00-\x1f\x7f]+$/.test(key)) return false
  if (value === null) return true
  return (
    matches(value, { kind: (k) => k === 'place' || k === 'topic', name: string(80, true) }) &&
    key === guideKey(value.kind, value.name)
  )
}

export function directory(view) {
  const groups = new Map()
  for (const post of view.feed()) {
    if (view.pause(post.author)) continue
    for (const kind of ['place', 'topic']) {
      const name = post.body[kind].trim().replace(/\s+/gu, ' ')
      const key = guideKey(kind, name)
      if (!key) continue
      if (!groups.has(key)) groups.set(key, { kind, name, posts: [], authors: new Set() })
      const group = groups.get(key)
      group.posts.push(post)
      group.authors.add(post.author)
    }
  }
  return groups
}

// Walk only the visible tree. A reply behind a removed or muted parent
// cannot turn up on its own in search, even if its author is still linked.
export function findPosts(view, posts, query, person) {
  const q = fold(query)
  const matches = []
  for (const post of posts) {
    const { topic, place, text } = post.body
    if (!q) {
      matches.push({ post })
      continue
    }
    if (view.pause(post.author)) continue
    if (q.startsWith('#')) {
      if (topic && fold(topic).includes(q.slice(1))) matches.push({ post })
      continue
    }
    const found = [text, topic, place, person(post.author).name].some((value) =>
      fold(value).includes(q),
    )
    const queue = [...view.children(post)]
    let reply
    for (const child of queue) {
      if (view.pause(child.author)) continue
      if (fold(child.body.text).includes(q) || fold(person(child.author).name).includes(q)) {
        reply = child
        break
      }
      for (const next of view.children(child)) queue.push(next)
    }
    if (found || reply) matches.push({ post, reply })
  }
  return matches
}

export function replyContext(view, root, target) {
  if (view.pause(root.author)) return null
  const queue = [root]
  for (const parent of queue) {
    for (const reply of view.children(parent)) {
      if (view.pause(reply.author)) continue
      if (reply.id === target) return { reply, parent }
      queue.push(reply)
    }
  }
  return null
}
