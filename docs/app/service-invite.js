// SPDX-License-Identifier: AGPL-3.0-only

import { invitationText, readRelayInvitation, invitationPrefix } from '../protocol/relay-access.js'
import { qr } from './qr.js'
import { pausedFiles } from './service-status.js'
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
  'The organizer and anyone admitted can copy public history, including names, links, posts, reports, blocks and message addresses. Message text stays encrypted.'
const info = () => link('guide.html#group', 'How to start with a few friends')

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
          fine('Open your regular browser or the installed app and choose “I have an invitation”.'),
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
        ' in the browser or home screen app you’ll keep using. Choose “I have an invitation” and paste it there.',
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
  field.addEventListener('input', () => {
    result.hidden = true
  })
  return stack(
    title('Open an invitation'),
    p(
      'Use the private invitation your friend sent you. You’ll see the service address and can decide whether to join.',
    ),
    form(
      () => {
        const value = field.value.trim()
        // Only strip our own exact app URL. Never follow a pasted address
        // or interpret a web page as an invitation provider.
        const prefix = new URL('./', location.href).href + '#'
        const text = value.startsWith(prefix) ? value.slice(prefix.length) : value.replace(/^#/, '')
        let invitation
        try {
          if (!text.startsWith(invitationPrefix))
            throw Error(
              'Use a group invitation for this website. Ask for the original link if it was shortened.',
            )
          invitation = readServiceInvite(text)
        } catch (error) {
          field.value = ''
          result.replaceChildren(warn(errorText(error)))
          result.hidden = false
          field.focus()
          return
        }
        field.value = ''
        accept(invitation, text)
      },
      label('Private invitation link', field),
      result,
      fine('This check stays on your device. Never enter a passphrase or recovery file here.'),
      submit('Review invitation', 'ArrowRight'),
    ),
    info(),
  )
}
export const openInvitation = (a) =>
  invitationForm((invitation) => a.show('joinService', { invitation }))

export function invitationButton(root, review) {
  return btn(
    'I have an invitation',
    () => {
      const dialog = h('dialog', { 'aria-label': 'Open an invitation' })
      const close = () => {
        dialog.close()
        dialog.remove()
      }
      dialog.addEventListener('close', () => dialog.remove(), { once: true })
      dialog.append(
        div(
          'dialogBody',
          div('dialogTools', tool('Close', 'X', close)),
          invitationForm((_, text) => {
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

export function joinService(a, m, signal) {
  const { s } = a
  const { invitation, resume } = m
  const origin = invitation?.origin ?? resume
  const until = invitation?.until
  const label = note(strong('Invitation-only service'), p(originLabel(origin)))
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
  if (!s.browser || s.frozen || !s.primary || s.net.events.size !== 1) {
    return stack(
      title(s.restricted && s.base === origin ? 'You’re already here' : 'Keep this profile'),
      label,
      s.restricted && s.base === origin
        ? p(
            'No need to join again. Meet in person to make a link, then choose who can join your conversation.',
          )
        : warn(
            'This invitation is for a new profile on its original device. Your existing history stays here. Ask the organizer before moving it.',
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
  return stack(
    title(resume ? 'Finish joining your friends?' : 'Join your friends?'),
    label,
    m.error &&
      warn(m.error + ' Your profile is saved in this browser. Use this same profile to try again.'),
    p(
      resume
        ? 'Check the address before continuing. If this service already admitted you, you can finish with your saved profile. Otherwise, reopen your invitation or ask for a new one.'
        : 'Check the address with your friend. This service saves updates for people who open the app at different times.',
    ),
    p(risk),
    note(
      'You’ll join as ',
      strong(h('bdi', null, s.person(s.user).name)),
      '. To start talking, meet someone and confirm a link.',
    ),
    invitation && fine('For one person. Expires ' + expires(until) + '.'),
    form(
      async (d) => {
        if (m.busy || !d.get('agree')) return
        m.busy = true
        try {
          const next = await s.joinInvitation(invitation, signal, resume)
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
      check('agree', 'I trust this service to receive my profile and future public updates.', {
        required: true,
      }),
      submit(resume ? 'Finish signup' : 'Join this service', 'Network'),
    ),
    btn('Keep this profile in my browser', done, 'text'),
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
