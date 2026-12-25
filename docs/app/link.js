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
import { qr } from './qr.js'
import { scanPanel } from './scan.js'
import { scanCode, readScanCode, scanTag } from '../protocol/relay-access.js'
import { endpoint, freshNonce } from '../protocol/live.js'
import { updateQr, updateCamera } from './qr-series.js'
import { comparison, personalWords, findProfile } from './compare.js'
import { meetingFingerprint } from '../protocol/words.js'
import { qrText, readQr } from '../protocol/events.js'
import { transferText, transferPrefix } from '../protocol/transfer.js'
import { deliveryPrefix, changesPrefix, maxDeliveryBytes } from '../protocol/delivery.js'
import { maxBundleBytes } from '../protocol/codec.js'
import { linkStatus, pendingLinks } from '../protocol/links.js'
import { isMeetingCode } from '../protocol/encounter.js'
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
  if (isMeetingCode(code))
    throw Error(
      'That’s a meeting code. Open Link up on both screens, or both choose offline exchange.',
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
// A personal lookup works even when neither browser has a camera.
function wordLookup(a, m, signal) {
  const { s, me } = a
  return h(
    'details',
    {
      class: 'localSetup myCodeLookup meetingOptions',
      open: m.lookup,
      ontoggle: (e) => {
        if (signal.aborted) return
        if (e.target.open && !m.lookup)
          e.target.querySelector('summary').scrollIntoView({ block: 'start' })
        m.lookup = e.target.open
      },
    },
    h('summary', null, 'Find each other by words'),
    p(
      'Read your personal words to your friend, or enter theirs. Then compare the new set on both screens.',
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
    m.scan?.nonce &&
      fine('Your group service sees who scans whose code. Camera images stay on this device.'),
  )
}

// Group members already have each other’s public profiles. Keep the scan
// on their existing service. Its hint never chooses a profile for them.
function groupScan(a, m, signal) {
  const { s, me } = a
  const access = s.access
  const state = (m.scan ??= {
    nonce: access?.scanHints ? freshNonce() : null,
    expires: Date.now() + 5 * 60_000,
  })
  const restart = () => {
    delete m.scan
    a.renderModal()
  }
  if (state.nonce && (!access?.scanHints || state.expires <= Date.now()))
    return stack(title('Meeting code expired'), btn('Start again', restart, 'primary', 'RefreshCw'))
  if (s.frozen) return warn('Use an active device to link up.')
  const panel = scanPanel(signal, read, 'Camera unavailable. Find each other by words below.')
  const lookup = wordLookup(a, m, signal)
  panel.code.replaceChildren(
    qr(state.nonce ? scanCode(s.slot, state.nonce) : qrText(me), 'Your meeting code'),
  )
  const active = () =>
    !signal.aborted && a.modal === m && (!state.nonce || Date.now() < state.expires)
  function owner(slot) {
    const id = endpoint(s.net, slot)?.owner
    if (id === me) throw Error('That’s your own profile. Scan the other screen.')
    if (!id || !a.v.available(id))
      throw Error('Check that you’re both using the same group service.')
    if (m.expected && id !== m.expected) throw Error('You’re checking a different person.')
    return id
  }
  const manual = btn(
    'Compare words',
    () => {
      if (active() && state.read) choose(a, m, owner(state.read.slot))
    },
    'secondary',
  )
  const alternative = div('oneCamera', manual)
  lookup.querySelector('summary').after(alternative)
  // Keep the camera open across unrelated posts. An incoming signed
  // confirmation must still bring up the ordinary Review action.
  const pending = pendingButton(a, signal, { inline: true, id: m.expected })
  m.keep = () =>
    !m.id &&
    !s.frozen &&
    !pending &&
    !pendingLinks(s.net, me).length &&
    (!state.nonce || access.scanHints) &&
    (!state.read ||
      (endpoint(s.net, state.read.slot)?.owner === state.read.owner &&
        a.v.available(state.read.owner)))
  function matches(incoming, code) {
    return incoming.slot === code.slot && incoming.tag === code.tag
  }
  let timerSet = false
  function refresh() {
    if (!active()) return
    const { incoming, read } = state
    const received = incoming && (!read || matches(incoming, read))
    panel.checks(received, !!read)
    alternative.hidden = !read
    if (!read) return
    if (endpoint(s.net, read.slot)?.owner !== read.owner || !a.v.available(read.owner)) {
      panel.wait(
        false,
        'That device is no longer available.',
        btn('Start again', restart, 'secondary'),
      )
      alternative.hidden = true
      return
    }
    if (received && state.sent) {
      choose(a, m, read.owner)
      return
    }
    const waiting = read.tag && !state.failed && Date.now() < read.retryAt
    if (waiting) {
      panel.wait(false, 'Keep showing your code to ' + s.person(read.owner).name + '.')
      if (!timerSet) {
        timerSet = true
        refreshAt(signal, read.retryAt, refresh)
      }
    } else {
      const message = state.failed
        ? 'Couldn’t check their scan. Compare together instead.'
        : read.tag
          ? 'Both scanned? You can compare the words now.'
          : 'Let them scan your code too.'
      panel.wait(false, message, manual)
    }
  }
  async function read(text) {
    if (!active() || state.read) return
    const code = readScanCode(text)
    const slot = code?.slot ?? readQr(text)
    if (!slot) {
      if (isMeetingCode(localCode(text)))
        throw Error(
          'That’s a code from outside the group. Use profiles in the same group to link up.',
        )
      checkUpdateType(a, text)
      throw Error('Ask your friend to open Link up.')
    }
    const local = {
      slot,
      owner: owner(slot),
      tag: code && state.nonce ? await scanTag(code.nonce) : null,
      retryAt: Date.now() + 12000,
    }
    if (!active()) return
    if (local.tag && state.incoming && !matches(state.incoming, local))
      throw Error('That code doesn’t match the other screen. Start again together.')
    state.read = local
    lookup.open = false
    refresh()
    if (!local.tag) return
    try {
      await access.reportScan(code, state.nonce, signal)
      state.sent = true
    } catch {
      state.failed = true
    }
    refresh()
  }
  if (state.nonce) {
    refreshAt(signal, state.expires, () => a.renderModal())
    access.watchScan(
      state.nonce,
      (hint) => {
        if (!active() || state.incoming || (state.read && !matches(hint, state.read))) return
        const who = endpoint(s.net, hint.slot)?.owner
        if (!who || who === me || !a.v.available(who) || (m.expected && m.expected !== who)) return
        state.incoming = hint
        refresh()
      },
      signal,
    )
  }
  if (s.demo)
    panel.reader.replaceChildren(
      stack(
        fine('Practice without a camera. Reload to reset.'),
        btn('Try a sample link', () => choose(a, m, s.demo.keys[11].id), 'primary', 'QrCode'),
        btn('Create a profile', () => a.show('start'), 'text'),
      ),
    )
  else if (!state.read) panel.start()
  refresh()
  return panel.view(null, pending, lookup)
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
  // Starting from a profile pins the lookup to that person. An unfinished
  // meeting already has a peer and can go directly back to the comparison.
  if (
    !s.browser &&
    !s.demo &&
    m.id &&
    !m.scan &&
    !m.offline &&
    !linkStatus(s.net, me, m.id).expires
  ) {
    m.expected = m.id
    delete m.id
  }
  if (!s.browser && m.expected && !a.v.available(m.expected))
    return warn('That profile isn’t available to link.')
  if (!s.browser && !m.id) return groupScan(a, m, signal)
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
  const scanned = m.scan?.read?.owner === id && !!id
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
                  : scanned
                    ? 'Compare with ' + peer.name
                    : 'Is this who you met?',
    ),
    m.replacing &&
      !done &&
      note('Check the new profile with the person in front of you. The old profile stays blocked.'),
  )
  if (id) {
    if (!s.browser && !done) content.classList.add('meetingCompare')
    if (!scanned || done || mine || theirs || state.direct)
      content.append(row(face(s, id, 44), strong(peer.name)))
    const check = (active, label) =>
      div('step' + (active ? ' done' : ''), icon(active ? 'CircleCheck' : 'CircleDot'), label)
    if (!scanned || done || mine || theirs)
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
      const lapsed = !state.direct && !mine && s.lapsed.some((entry) => entry.peer === id)
      const elsewhere = !state.direct && !mine ? s.lapsedElsewhere(id) : []
      if (s.expired.has(id) && !mine && !state.direct)
        content.append(
          warn(
            'Your earlier confirmation expired before ' +
              peer.name +
              ' answered, so it no longer counts. Compare again together to link.',
          ),
        )
      else if (lapsed && !s.primary)
        content.append(
          warn(
            'Your confirmation from this device expired before ' +
              peer.name +
              ' answered. Open your original device to clear it, then compare again together.',
          ),
        )
      else if (m.expired)
        content.append(
          warn('The ten minutes are up. Compare again together before confirming.'),
        )
      for (const entry of elsewhere)
        content.append(
          warn(
            'A confirmation from one of your other devices expired before ' +
              peer.name +
              ' answered. If you didn’t finish linking there, clear it so it can’t be completed later.',
          ),
          btn(
            'Clear expired confirmation',
            () => s.clearLapsed(id, entry.half),
            'secondary',
          ),
        )
      const confirm = btn(
        'We’re together · Confirm',
        () => {
          if (signal.aborted) throw Error('The link changed. Compare the new words first.')
          return s.send(() => {
            if (a.modal !== m || signal.aborted || (state.expires && Date.now() >= state.expires))
              throw Error('This meeting changed. Check both screens and compare again.')
            s.expired.delete(id)
            return { type: 'meet', to: id, epoch }
          })
        },
        'primary',
        'Check',
        { disabled: true },
      )
      if (s.browser)
        content.append(
          p('While you’re together, read all eight words in order. If any differ, stop.'),
        )
      content.append(
        comparison(meetingFingerprint(me, id, epoch), (m.comparison ??= {}), signal, {
          meeting: !s.browser,
          ready: (ok) => (confirm.disabled = !ok),
        }),
      )
      if (!mine) {
        if (scanned) content.append(fine('Your confirmation will be visible to your group.'))
        content.append(confirm)
        if (scanned)
          content.append(btn('Something doesn’t match', () => a.dismiss(), 'text danger'))
      }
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
        'Choose offline exchange on both devices. Take turns scanning your latest codes or swapping files.',
      ),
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
  }
  if (done) {
    const next = afterMeeting(a, id, signal)
    if (next) content.append(next)
    content.append(btn('Done', () => a.dismiss(), next ? 'secondary' : 'primary', 'Check'))
  }
  if (!done && !scanned)
    content.append(
      fine(
        'The words are public. They can’t unlock a profile or prove that someone is honest, unique or using their own device.',
      ),
    )
  return content
}
