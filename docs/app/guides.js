// SPDX-License-Identifier: AGPL-3.0-only
import { pausedUntil } from './visibility.js'
import {
  h,
  div,
  stack,
  row,
  title,
  sub,
  btn,
  icon,
  input,
  strong,
  fine,
  empty,
  p,
  age,
  face,
} from './dom.js'
import { fold, guideKey, snippet } from './discovery.js'
import { translationMatches } from './translations.js'

const symbol = (kind) => (kind === 'topic' ? 'Hash' : 'MapPin')
const count = (n, label) => n + ' ' + label + (n === 1 ? '' : 's')
const nameFor = ({ kind, name }) => (kind === 'place' ? 'Place' : 'Topic') + ' · ' + name

export function openGuide(a, kind, name) {
  const key = guideKey(kind, name)
  if (!key) return
  a.show('guide', { key, item: { kind, name } })
}

function labelButton(a, item) {
  const { kind, name } = item
  return btn(name, () => openGuide(a, kind, name), 'guideTag', symbol(kind), {
    'aria-label': nameFor(item),
  })
}

export function savedGuides(a) {
  const saved = [...a.s.prefs.guides.values()].sort((x, y) => x.name.localeCompare(y.name))
  return div(
    'panel stack savedGuides',
    row(
      sub('Topics and places'),
      btn(
        saved.length > 6 ? 'All saved' : 'Browse',
        () => a.show('allGuides', { tab: saved.length > 6 ? 'Saved' : 'Places' }),
        'text push',
        'Compass',
      ),
    ),
    saved.length
      ? div(
          'row wrapRow',
          saved.slice(0, 6).map((item) => labelButton(a, item)),
        )
      : fine('Open a place or topic on a post to save it here. Only you can see what you save.'),
  )
}

function matchesGuide({ kind, name }, q) {
  return q.startsWith('#')
    ? kind === 'topic' && fold(name).includes(q.slice(1))
    : fold(name).includes(q)
}

export function findGuides(a, query) {
  const q = fold(query)
  const matches = [...a.v.guides.values()].filter((item) => matchesGuide(item, q))
  if (!matches.length) return null
  matches.sort((x, y) => y.posts.length - x.posts.length)
  return div(
    'panel stack savedGuides',
    sub('Topics and places'),
    div(
      'row wrapRow',
      matches.slice(0, 5).map((item) => labelButton(a, item)),
    ),
  )
}

function filterBox(m, prompt, render) {
  return div(
    'search',
    icon('Search'),
    input('guideSearch', prompt, {
      'aria-label': prompt,
      type: 'search',
      value: m.query ?? '',
      oninput: (e) => {
        m.query = e.target.value
        m.page = 0
        render()
      },
    }),
  )
}

function slice(m, items, draw, render) {
  const size = 6
  const page = (m.page = Math.min(Math.max(0, Math.ceil(items.length / size) - 1), m.page ?? 0))
  const move = (by) => {
    m.page += by
    render(true)
  }
  return [
    items.slice(page * size, (page + 1) * size).map(draw),
    items.length > size &&
      div(
        'pager',
        page > 0 && btn('Previous', () => move(-1), 'secondary compact', 'ChevronLeft'),
        fine(page + 1 + ' / ' + Math.ceil(items.length / size)),
        (page + 1) * size < items.length &&
          btn('Next', () => move(1), 'secondary compact', 'ChevronRight'),
      ),
  ]
}

function putResults(node, content, focus) {
  node.replaceChildren(content)
  if (focus) {
    node.focus({ preventScroll: true })
    node.scrollIntoView({ block: 'start' })
  }
}

function guideRow(a, key, item) {
  const n = a.v.guides.get(key)?.posts.length ?? 0
  return btn(
    [
      h('span', null, item.name),
      a.s.prefs.guides.has(key) && icon('Bookmark'),
      fine(count(n, 'post')),
      icon('ChevronRight'),
    ],
    () => openGuide(a, item.kind, item.name),
    'guideRow',
    symbol(item.kind),
    { 'aria-label': nameFor(item) },
  )
}

// A short index, with the complete paged directory one tap away.
export function browseGuides(a) {
  if (!a.v.guides.size)
    return empty(
      'Compass',
      'No topics or places yet',
      'Add a topic or place to a post so its readers can find it here.',
      !a.s.frozen && btn('Write a post', () => a.show('write'), 'secondary', 'Pencil'),
    )
  const entries = [...a.v.guides].sort(
    ([, x], [, y]) => y.posts.length - x.posts.length || x.name.localeCompare(y.name),
  )
  const results = div('guideResults stack')
  const query = input('browse', 'Find a topic or place', {
    type: 'search',
    'aria-label': 'Find a topic or place',
    value: a.exploreQuery ?? '',
  })
  function draw() {
    a.exploreQuery = query.value
    const term = fold(query.value)
    results.replaceChildren()
    for (const [kind, tab] of [
      ['topic', 'Topics'],
      ['place', 'Places'],
    ]) {
      const matches = entries.filter(([, item]) => item.kind === kind && matchesGuide(item, term))
      if (!matches.length) continue
      results.append(
        h(
          'section',
          { class: 'browseIndex' },
          row(
            title(tab),
            matches.length > 4 &&
              btn(
                'See all ' + matches.length + ' ' + tab.toLowerCase(),
                () => a.show('allGuides', { tab, query: query.value }),
                'text push',
              ),
          ),
          matches.slice(0, 4).map(([key, item]) => guideRow(a, key, item)),
        ),
      )
    }
    if (!results.childElementCount)
      results.append(
        h('small', { role: 'status' }, 'No matching topics or places. Try another name.'),
      )
  }
  query.oninput = draw
  draw()
  return stack(
    div('search', icon('Search'), query),
    fine('From posts you can read in your network.'),
    results,
  )
}

export function allGuides(a, m) {
  m.tab ??= 'Places'
  const results = h('div', { class: 'guideResults', tabindex: -1 })
  const render = (focus) => {
    const q = fold(m.query || '')
    const saved = a.s.prefs.guides
    const items = [...(m.tab === 'Saved' ? saved : a.v.guides).entries()]
      .filter(
        ([, item]) =>
          (m.tab === 'Saved' || item.kind === (m.tab === 'Places' ? 'place' : 'topic')) &&
          matchesGuide(item, q),
      )
      .map(([key, item]) => ({ item, key, n: a.v.guides.get(key)?.posts.length ?? 0 }))
      .sort((x, y) => y.n - x.n || x.item.name.localeCompare(y.item.name))
    putResults(
      results,
      stack(
        h(
          'small',
          { role: 'status' },
          items.length
            ? count(items.length, 'result')
            : q
              ? 'No matches here. Try another spelling.'
              : m.tab === 'Saved'
                ? 'Save a topic or place to find it here.'
                : 'These appear as people in your network post.',
        ),
        slice(m, items, ({ item, key }) => guideRow(a, key, item), render),
      ),
      focus,
    )
  }
  render()
  return div(
    'stack guides',
    title('Topics and places'),
    fine('From people in your network. Place names come from their posts.'),
    div(
      'tabs',
      ['Places', 'Topics', 'Saved'].map((tab) =>
        btn(
          tab,
          () => {
            m.tab = tab
            m.page = 0
            a.renderModal(true)
            a.dialog.querySelector('.guides .selected')?.focus({ preventScroll: true })
          },
          m.tab === tab ? 'selected' : '',
          null,
          { 'aria-pressed': String(m.tab === tab) },
        ),
      ),
    ),
    filterBox(m, 'Filter by name', render),
    results,
  )
}

export function replyMatch(a, post, reply, query) {
  return btn(
    [
      row(
        icon('CornerDownRight'),
        strong(a.s.person(reply.author).name),
        fine(' · ' + age(reply.time)),
      ),
      h('span', null, snippet(reply.body.text, query)),
      h('span', { class: 'text' }, 'Show matching reply', icon('ArrowRight')),
    ],
    () => a.show('post', { id: post.id, focus: reply.id }),
    'replyMatch',
    null,
    { 'aria-label': 'Show matching reply' },
  )
}

function summary(a, { post, reply, versions }, query) {
  const n = a.v.count(post)
  return h(
    'article',
    { class: 'guidePost' },
    btn(
      [
        row(
          face(a.s, post.author, 28),
          strong(a.s.person(post.author).name),
          fine(' · ' + age(post.time)),
        ),
        h('span', null, snippet(post.body.text, query, 320)),
        row(
          fine(
            [post.body.place, post.body.topic ? '#' + post.body.topic : '']
              .filter(Boolean)
              .join(' · '),
          ),
          h(
            'span',
            { class: 'text push' },
            n ? n + (n === 1 ? ' reply' : ' replies') : 'Open',
            icon('ChevronRight'),
          ),
        ),
      ],
      () => a.show('post', { id: post.id }),
      'guideSummary',
    ),
    reply && replyMatch(a, post, reply, query),
    translationMatches(a, versions, query),
  )
}

export function guide(a, m) {
  const { key } = m
  const saved = a.s.prefs.guides.has(key)
  const group = a.v.guides.get(key)
  const { kind, name } = group ?? m.item
  const posts = group?.posts ?? []
  const results = h('div', { class: 'guideResults', tabindex: -1 })
  const render = (focus) => {
    const query = m.query || ''
    const matches = a.v.results('Network', query, posts)
    putResults(
      results,
      stack(
        !!query &&
          h(
            'small',
            { role: 'status' },
            matches.length
              ? count(matches.length, 'matching post')
              : 'No matches. Try a different word.',
          ),
        slice(m, matches, (entry) => summary(a, entry, query), render),
      ),
      focus,
    )
  }
  render()
  const save = async () => {
    await a.s.changePreferences((prefs) => {
      if (saved) prefs.guides.delete(key)
      else prefs.guides.set(key, { kind, name })
    })
    a.dialog.querySelector('.saveGuide')?.focus({ preventScroll: true })
  }
  return div(
    'stack guides',
    h('h2', null, icon(symbol(kind)), ' ', name),
    fine(
      count(posts.length, 'post') +
        ' · ' +
        count(group?.authors.size ?? 0, 'writer') +
        ' in your network',
    ),
    div(
      'row wrapRow',
      btn(
        saved ? 'Remove from Saved' : kind === 'place' ? 'Save place' : 'Save topic',
        save,
        'secondary compact saveGuide',
        saved ? 'Check' : 'Bookmark',
        { 'aria-pressed': String(saved) },
      ),
      btn(
        kind === 'place' ? 'Share a tip' : 'Write a post',
        () =>
          a.show('write', {
            [kind + 'Name']: name,
            returnToGuide: true,
            privateGuide: !posts.some((e) => !e.access && !pausedUntil(a.s, e.id)),
          }),
        'text',
        'PenLine',
      ),
    ),
    saved && fine('Only you can see this in Saved.'),
    posts.length
      ? [filterBox(m, 'Search posts, replies and translations', render), results]
      : p('There are no current posts here. Saved names stay on your list until you remove them.'),
  )
}
