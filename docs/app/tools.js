// SPDX-License-Identifier: AGPL-3.0-only

import { tools, toolbox, entryFor } from '../protocol/tools.js'
import {
  h,
  div,
  stack,
  title,
  sub,
  p,
  strong,
  fine,
  link,
  note,
  person,
  empty,
  icon,
  btn,
  label,
  form,
  input,
  area,
  submit,
  toast,
  copyText,
} from './dom.js'

const count = (n) => n + (n === 1 ? ' entry' : ' entries')
const byTime = (x, y) => y.time - x.time || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)
const templates = [
  [
    'Potluck',
    'What are you bringing to share?',
    [['Dish'], ['Course', 'Starter', 'Main', 'Side', 'Dessert', 'Drinks']],
  ],
  ['Lending shelf', 'What could you lend or borrow?', [['Item'], ['Looking to', 'Lend', 'Borrow']]],
  [
    'Skill swap',
    'What would you like to teach or learn?',
    [['Skill'], ['I can', 'Teach', 'Learn', 'Do both']],
  ],
]
function template([title = '', purpose = '', fields = [['']]] = []) {
  return {
    type: 'list',
    title,
    purpose,
    fields: fields.map(([label, ...options]) => ({ label, options })),
  }
}
const unavailable = () =>
  stack(
    title('List unavailable'),
    p(
      'This list may have closed or you may have lost a link. You can still withdraw your own answers in My entries.',
    ),
  )
const fresh = (a) => toolbox(a.s.net, a.me, a.s.prefs)
const published = () =>
  note(
    strong('This is public. '),
    'Anyone with a copy of the network history can keep your name and answers, even after an edit or withdrawal. Leave out passwords, addresses and private details.',
  )

export function toolDirectory(a, tabs) {
  const { lists, mine } = a.v.tools
  const pinned = a.s.prefs.pinnedTools
  const items = [...lists.values()].sort(
    (x, y) => Number(pinned.has(y.id)) - Number(pinned.has(x.id)) || byTime(x, y),
  )
  const hasEntries = [...mine.values()].some((e) => e.value.answers)
  const query = input('findList', 'Search lists, creators or fields', {
    value: a.exploreQuery ?? '',
    type: 'search',
    'aria-label': 'Find a list',
  })
  const results = stack()
  function draw() {
    a.exploreQuery = query.value
    const term = query.value.toLocaleLowerCase().trim()
    const matches = items.filter(
      ({ author, value: v, id }) =>
        id === query.value.trim() ||
        [a.s.person(author).name, v.title, v.purpose, ...v.fields.map((f) => f.label)].some((s) =>
          s.toLocaleLowerCase().includes(term),
        ),
    )
    const limit = a.exploreLimit ?? 6
    results.replaceChildren(
      ...matches.slice(0, limit).map(({ author, id, value: v, entries }) =>
        div(
          'panel stack sharedTool',
          div(
            'row toolHeading',
            icon('ListChecks'),
            sub(h('bdi', null, v.title)),
            pinned.has(id) && fine(icon('Bookmark'), 'Pinned'),
          ),
          p(h('bdi', null, v.purpose)),
          fine(
            'By ',
            h('bdi', null, a.s.person(author).name),
            ' · ',
            a.v.distance(author),
            ' · ',
            count(entries.size),
          ),
          div(
            'row wrapRow',
            btn(
              'Open list',
              () => a.show('sharedList', { id }),
              'secondary compact',
              'ArrowRight',
              { 'aria-label': 'Open ' + v.title },
            ),
            entries.has(a.me) && fine('You added an entry'),
          ),
        ),
      ),
    )
    if (!matches.length)
      results.append(
        empty(
          'ListChecks',
          term ? 'No matching lists' : 'Start a shared list',
          term
            ? 'Try a name or field, or clear the search.'
            : 'Plan a potluck, swap skills or make your own. Each person can add and update one entry.',
          !term && btn('Choose a template', () => a.show('makeList'), 'secondary compact'),
        ),
      )
    if (matches.length > limit)
      results.append(
        btn(
          'More lists',
          () => {
            a.exploreLimit = limit + 6
            draw()
          },
          'secondary',
        ),
      )
  }
  query.oninput = () => {
    a.exploreLimit = 6
    draw()
  }
  draw()
  return div(
    'explore',
    div(
      'feedHead',
      h('h1', null, 'Explore'),
      btn('New list', () => a.show('makeList'), 'primary compact', 'Plus'),
    ),
    tabs,
    stack(
      p(
        'Use a list someone shared or make one for your network. ',
        link('guide.html#tools', 'How lists work'),
      ),
      hasEntries && btn('My entries', () => a.show('myEntries'), 'text', 'ListChecks'),
      items.length > 0 && div('search', icon('Search'), query),
      results,
    ),
  )
}

function pin(a, id) {
  const active = a.s.prefs.pinnedTools.has(id)
  return btn(
    active ? 'Unpin' : 'Pin to Tools',
    () =>
      a.s.changePreferences((prefs) => {
        if (active) prefs.pinnedTools.delete(id)
        else if (a.v.tools.lists.has(id)) prefs.pinnedTools.add(id)
      }),
    'text',
    'Bookmark',
    { 'aria-pressed': String(active) },
  )
}

const details = (fields, answers) =>
  h(
    'dl',
    { class: 'answerList' },
    fields.map((f, i) => [
      h('dt', null, h('bdi', null, f.label)),
      h('dd', null, h('bdi', null, answers[i])),
    ]),
  )
const removeEntry = (a, id) =>
  btn(
    'Withdraw my entry',
    () => a.show('listAction', { id, mode: 'withdraw', expected: a.v.tools.mine.get(id)?.id }),
    'text danger',
    'Undo2',
  )

export function sharedList(a, m) {
  const list = a.v.tools.lists.get(m.id)
  if (!list) return unavailable()
  const { id, value: v, author, entries } = list
  const own = entries.get(a.me)
  const answers = [...entries.values()].sort(
    (x, y) => Number(y.author === a.me) - Number(x.author === a.me) || byTime(x, y),
  )
  const results = stack()
  const query = input('findEntry', 'Search entries', {
    type: 'search',
    'aria-label': 'Search entries',
    value: m.term ?? '',
  })
  function draw() {
    m.term = query.value
    const term = query.value.trim().toLocaleLowerCase()
    const limit = m.limit ?? 6
    const shown = answers.filter((e) =>
      [a.s.person(e.author).name, ...e.value.answers].some((value) =>
        value.toLocaleLowerCase().includes(term),
      ),
    )
    results.replaceChildren(
      ...shown
        .slice(0, limit)
        .map((e) =>
          div(
            'answerCard',
            person(a, e.author),
            details(v.fields, e.value.answers),
            e.author === a.me && removeEntry(a, id),
          ),
        ),
    )
    if (!shown.length)
      results.append(fine(term ? 'No matching entries.' : 'Be the first to add an entry.'))
    if (shown.length > limit)
      results.append(
        btn(
          'More entries',
          () => {
            m.limit = limit + 6
            draw()
          },
          'secondary',
        ),
      )
  }
  query.oninput = () => {
    m.limit = 6
    draw()
  }
  draw()
  return stack(
    title(h('bdi', null, v.title)),
    person(a, author, null, 'Started this list · ' + a.v.distance(author)),
    p(h('bdi', null, v.purpose)),
    div(
      'row wrapRow',
      btn(
        own ? 'Edit my entry' : 'Add my entry',
        () => a.show('addEntry', { id }),
        'primary compact',
        own ? 'Pencil' : 'Plus',
      ),
      pin(a, id),
    ),
    fine('One public entry per person. Pinning is private.'),
    sub(count(answers.length)),
    answers.length > 0 && div('search', icon('Search'), query),
    results,
    btn(
      'Use this template',
      () => a.show('makeList', { draft: structuredClone(v) }),
      'text',
      'Copy',
    ),
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'Share with another app'),
      p(
        'This ID opens the same list in an app that supports LLAP lists and already has the signed update.',
      ),
      h('code', { class: 'selectable' }, id),
      btn('Copy list ID', () => copyText(id), 'text', 'Copy'),
    ),
    a.me === author &&
      btn(
        'Close list',
        () => a.show('listAction', { id, mode: 'close' }),
        'text danger',
        'CircleStop',
      ),
  )
}

export function myEntries(a, m) {
  const all = [...a.v.tools.mine.values()].filter((e) => e.value.answers).sort(byTime)
  const limit = m.limit ?? 6
  return stack(
    title('My entries'),
    !all.length
      ? fine('No entries to withdraw.')
      : fine('You can withdraw even if the list is closed or you lost a link.'),
    all.slice(0, limit).map((e) => {
      const id = e.value.tool,
        list = a.v.tools.lists.get(id)
      return div(
        'answerCard',
        sub(list ? h('bdi', null, list.value.title) : 'Unavailable list'),
        list
          ? details(list.value.fields, e.value.answers)
          : p(e.value.answers.map((x) => h('bdi', null, x, ' '))),
        div(
          'row wrapRow',
          list && btn('Open list', () => a.show('sharedList', { id }), 'secondary compact'),
          removeEntry(a, id),
        ),
      )
    }),
    all.length > limit &&
      btn(
        'More entries',
        () => {
          m.limit = limit + 6
          a.renderModal(true)
        },
        'secondary',
      ),
  )
}

export function listAction(a, m) {
  const { id, expected } = m
  const closing = m.mode === 'close',
    list = a.v.tools.lists.get(id)
  const check = (index) => {
    if (closing) return index.lists.get(id)?.author === a.me
    return !!expected && index.mine.get(id)?.id === expected && !!index.mine.get(id).value.answers
  }
  if (!check(a.v.tools))
    return stack(title('This list changed'), p('Open it again to see the latest version.'))
  return stack(
    title(closing ? 'Close this list?' : 'Withdraw your entry?'),
    list && sub(h('bdi', null, list.value.title)),
    p(
      closing
        ? 'This closes the list for everyone who receives the update. You can’t reopen it.'
        : 'Your entry will disappear from the current list when others receive the update. You can add a new one later if the list is open.',
    ),
    fine('The signed history still includes previous entries.'),
    btn(
      closing ? 'Close for everyone' : 'Confirm withdrawal',
      async () => {
        await a.s.send(() => {
          const index = fresh(a)
          if (!check(index)) throw Error('This changed on another device. Check again.')
          return closing ? tools.event({ type: 'close', tool: id }) : entryFor(index, id, null)
        })
        if (a.modal !== m) return
        if (closing) a.dismiss()
        else a.back()
        toast(closing ? 'List closed.' : 'Entry withdrawn.')
      },
      'secondary danger',
    ),
    btn('Cancel', () => a.back(), 'text'),
  )
}

export function addEntry(a, m) {
  const { id } = m,
    list = a.v.tools.lists.get(id)
  if (!list) return unavailable()
  const v = list.value
  const previous = a.v.tools.mine.get(id)
  const answers = previous?.value.answers
  return stack(
    title(answers ? 'Edit my entry' : 'Add my entry'),
    sub(h('bdi', null, v.title)),
    fine('Shared by ', h('bdi', null, a.s.person(list.author).name)),
    published(),
    form(
      async (d) => {
        const next = v.fields.map((_, i) => d.get('answer' + i).trim())
        if (next.some((answer) => !answer || /[\r\n]/.test(answer)))
          throw Error('Use one line of text for each short answer.')
        await a.s.send(() => {
          const index = fresh(a)
          if (previous?.id !== index.mine.get(id)?.id)
            throw Error('Your entry changed elsewhere. Check it again before editing.')
          return entryFor(index, id, next)
        })
        if (a.modal === m) {
          a.back()
          toast('Entry published.')
        }
      },
      v.fields.map(({ label: field, options }, i) => {
        const attrs = { name: 'answer' + i, autocomplete: 'off', required: true, autofocus: !i }
        const current = answers?.[i] ?? ''
        return label(
          h('bdi', null, field),
          options.length
            ? h(
                'select',
                attrs,
                h('option', { value: '', disabled: true, selected: !current }, 'Choose one'),
                options.map((s) => h('option', { value: s, selected: s === current }, s)),
              )
            : area(attrs.name, 'Short answer', {
                ...attrs,
                rows: 2,
                maxlength: 240,
                value: current,
              }),
        )
      }),
      submit(answers ? 'Publish edit' : 'Publish my entry', 'Send'),
      btn('Cancel', () => a.back(), 'text'),
    ),
  )
}

function question(field, i, remove) {
  const name = 'field' + i
  const choices = area(name + 'Choices', 'One choice per line', {
    value: field.options.join('\n'),
    rows: 3,
    maxlength: 270,
    autocomplete: 'off',
  })
  const selection = label('Choices · one per line', choices)
  const type = h(
    'select',
    {
      name: name + 'Type',
      onchange: () => {
        selection.hidden = type.value !== 'choice'
        choices.required = !selection.hidden
      },
    },
    h('option', { value: 'text', selected: !field.options.length }, 'Short answer'),
    h('option', { value: 'choice', selected: !!field.options.length }, 'Choose one'),
  )
  selection.hidden = !field.options.length
  choices.required = !selection.hidden
  return div(
    'toolField',
    div(
      'row',
      strong('Field ' + (i + 1)),
      remove &&
        btn('Remove', remove, 'push subtle', 'Minus', { 'aria-label': 'Remove field ' + (i + 1) }),
    ),
    label(
      'Question',
      input(name, 'What could you bring?', { value: field.label, required: true, maxlength: 48 }),
    ),
    label('Answer type', type),
    selection,
  )
}

export function makeList(a, m) {
  const choose = (draft) => {
    m.draft = draft
    a.renderModal()
  }
  if (!m.draft)
    return stack(
      title('New list'),
      p(
        'Start with a template or write your own questions. You can change everything before sharing.',
      ),
      templates.map((t) =>
        btn(
          [icon('ListChecks'), h('span', null, strong(t[0]), fine(t[1])), icon('ChevronRight')],
          () => choose(template(t)),
          'templateChoice',
        ),
      ),
      btn('Start from scratch', () => choose(template()), 'secondary', 'Plus'),
    )
  const draft = m.draft
  if (m.review)
    return stack(
      title('Check your list'),
      sub(h('bdi', null, draft.title)),
      p(h('bdi', null, draft.purpose)),
      details(
        draft.fields,
        draft.fields.map(({ options }) => (options.length ? options.join(' · ') : 'Short answer')),
      ),
      note(
        'This list will be public. Only ask for information people can share openly. You can close the list later. Questions stay as written.',
      ),
      btn(
        'Publish list',
        async () => {
          const e = await a.s.send(tools.event(draft))
          if (a.modal !== m) return
          a.go('Explore', 'Tools')
          a.show('sharedList', { id: e.id })
        },
        'primary',
        'Send',
      ),
      btn(
        'Keep editing',
        () => {
          m.review = false
          a.renderModal()
        },
        'text',
        'Pencil',
      ),
    )
  const fields = stack()
  const add = btn(
    'Add a field',
    () => {
      readFields(new FormData(editor))
      draft.fields.push({ label: '', options: [] })
      draw()
      editor.elements.namedItem('field' + (draft.fields.length - 1)).focus()
    },
    'secondary',
    'Plus',
  )
  function readFields(data) {
    draft.fields = draft.fields.map((_, i) => {
      const key = 'field' + i
      const options =
        data.get(key + 'Type') === 'choice'
          ? data
              .get(key + 'Choices')
              .split(/\r?\n/)
              .map((x) => x.trim())
              .filter(Boolean)
          : []
      // Keep a new choice field selected while adding or removing other fields.
      if (!options.length && data.get(key + 'Type') === 'choice') options.push('')
      return { label: data.get(key).trim(), options }
    })
  }
  function draw() {
    fields.replaceChildren(
      ...draft.fields.map((f, i) =>
        question(
          f,
          i,
          draft.fields.length > 1 &&
            (() => {
              readFields(new FormData(editor))
              draft.fields.splice(i, 1)
              draw()
              editor.elements.namedItem('field' + Math.min(draft.fields.length - 1, i)).focus()
            }),
        ),
      ),
    )
    add.hidden = draft.fields.length >= 6
  }
  const editor = form(
    async (data) => {
      draft.title = data.get('listTitle').trim()
      draft.purpose = data.get('purpose').trim()
      readFields(data)
      if (
        draft.fields.some(
          (f, i) =>
            data.get('field' + i + 'Type') === 'choice' &&
            (f.options.length < 2 ||
              f.options.length > 8 ||
              new Set(f.options).size !== f.options.length ||
              f.options.some((o) => o.length > 32)),
        )
      )
        throw Error(
          'Give each choice question two to eight different options, up to 32 characters each.',
        )
      if (new Set(draft.fields.map((f) => f.label)).size !== draft.fields.length)
        throw Error('Give each question a different name.')
      tools.event(draft)
      m.review = true
      a.renderModal()
    },
    label(
      'List name',
      input('listTitle', 'Sunday potluck', {
        value: draft.title,
        required: true,
        maxlength: 60,
        autofocus: true,
      }),
    ),
    label(
      'What’s it for?',
      input('purpose', 'What are you bringing?', {
        value: draft.purpose,
        required: true,
        maxlength: 240,
      }),
    ),
    fine('Ask up to six questions. Each person shares one public entry.'),
    fields,
    add,
    submit('Preview list', 'ArrowRight'),
  )
  draw()
  return stack(title('New list'), editor)
}
