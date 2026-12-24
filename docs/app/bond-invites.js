// SPDX-License-Identifier: AGPL-3.0-only
import { bonds, offerBond, openBond, acceptBond } from '../protocol/bonds.js'
import { audienceSlots } from '../protocol/audience.js'
import { withProfiles, twoRoles, cardPreview, savedHere } from './profile-items.js'
import {
  h,
  div,
  stack,
  title,
  p,
  fine,
  btn,
  form,
  input,
  label,
  submit,
  person,
  note,
  warn,
  errorText,
  link,
} from './dom.js'

const unavailable = () =>
  note('This invitation is no longer available. Check the profile for changes.')
const roleField = (name, value = '') =>
  input(name, 'Your own wording is fine', { maxlength: 40, required: true, value })
const name = (s, id) => s.person(id)?.name ?? 'Unknown profile'
function replace(a, m, fields) {
  if (a.modal !== m) return
  Object.assign(m, fields)
  a.renderModal()
}

export function bondCreate(a, m, signal) {
  const { s } = a
  const pet = m.type === 'pet'
  const action = pet ? 'Add a pet' : 'Start a community'
  const defaultRole = pet ? 'Caregiver' : 'Member'
  const summary = h('summary', null, 'Description and role · ' + defaultRole)
  return stack(
    title(action),
    p(
      pet
        ? 'You can add photos and invite other caregivers next.'
        : 'Invite people to list this community on their profiles and chat together.',
    ),
    form(
      async (d) => {
        const read = (key) => d.get(key).trim()
        const data = {
          type: 'card',
          kind: m.type,
          name: read('cardName'),
          about: read('about'),
          role: read('role') || defaultRole,
        }
        const record = await s.send(() => {
          signal.throwIfAborted()
          return bonds.event(data)
        })
        replace(a, m, { kind: 'bondCard', id: record.id, name: data.name, created: true })
      },
      label(
        pet ? 'Pet’s name' : 'Community name',
        input('cardName', pet ? 'Name' : 'For example, Saturday walkers', {
          required: true,
          maxlength: 64,
        }),
      ),
      h(
        'details',
        { class: 'localSetup cardExtras' },
        summary,
        stack(
          label(
            'Description (optional)',
            input('about', pet ? 'For example, a tortoiseshell cat' : 'What brings you together?', {
              maxlength: 240,
            }),
          ),
          label(
            'Your role',
            input('role', defaultRole, {
              value: defaultRole,
              maxlength: 40,
              oninput: (e) =>
                (summary.textContent =
                  'Description and role · ' + (e.target.value.trim() || defaultRole)),
            }),
          ),
        ),
      ),
      fine('These details are public. Changes require starting over. People can keep copies.'),
      submit(pet ? 'Add to my profile' : 'Create community', 'Plus', 'primary', 'Adding…'),
    ),
  )
}

export function bondChoose(a, m, signal) {
  const { s } = a
  return stack(
    title(m.card ? 'Who would you like to invite?' : 'Choose a person'),
    withProfiles(a, signal, (book) => {
      const card = m.card && book.cards.get(m.card)
      if (m.card && card?.owner !== a.me) return unavailable()
      const list = [...a.v.paths.keys()]
        .filter((id) => id !== a.me && !card?.people.has(id))
        .sort((x, y) => name(s, x).localeCompare(name(s, y)))
      if (!list.length)
        return stack(
          p(
            card
              ? 'Everyone you can reach is already listed.'
              : 'You can invite anyone you can message. Link with someone in person to start.',
          ),
          btn('Link up', () => a.show('link'), 'secondary', 'QrCode'),
        )
      const search = input('filter', 'Find a name', {
        type: 'search',
        'aria-label': 'Find a person',
        value: m.filter ?? '',
      })
      const contacts = div('stack contactList')
      function update() {
        const match = search.value.trim().toLocaleLowerCase()
        const items = list.filter((id) => name(s, id).toLocaleLowerCase().includes(match))
        const take = m.take ?? 16
        contacts.replaceChildren(
          ...items.slice(0, take).map((id) =>
            person(
              a,
              id,
              btn(
                'Choose',
                () => a.show('bondPropose', { to: id, card: m.card }),
                'secondary compact',
                '',
                { 'aria-label': 'Choose ' + name(s, id), disabled: !s.canTalk(id) },
              ),
            ),
          ),
        )
        if (items.length > take)
          contacts.append(
            btn(
              'Show more people',
              () => {
                m.take = take + 16
                update()
              },
              'text',
            ),
          )
        if (!items.length) contacts.append(fine('No matching people in your network.'))
      }
      search.oninput = () => {
        m.filter = search.value
        m.take = 16
        update()
      }
      update()
      return stack(
        card && cardPreview(card, card.role),
        fine(
          'They’ll see the invitation before anything appears on their profile. Choose their name to check the profile.',
        ),
        search,
        contacts,
      )
    }),
  )
}

const roles = [
  ['Spouses', 'Spouse', 'Spouse'],
  ['Partners', 'Partner', 'Partner'],
  ['I’m their parent', 'Parent', 'Child'],
  ['I’m their child', 'Child', 'Parent'],
  ['Siblings', 'Sibling', 'Sibling'],
  ['Friends', 'Friend', 'Friend'],
  ['Housemates', 'Housemate', 'Housemate'],
  ['Colleagues', 'Colleague', 'Colleague'],
  ['Use my own words', '', ''],
]
function roleEditor(a, m) {
  const other = name(a.s, m.to)
  const fromRole = roleField('fromRole', m.fromRole)
  const toRole = roleField('toRole', m.toRole)
  const preview = div('')
  const preset = h(
    'select',
    { name: 'relationship' },
    h('option', { value: '' }, 'Choose a starting point'),
    roles.map(([label], i) =>
      h('option', { value: String(i), selected: m.preset === String(i) }, label),
    ),
  )
  const update = () => {
    m.fromRole = fromRole.value
    m.toRole = toRole.value
    preview.hidden = !(m.fromRole.trim() && m.toRole.trim())
    preview.replaceChildren(
      twoRoles(a, a.me, m.to, { fromRole: m.fromRole.trim(), toRole: m.toRole.trim() }),
    )
  }
  preset.onchange = () => {
    m.preset = preset.value
    const pair = roles[m.preset]
    fromRole.value = pair?.[1] ?? ''
    toRole.value = pair?.[2] ?? ''
    update()
  }
  fromRole.oninput = toRole.oninput = update
  update()
  return stack(
    label('Relationship', preset),
    label(other + '’s role on your profile', toRole),
    label('Your role on ' + other + '’s profile', fromRole),
    preview,
  )
}

export function bondPropose(a, m, signal) {
  const { s } = a
  if (m.sent)
    return stack(
      title(s.browser && !s.demo ? 'Invitation ready' : 'Invitation saved'),
      p('Waiting for ' + name(s, m.to) + '. They can review it on their profile before accepting.'),
      savedHere(a),
      btn(
        'View invitation',
        () => replace(a, m, { kind: 'bondReview', offer: m.sent }),
        'secondary',
      ),
      btn('Done', () => a.dismiss(), 'primary'),
    )
  if (!s.canTalk(m.to))
    return stack(
      title('Check your connection'),
      warn('You both need to be able to message each other.'),
    )
  return stack(
    title(m.card ? 'Invite ' + name(s, m.to) : 'Add a relationship'),
    withProfiles(a, signal, (book) => {
      const card = m.card && book.cards.get(m.card)
      if (m.card && (card?.owner !== a.me || card.people.has(m.to))) return unavailable()
      const devices = audienceSlots(s.net, [a.me, m.to])
      const role =
        card && roleField('role', m.role ?? (card.kind === 'pet' ? 'Caregiver' : 'Member'))
      if (role)
        role.oninput = () => {
          m.role = role.value
        }
      return stack(
        person(a, m.to),
        form(
          async (d) => {
            const read = (key) => d.get(key).trim()
            const proposal = card
              ? { kind: 'member', card: m.card, role: read('role') }
              : { kind: 'relationship', fromRole: read('fromRole'), toRole: read('toRole') }
            const event = await s.send(async () => {
              signal.throwIfAborted()
              const body = await offerBond(s.net, s.me, m.to, proposal, devices)
              signal.throwIfAborted()
              return body
            })
            replace(a, m, { sent: event.id })
          },
          card
            ? [cardPreview(card, card.role), label(name(s, m.to) + '’s role', role)]
            : roleEditor(a, m),
          note(
            'Anyone with a copy of the network can see who invited whom. The details are encrypted for your two profiles until you both agree.',
          ),
          fine('Accepting makes the details public. Either of you can remove them later.'),
          btn(
            'Who can read the invitation?',
            () => a.show('audience', { invitation: true, id: m.to }),
            'text',
            'Lock',
          ),
          submit('Send invitation', 'Send', 'primary', 'Preparing…'),
        ),
      )
    }),
  )
}

export function bondReview(a, m, signal) {
  const { s, me } = a
  if (m.accepted)
    return stack(
      title('Added to your profile'),
      savedHere(a),
      p('You can remove this later from Relationships, pets & communities on your profile.'),
      btn(
        'View my profile',
        () => {
          a.dismiss()
          a.go('Profile')
        },
        'primary',
        'UserRound',
      ),
    )
  return stack(
    title('Profile invitation'),
    withProfiles(a, signal, async (book) => {
      const offer = book.pending.get(m.offer)
      if (!offer) return unavailable()
      const { from, to } = offer
      const incoming = to === me
      const other = incoming ? from : to
      const decline = btn(
        incoming ? 'Decline invitation' : 'Cancel invitation',
        () => a.show('endBond', { offer: m.offer, decline: incoming, cancel: !incoming }),
        'text danger',
      )
      const summary = person(a, other)
      let value
      try {
        value = await openBond(s.net, s.me, m.offer)
      } catch (e) {
        return stack(summary, warn(errorText(e)), !s.frozen && decline)
      }
      const card = value.card && book.cards.get(value.card)
      if (value.card && !card) return stack(summary, unavailable(), decline)
      return stack(
        summary,
        card
          ? p(
              incoming
                ? 'This would appear on your profile.'
                : 'This would appear on ' + name(s, to) + '’s profile.',
            )
          : p('Here’s how you’ll appear on each other’s profiles.'),
        card ? cardPreview(card, value.role) : twoRoles(a, from, to, value),
        card &&
          btn(
            'See who’s listed',
            () => a.show('bondCard', { id: card.id, name: card.name }),
            'text',
            'Users',
          ),
        incoming
          ? [
              warn(
                'If you accept, anyone with a copy of the network can read the details. You can remove them later, but old copies can remain.',
              ),
              fine('Declining shares only your decision. This won’t change who can message you.'),
              btn(
                'Accept and publish',
                async () => {
                  await s.send(async () => {
                    const response = await acceptBond(s.net, s.me, m.offer)
                    signal.throwIfAborted()
                    return response
                  })
                  replace(a, m, { accepted: true })
                },
                'primary',
                'Check',
              ),
            ]
          : [
              note(
                'Waiting for ' +
                  name(s, to) +
                  ' to accept. The proposed details are still encrypted.',
              ),
              savedHere(a),
            ],
        decline,
        link('guide.html#relationships', 'How profile invitations work'),
      )
    }),
  )
}
