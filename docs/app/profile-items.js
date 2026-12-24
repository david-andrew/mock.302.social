// SPDX-License-Identifier: AGPL-3.0-only
import { archiveCard, endBond, openBond } from '../protocol/bonds.js'
import { endAgreement } from '../protocol/agreements.js'
import { automaticSync } from './device-sync.js'
import { profileBook } from './pet-photos.js'
import { includeRestricted, removeRestricted } from './visibility.js'
import { agreementReaders, audienceLabel } from './privacy.js'
import { album, cover, photoPanel } from './pet-album.js'
import { conversationId, roster, maxMembers } from '../protocol/mail.js'
import {
  h,
  div,
  stack,
  title,
  sub,
  p,
  strong,
  fine,
  btn,
  form,
  input,
  submit,
  link,
  person,
  face,
  note,
  warn,
  errorText,
  icon,
} from './dom.js'

// Compute each viewpoint once per signed history. Nothing decrypted from a
// pending invitation goes into this shared view or the public profile.
const books = new WeakMap()
export function profiles(a) {
  const { net, user } = a.s
  const cached = books.get(net)
  const shared = a.s.shared
  const now = Date.now()
  if (
    cached?.tip === net.tip &&
    cached.user === user &&
    cached.shared === shared &&
    now < cached.expiry
  )
    return cached.promise
  let expiry = Infinity
  for (const { until } of shared.paused.values()) if (until > now) expiry = Math.min(expiry, until)
  const promise = profileBook(net, user).then((book) => includeRestricted(a.s, book))
  books.set(net, { tip: net.tip, user, shared, expiry, promise })
  return promise
}
export function withProfiles(a, signal, render, quiet = false) {
  const section = div('profileItems')
  section.hidden = quiet
  if (!quiet) section.append(fine('Checking profiles…'))
  const show = (node) => {
    if (signal?.aborted || a.s.closed) return
    section.hidden = !node
    section.replaceChildren(...(node ? [node] : []))
  }
  void profiles(a)
    .then(async (data) => {
      if (!signal?.aborted && !a.s.closed) show(await render(data))
    })
    .catch((e) => show(quiet ? null : warn(errorText(e))))
  return section
}
export function savedHere(a) {
  if (!a.s.demo && a.s.browser)
    return note(
      automaticSync(a.s)
        ? 'Your devices sync automatically. Exchange updates to share with other people.'
        : 'Saved here. Share an update to get it to other people.',
      btn('Exchange updates', () => a.show('transfer'), 'text', 'RefreshCw'),
    )
}
const name = (a, id) => a.s.person(id)?.name ?? 'Unknown profile'
const byName = (a) => (x, y) => name(a, x).localeCompare(name(a, y))
const display = (a, id) => (id === a.me ? 'You' : name(a, id))
export const twoRoles = (a, from, to, terms) =>
  div(
    'bondPreview',
    div(
      '',
      fine(from === a.me ? 'On your profile' : 'On ' + name(a, from) + '’s profile'),
      strong(display(a, to)),
      ' · ',
      terms.toRole,
    ),
    div(
      '',
      fine(to === a.me ? 'On your profile' : 'On ' + name(a, to) + '’s profile'),
      strong(display(a, from)),
      ' · ',
      terms.fromRole,
    ),
  )
export function cardPreview(card, role) {
  return div(
    'bondPreview',
    div(
      '',
      fine(card.kind === 'pet' ? 'Pet' : 'Community'),
      strong(card.name),
      ' · ',
      role,
      card.about && p(card.about),
    ),
  )
}
const shares = (o, id) => o.from === id || o.to === id
const myCards = (book, id) =>
  [...book.cards.values()]
    .filter((c) => c.people.has(id))
    .sort((x, y) => x.name.localeCompare(y.name))
const invitations = (book, me, incoming) =>
  [...book.pending.values()].filter((o) => (incoming ? o.to : o.from) === me)
const go = (text, description, action, attrs = {}) =>
  btn([div('', strong(text), fine(description)), icon('ChevronRight')], action, 'bondRow', '', {
    'aria-label': 'Open ' + text + ' · ' + description,
    ...attrs,
  })
const cardRow = (a, c, id) => {
  const row = go(
    c.name,
    c.people.get(id).role,
    () => a.show('bondCard', { id: c.id, name: c.name }),
    {
      'data-card': c.id,
    },
  )
  const thumbnail = c.kind === 'pet' && cover(a, c)
  if (thumbnail) row.prepend(thumbnail)
  return row
}
const message = 'Relationships and shared cards don’t change who can message you.'
const openDesk = (a) => a.show('bondDesk')
function rows(a, book, id, full) {
  const ties = [...book.relationships.values()].filter((o) => shares(o, id))
  const cards = myCards(book, id)
  const list = []
  if (ties.length)
    list.push(
      sub('Relationships'),
      ...ties.map((o) => {
        const other = o.to === id ? o.from : o.to
        return go(name(a, other), other === o.from ? o.fromRole : o.toRole, () =>
          a.show('bondDetail', { offer: o.id }),
        )
      }),
    )
  for (const [kind, heading] of [
    ['pet', 'Pets'],
    ['community', 'Communities'],
  ]) {
    const items = cards.filter((c) => c.kind === kind)
    if (items.length) list.push(sub(heading), ...items.map((c) => cardRow(a, c, id)))
  }
  if (!list.length) return
  if (!full && list.length > 8) {
    const first = list.slice(0, 8)
    if (first.at(-1).tagName === 'H3') first.pop()
    return div(
      'bondRows',
      first,
      btn('Show all', () => a.show('bondDesk', { id }), 'text'),
    )
  }
  return div('bondRows', list)
}
export function profileItems(a, id, signal) {
  if (!a.v.linked(id)) return
  const own = id === a.me
  return withProfiles(
    a,
    signal ?? a.pageLifetime.signal,
    (book) => {
      const content = rows(a, book, id, false)
      const related = [...book.pending.values()].filter((o) => shares(o, id))
      const sent = related.find((o) => o.to === id)
      const received = related.find((o) => o.from === id)
      if (!content && !own && !a.s.canTalk(id) && !related.length) return
      return div(
        'profileBonds',
        content,
        own
          ? btn('Relationships, pets & communities', () => openDesk(a), 'text', 'Users')
          : div(
              'row wrapRow',
              received &&
                btn(
                  'Review invitation',
                  () => a.show('bondReview', { offer: received.id }),
                  'text',
                  'Mail',
                ),
              sent &&
                btn(
                  'View sent invitation',
                  () => a.show('bondReview', { offer: sent.id }),
                  'text',
                  'Mail',
                ),
              a.s.canTalk(id) &&
                btn('Add a relationship', () => a.show('bondPropose', { to: id }), 'text', 'Plus'),
            ),
      )
    },
    true,
  )
}
export function profileNotice(a) {
  return withProfiles(
    a,
    a.pageLifetime.signal,
    (book) => {
      const incoming = invitations(book, a.me, true).filter((o) => !a.s.prefs.muted.has(o.from))
      if (!incoming.length) return
      const one = incoming.length === 1
      return btn(
        [
          strong(
            one
              ? 'Profile invitation from ' + name(a, incoming[0].from)
              : incoming.length + ' profile invitations',
          ),
          'Review ↗',
        ],
        () => (one ? a.show('bondReview', { offer: incoming[0].id }) : openDesk(a)),
        'syncLink',
        'Mail',
        { 'aria-label': one ? 'Review profile invitation' : 'Review profile invitations' },
      )
    },
    true,
  )
}
export function messageGroups(a) {
  return withProfiles(
    a,
    a.pageLifetime.signal,
    (book) => {
      const cards = myCards(book, a.me).filter((c) => c.people.size > 1)
      if (cards.length)
        return btn('Message a community or caregivers', () => a.show('bondGroups'), 'text', 'Users')
    },
    true,
  )
}
export function bondGroups(a, m, signal) {
  return stack(
    title('Message a group'),
    p('Review the people before opening a conversation.'),
    withProfiles(a, signal, (book) => {
      const cards = myCards(book, a.me).filter((c) => c.people.size > 1)
      return cards.length
        ? div(
            'bondRows',
            cards.map((c) =>
              go(c.name, c.people.size + ' people including you', () =>
                a.show('bondRecipients', { id: c.id }),
              ),
            ),
          )
        : fine('No shared pets or communities to message yet.')
    }),
  )
}
// Only decrypt invitations when one endpoint opens their own list. Keep
// batch size bounded, including when someone sends many invitations at once.
function invitationRows(a, m, signal, book, list, incoming) {
  const key = incoming ? 'receivedAt' : 'sentAt'
  const start = list.length > (m[key] ?? 0) ? (m[key] ?? 0) : 0
  const page = list.slice(start, start + 10)
  const move = (n) => {
    m[key] = n
    a.renderModal()
  }
  return div(
    'bondRows',
    sub(incoming ? 'Invitations for you' : 'Waiting for a reply'),
    page.map((o) => {
      const title = (incoming ? 'From ' : 'To ') + name(a, incoming ? o.from : o.to)
      const open = go(title, 'Checking invitation…', () => a.show('bondReview', { offer: o.id }))
      const describe = (description) => {
        if (signal.aborted) return
        open.querySelector('small').textContent = description
        open.setAttribute('aria-label', 'Open ' + title + ' · ' + description)
      }
      void (o.limited ? Promise.resolve(o.bond) : openBond(a.s.net, a.s.me, o.id))
        .then((value) => {
          if (!value) return describe('Sync to read invitation')
          if (value.kind === 'member') {
            const card = book.cards.get(value.card)
            describe(card ? card.name + ' · ' + value.role : 'Card unavailable')
          } else describe('Relationship · ' + (incoming ? value.fromRole : value.toRole))
        })
        .catch(() => describe('Check invitation'))
      return open
    }),
    start > 0 && btn('Previous invitations', () => move(start - 10), 'text'),
    start + page.length < list.length && btn('More invitations', () => move(start + 10), 'text'),
  )
}
function inactiveLabel(a, offer) {
  const event = a.s.net.events.get(offer)
  const from = event.author
  const other = from === a.me ? JSON.parse(event.body.data).to : from
  const when = new Date(event.time)
  return name(a, other) + (Number.isFinite(when.getTime()) ? ' · ' + when.toLocaleDateString() : '')
}
export function bondDesk(a, m, signal) {
  const id = m.id ?? a.me
  const own = id === a.me
  return stack(
    title(own ? 'Relationships, pets & communities' : name(a, id)),
    withProfiles(a, signal, (book) => {
      const incoming = invitations(book, a.me, true)
      const outgoing = invitations(book, a.me, false)
      const entries = rows(a, book, id, true)
      return stack(
        own && !!incoming.length && invitationRows(a, m, signal, book, incoming, true),
        own &&
          !a.s.frozen &&
          div(
            'profileActions',
            btn('Add a relationship', () => a.show('bondChoose'), 'secondary', 'Users'),
            btn('Add a pet', () => a.show('bondCreate', { type: 'pet' }), 'secondary', 'Plus'),
            btn(
              'Start a community',
              () => a.show('bondCreate', { type: 'community' }),
              'secondary',
              'Plus',
            ),
          ),
        entries,
        own && !!outgoing.length && invitationRows(a, m, signal, book, outgoing, false),
        own &&
          !!book.inactive.size &&
          h(
            'details',
            { class: 'localSetup' },
            h('summary', null, 'No longer connected · ' + book.inactive.size),
            p(
              'These invitations or relationships are hidden. You can withdraw your part even if you can’t reach the other person.',
            ),
            [...book.inactive].map((offer) =>
              btn(
                'Withdraw · ' + inactiveLabel(a, offer),
                () => a.show('endBond', { offer, inactive: true }),
                'text danger',
              ),
            ),
          ),
        own &&
          !entries &&
          !incoming.length &&
          !outgoing.length &&
          p(
            'Share a relationship once you both agree. For a pet or community, one person adds it and invites the others.',
          ),
        fine(message),
        link('guide.html#relationships', 'Who can see this?'),
      )
    }),
  )
}

export function bondDetail(a, m, signal) {
  return stack(
    title('Relationship'),
    withProfiles(a, signal, (book) => {
      const o = book.relationships.get(m.offer)
      if (!o) return note('This relationship is no longer listed.')
      return stack(
        twoRoles(a, o.from, o.to, o),
        o.limited ? agreementReaders(a.s, o.members) : fine('Public'),
        fine('Both people agreed to these labels. ' + message),
        [o.from, o.to].filter((id) => id !== a.me).map((id) => person(a, id)),
        shares(o, a.me) &&
          !a.s.frozen &&
          btn(
            'Remove relationship',
            () =>
              a.show('endBond', {
                offer: o.id,
                description: 'the relationship with ' + name(a, o.to === a.me ? o.from : o.to),
              }),
            'text danger',
            'Trash2',
          ),
      )
    }),
  )
}

export function petPhoto(a, m, signal) {
  m.keep = () => m.busy === true
  return stack(
    title(m.entry ? m.name : 'Add a photo of ' + m.name),
    withProfiles(a, signal, (book) => photoPanel(a, m, signal, book.cards.get(m.id))),
  )
}

export function bondCard(a, m, signal) {
  return stack(
    title(m.name || 'Shared card'),
    withProfiles(a, signal, (book) => {
      const c = book.cards.get(m.id)
      if (!c) return note('This card is no longer available.')
      const pet = c.kind === 'pet',
        owner = c.owner === a.me,
        member = c.people.has(a.me)
      const ids = [...c.people.keys()].sort(byName(a))
      const label = pet ? 'pet' : 'community'
      return stack(
        !m.name && sub(c.name),
        c.about && p(c.about),
        fine((pet ? 'Pet' : 'Community') + ' · Added by ' + display(a, c.owner)),
        audienceLabel(a, { id: c.id, author: c.owner, access: c.access }),
        pet && album(a, m, c),
        m.created && savedHere(a),
        owner &&
          !a.s.frozen &&
          btn('Change audience', () => a.show('changeAudience', { id: c.id }), 'text', 'Users'),
        owner &&
          (!c.access || c.access.members.length > 1) &&
          !a.s.frozen &&
          btn(
            pet ? 'Invite another caregiver' : 'Invite a member',
            () => a.show('bondChoose', { card: c.id }),
            'secondary',
            'UserPlus',
          ),
        member &&
          ids.length > 1 &&
          !a.s.frozen &&
          btn(
            pet ? 'Message caregivers' : 'Message members',
            () => a.show('bondRecipients', { id: c.id }),
            'primary',
            'MessageCircle',
          ),
        sub(pet ? 'People who care for ' + c.name : 'Members'),
        div(
          'cardPeople',
          ids.map((id) => {
            const { role, offers, agreement } = c.people.get(id)
            return div(
              '',
              person(a, id, null, role),
              agreement && agreementReaders(a.s, agreement.members),
              (owner || id === a.me) &&
                !a.s.frozen &&
                offers.map((offer) =>
                  btn(
                    id === a.me
                      ? pet
                        ? 'Remove from my profile'
                        : 'Leave community'
                      : 'Remove ' + name(a, id),
                    () =>
                      a.show('endBond', {
                        offer,
                        membership: true,
                        description:
                          id === a.me
                            ? c.name + ' from your profile'
                            : name(a, id) + ' from ' + c.name,
                      }),
                    'text danger compact',
                  ),
                ),
            )
          }),
        ),
        fine(
          'Only people in your network appear here. ' +
            (pet ? 'Pets have no account or inbox.' : 'A community has no account or inbox.'),
        ),
        owner &&
          !a.s.frozen &&
          btn(
            'Remove this ' + label,
            () => a.show('endBond', { card: c.id, description: c.name, restricted: !!c.access }),
            'text danger',
            'Trash2',
          ),
      )
    }),
  )
}

export function removeBond(a, m, signal) {
  const { s } = a
  if (m.saved)
    return stack(
      title(m.saved),
      savedHere(a),
      btn('Done', () => a.dismiss(), 'primary'),
    )
  const action = m.decline ? 'Decline invitation' : m.cancel ? 'Cancel invitation' : 'Remove'
  return stack(
    title(action + '?'),
    p(
      m.inactive
        ? 'Withdraw your part so it stays hidden if you reconnect?'
        : m.description
          ? 'Remove ' + m.description + '?'
          : 'This ends the invitation for both people.',
    ),
    m.restricted
      ? fine(
          'This removes the card from every profile that lists it. Photos posted separately stay in the feed.',
        )
      : m.card
        ? warn(
            'This removes the card from everyone’s profile. You can make a new one, but everyone would need to join again.',
          )
        : !m.decline &&
          !m.cancel &&
          fine(
            m.membership
              ? 'Other people keep this card. Existing conversations stay as they are.'
              : 'Your in-person links and earlier conversations stay as they are.',
          ),
    fine(
      m.restricted
        ? 'People may still have earlier copies.'
        : 'This change is public. Copies of the earlier records can remain.',
    ),
    btn(
      action,
      async () => {
        if (m.restricted) await removeRestricted(s, m.card)
        else if (s.shared.agreements.has(m.offer))
          await s.send(() => endAgreement(s.net, s.me, m.offer))
        else
          await s.send(() =>
            m.card ? archiveCard(s.net, s.me, m.card) : endBond(s.net, s.me, m.offer),
          )
        if (signal.aborted) return
        m.saved = m.decline ? 'Invitation declined' : m.cancel ? 'Invitation cancelled' : 'Removed'
        a.renderModal()
      },
      'secondary danger',
      'Trash2',
    ),
    btn('Go back', () => a.back(), 'text'),
  )
}

// A card supplies people to review. Opening a conversation uses the same
// exact-participant key and live path checks as starting one by hand.
export function bondRecipients(a, m, signal) {
  const { s, me } = a
  return stack(
    title('Who’s in the chat?'),
    withProfiles(a, signal, (book) => {
      const card = book.cards.get(m.id)
      if (!card?.people.has(me)) return note('You’re no longer listed on this card.')
      const all = [...card.people.keys()].sort()
      const others = all.filter((id) => id !== me).sort(byName(a))
      if (!others.length) return note('Nobody else on this card is in your network.')
      const selected = (m.selected ??= new Set(all.length <= maxMembers ? others : []))
      for (const id of selected) if (!others.includes(id)) selected.delete(id)
      const button = submit('Open conversation', 'MessageCircle')
      const status = div('notice')
      status.setAttribute('aria-live', 'polite')
      const people = div('groupPicker')
      const checks = others.map((id) => {
        const box = input('recipient', '', {
          type: 'checkbox',
          value: id,
          checked: selected.has(id),
          onchange: () => {
            if (box.checked) selected.add(id)
            else selected.delete(id)
            update()
          },
        })
        people.append(
          h(
            'label',
            { class: 'pickPerson' },
            face(s, id, 32),
            div('', strong(name(a, id)), fine(card.people.get(id).role)),
            box,
          ),
        )
        return box
      })
      function update() {
        const list = [me, ...selected]
        const valid = list.length >= 2 && list.length <= maxMembers && s.canChat(list)
        button.disabled = !valid
        for (const check of checks) check.disabled = !check.checked && list.length >= maxMembers
        status.textContent = !selected.size
          ? 'Choose at least one person.'
          : !valid
            ? 'Some people can’t reach each other. Check your links or select fewer people.'
            : a.threads.has(conversationId(list))
              ? 'You already have a conversation with these people. You’ll see its messages and drafts.'
              : new Intl.ListFormat('en').format([
                  'You',
                  ...[...selected].map((id) => name(a, id)),
                ]) + '. Only these people will be in the conversation.'
      }
      update()
      return stack(
        strong(card.name),
        p(
          'Choose up to seven others. You can write, send a letter or start a call. Nobody gets a message until you send one.',
        ),
        fine(
          'Changes to this list won’t change an existing chat. Only people in your network appear here.',
        ),
        form(
          async () => {
            const current = (await profiles(a)).cards.get(m.id)
            if (signal.aborted) return
            if (!current || [...current.people.keys()].sort().join() !== all.join())
              throw Error('The members changed. Review the list again.')
            const members = roster([me, ...selected])
            if (!s.canChat(members) || members.some((id) => !current.people.has(id)))
              throw Error('Check the people and your connections again.')
            const known = a.threads.has(conversationId(members))
            a.show('chat', { members, group: members.length > 2 && !known ? card.name : '' })
          },
          people,
          status,
          button,
        ),
      )
    }),
  )
}
