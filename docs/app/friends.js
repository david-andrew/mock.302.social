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
      strong('Friend request from ' + s.person(id).name),
      ids.length === 1 ? 'Review ↗' : 'Review · ' + ids.length + ' requests',
    ],
    () => a.show('friend', { id }),
    'syncLink',
    'UserPlus',
    { 'aria-label': 'Review friend request' },
  )
}

export function friendButton(a, id) {
  const { s } = a
  if (s.demo || !s.canTalk(id)) return
  const state = s.shared.friends.get(id)
  if (!state && s.net.edges.get(s.user)?.has(id)) return
  const caption = state?.accepted
    ? 'Friends'
    : pending(state)
      ? 'Review friend request'
      : state
        ? 'Request sent'
        : 'Add friend'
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
          ? 'Saved here. Exchange updates to deliver the change.'
          : action === 'ask'
            ? 'Friend request saved for delivery.'
            : action === 'accept'
              ? 'You’re friends.'
              : state.accepted
                ? 'Friend removed.'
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
        ? 'Friends'
        : incoming
          ? 'Friend request'
          : state
            ? 'Request sent'
            : 'Add friend?',
    ),
    person(a, id),
    state?.accepted
      ? p(
          linked
            ? 'You also linked in person. Removing this friendship keeps your in-person link.'
            : 'Removing this friend takes them out of People I know. They can still message you through your network and keep anything you already shared.',
        )
      : linked
        ? p('You already linked in person and count each other in People I know.')
        : p(
            incoming
              ? 'Do you know ' + name + '? Only accept if you’re sure it’s them.'
              : state
                ? 'Waiting for ' + name + ' to accept.'
                : 'Do you know ' + name + '? They’ll need to confirm too.',
          ),
    !state?.accepted &&
      !linked &&
      fine(
        'You’ll join each other’s “People I know” list and share online status by default. Your in-person links and past posts stay as they are.',
      ),
    !state?.accepted &&
      fine('Only you two can read the request. Others can see that you exchanged a message.'),
    !state && !linked && btn('Send friend request', () => change('ask'), 'primary', 'UserPlus'),
    incoming && btn('Accept', () => change('accept'), 'primary', 'Check'),
    state &&
      btn(
        state.accepted ? 'Remove friend' : incoming ? 'Decline' : 'Cancel request',
        () => change('end'),
        state.accepted ? 'danger' : 'secondary',
      ),
    !state && linked && btn('Done', () => a.back(), 'secondary'),
  )
}
