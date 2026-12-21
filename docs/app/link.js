// SPDX-License-Identifier: AGPL-3.0-only
import {
  h,
  div,
  stack,
  row,
  p,
  btn,
  input,
  form,
  submit,
  label,
  title,
  sub,
  face,
  person,
  note,
  warn,
  empty,
  fine,
  strong,
  toast,
  area,
  download,
  fileButton,
  copyText,
  icon,
  errorText,
} from './dom.js'
import { qr, camera } from './qr.js'
import { comparison, personalWords, findProfile } from './compare.js'
import { meetingFingerprint } from '../protocol/words.js'
import { qrText, readQr } from '../protocol/events.js'
import { transferText, transferPrefix } from '../protocol/transfer.js'
import { deliveryPrefix, maxDeliveryBytes } from '../protocol/delivery.js'
import { maxBundleBytes } from '../protocol/codec.js'
import { windowMs } from '../protocol/network.js'
import { linkChoice } from './encounter.js'

function choose(a, m, id) {
  const { s, me } = a
  if (id === me) throw Error('That’s your own code. Use the other person’s.')
  if (!s.net.people.has(id))
    throw Error('Their profile is missing. Exchange an update or check your shared relay.')
  if (s.net.blocked(me, id)) throw Error('This link is blocked or unavailable.')
  if (m.id && id !== m.id)
    throw Error('You’re already reviewing someone else. Close this window to start again.')
  if (m.id === id) return
  m.id = id
  a.renderModal()
}
function readCode(a, m) {
  return async (data) => {
    if (data === m.last || data === m.current || m.working) return
    m.last = data
    const id = readQr(data)
    if (id) {
      choose(a, m, id)
      return
    }
    if (
      !a.s.browser ||
      !(
        data.startsWith(transferPrefix) ||
        (m.kind === 'transfer' && data.startsWith(deliveryPrefix))
      )
    )
      throw Error('Scan a 302.social code or choose the manual option.')
    await receive(a, m, data)
  }
}
async function receive(a, m, data) {
  if (m.working) return
  m.working = true
  try {
    const result = await a.s.receive(data, m.kind === 'link' ? m.id : undefined)
    if (a.modal !== m) return
    if (m.kind === 'link') choose(a, m, result.sender)
    else {
      m.result = result
      a.renderModal(true)
    }
  } finally {
    m.working = false
  }
}
function exchange(a, m, signal) {
  const { s, me } = a
  const packet = div('packetCode', fine('Preparing your update…'))
  const text = area('mine', '', { 'aria-label': 'My signed update', readonly: true, rows: 2 })
  const pasted = area('theirs', 'Paste their signed update', {
    required: true,
    rows: 3,
    maxlength: m.kind === 'transfer' ? maxDeliveryBytes : Math.ceil(maxBundleBytes * 1.4),
    value: m.paste || '',
    oninput: (e) => (m.paste = e.target.value),
  })
  const outgoing = s.packet()
  async function show() {
    const data = await outgoing
    if (signal.aborted) return
    const body = await transferText(data)
    if (signal.aborted) return
    m.current = body
    text.value = body
    if (body.length <= 2200) packet.replaceChildren(qr(body, 'Your current signed update'))
    else
      packet.replaceChildren(
        note('This update won’t fit a single code. Use a file or copy and paste below.'),
      )
  }
  void show().catch((e) => {
    if (!signal.aborted) packet.replaceChildren(warn(errorText(e)))
  })
  const manual = h(
    'details',
    {
      class: 'localSetup',
      open: m.manual,
      ontoggle: (e) => {
        if (!signal.aborted) m.manual = e.target.open
      },
    },
    h('summary', null, 'Use copy and paste instead'),
    stack(
      p('Copy your update into a message or file for the other person. Paste their update below.'),
      label('My signed update', text),
      btn('Copy my update', () => copyText(text.value), 'secondary', 'Copy'),
      form(
        async (d) => {
          m.paste = ''
          await receive(a, m, d.get('theirs').trim())
          pasted.value = ''
        },
        pasted,
        submit('Open pasted update', 'FileUp'),
      ),
    ),
  )
  const sendFile = btn(
    'Save update',
    async () => download('302-update.llap', JSON.stringify(await outgoing)),
    'secondary',
    'Download',
  )
  const open = fileButton(
    'Open update',
    m.kind === 'transfer' ? '.llap,application/json,.txt,text/plain' : '.llap,application/json',
    async (file) => {
      if (file.size > (m.kind === 'transfer' ? maxDeliveryBytes : maxBundleBytes))
        throw Error('This update is too large.')
      await receive(a, m, new Uint8Array(await file.arrayBuffer()))
    },
  )
  return div(
    'exchange stack',
    packet,
    camera(signal, readCode(a, m)),
    div('transferActions', sendFile, open),
    manual,
  )
}
export function transfer(a, m, signal) {
  const sender = m.result?.sender
  return stack(
    title('Exchange updates'),
    m.result &&
      note(
        strong(a.s.person(sender).name),
        m.result.count
          ? ' · Added ' + m.result.count + ' signed updates.'
          : ' · Already up to date.',
      ),
    m.result?.members &&
      btn(
        'Open conversation',
        () => a.show('chat', { members: m.result.members }),
        'secondary',
        'MessageCircle',
      ),
    p('Show your code or send a file, then open theirs. Both people need the new information.'),
    !a.s.demo && btn('Live sharing', () => a.show('live'), 'text', 'Radio'),
    warn(
      'This shares all public history you have, including names, links, reports, blocks and encrypted message addresses. It excludes your keys and drafts. Don’t share your backup.',
    ),
    exchange(a, m, signal),
    sender &&
      btn(
        'See ' + a.s.person(sender).name + '’s profile',
        () => a.show('profile', { id: sender }),
        'text',
      ),
  )
}
function relayCode(a, m, signal) {
  const { s, me } = a
  return stack(
    div(
      'codes',
      div('myCode', qr(qrText(me), 'Your personal code')),
      s.demo
        ? div('camera errorCam', icon('QrCode'), fine('Sample only. No camera needed.'))
        : camera(signal, readCode(a, m)),
    ),
    !m.id &&
      h(
        'details',
        {
          class: 'localSetup myCodeLookup',
          open: m.lookup,
          ontoggle: (e) => {
            if (!signal.aborted) m.lookup = e.target.open
          },
        },
        h('summary', null, 'Find each other by words'),
        p(
          'Read your personal words to the other person, or type theirs below. Once you find each other, you’ll see a new set to compare together.',
        ),
        div('myCode', personalWords(me, (m.personal ??= {}), signal)),
        form(
          async (d) => {
            const id = await findProfile(s.net.people.values(), d.get('code'), m.personal.language)
            if (!signal.aborted) choose(a, m, id)
          },
          div(
            'row',
            input('code', 'Their eight words or code', {
              spellcheck: 'false',
              value: m.lookupText ?? '',
              oninput: (e) => (m.lookupText = e.target.value),
              required: true,
              autocomplete: 'off',
              maxlength: 220,
              'aria-label': 'Their code',
            }),
            submit('Check', null, 'secondary'),
          ),
        ),
      ),
  )
}
export function linkUp(a, m, signal) {
  const { s, me } = a
  if (s.browser && !m.offline) return linkChoice(a, m, signal)
  const id = m.id
  if (id && !a.v.available(id)) return warn('That profile isn’t available to link.')
  const link = id && me + '/' + id,
    stamp = link && s.net.checked.get(link)
  if (id && !('baseline' in m)) m.baseline = stamp ?? 0
  const done = !!stamp && stamp !== m.baseline
  const mine = id && s.net.pending(me, id),
    theirs = id && s.net.pending(id, me)
  const peer = id && s.person(id)
  const content = stack(
    title(
      done
        ? 'You’re linked!'
        : !id
          ? 'Link up'
          : mine
            ? 'Waiting for ' + peer.name
            : theirs
              ? 'Your turn to confirm'
              : 'Is this who you met?',
    ),
  )
  if (id) {
    content.append(row(face(s, id, 44), strong(peer.name)))
    const check = (active, label) =>
      div('step' + (active ? ' done' : ''), icon(active ? 'CircleCheck' : 'CircleDot'), label)
    content.append(
      div(
        'progressSteps',
        check(done || mine, done || mine ? 'You confirmed' : 'Your turn'),
        check(done || theirs, done || theirs ? 'They confirmed' : 'Their turn'),
      ),
    )
    if (done) {
      content.append(
        note(
          'You and ' +
            peer.name +
            ' both confirmed. ' +
            (s.browser
              ? 'Keep your code open until their screen also says “You’re linked!”'
              : 'You can now talk and share updates.'),
        ),
        btn('Done', () => a.dismiss(), 'primary', 'Check'),
      )
    } else {
      const epoch = s.net.epoch(me, id)
      const confirm = btn(
        'We’re together · Confirm',
        () => {
          if (signal.aborted) throw Error('The link changed. Compare the new words first.')
          return s.send({ type: 'meet', to: id, epoch })
        },
        'primary',
        'Check',
        { disabled: true },
      )
      content.append(
        p(
          s.demo
            ? 'Practice comparing all eight words in order. Only confirm in person when both screens match.'
            : 'While you’re together, read all eight words in order. If any differ, stop.',
        ),
        comparison(meetingFingerprint(me, id, epoch), (m.comparison ??= {}), signal, {
          ready: (ok) => (confirm.disabled = !ok),
        }),
      )
      if (!mine) content.append(confirm)
      if (mine || theirs) {
        const start = s.net.meets.get(mine ? link : id + '/' + me)?.time
        const expires = start + windowMs - Date.now()
        if (expires > 0) {
          content.append(
            fine(
              'Finish before ' +
                new Date(start + windowMs).toLocaleTimeString() +
                '. A single confirmation gives no access.',
            ),
          )
          const timer = setTimeout(() => a.renderModal(true), expires + 50)
          signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
        }
      }
      if (mine && s.demo)
        content.append(
          btn(
            'Simulate their confirmation',
            () =>
              s.meet(
                me,
                s.demo.keys.find((k) => k.id === id),
              ),
            'secondary',
          ),
        )
      if (mine && s.browser)
        content.append(
          note(
            'Your code changed. Have them scan it, confirm, then scan their newest code. If you’re using files, exchange the new files.',
          ),
        )
    }
  } else {
    content.append(
      p(
        'Open Link up on both devices. Show your code and scan theirs. Either person can go first.',
      ),
    )
    if (s.demo)
      content.append(
        note('This is a practice link. It disappears when you reload.'),
        btn('Try a sample link', () => choose(a, m, s.demo.keys[11].id), 'primary', 'QrCode'),
        btn('Start my network', () => a.show('start'), 'text'),
      )
    const incoming = [...s.net.people.keys()].filter((id) => s.net.pending(id, me))
    for (const id of incoming)
      content.append(
        person(
          a,
          id,
          btn('Review', () => choose(a, m, id), 'secondary compact'),
          'Waiting for you',
        ),
      )
  }
  if (s.browser) {
    if (!id)
      content.append(
        warn(
          'Anyone who scans this update gets your public history, including past links, reports, blocks and message addresses. Your keys and drafts stay private.',
        ),
      )
    content.append(exchange(a, m, signal))
  } else if (!done && (!id || !theirs)) content.append(relayCode(a, m, signal))
  if (!done)
    content.append(
      fine(
        'The words are public. They can’t unlock a profile or prove that someone is honest, unique or using their own device.',
      ),
    )
  return content
}
