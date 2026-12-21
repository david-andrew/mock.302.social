// SPDX-License-Identifier: AGPL-3.0-only

import { h } from './dom.js'

// Only explicit web addresses. Keep text (including all punctuation) intact
// and never send a message to a preview service. Limit nodes in long letters.
const web = /(?:^|[\s(\[{"'“‘<«（【])((?:https?):\/\/[^\s<>"“”«»‘’]+)/giu
const pairs = new Map([
  [')', '('],
  [']', '['],
  ['}', '{'],
  ['）', '（'],
  ['】', '【'],
])
function address(candidate) {
  if (candidate.length > 4096 || /[\\\p{Cc}\p{Cf}]/u.test(candidate)) return
  const counts = new Map()
  for (const c of candidate) counts.set(c, (counts.get(c) || 0) + 1)
  let end = candidate.length
  while (end) {
    const c = candidate[end - 1]
    if (pairs.has(c)) {
      if (counts.get(c) <= (counts.get(pairs.get(c)) || 0)) break
      counts.set(c, counts.get(c) - 1)
    } else if (!/[.,!?;:'。，！？：；]/u.test(c)) break
    end--
  }
  const text = candidate.slice(0, end)
  const host = text.slice(text.indexOf('//') + 2).split(/[/?#]/, 1)[0]
  if (!host || /[@%]/.test(host)) return
  try {
    const url = new URL(text)
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      !url.hostname ||
      url.username ||
      url.password
    )
      return
    return { text, href: url.href, host: url.host }
  } catch {
    return
  }
}
export function parts(text) {
  const out = []
  let offset = 0
  for (const match of text.matchAll(web)) {
    const value = address(match[1])
    if (!value) continue
    const at = match.index + match[0].length - match[1].length
    if (at > offset) out.push(text.slice(offset, at))
    out.push(value)
    offset = at + value.text.length
    if (out.length >= 160) break
  }
  if (offset < text.length) out.push(text.slice(offset))
  return out
}
export function webText(text) {
  return parts(text).map((value) =>
    typeof value === 'string'
      ? value
      : h(
          'a',
          {
            class: 'webLink',
            href: value.href,
            target: '_blank',
            rel: 'noopener noreferrer nofollow',
            referrerpolicy: 'no-referrer',
            dir: 'ltr',
            title: 'Open ' + value.host + ' in a new tab',
          },
          value.text,
        ),
  )
}
