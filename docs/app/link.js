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
import { shareTextFile } from './carrier.js'
import { qr } from './qr.js'
import { scanPanel, scanOptions } from './scan.js'
import { scanCode, readScanCode, scanTag } from '../protocol/relay-access.js'
import { endpoint, freshNonce } from '../protocol/live.js'
import { updateQr, updateCamera } from './qr-series.js'
import { comparison, personalWords, findProfile } from './compare.js'
import { meetingFingerprint } from '../protocol/words.js'
import { qrText, readQr, canon } from '../protocol/events.js'
import { transferText, transferPrefix } from '../protocol/transfer.js'
import { deliveryPrefix, changesPrefix, maxDeliveryBytes } from '../protocol/delivery.js'
import { maxBundleBytes } from '../protocol/codec.js'
import { linkStatus, pendingLinks, windowMs } from '../protocol/links.js'
import { isMeetingCode, readInvitation, invitationOwner } from '../protocol/encounter.js'
import { invitationPrefix as groupPrefix, localCode } from './service-invite.js'
import { pendingButton, refreshAt } from './pending.js'
import { linkChoice, stopMeeting, restart } from './encounter.js'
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
  if (localCode(data).startsWith(groupPrefix))
    throw Error(
      a.s.canJoinInvitation
        ? 'That’s a group invitation. Choose “I have a group invitation” and paste the link there.'
        : 'That’s a group invitation. Ask for an update from the other screen.',
    )
}
// A friend can still be on the first step here, or have opened Link up while
// this device is exchanging updates. Go on from whichever screen is behind.
async function openMeetingCode(a, m, code) {
  const ticket = await readInvitation(code)
  if (a.modal !== m) return
  if (m.kind === 'transfer') {
    a.dismiss()
    a.show('link', { guest: ticket })
    return
  }
  if (invitationOwner(ticket) !== m.id)
    throw Error('That code belongs to someone else. Close this window to start again.')
  toast('Let ' + ticket.name + ' scan this screen first. Then scan the new code on theirs.')
}
function readCode(a, m) {
  return async (data) => {
    if (data === m.last || data === m.current || m.working) return
    m.last = data
    const id = readQr(data)
    if (id && m.kind === 'transfer') {
      choose(a, m, id)
      return
    }
    if (
      !a.s.browser ||
      !(
        isMeetingCode(localCode(data)) ||
        data.startsWith(transferPrefix) ||
        (m.kind === 'transfer' &&
          (data.startsWith(deliveryPrefix) || data.startsWith(changesPrefix)))
      )
    ) {
      checkUpdateType(a, data)
      throw Error('That isn’t a 302.social code. Try scanning again.')
    }
    await receive(a, m, data)
  }
}
const stampOf = (state) => (state?.match ? state.match.mine + '/' + state.match.theirs : null)
async function receive(a, m, data, expected) {
  if (m.working) return
  m.working = true
  try {
    if (typeof data === 'string' && isMeetingCode(localCode(data)))
      return await openMeetingCode(a, m, localCode(data))
    checkUpdateType(a, data)
    // Their update may complete a meeting that was already under way here.
    const before = new Map(pendingLinks(a.s.net, a.me).map((x) => [x.peer, stampOf(x)]))
    const result = await a.s.receive(data, m.kind === 'link' ? m.id || expected : undefined)
    if (a.modal !== m) return
    if (m.kind === 'link') {
      stopMeeting(m)
      m.id = result.sender
      m.direct = m.received = true
      if (!('baseline' in m))
        m.baseline = before.has(m.id) ? before.get(m.id) : stampOf(linkStatus(a.s.net, a.me, m.id))
      if (result.linkMatch) m.peerMatch = result.linkMatch
      await sign(a, m).finally(() => a.modal === m && a.renderModal())
    } else {
      m.result = result
      a.renderModal(true)
    }
  } finally {
    m.working = false
  }
}
const consentOf = (m) => (m.approved?.until > Date.now() ? m.approved : null)
// Sign only for the person and link history this device compared. Until their
// profile arrives there’s nothing to sign yet, so come back to it then.
async function sign(a, m) {
  const { s, me } = a
  const { id } = m
  const state = linkStatus(s.net, me, id)
  const agreed = () =>
    a.modal === m && m.id === id && consentOf(m)?.epoch === canon(s.net.epoch(me, id))
  const stamp = stampOf(state)
  const finished = stamp && stamp !== m.baseline
  if (!agreed() || !state.available || state.mine || finished) return
  try {
    await s.send(() => {
      if (!agreed()) throw Error('This meeting changed. Check both screens and compare again.')
      s.expired.delete(id)
      return { type: 'meet', to: id, epoch: s.net.epoch(me, id) }
    })
  } catch (error) {
    delete m.approved
    throw error
  }
}
function exchange(a, m, signal, returnTo, instruction, heading) {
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
  const camera = h('div', { class: 'exchangeCamera', hidden: true })
  function startCamera() {
    if (!returnTo && !signal.aborted && !camera.childElementCount) {
      camera.hidden = false
      camera.append(
        updateCamera(
          signal,
          readCode(a, m),
          m.kind === 'transfer' ? ['transfer', 'delivery', 'changes'] : ['transfer'],
          linking ? 'Open “Can’t scan?” below.' : undefined,
        ),
      )
    }
  }
  async function show() {
    const data = await outgoing
    if (signal.aborted) return
    const body = await transferText(data)
    if (signal.aborted) return
    m.current = body
    text.value = body
    const codes = updateQr(signal, body, 'Your current signed update')
    const file =
      navigator.share &&
      shareTextFile('302-update.llap.txt', JSON.stringify(data), () => {
        if (signal.aborted) throw Error('Open the latest update first.')
      })
    if (file) files.prepend(file)
    if (m.kind === 'link' && (body.length > 2200 || m.files)) {
      const person = returnTo ?? s.person(m.id)?.name ?? m.peer?.name
      const alternative = scanOptions('Use the camera instead', 'localSetup', codes)
      alternative.addEventListener(
        'toggle',
        () => {
          if (alternative.open) startCamera()
        },
        { signal },
      )
      packet.replaceChildren(
        fine(
          'Send this update only to ' +
            person +
            '. Anyone who opens it can keep a copy of your public history.',
        ),
        files,
        alternative,
      )
      if (instruction) {
        if (heading && !m.received) heading.textContent = 'Exchange updates'
        instruction.textContent = returnTo
          ? 'If ' + person + ' is still waiting, send this last update.'
          : m.received
            ? 'Send your new update back to ' + person + '.'
            : 'Send your update, then open theirs. Use nearby sharing if your device offers it.'
      }
    } else {
      packet.replaceChildren(codes)
      startCamera()
    }
  }
  void show().catch((e) => {
    if (!signal.aborted) packet.replaceChildren(warn(errorText(e)))
  })
  const linking = m.kind === 'link' && !returnTo
  const sendFile = btn(
    returnTo ? 'Save file for ' + returnTo : 'Save update',
    async () => download('302-update.llap', JSON.stringify(await outgoing)),
    'secondary',
    'Download',
  )
  const limit = m.kind === 'transfer' ? maxDeliveryBytes : maxBundleBytes
  const open = fileButton('Open update', '.llap,application/json,.txt,text/plain', async (file) => {
    if (file.size > limit) throw Error('This update is too large.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const text = bytes.length < 4096 && new TextDecoder().decode(bytes).trim()
    await receive(a, m, text && isMeetingCode(localCode(text)) ? text : bytes)
  })
  const files = div('transferActions', sendFile, !returnTo && open)
  const manual = h(
    'details',
    {
      class: 'localSetup',
      open: m.manual,
      ontoggle: (e) => {
        if (!signal.aborted) m.manual = e.target.open
      },
    },
    h('summary', null, linking ? 'Can’t scan?' : 'Use copy and paste instead'),
    stack(
      p(
        returnTo
          ? 'Give this update to ' + returnTo + '.'
          : linking
            ? 'Swap updates as files or text, any way that works between your two devices.'
            : 'Copy your update into a message or file for the other person. Paste their update below.',
      ),
      linking && files,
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
  return div('exchange stack', packet, !returnTo && camera, !linking && files, manual)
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
    p(
      'To send updates, show your code or send a file. To receive updates, scan a code or open a file.',
    ),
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
const publicHistory =
  'your public history, including profiles, posts, links, reports, blocks and who messaged whom'
const disclaimer = () =>
  fine(
    'The words are public. They can’t unlock a profile or prove that someone is honest, unique or using their own device.',
  )
const mark = (active, label) =>
  div('step' + (active ? ' done' : ''), icon(active ? 'CircleCheck' : 'CircleDot'), label)
const bothSteps = (mine, theirs) =>
  div(
    'progressSteps',
    mark(mine, mine ? 'You confirmed' : 'Your turn'),
    mark(theirs, theirs ? 'They confirmed' : 'Their turn'),
  )

// Follow one meeting across redraws. Report whether it finished here and
// whether an unanswered confirmation ran out while this screen was open.
function progress(a, m) {
  const state = linkStatus(a.s.net, a.me, m.id)
  const stamp = stampOf(state)
  if (!('baseline' in m)) m.baseline = stamp
  const done = !!stamp && stamp !== m.baseline
  if (m.deadline && m.deadline <= Date.now() && state.expires !== m.deadline) m.comparison = {}
  if (state.expires) {
    m.waited = true
    m.expired = false
  } else if (m.waited && !done) {
    m.expired = m.deadline <= Date.now()
    m.waited = false
    m.comparison = {}
  }
  if (state.expires) m.deadline = state.expires
  return { state, stamp, done }
}
function clockWarning() {
  return warn(
    'Both confirmations arrived, but they’re at least ten minutes apart. Check the time on each device. Once the earlier confirmation expires, compare again in person.',
  )
}
function expiryNotes(a, m, state, name) {
  const { s } = a
  const { id } = m
  if (state.mine) return []
  if (state.direct)
    return m.expired
      ? [warn('The ten minutes are up. Compare again together before confirming.')]
      : []
  const lapsed = s.lapsed.some((entry) => entry.peer === id)
  const past = s.expired.has(id)
    ? 'Your earlier confirmation expired before ' +
      name +
      ' answered, so it no longer counts. Compare again together to link.'
    : lapsed && !s.primary
      ? 'Your confirmation from this device expired before ' +
        name +
        ' answered. Open your original device to clear it, then compare again together.'
      : m.expired
        ? 'The ten minutes are up. Compare again together before confirming.'
        : null
  return [
    past && warn(past),
    ...s
      .lapsedElsewhere(id)
      .flatMap((entry) => [
        warn(
          'A confirmation from one of your other devices expired before ' +
            name +
            ' answered. If you didn’t finish linking there, clear it so it can’t be completed later.',
        ),
        btn('Clear expired confirmation', () => s.clearLapsed(id, entry.half), 'secondary'),
      ]),
  ]
}
const checkInNote = () =>
  note('Your existing link stays active while you check in. Ask if this is still their device.')
function finishBefore(a, signal, state) {
  refreshAt(signal, state.expires, () => a.renderModal(true))
  return fine(
    'Finish before ' +
      new Date(state.expires).toLocaleTimeString() +
      (state.direct ? '.' : '. A single confirmation gives no access.'),
  )
}
function withdrawChoice(a, m, state) {
  if (!state.mine || state.theirs || state.direct) return null
  return a.s.primary
    ? btn(
        'Withdraw my confirmation',
        () => a.show('withdrawLink', { id: m.id, expected: state.mine }),
        'text danger',
      )
    : fine('Only your original device can withdraw a confirmation. Send it an update first.')
}
function linkedView(a, m, signal) {
  const { s } = a
  const next = afterMeeting(a, m.id, signal)
  const { name } = s.person(m.id)
  return stack(
    title('You’re linked!'),
    row(face(s, m.id, 44), strong(name)),
    bothSteps(true, true),
    note('You and ' + name + ' both confirmed.'),
    next,
    btn('Done', () => a.dismiss(), next ? 'secondary' : 'primary', 'Check'),
  )
}

// The two devices have no connection, so each person scans or opens what the
// other one shows. The first codes name both people and nothing more. A public
// history only appears on this screen after this person approves the words.
function directLink(a, m, signal) {
  const { s, me } = a
  const { id } = m
  if (s.net.blocked(me, id) || (!a.v.available(id) && !m.peer))
    return warn('That profile isn’t available to link.')
  const name = s.person(id)?.name ?? m.peer.name
  const { state, stamp, done } = progress(a, m)
  // A link can be complete here while the other screen is still waiting.
  // For a check-in, a receipt for the previous meeting is not enough.
  if (
    done &&
    m.checkedScreens !== stamp &&
    (m.peerMatch?.mine !== state.match.mine || m.peerMatch?.theirs !== state.match.theirs)
  ) {
    const instruction = p(
      'If ' + name + ' is still waiting, let them scan below or open your file.',
    )
    return stack(
      title('Check both screens'),
      instruction,
      fine('Keep this screen open until they see “You’re linked!” or “Check both screens” too.'),
      exchange(a, m, signal, name, instruction),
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
  }
  if (done) return linkedView(a, m, signal)

  // Their history can hold a removal this device hasn’t seen. Until it’s here,
  // compare the two profiles alone so both screens show the same words.
  const epoch = m.received || !m.peer ? s.net.epoch(me, id) : []
  const consent = consentOf(m)
  const reviewing = !m.peer && !!state.mine
  const released = !!consent || reviewing
  const agreed = reviewing || consent?.epoch === canon(epoch)
  const notes = expiryNotes(a, m, state, name)
  const replaced =
    m.replacing &&
    note('Check the new profile with the person in front of you. The old profile stays blocked.')
  if (!released && (m.approved || m.expired))
    return stack(
      title('Start again together'),
      notes.some(Boolean)
        ? notes
        : warn('The ten minutes are up. Compare again together before confirming.'),
      btn('Start again', () => restart(a, m), 'primary', 'RefreshCw'),
    )
  if (consent) refreshAt(signal, consent.until, () => a.renderModal(true))

  const words = (ready) =>
    comparison(meetingFingerprint(me, id, epoch), (m.comparison ??= {}), signal, {
      meeting: true,
      ready,
    })
  const confirm = btn(
    'Words match · Link and share',
    async () => {
      if (signal.aborted) throw Error('The link changed. Compare the new words first.')
      m.approved = { epoch: canon(epoch), until: Date.now() + windowMs }
      await sign(a, m).finally(() => a.modal === m && a.renderModal())
    },
    'primary',
    'Link2',
    { disabled: true },
  )
  const compare = [
    words((ok) => (confirm.disabled = !ok)),
    fine('When you confirm, your screen shares ' + publicHistory + '.'),
    confirm,
    btn('Something doesn’t match', () => a.dismiss(), 'text danger'),
  ]
  if (!released) {
    const waiting = m.code?.expires > Date.now()
    if (waiting) refreshAt(signal, m.code.expires, () => a.renderModal(true))
    return div(
      'stack meetingCompare',
      title(state.theirs ? 'Your turn to confirm' : 'Compare with ' + name),
      replaced,
      state.direct && checkInNote(),
      notes,
      state.theirs && bothSteps(false, true),
      compare,
      state.expires && finishBefore(a, signal, state),
      waiting &&
        scanOptions(
          'Show my code again',
          'localSetup meetingOptions',
          div('meetingCode', qr(m.code.text, 'Your five-minute meeting code')),
        ),
      disclaimer(),
    )
  }
  const apart = !!(state.mine && state.theirs)
  const instruction = p(
    m.peer && !m.received
      ? 'Scan each other’s new codes, one at a time. Either of you can go first.'
      : 'Now let ' + name + ' scan your new code. Then scan theirs once more.',
  )
  const heading = title(
    apart
      ? 'Check both clocks'
      : !agreed
        ? 'Compare once more'
        : m.peer && !m.received
          ? 'Take turns scanning'
          : 'Waiting for ' + name,
  )
  return stack(
    heading,
    replaced,
    row(face(s, id, 44, name), strong(name)),
    agreed && bothSteps(true, !!state.theirs),
    apart && clockWarning(),
    state.direct && checkInNote(),
    !agreed && [
      notes,
      note(
        'An earlier link or confirmation between you was cleared, so there’s a new set of words. Let ' +
          name +
          ' scan your new code below, then compare again.',
      ),
      div('stack meetingCompare', compare),
    ],
    agreed && instruction,
    exchange(a, m, signal, undefined, agreed && instruction, !apart && heading),
    agreed &&
      scanOptions(
        'Check the words again',
        'localSetup meetingOptions',
        words(() => {}),
      ),
    state.expires && finishBefore(a, signal, state),
    withdrawChoice(a, m, state),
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
  if (s.browser)
    return m.direct
      ? directLink(a, m, signal)
      : linkChoice(a, m, signal, {
          receive: (data, from) => receive(a, m, data, from),
          compare: (peer) => {
            m.peer = peer
            m.id = invitationOwner(peer)
            m.direct = true
            m.baseline = stampOf(linkStatus(s.net, me, m.id))
            a.renderModal()
          },
        })
  // Starting from a profile pins the lookup to that person. An unfinished
  // meeting already has a peer and can go directly back to the comparison.
  if (!s.demo && m.id && !m.scan && !m.direct && !linkStatus(s.net, me, m.id).expires) {
    m.expected = m.id
    delete m.id
  }
  if (m.expected && !a.v.available(m.expected)) return warn('That profile isn’t available to link.')
  if (!m.id) return groupScan(a, m, signal)
  const { id } = m
  if (!a.v.available(id)) return warn('That profile isn’t available to link.')
  const { state, done } = progress(a, m)
  if (done) return linkedView(a, m, signal)
  const { mine, theirs } = state
  const apart = !!(mine && theirs)
  const { name } = s.person(id)
  const scanned = m.scan?.read?.owner === id
  const plain = scanned && !mine && !theirs
  const epoch = s.net.epoch(me, id)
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
  return div(
    'stack meetingCompare',
    title(
      apart
        ? 'Check both clocks'
        : mine
          ? 'Waiting for ' + name
          : theirs
            ? 'Your turn to confirm'
            : state.direct
              ? 'Check in again'
              : scanned
                ? 'Compare with ' + name
                : 'Is this who you met?',
    ),
    m.replacing &&
      note('Check the new profile with the person in front of you. The old profile stays blocked.'),
    (!plain || state.direct) && row(face(s, id, 44), strong(name)),
    !plain && bothSteps(!!mine, !!theirs),
    apart && clockWarning(),
    state.direct && checkInNote(),
    expiryNotes(a, m, state, name),
    comparison(meetingFingerprint(me, id, epoch), (m.comparison ??= {}), signal, {
      meeting: true,
      ready: (ok) => (confirm.disabled = !ok),
    }),
    !mine && [
      scanned && fine('Your confirmation will be visible to your group.'),
      confirm,
      scanned && btn('Something doesn’t match', () => a.dismiss(), 'text danger'),
    ],
    state.expires && finishBefore(a, signal, state),
    mine &&
      !apart &&
      s.demo &&
      btn(
        'Simulate their confirmation',
        () =>
          s.meet(
            me,
            s.demo.keys.find((k) => k.id === id),
          ),
        'secondary',
      ),
    withdrawChoice(a, m, state),
    !scanned && disclaimer(),
  )
}
