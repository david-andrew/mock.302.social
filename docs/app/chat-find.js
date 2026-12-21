// SPDX-License-Identifier: AGPL-3.0-only

import { h, div, stack, btn, input, title, strong, fine, warn, icon } from './dom.js'
import { readLine, threadOf } from './conversations.js'
import { parts } from './web-links.js'

export const stamp = (e) =>
  new Date(e.time).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
const modes = new Map([
  ['all', ['All', 'MessagesSquare']],
  ['link', ['Links', 'Link2']],
  ['photo', ['Photos', 'Image']],
  ['letter', ['Letters', 'Mail']],
  ['voice', ['Voice notes', 'Mic']],
])
const fold = (value) => value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ').trim()
const excerpt = (value, position = 0) => {
  const start = Math.max(0, position - 35)
  const shortened = value.slice(start, start + 135)
  return (start ? '…' : '') + shortened + (value.length > start + 135 ? '…' : '')
}

export function matchMessage(data, name, mode, query) {
  if (!modes.has(mode) || (mode !== 'all' && mode !== 'link' && data.mode !== mode)) return
  const url = mode === 'link' ? parts(data.text).find((v) => typeof v !== 'string') : null
  if (mode === 'link' && !url) return
  const body = [data.subject, data.alt, data.text]
    .filter(Boolean)
    .join(' · ')
    .replace(/\s+/gu, ' ')
    .trim()
  const needle = fold(query)
  let position = fold(body).indexOf(needle)
  if (position < 0 && !fold(name).includes(needle)) return
  if (!needle && url) position = body.indexOf(url.text)
  return {
    excerpt: excerpt(body, position) || modes.get(data.mode)?.[0] || 'Message',
    host: url?.host,
  }
}

export function jumpTo(chat, id, from) {
  chat.target = id
  chat.returnTo = from
  delete chat.scrollToEnd
}

// Search only this exact conversation. No search service, durable index,
// decoded media or URL preview. Bound the work even for an uncommon phrase.
export function findInChat(a, m, signal) {
  const { s } = a
  const chat = m.chat
  const { members } = chat
  const tip = s.net.tip
  if (!s.canChat(members)) return stack(title('Find in chat'), warn('Messages are unavailable.'))
  m.keep = () => s.canChat(members) && tip === s.net.tip
  const events = threadOf(s, members)?.items ?? []
  const results = div('foundList')
  const progress = h('small', { role: 'status' })
  const actions = div('findMore')
  let turn = 0,
    timer
  m.filter ??= 'all'
  const current = (n) => n === turn && a.modal === m && !signal.aborted && m.keep()
  function row(e, data, result, name) {
    const image = result.host ? 'Link2' : (modes.get(data.mode)?.[1] ?? 'MessageCircle')
    const letter = data.mode === 'letter'
    return btn(
      [
        icon(image),
        div(
          'foundSummary',
          strong(name + ' · ' + stamp(e)),
          result.host && fine(result.host),
          h('span', null, result.excerpt),
        ),
        icon('ArrowRight'),
      ],
      () => {
        if (signal.aborted || a.modal !== m || !m.keep()) return
        if (letter) chat.openLetters.add(e.id)
        jumpTo(chat, e.id)
        a.back()
      },
      'foundEntry',
    )
  }
  async function find(offset, n) {
    const query = m.query ?? ''
    const mode = m.filter
    let index = offset,
      shown = 0,
      unreadable = 0
    progress.textContent = 'Looking on this device…'
    while (index >= 0 && offset - index < 160 && shown < 20 && current(n)) {
      const e = events[index--]
      let data
      try {
        data = await readLine(s, e)
      } catch {
        unreadable++
        continue
      }
      if (!current(n)) return
      const author = e.author === s.user ? 'You' : s.person(e.author).name
      const result = matchMessage(data, author, mode, query)
      if (!result) continue
      results.append(row(e, data, result, author))
      shown++
    }
    if (!current(n)) return
    const checked = offset - index
    progress.textContent =
      (shown === 0 ? 'No matches' : shown === 1 ? '1 match' : shown + ' matches') +
      ' in ' +
      checked +
      (checked === 1 ? ' message.' : ' messages.') +
      (unreadable ? ' Couldn’t open ' + unreadable + ' on this device.' : '')
    if (index >= 0)
      actions.append(btn('Search earlier messages', () => start(index), 'secondary', 'History'))
    if (offset !== events.length - 1)
      actions.append(btn('Back to newest', () => start(), 'text', 'ArrowUp'))
  }
  function start(offset = events.length - 1, delay = 0) {
    clearTimeout(timer)
    const n = ++turn
    results.replaceChildren()
    actions.replaceChildren()
    progress.textContent = ''
    timer = setTimeout(() => void find(offset, n), delay)
  }
  signal.addEventListener(
    'abort',
    () => {
      turn++
      clearTimeout(timer)
    },
    { once: true },
  )
  const field = input('chatSearch', 'Words, names or web addresses', {
    type: 'search',
    value: m.query ?? '',
    maxlength: 160,
    autofocus: true,
    'aria-label': 'Search this conversation',
    autocomplete: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    oninput: (e) => {
      m.query = e.target.value
      start(undefined, 180)
    },
    onkeydown: (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        start()
      }
    },
  })
  const filters = div('findFilters')
  for (const [key, [label, image]] of modes) {
    const choose = btn(
      label,
      () => {
        m.filter = key
        for (const button of filters.children)
          button.setAttribute('aria-pressed', String(button === choose))
        start()
      },
      'findFilter',
      image,
      { 'aria-pressed': String(m.filter === key) },
    )
    filters.append(choose)
  }
  start()
  return stack(
    title('Find in chat'),
    fine('Only messages you can open in this conversation. Your search stays on this device.'),
    field,
    filters,
    progress,
    results,
    actions,
  )
}
