// SPDX-License-Identifier: AGPL-3.0-only

import { pendingLinks, linkStatus, withdrawConfirmation } from '../protocol/links.js'
import { stack, title, p, fine, btn, row, note, warn, person, strong, face } from './dom.js'

export function refreshAt(signal, expires, redraw) {
  if (!expires || signal.aborted) return
  const timer = setTimeout(redraw, Math.max(0, expires - Date.now()) + 30)
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
}

const continueLink = (a, state) => {
  const id = state.peer
  const latest = linkStatus(a.s.net, a.me, id)
  if (
    !latest.available ||
    !latest.expires ||
    state.mine !== latest.mine ||
    state.theirs !== latest.theirs
  )
    throw Error('This meeting changed. Open Link up to check it again.')
  a.show('link', { id, direct: true })
}

const detail = (state) =>
  (state.direct ? 'Check-in' : 'First link') +
  ' · ' +
  (state.mine ? 'You confirmed' : 'Your turn') +
  ' · ' +
  new Date(state.expires).toLocaleTimeString()

const item = (a, state) =>
  person(
    a,
    state.peer,
    btn('Review', () => continueLink(a, state), 'secondary compact'),
    detail(state),
  )

export function pendingButton(a, signal, { inline = false, id = null, main = false } = {}) {
  if (a.s.frozen) return null
  const rows = id
    ? [linkStatus(a.s.net, a.me, id)].filter((state) => state.expires)
    : pendingLinks(a.s.net, a.me)
  if (!rows.length) return null
  refreshAt(signal, rows[0].expires, () => (main ? a.render() : a.renderModal(true)))
  if (id || (inline && rows.length <= 3)) return stack(...rows.map((state) => item(a, state)))
  const n = rows.length
  return btn(
    n === 1 ? '1 unfinished meeting' : n + ' unfinished meetings',
    () => a.show('pendingMeetings'),
    'secondary',
    'Clock',
  )
}

export function pendingMeetings(a, m, signal) {
  const rows = pendingLinks(a.s.net, a.me)
  const size = 6
  const start = (m.start = Math.min(
    m.start ?? 0,
    Math.max(0, Math.floor((rows.length - 1) / size) * size),
  ))
  refreshAt(signal, rows[0]?.expires, () => a.renderModal(true))
  const page = (by) => {
    m.start += by
    a.renderModal()
  }
  return stack(
    title('Unfinished meetings'),
    !rows.length
      ? note(
          'Nothing waiting. A confirmation expires if the other person hasn’t answered within ten minutes. Compare again in person.',
        )
      : [
          p(
            'Pick the person you’re with. Check their name and compare all eight words before you confirm. Times show when each window closes.',
          ),
          rows.slice(start, start + size).map((state) => item(a, state)),
          rows.length > size &&
            row(
              start > 0 && btn('Previous', () => page(-size), 'text', 'ArrowLeft'),
              fine(start + 1 + '–' + Math.min(start + size, rows.length) + ' of ' + rows.length),
              start + size < rows.length && btn('Next', () => page(size), 'text', 'ArrowRight'),
            ),
          a.s.browser &&
            fine(
              'Once you’ve confirmed, your screen shows a code with the public history you have, including profiles, links, reports and who messaged whom. Only let the person you’re with scan it.',
            ),
          fine(
            'One confirmation alone adds no access. A check-in leaves your current link in place.',
          ),
        ],
    btn('Done', () => a.back(), 'text'),
  )
}

export function withdrawLink(a, m, signal) {
  const { s, me } = a
  const { id, expected } = m
  if (m.finished)
    return stack(
      title('Confirmation withdrawn'),
      note('Updates from that meeting can no longer complete this link here.'),
      s.browser && [
        p('Share a fresh signed update so the other person and your contacts see the reset too.'),
        btn(
          'Share updated history',
          () => {
            a.dismiss()
            a.show('transfer')
          },
          'primary',
          'Share2',
        ),
      ],
      btn('Done', () => a.dismiss(), s.browser ? 'text' : 'primary'),
    )
  const state = linkStatus(s.net, me, id)
  refreshAt(signal, state.expires, () => a.renderModal(true))
  if (
    !s.primary ||
    s.frozen ||
    !state.available ||
    state.direct ||
    state.mine !== expected ||
    state.theirs
  )
    return stack(
      title('This meeting changed'),
      note(
        state.direct
          ? 'Both sides have confirmed. Your direct link is active.'
          : 'That confirmation is no longer waiting.',
      ),
      btn('Done', () => a.dismiss(), 'primary'),
    )
  const send = async () => {
    await s.send(() => {
      if (a.modal !== m) throw Error('This window closed. No confirmation withdrawn.')
      return withdrawConfirmation(s.net, s.me, id, expected)
    })
    m.finished = true
    if (a.modal === m) a.renderModal()
  }
  return stack(
    title('Withdraw this confirmation?'),
    row(face(s, id, 44), strong(s.person(id).name)),
    p(
      'This ends the unfinished meeting. Even if their confirmation arrives later, you’ll both have to compare again to make a direct link.',
    ),
    warn(
      'The reset and your original confirmation stay in public history. Other paths to this person can still exist.',
    ),
    btn('Withdraw confirmation', send, 'secondary danger'),
    btn('Keep waiting', () => a.back(), 'text'),
  )
}
