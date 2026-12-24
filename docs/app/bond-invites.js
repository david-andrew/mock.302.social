// SPDX-License-Identifier: AGPL-3.0-only
import { offerBond, openBond, acceptBond } from '../protocol/bonds.js'
import { proposeAgreement, acceptAgreement } from '../protocol/agreements.js'
import { picker, agreementReaders } from './privacy.js'
import { defaults, publishContent, reviewAudience } from './visibility.js'
import { audienceSlots } from '../protocol/audience.js'
import { profiles, withProfiles, twoRoles, cardPreview, savedHere } from './profile-items.js'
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
  const audience = picker(a)
  return stack(
    title(action),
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
        const record = await publishContent(
          s,
          { kind: 'card', card: data },
          audience.get(),
          null,
          () => signal.throwIfAborted(),
        )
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
      audience.field,
      pet && fine('You can add photos next.'),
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
        .filter(
          (id) =>
            id !== a.me &&
            !card?.people.has(id) &&
            (!card?.access || card.access.members.includes(id)),
        )
        .sort((x, y) => name(s, x).localeCompare(name(s, y)))
      if (!list.length)
        return stack(
          p(
            card?.access
              ? 'Only people who can see this card can join it. Check the audience on your profile.'
              : card
                ? 'Everyone you can reach is already listed.'
                : 'You can invite anyone you can message. Link with someone in person to start.',
          ),
          card?.access
            ? btn(
                'Change audience',
                () => a.show('changeAudience', { id: card.id }),
                'secondary',
                'Users',
              )
            : btn('Link up', () => a.show('link'), 'secondary', 'QrCode'),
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

function validCard(card, from, to, members) {
  if (card?.owner !== from || card.people.has(to)) return false
  return !card.access || !!members?.every((id) => card.access.members.includes(id))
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
      if (m.card && !validCard(card, a.me, m.to, [m.to])) return unavailable()
      const devices = audienceSlots(s.net, [a.me, m.to])
      const usual = defaults(s).rule
      const pair = card?.access || (Array.isArray(usual) && !usual.includes(m.to))
      const audience = picker(a, {
        caption: 'Who can see this if you both agree?',
        required: m.to,
        limit: card?.access?.members,
        showPublic: !card?.access,
        rule: m.rule ?? (pair ? [m.to] : usual),
        previousSlots: m.slots,
        hint: 'Accepting makes the details public, even outside your network.',
        changed(rule, expected) {
          m.rule = rule
          if (expected) m.slots = expected.slots
        },
      })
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
            const readers = audience.get()
            const event =
              readers === 'public'
                ? await s.send(async () => {
                    signal.throwIfAborted()
                    const body = await offerBond(s.net, s.me, m.to, proposal, devices)
                    signal.throwIfAborted()
                    return body
                  })
                : await s.publishSeries(async () => {
                    if (
                      m.card &&
                      !validCard((await profiles(a)).cards.get(m.card), a.me, m.to, readers.members)
                    )
                      throw Error('The card changed. Check who can see it and try again.')
                    const series = await proposeAgreement(s.net, s.me, m.to, proposal, readers)
                    return {
                      series,
                      review() {
                        signal.throwIfAborted()
                        reviewAudience(s, readers)
                      },
                    }
                  })
            replace(a, m, { sent: event.id })
          },
          card
            ? [cardPreview(card, card.role), label(name(s, m.to) + '’s role', role)]
            : roleEditor(a, m),
          audience.field,
          fine('Others can see who invited whom. Only you two can read the invitation.'),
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
        value = offer.limited ? offer.bond : await openBond(s.net, s.me, m.offer)
        if (!value) throw Error('Sync with the device that received this invitation to read it.')
      } catch (e) {
        return stack(summary, warn(errorText(e)), !s.frozen && decline)
      }
      const card = value.card && book.cards.get(value.card)
      if (value.card && !validCard(card, from, to, offer.members))
        return stack(summary, unavailable(), decline)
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
        offer.limited && agreementReaders(s, offer.members, true),
        card &&
          btn(
            'See who’s listed',
            () => a.show('bondCard', { id: card.id, name: card.name }),
            'text',
            'Users',
          ),
        incoming
          ? [
              offer.limited
                ? fine(
                    'Only the people listed above will see these details. Anyone who sees them can keep a copy.',
                  )
                : warn(
                    'If you accept, anyone with a copy of the network can read the details. You can remove them later, but old copies can remain.',
                  ),
              fine('Declining shares only your decision. This won’t change who can message you.'),
              btn(
                offer.limited ? 'Accept and share' : 'Accept and publish',
                async () => {
                  if (offer.limited)
                    await s.publishSeries(async () => {
                      if (
                        value.card &&
                        !validCard(
                          (await profiles(a)).cards.get(value.card),
                          from,
                          to,
                          offer.members,
                        )
                      )
                        throw Error('The card changed. Ask for a new invitation.')
                      const series = await acceptAgreement(
                        s.net,
                        s.me,
                        m.offer,
                        s.prefs.historyKeys,
                      )
                      return { series, review: () => signal.throwIfAborted() }
                    })
                  else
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
