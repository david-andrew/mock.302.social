// SPDX-License-Identifier: AGPL-3.0-only
import { prepareMail } from '../protocol/mail.js'
import { audienceSlots } from '../protocol/audience.js'
import { manualDelivery } from './conversations.js'
import { btn, fine, p, person, stack, strong, title, toast } from './dom.js'

const pending = (state) => !state?.accepted && !!state?.incoming.length

export function friendNotice(a) {
  const { s } = a
  if (s.frozen || s.restoring || s.demo) return
  const ids = [...s.shared.friends]
    .filter(
      ([id, state]) => pending(state) && s.canTalk(id) && !s.prefs.muted.has(id) && !a.v.pause(id),
    )
    .map(([id]) => id)
  if (!ids.length) return
  const id = ids[0]
  return btn(
    [
      strong('Do you know ' + s.person(id).name + '?'),
      ids.length === 1 ? 'Review ↗' : 'Review · ' + ids.length + ' requests',
    ],
    () => a.show('friend', { id }),
    'syncLink',
    'UserPlus',
    { 'aria-label': 'Review request from ' + s.person(id).name },
  )
}

export function friendButton(a, id) {
  const { s } = a
  if (s.demo || !s.canTalk(id)) return
  const state = s.shared.friends.get(id)
  if (!state && s.net.edges.get(s.user)?.has(id)) return
  const caption = state?.accepted
    ? 'You know each other'
    : pending(state)
      ? 'Review request'
      : state
        ? 'Request sent'
        : 'We know each other'
  return btn(
    caption,
    () => a.show('friend', { id }),
    'secondary compact',
    state?.accepted ? 'UserCheck' : 'UserPlus',
  )
}

export function friend(a, m) {
  const { s } = a,
    { id } = m
  if (!s.canTalk(id))
    return stack(title('Request unavailable'), p('You need a current path to each other.'))
  const state = s.shared.friends.get(id)
  const linked = s.net.edges.get(s.user)?.has(id)
  const name = s.person(id).name
  const pair = [s.user, id].sort()
  const slots = audienceSlots(s.net, pair)
  const epoch = s.net.epoch(...pair)
  const ids = (item) => (item ? [...item.incoming, ...item.outgoing].sort() : [])
  const change = async (action) => {
    if (m.busy) return
    m.busy = true
    try {
      await s.publishSeries(async () => {
        const now = s.shared.friends.get(id)
        if (
          !s.canTalk(id) ||
          a.modal !== m ||
          ids(now).join() !== ids(state).join() ||
          now?.accepted !== state?.accepted ||
          epoch.join() !== s.net.epoch(...pair).join()
        )
          throw Error('This request changed. Open the profile again.')
        const actions = []
        if (action === 'ask') actions.push({ action, epoch })
        else if (action === 'accept') actions.push({ action, target: state.incoming[0] })
        else {
          const targets = ids(state)
          while (targets.length) actions.push({ action, targets: targets.splice(0, 10) })
        }
        const series = []
        for (const item of actions)
          series.push(await prepareMail(s.net, s.me, pair, { mode: 'friend', ...item }, slots))
        return { series }
      })
      if (a.modal === m) a.back()
      toast(
        manualDelivery(s)
          ? 'Saved. To send this change, open Settings → Sync and servers → Exchange updates.'
          : action === 'ask'
            ? 'Request saved for delivery.'
            : action === 'accept'
              ? 'You’re now in each other’s “People I know” lists.'
              : state.accepted
                ? 'Confirmation removed.'
                : pending(state)
                  ? 'Request declined.'
                  : 'Request canceled.',
      )
    } finally {
      m.busy = false
    }
  }
  const incoming = pending(state)
  return stack(
    title(
      state?.accepted
        ? 'You know each other'
        : incoming
          ? 'Do you know ' + name + '?'
          : state
            ? 'Request sent'
            : 'We know each other',
    ),
    person(a, id),
    state?.accepted
      ? p(
          linked
            ? 'You also linked in person. Removing this confirmation keeps that link and leaves you both in “People I know”.'
            : 'Removing this confirmation takes you off each other’s “People I know” lists. You can still message each other and keep past posts.',
        )
      : linked
        ? p('You already linked in person and count each other in “People I know”.')
        : p(
            incoming
              ? 'Only confirm if you’re sure this is the person you know.'
              : state
                ? 'Waiting for ' + name + ' to confirm.'
                : 'Ask ' + name + ' to confirm that you know each other.',
          ),
    !state?.accepted &&
      !linked &&
      fine(
        'Once you both confirm, you’ll be in each other’s “People I know” lists and share online status by default. In-person links and past posts stay as they are.',
      ),
    !state?.accepted &&
      fine('Only you two can read the request. Others can see that you exchanged a message.'),
    !state && !linked && btn('Send request', () => change('ask'), 'primary', 'UserPlus'),
    incoming && btn('Yes, we know each other', () => change('accept'), 'primary', 'Check'),
    state &&
      btn(
        state.accepted ? 'Remove confirmation' : incoming ? 'Decline' : 'Cancel request',
        () => change('end'),
        state.accepted ? 'danger' : 'secondary',
      ),
    !state && linked && btn('Done', () => a.back(), 'secondary'),
  )
}
