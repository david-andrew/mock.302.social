// SPDX-License-Identifier: AGPL-3.0-only
import { h, div, row, btn, fine, p, age, face, strong, sub, title, icon } from './dom.js'
import { activeThreads } from './conversations.js'
import { languageName } from './translations.js'
import { due } from './reviews.js'

// Freeze membership only. The reader must always apply the latest visibility,
// blocking and removal policy. Never keep old renderable content for a page.
export function readingWindow(previous, rows, key = (item) => item.id) {
  if (previous?.size) {
    const kept = rows.filter((row) => previous.has(key(row)))
    if (kept.length)
      return {
        ids: new Set(kept.map(key)),
        items: kept,
        waiting: rows.length - kept.length,
      }
  }
  return { ids: new Set(rows.map(key)), items: rows, waiting: 0 }
}

export function catchUpButton(a, waiting) {
  return btn(
    [icon('Inbox'), h('span', null, 'Catch up'), waiting > 0 && fine(' · ' + waiting + ' new')],
    () => a.show('activity'),
    'catchUp',
    null,
    {
      'aria-label': 'Catch up',
      title: waiting ? 'New posts are ready when you are' : 'Replies, translations and check-ins',
    },
  )
}

const shorten = (text) => {
  const letters = Array.from(text)
  return letters.length > 160 ? letters.slice(0, 159).join('') + '…' : text
}

// No e-mail, push, popularity counters or saved snippets. Rebuild from
// currently visible signed records when the reader chooses to catch up.
export function activityItems(s, v) {
  const mine = s.user,
    prefs = s.prefs,
    rows = []
  const available = (e) =>
    e && e.author !== mine && v.linked(e.author) && !v.pause(e.author) && !prefs.muted.has(e.author)
  const put = (item, label, text, kind, fields) => {
    if (available(item))
      rows.push({ id: item.id, author: item.author, time: item.time, label, text, kind, fields })
  }
  for (const root of v.feed()) {
    if (v.pause(root.author)) continue
    const watch = prefs.watching.has(root.id)
    const queue = [root]
    for (const parent of queue) {
      for (const reply of v.children(parent)) {
        if (v.pause(reply.author)) continue
        queue.push(reply)
        const own = parent.author === mine
        if (!watch && !own) continue
        put(
          reply,
          own
            ? parent === root
              ? 'replied to your post'
              : 'replied to you'
            : 'replied in a conversation you follow',
          reply.body.text,
          'post',
          { id: root.id, focus: reply.id, fromActivity: true },
        )
      }
    }
  }
  const { points } = v.debates
  for (const point of points.values()) {
    if (point.withdrawn || point.subject) continue
    const { type, target, text } = point.value
    const parent = points.get(point.parent)
    if (parent && parent.author === mine && !parent.withdrawn)
      put(point, 'responded to your argument', text, 'debate', { id: point.id })
    if (type === 'claim' && target && v.languages.originals.get(target)?.author === mine)
      put(point, 'opened a claim on your post or reply', text, 'debate', { id: point.id })
  }
  for (const languages of v.languages.index.values())
    for (const group of languages.values()) {
      const { source, language, choices, requesters, versions } = group
      if (v.pause(source.author)) continue
      const own = source.author === mine
      if (!own && !requesters.has(mine)) continue
      const lang = languageName(language)
      if (own)
        for (const id of requesters) {
          put(choices.get(id), 'requested a translation into ' + lang, source.text, 'translate', {
            id: source.id,
            language,
          })
        }
      for (const version of versions) {
        put(
          version,
          own
            ? 'translated your words into ' + lang
            : 'shared a translation you requested in ' + lang,
          version.value.text,
          'translate',
          { id: source.id, language },
        )
      }
    }
  return rows.sort((a, b) => b.time - a.time || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1))
}

export function watchDiscussion(a, root) {
  const watching = a.s.prefs.watching.has(root.id)
  return btn(
    watching ? 'Following replies' : 'Follow replies',
    () => a.s.toggle('watching', root.id),
    'text watchDiscussion',
    watching ? 'Check' : 'Plus',
    {
      'aria-pressed': String(watching),
      title: 'Include this conversation in Catch up. Only you can see this choice.',
    },
  )
}

const count = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
function open(a, item) {
  return btn(
    [
      row(face(a.s, item.author, 30), strong(a.s.person(item.author).name), fine(age(item.time))),
      h('span', null, item.label),
      h('span', { class: 'excerpt' }, shorten(item.text)),
      h(
        'span',
        { class: 'text' },
        item.kind === 'translate'
          ? 'View translation'
          : item.kind === 'debate'
            ? 'Open discussion'
            : 'Open reply',
        icon('ChevronRight'),
      ),
    ],
    () => a.show(item.kind, item.fields),
    'activityCard',
  )
}

export function activity(a, m) {
  const { s, v } = a
  const all = activityItems(s, v)
  const seen = s.prefs.seenActivity
  const rows = all.filter((item) => seen.has(item.id) === !!m.earlier)
  const held = readingWindow(m.ids, rows)
  m.ids = held.ids
  const size = 6
  const pages = Math.ceil(held.items.length / size)
  const page = (m.page = Math.min(m.page ?? 0, Math.max(0, pages - 1)))
  const slice = held.items.slice(page * size, (page + 1) * size)
  const refresh = (earlier = m.earlier) => {
    m.earlier = earlier
    m.page = 0
    m.ids = null
    a.renderModal()
  }
  const step = (by) => {
    m.page += by
    a.renderModal()
  }
  const change = () =>
    s.changePreferences((prefs) => {
      for (const item of slice) {
        if (m.earlier) prefs.seenActivity.delete(item.id)
        else prefs.seenActivity.add(item.id)
      }
    })
  const unread = [...activeThreads(s).values()].filter(
    (t) => t.unread && !t.others.some((id) => s.prefs.muted.has(id) || v.pause(id)),
  ).length
  const checks = [...(s.net.edges.get(a.me) ?? [])].filter(
    (id) => v.linked(id) && due(a, id),
  ).length
  const reports = v.pending.size
  return div(
    'stack activity',
    title('Catch up'),
    p(
      'Replies to you, conversations you follow and translation updates. Only you can see what you’ve marked as seen.',
    ),
    a.waitingPosts > 0 &&
      btn(
        'Show ' + count(a.waitingPosts, 'new post'),
        () => a.go('Home', a.tab),
        'secondary',
        'RefreshCw',
      ),
    unread > 0 &&
      btn(count(unread, 'unread conversation'), () => a.go('Messages'), 'text', 'MessageCircle'),
    checks + reports > 0 &&
      btn(
        [
          checks && count(checks, 'link') + ' to check',
          reports && count(reports, 'profile') + ' with new reports',
        ]
          .filter(Boolean)
          .join(' · '),
        () => a.show('reviews'),
        'text',
        'ShieldCheck',
      ),
    div(
      'tabs',
      [false, true].map((earlier) =>
        btn(
          earlier ? 'Seen' : 'New',
          () => refresh(earlier),
          !!m.earlier === earlier ? 'selected' : '',
          null,
          { 'aria-pressed': String(!!m.earlier === earlier) },
        ),
      ),
    ),
    held.waiting > 0 && btn('Show new activity', () => refresh(), 'text', 'RefreshCw'),
    slice.length
      ? [
          btn(
            m.earlier ? 'Move this page to New' : 'Mark this page as seen',
            change,
            'text',
            m.earlier ? 'Undo2' : 'CheckCheck',
          ),
          slice.map((item) => open(a, item)),
          pages > 1 &&
            div(
              'pager',
              page > 0 && btn('Previous', () => step(-1), 'secondary compact', 'ChevronLeft'),
              fine(page + 1 + ' / ' + pages),
              page + 1 < pages && btn('Next', () => step(1), 'secondary compact', 'ChevronRight'),
            ),
          page + 1 === pages && fine('That’s everything on this list.'),
        ]
      : [
          sub(m.earlier ? 'Nothing marked as seen' : 'You’re caught up.'),
          !m.earlier &&
            fine(
              'Choose Follow replies in a discussion to find its replies here. No alerts or emails.',
            ),
        ],
  )
}
