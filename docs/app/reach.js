// SPDX-License-Identifier: AGPL-3.0-only
import { writingKey } from './drafts.js'

import { previewCut } from '../protocol/reach.js'
import { audience } from './conversations.js'
import { h, div, stack, p, sub, title, strong, icon, fine, person, btn, link, note } from './dom.js'

const people = (n) => (n === 1 ? '1 person' : n + ' people')
const profile = (a, id) =>
  btn(h('bdi', null, a.s.person(id).name), () => a.show('profile', { id }), 'text')
const range = (distance) =>
  distance === 1 ? 'Direct' : distance === 4 ? '4+ links' : distance + ' links'

export function pathButton(a) {
  const { total, alternative } = a.v.circles
  return btn(
    [
      icon('Network'),
      stack(
        strong('Explore your paths'),
        fine(
          total
            ? alternative + ' of ' + total + ' with a second route'
            : 'Your network starts with you',
        ),
      ),
      icon('ChevronRight'),
    ],
    () => a.show('pathsReview'),
    'panel pathButton',
    null,
    { 'aria-label': 'Explore your paths' },
  )
}

function recommendations(a, m) {
  const possible = []
  for (const group of a.v.circles.groups) {
    if (group.direct.length !== 1 || !group.nearby.length) continue
    const via = group.direct[0]
    const options = group.nearby.filter((id) => !a.s.prefs.muted.has(id) && !a.v.reports.has(id))
    if (options.length) possible.push({ via, options, total: group.members.length })
  }
  possible.sort((x, y) => y.total - x.total)
  if (!possible.length) return null
  const offset = m.offset ?? 0
  const { via, options, total } = possible[offset % possible.length]
  const target = options[(m.index ?? 0) % options.length]
  return div(
    'pathIdea',
    sub('Another way in'),
    p(
      'Your link with ',
      profile(a, via),
      ' is your only way to reach ',
      people(total),
      ', including ',
      profile(a, target),
      '.',
    ),
    p(
      'If you already know ',
      h('bdi', null, a.s.person(target).name),
      ', a direct link would keep all ' + total + ' in reach if either of those two links ended.',
    ),
    fine(
      'Only link with people you’ve met and trust. A second route can still go through a shared contact.',
    ),
    div(
      'row wrapRow',
      btn(
        'See their profile',
        () => a.show('profile', { id: target }),
        'secondary compact',
        'UserRound',
      ),
      (possible.length > 1 || options.length > 1) &&
        btn(
          'Another idea',
          () => {
            m.offset = offset + 1
            if (m.offset % possible.length === 0) m.index = (m.index ?? 0) + 1
            a.renderModal(true)
          },
          'text',
          'RefreshCw',
        ),
    ),
  )
}

export function pathsReview(a, m) {
  const { v } = a,
    { total, distances, edges, triangles, alternative } = v.circles
  if (!total)
    return stack(
      title('Your paths'),
      note('You’re the first person here.'),
      p(
        'Start with someone you already know. When you both confirm, their connections can come into reach too.',
      ),
      btn('Link in person', () => a.show('link'), 'primary', 'QrCode'),
    )
  const buckets = []
  for (const [hops, n] of distances) {
    const index = Math.min(hops, 4)
    buckets[index] = (buckets[index] ?? 0) + n
  }
  const stats = div(
    'pathStats',
    [
      [total, 'In reach'],
      [edges, 'Links'],
      [triangles, 'Triangles'],
    ].map(([n, label]) => stack(strong(n), fine(label))),
  )
  const distribution = div('pathBands')
  const results = stack()
  function draw() {
    distribution.replaceChildren()
    for (const [index, n] of buckets.entries()) {
      if (!n) continue
      const meter = h('span', { class: 'distanceMeter' }, h('span'))
      meter.firstElementChild.style.width = (100 * n) / total + '%'
      distribution.append(
        btn(
          [h('span', null, range(index)), meter, strong(n)],
          () => {
            m.indexFilter = m.indexFilter === index ? null : index
            m.limit = 10
            draw()
          },
          'distanceBand',
          null,
          {
            'aria-pressed': String(m.indexFilter === index),
            'aria-label': range(index) + ' · ' + people(n),
          },
        ),
      )
    }
    const key = m.indexFilter
    if (!key || !buckets[key]) {
      const suggestion = recommendations(a, m)
      results.replaceChildren(
        note(
          strong(alternative + ' of ' + total),
          ' would stay in reach if any one of your direct links disappeared.',
        ),
        fine(
          'This counts alternate first links. Two paths can still depend on the same person farther away. A triangle is you and two direct contacts who also linked with each other.',
        ),
        ...(suggestion ? [suggestion] : []),
        link('guide.html#paths', 'What can a path tell me?'),
      )
      return
    }
    const list = [...v.paths.keys()].filter((k) => Math.min(4, v.paths.distance(k)) === key)
    const limit = m.limit ?? 10
    results.replaceChildren(
      btn(
        'Back to overview',
        () => {
          m.indexFilter = null
          draw()
        },
        'text',
        'ArrowLeft',
      ),
      ...list.slice(0, limit).map((id) =>
        person(
          a,
          id,
          btn('View path', () => a.show('profile', { id }), 'text'),
        ),
      ),
    )
    if (list.length > limit)
      results.append(
        btn(
          'More people',
          () => {
            m.limit = limit + 10
            draw()
          },
          'secondary',
        ),
      )
  }
  draw()
  return stack(
    title('Your paths'),
    stats,
    fine('Choose a distance to see the people there.'),
    distribution,
    results,
  )
}

export function knownGroups(s) {
  const groups = new Map()
  for (const e of s.net.activeEvents()) {
    const group = audience(e)
    if (group?.includes(s.user)) groups.set(group.join('.'), group)
  }
  for (const id of s.prefs.drafts.keys()) {
    if (writingKey(id)) continue
    const members = id.split('.')
    if (members.includes(s.user)) groups.set(id, members)
  }
  return [...groups.values()]
}

export function impact(a, id, block, groups) {
  const { s, me } = a
  const { path, mutual, lost, gained, closed, opened } = previewCut(s.net, me, id, block, groups)
  const restoring = !block && s.net.blocks.has(me + '/' + id)
  const name = s.person(id).name
  const others = lost.filter((k) => k !== id)
  const conversations = restoring ? opened : closed
  const n = conversations.length
  const groupCount = conversations.filter((g) => g.length > 2).length
  return div(
    'pathImpact',
    strong(restoring ? 'After unblocking' : block ? 'If you block' : 'If you remove this link'),
    p(
      block
        ? 'You won’t reach each other.'
        : path
          ? [
              'You can still reach ',
              h('bdi', null, name),
              ' through ',
              profile(a, path[1]),
              '.',
              !mutual && ' There’s no path back, so messaging stays closed.',
            ]
          : restoring
            ? 'There’s no other path between you yet.'
            : 'You have no other path to this person.',
      others.length > 0 &&
        ' You’d also lose contact with ' + people(others.length) + ' beyond them.',
      gained.length > 1 && ' You’ll regain paths to ' + people(gained.length - 1) + ' beyond them.',
    ),
    n > 0 &&
      fine(
        n +
          (n === 1 ? ' conversation' : ' conversations') +
          (restoring ? ' could reopen' : ' would close') +
          (groupCount ? ' (' + groupCount + ' group' + (groupCount === 1 ? '' : 's') + ')' : '') +
          '.',
      ),
    others.length > 0 &&
      h(
        'details',
        null,
        h('summary', null, 'Who else would be affected?'),
        div(
          'row wrapRow',
          others.slice(0, 12).map((k) => profile(a, k)),
          others.length > 12 && fine('and ' + (others.length - 12) + ' more'),
        ),
      ),
  )
}
