// SPDX-License-Identifier: AGPL-3.0-only
import { known } from './known.js'
import { friendButton } from './friends.js'
import { reasons } from '../protocol/events.js'
import { profileItems } from './profile-items.js'
import { about, publicProfileItems, shown } from './visibility.js'
import { audienceLabel } from './privacy.js'
import { lockShortcut } from './lock-help.js'
import {
  h,
  div,
  stack,
  row,
  p,
  btn,
  tool,
  icon,
  svg,
  input,
  form,
  submit,
  label,
  title,
  sub,
  face,
  person,
  onlineNow,
  note,
  warn,
  empty,
  fine,
  strong,
  check,
  toast,
  link,
} from './dom.js'
import { personalWords } from './compare.js'
import { post } from './feed.js'
import { writerControls } from './authors.js'
import { due, pathLabels, reportReview, reviewLink } from './reviews.js'
import { impact, knownGroups, pathButton } from './reach.js'
import { photoButton } from './profile-photo.js'
import { pendingButton } from './pending.js'
import { inviteButton } from './service-invite.js'

function orbit(a) {
  const { s, v, me } = a,
    ids = [...v.paths.keys()].slice(0, 9)
  const pos = [
    [140, 76],
    [49, 40],
    [193, 23],
    [241, 87],
    [74, 131],
    [19, 99],
    [179, 137],
    [111, 14],
    [256, 35],
  ]
  const graphic = svg('svg', { viewBox: '0 0 280 155', 'aria-hidden': 'true' })
  const out = div('orbit', graphic)
  for (const [i, k] of ids.entries()) {
    const [x, y] = pos[i]
    for (let j = i + 1; j < ids.length; j++) {
      if (!s.net.edges.get(k)?.has(ids[j])) continue
      graphic.append(
        svg('line', {
          x1: x,
          y1: y,
          x2: pos[j][0],
          y2: pos[j][1],
          stroke: i ? '#a3cbc9' : '#6fb7b3',
          'stroke-width': 1.5,
          'stroke-dasharray': i ? '4 3' : 'none',
        }),
      )
    }
    const name = s.person(k).name
    const button = btn(
      face(s, k, i === 0 ? 46 : i < 6 ? 34 : 26),
      () => a.show('profile', { id: k }),
      i ? 'orb' : 'orb self',
      null,
      { title: name, 'aria-label': name + ' · ' + v.distance(k) },
    )
    button.style.left = x / 2.8 + '%'
    button.style.top = y / 1.55 + '%'
    out.append(button)
  }
  return out
}
export function networkCard(a) {
  const { s, me, v } = a
  const friends = [...(s.net.edges.get(me) ?? [])].filter((id) => v.linked(id))
  const check = friends.filter((id) => due(a, id))
  const people = () => a.go('My network')
  return div(
    'panel networkCard',
    btn(['Your network', icon('ArrowUpRight')], people, 'heading'),
    orbit(a),
    div(
      'metrics',
      btn([h('strong', null, friends.length), 'Direct links'], people),
      btn([h('strong', null, Math.max(0, v.paths.size - 1)), 'People in reach'], people),
    ),
    a.v.pending.size
      ? btn('Review new reports', () => a.show('reviews'), 'text', 'ShieldCheck')
      : check.length
        ? btn(
            'Check in with ' + s.person(check[0]).name,
            () => a.show('profile', { id: check[0] }),
            'text',
            'RefreshCw',
          )
        : btn('Link up in person', () => a.show('link'), 'text', 'QrCode'),
  )
}
function milestones(a, friends) {
  const { s, me } = a
  const second = friends.some((id) => s.net.renewed.has(me + '/' + id))
  const { alternative, triangles } = a.v.circles
  const goals = [
    [friends.length > 0, 'Make your first link', 'You and a friend both confirmed you’ve met.'],
    [
      triangles > 0,
      'Complete a triangle',
      'You and two people you know have each met and linked with one another.',
    ],
    [alternative > 0, 'Find a second path', 'Two of your direct links lead into the same circle.'],
    [second, 'Check in again', 'Ask an old friend if their device is still theirs.'],
  ]
  return h(
    'details',
    { class: 'panel milestones' },
    h(
      'summary',
      null,
      'Milestones',
      h('span', null, goals.filter((g) => g[0]).length + ' of ' + goals.length),
    ),
    goals.map(([done, name, text]) =>
      div('goal', icon(done ? 'CircleCheck' : 'CircleDot'), stack(strong(name), fine(text))),
    ),
    fine('Private to you. Take your time. Only confirm people you’ve met.'),
  )
}
export function network(a) {
  const { s, me, v } = a
  const all = [...v.paths.keys()].filter((id) => id !== me)
  const friends = all.filter((id) => s.net.edges.get(me).has(id))
  const choices = ['Network', 'Discover', 'Following', 'Blocked']
  const tab = choices.includes(a.tab) ? a.tab : 'Network'
  const list = div('stack peopleList')
  const keyword = input('people', 'Find a name or public key', {
    type: 'search',
    'aria-label': 'Find a person',
    value: a.peopleQuery ?? '',
  })
  let max = 25
  const draw = () => {
    const q = keyword.value.trim().toLowerCase()
    let ids =
      tab === 'Discover'
        ? [...new Set([...s.net.people.keys(), ...s.prefs.cards.keys()])].filter(
            (id) => id !== me && v.available(id) && !v.linked(id),
          )
        : tab === 'Following'
          ? [...s.following].filter(v.available)
          : tab === 'Blocked'
            ? [...s.net.people.keys()].filter((id) => s.net.blocks.has(me + '/' + id))
            : all
    if (tab === 'Network' && a.knownOnly) ids = ids.filter((id) => known(s, id))
    ids = ids.filter(
      (id) =>
        s.person(id).name.toLowerCase().includes(q) ||
        id === keyword.value.trim() ||
        s.person(id).code?.toLowerCase() === q.replaceAll(' ', ''),
    )
    list.replaceChildren()
    if ((tab === 'Discover' || tab === 'Following') && !s.demo)
      list.append(btn('Open a writer page', () => a.show('openWriter'), 'secondary', 'BookOpen'))
    if (tab === 'Discover')
      list.append(
        note(
          'Outside your network. These are personal profiles in updates you’ve received. Names are self-chosen. Following adds just that person’s posts to Following.',
        ),
      )
    if (tab === 'Blocked')
      list.append(
        fine('Changes to block status are public. Unblocking never restores an old link.'),
      )
    if (!ids.length) {
      list.append(
        empty(
          'UsersRound',
          q
            ? 'No match here'
            : tab === 'Blocked'
              ? 'No blocked profiles'
              : tab === 'Discover'
                ? 'No other profiles here yet'
                : tab === 'Following'
                  ? 'You’re not following anyone yet'
                  : 'No links yet',
          q
            ? 'Try another name or paste their full public key.'
            : tab === 'Blocked'
              ? 'People you block are listed here.'
              : tab === 'Discover'
                ? s.demo
                  ? 'People outside your network appear here.'
                  : 'Ask someone for their writer page and open it here.'
                : tab === 'Following'
                  ? 'Choose Follow on someone’s profile.'
                  : 'Meet a friend in person to connect your networks. You’ll see who connects you to each person here.',
          tab === 'Discover' && all.length
            ? btn(
                q ? 'Search my network' : 'Browse my network',
                () => a.go('My network', 'Network', keyword.value),
                'secondary',
                'UsersRound',
              )
            : !q &&
                tab === 'Network' &&
                !s.frozen &&
                btn('Link up', () => a.show('link'), 'primary', 'QrCode'),
        ),
      )
      return
    }
    const panel = div('stack panel')
    for (const id of ids.slice(0, max)) {
      const follow = () => s.toggle('following', id)
      const direct = friends.includes(id)
      const state = s.shared.friends.get(id)
      const info =
        direct && due(a, id)
          ? 'Direct link · Check in again'
          : state?.accepted
            ? 'You know each other · ' + v.distance(id)
            : state?.incoming.length
              ? 'Waiting for you to confirm'
              : state
                ? 'Request sent'
                : v.distance(id)
      const button =
        tab === 'Blocked'
          ? stack(
              btn('Unblock', () => a.show('cut', { id }), 'secondary compact'),
              btn('Meet again', () => a.show('replacement', { id }), 'text'),
            )
          : tab === 'Network'
            ? tool('View connection', 'ChevronRight', () => a.show('profile', { id }))
            : btn(
                s.following.has(id) ? 'Following' : 'Follow',
                follow,
                'secondary compact',
                s.following.has(id) ? 'Check' : 'Plus',
              )
      panel.append(person(a, id, button, info))
    }
    if (ids.length > max)
      panel.append(
        btn(
          'Show more people',
          () => {
            max += 25
            draw()
          },
          'secondary',
        ),
      )
    list.append(panel)
  }
  keyword.oninput = () => {
    max = 25
    a.peopleQuery = keyword.value
    draw()
  }
  draw()
  return div(
    'network',
    div('feedHead', h('h1', null, 'My network'), tab === 'Network' && inviteButton(a, 'text')),
    tab === 'Network' && pendingButton(a, a.pageLifetime.signal, { main: true }),
    tab === 'Network' && (friends.length > 0 || v.pending.size > 0) && reviewLink(a, friends),
    div(
      'tabs peopleTabs',
      choices.map((t) => btn(t, () => a.go('My network', t), t === tab ? 'selected' : '')),
    ),
    (all.length > 0 || tab !== 'Network' || !!keyword.value) &&
      div('search networkSearch', icon('Search'), keyword),
    tab === 'Network' &&
      all.length > friends.length &&
      check('knownOnly', 'Only people I know', {
        checked: a.knownOnly,
        onchange: (e) => {
          a.knownOnly = e.target.checked
          max = 25
          draw()
        },
      }),
    list,
    tab === 'Network' &&
      all.length > 0 && [div('mobile', networkCard(a)), pathButton(a), milestones(a, friends)],
  )
}
function concerns(a, id) {
  const { s, me } = a
  if (!a.v.reports.has(id)) return null
  const { sources, branches, total } = s.net.concerns(me, id)
  if (!sources.length) return null
  sources.sort((a, b) => b.weight - a.weight || (a.author < b.author ? -1 : 1))
  return div(
    'warning stack reportSummary',
    sub('Concerns to review'),
    id === me
      ? fine(
          'You can respond to each report. No ratings are calculated through the person under review.',
        )
      : fine(
          'People can be mistaken or coordinate their reports. Check with someone you trust before deciding what to do.',
        ),
    (() => {
      let shown = 0
      const rows = stack()
      const draw = () => {
        for (const r of sources.slice(shown, shown + 6))
          rows.append(
            person(
              a,
              r.author,
              a.v.debates.reports.has(r.author + '/' + id) &&
                btn(
                  'Review together',
                  () => a.show('debate', { id: a.v.debates.reports.get(r.author + '/' + id).id }),
                  'secondary compact',
                ),
              r.reason +
                ' · ' +
                (r.author === me
                  ? 'Your report'
                  : id === me
                    ? a.v.distance(r.author)
                    : !r.path
                      ? 'Only via this person'
                      : r.path.length === 2
                        ? 'Direct link'
                        : r.path.length - 1 + ' links away'),
            ),
          )
        shown += 6
        if (shown < sources.length)
          rows.append(
            btn(
              'Show more reports',
              (e) => {
                e.currentTarget.remove()
                draw()
              },
              'text',
            ),
          )
      }
      draw()
      return rows
    })(),
    id !== me &&
      h(
        'details',
        null,
        h('summary', null, 'How close are these reports?'),
        p(
          'Combined weight ' +
            Number(total.toFixed(3)) +
            ' across ' +
            branches +
            ' first ' +
            (branches === 1 ? 'link' : 'links') +
            '.',
        ),
        fine(
          'You and direct links each start at 1. Each extra link halves the weight. Only the strongest report per first link counts. A route through the subject carries no weight. This measures distance, never guilt.',
        ),
      ),
    reportReview(a, id),
  )
}
function advice(a, id) {
  const { s, me, v } = a
  const gateways = s.net.gateways(me, id)
  const gateway = gateways.at(-1)
  const panel = div('stack')
  if (gateway)
    panel.append(
      note(
        'Every path here goes through ',
        btn(s.person(gateway).name, () => a.show('profile', { id: gateway }), 'text'),
        '. If you know ',
        s.person(id).name,
        ', meeting in person would add another path.',
      ),
    )
  const reports = new Set([...s.net.reports.values()].map((r) => r.to))
  const affected = [...reports].filter(
    (subject) =>
      subject !== id &&
      subject !== me &&
      v.linked(subject) &&
      s.net.gateways(me, subject).includes(id) &&
      s.net.concerns(me, subject).branches > 0,
  )
  if (affected.length)
    panel.append(
      warn(
        'Reports further along this route. ',
        p(
          'These people are only in reach through ' +
            s.person(id).name +
            '. Ask for a check-in before drawing conclusions. A link alone doesn’t make someone responsible.',
        ),
        affected
          .slice(0, 3)
          .map((subject) =>
            btn(s.person(subject).name, () => a.show('profile', { id: subject }), 'text'),
          ),
      ),
    )
  if (!panel.childElementCount) return null
  return panel
}
export function profile(a, m, signal) {
  const { s, me, v } = a,
    id = m.id,
    user = s.person(id)
  if (!user) return warn('This profile is not available.')
  if (!v.available(id)) {
    const mine = s.net.blocks.has(me + '/' + id)
    return stack(
      title(user.name),
      warn(mine ? 'You blocked this person.' : 'This profile is unavailable.'),
      mine && btn('Review block', () => a.show('cut', { id }), 'secondary'),
    )
  }
  const own = id === me,
    path = v.paths.get(id),
    direct = path?.length === 2,
    outside = !path
  const bio = about(s, id)
  const details = outside
    ? publicProfileItems(s, id)
    : [...s.shared.details.values()].filter((e) => e.author === id && shown(s, id, e.id))
  const summary = div(
    'stack panel',
    row(
      face(s, id, 64),
      stack(
        title(user.name),
        h(
          'small',
          { class: outside ? 'outside' : 'distance' },
          v.distance(id),
          !own && !outside && onlineNow(a, [id]),
        ),
      ),
    ),
    bio.text && p(bio.text),
    bio.text && audienceLabel(a, { ...bio, author: id }),
    details.map((item) =>
      item.value.type === 'card'
        ? div(
            'profileDetail',
            strong(item.value.name),
            fine((item.value.kind === 'pet' ? 'Pet' : 'Community') + ' · ' + item.value.role),
            item.value.about && p(item.value.about),
          )
        : div(
            'profileDetail',
            row(
              strong(item.value.label),
              own &&
                tool(
                  'Manage ' + item.value.label,
                  'Ellipsis',
                  () => a.show('detailOptions', { id: item.id }),
                  'icon more',
                ),
            ),
            p(item.value.text),
            audienceLabel(a, item),
          ),
    ),
    !outside &&
      a.v.languages.credits.has(id) &&
      fine(
        'Readers thanked ' +
          (own ? 'you' : user.name) +
          ' for ' +
          a.v.languages.credits.get(id).size +
          ' distinct ' +
          (a.v.languages.credits.get(id).size === 1 ? 'translation' : 'translations') +
          ' in your network.',
      ),
    h(
      'details',
      { class: 'profileCode' },
      h('summary', null, 'Profile code'),
      personalWords(id, (m.personal ??= {}), signal),
      fine(
        'A name can be copied. Check these personal words in person or through another trusted channel.',
      ),
    ),
  )
  if (own) {
    const aboutYou = concerns(a, id)
    if (aboutYou) summary.append(aboutYou)
    summary.append(
      s.primary
        ? btn('Edit profile', () => a.show('edit'), 'secondary', 'Pencil')
        : fine('You can edit your name and bio on your original device.'),
      ...(s.primary || s.frozen ? [] : [photoButton(a)]),
      btn('Add a detail', () => a.show('addDetail'), 'text', 'Plus'),
      btn('Privacy', () => a.show('privacy'), 'text', 'Lock'),
      ...(s.primary && !s.demo
        ? [btn('Share my posts', () => a.show('shareWriter'), 'secondary', 'Share2')]
        : []),
      btn('Account settings', () => a.show('settings'), 'text', 'Settings'),
    )
  } else {
    if (outside)
      summary.append(
        note(
          'Anyone can choose this name. You can follow their public posts, but neither of you can message the other.',
        ),
        writerControls(a, id) ?? '',
      )
    else {
      summary.append(pathLabels(a, path))
      if (direct) {
        const stamp = s.net.checked.get(me + '/' + id)
        summary.append(fine('Last confirmed ' + new Date(stamp).toLocaleDateString()))
        if (due(a, id))
          summary.append(
            note(
              'It’s been a while. Next time you meet, ask if they still use this device and compare words again.',
            ),
          )
      }
      const risk = concerns(a, id),
        help = advice(a, id)
      if (risk) summary.append(risk)
      if (help) summary.append(help)
      if (!s.frozen)
        summary.append(
          btn('Check our paths', () => a.show('connectionPreview', { id }), 'text', 'Network'),
        )
      summary.append(
        btn('Receiving devices', () => a.show('audience', { id }), 'text', 'MonitorSmartphone'),
      )
      const helpLock = direct && lockShortcut(a, id)
      if (helpLock) summary.append(helpLock)
    }
    summary.append(
      div(
        'row wrapRow',
        btn(
          s.following.has(id) ? 'Following' : 'Follow',
          async () => {
            const forget = s.prefs.cards.has(id) && s.following.has(id)
            await s.toggle('following', id)
            if (forget && !a.s.person(id)) a.dismiss()
          },
          'secondary',
          s.following.has(id) ? 'Check' : 'Plus',
          { 'aria-pressed': String(s.following.has(id)) },
        ),
        friendButton(a, id),
        s.canTalk(id) && btn('Message', () => a.show('chat', { id }), 'primary', 'MessageCircle'),
        s.net.people.has(id) &&
          btn(
            direct ? 'Check in again' : 'Link in person',
            () => a.show('link', { id }),
            'text',
            'QrCode',
          ),
      ),
    )
    summary.append(
      div(
        'row wrapRow',
        !outside &&
          btn(
            s.net.reports.has(me + '/' + id) ? 'Review report' : 'Report',
            () => a.show('report', { id }),
            'subtle',
            'Flag',
          ),
        btn(
          s.prefs.muted.has(id) ? 'Unmute posts' : 'Mute posts',
          () => s.toggle('muted', id),
          'subtle',
          s.prefs.muted.has(id) ? 'Eye' : 'EyeOff',
        ),
        s.net.people.has(id) &&
          btn(
            direct ? 'Unlink or block' : 'Block',
            () => a.show('cut', { id }),
            'subtle danger',
            'Ban',
          ),
      ),
    )
  }
  if (!outside && v.linked(id)) summary.append(profileItems(a, id, signal))
  const posts = v.profilePosts(id)
  const limit = m.limit ?? 6
  return div(
    'profile',
    summary,
    posts.slice(0, limit).map((e) => post(a, e)),
    limit < posts.length &&
      btn(
        'More posts',
        () => {
          m.limit = limit + 6
          a.renderModal(true)
        },
        'secondary',
      ),
  )
}
export function report(a, m) {
  const { s, me } = a,
    id = m.id,
    prior = s.net.reports.get(me + '/' + id)
  const send = async (reason) => {
    await s.send({ type: 'report', to: id, reason })
    a.back()
    toast(reason ? 'Report shared.' : 'Report withdrawn. The original remains in history.')
  }
  if (!a.v.linked(id))
    return stack(
      title('Your report about ' + s.person(id).name),
      prior
        ? [
            p(prior.reason),
            warn(
              'Withdrawing is public. The original stays in history. This won’t restore a link or change a block.',
            ),
            btn('Withdraw report', () => send(null), 'secondary'),
          ]
        : fine('You have no active report about this person.'),
    )
  return stack(
    title('Report ' + s.person(id).name + '?'),
    warn(
      'This is a public statement with your name on it. It stays in history even after withdrawal. A report alone doesn’t block anyone.',
    ),
    form(
      (d) => send(d.get('reason')),
      ...reasons.map((reason) =>
        h(
          'label',
          { class: 'consent' },
          input('reason', '', {
            type: 'radio',
            value: reason,
            required: true,
            checked: reason === prior?.reason,
          }),
          reason,
        ),
      ),
      check('seen', 'I’ve checked the behavior myself and want to share this concern.', {
        required: true,
      }),
      submit('Share public report', 'Flag', 'secondary danger'),
    ),
    prior && btn('Withdraw report', () => send(null), 'secondary'),
  )
}
export function cut(a, m) {
  if (!a.s.primary)
    return stack(
      title('Use your original device'),
      p(
        'Only the original device can cut links or change blocks. Mute this person’s posts here while you switch devices.',
      ),
      btn(
        a.s.prefs.muted.has(m.id) ? 'Unmute posts' : 'Mute posts',
        () => a.s.toggle('muted', m.id).then(() => a.back()),
        'secondary',
      ),
    )
  const { s, me } = a,
    id = m.id,
    blocked = s.net.blocks.has(me + '/' + id),
    direct = s.net.edges.get(me)?.has(id),
    groups = knownGroups(s),
    tip = s.net.tip
  const send = async (block) => {
    await s.send(() => {
      if (s.net.tip !== tip) throw Error('Your network changed. Check the preview again.')
      return { type: 'cut', to: id, block }
    })
    a.dismiss()
    if (m.replacement && block) {
      a.show('replacement', { id })
      return
    }
    toast(
      block
        ? 'Blocked.'
        : blocked
          ? 'Unblocked. Link again in person if you want to reconnect.'
          : 'Direct link removed.',
    )
  }
  if (m.replacement)
    return stack(
      title('Block the old profile for ' + s.person(id).name + '?'),
      blocked
        ? note('This profile is already blocked.')
        : [
            p(
              'This ends your link, hides this profile’s posts and closes messages. Other people decide for themselves.',
            ),
            impact(a, id, true, groups),
            warn(
              'The block is public. The reason stays private. Older copies and delivered messages can remain.',
            ),
            btn('Block old profile', () => send(true), 'secondary danger', 'Ban'),
          ],
      btn('Back', () => a.back(), 'text', 'ArrowLeft'),
    )
  return stack(
    title(s.person(id).name),
    blocked
      ? note(
          'Unblocking lets you reach each other through any remaining routes. To restore a direct link, meet again.',
        )
      : p(
          'Removing a link can leave another path. Blocking closes messages in both directions and hides this person’s posts.',
        ),
    fine('The preview uses your current network. Other devices may have different updates.'),
    warn('The change is public. Older copies and delivered messages can remain.'),
    blocked
      ? [impact(a, id, false, groups), btn('Unblock', () => send(false), 'secondary')]
      : [
          direct && impact(a, id, false, groups),
          direct && btn('Remove direct link', () => send(false), 'secondary', 'Link2Off'),
          impact(a, id, true, groups),
          btn('Block this person', () => send(true), 'secondary danger', 'Ban'),
        ],
  )
}
