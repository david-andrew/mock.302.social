// SPDX-License-Identifier: AGPL-3.0-only
import { traceFailure } from './diagnostics.js'
// Dynamic content is always a text node. No profile, post or extension supplies markup.
export function h(tag, attrs, ...children) {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value)
    else if (name === 'value') node.value = value
    else node.setAttribute(name, value === true ? '' : String(value))
  }
  for (const child of children.flat(Infinity))
    if (child != null && child !== false) node.append(child)
  return node
}
export const div = (cls, ...kids) => h('div', { class: cls }, ...kids)
export const stack = (...kids) => div('stack', ...kids)
export const row = (...kids) => div('row', ...kids)
export const title = (text) => h('h2', null, text)
export const sub = (text) => h('h3', null, text)
export const p = (...kids) => h('p', null, ...kids)
export const strong = (text) => h('b', null, text)
export const fine = (...kids) => h('small', null, ...kids)
export const label = (text, input) => h('label', null, text, input)
export const link = (url, text, cls = 'text') => h('a', { href: url, class: cls }, text)
export const note = (...children) => div('notice', ...children)
export const warn = (...children) => div('warning', ...children)
export function svg(tag, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
  return node
}
export function icon(name) {
  if (!name) return null
  const node = svg('svg', { class: 'i i-' + name, 'aria-hidden': 'true' })
  node.append(svg('use', { href: 'art/icons.svg#' + name }))
  return node
}
export function logo() {
  const mark = svg('svg', { viewBox: '0 0 42 38', width: 39, height: 36, 'aria-hidden': 'true' })
  mark.append(
    svg('path', {
      d: 'M4 28V22Q4 10 16 10H36M27 2L36 10L27 18M14 19V22Q14 29 21 29H36',
      stroke: 'currentColor',
      'stroke-width': 5.5,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      fill: 'none',
    }),
  )
  return h('span', { class: 'logo' }, mark, '302', h('span', null, '.social'))
}
export function errorText(e) {
  if (e?.name === 'NotAllowedError') return 'Permission was unavailable or cancelled.'
  if (e?.name === 'NotSupportedError')
    return 'This browser doesn’t support this feature. Try a current browser over HTTPS.'
  if (e instanceof TypeError && /fetch/i.test(e.message))
    return 'Couldn’t reach the service. Check the address and connection.'
  if (e?.name === 'QuotaExceededError')
    return 'Your device ran out of space. Keep a backup and free some storage.'
  return e?.message || 'Couldn’t finish that. Please try again.'
}
export function toast(message, problem = false) {
  document.querySelectorAll('.toast').forEach((e) => e.remove())
  const box = h(
    'button',
    {
      type: 'button',
      class: 'toast' + (problem ? ' problem' : ''),
      role: problem ? 'alert' : 'status',
      onclick: () => box.remove(),
    },
    message,
    icon('X'),
  )
  ;(document.querySelector('dialog[open]') || document.body).append(box)
  setTimeout(() => box.remove(), problem ? 9000 : 4100)
}
export async function act(control, action) {
  if (!control || control.disabled || control.getAttribute('aria-busy') === 'true') return
  const disabled = control.disabled
  const pending = control.dataset.progress
  const content = pending && [...control.childNodes]
  try {
    control.setAttribute('aria-busy', 'true')
    if (pending) control.textContent = pending
    const result = action()
    if (result?.then) {
      control.disabled = true
      await result
    }
  } catch (error) {
    traceFailure('action', error)
    toast(errorText(error), true)
  } finally {
    if (pending) control.replaceChildren(...content)
    control.removeAttribute('aria-busy')
    if (disabled !== undefined) control.disabled = disabled
  }
}
export function btn(text, run, cls = '', symbol, extra = {}) {
  return h(
    'button',
    {
      type: 'button',
      class: cls,
      onclick: (e) => void act(e.currentTarget, () => run(e)),
      ...extra,
    },
    icon(symbol),
    text,
  )
}
export const tool = (name, symbol, run, cls = 'icon') =>
  btn(null, run, cls, symbol, { 'aria-label': name, title: name })
export const submit = (text, symbol, cls = 'primary', progress) =>
  h('button', { type: 'submit', class: cls, 'data-progress': progress }, icon(symbol), text)
export const input = (name, placeholder, attrs = {}) => h('input', { name, placeholder, ...attrs })
export const area = (name, placeholder, attrs = {}) =>
  h('textarea', { name, placeholder, rows: 4, ...attrs })
export const check = (name, text, attrs = {}) =>
  h('label', { class: 'consent' }, input(name, '', { type: 'checkbox', ...attrs }), text)
// A phone can spend a few seconds opening a profile. While it works, keep
// the fields consistent with the values the person submitted.
async function runForm(f, button, action) {
  if (f.getAttribute('aria-busy')) return
  const data = new FormData(f)
  const fields = button.dataset.progress
    ? [...f.elements].filter((el) => el !== button && !el.disabled)
    : []
  f.setAttribute('aria-busy', 'true')
  try {
    for (const el of fields) el.disabled = true
    await act(button, () => action(data, f))
  } finally {
    for (const el of fields) el.disabled = false
    f.removeAttribute('aria-busy')
  }
}
export function form(action, ...kids) {
  const f = h(
    'form',
    {
      class: 'stack',
      method: 'post',
      onsubmit: (ev) => {
        ev.preventDefault()
        const button = ev.submitter || f.querySelector('[type="submit"]') || f
        void runForm(f, button, action)
      },
    },
    ...kids,
  )
  return f
}
export const codeLabel = (v) => v?.match(/.{1,4}/g)?.join(' ') || ''
export function age(t) {
  const m = Math.max(0, Math.floor((Date.now() - t) / 60000))
  return m < 1
    ? 'now'
    : m < 60
      ? m + 'm'
      : m < 1440
        ? Math.floor(m / 60) + 'h'
        : m < 10080
          ? Math.floor(m / 1440) + 'd'
          : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
// Every screen shows the name beside this, so neither form needs a description.
export function face(s, id, size = 40, name = s.person(id)?.name, image = s.picture?.(id)) {
  const color = ['#fce3d3', '#c6e8e5', '#d9e4fb', '#f9e9b6'][id.charCodeAt(0) % 4]
  const letter = [...(name || '?')][0].toUpperCase()
  const box = h(
    'span',
    {
      class: 'face',
      style:
        'width:' +
        size +
        'px;height:' +
        size +
        'px;background:' +
        color +
        ';font-size:' +
        size * 0.39 +
        'px',
      'aria-hidden': 'true',
    },
    image ? h('img', { src: image, alt: '', onerror: () => box.replaceChildren(letter) }) : letter,
  )
  return box
}
export function onlineNow(a, ids) {
  if (!a.presence || a.s.demo) return null
  const node = h('span', {
    class: 'onlineNow',
    hidden: true,
    title: 'Recently active with 302 open and unlocked',
  })
  node.refreshPresence = () => {
    const count = ids.filter((id) => a.presence.online(id)).length
    node.hidden = !count
    node.textContent = !count ? '' : ids.length === 1 ? 'Online' : count + ' online'
  }
  node.refreshPresence()
  return node
}
export function person(a, id, action, detail) {
  return div(
    'person',
    btn(
      [
        face(a.s, id),
        h(
          'span',
          null,
          strong(a.s.person(id)?.name || 'Unknown profile'),
          onlineNow(a, [id]),
          fine(
            detail ||
              (a.s.shared.friends.get(id)?.accepted ? 'You know each other · ' : '') +
                a.v.distance(id),
          ),
        ),
      ],
      () => a.show('profile', { id }),
      '',
      '',
      { 'aria-label': 'Open profile', title: a.s.person(id)?.name },
    ),
    action,
  )
}
export const empty = (symbol, headline, info, action) =>
  div('panel empty', icon(symbol), sub(headline), p(info), action)
export function download(name, data, type = 'application/json') {
  const a = h('a', { href: URL.createObjectURL(new Blob([data], { type })), download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
export function fileButton(text, accept, open, symbol = 'FileUp') {
  const field = input('file', '', {
    type: 'file',
    accept,
    'aria-label': text,
    onchange: (e) => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (file) void act(e.target, () => open(file))
    },
  })
  return h('label', { class: 'file secondary' }, icon(symbol), text, field)
}
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    toast('Copied.')
  } catch {
    throw Error('Select the text and copy it manually.')
  }
}
