// SPDX-License-Identifier: AGPL-3.0-only

import { readResponse } from '../protocol/codec.js'
import { id } from '../protocol/fields.js'
import { accessOrigin } from '../protocol/relay-access.js'

const byId = (name) => document.getElementById(name)
const field = byId('address')
const command = byId('runCommand')
const manual = command.textContent
const help = byId('commandHelp')
const initial = help.textContent
const probe = byId('probe')
const status = byId('result')
const sample = document.querySelector('[data-sample]')
let pending

function followSection() {
  const target = document.querySelector('details:target')
  if (target) target.open = true
}
window.addEventListener('hashchange', followSection)
followSection()

// Copy only the visible text. On browsers without clipboard permission,
// select the original so the user can use their usual copy action.
function copyButton(button, target) {
  button.hidden = false
  const original = Array.from(button.childNodes)
  let timer
  button.addEventListener('click', async () => {
    clearTimeout(timer)
    try {
      await navigator.clipboard.writeText(target.textContent)
      button.textContent = 'Copied'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(target)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      button.textContent = 'Selected · Copy now'
    }
    timer = setTimeout(() => button.replaceChildren(...original), 2400)
  })
}
for (const button of document.querySelectorAll('[data-copy]'))
  copyButton(button, byId(button.dataset.copy))
for (const pre of document.querySelectorAll('pre')) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'secondary'
  button.textContent = 'Copy'
  button.setAttribute('aria-live', 'polite')
  button.title =
    pre.querySelector('code').id === 'runCommand' ? 'Copy start command' : 'Copy command'
  pre.after(button)
  copyButton(button, pre.querySelector('code'))
  const wrap = document.createElement('div')
  wrap.className = 'hostCommand'
  pre.before(wrap)
  wrap.append(pre, button)
}

// Accept only plain HTTPS hostnames and optional decimal ports. The
// generated command cannot contain credentials, paths or shell syntax.
function address(text) {
  const s = text.trim().replace(/\/$/, '').toLowerCase()
  if (!/^https:\/\/[a-z0-9.-]+(:[0-9]{1,5})?$/.test(s) || !accessOrigin(s)) return
  const url = new URL(s)
  const labels = url.hostname.split('.')
  if (
    labels.length < 2 ||
    labels.some((x) => !x || x.length > 63 || x.startsWith('-') || x.endsWith('-')) ||
    url.port === '0'
  )
    return
  if (
    ['302.social', 'mock.302.social', 'www.302.social', 'group.example.org'].includes(
      url.hostname,
    ) ||
    s === location.origin
  )
    return
  return s
}
function edit(event) {
  pending?.abort()
  pending = undefined
  probe.disabled = false
  status.textContent = ''
  const value = field.value
  const base = address(value)
  const sensitive = /#|@|llap:|\?/i.test(value)
  if (sensitive) field.value = ''
  const error =
    base || !value
      ? ''
      : sensitive
        ? 'That may include a private code. It was cleared. Use the service address alone.'
        : event?.type === 'input' && event.inputType !== 'insertFromPaste'
          ? ''
          : 'Use your own HTTPS address with no path. The example and the website itself won’t work.'
  field.setAttribute('aria-invalid', String(!!error))
  byId('problem').textContent = error
  command.textContent = base ? manual + ' ' + base : manual
  help.textContent = base ? 'Run this command in the LLAP folder.' : initial
  byId('tryAddress').hidden = !!sample || !base
}
field.addEventListener('input', edit)
field.addEventListener('change', (e) => {
  if (field.value) edit(e)
})
byId('builder').hidden = false
edit()

// Answer the same unauthenticated challenge as the starter. Don't contact
// a host on load or when typing. Don't follow redirects or use site state.
async function check(base, signal) {
  const options = {
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal,
  }
  const history = await fetch(base + '/v1/events', options)
  await history.body?.cancel()
  if (history.status !== 401)
    return 'This address didn’t ask for sign-in as expected. Check the invitation service on the computer before sharing a link.'
  const response = await fetch(base + '/v1/access/challenge', {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  const data = await readResponse(response, 4096)
  if (
    data?.origin !== base ||
    !id(data.nonce) ||
    !Number.isSafeInteger(data.until) ||
    data.until <= Date.now() ||
    data.until > Date.now() + 240000
  )
    return 'Check the address and the clocks on both devices. This response didn’t match the expected service.'
  return 'This browser reached an invitation service. Check the same address in the terminal to confirm it’s yours. Finish with a real reply from a friend.'
}
probe.addEventListener('click', async () => {
  const base = address(field.value)
  if (!base || sample || pending || window.self !== window.top) return
  const attempt = new AbortController()
  pending = attempt
  probe.disabled = true
  status.textContent = 'Checking the address…'
  try {
    const message = await check(base, AbortSignal.any([attempt.signal, AbortSignal.timeout(12000)]))
    if (pending === attempt) status.textContent = message
  } catch {
    if (pending === attempt)
      status.textContent =
        'This phone or computer couldn’t complete the check. Check the spelling, leave the service running and try another connection. Don’t share links yet.'
  } finally {
    if (pending === attempt) {
      pending = undefined
      probe.disabled = false
    }
  }
})
