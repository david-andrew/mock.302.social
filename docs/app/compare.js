// SPDX-License-Identifier: AGPL-3.0-only
import { h, div, strong, fine, codeLabel, warn, icon } from './dom.js'
import {
  languages,
  wordList,
  displayWords,
  profileFingerprint,
  matchesWords,
} from '../protocol/words.js'

const tags = {
  english: 'en',
  spanish: 'es',
  french: 'fr',
  italian: 'it',
  portuguese: 'pt',
  czech: 'cs',
  japanese: 'ja',
  korean: 'ko',
  chinese_simplified: 'zh-Hans',
  chinese_traditional: 'zh-Hant',
}
const loaded = new Map()
let preferred = 'english'

function dictionary(key) {
  if (!Object.hasOwn(languages, key)) throw Error('Choose a comparison language.')
  if (!loaded.has(key)) {
    const url = new URL('../words/' + key + '.txt', import.meta.url)
    const pending = fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
      .then((response) => {
        if (!response.ok) throw Error('Missing language.')
        return response.text()
      })
      .then(wordList)
      .catch((error) => {
        loaded.delete(key)
        throw error
      })
    loaded.set(key, pending)
  }
  return loaded.get(key)
}

// Only compute full profile fingerprints for matching 80-bit legacy codes.
export async function findProfile(people, text, language = preferred) {
  let code = text.replace(/[\s-]/g, '').toUpperCase(),
    list
  if (!/^[A-F0-9]{20}$/.test(code)) {
    const tokens = text.normalize('NFC').toLowerCase().trim().split(/\s+/)
    if (tokens.length !== 8)
      throw Error('Enter eight words in order, or all five groups of letters and numbers.')
    list = await dictionary(language)
    const bits = tokens
      .map((token) => {
        const index = list.indexOf(token)
        if (index < 0)
          throw Error('Check each word and choose the same language as the other person.')
        return index.toString(2).padStart(11, '0')
      })
      .join('')
    code = bits
      .slice(0, 80)
      .match(/.{4}/g)
      .map((chunk) => parseInt(chunk, 2).toString(16))
      .join('')
      .toUpperCase()
  }
  const matches = []
  for (const person of people) {
    if (person.code !== code) continue
    if (!list || matchesWords(text, await profileFingerprint(person.id), list))
      matches.push(person.id)
  }
  if (matches.length !== 1)
    throw Error('No unique match. Check their personal words or exchange an update first.')
  return matches[0]
}

// Keep the reader's place across unrelated updates. A different comparison or language starts fresh.
export function comparison(
  print,
  state,
  signal,
  { personal = false, device = false, history = false, meeting = false, ready = () => {} } = {},
) {
  const label = history
    ? 'History check'
    : device
      ? 'Device words'
      : personal
        ? 'Personal words'
        : 'Compare together'
  const select = h(
    'select',
    { 'aria-label': label + ' language' },
    Object.entries(languages).map(([key, name]) =>
      h('option', { value: key, lang: tags[key] }, name),
    ),
  )
  select.value = state.language ?? preferred
  const container = div('wordList', fine('Preparing words…'))
  const alternate = h(
    'details',
    { class: 'wordAlternate' },
    h('summary', null, 'Use letters and numbers'),
    h('code', { class: 'selectable', dir: 'ltr' }),
  )
  const instruction = meeting ? h('p') : strong(label)
  const panel = div(
    'comparison',
    div('compareHead', instruction, select),
    !meeting &&
      fine(personal ? 'Read these to find this profile.' : 'Read 1 to 8 in the same language.'),
    container,
    alternate,
  )
  let latest = 0
  async function render() {
    const selected = select.value
    const token = ++latest
    const stale = () => token !== latest || signal?.aborted
    ready(false)
    if (meeting)
      instruction.textContent = 'Make sure all eight words match in order on both screens.'
    container.replaceChildren(fine('Preparing words…'))
    try {
      const fp = await print
      if (stale()) return
      const mark = selected + ' ' + fp.positions.join('.')
      if (mark !== state.mark) {
        state.mark = mark
        state.ticks = new Set()
        state.alternate = false
      }
      alternate.querySelector('code').textContent = codeLabel(fp.hex)
      alternate.open = state.alternate
      try {
        const list = await dictionary(selected)
        if (stale()) return
        const numbers = displayWords(fp, list).map((word, i) => {
          const control = h(
            'button',
            {
              type: 'button',
              lang: tags[selected],
              'aria-label': i + 1 + ' ' + word,
              'aria-pressed': String(state.ticks.has(i)),
              onclick: () => {
                if (stale()) return
                if (state.ticks.has(i)) state.ticks.delete(i)
                else state.ticks.add(i)
                control.setAttribute('aria-pressed', String(state.ticks.has(i)))
              },
            },
            h('span', { 'aria-hidden': 'true' }, i + 1),
            h('b', null, word),
            icon('Check'),
          )
          return h('li', null, control)
        })
        container.replaceChildren(h('ol', { 'aria-label': label, dir: 'ltr' }, numbers))
      } catch {
        if (stale()) return
        if (meeting) instruction.textContent = 'Make sure the codes match on both screens.'
        container.replaceChildren(
          fine('Words are unavailable. Compare all five groups below on both screens.'),
        )
        alternate.open = true
      }
      ready(true)
    } catch {
      if (!stale())
        container.replaceChildren(warn('Can’t prepare this comparison. Close it and start again.'))
    }
  }
  alternate.addEventListener('toggle', () => {
    if (!signal?.aborted) state.alternate = alternate.open
  })
  select.addEventListener('change', () => {
    preferred = state.language = select.value
    void render()
  })
  void render()
  return panel
}

export function personalWords(key, state, signal) {
  return comparison(profileFingerprint(key), state, signal, { personal: true })
}
