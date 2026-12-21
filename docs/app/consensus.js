// SPDX-License-Identifier: AGPL-3.0-only
import { consensus, positions, response } from '../protocol/consensus.js'
import {
  h,
  div,
  stack,
  row,
  p,
  strong,
  fine,
  sub,
  title,
  icon,
  face,
  btn,
  tool,
  form,
  label,
  input,
  area,
  submit,
  age,
  empty,
  note,
  warn,
  toast,
} from './dom.js'

const relationNames = {
  support: 'Support',
  challenge: 'Challenge',
  steelman: 'Stronger version',
  alternative: 'Alternative',
}
const guidance = {
  support: 'What evidence makes this point stronger?',
  challenge: 'What is the strongest reason to doubt this point?',
  steelman: 'Put their argument in its strongest fair form, even if you disagree.',
  alternative: 'What other explanation would fit the evidence?',
}
const labels = { agree: 'Agree', unsure: 'Unsure', disagree: 'Disagree' }
const number = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')
const percent = (x) =>
  x > 0 && x < 0.01 ? '<1%' : x < 1 && x > 0.99 ? '>99%' : Math.round(x * 100) + '%'
export function by(a, item) {
  return row(
    btn(
      [face(a.s, item.author, 26), a.s.person(item.author).name],
      () => a.show('profile', { id: item.author }),
      'pointBy',
    ),
    fine(age(item.time)),
  )
}
function totals(s) {
  return (
    number(s.count, 'response') +
    (s.branches ? ' · via ' + number(s.branches, 'direct contact') : '')
  )
}
export function meter(score) {
  const { agreement, weight, weighted } = score
  return div(
    'consensusMeter',
    div(
      'meterHead',
      strong(
        agreement == null
          ? score.count
            ? score.mine && score.count === 1
              ? 'Only your response so far'
              : 'No responses count toward your score yet'
            : 'No responses yet'
          : percent(agreement) + ' weighted agreement',
      ),
      score.count > 0 && fine(totals(score)),
    ),
    weight > 0 &&
      div(
        'consensusBar',
        positions.map((value) =>
          h('span', {
            class: value,
            style: 'width:' + (100 * weighted[value]) / weight + '%',
            'aria-hidden': 'true',
          }),
        ),
      ),
    weight > 0 &&
      div(
        'meterLegend',
        positions.map((value) =>
          h(
            'small',
            null,
            h('i', { class: value }),
            labels[value] + ' ' + percent(weighted[value] / weight),
          ),
        ),
      ),
    score.mine && fine('Your response is public and stays out of your score.'),
  )
}
function breakdown(a, m, item, score) {
  const open = (m.breakdowns ??= new Set())
  const details = h(
    'details',
    { class: 'breakdown', open: open.has(item.id) },
    h('summary', null, 'Who counted and why'),
    div(
      'stack',
      p('Raw responses · ' + positions.map((v) => labels[v] + ' ' + score.raw[v]).join(' · ')),
      fine('Percentages are rounded. Even unanimous agreement can be wrong.'),
      p(
        'Your own response is left out of the percentages. People closer to you count more. Each direct contact gets at most one share, even when many people respond through them. Every extra step halves the weight.',
      ),
      item.subject &&
        p(
          'A path through the person under review adds no weight. Anyone may respond to the concern.',
        ),
      (score.excluded &&
        fine(number(score.excluded, 'response') + ' with no weight in your score.')) ||
        null,
      div('reviewSources'),
      h(
        'a',
        {
          href: 'guide.html#agreement',
          class: 'text',
          target: '_blank',
          rel: 'noopener noreferrer',
        },
        'How agreement works ↗',
      ),
    ),
  )
  const draw = () => {
    if (!details.open) return
    const panel = details.querySelector('.reviewSources')
    let limit = 12
    function fill() {
      panel.replaceChildren(
        ...score.responses.slice(0, limit).map((r) => {
          const route = r.self
            ? 'Your view'
            : !r.strength
              ? 'No weight'
              : r.distance === 1
                ? 'Direct link'
                : number(r.distance, 'step') + ' via ' + a.s.person(r.branch).name
          return div(
            'sourceRow',
            btn(a.s.person(r.author).name, () => a.show('profile', { id: r.author }), 'text'),
            fine(labels[r.position] + ' · ' + route),
          )
        }),
      )
      if (limit < score.count)
        panel.append(
          btn(
            'More responses',
            () => {
              limit += 12
              fill()
            },
            'text',
          ),
        )
    }
    fill()
  }
  details.addEventListener('toggle', () => {
    if (!details.isConnected) return
    if (details.open) {
      open.add(item.id)
      draw()
    } else open.delete(item.id)
  })
  if (details.open) draw()
  return details
}
export function claimCard(a, root) {
  const score = a.v.debates.summary(root)
  return div(
    'panel stack claimCard',
    by(a, root),
    btn(
      root.withdrawn ? 'Withdrawn claim' : root.value.text,
      () => a.show('debate', { id: root.id }),
      'claimTitle',
    ),
    !root.withdrawn && meter(score),
    btn(
      ['Explore arguments', fine(number(root.descendants, 'point'))],
      () => a.show('debate', { id: root.id }),
      'text argumentLink',
      'MessagesSquare',
      { 'aria-label': 'Explore arguments', 'aria-description': number(root.descendants, 'point') },
    ),
  )
}
function claimText(a, item) {
  if (item.withdrawn) return 'Withdrawn by the author'
  if (item.value.type === 'report') return item.value.reason + ' · ' + a.s.person(item.subject).name
  return item.value.text
}
function accessible(a, item) {
  if (!item) return false
  if (item.value.type === 'axis') return a.v.languages.versions.has(item.value.target)
  return true
}
function speak(a, id, position, expected) {
  return a.s.send(() => {
    const current = a.v.debates.points.get(id)
    if (!accessible(a, current) || current.stances.get(a.me)?.id !== expected)
      throw Error('Review the latest responses first.')
    return response(current, a.me, position)
  })
}
export function evaluate(a, m, item) {
  const score = a.v.debates.summary(item)
  const canRate = (item.evaluated ?? item.author) !== a.me
  return div(
    'evaluate',
    meter(score),
    breakdown(a, m, item, score),
    canRate &&
      div(
        'stanceRow',
        positions.map((pos) =>
          btn(
            labels[pos],
            () => speak(a, item.id, pos, item.stances.get(a.me)?.id),
            'stance ' + pos,
            score.mine === pos ? 'Check' : null,
            {
              'aria-pressed': String(score.mine === pos),
              disabled: a.s.offline || a.s.frozen || score.mine === pos,
            },
          ),
        ),
      ),
    canRate &&
      score.mine &&
      btn(
        'Withdraw response',
        () => speak(a, item.id, null, item.stances.get(a.me).id),
        'text',
        'Undo2',
      ),
    !canRate &&
      fine(
        item.evaluated
          ? 'You can’t assess your own translation.'
          : 'This is your statement. Others can assess it.',
      ),
  )
}
function source(citation) {
  let url
  try {
    const u = new URL(citation)
    if (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !/[\s\u202A-\u202E\u2066-\u2069]/u.test(citation)
    )
      url = u
  } catch {
    /* Plain citation */
  }
  return div(
    'pointSource',
    icon('BookOpen'),
    url
      ? h(
          'a',
          { href: url.href, target: '_blank', rel: 'noreferrer noopener' },
          url.hostname + ' ↗',
        )
      : h('span', { dir: 'auto' }, citation),
  )
}
function renderPoint(a, m, item, focus) {
  const own = item.author === a.me
  const isRoot = item === focus
  const collapsed = m.collapsed.has(item.id)
  const label =
    relationNames[item.value.relation] ||
    { report: 'Public report', axis: 'Review criterion', claim: 'Claim' }[item.value.type]
  const head = div(
    'pointHead',
    !isRoot &&
      tool(collapsed ? 'Expand point' : 'Collapse point', collapsed ? 'Plus' : 'Minus', () => {
        if (collapsed) m.collapsed.delete(item.id)
        else m.collapsed.add(item.id)
        a.renderModal(true)
      }),
    h('span', { class: 'relation ' + (item.value.relation || 'claim') }, label),
    by(a, item),
  )
  const box = h(
    'article',
    {
      class: 'argument' + (isRoot ? ' proposition' : ''),
      'data-point': item.id,
      style: '--depth:' + Math.min(item.depth - focus.depth - 1, 3),
    },
    head,
    h(isRoot ? 'h3' : 'p', { class: 'pointText', dir: 'auto' }, claimText(a, item)),
  )
  if (collapsed) {
    box.append(fine(number(item.descendants, 'nested point')))
    return box
  }
  if (item.withdrawn) return box
  if (item.value.source) box.append(source(item.value.source))
  box.append(
    evaluate(a, m, item),
    div(
      'row wrapRow',
      btn('Add a point', () => a.show('idea', { parent: item.id }), 'text', 'Reply'),
      a.v.languages.originals.has(item.id) &&
        btn('Translate', () => a.show('translate', { id: item.id }), 'subtle', 'Globe'),
      own &&
        item.value.type !== 'report' &&
        btn('Withdraw point', () => a.show('withdrawPoint', { id: item.id }), 'subtle'),
      !isRoot &&
        item.children.length > 0 &&
        btn('Focus here', () => a.show('debate', { id: item.id }), 'subtle', 'ArrowUpRight'),
    ),
  )
  return box
}
export function debate(a, m) {
  const view = a.v.debates
  const focus = view.points.get(m.id)
  const root = view.points.get(focus?.root)
  if (!focus || !accessible(a, root)) return warn('This discussion is no longer available.')
  m.collapsed ??= new Set()
  const target = a.s.net.events.get(root.value.target)
  const panel = div(
    'stack debate',
    title(focus.subject ? 'Review a concern' : focus === root ? 'Consensus' : 'This argument'),
    focus.subject &&
      warn(
        'This is an allegation. Discuss the behavior without sharing private details. Responses never block a person.',
      ),
    fine(
      'Your network’s view. Agreement can be mistaken. Responses are public and stay in history.',
    ),
    focus !== root &&
      btn('Show full discussion', () => a.show('debate', { id: root.id }), 'text', 'ArrowUpRight'),
    target?.body.type === 'post' &&
      btn('Read original post', () => a.show('post', { id: target.id }), 'text', 'FileText'),
    renderPoint(a, m, focus, focus),
    row(sub('Arguments'), fine(number(focus.descendants, 'point'))),
  )
  if (!focus.children.length)
    panel.append(fine('No arguments yet. What is the strongest case for another view?'))
  const queue = [...focus.children].reverse()
  let count = 0
  while (queue.length && count++ < (m.limit ?? 12)) {
    const item = queue.pop()
    panel.append(renderPoint(a, m, item, focus))
    if (!m.collapsed.has(item.id))
      for (let i = item.children.length - 1; i >= 0; i--) queue.push(item.children[i])
  }
  if (queue.length)
    panel.append(
      btn(
        'More points',
        () => {
          m.limit = (m.limit ?? 12) + 12
          a.renderModal(true)
        },
        'secondary',
      ),
    )
  return panel
}
export function idea(a, m) {
  const prior = a.v.debates.points.get(m.parent)
  if (m.parent && !prior) return warn('This point is unavailable.')
  const choice = h(
    'select',
    { name: 'relation' },
    Object.entries(relationNames).map(([key, text]) => h('option', { value: key }, text)),
  )
  const guidanceText = fine(guidance.support)
  choice.addEventListener('change', () => (guidanceText.textContent = guidance[choice.value]))
  const target = m.target && a.v.languages.originals.get(m.target)
  if (m.target && !target) return warn('This source is no longer available.')
  const submitText = prior ? 'Publish point' : 'Publish claim'
  return stack(
    title(prior ? 'Add a point' : 'Start a claim'),
    prior && note(claimText(a, prior)),
    target && note('About “' + target.text.slice(0, 180) + '”'),
    !prior &&
      p(
        'Write one statement people can check. Include the time, place or conditions that could change the answer.',
      ),
    form(
      async (data) => {
        const text = data.get('statement').trim(),
          source = data.get('source').trim()
        const value = { text, ...(source ? { source } : {}) }
        const result = await a.s.send(() => {
          if (prior) {
            const current = a.v.debates.points.get(prior.id)
            if (
              !current ||
              current.withdrawn ||
              !accessible(a, a.v.debates.points.get(current.root))
            )
              throw Error('The parent point changed. Review it first.')
            return consensus.event({
              ...value,
              type: 'point',
              parent: prior.id,
              relation: data.get('relation'),
            })
          }
          if (target && !a.v.languages.originals.has(m.target))
            throw Error('The source is no longer available.')
          return consensus.event({
            ...value,
            type: 'claim',
            ...(m.target ? { target: m.target } : {}),
          })
        })
        if (a.modal !== m) return
        a.back()
        if (!prior) a.show('debate', { id: result.id })
        else {
          const item = a.dialog.querySelector('[data-point="' + result.id + '"]')
          if (item) item.scrollIntoView({ block: 'center' })
          else a.show('debate', { id: result.id })
        }
      },
      prior && label('How does it relate?', choice),
      prior && guidanceText,
      label(
        prior ? 'Your point' : 'Claim',
        area('statement', prior ? 'Make one clear point…' : 'What should we check?', {
          dir: 'auto',
          required: true,
          maxlength: 1400,
          autofocus: true,
        }),
      ),
      label(
        'Source or observation · optional',
        area('source', 'A citation, an https link or what you saw firsthand', {
          dir: 'auto',
          rows: 2,
          maxlength: 400,
        }),
      ),
      fine(
        'Your name, words and source become public. Never share confidential or identifying details about others.',
      ),
      submit(submitText, 'Send'),
    ),
  )
}
export function withdrawPoint(a, m) {
  const item = a.v.debates.points.get(m.id)
  if (!item || item.author !== a.me || item.value.type === 'report')
    return warn('Only the author can withdraw this contribution.')
  return stack(
    title('Withdraw this point?'),
    p(claimText(a, item)),
    fine('The original stays in signed history. Replies remain visible.'),
    btn(
      'Confirm withdrawal',
      async () => {
        await a.s.send(consensus.event({ type: 'withdraw', point: item.id }))
        a.back()
        toast('Withdrawn.')
      },
      'secondary danger',
    ),
  )
}
export function related(a, m) {
  const target = a.v.languages.originals.get(m.id)
  if (!target) return warn('This source is unavailable.')
  const roots = (a.v.debates.attached.get(m.id) ?? []).filter((p) => p.value.type === 'claim')
  return stack(
    title('Check a claim'),
    p(target.text.slice(0, 220)),
    btn('Start a claim', () => a.show('idea', { target: target.id }), 'primary', 'Plus'),
    !roots.length &&
      empty(
        'MessagesSquare',
        'No claims yet',
        'Pick one statement from this conversation to discuss.',
      ),
    roots.slice(0, m.limit ?? 6).map((root) => claimCard(a, root)),
    roots.length > (m.limit ?? 6) &&
      btn(
        'More claims',
        () => {
          m.limit = (m.limit ?? 6) + 6
          a.renderModal(true)
        },
        'secondary',
      ),
  )
}
