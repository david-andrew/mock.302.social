// SPDX-License-Identifier: AGPL-3.0-only
import {
  languageTag,
  requestTranslation,
  translation,
  thankTranslator,
} from '../protocol/translations.js'
import { consensus } from '../protocol/consensus.js'
import { by, evaluate } from './consensus.js'
import { snippet } from './discovery.js'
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
  btn,
  form,
  label,
  input,
  area,
  submit,
  note,
  warn,
  empty,
  icon,
  toast,
} from './dom.js'

const popular =
  'en es fr zh-Hans zh-Hant pt pt-BR de it hi ja ar ko ru id tr vi pl bn ur fa uk nl sv da fi no el cs ro hu he ta te mr gu pa sw am ha yo ig th ms fil km my ne si ps so bg sk sl hr sr sr-Latn et lv lt is ca eu gl cy ga gd mt zu xh af sq hy ka kk uz mn az eo yue nan'.split(
    ' ',
  )
const names =
  typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(navigator.languages, { type: 'language' })
    : null
export function languageName(code) {
  try {
    return names?.of(code) ?? code
  } catch {
    return code
  }
}
function defaultLanguage(a) {
  try {
    return languageTag(
      a.s.prefs.options.get('language') || navigator.language?.split('-')[0] || 'en',
    )
  } catch {
    return 'en'
  }
}
export function languageDialog(a, m) {
  const recent = new Set([
    defaultLanguage(a),
    ...a.v.languages.requested.map((g) => g.language),
    ...popular,
  ])
  const choices = [...recent]
    .map((k) => [k, languageName(k)])
    .sort((a, b) => a[1].localeCompare(b[1]))
  const field = input('language', 'Type a name or code, like pt-BR', {
    list: 'languageNames',
    autofocus: true,
    autocomplete: 'off',
    required: true,
    maxlength: 100,
  })
  const list = h(
    'datalist',
    { id: 'languageNames' },
    choices.map(([code, name]) => h('option', { value: name + ' · ' + code })),
  )
  const choose = async (code) => {
    if (m.origin && m.origin.language !== code) {
      m.origin.language = code
      delete m.origin.focusVersion
    }
    if (m.save) await a.s.changePreferences((prefs) => prefs.options.set('language', code))
    if (a.modal === m) a.back()
  }
  return stack(
    title(m.save ? 'Reading language' : 'Choose a language'),
    p(
      m.save
        ? 'Show translation links for this language first. You can always read the original.'
        : 'Choose a suggested language or enter a more specific language tag.',
    ),
    form(
      async (d) => {
        const text = d.get('language').trim()
        const known = choices.find(([code, name]) =>
          [name, name + ' · ' + code].some((value) => value.toLowerCase() === text.toLowerCase()),
        )
        await choose(known ? known[0] : languageTag(text))
      },
      label('Language', field),
      list,
      submit('Use language', 'Check'),
    ),
    div(
      'row wrapRow',
      [...recent]
        .slice(0, 10)
        .map((code) => btn(languageName(code), () => choose(code), 'secondary compact')),
    ),
    m.save &&
      fine(
        'Saved in your protected preferences. Choosing a language never sends a public request.',
      ),
  )
}
function quote(original) {
  return h('blockquote', { class: 'original', dir: 'auto' }, original.text)
}
function languageButton(a, m, language) {
  return btn(
    [languageName(language), icon('ChevronDown')],
    () => a.show('languageDialog', { origin: m }),
    'secondary compact',
    'Globe',
    { 'aria-label': 'Choose translation language' },
  )
}
function versionButton(a, id, language, label) {
  return btn(label, () => a.show('translate', { id, language }), 'text', 'Globe')
}

export function translationMatches(a, versions, query) {
  if (!versions?.length) return null
  const box = div('translationHits')
  const preferred = defaultLanguage(a)
  const ordered = versions
    .slice()
    .sort(
      (x, y) =>
        Number(y.value.language === preferred) - Number(x.value.language === preferred) ||
        y.time - x.time ||
        (x.id < y.id ? -1 : x.id === y.id ? 0 : 1),
    )
  let index = 0
  const draw = () => {
    const entry = ordered[index]
    const { source, value } = entry
    const open = () =>
      a.show('translate', { id: source.id, language: value.language, focusVersion: entry.id })
    const hit = btn(
      [
        row(
          icon('Globe'),
          strong(languageName(value.language) + ' · ' + source.type),
          fine('Translated by ', h('bdi', null, a.s.person(entry.author).name)),
        ),
        h('span', { lang: value.language, dir: 'auto' }, snippet(value.text, query)),
        h('span', { class: 'text' }, 'Show matching translation', icon('ArrowRight')),
      ],
      open,
      'replyMatch translationMatch',
      null,
      { 'aria-label': 'Show matching translation' },
    )
    box.replaceChildren(hit)
    if (ordered.length > 1) {
      const move = (by) => () => {
        index += by
        draw()
        box.querySelector('.translationMatch').focus({ preventScroll: true })
      }
      box.append(
        div(
          'translationSteps',
          btn('Previous', move(-1), 'text', null, { disabled: index === 0 }),
          h('small', { 'aria-live': 'polite' }, index + 1 + ' of ' + ordered.length + ' matches'),
          btn('Next', move(1), 'text', null, { disabled: index + 1 === ordered.length }),
        ),
      )
    }
  }
  draw()
  return box
}

function originalLink(a, source) {
  if (source.type === 'point' || source.type === 'claim')
    return btn(
      'Open original argument',
      () => a.show('debate', { id: source.id }),
      'text',
      'MessagesSquare',
    )
  let post = source
  while (post?.parent) post = a.v.languages.originals.get(post.parent)
  if (!post || post.type !== 'post') return null
  const reply = source.type === 'reply'
  return btn(
    reply ? 'Open reply in context' : 'Open original post',
    () =>
      a.show('post', {
        id: post.id,
        focus: reply ? source.id : undefined,
      }),
    'text',
    'MessagesSquare',
  )
}

export function translationLink(a, id, full = false) {
  const original = a.v.languages.originals.get(id)
  if (!original) return null
  const groups = a.v.languages.index.get(id)
  const best =
    groups?.get(defaultLanguage(a)) ??
    (groups && [...groups.values()].find((g) => g.versions.length)) ??
    groups?.values().next().value
  if (!full && !best) return null
  return versionButton(
    a,
    id,
    best?.language,
    best?.versions.length ? 'Read in ' + languageName(best.language) : 'Translate',
  )
}
export function offer(a, m) {
  const source = a.v.languages.originals.get(m.id)
  if (!source) return warn('This original is unavailable.')
  const language = m.language
  return stack(
    title('Offer a translation'),
    fine('Original · ' + a.s.person(source.author).name),
    quote(source),
    form(
      async (d) => {
        const text = d.get('text').trim(),
          note = d.get('note').trim()
        if (!text) throw Error('Enter your translation.')
        const event = await a.s.send(() => {
          if (!a.v.languages.originals.has(m.id)) throw Error('The original is unavailable.')
          return translation.event({
            type: 'version',
            language,
            target: source.id,
            text,
            ...(note ? { note } : {}),
          })
        })
        if (a.modal !== m) return
        a.back()
        a.dialog
          .querySelector('[data-version="' + event.id + '"]')
          ?.scrollIntoView({ block: 'center' })
        toast('Your translation is available with the original.')
      },
      label(
        languageName(language),
        area('text', 'Write a translation…', {
          dir: 'auto',
          lang: language,
          rows: 6,
          maxlength: 3500,
          autofocus: true,
          required: true,
        }),
      ),
      label(
        'Translator’s note · optional',
        area('note', 'Explain an idiom or a choice you made…', {
          dir: 'auto',
          rows: 2,
          maxlength: 240,
        }),
      ),
      fine(
        'Only share work you have permission to publish. Your name, translation and note will be public.',
      ),
      submit('Publish translation', 'Send'),
    ),
  )
}
export function withdrawVersion(a, m) {
  const version = a.v.languages.versions.get(m.id)
  if (version?.author !== a.me) return warn('This translation is unavailable.')
  return stack(
    title('Withdraw translation?'),
    p(version.value.text),
    fine('This hides the translation and its ratings. Signed copies stay in public history.'),
    btn(
      'Withdraw this version',
      async () => {
        await a.s.send(translation.event({ type: 'withdraw', version: m.id }))
        a.back()
      },
      'secondary danger',
    ),
  )
}
export function suggestAxis(a, m) {
  const version = a.v.languages.versions.get(m.id)
  if (!version) return warn('This translation is unavailable.')
  const suggestions = [
    'Preserves the meaning',
    'Sounds natural',
    'Keeps the original tone',
    'Uses the right local terms',
  ]
  const field = input('criterion', 'e.g. Keeps the wordplay', {
    autofocus: true,
    required: true,
    maxlength: 120,
    dir: 'auto',
  })
  return stack(
    title('What makes it work?'),
    p('Choose one quality or write your own. People will assess this version on that point.'),
    div(
      'row wrapRow',
      suggestions.map((text) =>
        btn(
          text,
          () => {
            field.value = text
            field.focus()
          },
          'secondary compact',
        ),
      ),
    ),
    form(
      async (d) => {
        const text = d.get('criterion').trim()
        const event = await a.s.send(() => {
          const fresh = a.v.languages.versions.get(m.id)
          if (!fresh) throw Error('This translation is unavailable.')
          if (fresh.axes.some((p) => p.value.text.toLowerCase() === text.toLowerCase()))
            throw Error('That criterion is already here.')
          return consensus.event({ type: 'axis', target: m.id, text })
        })
        if (a.modal !== m) return
        a.back()
        a.dialog
          .querySelector('[data-axis="' + event.id + '"]')
          ?.scrollIntoView({ block: 'center' })
      },
      label('Criterion', field),
      fine('Public. Proposing a criterion doesn’t cast a vote.'),
      submit('Add criterion', 'Plus'),
    ),
  )
}
function axisRow(a, m, point) {
  return h(
    'section',
    { class: 'axis', 'data-axis': point.id },
    strong(point.value.text),
    evaluate(a, m, point),
    btn(
      'Discuss criterion' + (point.descendants ? ' · ' + point.descendants : ''),
      () => a.show('debate', { id: point.id }),
      'text',
      'MessagesSquare',
    ),
  )
}
function versionPanel(a, m, v) {
  const own = v.author === a.me,
    thanked = v.thanks.has(a.me)
  const limits = (m.limits ??= new Map())
  const limit = limits.get(v.id) ?? 3
  return h(
    'article',
    { class: 'version stack', 'data-version': v.id },
    m.focusVersion === v.id && fine('Matching translation'),
    by(a, v),
    h('p', { class: 'translatedText', lang: v.value.language, dir: 'auto' }, v.value.text),
    v.value.note && note(strong('Translator’s note'), h('p', { dir: 'auto' }, v.value.note)),
    div(
      'row wrapRow',
      own
        ? btn('Withdraw translation', () => a.show('withdrawVersion', { id: v.id }), 'subtle')
        : btn(
            thanked ? 'Undo thanks' : 'Thank publicly',
            () => {
              return a.s.send(() => {
                const latest = a.v.languages.versions.get(v.id)
                if (!latest || latest.thanks.has(a.me) !== thanked)
                  throw Error('Review this translation again.')
                return thankTranslator(latest, a.me)
              })
            },
            'secondary compact',
            'Heart',
            { 'aria-pressed': String(thanked) },
          ),
      fine(v.thanks.size + ' found this helpful'),
      btn('Suggest a criterion', () => a.show('suggestAxis', { id: v.id }), 'text', 'Plus'),
    ),
    v.axes.slice(0, limit).map((axis) => axisRow(a, m, axis)),
    limit < v.axes.length &&
      btn(
        'More criteria',
        () => {
          limits.set(v.id, limit + 3)
          a.renderModal(true)
        },
        'text',
      ),
  )
}
export function translate(a, m) {
  const data = a.v.languages,
    source = data.originals.get(m.id)
  if (!source) return warn('This original is no longer available.')
  const groups = data.index.get(m.id)
  const preference = defaultLanguage(a)
  const language = (m.language ??= groups?.has(preference)
    ? preference
    : (groups?.keys().next().value ?? preference))
  const g = data.group(m.id, language)
  const match =
    m.focusVersion && g.versions.find((v) => v.id === m.focusVersion && !a.v.pause(v.author))
  if (m.focusVersion && !match)
    return stack(
      title('Translations'),
      warn('This matching translation is no longer available.'),
      btn(
        'See available versions',
        () => {
          delete m.focusVersion
          a.renderModal()
        },
        'secondary',
      ),
    )
  const versions = match ? [match, ...g.versions.filter((v) => v !== match)] : g.versions
  const requested = g.requesters.has(a.me),
    limit = m.limit ?? 4
  const others = [...(groups?.values() ?? [])].filter((item) => item.language !== language)
  return div(
    'stack translatePanel',
    title('Translations'),
    fine('Original · ' + a.s.person(source.author).name),
    quote(source),
    originalLink(a, source),
    div(
      'row wrapRow',
      languageButton(a, m, language),
      fine(g.requesters.size + ' requested · ' + g.versions.length + ' available'),
    ),
    others.length > 0 &&
      div(
        'row wrapRow',
        others.slice(0, 6).map((o) =>
          btn(
            languageName(o.language) + ' · ' + o.versions.length,
            () => {
              m.language = o.language
              delete m.focusVersion
              a.renderModal()
            },
            'text',
          ),
        ),
      ),
    !g.versions.length &&
      p(
        'No version in ' +
          languageName(language) +
          ' yet. Ask your network or share your own translation.',
      ),
    fine(
      'Requests, translations, thank-yous and reviews are public. Each quality has its own discussion.',
    ),
    div(
      'row wrapRow',
      btn(
        requested ? 'Cancel request' : 'Request translation',
        () =>
          a.s.send(() => {
            if (!a.v.languages.originals.has(m.id)) throw Error('This original is unavailable.')
            const current = a.v.languages.group(m.id, language)
            if (current.requesters.has(a.me) !== requested)
              throw Error('This request already changed.')
            return requestTranslation(current, a.me)
          }),
        'secondary',
        requested ? 'Check' : 'Plus',
        { 'aria-pressed': String(requested) },
      ),
      btn('Offer translation', () => a.show('offer', { id: m.id, language }), 'primary', 'PenLine'),
    ),
    versions.slice(0, limit).map((v) => versionPanel(a, m, v)),
    limit < g.versions.length &&
      btn(
        'More translations',
        () => {
          m.limit = limit + 4
          a.renderModal(true)
        },
        'secondary',
      ),
  )
}
export function requests(a, filter, limit) {
  const items = a.v.languages.requested.filter((g) =>
    filter(g.source.text, languageName(g.language), g.language, a.s.person(g.source.author).name),
  )
  return stack(
    div(
      'row wrapRow',
      sub('Requested by readers'),
      btn(
        'Reading language · ' + languageName(defaultLanguage(a)),
        () => a.show('languageDialog', { save: true }),
        'text',
        'Globe',
      ),
    ),
    p('Help someone read in their language. Request a translation on any post in your network.'),
    !items.length &&
      empty(
        'Globe',
        'No requests here',
        'You can offer a translation even if nobody has asked yet.',
      ),
    items
      .slice(0, limit)
      .map((g) =>
        div(
          'panel stack requestCard',
          div(
            'row wrapRow',
            strong(languageName(g.language)),
            fine(g.requesters.size + ' requested · ' + g.versions.length + ' available'),
          ),
          h(
            'p',
            { dir: 'auto' },
            g.source.text.slice(0, 240) + (g.source.text.length > 240 ? '…' : ''),
          ),
          row(
            fine(a.s.person(g.source.author).name),
            versionButton(a, g.source.id, g.language, 'Open request'),
          ),
        ),
      ),
    items.length > limit &&
      btn(
        'More requests',
        () => {
          a.exploreLimit = limit + 6
          a.render()
        },
        'secondary',
      ),
  )
}
