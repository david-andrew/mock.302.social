// SPDX-License-Identifier: AGPL-3.0-only
import { h, div, row, stack, p, btn, input, icon, title, empty, fine, link } from './dom.js'
import { claimCard } from './consensus.js'
import { requests, translationMatches } from './translations.js'
import { fold, matchingVersions } from './discovery.js'
import { toolDirectory } from './tools.js'

export function explore(a) {
  const section = ['Translations', 'Tools'].includes(a.tab) ? a.tab : 'Consensus'
  const tabs = div(
    'tabs',
    ['Consensus', 'Translations', 'Tools'].map((name) =>
      btn(name, () => a.go('Explore', name), name === section ? 'selected' : '', null, {
        'aria-pressed': String(name === section),
      }),
    ),
    btn('Polls', () => a.show('polls'), 'push', 'ChartNoAxesColumn'),
  )
  if (section === 'Tools') return toolDirectory(a, tabs)
  const languages = a.tab === 'Translations',
    view = a.v.debates
  const content = div('stack')
  const query = input(
    'explore',
    languages ? 'Search requests by language or topic' : 'Search claims, sources and arguments',
    { type: 'search', 'aria-label': 'Filter discussions', value: a.exploreQuery ?? '' },
  )
  const minimum = h(
    'select',
    { 'aria-label': 'Minimum contributing first links' },
    [0, 2, 3, 5].map((n) =>
      h(
        'option',
        { value: String(n), selected: n === (a.minimum ?? 0) },
        n ? 'At least ' + n + ' first links' : 'All discussions',
      ),
    ),
  )
  const sort = h(
    'select',
    { 'aria-label': 'Order discussions' },
    [
      ['new', 'Latest first'],
      ['wide', 'Most first links'],
      ['agreement', 'Most agreement'],
    ].map(([k, text]) => h('option', { value: k, selected: a.claimOrder === k }, text)),
  )
  function draw() {
    a.exploreQuery = query.value
    const term = fold(query.value)
    const matches = (...parts) => !term || parts.some((s) => s && fold(s).includes(term))
    const limit = a.exploreLimit ?? 6
    if (languages) {
      content.replaceChildren(requests(a, matches, limit))
      return
    }
    a.minimum = Number(minimum.value)
    a.claimOrder = sort.value
    const matched = new Set()
    const hits = new Map()
    for (const point of view.points.values()) {
      if (point.withdrawn) continue
      const versions = term && !a.v.pause(point.author) ? matchingVersions(a.v, point.id, term) : []
      if (versions.length) {
        if (!hits.has(point.root)) hits.set(point.root, [])
        for (const version of versions) hits.get(point.root).push(version)
      }
      if (
        versions.length ||
        matches(point.value.text, point.value.source, a.s.person(point.author).name)
      )
        matched.add(point.root)
    }
    const items = view.roots.filter(
      (root) =>
        matched.has(root.id) &&
        (root.descendants || !root.withdrawn) &&
        view.summary(root).branches >= a.minimum,
    )
    if (a.claimOrder !== 'new') {
      const rank = (point) =>
        a.claimOrder === 'wide'
          ? view.summary(point).branches
          : (view.summary(point).agreement ?? -1)
      items.sort((x, y) => rank(y) - rank(x))
    }
    content.replaceChildren(
      div('row wrapRow', sort, minimum),
      ...(a.minimum > 0
        ? [
            fine(
              'This filter only changes your list. A first link is a direct contact through whom responses reach you.',
            ),
          ]
        : []),
      ...items.slice(0, limit).map((root) => {
        const card = claimCard(a, root)
        if (hits.has(root.id)) card.append(translationMatches(a, hits.get(root.id), term))
        return card
      }),
    )
    if (!items.length)
      content.append(
        empty(
          'MessagesSquare',
          term || a.minimum ? 'No matching claims' : 'No claims yet',
          term || a.minimum
            ? 'Try different words or include all discussions.'
            : 'Start with a statement people can check and invite the strongest counterargument.',
        ),
      )
    if (items.length > limit)
      content.append(
        btn(
          'More claims',
          () => {
            a.exploreLimit = limit + 6
            draw()
          },
          'secondary',
        ),
      )
  }
  const reset = () => {
    a.exploreLimit = 6
    draw()
  }
  query.oninput = minimum.onchange = sort.onchange = reset
  draw()
  return div(
    'explore',
    div(
      'feedHead',
      h('h1', null, 'Explore'),
      !languages && btn('Start a claim', () => a.show('idea'), 'primary compact', 'Plus'),
    ),
    tabs,
    div(
      'stack',
      !languages &&
        p(
          'Compare the strongest arguments on each side. Agreement depends on who responded and how you’re linked. ',
          link('guide.html#agreement', 'How it works'),
        ),
      div('search', icon('Search'), query),
      content,
    ),
  )
}
