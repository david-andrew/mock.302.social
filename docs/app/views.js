// SPDX-License-Identifier: AGPL-3.0-only
// Never infer an introduction from a subscription. Only the explicit author's
// own top-level posts can cross into Following or a saved-post view.
import { discussions } from '../protocol/consensus.js'
import { translations } from '../protocol/translations.js'
import { reviewIndex, separatePaths } from '../protocol/review.js'
import { toolbox } from '../protocol/tools.js'
import { circles } from '../protocol/reach.js'
import { directory, findPosts } from './discovery.js'
import { shown } from './visibility.js'
export function view(session) {
  const { net, user, following, prefs } = session
  const paths = net.paths(user)
  const available = (id) => !net.blocked(user, id) && !!session.person(id)
  const linked = (id) => paths.has(id) && available(id)
  const readable = (id) => linked(id) || (following.has(id) && available(id))
  const visible = (e) =>
    !net.removed.has(e.id) &&
    !prefs.hidden.has(e.id) &&
    !prefs.muted.has(e.author) &&
    shown(session, e.author, e.id)
  const posts = []
  const replies = new Map(),
    reactions = new Map()
  for (const e of net.activeEvents()) {
    if (!visible(e)) continue
    if (e.body.type === 'post') {
      if (prefs.cards.has(e.author) && !linked(e.author)) continue
      posts.push(e)
    } else if (e.body.type === 'reply' && linked(e.author) && net.shows(e)) {
      const children = replies.get(e.body.parent) ?? []
      children.push(e)
      replies.set(e.body.parent, children)
    } else if (e.body.type === 'vote' && linked(e.author) && net.shows(e)) {
      const key = e.body.parent
      const votes = reactions.get(key) ?? new Map()
      votes.set(e.author, net.votes.get(e.author + '/' + key) ?? 0)
      reactions.set(key, votes)
    }
  }
  const item = (id) =>
    session.shared?.posts.get(id) ?? session.shared?.replies.get(id) ?? net.events.get(id)
  for (const e of session.shared?.posts.values() ?? [])
    if (visible(e) && linked(e.author)) posts.push(e)
  for (const e of session.shared?.replies.values() ?? []) {
    if (!visible(e) || !linked(e.author)) continue
    const root = session.shared.posts.get(e.access.value.root)
    const parent = item(e.body.parent)
    if (
      !root ||
      !parent?.access ||
      (parent !== root && parent.access.value.root !== root.id) ||
      root.access.members.join() !== e.access.members.join()
    )
      continue
    const children = replies.get(parent.id) ?? []
    children.push(e)
    replies.set(parent.id, children)
  }
  for (const [id, card] of prefs.cards) {
    if (!following.has(id) || !available(id) || linked(id)) continue
    for (const item of card.posts) {
      const original = net.events.get(item.source)
      if (
        original?.author === id &&
        (!visible(original) || net.archived.has(item.source) || net.withdrawn.has(item.source))
      )
        continue
      const e = { ...item, author: id }
      if (visible(e)) posts.push(e)
    }
  }
  posts.sort((a, b) => b.time - a.time || a.id.localeCompare(b.id))
  const score = (id) => Array.from(reactions.get(id)?.values() ?? []).reduce((sum, v) => sum + v, 0)
  const profilePosts = (id) => (available(id) ? posts.filter((e) => e.author === id) : [])
  const children = (parent) => (linked(parent.author) ? (replies.get(parent.id) ?? []) : [])
  function count(parent) {
    const queue = [parent]
    for (const e of queue) queue.push(...children(e))
    return queue.length - 1
  }
  function selected(tab = 'Network') {
    return posts.filter((e) => {
      if (!readable(e.author)) return false
      if (tab === 'Saved' && !session.saved.has(e.id)) return false
      if (tab === 'Following' && !following.has(e.author)) return false
      if (tab === 'Network' && !linked(e.author)) return false
      return true
    })
  }
  function distance(id) {
    if (user === id) return 'You'
    if (!available(id)) return 'Unavailable'
    if (!linked(id)) return 'Outside your network'
    const n = paths.get(id).length - 1
    return n === 1 ? 'Direct link' : n + ' links away'
  }
  let debates, languages, reports, pending, tools, reach, guides
  const paused = new Map()
  return {
    get circles() {
      return (reach ??= circles(net, user))
    },
    get tools() {
      return (tools ??= toolbox(net, user, prefs))
    },
    get reports() {
      return (reports ??= reviewIndex(net, user))
    },
    get pending() {
      if (!pending) {
        pending = new Map()
        for (const [subject, records] of this.reports) {
          const fresh = records.filter((r) => r.author !== user && !prefs.reviewed.has(r.id))
          if (fresh.length) pending.set(subject, fresh)
        }
      }
      return pending
    },
    pause(id) {
      const threshold = prefs.options.get('pauseReports')
      if (!threshold || user === id || !linked(id)) return false
      if (paused.has(id)) return paused.get(id)
      const group = new Map()
      for (const { author, reason } of this.pending.get(id) ?? []) {
        if (!group.has(reason)) group.set(reason, [])
        group.get(reason).push(author)
      }
      const value = [...group.values()].some(
        (people) =>
          people.length >= threshold &&
          separatePaths(net, user, people, { omit: id, limit: threshold }).paths.length >=
            threshold,
      )
      paused.set(id, value)
      return value
    },
    get debates() {
      return (debates ??= discussions(net, user, prefs))
    },
    get languages() {
      return (languages ??= translations(net, user, prefs, this.debates))
    },
    paths,
    item,
    posts,
    available,
    linked,
    readable,
    children,
    count,
    score,
    profilePosts,
    get guides() {
      return (guides ??= directory(this))
    },
    results(tab, query, items = selected(tab)) {
      return findPosts(this, items, query, (id) => session.person(id))
    },
    feed(tab, query = '') {
      return query ? this.results(tab, query).map(({ post }) => post) : selected(tab)
    },
    distance,
  }
}
