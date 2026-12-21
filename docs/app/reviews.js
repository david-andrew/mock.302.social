// SPDX-License-Identifier: AGPL-3.0-only
import { reportOptions } from '../protocol/review.js'
import { connectionPaths } from '../protocol/connection.js'
import {
  h,
  div,
  stack,
  btn,
  sub,
  title,
  note,
  strong,
  fine,
  p,
  label,
  form,
  submit,
  person,
  icon,
  link,
  toast,
} from './dom.js'

const day = 86400000
export function due(a, id) {
  const last = a.s.net.checked.get(a.me + '/' + id)
  return (
    last !== undefined &&
    Date.now() - last > 90 * day &&
    (a.s.prefs.reminders.get(id) ?? 0) <= Date.now()
  )
}
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
const viewProfile = (a, id) => () => a.show('profile', { id })
const nextMonth = (a, id) =>
  a.s.changePreferences((prefs) => prefs.reminders.set(id, Date.now() + 30 * day))
const direct = (a) => [...(a.s.net.edges.get(a.me) ?? [])].filter((id) => a.v.linked(id))
const openReview = (a) => () => a.show('reviews')

export function reviewLink(a, friends) {
  const pending = a.v.pending.size
  const checks = friends.filter((id) => due(a, id))
  const message = [
    pending && plural(pending, 'profile') + ' with new reports',
    checks.length === 1
      ? 'Check in with ' + a.s.person(checks[0]).name
      : checks.length && plural(checks.length, 'link') + ' to check again',
  ]
    .filter(Boolean)
    .join(' · ')
  return btn(
    [
      icon('ShieldCheck'),
      stack(
        strong('Check-ins and reports'),
        fine(message || 'You’re up to date · Manage reminders'),
      ),
      icon('ChevronRight'),
    ],
    openReview(a),
    'panel reviewLink',
  )
}

export function reviews(a, m) {
  const { s, v } = a
  const friends = direct(a)
  const checks = friends.filter((id) => due(a, id))
  const later = friends.filter((id) => (s.prefs.reminders.get(id) ?? 0) > Date.now())
  const options = h('select', { name: 'pauseReports' })
  options.append(h('option', { value: 0 }, 'Off · Show posts and previews'))
  for (const n of [1, 2, 3, 4])
    options.append(
      h('option', { value: n }, n === 1 ? 'At least 1 path' : 'At least ' + n + ' separate paths'),
    )
  options.value = String(s.prefs.options.get('pauseReports') ?? 0)
  function list(items, key, render) {
    const limit = m[key] ?? 6
    return [
      items.slice(0, limit).map(render),
      items.length > limit &&
        btn(
          'Show more',
          () => {
            m[key] = limit + 6
            a.renderModal(true)
          },
          'text',
        ),
    ]
  }
  const pending = [...v.pending].sort((a, b) => b[1][0].time - a[1][0].time)
  const viewed = [...v.reports.keys()].filter(
    (id) => !v.pending.has(id) && v.reports.get(id).some((r) => r.author !== a.me),
  )
  const mine = [...s.net.reports.values()].filter((r) => r.author === a.me)
  return stack(
    title('Check-ins and reports'),
    p('Take a moment to check what changed. These reminders are private to your profile.'),
    sub('New reports'),
    pending.length
      ? list(pending, 'reports', ([id, entries]) =>
          person(
            a,
            id,
            btn('Review', viewProfile(a, id), 'secondary compact'),
            plural(entries.length, 'new report') + ' · ' + v.distance(id),
          ),
        )
      : fine('No new reports from your network. Silence can miss problems.'),
    viewed.length > 0 &&
      h(
        'details',
        {
          class: 'localSetup',
          open: m.showReviewed,
          ontoggle: (e) => (m.showReviewed = e.currentTarget.open),
        },
        h('summary', null, 'Previously reviewed'),
        list(viewed, 'prior', (id) => person(a, id)),
      ),
    mine.length > 0 &&
      stack(
        sub('Your public reports'),
        fine(
          'You can withdraw a report even after unlinking or blocking someone. The original stays in public history.',
        ),
        list(mine, 'mine', (r) =>
          person(
            a,
            r.to,
            btn('Manage', () => a.show('report', { id: r.to }), 'secondary compact'),
            r.reason,
          ),
        ),
      ),
    sub('Meet again'),
    fine(
      'After 90 days, ask a friend if they still control the same profile. Compare words again when you’re together. Your link stays active.',
    ),
    checks.length
      ? list(checks, 'checks', (id) =>
          stack(
            person(
              a,
              id,
              btn('Check in', () => a.show('link', { id }), 'secondary compact'),
              'Last confirmed ' + new Date(s.net.checked.get(a.me + '/' + id)).toLocaleDateString(),
            ),
            btn('Remind me in 30 days', () => nextMonth(a, id), 'text', 'Clock'),
          ),
        )
      : fine('No links are due for a check-in.'),
    later.length > 0 &&
      h(
        'details',
        { class: 'localSetup' },
        h('summary', null, 'Reminders for later'),
        later.map((id) =>
          person(
            a,
            id,
            btn('Undo', () => s.changePreferences((prefs) => prefs.reminders.delete(id)), 'text'),
            new Date(s.prefs.reminders.get(id)).toLocaleDateString(),
          ),
        ),
      ),
    sub('While you review'),
    form(
      async (d) => {
        const choice = Number(d.get('pauseReports'))
        await s.changePreferences((prefs) => {
          if (!choice) prefs.options.delete('pauseReports')
          else if ([1, 2, 3, 4].includes(choice)) prefs.options.set('pauseReports', choice)
        })
        toast('Check-in preferences saved.')
      },
      label('Pause posts and message previews', options),
      fine(
        'Count new reports of the same kind from different people. Their paths must share nobody beyond you and avoid the person under review. You can still open any post or conversation.',
      ),
      fine(
        'Separate paths can still lead to people who coordinated. This setting never blocks anyone or sends a report.',
      ),
      submit('Save check-in preferences', 'Check', 'secondary'),
    ),
    link('guide.html#reports', 'What a report means'),
  )
}

export function pathLabels(a, path) {
  const route = div('path')
  let shown = 0
  const draw = () => {
    for (const id of path.slice(shown, shown + 8)) {
      if (shown++ === 0) route.append(strong('You'))
      else
        route.append(
          icon('ChevronRight'),
          btn(h('bdi', null, a.s.person(id).name), viewProfile(a, id), 'text'),
        )
    }
    if (shown < path.length)
      route.append(
        btn(
          'Show next links (' + (path.length - shown) + ' left)',
          (e) => {
            e.currentTarget.remove()
            draw()
          },
          'text',
        ),
      )
  }
  draw()
  return route
}

export function connectionPreview(a, m) {
  const { id } = m
  const { me, s, v } = a
  if (s.frozen || !v.linked(id) || me === id)
    return stack(
      title('Connection changed'),
      note('You no longer have an active path to this profile.'),
    )
  const days = m.days ?? 90
  const select = h('select', { name: 'checkedWithin' })
  for (const [value, text] of [
    [0, 'Any time'],
    [30, 'In the last 30 days'],
    [90, 'In the last 90 days'],
    [365, 'In the last year'],
  ])
    select.append(h('option', { value }, text))
  select.value = String(days)
  select.onchange = () => {
    m.days = Number(select.value)
    a.renderModal(true)
  }
  const result = connectionPaths(s.net, me, id, { since: days ? Date.now() - days * day : 0 })
  const { paths, more, hops } = result
  const directLink = hops === 1
  const labelTime = (path) => {
    let oldest = Infinity
    for (let i = 1; i < path.length; i++)
      oldest = Math.min(oldest, s.net.checked.get(path[i - 1] + '/' + path[i]))
    return (
      (path.length === 2 ? 'Direct link · ' : 'Oldest check-in · ') +
      new Date(oldest).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    )
  }
  return stack(
    title('Your connection to ' + s.person(id).name),
    p('How many ways can you reach each other without relying on the same person in between?'),
    label('Every link confirmed', select),
    paths.length
      ? div(
          'previewRoutes',
          sub((more ? 'At least ' : '') + plural(paths.length, 'separate path')),
          paths.map((path) => [pathLabels(a, path), fine(labelTime(path))]),
        )
      : note(
          strong('Every path includes an older link.'),
          p('You’re still connected. Your links stay active.'),
          btn(
            'Include older links',
            () => {
              m.days = 0
              a.renderModal()
            },
            'text',
            'Clock',
          ),
        ),
    fine(
      'These dates come from the devices that confirmed each link. A check-in can’t tell you who controls a profile today. This preview changes nothing and stays on this device.',
    ),
    btn(
      directLink ? 'Check in again' : 'Link in person',
      () => a.show('link', { id }),
      'secondary',
      'QrCode',
    ),
    fine('Only confirm when you’re together and have compared your words.'),
  )
}
const options = (a, candidates) =>
  candidates.filter(({ id }) => !a.s.prefs.muted.has(id) && !a.v.reports.has(id))
export function reportPreview(a, m) {
  const { s, me, v } = a
  const { id, reason, meet } = m
  const { paths, candidates, after } = reportOptions(s.net, me, id, reason, { meet })
  const list = options(a, candidates)
  const i = list.findIndex((row) => row.id === meet)
  const back = btn('Back to review', () => a.back(), 'text', 'ArrowLeft')
  if (i < 0 || !after || !v.linked(id))
    return stack(
      title('Preview changed'),
      note('This link would no longer add a separate path. Check the current reports.'),
      back,
    )
  const name = s.person(meet).name
  return stack(
    title('Another way to check'),
    fine(reason + ' reports about ' + s.person(id).name),
    person(
      a,
      meet,
      null,
      v.distance(meet) + (list[i].reporter ? ' · Wrote a report' : ' · On a route to a reporter'),
    ),
    p(
      'If you already know ',
      strong(h('bdi', null, name)),
      ', linking in person would give you another way to reach a reporter without going through ',
      h('bdi', null, s.person(id).name),
      '.',
    ),
    div(
      'previewRoutes',
      sub('Now · ' + plural(paths.length, 'separate path')),
      paths.length
        ? paths.map((path) => pathLabels(a, path))
        : fine('Every route goes through the person under review.'),
      sub('After linking · ' + plural(after.length, 'separate path')),
      after.map((path) => pathLabels(a, path)),
    ),
    fine(
      'This preview is private. Separate paths can’t prove a report is true or that people acted independently. Only link with people you’ve actually met and trust.',
    ),
    btn('View profile', viewProfile(a, meet), 'secondary', 'UserRound'),
    list.length > 1 &&
      btn(
        'Another option · ' + (i + 1) + ' of ' + list.length,
        () => {
          m.meet = list[(i + 1) % list.length].id
          a.renderModal()
        },
        'text',
        'RefreshCw',
      ),
    back,
  )
}
export function reportReview(a, id) {
  const { s, me, v } = a
  const records = v.reports.get(id) ?? []
  const pending = v.pending.get(id) ?? []
  const groups = []
  if (id !== me)
    for (const reason of new Set(records.filter((r) => r.author !== me).map((r) => r.reason))) {
      const group = records.filter((r) => r.reason === reason && r.author !== me)
      const { paths, cut, more, candidates } = reportOptions(s.net, me, id, reason)
      const summary = paths.length
        ? (more ? 'At least ' : '') + plural(paths.length, 'separate path')
        : 'All paths go through this person'
      const bridge = cut.length === 1 && group.length > 1 ? cut[0] : null
      const candidate = options(a, candidates)[0]
      groups.push(
        h(
          'details',
          { class: 'routeReview' },
          h('summary', null, reason + ' · ' + summary),
          stack(
            fine(
              'We look for paths to different reporters that share nobody after you. We leave out the person being discussed.',
            ),
            paths.map((path) => pathLabels(a, path)),
            bridge &&
              note(
                'All of these routes depend on ',
                btn(s.person(bridge).name, viewProfile(a, bridge), 'text'),
                '. A shared connection can be entirely legitimate.',
              ),
            candidate &&
              btn(
                'Preview a new link',
                () => a.show('reportPreview', { id, reason, meet: candidate.id }),
                'secondary compact',
                'Network',
              ),
            fine('A path can’t prove that two people made their decisions independently.'),
          ),
        ),
      )
    }
  const ids = pending.map((r) => r.id)
  return stack(
    groups,
    pending.length
      ? [
          fine(
            'Only you see this choice. Marking these reports as reviewed clears the reminder and any pause they caused. Your links and the reports stay the same.',
          ),
          btn(
            ids.length > 6 ? 'Mark all ' + ids.length + ' as reviewed' : 'Mark as reviewed',
            () =>
              s.changePreferences((prefs) => {
                for (const key of ids) prefs.reviewed.add(key)
              }),
            'secondary compact',
            'Check',
          ),
        ]
      : records.some((r) => r.author !== me) &&
          fine('You reviewed these reports. New ones will appear under Check-ins.'),
    btn('Check-in preferences', openReview(a), 'text', 'Settings'),
  )
}
