// SPDX-License-Identifier: AGPL-3.0-only

// A self-contained reading copy of an LLAP writer page. Keep this v1 template
// stable. A reader reproduces every byte before accepting a saved HTML file.
// Never feed a received document to an HTML parser, frame or live preview.
import { canon, encode, decode } from '../protocol/events.js'
import { utf } from '../protocol/codec.js'
import { maxAuthorBytes, readAuthor, verifyAuthor } from '../protocol/author.js'

export const maxReadingBytes = 6 * 1024 * 1024
const start = '<!doctype html>\n<!-- 302.social reading copy v1 -->'
const marker = '\n<template id="llap-author-v1">'
const end = '</template>\n</body>\n</html>\n'
const entities = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '\r': '&#13;',
  '\0': '�',
}
const escape = (text) => text.replace(/[&<>"'\r\0]/g, (c) => entities[c])

function date(stamp) {
  const iso = new Date(stamp).toISOString()
  const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
  return (
    '<time datetime="' +
    iso +
    '">' +
    Number(iso.slice(8, 10)) +
    ' ' +
    months[Number(iso.slice(5, 7)) - 1] +
    ' ' +
    iso.slice(0, 4) +
    ' · ' +
    iso.slice(11, 16) +
    ' UTC</time>'
  )
}
function article({ body, time }, i) {
  const tags = [body.topic && '#' + body.topic, body.place].filter(Boolean)
  return (
    '<article id="post-' +
    (i + 1) +
    '">\n' +
    '<h2><a href="#post-' +
    (i + 1) +
    '">' +
    date(time) +
    '</a></h2>\n' +
    (tags.length
      ? '<p class="tags">' + tags.map((s) => '<bdi>' + escape(s) + '</bdi>').join(' · ') + '</p>\n'
      : '') +
    '<p dir="auto" class="writing">' +
    escape(body.text) +
    '</p>\n' +
    (body.image
      ? '<img alt="' + escape(body.alt || 'Post photo') + '" src="' + escape(body.image) + '">\n'
      : '') +
    '</article>'
  )
}

// Only validated JPEG data, literal text, dates and the canonical signed
// payload vary. No external stylesheet, font, script or automatic request.
function render(page) {
  const name = escape(page.profile.name)
  const total = page.posts.length
  return (
    start +
    `
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,">
<title>${name} · 302.social</title>
<style>
:root{color-scheme:light dark;--paper:#fbfaf5;--ink:#172d27;--muted:#52665d;--line:#cfd9cd;--accent:#155d4c;--mark:#b94b2c;font:1rem/1.55 system-ui,sans-serif}
@media(prefers-color-scheme:dark){:root{--paper:#17221e;--ink:#f1f4ea;--muted:#becac4;--line:#3b5249;--accent:#9de4c6;--mark:#ffab8c}}
body{margin:auto;padding:clamp(1rem,5vw,3.4rem);max-width:40rem;background:var(--paper);color:var(--ink);overflow-wrap:anywhere}
header{border-top:4px solid var(--accent);padding:1rem 0 1.6rem}
header>div{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}
header b{color:var(--accent);font-size:1.12rem}
header b span{color:var(--mark);font-size:1.3rem;margin-right:.25rem}
h1{font-size:clamp(2.1rem,8vw,3.45rem);line-height:1.1;letter-spacing:-.04em;margin:2.2rem 0 .6rem}
h2,p{margin:0}
h2,small,footer{font-size:.93rem;color:var(--muted)}
a{color:var(--accent);text-underline-offset:.19em}
article{padding:1.6rem 0 2rem;border-top:1px solid var(--line)}
article h2 a{color:var(--muted);font-weight:550}
.writing{font:1.25rem/1.62 Georgia,serif;margin-top:.7rem}
[dir=auto]{unicode-bidi:plaintext;white-space:pre-wrap}
.tags{color:var(--accent);font-weight:650;margin-top:.65rem}
img{display:block;width:auto;max-width:100%;height:auto;border-radius:1rem;margin-top:1rem}
footer{padding:1.5rem 0;border-top:2px solid var(--accent)}
footer p{margin:.65rem 0}
summary{cursor:pointer;font-weight:600;color:var(--accent)}
code{display:block;margin:.65rem 0}
@media print{:root{--paper:white;--ink:black;--muted:#333;--accent:#133;--line:#ccc;--mark:#133}body{padding:0}article{break-inside:avoid}img{max-height:60vh;object-fit:contain}}
</style>
</head>
<body id="top">
<header>
<div><b><span aria-hidden="true">↪</span>302.social</b><small>Reading copy · ${total === 1 ? '1 post' : total + ' posts'}</small></div>
<h1 dir="auto">${name}</h1>
${page.profile.bio ? '<p dir="auto">' + escape(page.profile.bio) + '</p>' : ''}
</header>
<main>
${total ? page.posts.map(article).join('\n') : '<p>This edition contains the profile only.</p>'}
</main>
<footer>
<strong>Published ${date(page.issued)}</strong>
<p>This copy can be edited. To check the signature, <a href="https://302.social/#read-writer" rel="noreferrer">open this file in 302.social</a> and compare the writer’s words through a source you trust. No account needed.</p>
<details><summary>Writer’s public key</summary><code dir="ltr">${page.author}</code>A name can be copied. A signature alone can’t tell you who holds this key.</details>
${total > 2 ? '<p><a href="#top">Back to the top</a></p>' : ''}
</footer>` +
    marker +
    encode(utf(canon(page))) +
    end
  )
}

export async function readingCopy(page) {
  const html = render(await verifyAuthor(page))
  if (utf(html).length > maxReadingBytes) throw Error('Choose fewer posts for this reading copy.')
  return html
}

export async function readWriterFile(bytes, expected) {
  if (!(bytes instanceof Uint8Array) || bytes.length > maxReadingBytes)
    throw Error('Choose a reading copy up to 6 MiB or a signed writer file up to 2 MiB.')
  if (bytes[0] !== 60) return readAuthor(bytes, expected)
  const html = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const offset = html.indexOf(marker)
  if (!html.startsWith(start) || !html.endsWith(end) || offset < 0)
    throw Error('Choose the original HTML downloaded by the writer or their signed JSON file.')
  const data = html.slice(offset + marker.length, -end.length)
  if (data.length > Math.ceil((maxAuthorBytes * 4) / 3))
    throw Error('The signed edition is too large.')
  const page = await readAuthor(decode(data), expected)
  if (render(page) !== html)
    throw Error(
      'The visible page differs from the signed edition. Ask the writer for the original file.',
    )
  return page
}
