// SPDX-License-Identifier: AGPL-3.0-only
import { extension } from '../protocol/extensions.js'
import { id, matches, string } from '../protocol/fields.js'
import {
  h,
  div,
  stack,
  p,
  btn,
  form,
  submit,
  input,
  label,
  title,
  sub,
  person,
  fine,
  note,
  empty,
} from './dom.js'

const pollsAPI = extension('social.302.polls.v1', (raw) => {
  const choices = (list) =>
    Array.isArray(list) &&
    list.length >= 2 &&
    list.length <= 4 &&
    list.every(string(60, true)) &&
    new Set(list).size === list.length
  if (
    matches(raw, { question: string(180, true), choices }) ||
    matches(raw, { poll: id, choice: (n) => Number.isInteger(n) && n >= 0 && n < 4 })
  )
    return raw
  throw Error('Add a question and at least two different options.')
})

export function polls(a, m) {
  const { s, me } = a
  if (m.adding) {
    m.keep = () => m.adding
    return stack(
      title('New poll'),
      form(
        async (d) => {
          const question = d.get('question').trim()
          const choices = d
            .getAll('choices')
            .map((x) => x.trim())
            .filter(Boolean)
          await s.send(pollsAPI.event({ question, choices }))
          m.adding = false
          a.renderModal()
        },
        label(
          'Question',
          input('question', 'Your question', { required: true, maxlength: 180, autofocus: true }),
        ),
        ...Array.from({ length: 4 }, (_, i) =>
          input('choices', 'Option ' + (i + 1), {
            'aria-label': 'Option ' + (i + 1),
            required: i < 2,
            maxlength: 60,
          }),
        ),
        fine('Questions and votes are public. Each person’s latest choice counts.'),
        submit('Publish poll', 'ChartNoAxesColumn'),
      ),
    )
  }
  const entries = pollsAPI.read(s.net, me)
  const all = new Map()
  for (const e of entries) {
    if (e.value.question) all.set(e.id, { ...e, votes: new Map() })
    else {
      const match = all.get(e.value.poll)
      if (
        match &&
        e.value.choice < match.value.choices.length &&
        (e.author === match.author || s.net.canMessage(e.author, match.author))
      )
        match.votes.set(e.author, e.value.choice)
    }
  }
  const pages = [...all.values()].reverse(),
    limit = m.limit ?? 5
  return stack(
    title('Network polls'),
    fine('Questions and votes are public. Each person’s latest choice counts.'),
    !s.frozen &&
      btn(
        'New poll',
        () => {
          m.adding = true
          a.renderModal()
        },
        'secondary',
        'Plus',
      ),
    !pages.length &&
      empty('ChartNoAxesColumn', 'No polls yet', s.frozen ? '' : 'Ask your network a question.'),
    pages.slice(0, limit).map((e) =>
      div(
        'panel stack',
        person(a, e.author),
        sub(e.value.question),
        e.value.choices.map((choice, i) =>
          btn(
            choice + ' · ' + [...e.votes.values()].filter((x) => x === i).length,
            () => s.send(pollsAPI.event({ poll: e.id, choice: i })),
            'secondary poll',
            null,
            {
              'aria-pressed': String(e.votes.get(me) === i),
              disabled: s.frozen || (e.author !== me && !s.canTalk(e.author)),
            },
          ),
        ),
      ),
    ),
    limit < pages.length &&
      btn(
        'More polls',
        () => {
          m.limit = limit + 5
          a.renderModal(true)
        },
        'text',
      ),
  )
}
