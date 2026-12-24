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
import { updateQr, updateCamera } from './qr-series.js'
import { comparison, personalWords, findProfile } from './compare.js'
import { meetingFingerprint } from '../protocol/words.js'
import { qrText, readQr } from '../protocol/events.js'
import { transferText, transferPrefix } from '../protocol/transfer.js'
import { deliveryPrefix, changesPrefix, maxDeliveryBytes } from '../protocol/delivery.js'
import { maxBundleBytes } from '../protocol/codec.js'
import { linkStatus } from '../protocol/links.js'
import { invitationPrefix as meetingPrefix } from '../protocol/encounter.js'
import { invitationPrefix as groupPrefix, localCode } from './service-invite.js'
import { pendingButton, refreshAt } from './pending.js'
import { linkChoice } from './encounter.js'
import { afterMeeting } from './live-view.js'

function choose(a, m, id) {
  const { s, me } = a
  if (id === me) throw Error('That’s your own code. Use the other person’s.')
  if (!s.net.people.has(id))
    throw Error('Their profile is missing. Exchange an update or check your shared relay.')
  if (s.net.blocked(me, id)) throw Error('This link is blocked or unavailable.')
  if ((m.id && id !== m.id) || (m.expected && id !== m.expected))
    throw Error('You’re already reviewing someone else. Close this window to start again.')
  if (m.id === id) return
  m.id = id
  a.renderModal()
}
function checkUpdateType(a, data) {
  if (typeof data !== 'string' || data.length > 2048) return
  const code = localCode(data)
  if (code.startsWith(meetingPrefix))
    throw Error(
      'That’s a meeting code. Open Link up and choose “Show or scan a code”, or use offline exchange on both screens.',
    )
  if (code.startsWith(groupPrefix))
    throw Error(
      a.s.canJoinInvitation
        ? 'That’s a group invitation. Choose “I have a group invitation” and paste the link there.'
        : 'That’s a group invitation. Ask for an update from the other screen.',
    )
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
        (m.kind === 'transfer' &&
          (data.startsWith(deliveryPrefix) || data.startsWith(changesPrefix)))
      )
    ) {
      checkUpdateType(a, data)
      throw Error('Scan a 302.social code or choose the manual option.')
    }
    await receive(a, m, data)
  }
}
async function receive(a, m, data) {
  if (m.working) return
  m.working = true
  try {
    checkUpdateType(a, data)
    const result = await a.s.receive(data, m.kind === 'link' ? (m.id ?? m.expected) : undefined)
    if (a.modal !== m) return
    if (m.kind === 'link') {
      const peerKnown = m.id === result.sender
      if (result.linkMatch) m.peerMatch = result.linkMatch
      choose(a, m, result.sender)
      if (peerKnown && result.linkMatch) a.renderModal()
    } else {
      m.result = result
      a.renderModal(true)
    }
  } finally {
    m.working = false
  }
}
function exchange(a, m, signal, returnTo) {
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
    packet.replaceChildren(updateQr(signal, body, 'Your current signed update'))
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
      p(
        returnTo
          ? 'Give this update to ' + returnTo + '.'
          : 'Copy your update into a message or file for the other person. Paste their update below.',
      ),
      label('My signed update', text),
      btn('Copy my update', () => copyText(text.value), 'secondary', 'Copy'),
      !returnTo &&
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
    returnTo ? 'Save file for ' + returnTo : 'Save update',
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
    !returnTo &&
      updateCamera(
        signal,
        readCode(a, m),
        m.kind === 'transfer' ? ['transfer', 'delivery', 'changes'] : ['transfer'],
      ),
    returnTo ? sendFile : div('transferActions', sendFile, open),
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
    !a.s.demo && btn('Direct connections', () => a.show('live'), 'text', 'Radio'),
    warn(
      'Anyone who opens your update can see profiles, links, posts, reports, blocks and who messaged whom. Message contents stay encrypted. Never share your backup.',
    ),
    exchange(a, m, signal),
    a.s.browser &&
      !a.s.demo &&
      btn('Use in an app I run', () => a.show('operator'), 'text', 'Network'),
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
        : camera(
            signal,
            readCode(a, m),
            m.id
              ? 'Ask your friend to scan your code.'
              : 'Ask your friend to scan or choose “Find each other by words” below.',
          ),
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
  if (m.guest && !s.browser)
    return stack(
      title('Meet through your group'),
      note(
        'This code is for people who aren’t using a group service. If you both use the same service, open Link up on both phones instead.',
      ),
      btn(
        'Link up',
        () => {
          delete m.guest
          a.renderModal()
        },
        'primary',
        'QrCode',
      ),
    )
  if (s.browser && !m.offline) return linkChoice(a, m, signal)
  const id = m.id
  if (id && !a.v.available(id)) return warn('That profile isn’t available to link.')
  const state = id && linkStatus(s.net, me, id)
  const stamp = state?.match ? state.match.mine + '/' + state.match.theirs : null
  if (id && !('baseline' in m)) m.baseline = stamp
  const done = !!stamp && stamp !== m.baseline
  // A link can be complete here while the other screen is still waiting.
  // For a check-in, a receipt for the previous meeting is not enough.
  const handoff =
    done &&
    s.browser &&
    !s.demo &&
    m.checkedScreens !== stamp &&
    (m.peerMatch?.mine !== state.match.mine || m.peerMatch?.theirs !== state.match.theirs)
  const mine = state?.mine,
    theirs = state?.theirs
  const apart = !!(mine && theirs)
  if (m.deadline && m.deadline <= Date.now() && state?.expires !== m.deadline) m.comparison = {}
  if (state?.expires) {
    m.waited = true
    m.expired = false
  } else if (m.waited && !done) {
    m.expired = m.deadline <= Date.now()
    m.waited = false
    m.comparison = {}
  }
  if (state?.expires) m.deadline = state.expires
  const peer = id && s.person(id)
  if (handoff)
    return stack(
      title('Check both screens'),
      p('If ' + peer.name + ' is still waiting, let them scan below or open your file.'),
      fine('Keep this screen open until they see “You’re linked!” or “Check both screens” too.'),
      exchange(a, m, signal, peer.name),
      btn(
        'Both screens are ready',
        () => {
          m.checkedScreens = stamp
          a.renderModal()
        },
        'secondary',
        'Check',
      ),
    )
  const content = stack(
    title(
      done
        ? 'You’re linked!'
        : !id
          ? 'Link up'
          : apart
            ? 'Check both clocks'
            : mine
              ? 'Waiting for ' + peer.name
              : theirs
                ? 'Your turn to confirm'
                : state.direct
                  ? 'Check in again'
                  : 'Is this who you met?',
    ),
    m.replacing &&
      !done &&
      note('Check the new profile with the person in front of you. The old profile stays blocked.'),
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
      content.append(note('You and ' + peer.name + ' both confirmed.'))
    } else {
      const epoch = s.net.epoch(me, id)
      if (apart)
        content.append(
          warn(
            'Both confirmations arrived, but they’re at least ten minutes apart. Check the time on each device. Once the earlier confirmation expires, compare again in person.',
          ),
        )
      if (state.direct)
        content.append(
          note(
            'Your existing link stays active while you check in. Ask if this is still their device.',
          ),
        )
      if (m.expired)
        content.append(
          warn(
            'The ten minutes are up. Compare again before confirming. An update signed in time can still arrive later.',
          ),
        )
      const confirm = btn(
        'We’re together · Confirm',
        () => {
          if (signal.aborted) throw Error('The link changed. Compare the new words first.')
          return s.send(() => {
            if (a.modal !== m || signal.aborted || (state.expires && Date.now() >= state.expires))
              throw Error('This meeting changed. Check both screens and compare again.')
            return { type: 'meet', to: id, epoch }
          })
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
        content.append(
          fine(
            'Finish before ' +
              new Date(state.expires).toLocaleTimeString() +
              (state.direct ? '.' : '. A single confirmation gives no access.'),
          ),
        )
        refreshAt(signal, state.expires, () => a.renderModal(true))
      }
      if (mine && !apart && s.demo)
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
      if (mine && !apart && s.browser)
        content.append(
          note(
            'Your code changed. Have them scan it, confirm, then scan their newest code. If you’re using files, exchange the new files.',
          ),
        )
      if (mine && !theirs && !state.direct)
        content.append(
          s.primary
            ? btn(
                'Withdraw my confirmation',
                () => a.show('withdrawLink', { id, expected: mine }),
                'text danger',
              )
            : fine(
                'Only your original device can withdraw a confirmation. Send it an update first.',
              ),
        )
    }
  } else {
    content.append(
      p(
        s.browser
          ? 'Choose offline exchange on both devices. Take turns scanning your latest codes or swapping files.'
          : 'Open Link up on both phones. Hold one phone still and scan its code with the other.',
      ),
    )
    if (s.demo)
      content.append(
        note('This is a practice link. It disappears when you reload.'),
        btn('Try a sample link', () => choose(a, m, s.demo.keys[11].id), 'primary', 'QrCode'),
        btn('Create a profile', () => a.show('start'), 'text'),
      )
    const waiting = pendingButton(a, signal, { inline: !s.browser })
    if (waiting) content.append(waiting)
  }
  if (s.browser && !done) {
    if (!id)
      content.append(
        warn(
          'Anyone who scans or opens this update gets your public history, including profiles, posts, links, reports, blocks and who messaged whom. Your private keys and drafts stay private.',
        ),
      )
    content.append(exchange(a, m, signal))
  } else if (!done && (!id || !theirs)) content.append(relayCode(a, m, signal))
  if (done) {
    const next = afterMeeting(a, id, signal)
    if (next) content.append(next)
    content.append(btn('Done', () => a.dismiss(), next ? 'secondary' : 'primary', 'Check'))
  }
  if (!done)
    content.append(
      fine(
        'The words are public. They can’t unlock a profile or prove that someone is honest, unique or using their own device.',
      ),
    )
  return content
}
