// SPDX-License-Identifier: AGPL-3.0-only
import { previewShare } from '../protocol/sharing.js'
import {
  changeItems,
  defaults,
  ownItems,
  pausedUntil,
  publishContent,
  removeDetail,
  reviewAudience,
  sameAudience,
  setDefault,
} from './visibility.js'
import {
  h,
  div,
  row,
  stack,
  title,
  sub,
  p,
  fine,
  strong,
  input,
  label,
  check,
  area,
  btn,
  submit,
  form,
  warn,
  note,
  link,
  toast,
  errorText,
} from './dom.js'

const levels = [
  ['self', 'Only me'],
  ['direct', 'Direct connections'],
  ['two', 'Within 2 steps'],
  ['three', 'Within 3 steps'],
  ['network', 'My network'],
  ['custom', 'Choose people…'],
  ['public', 'Public'],
]
const times = [
  [3600000, '1 hour'],
  [86400000, '1 day'],
  [604800000, '1 week'],
]
const scope = (value) => (Array.isArray(value) ? 'custom' : value)
const count = (n) => (n === 1 ? '1 person' : n + ' people')
const until = (n) =>
  new Date(n).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
const name = (s, id) => s.person(id)?.name ?? 'Unavailable profile'
export const audienceName = (value) =>
  Array.isArray(value)
    ? count(value.length) + ' you chose'
    : (levels.find(([id]) => id === value)?.[1] ?? 'Check audience')
const option = (value, label, selected) => h('option', { value, selected }, label)
const select = (key, entries, current) =>
  h(
    'select',
    { name: key },
    entries.map(([v, caption]) => option(v, caption, current === v)),
  )
const readerList = (s, people) =>
  h(
    'ul',
    { class: 'readerList' },
    people.map((id) =>
      h('li', null, h('bdi', null, name(s, id)), fine(s.person(id)?.code?.slice(0, 8) ?? '')),
    ),
  )

function choosePeople(a, selected, update, limit, required) {
  const { s } = a
  const choices = [...new Set([...selected, ...s.paths.keys()])]
    .filter(
      (k) =>
        k !== s.user &&
        (selected.has(k) || ((!limit || limit.includes(k)) && s.net.canMessage(s.user, k))),
    )
    .sort((x, y) => name(s, x).localeCompare(name(s, y)) || x.localeCompare(y))
  if (!choices.length) return fine('Link with someone first, or choose Only me.')
  const search = input('readerSearch', 'Find a name', {
    type: 'search',
    'aria-label': 'Find a reader',
  })
  const list = div('readerChoices')
  const names = new Map()
  for (const id of choices) names.set(name(s, id), (names.get(name(s, id)) ?? 0) + 1)
  for (const id of choices) {
    const who = name(s, id)
    const description =
      names.get(who) > 1 ? who + ' · ' + (s.person(id)?.code?.slice(0, 8) ?? '') : who
    list.append(
      check('reader', div('', h('bdi', null, description), fine(a.v.distance(id))), {
        value: id,
        checked: selected.has(id),
        disabled: id === required,
        'aria-label': description,
        onchange: (e) => {
          if (e.target.checked) selected.add(id)
          else selected.delete(id)
          update()
        },
      }),
    )
  }
  search.oninput = () => {
    const query = search.value.trim().toLocaleLowerCase()
    for (const row of list.children)
      row.hidden = !row.textContent.toLocaleLowerCase().includes(query)
  }
  return div('peoplePicker', choices.length > 6 && search, list)
}

// Keep the exact reviewed snapshot until the person actively changes it.
// Never silently recalculate a larger audience while text is being edited.
export function picker(
  a,
  {
    rule = defaults(a.s).rule,
    caption = 'Who can see this?',
    changed,
    previousSlots,
    hint = 'Anyone can read this, including people outside your network.',
    limit,
    required,
    displayOnly = false,
    showPublic = true,
  } = {},
) {
  const { s } = a
  const control = select(
    'audience',
    levels
      .filter(([v]) => showPublic || v !== 'public')
      .map(([v, label]) => (required && v === 'self' ? ['pair', 'Just us'] : [v, label])),
    required &&
      (rule === 'self' || (Array.isArray(rule) && rule.length === 1 && rule[0] === required))
      ? 'pair'
      : scope(rule),
  )
  const selected = new Set(Array.isArray(rule) ? rule : [])
  if (required) selected.add(required)
  const list = div('')
  const summary = div('readerSummary')
  summary.setAttribute('aria-live', 'polite')
  const field = div('readerField', label(caption, control), list, summary)
  let expected,
    problem,
    current,
    first = true
  const change = (edited) => {
    current =
      control.value === 'custom'
        ? [...selected].sort()
        : control.value === 'pair'
          ? [required]
          : control.value
    summary.replaceChildren()
    problem = null
    expected = undefined
    try {
      if (current === 'public') {
        expected = 'public'
        if (hint) summary.append(fine(hint))
      } else {
        expected = previewShare(s.net, s.user, current)
        const others = expected.members.filter((id) => id !== s.user)
        if (limit && others.some((id) => !limit.includes(id)))
          throw Error('Choose people who can already see this profile card.')
        if (required && !others.includes(required))
          throw Error('Choose a group that includes ' + name(s, required) + ', or choose Just us.')
        const info = displayOnly
          ? count(others.length) + ' included · Show names'
          : others.length
            ? count(others.length) + ' can see this · Show names'
            : current === 'self'
              ? 'Only on your devices'
              : 'Only you so far. No one else qualifies yet.'
        if (!displayOnly || others.length)
          summary.append(
            h(
              'details',
              { class: 'readerInfo' },
              h('summary', null, info),
              others.length > 0 && readerList(s, others),
              !displayOnly &&
                fine(
                  'Encrypted for ' +
                    expected.slots.length +
                    (expected.slots.length === 1 ? ' device' : ' devices') +
                    ' including yours. People who join later won’t see this. Anyone with an update can see who received it.',
                ),
            ),
          )
        if (first && previousSlots && expected.slots.join() !== previousSlots.join())
          throw Error('The people or devices have changed. Check who will see this.')
      }
    } catch (error) {
      problem = error
      summary.replaceChildren(warn(errorText(error)))
      if (!Array.isArray(current) || current.length)
        summary.append(btn('Check again', () => change(true), 'text'))
    }
    first = false
    changed?.(current, !problem && expected, edited)
  }
  function render(edited) {
    list.replaceChildren()
    if (control.value === 'custom')
      list.append(choosePeople(a, selected, () => change(true), limit, required))
    change(edited)
  }
  control.onchange = () => render(true)
  render(false)
  return {
    field,
    rule: () => current,
    get() {
      if (problem) throw problem
      try {
        reviewAudience(s, expected)
      } catch (err) {
        problem = err
        summary.replaceChildren(
          warn(errorText(err)),
          btn('Review readers', () => change(true), 'text'),
        )
        throw err
      }
      return expected
    },
  }
}

export function agreementReaders(s, members, proposed = false) {
  const others = members.filter((id) => id !== s.user)
  return h(
    'details',
    { class: 'readerInfo', open: proposed && others.length > 1 },
    h(
      'summary',
      null,
      others.length === 1
        ? 'Just the two of you'
        : (proposed ? 'Who would see this · ' : 'Agreed readers · ') + members.length,
    ),
    readerList(s, members),
  )
}
export function audienceLabel(a, e) {
  const access = e.access
  const hidden = pausedUntil(a.s, e.id)
  if (!access && !hidden && e.author !== a.me) return
  const remaining = hidden && a.s.shared.paused.get(e.id).readers
  const caption = hidden
    ? (remaining.length ? 'Limited until ' : 'Hidden until ') + until(hidden)
    : !access
      ? 'Public'
      : e.author === a.me
        ? audienceName(access.rule)
        : 'Shared with ' + count(access.members.length - 1)
  if (!access && !hidden) return fine(caption)
  const peers = access?.members.filter((id) => id !== access.author)
  return h(
    'details',
    { class: 'readerInfo' },
    h('summary', null, caption),
    hidden && fine('Other people can still have copies.'),
    remaining?.length > 0 && [
      fine('Still shown to existing readers on this list'),
      readerList(a.s, remaining),
    ],
    hidden && fine('Usual audience · ' + audienceName(access?.rule ?? 'public')),
    peers?.length > 0 && readerList(a.s, peers),
    access &&
      fine(
        peers.length
          ? 'These people and the author can read this version.'
          : 'Encrypted for your devices.',
      ),
  )
}

export function privacy(a, m, signal) {
  const { s } = a
  const { rule, usual, until: expiry } = defaults(s)
  const list = div('', fine('Finding your posts and profile details…'))
  const selected = (m.selection ??= new Set())
  const button = btn(
    'Review changes',
    () => {
      const chosen = entries.filter((item) => selected.has(item.id))
      if (chosen.length) a.show('changeAudience', { items: chosen })
    },
    'primary',
    'ChevronRight',
  )
  let entries = []
  const total = fine('')
  function update() {
    button.disabled = !selected.size
    total.textContent = selected.size + ' selected'
  }
  update()
  const group = select(
    'kind',
    [
      ['all', 'All items'],
      ['post', 'Posts'],
      ['profile', 'Profile details'],
      ['pet', 'Pets'],
      ['community', 'Communities'],
    ],
    m.filter ?? 'all',
  )
  const all = check('allItems', 'Select all', {
    onchange: (ev) => {
      for (const box of list.querySelectorAll('input:not(:disabled)')) {
        box.checked = ev.target.checked
        if (box.checked) selected.add(box.value)
        else selected.delete(box.value)
      }
      update()
    },
  })
  const allBox = all.querySelector('input')
  function paint() {
    const filtered = entries.filter(
      ({ value }) =>
        group.value === 'all' ||
        group.value === (value.card?.kind ?? (value.kind === 'post' ? 'post' : 'profile')),
    )
    list.replaceChildren()
    const active = filtered.filter((e) => !e.original)
    allBox.disabled = active.length === 0
    allBox.checked = !!active.length && active.every((item) => selected.has(item.id))
    if (!filtered.length) list.append(fine('Nothing here yet.'))
    for (const item of filtered) {
      const { value, id } = item
      const paused = pausedUntil(s, id)
      const kind =
        value.card?.kind === 'pet'
          ? 'Pet'
          : value.card
            ? 'Community'
            : item.time
              ? new Date(item.time).toLocaleDateString()
              : 'Profile'
      list.append(
        check(
          'item',
          div(
            'itemName',
            h('bdi', null, item.title),
            fine(
              item.original
                ? 'Use your original device'
                : kind +
                    ' · ' +
                    (paused
                      ? (s.shared.paused.get(id).readers.length
                          ? 'Limited until '
                          : 'Hidden until ') + until(paused)
                      : audienceName(item.rule)),
            ),
          ),
          {
            value: id,
            'aria-label': item.title.slice(0, 100),
            disabled: item.original,
            checked: selected.has(id),
            onchange: (ev) => {
              if (ev.target.checked) selected.add(id)
              else selected.delete(id)
              allBox.checked = active.every((item) => selected.has(item.id))
              update()
            },
          },
        ),
      )
    }
    update()
  }
  group.onchange = () => {
    m.filter = group.value
    selected.clear()
    paint()
  }
  void ownItems(s)
    .then((items) => {
      if (signal.aborted) return
      entries = items
      for (const id of selected) if (!items.some((item) => id === item.id)) selected.delete(id)
      paint()
    })
    .catch((error) => list.replaceChildren(warn(errorText(error))))
  return stack(
    title('Privacy'),
    div(
      'privacyDefault',
      div(
        '',
        strong('New posts and profile details'),
        fine(audienceName(rule)),
        expiry && fine('Until ' + until(expiry) + ', then ' + audienceName(usual)),
      ),
      btn('Change default', () => a.show('defaultAudience'), 'text'),
    ),
    sub('Already shared'),
    s.shared.missing.size > 0 &&
      note(
        'For missing items, choose Devices → Send update on your older device and include restricted items.',
      ),
    div('privacyTools', group, all),
    div('privacyItems', list),
    div('privacyTools', total, button),
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'What stays public?'),
      p(
        'Your display name, profile code, links, reports, blocks and public activity are in the shared history. People can see who receives an encrypted item.',
      ),
      p(
        'Relationships and shared memberships need both people’s agreement. Manage them on your profile.',
      ),
      link('guide.html#privacy', 'How sharing works'),
    ),
  )
}

export function defaultAudience(a) {
  const { s } = a
  const { rule, usual, until: expiry } = defaults(s)
  const audience = picker(a, { rule, caption: 'Start with' })
  return stack(
    title('Default audience'),
    p(
      'You can choose a different audience each time. Existing items and saved drafts keep their own settings.',
    ),
    form(
      async (d) => {
        audience.get()
        await setDefault(s, audience.rule(), Number(d.get('duration')))
        a.back()
        toast('Default saved.')
      },
      audience.field,
      label('Use this default for', select('duration', [[0, 'From now on'], ...times], 0)),
      fine(
        'A temporary choice goes back to ' +
          audienceName(usual) +
          '. Anything you share keeps the audience you chose.',
      ),
      submit('Save default', 'Check'),
    ),
    expiry &&
      btn(
        'End temporary default',
        async () => {
          await setDefault(s, usual)
          a.back()
        },
        'text',
      ),
  )
}

export function changeAudience(a, m, signal) {
  const target = div('', fine('Checking your items…'))
  m.keep = () => m.busy
  void ownItems(a.s)
    .then((all) => {
      if (signal.aborted) return
      const ids = m.items?.map((e) => e.id) ?? [m.id]
      const items = all.filter((item) => ids.includes(item.id))
      if (items.length !== ids.length || !items.length)
        return target.replaceChildren(warn('An item changed. Select it again.'))
      target.replaceChildren(review(a, m, items))
    })
    .catch((e) => target.replaceChildren(warn(errorText(e))))
  return stack(title('Change audience'), target)
}
function review(a, m, items) {
  const { s } = a
  const one = items.length === 1
  const shared = items.some((item) => item.multiple)
  const active = items.some((item) => pausedUntil(s, item.id))
  const actions = [
    ...(!shared ? [['change', 'Change audience']] : []),
    ...times.map(([n, label]) => [String(n), 'Hide for ' + label]),
    ...(active ? [['0', 'Show again now']] : []),
  ]
  const mode = select('action', actions, active ? '0' : actions[0][0])
  const go = submit('Save changes', 'Check', 'primary', 'Saving…')
  const fields = div('reviewFields')
  const info = div('sharingAdvice')
  let audience
  function update() {
    const permanent = mode.value === 'change'
    fields.replaceChildren()
    if (mode.value === '0') {
      go.disabled = false
      go.lastChild.textContent = 'Show again'
      info.replaceChildren(
        fine('Show these items to their usual readers when they get your update.'),
      )
      return
    }
    if (!permanent)
      info.replaceChildren(
        note(
          'Updated apps will hide these items from other readers until time runs out. Earlier copies stay readable.',
        ),
        fine(
          'This can only narrow the current audience. The list of people you include is public.',
        ),
      )
    audience = picker(a, {
      caption: permanent ? 'Who can see this?' : 'Who can still see this?',
      rule: permanent && one ? items[0].rule : 'self',
      previousSlots: permanent && one && items[0].access?.record.box.keys.map((k) => k.slot),
      displayOnly: !permanent,
      showPublic: permanent,
      hint: '',
      changed(rule, expected) {
        const unchanged = expected && permanent && items.every((e) => sameAudience(e, expected))
        go.disabled = !expected || !!unchanged
        if (!permanent) {
          go.lastChild.textContent = rule === 'self' ? 'Hide temporarily' : 'Limit temporarily'
          return
        }
        go.lastChild.textContent = rule === 'public' ? 'Share publicly' : 'Save changes'
        if (!expected || unchanged) {
          info.replaceChildren()
          if (unchanged) info.append(fine('This is already the current audience.'))
          return
        }
        const updates = items.filter((e) => !sameAudience(e, expected))
        info.replaceChildren(
          warn(
            rule === 'public'
              ? 'Anyone can read this, even outside your network. People can keep earlier copies.'
              : updates.some((e) => !e.access)
                ? 'People can keep earlier copies. Public versions stay in the shared history.'
                : 'People can keep earlier copies. They won’t receive the new version unless you include them.',
          ),
        )
        if (updates.some((e) => e.value.kind === 'post'))
          info.append(
            fine('Posts start fresh. Replies, votes and bookmarks stay with the old version.'),
          )
        if (updates.some((e) => e.album)) info.append(fine('Photos keep their own audiences.'))
        if (updates.some((e) => e.value.kind === 'card' && (!e.access || rule === 'public')))
          info.append(
            fine('A new card replaces the old one. Invitations and photo links won’t move.'),
          )
      },
    })
    fields.append(audience.field)
  }
  mode.onchange = update
  update()
  return form(
    async (d) => {
      const mode = d.get('action')
      const temporary = mode !== 'change'
      m.busy = true
      try {
        await changeItems(
          s,
          items,
          mode === '0' ? null : audience.get(),
          temporary ? Number(mode) : undefined,
        )
        if (a.modal === m) {
          a.dismiss()
          toast(
            s.browser && !s.demo && !s.prefs.live
              ? 'Saved here. Exchange updates to share the change.'
              : 'Changes saved.',
          )
        }
      } finally {
        m.busy = false
      }
    },
    one
      ? div('itemName', strong(items[0].title), fine('Now · ' + audienceName(items[0].rule)))
      : h(
          'details',
          { class: 'readerInfo' },
          h('summary', null, items.length + ' items selected'),
          items.map((e) => div('itemName', h('bdi', null, e.title), fine(audienceName(e.rule)))),
        ),
    shared &&
      note(
        'A shared card can be hidden here. Changing its readers would affect someone else’s profile.',
      ),
    label('What would you like to do?', mode),
    fields,
    info,
    go,
  )
}

export function addDetail(a) {
  const audience = picker(a)
  return stack(
    title('Add a profile detail'),
    form(
      async (d) => {
        const value = { kind: 'detail', label: d.get('label').trim(), text: d.get('text').trim() }
        await publishContent(a.s, value, audience.get())
        a.back()
        toast('Detail added.')
      },
      label('Label', input('label', 'For example, Hometown', { required: true, maxlength: 48 })),
      label(
        'Details',
        area('text', 'What would you like to share?', { required: true, maxlength: 512 }),
      ),
      audience.field,
      submit('Add to my profile', 'Plus', 'primary', 'Saving…'),
    ),
  )
}

export function detailOptions(a, m) {
  const entry = a.s.shared.details.get(m.id)
  if (entry?.author !== a.me) return warn('This detail is unavailable.')
  return stack(
    title(entry.value.label),
    p(entry.value.text),
    audienceLabel(a, entry),
    btn('Change audience', () => a.show('changeAudience', { id: m.id }), 'secondary', 'Users'),
    fine('People may still have earlier copies.'),
    btn(
      'Remove detail',
      async () => {
        await removeDetail(a.s, m.id)
        a.back()
      },
      'text danger',
      'Trash2',
    ),
  )
}
