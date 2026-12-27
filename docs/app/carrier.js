// SPDX-License-Identifier: AGPL-3.0-only

import {
  deliveryPrefix,
  changesPrefix,
  changesSize,
  maxDeliveryBytes,
} from '../protocol/delivery.js'
import {
  h,
  div,
  stack,
  p,
  title,
  strong,
  note,
  warn,
  fine,
  btn,
  copyText,
  fileButton,
  download,
  form,
  submit,
  area,
  label,
  toast,
  link,
  person,
} from './dom.js'
import { updateQr, updateCamera } from './qr-series.js'
import { maxQrBytes } from '../protocol/qr-parts.js'
import { checkAudience } from '../protocol/audience.js'

// Check support while rendering. Only call the system picker directly from
// a separate user gesture, after preparation and recipient review.
function supported(data) {
  try {
    return typeof navigator.share === 'function' && navigator.canShare?.(data)
  } catch {
    return false
  }
}
function send(data) {
  return navigator.share(data).catch((e) => {
    if (e.name !== 'AbortError')
      throw Error('This app couldn’t take the update. Save the file and attach it instead.')
  })
}
export function shareTextFile(name, text, check = () => {}) {
  if (typeof File === 'undefined' || !navigator.share) return null
  const data = { files: [new File([text], name, { type: 'text/plain' })] }
  if (!supported(data)) return null
  return btn(
    'Share file',
    () => {
      check()
      return send(data)
    },
    'secondary compact',
    'Share2',
  )
}
const filename = '302-update.llap.txt'

export function delivery(a, m, signal) {
  const { s } = a,
    { members } = m
  if (!s.browser || !s.canChat(members))
    return stack(
      title('Delivery unavailable'),
      warn('Everyone in the conversation needs a current path.'),
    )
  try {
    checkAudience(s.net, members, m.expected)
  } catch {
    return stack(
      title('Devices changed'),
      warn('Go back to the conversation to check who can receive your update.'),
      btn('Back to conversation', () => a.back(), 'text'),
    )
  }
  const others = members.filter((k) => k !== a.me)
  const recipients = others.map((k) => person(a, k))
  const prepared = m.prepared
  const tip = s.net.tip
  m.keep = () => s.canChat(members) && s.net.tip === tip
  async function prepare(compact) {
    const result = await s.delivery(members, compact, m.expected)
    if (a.modal === m) {
      m.prepared = result
      a.renderModal()
    }
  }
  if (!prepared || prepared.tip !== tip) {
    const plan = changesSize(s.net, s.me, members, s.prefs.exchangeHints)
    return stack(
      title('Send via another app'),
      p(
        'Make one encrypted update for ' +
          (others.length === 1 ? 'this person' : 'these people') +
          '. It includes the messages and letters saved to this chat. Drafts stay here.',
      ),
      recipients,
      warn(
        strong('Check who can receive it. '),
        'They’ll also receive your full public network history. That includes profiles, links, posts, reports, blocks and who messaged whom. Other conversations stay encrypted.',
      ),
      fine(
        'The app you choose can see the file size and recipient IDs. Share only with the people listed above.',
      ),
      prepared && note('Your network has changed. Make a fresh update.'),
      plan && [
        note(
          strong('A smaller file is available. '),
          'Include ' +
            plan.count.toLocaleString() +
            ' signed ' +
            (plan.count === 1 ? 'record' : 'records') +
            ' and skip ' +
            plan.omitted.toLocaleString() +
            ' shared earlier. If anyone has restored a backup, use the full file.',
        ),
        btn('Prepare just the changes', () => prepare(true), 'primary', 'Lock'),
        fine('Or include the full history'),
      ],
      btn('Prepare encrypted update', () => prepare(false), plan ? 'secondary' : 'primary', 'Lock'),
      btn('Back to conversation', () => a.back(), 'text', 'ArrowLeft'),
    )
  }
  const { code } = prepared
  function checkNow() {
    if (a.modal !== m || s.net.tip !== prepared.tip || !s.canChat(members))
      throw Error('Your network changed. Prepare a fresh update.')
  }
  const asText = { text: code }
  return stack(
    title('Encrypted update ready'),
    fine(
      'For ',
      others.map((k, i) => [i ? ', ' : null, h('bdi', null, s.person(k).name)]),
      ' · ',
      Math.ceil(code.length / 1024).toLocaleString() + ' KB',
    ),
    note(
      strong(prepared.compact ? 'Changes only. ' : 'Full file. '),
      'Send the same file to each person. They can open it in Messages → Open a message file or code.',
    ),
    div(
      'row wrapRow',
      shareTextFile(filename, code, checkNow),
      btn(
        'Save encrypted file',
        () => {
          checkNow()
          download(filename, code, 'text/plain')
        },
        'primary compact',
        'Download',
      ),
    ),
    code.length <= maxQrBytes &&
      h(
        'details',
        { class: 'localSetup' },
        h('summary', null, code.length <= 2200 ? 'Show a QR code' : 'Send with QR codes'),
        div('exchange', updateQr(signal, code, 'Encrypted conversation update')),
      ),
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'Use text instead'),
      stack(
        fine('Send the whole block in one piece. Some apps shorten long messages.'),
        area('encrypted', '', {
          readonly: true,
          rows: 3,
          spellcheck: 'false',
          value: code,
          'aria-label': 'Encrypted update',
        }),
        div(
          'row wrapRow',
          btn(
            'Copy encrypted update',
            () => {
              checkNow()
              return copyText(code)
            },
            'secondary compact',
            'Copy',
          ),
          code.length <= 6000 &&
            supported(asText) &&
            btn(
              'Share text',
              () => {
                checkNow()
                return send(asText)
              },
              'text',
              'Share2',
            ),
        ),
      ),
    ),
    fine(
      'Sharing a file is separate from delivery. Only the recipient can tell you they received it.',
    ),
    prepared.compact &&
      btn('Make a full file instead', () => prepare(false), 'secondary', 'FileDown'),
    btn('Back to conversation', () => a.back(), 'text', 'ArrowLeft'),
  )
}

export function inboxFile(a, m, signal) {
  async function read(value) {
    if (m.working || signal.aborted) return
    const text = value.trim()
    if (!text.startsWith(deliveryPrefix) && !text.startsWith(changesPrefix))
      throw Error(
        'Choose an encrypted conversation update. For a public update, use Settings → Sync and servers → Exchange updates.',
      )
    m.working = true
    try {
      const { members, count } = await a.s.receive(text)
      if (a.modal !== m || signal.aborted) return
      a.dismiss()
      a.show('chat', { members })
      toast(count ? 'Update opened.' : 'This update was already here.')
    } finally {
      m.working = false
    }
  }
  return stack(
    title('Open a message file or code'),
    p(
      'Open the attachment or text you received. We’ll check the signatures and your links before opening the conversation.',
    ),
    fileButton('Choose encrypted file', '.txt,text/plain', async (file) => {
      if (file.size > maxDeliveryBytes) throw Error('Choose a file up to 35 MiB.')
      await read(await file.text())
    }),
    m.scan
      ? updateCamera(
          signal,
          async (value) => {
            if (m.last === value) return
            m.last = value
            await read(value)
          },
          ['delivery', 'changes'],
        )
      : btn(
          'Scan encrypted code',
          () => {
            m.scan = true
            a.renderModal()
          },
          'secondary',
          'ScanQrCode',
        ),
    form(
      (d) => read(d.get('incoming').trim()),
      label(
        'Or paste the encrypted text',
        area('incoming', 'llap:delivery:1:…', {
          required: true,
          rows: 3,
          autocapitalize: 'none',
          autocomplete: 'off',
          spellcheck: 'false',
          maxlength: maxDeliveryBytes,
        }),
      ),
      submit('Open conversation', 'MessageCircle'),
    ),
    link('guide.html#delivery', 'What does the file contain?'),
  )
}
