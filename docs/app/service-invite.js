// SPDX-License-Identifier: AGPL-3.0-only

import { invitationText, readRelayInvitation, invitationPrefix } from '../protocol/relay-access.js'
import { isMeetingCode, readInvitation } from '../protocol/encounter.js'
import { qr } from './qr.js'
import { pausedFiles } from './service-status.js'
import { photoOffer, reference } from './public-photos.js'
import { isPortraitPiece, isPortraitRecord, portraitImage } from './portraits.js'
import {
  h,
  btn,
  p,
  stack,
  div,
  form,
  check,
  title,
  tool,
  label,
  link,
  note,
  submit,
  strong,
  fine,
  warn,
  area,
  copyText,
  errorText,
} from './dom.js'

export { invitationPrefix }
export function readServiceInvite(text) {
  const invitation = readRelayInvitation(text)
  if (location.protocol === 'https:' && !invitation.origin.startsWith('https:'))
    throw Error('Choose an invitation for a secure relay.')
  return invitation
}
const originLabel = (origin) => h('bdi', { class: 'selectable', dir: 'ltr' }, origin)
const expires = (until) =>
  new Date(until).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const risk =
  'The host and members can copy profiles, relationships, posts, links, reports, blocks and who messaged whom. Message contents stay encrypted.'
const info = () => link('guide.html#group', 'How to start with a few friends')

// A friend can make a profile without an invitation. Never share the current
// URL: it may contain a private service invitation or a meeting code.
function shareSite() {
  const url = new URL('./', location.href).href
  const text = 'Want to try 302.social with me? Make a profile and we’ll link up next time we meet.'
  const message = text + ' ' + url
  const fallback = div('stack')
  return stack(
    p(message),
    div(
      'row wrapRow',
      typeof navigator.share === 'function' &&
        btn(
          'Share',
          async () => {
            try {
              await navigator.share({ title: '302.social', text, url })
            } catch (error) {
              if (error.name !== 'AbortError') throw Error('Use Copy message instead.')
            }
          },
          'primary',
          'Share2',
        ),
      btn(
        'Copy message',
        async () => {
          try {
            await copyText(message)
            fallback.replaceChildren()
          } catch {
            const field = area('introMessage', '', {
              value: message,
              readonly: true,
              rows: 4,
              'aria-label': 'Message to copy',
            })
            fallback.replaceChildren(fine('Select the message and copy it.'), field)
            field.focus()
            field.select()
          }
        },
        'secondary',
        'Copy',
      ),
    ),
    fallback,
  )
}

export function inviteSomeone(a) {
  const { s } = a
  return stack(
    title('Invite someone'),
    p(
      'Anyone can make a profile. Send this note, then choose Link up on both screens when you meet.',
    ),
    shareSite(),
    btn('Link up', () => a.show('link'), 'text', 'QrCode'),
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'What’s a group invitation?'),
      p(
        'It lets a shared computer hold messages while you’re away. You still need to meet to link up.',
      ),
      s.restricted
        ? p(
            'Ask your group’s organizer for a private invitation. They can make one on their original device in Settings → Invite a friend.',
          )
        : s.canJoinInvitation
          ? p(
              'A volunteer sets up the group and sends the first invitation. Use yours before linking up or adding a device.',
            )
          : p(
              'A group invitation can’t move an existing network or linked devices. Keep this profile. You can still chat when you’re both here.',
            ),
      !s.restricted &&
        !s.canJoinInvitation &&
        link('guide.html#relays', 'Options for an existing network'),
      info(),
    ),
  )
}

export function inviteButton(a, style = '') {
  const { s } = a
  if (s.demo || s.frozen) return null
  const organizer = s.restricted && s.primary && !s.offline && s.access?.canInvite
  return organizer
    ? btn('Invite a friend', () => a.show('invitePerson'), style, 'UserRoundPlus')
    : btn('Invite someone', () => a.show('inviteSomeone'), style, 'UserRoundPlus')
}

// A chat app may open the invitation in a browser the person won't use
// again. Only copy on a tap. Never ask for clipboard access on entry.
function invitationLink(invitation) {
  const url = new URL('./', location.href)
  url.hash = invitationText(invitation)
  return url.href
}
export function carryInvitation(invitation) {
  const fallback = div('stack')
  const copy = btn(
    'Copy invitation',
    async () => {
      const url = invitationLink(invitation)
      try {
        await copyText(url)
        fallback.replaceChildren(
          fine(
            'Open your regular browser or the installed app and choose “I have a group invitation”.',
          ),
        )
      } catch {
        const field = area('transferInvite', '', {
          readonly: true,
          autocomplete: 'off',
          spellcheck: 'false',
          value: url,
          'aria-label': 'Private invitation link',
          rows: 3,
        })
        fallback.replaceChildren(fine('Select this private link and copy it.'), field)
        field.focus()
        field.select()
      }
    },
    'secondary compact',
    'Copy',
  )
  return h(
    'details',
    {
      class: 'carryInvitation',
      ontoggle: (e) => {
        if (!e.target.open) fallback.replaceChildren()
      },
    },
    h('summary', null, 'Opening inside another app?'),
    div(
      'stack',
      h(
        'span',
        null,
        'Before you create a profile, copy this link. Open ',
        strong(location.host),
        ' in the browser or home screen app you’ll keep using. Choose “I have a group invitation” and paste it there.',
      ),
      copy,
      fallback,
      fine(
        'Use it once, before ' +
          expires(invitation.until) +
          '. Anyone with the link can join first. Your clipboard can keep a copy.',
      ),
    ),
  )
}

// Only strip our own exact app URL. A paste must never open the supplied
// website or silently change which service a person is about to review.
export function localCode(value) {
  const prefix = new URL('./', location.href).href + '#'
  return value.startsWith(prefix) ? value.slice(prefix.length) : value.replace(/^#/, '')
}

function invitationForm(accept) {
  const field = area('privateLink', 'Paste the whole link here', {
    required: true,
    rows: 3,
    autocomplete: 'off',
    autocapitalize: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    autofocus: true,
  })
  const result = h('div', { role: 'alert', hidden: true })
  const submitInvitation = submit('Review invitation', 'ArrowRight')
  field.addEventListener('input', () => {
    submitInvitation.hidden = false
    result.hidden = true
    result.replaceChildren()
  })
  return stack(
    title('Open a group invitation'),
    p(
      'Paste the group invitation your friend sent you. You’ll see the address before you decide whether to join.',
    ),
    form(
      () => {
        const text = localCode(field.value.trim())
        field.value = ''
        if (isMeetingCode(text)) {
          const review = btn(
            'Review meeting',
            async () => {
              let guest
              try {
                guest = await readInvitation(text)
              } catch {
                if (review.isConnected) {
                  submitInvitation.hidden = false
                  result.replaceChildren(
                    warn('Ask for a fresh meeting code. This one is incomplete or expired.'),
                  )
                  field.focus()
                }
                return
              }
              if (review.isConnected) accept({ guest, text })
            },
            'primary',
            'QrCode',
          )
          submitInvitation.hidden = true
          result.replaceChildren(
            stack(
              note(
                'This looks like a meeting code. If you’re together, you can check it here. If you also have a group invitation, use that first.',
              ),
              review,
            ),
          )
          result.hidden = false
          review.focus()
          return
        }
        let invitation
        try {
          if (!text.startsWith(invitationPrefix))
            throw Error(
              'Use a group invitation for this website. Ask for the original link if it was shortened.',
            )
          invitation = readServiceInvite(text)
        } catch (error) {
          result.replaceChildren(warn(errorText(error)))
          result.hidden = false
          field.focus()
          return
        }
        accept({ invitation, text })
      },
      label('Private invitation link', field),
      result,
      fine('This check stays on your device. Never enter a passphrase or recovery file here.'),
      submitInvitation,
    ),
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'How do I invite someone?'),
      p('For a regular meetup, just send them this note. When you meet, choose Link up together.'),
      shareSite(),
      p(
        'Group invitations are for a service that keeps messages while you’re away. The host sends the first one. The organizer can make more in Settings → Invite a friend.',
      ),
      info(),
    ),
  )
}
export const openInvitation = (a) =>
  invitationForm(({ invitation, guest }) =>
    guest ? a.show('link', { guest }) : a.show('joinService', { invitation }),
  )

export function invitationButton(root, review) {
  return btn(
    'I have a group invitation',
    () => {
      const dialog = h('dialog', { 'aria-label': 'Open a group invitation' })
      const close = () => {
        dialog.close()
        dialog.remove()
      }
      dialog.addEventListener('close', () => dialog.remove(), { once: true })
      dialog.append(
        div(
          'dialogBody',
          div('dialogTools', tool('Close', 'X', close)),
          invitationForm(({ text }) => {
            close()
            review(text)
          }),
        ),
      )
      root.append(dialog)
      dialog.showModal()
    },
    'text haveInvitation',
    'Link2',
  )
}

const reviewSize = 4
function portraitEntry(net, event) {
  const image = portraitImage(net, event)
  return image
    ? h('img', { class: 'signupPortrait', src: image, alt: 'Profile photo' })
    : isPortraitPiece(event)
      ? p('Part of the photo in a later entry.')
      : p('Photo removed.')
}
function entry(net, event, index) {
  const { body, time } = event
  if (photoOffer(event))
    return h(
      'li',
      null,
      fine('Public photo reference'),
      p('The host gets the preview in the next post and a fingerprint of the larger photo.'),
    )
  const profile = body.type === 'profile'
  const portrait = isPortraitRecord(event)
  const line = (text) => text && h('p', { dir: 'auto' }, text)
  return h(
    'li',
    null,
    fine(
      (portrait
        ? 'Profile photo'
        : profile
          ? index
            ? 'Profile change'
            : 'First profile'
          : 'Post') +
        ' · ' +
        new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
    ),
    portrait
      ? portraitEntry(net, event)
      : profile
        ? [strong(h('bdi', null, body.name)), line(body.bio)]
        : [
            line(body.text),
            body.image &&
              h('img', { src: body.image, alt: body.alt || 'Post photo', loading: 'lazy' }),
            reference(net, event.id) &&
              fine(
                'The group gets this preview and a reference to the larger photo. The larger file stays on your devices.',
              ),
            body.alt && line('Photo description · ' + body.alt),
            body.topic && line('Topic · ' + body.topic),
            body.place && line('Place · ' + body.place),
          ],
  )
}
function earlierEntries(a, m, records) {
  const start = m.offset ?? 0
  const end = Math.min(records.length, start + reviewSize)
  const page = (offset) => {
    if (m.busy) return
    m.offset = offset
    a.renderModal()
    a.dialog.querySelector('.signupEntries')?.focus()
  }
  return [
    h('h3', { class: 'signupEntries', tabindex: -1 }, 'What the group will get'),
    p(
      'Joining shares all ' +
        records.length +
        ' public entries, including any old names, bios or photos. Drafts stay private.',
    ),
    records.length > reviewSize &&
      fine('Showing ' + (start + 1) + '–' + end + ' of ' + records.length),
    h(
      'ol',
      { class: 'signupList', start: start + 1 },
      records.slice(start, end).map((e, i) => entry(a.s.net, e, start + i)),
    ),
    start > 0 && btn('Previous entries', () => page(start - reviewSize), 'text', 'ArrowLeft'),
    end < records.length && btn('Review next entries', () => page(end), 'primary', 'ArrowRight'),
  ]
}

export function joinService(a, m, signal) {
  const { s } = a
  const { invitation, resume } = m
  const origin = invitation?.origin ?? resume
  const until = invitation?.until
  const label = note(strong('Group address'), p(originLabel(origin)))
  const done = async () => {
    if (m.busy) return
    if (s.interruptedJoin === origin) {
      await s.changePreferences((prefs) => {
        if (prefs.transport.get('joining') === origin) prefs.transport.delete('joining')
      })
    }
    if (a.modal !== m) return
    a.dismiss()
    if (m.fresh) a.show('backup', { fresh: true })
  }
  if (resume && s.interruptedJoin !== origin)
    return stack(
      title('Signup changed'),
      p('Check your profile and reopen the original invitation if needed.'),
      btn('Done', done, 'primary'),
    )
  if (!s.canJoinInvitation) {
    return stack(
      title(s.restricted && s.base === origin ? 'You’re already here' : 'Keep this profile'),
      label,
      s.restricted && s.base === origin
        ? p(
            'No need to join again. Meet in person to make a link, then choose who can join your conversation.',
          )
        : warn(
            'A group invitation can bring your own profile and posts from your original device. It can’t move a network, other devices or conversations. Keep this copy and talk to the organizer before moving.',
          ),
      btn('Done', done, 'primary'),
      info(),
    )
  }
  if (invitation && until <= Date.now())
    return stack(
      title('Invitation expired'),
      p('Your profile is saved here. Ask for a fresh invitation and open it in this browser.'),
      btn('Done', done, 'primary'),
    )
  const timer =
    invitation &&
    setTimeout(
      () => {
        if (!m.busy && a.modal === m) a.renderModal()
      },
      Math.min(until - Date.now() + 10, 86400000),
    )
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  m.keep = () => m.busy
  const tip = s.net.tip
  if (m.tip !== tip) {
    m.changed = !!m.tip
    m.offset = 0
    m.tip = tip
  }
  // Review a valid photo offer with the exact post that signed it as
  // its predecessor. Never omit an orphaned record from the review.
  const records = [...s.net.events.values()].filter((event, i, events) => {
    const next = events[i + 1]
    return !(next?.prev === event.id && reference(s.net, next.id))
  })
  const earlier = records.length > 1
  const last = m.offset + reviewSize >= records.length
  return stack(
    title(resume ? 'Finish joining this group?' : 'Join this group?'),
    label,
    m.error &&
      warn(
        m.error +
          ' Your profile is saved in this browser. Use this same profile to try again.' +
          (earlier ? ' The service may have received some entries already.' : ''),
      ),
    m.changed && warn('Your profile changed while you were here. Please review it again.'),
    resume
      ? p(
          'Check the address. You can finish if the service admitted you. Otherwise, open your invitation again or ask for a new one.',
        )
      : p(
          'Check this address with your friend. The host keeps messages for you while you’re away.',
        ),
    earlier && earlierEntries(a, m, records),
    last && [
      p(risk),
      p(
        'You’ll join as ',
        strong(h('bdi', null, s.person(s.user).name)),
        '. This won’t add you to a chat. Link up in person to start one.',
      ),
      invitation && fine('For one person. Expires ' + expires(until) + '.'),
    ],
    last &&
      form(
        async (d) => {
          if (m.busy || !d.get('agree') || (earlier && !d.has('shareEarlier'))) return
          m.busy = true
          try {
            const next = await s.joinInvitation(invitation, signal, resume, {
              origin,
              tip,
              shareEarlier: d.has('shareEarlier'),
            })
            a.open(next, m.fresh)
          } catch (e) {
            if (!signal.aborted && a.modal === m) {
              m.error = errorText(e)
              a.renderModal()
            }
          } finally {
            m.busy = false
          }
        },
        earlier &&
          check(
            'shareEarlier',
            'Share all ' +
              records.length +
              ' entries I reviewed with this group. Members can keep copies.',
            { required: true },
          ),
        check('agree', 'I trust this host with my profile and future public updates.', {
          required: true,
        }),
        submit(resume ? 'Finish signup' : 'Join this group', 'Network', 'primary', 'Joining…'),
      ),
    btn(
      resume || m.error ? 'Keep this profile in my browser' : 'Continue without joining',
      done,
      'text',
    ),
    info(),
  )
}

export function invitePerson(a, m, signal) {
  const { s } = a
  if (s.offline || s.frozen || !s.access?.canInvite || !s.primary)
    return stack(
      title('Invitations unavailable'),
      warn('Open the organizer’s original device and check your connection.'),
      info(),
    )
  if (m.invite?.until <= Date.now()) delete m.invite
  if (!m.invite && pausedFiles(s))
    return stack(
      title('Invitations paused'),
      p('Give the shared computer some time. Check Service status before inviting someone new.'),
      info(),
    )
  if (!m.invite)
    return stack(
      title('Invite one friend'),
      note(originLabel(s.base)),
      p(
        'Send a separate invitation to each friend. The first person to use it can join this service. It expires after 24 hours.',
      ),
      p(risk),
      fine('An invitation doesn’t verify anyone or add them to a group chat.'),
      s.serviceAccess?.service &&
        !s.serviceAccess.service.contact &&
        btn(
          'Offer to help if the service slows down',
          () => a.show('serviceStatus'),
          'text',
          'CircleHelp',
        ),
      btn(
        'Make one invitation',
        async () => {
          const invite = await s.access.invite(signal)
          if (signal.aborted || a.modal !== m) return
          m.invite = invite
          a.renderModal()
        },
        'primary',
        'Link2',
      ),
      h(
        'details',
        { class: 'localSetup' },
        h('summary', null, 'Just send the website'),
        shareSite(),
      ),
      info(),
    )
  const { until } = m.invite
  const invitation = invitationLink(m.invite)
  const guard = () => {
    if (signal.aborted || s.closed || s.frozen || s.offline || Date.now() >= until)
      throw Error('Check your connection and make a new invitation.')
  }
  const timer = setTimeout(
    () => {
      if (a.modal === m) {
        delete m.invite
        a.renderModal()
      }
    },
    Math.max(0, until - Date.now() + 1),
  )
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  return stack(
    title('For one friend'),
    fine('Send this privately. Expires ' + expires(until) + '.'),
    div('serviceInviteCode', qr(invitation, 'One-use invitation to the service')),
    note(
      'Ask your friend to open the link in their usual browser. Then use Link up together in person.',
    ),
    navigator.share &&
      btn(
        'Share invitation',
        async () => {
          guard()
          try {
            await navigator.share({ title: 'Join me on 302.social', url: invitation })
          } catch (e) {
            if (e.name !== 'AbortError') throw Error('Use Copy invitation instead.')
          }
        },
        'primary',
        'Share2',
      ),
    btn(
      'Copy invitation',
      () => {
        guard()
        return copyText(invitation)
      },
      navigator.share ? 'secondary' : 'primary',
      'Copy',
    ),
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'Select the link manually'),
      area('invitationUrl', '', {
        value: invitation,
        readonly: true,
        rows: 4,
        autocomplete: 'off',
        spellcheck: 'false',
        'aria-label': 'Private invitation URL',
      }),
    ),
    fine(
      'The messaging app and your clipboard can keep copies. Closing this screen leaves the invitation valid.',
    ),
    btn('Done', () => a.dismiss(), 'secondary', 'Check'),
  )
}
