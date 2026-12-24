// SPDX-License-Identifier: AGPL-3.0-only
import {
  authorPrefix,
  authorText,
  maxAuthorPosts,
  publishAuthor,
  readAuthor,
  updateAuthor,
} from '../protocol/author.js'
import { readBounded } from '../protocol/codec.js'
import { pausedUntil } from './visibility.js'
import { maxReadingBytes, readingCopy, readWriterFile } from './edition.js'
import {
  h,
  div,
  stack,
  p,
  title,
  sub,
  strong,
  fine,
  note,
  btn,
  tool,
  form,
  submit,
  label,
  area,
  check,
  link,
  fileButton,
  download,
  copyText,
  toast,
  errorText,
} from './dom.js'
import { personalWords } from './compare.js'
import { camera, qr } from './qr.js'

const anchor = '#author='
const date = (n) => new Date(n).toLocaleString()
const count = (n) => n + (n === 1 ? ' post' : ' posts')
const signedText = (value) =>
  value.includes(anchor) && !value.startsWith('{')
    ? value.slice(value.indexOf(anchor) + anchor.length)
    : value

// Fragments contain a complete signed edition. Never follow a URL supplied
// inside a fragment, or contact an external publisher on a page visit.
export async function takeAuthorLink() {
  if (!location.hash.startsWith(anchor)) return
  const text = location.hash.slice(anchor.length)
  history.replaceState(history.state, '', location.pathname + location.search)
  if (!text.startsWith(authorPrefix)) throw Error('Ask the writer for a new page link.')
  return readAuthor(text)
}

function details(page, signal) {
  const preview = stack()
  const entries = page.posts.map(({ time, body }) =>
    h(
      'article',
      { class: 'writerPost' },
      fine(date(time)),
      h('p', { dir: 'auto' }, body.text),
      body.image && h('img', { src: body.image, alt: body.alt || 'Post photo', loading: 'lazy' }),
      fine([body.topic && '#' + body.topic, body.place].filter(Boolean).join(' · ')),
    ),
  )
  preview.append(...entries.slice(0, 3))
  if (entries.length > 3)
    preview.append(
      h(
        'details',
        null,
        h('summary', null, 'Read ' + count(entries.length - 3) + ' more'),
        entries.slice(3),
      ),
    )
  return stack(
    title(page.profile.name),
    page.profile.bio && p(page.profile.bio),
    fine(count(page.posts.length) + ' · ' + date(page.issued)),
    note(
      'Anyone can choose this name. We checked that the posts haven’t changed since they were signed. Ask the writer to confirm this page is theirs.',
    ),
    h(
      'details',
      { class: 'profileCode' },
      h('summary', null, 'Check the writer’s words'),
      personalWords(page.author, {}, signal),
      fine('Compare these with the person through a source you already trust.'),
    ),
    preview,
  )
}

function chooseFile(expected, open) {
  return fileButton('Open writer file', '.json,.html,application/json,text/html', async (file) => {
    if (file.size > maxReadingBytes)
      throw Error('Choose a reading copy up to 6 MiB or signed JSON up to 2 MiB.')
    const page = await readWriterFile(new Uint8Array(await file.arrayBuffer()), expected)
    await open(page)
  })
}

export function publicAuthor(initial, onContinue) {
  const controller = new AbortController()
  const dialog = h('dialog', { 'aria-label': 'Writer page' })
  const close = () => dialog.close()
  const content = stack()
  function show(page) {
    if (controller.signal.aborted) return
    content.replaceChildren(
      details(page, controller.signal),
      stack(
        btn(
          'Continue to follow',
          () => {
            close()
            onContinue(page)
          },
          'primary',
          'BookOpen',
        ),
        fine(
          'Sign in or start your own network to add this writer. You can read this page without a profile.',
        ),
      ),
    )
    if (dialog.open) {
      dialog.scrollTop = 0
      const heading = content.querySelector('h2')
      heading.tabIndex = -1
      heading.focus()
    }
  }
  if (initial) show(initial)
  else
    content.append(
      title('Read a writer page'),
      p(
        'Choose a reading copy (.html) or signed writer file (.json). We’ll check the signature and show you exactly what the writer signed.',
      ),
      chooseFile(undefined, show),
      fine(
        'This check stays in this tab. No upload or account needed. Only open files from people you trust.',
      ),
      link('guide.html#writers', 'How writer pages work'),
    )
  dialog.append(div('dialogBody', div('dialogTools', tool('Close', 'X', close)), content))
  dialog.addEventListener(
    'close',
    () => {
      controller.abort()
      dialog.remove()
    },
    { once: true },
  )
  document.body.append(dialog)
  dialog.showModal()
}

export function writer(a, m, signal) {
  const { page, source } = m
  const id = page.author
  const current = a.s.prefs.cards.get(id)
  const updates = source || a.s.prefs.sources.get(id)
  if (id === a.me) return stack(title('Your writer page'), details(page, signal))
  if (a.s.net.blocked(a.me, id))
    return stack(title('Writer unavailable'), p('You can’t follow this account.'))
  if (a.v.linked(id))
    return stack(
      title('Already in your network'),
      p('You can read this person’s posts on their profile.'),
      btn('Open profile', () => a.show('profile', { id }), 'primary'),
    )
  const save = async () => {
    await a.s.saveAuthor(page, source)
    a.go('Home', 'Following')
    toast(current ? 'Writer page saved.' : 'Added to Following.')
  }
  return stack(
    h('small', { class: 'outside' }, 'Outside your network · Reading only'),
    details(page, signal),
    fine(
      updates
        ? 'You choose when to check ' +
            new URL(updates).hostname +
            ' for new posts. That site can see each visit.'
        : 'This is a copy. Open a newer link or file to get more posts.',
    ),
    current && fine('This replaces the selection you saved on ' + date(current.issued) + '.'),
    btn(current ? 'Save this edition' : 'Add to Following', save, 'primary', 'BookOpen'),
    fine(
      'Following is private. You’ll see only this writer’s posts. Neither of you can message the other.',
    ),
  )
}

function address(value) {
  let url
  try {
    url = new URL(value)
  } catch {}
  if (
    url?.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.href.length > 2048
  )
    throw Error('Use the HTTPS address of the writer’s HTML or JSON file.')
  return url.href
}
async function fetchPage(source, signal, id) {
  const response = await fetch(address(source), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    mode: 'cors',
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok || !response.body)
    throw Error('Couldn’t read this writer page. Try opening a file.')
  return readWriterFile(await readBounded(response.body, maxReadingBytes), id)
}

async function preview(a, page, source, signal) {
  await updateAuthor(a.s.prefs.cards.get(page.author), page)
  if (!signal.aborted) a.show('writer', { page, source })
}

export function writerSource(a, m, signal) {
  return stack(
    title('Open this address?'),
    p(
      'The host can see your IP address and when you check. We won’t send cookies, your profile key or your contacts.',
    ),
    h('code', { class: 'selectable', dir: 'ltr' }, m.source),
    btn(
      'Check for posts',
      async () => {
        const page = await fetchPage(m.source, signal, m.id)
        await preview(a, page, m.source, signal)
      },
      'primary',
      'Globe',
    ),
    fine(
      'The host must allow other sites to read the file. An edition can also be shared directly as a link or file.',
    ),
  )
}

export function openWriter(a, m, signal) {
  const inspect = async (input) => {
    const text = signedText(input.trim())
    if (!text.startsWith(authorPrefix) && !text.startsWith('{')) {
      if (a.s.demo) throw Error('Open external sites from your personal profile.')
      a.show('writerSource', { source: address(text), id: m.id })
      return
    }
    await preview(a, await readAuthor(text, m.id), null, signal)
  }
  return stack(
    title(m.id ? 'Update writer page' : 'Open a writer page'),
    p(
      'Read someone’s posts without linking your networks. Ask them for a 302.social writer link, a file or the address where they publish.',
    ),
    form(
      (d) => inspect(d.get('writer')),
      label(
        'Writer link or address',
        area('writer', 'Paste here', {
          required: true,
          rows: 3,
          autofocus: true,
          spellcheck: 'false',
          autocapitalize: 'none',
        }),
      ),
      submit('Preview page', 'BookOpen'),
    ),
    chooseFile(m.id, (page) => preview(a, page, null, signal)),
    m.scan
      ? camera(signal, inspect)
      : btn(
          'Scan a writer code',
          () => {
            m.scan = true
            a.renderModal(true)
          },
          'secondary',
          'QrCode',
        ),
    link('guide.html#writers', 'How writer pages work'),
  )
}

export function shareWriter(a, m, signal) {
  const { s } = a
  if (s.demo || !s.primary || s.frozen)
    return stack(
      title('Share my posts'),
      p('Use your personal profile on your original device to publish a writer page.'),
    )
  const publicPosts = () => a.v.profilePosts(a.me).filter((e) => !e.access && !pausedUntil(s, e.id))
  const posts = publicPosts()
  const picks = (m.picks ??= new Set())
  for (const id of picks) if (!posts.some((e) => e.id === id)) picks.delete(id)
  const name = s.person(a.me)
  const bio = () => !pausedUntil(s, s.shared.profiles.get(a.me)) && s.person(a.me).bio
  const shownBio = bio()
  const include =
    shownBio &&
    check('includeBio', 'Include my public bio', {
      checked: m.includeBio ?? true,
      onchange: (ev) => {
        m.includeBio = ev.target.checked
      },
    })
  const selection = div('stack')
  const status = h('small', { 'aria-live': 'polite' })
  const update = () => {
    status.textContent = count(picks.size) + ' selected · Up to ' + maxAuthorPosts
  }
  update()
  let shown = 0
  function more() {
    const part = posts.slice(shown, shown + 12)
    shown += part.length
    for (const e of part) {
      selection.append(
        check(
          'selection',
          stack(
            fine(date(e.time)),
            h('span', { class: 'writerExcerpt', dir: 'auto' }, e.body.text),
            e.body.image && fine('Includes a photo'),
          ),
          {
            value: e.id,
            checked: picks.has(e.id),
            onchange: (ev) => {
              if (ev.target.checked && picks.size === maxAuthorPosts) {
                ev.target.checked = false
                toast('Select up to 20 posts.', true)
                return
              }
              if (ev.target.checked) picks.add(e.id)
              else picks.delete(e.id)
              update()
            },
          },
        ),
      )
    }
    if (shown < posts.length)
      selection.append(
        btn(
          'Show more posts',
          (ev) => {
            ev.currentTarget.remove()
            more()
          },
          'text',
        ),
      )
  }
  more()
  async function prepare() {
    if (
      shownBio !== bio() ||
      s.person(a.me).name !== name.name ||
      [...picks].some((id) => !publicPosts().some((e) => e.id === id))
    )
      throw Error('Your profile or posts changed. Review your selection again.')
    const page = await publishAuthor(s.net, s.me, [...picks], undefined, {
      includeBio: !!include && include.querySelector('input').checked,
    })
    const encoded = await authorText(page)
    const url = new URL('./', document.baseURI)
    url.hash = anchor + encoded
    if (!signal.aborted)
      a.show('writerReady', { page, url: url.href.length <= 6000 ? url.href : null })
  }
  return stack(
    title('Share my posts'),
    p(
      'Make a page anyone can read. Choose which public posts go with your name. Restricted posts and replies stay out.',
    ),
    note(strong(name.name), shownBio && p(shownBio), include),
    posts.length
      ? sub('Choose posts')
      : p('No public posts to choose from. You can still share your profile.'),
    status,
    selection,
    fine(
      'An empty selection shares just your profile. A new file at the same address replaces your previous edition. People can keep old copies.',
    ),
    btn('Prepare writer page', prepare, 'primary', 'Share2'),
  )
}
export function writerReady(a, m) {
  const { page, url } = m
  return stack(
    title('Your writer page is ready'),
    p(
      'Includes ' +
        page.profile.name +
        (page.profile.bio ? '’s name, bio and ' : '’s name and ') +
        count(page.posts.length) +
        '. Nothing was uploaded.',
    ),
    url
      ? stack(
          url.length <= 2200 && div('exchange', qr(url, 'Scan to open this writer page')),
          btn('Copy writer link', () => copyText(url), 'primary', 'Copy'),
          navigator.share &&
            btn(
              'Share link',
              () =>
                navigator.share({ url }).catch((e) => {
                  if (e.name !== 'AbortError') throw e
                }),
              'secondary',
              'Share2',
            ),
          h(
            'details',
            null,
            h('summary', null, 'Select the link manually'),
            area('writerLink', '', {
              value: url,
              readOnly: true,
              rows: 3,
              'aria-label': 'Writer link',
            }),
          ),
        )
      : note(
          'This page is too large for a link. Share the file or choose fewer posts without photos.',
        ),
    btn(
      'Save reading copy',
      async () => download('writer.html', await readingCopy(page), 'text/html;charset=utf-8'),
      'secondary',
      'BookOpen',
    ),
    fine(
      'Open writer.html to read or print offline, even with JavaScript off. Readers can check the file’s signature in 302.social.',
    ),
    btn(
      'Download writer file',
      () => download('writer.json', JSON.stringify(page)),
      'secondary',
      'Download',
    ),
    fine(
      'Links and files are snapshots. To let people check for new posts, replace writer.html or writer.json at the same public HTTPS address.',
    ),
    link('guide.html#writers', 'Publishing and updates'),
  )
}

export function subscriptions(a) {
  return [...a.s.prefs.sources].filter(
    ([key]) =>
      a.s.following.has(key) && a.s.prefs.cards.has(key) && a.v.available(key) && !a.v.linked(key),
  )
}

export function writerUpdates(a, m, signal) {
  const sources = subscriptions(a)
  const report = div('stack')
  const controls = sources.map(([key, url]) =>
    check('pages', stack(strong(a.s.person(key).name), fine(address(url))), {
      checked: true,
      value: key,
    }),
  )
  async function refresh(data) {
    const selected = new Set(data.getAll('pages'))
    if (!selected.size) throw Error('Select at least one writer.')
    report.replaceChildren()
    for (const [key, url] of sources) {
      if (signal.aborted || a.s.closed) return
      if (!selected.has(key)) continue
      const name = a.s.person(key)?.name
      const status = p(name + ' · Checking…')
      report.append(status)
      try {
        const current = a.s.prefs.cards.get(key)
        if (
          a.s.prefs.sources.get(key) !== url ||
          !current ||
          !a.s.following.has(key) ||
          !a.v.available(key) ||
          a.v.linked(key)
        )
          throw Error('Subscription changed.')
        const page = await fetchPage(url, signal, key)
        if (signal.aborted) return
        const latest = await updateAuthor(current, page)
        if (latest !== current) await a.s.saveAuthor(page, url, true)
        status.textContent =
          name + ' · ' + (latest === current ? 'Already up to date' : 'New edition saved')
      } catch (e) {
        status.textContent = name + ' · ' + errorText(e)
      }
    }
  }
  report.setAttribute('aria-live', 'polite')
  return stack(
    title('Check writer pages'),
    p(
      'Each selected host can see your IP address when you check. Only newer editions signed by the same writer can replace your copy.',
    ),
    form(refresh, controls, submit('Check selected pages', 'RefreshCw')),
    report,
    btn('Return to Following', () => a.go('Home', 'Following'), 'text'),
  )
}
export function writerControls(a, id) {
  const page = a.s.prefs.cards.get(id)
  const source = a.s.prefs.sources.get(id)
  if (!page) return null
  return stack(
    fine('Saved edition · ' + date(page.issued)),
    source && fine('Updates from ' + new URL(address(source)).hostname + ' on this device'),
    div(
      'row wrapRow',
      source &&
        btn('Check for posts', () => a.show('writerSource', { source, id }), 'text', 'RefreshCw'),
      btn(
        source ? 'Change source' : 'Update writer page',
        () => a.show('openWriter', { id }),
        'text',
        'BookOpen',
      ),
      source &&
        btn(
          'Forget address',
          () => a.s.changePreferences((prefs) => prefs.sources.delete(id)),
          'text',
        ),
    ),
  )
}
