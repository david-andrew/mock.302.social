// SPDX-License-Identifier: AGPL-3.0-only
import { known } from './known.js'
import { friendButton } from './friends.js'
import { pickupNotice, previewStatus, copyStatus } from './message-delivery.js'
import { mailEnabled, sendReadReceipts } from './message-inbox.js'
import { deviceName } from './device-names.js'
import { messageGroups } from './profile-items.js'
import {
  h,
  div,
  stack,
  p,
  btn,
  tool,
  icon,
  svg,
  form,
  submit,
  area,
  input,
  label,
  title,
  sub,
  strong,
  person,
  onlineNow,
  note,
  warn,
  fine,
  empty,
  toast,
  errorText,
  face,
  age,
  download,
} from './dom.js'
import {
  conversationId,
  roster,
  maxMembers,
  maxLetter,
  reactionChoices,
  reactionTarget,
} from '../protocol/mail.js'
import { conversationStatus } from './live-view.js'
import { callActions } from './call-view.js'
import { draftRows, draftStamp, draftChoices } from './drafts.js'
import { chatDevices } from './audience.js'
import { alertButton } from './alerts.js'
import { attachmentLine, messageSummary } from './attachments.js'
import { accessPaused, pausedFiles } from './service-status.js'
import { webText } from './web-links.js'
import { jumpTo, stamp } from './chat-find.js'
import {
  manualDelivery,
  unreadLabel,
  threadOf,
  conversationPage,
  pageSize,
  displayNames,
  readLine,
  blankDraft,
  hasDraft,
  savedDraft,
} from './conversations.js'

const stillHere = (node, s, members) => node.isConnected && s.canChat(members)
function peopleFor(s) {
  const paths = s.paths
  return [...paths.keys()]
    .filter((id) => s.canTalk(id))
    .sort(
      (left, right) =>
        Number(known(s, right)) - Number(known(s, left)) ||
        paths.distance(left) - paths.distance(right) ||
        s.person(left).name.localeCompare(s.person(right).name),
    )
}
function preview(a, t) {
  const { s } = a
  const name = displayNames(s, t.others)
  const groupLabel = t.draft?.group || name
  const header = strong(groupLabel)
  const participants = t.group && fine(t.members.length + ' people · ' + name)
  const detail = fine(
    t.conflict
      ? 'Review drafts from different devices'
      : t.draft
        ? 'Draft · ' + (t.draft.subject || t.draft.text)
        : 'Opening…',
  )
  const date = t.latest
    ? h(
        'time',
        { title: stamp(t.latest), datetime: new Date(t.latest.time).toISOString() },
        age(t.latest.time),
      )
    : null
  const button = btn(
    [
      t.group ? div('groupFace', icon('UsersRound')) : face(s, t.others[0], 46),
      div(
        'threadPreview',
        h('span', null, header, onlineNow(a, t.others)),
        participants,
        detail,
        previewStatus(a, t),
      ),
      div(
        'threadTime',
        date,
        !!t.unread.length &&
          h(
            'span',
            { class: 'unreadCount', 'aria-hidden': 'true' },
            t.unread.length > 99 ? '99+' : t.unread.length,
          ),
      ),
    ],
    () =>
      a.show('chat', {
        members: t.members,
        group: header.textContent === name ? '' : header.textContent,
      }),
    'openChat',
    null,
    {
      'aria-label': t.group ? 'Open group with ' + name : 'Message ' + name,
      'aria-description': t.unread.length ? unreadLabel(t.unread.length) : null,
    },
  )
  if (t.latest && a.v.pause(t.latest.author) && !t.draft) {
    detail.textContent = 'Preview paused · Open to read'
    return button
  }
  if (t.latest)
    readLine(s, t.latest)
      .then((data) => {
        if (!stillHere(button, s, t.members)) return
        if (data.group && !t.draft?.group) header.textContent = data.group
        if (t.draft) return
        const author =
          t.latest.author === s.user ? 'You' : t.group ? s.person(t.latest.author).name : ''
        detail.textContent = (author ? author + ' · ' : '') + messageSummary(data).slice(0, 140)
      })
      .catch(() => {
        if (!t.draft) detail.textContent = 'Sync with another device to read this.'
      })
  return button
}
export function inbox(a) {
  const { s } = a
  const people = peopleFor(s)
  const threads = [...a.threads.values()].sort(
    (x, y) => (y.latest?.time ?? 0) - (x.latest?.time ?? 0),
  )
  const limit = a.messageLimit ?? 20
  const contacts = div('stack contactList')
  const renderContacts = () => {
    const query = (a.contactQuery ?? '').toLocaleLowerCase().trim()
    const list = people.filter((id) => s.person(id).name.toLocaleLowerCase().includes(query))
    const take = a.contactLimit ?? 15
    contacts.replaceChildren(
      ...list.slice(0, take).map((id) =>
        person(
          a,
          id,
          btn('Message', () => a.show('chat', { id }), 'secondary compact', 'MessageCircle'),
        ),
      ),
    )
    if (list.length > take)
      contacts.append(
        btn(
          'Show more people',
          () => {
            a.contactLimit = take + 15
            renderContacts()
          },
          'secondary',
        ),
      )
    if (!list.length) contacts.append(fine('No one here matches that name.'))
  }
  const search = input('findPerson', 'Find someone to message', {
    type: 'search',
    value: a.contactQuery ?? '',
    'aria-label': 'Find someone to message',
    oninput: (e) => {
      a.contactQuery = e.target.value
      a.contactLimit = 15
      renderContacts()
    },
  })
  renderContacts()
  return stack(
    div(
      'feedHead',
      h('h1', null, 'Messages'),
      people.length > 1 &&
        btn('New group', () => a.show('newGroup'), 'secondary compact', 'UsersRound'),
    ),
    pickupNotice(a, a.pageLifetime.signal),
    people.length === 1 &&
      !threads.length &&
      fine('You can start a group chat once you’re connected to at least two other people.'),
    !s.frozen && messageGroups(a),
    !people.length &&
      empty(
        'MessageCircle',
        s.offline ? 'Waiting for updates' : 'No conversations yet',
        s.offline
          ? 'Reconnect to check your links before opening messages.'
          : 'Link up with a friend in person to start chatting. You can write, send a voice note or call.',
        !s.offline && !s.frozen && btn('Link up', () => a.show('link'), 'primary', 'QrCode'),
      ),
    !!threads.length &&
      div(
        'panel threadList',
        threads.slice(0, limit).map((t) => preview(a, t)),
      ),
    threads.length > limit &&
      btn(
        'Earlier conversations',
        () => {
          a.messageLimit = limit + 20
          a.render()
        },
        'secondary',
      ),
    !!people.length &&
      div(
        'panel stack',
        sub('Start a conversation'),
        (people.length > 5 || !!search.value) && search,
        contacts,
      ),
    s.browser &&
      !s.demo &&
      !s.frozen &&
      btn('Open a message file or code', () => a.show('inboxFile'), 'text', 'FileUp'),
  )
}
export function newGroup(a, m) {
  const { s, me } = a
  const adding = !!m.expand
  if (adding && !s.canChat(m.members))
    return stack(
      title('Add people'),
      warn('Check your links. The original group can no longer reach everyone.'),
    )
  const selection = (m.selection ??= new Set((m.members ?? []).filter((id) => id !== me)))
  const people = peopleFor(s).filter((id) => !adding || !m.members.includes(id))
  const search = input('filter', 'Find people', {
    type: 'search',
    'aria-label': 'Find group members',
    value: m.query ?? '',
  })
  const list = div('groupPicker')
  const status = h('small', { 'aria-live': 'polite' })
  const count = h('div', { class: 'selectedPeople' })
  const open = submit(adding ? 'Continue with this group' : 'Start conversation', 'ArrowRight')
  const explain = h('p', { class: 'notice' })
  const groupName = label(
    'Group name (optional)',
    input('group', 'For example, Sunday walkers', {
      maxlength: 64,
      value: m.group ?? '',
      oninput: (e) => {
        m.group = e.target.value
      },
    }),
  )
  const render = () => {
    count.replaceChildren(
      ...[...selection]
        .filter((id) => !adding || !m.members.includes(id))
        .map((id) =>
          btn(
            [s.person(id)?.name ?? 'Unavailable', icon('X')],
            () => {
              selection.delete(id)
              render()
            },
            'chosen',
            null,
            { 'aria-label': 'Remove ' + s.person(id)?.name },
          ),
        ),
    )
    const members = [me, ...selection]
    const waiting = adding && members.length === m.members.length
    const valid =
      !waiting && selection.size >= 2 && selection.size < maxMembers && s.canChat(members)
    const known = valid && a.threads.get(conversationId(members))
    open.disabled = !valid
    if (adding) {
      explain.textContent = known
        ? 'You already have a conversation with these people. Open it to see its own history and drafts.'
        : 'Your earlier chat stays separate. New people won’t receive its messages or drafts. Everyone here will see the group name when you send your first message.'
      groupName.hidden = !!known
    }
    status.textContent =
      members.length +
      ' of ' +
      maxMembers +
      ' people, including you. ' +
      (waiting
        ? 'Choose someone to add.'
        : selection.size < 2
          ? 'Choose at least two others.'
          : !valid
            ? 'Some people here can’t message each other. Check who’s connected or choose a different group.'
            : 'Everyone can reach each other.')
    const shown = people.filter((id) =>
      s
        .person(id)
        .name.toLocaleLowerCase()
        .includes((m.query ?? '').toLocaleLowerCase().trim()),
    )
    list.replaceChildren(
      ...shown.slice(0, m.limit ?? 30).map((id) => {
        const picked = selection.has(id)
        return h(
          'label',
          { class: 'pickPerson' },
          face(s, id, 32),
          div('', strong(s.person(id).name), fine(a.v.distance(id))),
          input('recipient', '', {
            type: 'checkbox',
            value: id,
            checked: picked,
            disabled: !picked && selection.size >= maxMembers - 1,
            onchange: () => {
              if (picked) selection.delete(id)
              else selection.add(id)
              render()
              list.querySelector('input[value="' + id + '"]')?.focus({ preventScroll: true })
            },
          }),
        )
      }),
    )
    if (shown.length > (m.limit ?? 30))
      list.append(
        btn(
          'More people',
          () => {
            m.limit = (m.limit ?? 30) + 30
            render()
          },
          'text',
        ),
      )
    if (!shown.length)
      list.append(
        fine(
          adding && !people.length
            ? 'Everyone you can reach is here. Link up with another friend to include them.'
            : 'No matching people in your network.',
        ),
      )
  }
  search.oninput = (e) => {
    m.query = e.target.value
    m.limit = 30
    render()
  }
  render()
  return stack(
    title(adding ? 'Add people' : 'New group'),
    adding
      ? [
          fine(
            'The new group includes ' +
              new Intl.ListFormat('en').format([
                'you',
                ...m.members.filter((id) => id !== me).map((id) => s.person(id).name),
              ]) +
              '.',
          ),
          explain,
        ]
      : p(
          'Choose who can read and reply. If this group has talked before, you’ll return to its conversation. Other groups keep their own history.',
        ),
    form(
      (d) => {
        const members = roster([me, ...selection])
        if (
          members.length < 3 ||
          !s.canChat(members) ||
          (adding &&
            (members.length <= m.members.length ||
              m.members.some((id) => !members.includes(id)) ||
              !s.canChat(m.members)))
        )
          throw Error('Check that everyone can still reach each other.')
        const group = adding && a.threads.has(conversationId(members)) ? '' : d.get('group').trim()
        a.show('chat', { members, group })
      },
      groupName,
      fine('The name is encrypted. People who receive network history can see the participants.'),
      search,
      count,
      status,
      list,
      open,
    ),
  )
}

// Only acknowledge visible, decrypted content. Never mark an entire conversation
// from its newest timestamp. Older messages may arrive after a second device
// syncs, or still be waiting above the fold.
function unreadJump(a, m, id, signal) {
  const unread = () => a.threads.get(id)?.unread
  const jump = btn(
    '',
    () => {
      const first = unread()?.[0]
      if (!first || signal.aborted || a.modal !== m || !a.s.canChat(m.members)) return
      jumpTo(m, first.id)
      a.renderModal(true)
    },
    'unreadJump',
    null,
    { 'aria-label': 'Go to first unread', title: 'Go to first unread' },
  )
  const render = () => {
    const n = unread()?.length ?? 0
    jump.hidden = !n
    jump.textContent = (n > 99 ? '99+' : n) + ' new'
    jump.setAttribute('aria-description', unreadLabel(n))
  }
  render()
  const remove = a.s.subscribe(render)
  signal.addEventListener('abort', remove, { once: true })
  return jump
}
function reading(a, m, signal, thread, access) {
  const { s } = a
  if (!thread?.unread.length) return
  const pending = new Set(thread.unread.map((e) => e.id))
  const visible = new Set()
  const lines = new Map()
  let timer
  function save() {
    clearTimeout(timer)
    if (document.hidden || signal.aborted || a.modal !== m || !s.canChat(m.members)) return
    const ids = [...visible].filter((id) => pending.has(id))
    if (!ids.length) return
    for (const id of ids) pending.delete(id)
    const share = !access.changed && sendReadReceipts(s)
    void s
      .changePreferences((prefs) => {
        if (!s.canChat(m.members)) return []
        const fresh = ids.filter((id) => !prefs.seenActivity.has(id))
        for (const id of fresh) prefs.seenActivity.add(id)
        return fresh
      })
      .then((fresh) => {
        // Local unread counts are independent of whether a receipt can be sent.
        if (share && fresh.length) return s.sendSeen(m.members, fresh, access.slots).catch(() => {})
      })
      .catch(() => {
        for (const id of ids) pending.add(id)
      })
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const id = lines.get(entry.target)
        if (entry.isIntersecting && entry.intersectionRect.height > 0) visible.add(id)
        else visible.delete(id)
      }
      clearTimeout(timer)
      timer = setTimeout(save, 120)
    },
    { threshold: [0, 0.001] },
  )
  signal.addEventListener(
    'abort',
    () => {
      observer.disconnect()
      clearTimeout(timer)
    },
    { once: true },
  )
  document.addEventListener('visibilitychange', save, { signal })
  return (line, id) => {
    if (!pending.has(id)) return
    // A collapsed letter exposes only its subject. Observe the actual body.
    const content = line.querySelector('.privateLetter p, .privateMedia, :scope > p')
    if (!content) return
    lines.set(content, id)
    observer.observe(content)
  }
}
function initDraft(a, m, id) {
  const { s } = a
  m.latest = () => draftRows(s.prefs, id, s.user)
  m.stale = () => draftStamp(m.latest()) !== draftStamp(m.base)
  m.load = () => {
    m.base = m.latest()
    m.conflict = draftChoices(m.base).length > 1
    m.draft = { ...(s.prefs.drafts.get(id) ?? blankDraft(m.group)) }
    if (m.group && !m.draft.group) m.draft.group = m.group
    m.replyHint = undefined
    m.dirty = false
    m.discard = false
  }
  m.load()
  m.flush = async () => {
    clearTimeout(m.timer)
    while (m.saving) await m.saving
    if (!m.dirty || !s.canKeepDraft(m.members)) return
    m.dirty = false
    const value = structuredClone(m.draft)
    m.saving = savedDraft(s, id, value, m.base)
      .then((written) => {
        m.base = written
        if (!m.dirty && m.status) m.status.textContent = hasDraft(value) ? 'Draft saved' : ''
      })
      .catch((error) => {
        m.dirty = true
        if (m.status) m.status.textContent = 'Draft not saved'
        throw error
      })
      .finally(() => {
        m.saving = null
        if (a.modal === m && !m.sending && (m.waiting || (!m.dirty && m.stale())))
          a.renderModal(true)
      })
    return m.saving
  }
  m.save = () => m.flush().catch((error) => toast(errorText(error), true))
  m.dispose = () => {
    m.loadedFiles?.clear()
    if (!m.sending) return m.save()
  }
  m.change = (key, value) => {
    if (m.sending || m.conflict) return
    m.draft[key] = value
    m.dirty = true
    m.fromSync = false
    if (m.status) m.status.textContent = 'Saving…'
    clearTimeout(m.timer)
    m.timer = setTimeout(m.save, 650)
  }
}
function reviewPrompt(a, chat) {
  return stack(
    warn(strong('Your devices have different drafts. '), 'Review the versions before sending.'),
    btn('Review drafts', () => a.show('reviewDrafts', { chat }), 'secondary', 'FileText'),
  )
}
export function reviewDrafts(a, m) {
  const { s } = a
  const { chat } = m
  const key = conversationId(chat.members)
  if (!s.canChat(chat.members))
    return stack(title('Drafts'), warn('This conversation is unavailable.'))
  const rows = chat.latest()
  const choices = draftChoices(rows)
  m.keep = () => s.canChat(chat.members) && draftStamp(chat.latest()) === draftStamp(rows)
  if (choices.length < 2)
    return stack(
      title('Draft updated'),
      fine('Your devices now have one version.'),
      btn('Back to conversation', () => a.back(), 'secondary'),
    )
  const keep = async (value) => {
    if (m.saving || a.modal !== m) return
    m.saving = true
    try {
      await savedDraft(s, key, value ?? blankDraft(), rows, true)
      if (a.modal === m) a.back()
    } finally {
      m.saving = false
    }
  }
  const versions = choices.map(([slot, , value]) => {
    const device =
      slot === s.slot ? 'This device' : slot === s.user ? 'Original device' : deviceName(s, slot)
    return div(
      'draftChoice',
      strong(device),
      value
        ? [
            value.group && fine('Group · ' + value.group),
            value.reply && fine('Reply to an earlier message'),
            value.subject && strong(h('bdi', null, value.subject)),
            h('p', { dir: 'auto', tabindex: 0 }, value.text || 'No text yet'),
          ]
        : fine('The draft was sent or cleared here. Check the conversation first.'),
      btn(
        value ? 'Keep this version' : 'Leave the draft blank',
        () => keep(value),
        'secondary compact',
      ),
    )
  })
  const written = choices.map((r) => r[2]).filter(Boolean)
  const first = written[0]
  const compatible =
    written.length > 1 &&
    written.every(
      (v) => v.reply === first.reply && v.group === first.group && v.subject === first.subject,
    )
  const text = compatible ? written.map((v) => v.text).join('\n\n') : ''
  const combined = compatible && text.length <= maxLetter && text.isWellFormed()
  return stack(
    title('Choose a draft'),
    p(
      'These versions were edited separately. Your choice will replace the versions below on your next sync. Nothing will be sent.',
    ),
    combined &&
      btn(
        'Combine in the editor',
        () =>
          keep({
            ...first,
            text,
            mode:
              text.length > 2000 || written.some((v) => v.mode === 'letter') ? 'letter' : 'message',
          }),
        'primary',
        'FileText',
      ),
    versions,
    btn('Decide later', () => a.back(), 'text', 'ArrowLeft'),
  )
}
function replyTo(a, m, e, data) {
  if (m.conflict) return a.show('reviewDrafts', { chat: m })
  if (m.sending) return
  m.change('reply', e.id)
  if (data.mode === 'letter') {
    m.change('mode', 'letter')
    if (!m.draft.subject) m.change('subject', data.subject)
  }
  m.replyHint = data.mode === 'letter' ? data.subject : messageSummary(data).slice(0, 90)
  a.renderModal(true)
  a.dialog.querySelector('[name=text]')?.focus()
}
function reactions(s, target) {
  const groups = new Map()
  for (const [author, { emoji }] of s.shared.reactions.get(target) ?? []) {
    if (!emoji) continue
    const members = groups.get(emoji) ?? []
    members.push(author)
    groups.set(emoji, members)
  }
  return groups
}
const reactionNames = (s, group) =>
  group.map((id) => (id === s.user ? 'You' : s.person(id).name)).join(', ')

function reactionAction(open) {
  const mark = svg('svg', {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.8,
    'stroke-linecap': 'round',
    'aria-hidden': 'true',
  })
  mark.append(svg('path', { d: 'M21 12a9 9 0 1 1-9-9M8 14q4 5 8 0M9 9v1m5-1v1m5-8v6m-3-3h6' }))
  return btn(mark, open, 'replyAction reactAction', null, {
    title: 'React to message',
    'aria-label': 'React to message',
  })
}

export function reactTo(a, m, signal) {
  const { s } = a
  const { members, target, expected } = m
  if (
    !s.canChat(members) ||
    !reactionTarget(s.net, members, target) ||
    s.shared.mailControls.get(target)
  )
    return stack(
      title('Message unavailable'),
      btn('Back to chat', () => a.back(), 'secondary'),
    )
  const groups = reactions(s, target)
  const mine = s.shared.reactions.get(target)?.get(s.user)?.emoji
  const choose = async (emoji) => {
    if (signal.aborted || m.busy) return
    m.busy = true
    try {
      await s.mail(
        members,
        { mode: 'reaction', target, emoji: emoji === mine ? null : emoji },
        expected,
      )
      if (a.modal === m) a.back()
      if (manualDelivery(s)) toast('Reaction saved. Choose “Send via another app” to deliver it.')
    } finally {
      m.busy = false
    }
  }
  return stack(
    title('React to message'),
    [...groups].map(([emoji, group]) => div('reactionNames', emoji, ' ', reactionNames(s, group))),
    div(
      'emojiPicker',
      reactionChoices.map((emoji) =>
        btn(emoji, () => choose(emoji), '', null, {
          'aria-pressed': String(emoji === mine),
          'aria-label': (emoji === mine ? 'Remove ' : 'React with ') + emoji,
        }),
      ),
    ),
    mine && btn('Remove my reaction', () => choose(mine), 'text'),
  )
}

function bubble(a, m, signal, body, e, read, access) {
  const { s } = a
  const mine = e.author === a.me
  const name = mine ? 'You' : s.person(e.author).name
  const line = div(
    'messageLine' + (mine ? ' sent' : ''),
    fine(name + ' · ' + stamp(e)),
    p('Opening…'),
  )
  line.dataset.entry = e.id
  body.append(line)
  return read(e)
    .then(async (data) => {
      if (signal.aborted || !stillHere(line, s, m.members)) return
      if (data.group && e === m.last && !m.draft.group) {
        m.draft.group = data.group
        m.heading.textContent = data.group
      }
      const letter = data.mode === 'letter'
      const reply = data.reply && s.net.events.get(data.reply)
      const replyName = reply && (reply.author === s.user ? 'you' : s.person(reply.author).name)
      let context
      if (reply) {
        const source = await read(reply).catch(() => null)
        if (signal.aborted || !stillHere(line, s, m.members)) return
        context = source
          ? btn(
              [
                strong('In reply to ' + replyName),
                h('span', null, messageSummary(source).replace(/\s+/gu, ' ').slice(0, 115)),
              ],
              () => {
                if (signal.aborted || a.modal !== m || !s.canChat(m.members)) return
                jumpTo(m, reply.id, e.id)
                a.renderModal(true)
              },
              'quotedMessage',
              null,
              { title: 'Show original message' },
            )
          : fine('In reply to ' + replyName + ' · Original unavailable here')
      }
      const content = letter
        ? h(
            'details',
            {
              class: 'privateLetter',
              open: m.openLetters.has(e.id),
              ontoggle: (event) => {
                if (signal.aborted) return
                if (event.target.open) m.openLetters.add(e.id)
                else m.openLetters.delete(e.id)
              },
            },
            h('summary', null, icon('Mail'), strong(data.subject)),
            btn(
              'Reading view',
              () => a.show('letterView', { chat: m, event: e }),
              'text',
              'BookOpen',
            ),
            p(webText(data.text)),
            btn(
              'Save a text copy',
              () =>
                download(
                  'letter.txt',
                  data.subject + '\n' + name + ' · ' + stamp(e) + '\n\n' + data.text,
                  'text/plain;charset=utf-8',
                ),
              'text',
              'Download',
            ),
            fine('A downloaded copy is plain text.'),
          )
        : data.mode === 'message'
          ? p(webText(data.text))
          : attachmentLine(a, m, e, data, signal)
      const action = btn('Reply', () => replyTo(a, m, e, data), 'replyAction', 'Reply')
      const open = () => {
        if (signal.aborted || a.modal !== m) return
        if (access.changed) return access.review()
        a.show('reactTo', { members: m.members, target: e.id, expected: access.slots })
      }
      const groups = reactions(s, e.id)
      const chips = [...groups].map(([emoji, group]) => {
        const label = emoji + ' · ' + reactionNames(s, group)
        return btn(
          emoji + (group.length > 1 ? ' ' + group.length : ''),
          open,
          'reactionChip',
          null,
          {
            title: label,
            'aria-label': label,
            'aria-pressed': String(group.includes(s.user)),
          },
        )
      })
      const saved = mine && copyStatus(a, e, signal, e === m.last)
      line.replaceChildren(
        div('messageHead', fine(name + ' · ' + stamp(e)), reactionAction(open), action),
        ...(context ? [context] : []),
        content,
        ...(chips.length ? [div('reactionChips', chips)] : []),
        ...(saved ? [saved] : []),
      )
      return line
    })
    .catch(() => {
      if (!signal.aborted)
        line.replaceChildren(
          fine('Can’t open this entry. Older messages may need a sync from the original device.'),
        )
    })
}
// Capture only an ID and an offset. A new message, a changed audience, or a
// return from a letter can replace every visible line in one render.
function showMessages(a, m, signal, thread, body, visible, access) {
  const observe = reading(a, m, signal, thread, access)
  const opened = new Map()
  const read = (e) => {
    if (!opened.has(e.id)) opened.set(e.id, readLine(a.s, e))
    return opened.get(e.id)
  }
  const loaded = visible.map((e) => {
    if (e.id === m.firstNew) body.append(div('unreadBoundary', 'New messages'))
    return bubble(a, m, signal, body, e, read, access)
  })
  const forced = m.scrollToEnd
  const target = m.target
  delete m.target
  delete m.scrollToEnd
  let moved = false
  for (const type of ['pointerdown', 'touchstart', 'wheel', 'keydown'])
    body.addEventListener(
      type,
      () => {
        moved = true
      },
      { signal, passive: true },
    )
  const top = () => body.getBoundingClientRect().top
  signal.addEventListener(
    'abort',
    () => {
      if (!body.isConnected) return
      const y = top()
      const anchor = [...body.querySelectorAll('[data-entry]')].find(
        (el) => el.getBoundingClientRect().bottom > y,
      )
      m.position = anchor && {
        id: anchor.dataset.entry,
        offset: anchor.getBoundingClientRect().top - y,
        end: body.scrollHeight - body.clientHeight - body.scrollTop < 6,
      }
    },
    { once: true },
  )
  void Promise.all(loaded).then(async (lines) => {
    if (signal.aborted || !body.isConnected) return
    // Position the chat once the local pictures have their final dimensions.
    // A missing or unsupported picture must never block the conversation.
    await Promise.all(
      [...body.querySelectorAll('.privateMedia img')].map((img) => img.decode().catch(() => {})),
    )
    if (signal.aborted || !body.isConnected) return
    // Measure visibility only after the chosen page has found its position.
    // Otherwise the first few decrypted lines can be marked seen in transit.
    if (observe) for (const line of lines) if (line) observe(line, line.dataset.entry)
    if (moved) return
    if (target) {
      const found = body.querySelector('[data-entry="' + CSS.escape(target) + '"]')
      if (found) {
        found.classList.add('foundMessage')
        found.tabIndex = -1
        body.scrollTop += found.getBoundingClientRect().top - top() - 12
        found.focus({ preventScroll: true })
        return
      }
    }
    const prior = m.position
    const anchor = prior
      ? body.querySelector('[data-entry="' + CSS.escape(prior.id) + '"]')
      : body.querySelector('.unreadBoundary')
    if (forced === false) body.scrollTop = 0
    else if (forced === true || prior?.end || !anchor) body.scrollTop = body.scrollHeight
    else body.scrollTop += anchor.getBoundingClientRect().top - top() - (prior?.offset ?? 0)
  })
}
function composer(a, m, id, access) {
  const { s } = a
  const draft = m.draft
  const letter = draft.mode === 'letter'
  function add(type, incoming) {
    if (m.sending || a.modal !== m || !s.canChat(m.members)) return
    if (pausedFiles(s)) return a.show('serviceStatus')
    if (access.changed) return access.review()
    a.show('attachment', { chat: m, members: m.members, reviewed: access.slots, type, incoming })
  }
  function picture(event) {
    const transfer = event.clipboardData ?? event.dataTransfer
    if (!transfer?.files.length) return
    event.preventDefault()
    if (transfer.files.length !== 1) return toast('Choose one picture at a time.', true)
    add('photo', transfer.files[0])
  }
  const attach = (type, label, symbol) =>
    btn(label, () => add(type), 'attachMode', symbol, { 'aria-label': label, title: label })
  const mode = (value, label, symbol) =>
    btn(
      label,
      () => {
        if (m.sending || draft.mode === value) return
        m.change('mode', value)
        a.renderModal(true)
      },
      'mode',
      symbol,
      { 'aria-pressed': String(draft.mode === value) },
    )
  const text = area('text', letter ? 'Write a letter…' : 'Write a message…', {
    required: true,
    rows: letter ? 7 : 2,
    value: draft.text,
    maxlength: maxLetter,
    'aria-label': letter ? 'Letter text' : 'Message text',
    onpaste: picture,
    ondrop: picture,
    ondragover: (event) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
    },
    oninput: (e) => {
      m.change('text', e.target.value)
      update()
    },
  })
  const subject = input('subject', 'What’s this about?', {
    value: draft.subject,
    required: true,
    maxlength: 150,
    oninput: (e) => {
      m.change('subject', e.target.value)
      update()
    },
  })
  const remaining = fine('')
  const manual = manualDelivery(s)
  const send = submit(
    access.changed
      ? 'Review devices first'
      : manual
        ? 'Save to chat'
        : letter
          ? 'Send letter'
          : 'Send message',
    access.changed ? 'ShieldCheck' : manual ? 'MessageCircle' : 'Send',
  )
  // Reviewing recipients is useful even with an empty or unfinished draft.
  send.formNoValidate = access.changed
  const update = () => {
    const long = !letter && text.value.length > 2000
    remaining.textContent = long
      ? 'This is over 2,000 characters. Switch to Letter to keep the whole text.'
      : ''
    remaining.hidden = !long
    send.disabled = (long && !access.changed) || !!m.sending
    clearDraft.hidden = !hasDraft(m.draft)
    m.discard = false
    clearDraft.textContent = 'Discard draft'
  }
  m.status = h(
    'small',
    { 'aria-live': 'polite' },
    m.dirty || m.saving
      ? 'Saving…'
      : m.fromSync
        ? 'Draft updated on another device'
        : s.prefs.drafts.has(id)
          ? 'Draft saved'
          : '',
  )
  const clearDraft = btn(
    'Discard draft',
    async () => {
      if (m.sending || !hasDraft(m.draft)) return
      if (!m.discard) {
        m.discard = true
        clearDraft.textContent = 'Discard for good?'
        return
      }
      m.discard = false
      clearTimeout(m.timer)
      m.sending = true
      try {
        if (m.saving) await m.saving
        const clean = blankDraft(m.draft.group)
        await savedDraft(s, id, clean, m.base, true)
        m.dirty = false
        m.load()
        m.fromSync = false
      } finally {
        m.sending = false
        if (a.modal === m) a.renderModal(true)
      }
    },
    'text danger',
  )
  update()
  const write = form(
    async (d) => {
      if (m.sending) return
      if (access.changed) return access.review()
      if (s.serviceAccess?.service?.level === 'safety') return a.show('serviceStatus')
      const data = { mode: draft.mode, text: d.get('text').trim() }
      if (!data.text) throw Error('Write something before sending.')
      if (letter) data.subject = d.get('subject').trim()
      if (draft.group && m.members.length > 2) data.group = draft.group
      if (draft.reply) data.reply = draft.reply
      clearTimeout(m.timer)
      m.sending = true
      text.readOnly = subject.readOnly = true
      try {
        await m.flush()
        if (a.modal !== m) return
        await s.mail(m.members, data, access.slots, m.base)
        m.reviewed = access.slots
        m.load()
        if (!m.draft.group) m.draft.group = draft.group
        m.scrollToEnd = true
        m.fromSync = s.prefs.drafts.has(id)
      } finally {
        m.sending = false
        if (a.modal === m) a.renderModal(true)
      }
    },
    div(
      'composeTools',
      div(
        'composeModes',
        mode('message', 'Message', 'MessageCircle'),
        mode('letter', 'Letter', 'Mail'),
      ),
      div('composeAdd', attach('voice', 'Voice note', 'Mic'), attach('photo', 'Photo', 'Image')),
    ),
    draft.reply &&
      div(
        'replyContext',
        fine('Replying to ' + (m.replyHint ?? 'an earlier entry')),
        tool('Cancel reply', 'X', () => {
          m.change('reply', null)
          a.renderModal(true)
        }),
      ),
    letter && label('Subject', subject),
    text,
    remaining,
    div('sendLine', div('draftStatus', m.status, clearDraft), send),
  )
  return write
}
// Some keyboards shrink only the visible part of the page. Keep typing and
// sending together. Leave pinch zoom alone and keep device warnings visible.
function chatControls(a, m, signal, body, ...parts) {
  const { dialog } = a
  const row = div('chatSettings', parts)
  const toggle = btn(
    'Chat controls',
    () => {
      m.showControls = !m.showControls
      draw()
    },
    'text chatToggle',
    'MoreHorizontal',
  )
  const viewport = window.visualViewport
  function draw() {
    const fit = viewport && Math.abs(viewport.scale - 1) < 0.01
    const height = fit ? viewport.height : innerHeight
    const compact = innerWidth <= 560 && height < 620
    const end = body.clientHeight > 0 && body.scrollHeight - body.clientHeight - body.scrollTop < 6
    dialog.style.setProperty('--chat-height', height + 'px')
    dialog.style.setProperty('--chat-top', (fit ? viewport.offsetTop : 0) + 'px')
    dialog.toggleAttribute('data-compact', compact)
    if (!compact) m.showControls = false
    toggle.hidden = !compact
    row.hidden = compact && !m.showControls
    toggle.setAttribute('aria-expanded', String(!row.hidden))
    if (end) body.scrollTop = body.scrollHeight
  }
  draw()
  for (const target of [window, viewport]) target?.addEventListener('resize', draw, { signal })
  viewport?.addEventListener('scroll', draw, { signal })
  signal.addEventListener(
    'abort',
    () => {
      dialog.style.removeProperty('--chat-height')
      dialog.style.removeProperty('--chat-top')
      dialog.removeAttribute('data-compact')
    },
    { once: true },
  )
  return [
    manualDelivery(a.s) ? div('manualControls', fine('Save here, then share'), toggle) : toggle,
    row,
  ]
}
export function chat(a, m, signal) {
  const { s } = a
  const members = (m.members ??= roster([s.user, m.id]))
  const id = conversationId(members)
  if (!s.canChat(members)) {
    m.loadedFiles?.clear()
    m.keep = undefined
    if (s.offline && !s.closed && !s.frozen) {
      if (!m.waiting && m.dirty && !m.sending) void m.save()
      m.waiting = true
      return stack(
        title('Messages paused'),
        note(
          s.refreshIssue === 'access'
            ? accessPaused(s)
            : s.refreshIssue === 'storage'
              ? 'This browser couldn’t save the latest updates. Check the space on this device.'
              : 'We lost touch with your shared service. This conversation will reopen after we check your links.',
        ),
        m.saving
          ? fine('Saving your draft on this device…')
          : m.dirty
            ? fine('Draft not saved yet. Keep this window open until the connection returns.')
            : s.awaitingConfirmation(id)
              ? fine(
                  'We’ll check your last send when you reconnect. Nothing will be sent again automatically.',
                )
              : s.prefs.drafts.has(id) &&
                fine('Draft saved on this device. You can safely close this window.'),
        btn('Try again', () => s.refresh(), 'secondary', 'RefreshCw'),
        s.restricted && btn('Who can help?', () => a.show('serviceStatus'), 'text'),
      )
    }
    return stack(title('Messages'), warn('You’re no longer connected. Messages are unavailable.'))
  }
  if (m.waiting) {
    m.waiting = false
    if (m.dirty && !m.sending) {
      clearTimeout(m.timer)
      m.timer = setTimeout(m.save, 0)
    }
  }
  const others = members.filter((id) => id !== s.user)
  const names = displayNames(s, others)
  const group = members.length > 2
  const thread = threadOf(s, members)
  const events = thread?.items ?? []
  const access = chatDevices(a, m, events)
  m.last = events.at(-1)
  if (!m.draft) initDraft(a, m, id)
  else if (!m.dirty && !m.sending && !m.saving && m.stale()) {
    m.load()
    m.fromSync = !m.conflict && s.prefs.drafts.has(id)
  }
  // A receipt by itself shouldn't replace the composer, stop a voice note
  // or collapse an open status. The log only grows by verified appends.
  let count = s.net.events.size
  const keys = s.prefs.historyKeys.size
  function sameConversation() {
    if (s.prefs.historyKeys.size !== keys) return false
    if (s.net.events.size === count) return true
    let i = 0
    for (const key of s.net.events.keys()) {
      if (++i <= count) continue
      if (
        s.shared.mailControls.get(key)?.mode !== 'seen' &&
        s.shared.records.get(key)?.value.kind !== 'seen'
      )
        return false
    }
    count = s.net.events.size
    a.messages.update()
    return true
  }
  const deliveryChoice = s.prefs.transport.get('mail')
  a.messages.watch(members, signal)
  m.keep = () =>
    deliveryChoice === s.prefs.transport.get('mail') &&
    s.canChat(members) &&
    (m.sending || (sameConversation() && (m.dirty || m.saving || !m.stale())))
  m.openLetters ??= new Set()
  m.openMedia ??= new Set()
  m.heading = title(m.draft.group || names)
  if (!group) m.heading.append(onlineNow(a, others) ?? '')
  const body = div('bubbles')
  body.setAttribute('role', 'log')
  body.setAttribute('aria-label', 'Conversation')
  if (m.scrollToEnd) delete m.returnTo
  const { visible, start, end } = conversationPage(m, thread)
  const move = (until) => {
    m.pageEnd = until < events.length ? events[until - 1].id : null
    m.scrollToEnd = false
    if (until > end) m.target = events[end]?.id
    delete m.returnTo
    a.renderModal(true)
  }
  // Keep delivery within reach when a short screen hides the chat toolbar.
  // On earlier pages of a chat the same actions remain in the toolbar.
  const handoff =
    manualDelivery(s) &&
    m.last?.body.type === 'mail' &&
    m.last.author === a.me &&
    (m.last.grant ?? m.last.author) === s.slot &&
    visible.includes(m.last)
  const firstConnection =
    !events.length && manualDelivery(s) && window.RTCPeerConnection && window.WebSocket
  const delivery = div(
    'chatDelivery',
    !handoff && conversationStatus(a, m, signal),
    s.browser &&
      !s.demo &&
      btn(
        'Send via another app',
        () =>
          access.changed
            ? access.review()
            : a.show('delivery', { members, expected: access.slots }),
        'text',
        'Share2',
      ),
    handoff && btn('Direct connections', () => a.show('live'), 'text', 'Radio'),
  )
  const info = div(
    'chatInfo',
    !group && friendButton(a, others[0]),
    !access.changed && access.info,
    access.privacy,
  )
  const controls = chatControls(
    a,
    m,
    signal,
    body,
    mailEnabled(s)
      ? h('details', { class: 'otherDelivery' }, h('summary', {}, 'Chat details'), info, delivery)
      : [info, !handoff && !firstConnection && delivery],
    (events.length > 0 || !s.demo) &&
      div(
        'chatToolbar',
        events.length > 0 &&
          btn('Find', () => a.show('findInChat', { chat: m }), 'secondary compact', 'Search', {
            'aria-label': 'Find in chat',
          }),
        events.length > 0 && unreadJump(a, m, id, signal),
        alertButton(a, thread),
        callActions(a, m, access),
      ),
  )
  showMessages(a, m, signal, thread, body, visible, access)
  if (handoff)
    body.append(div('manualHandoff', strong('Saved here. Not sent automatically.'), delivery))
  return div(
    'stack chatPane',
    m.heading,
    group &&
      h(
        'details',
        { class: 'chatMembers' },
        h(
          'summary',
          null,
          icon('UsersRound'),
          members.length + ' people · ' + names,
          onlineNow(a, others),
        ),
        others.map((id) => person(a, id)),
        members.length < maxMembers &&
          fine('Adding someone starts a separate chat. Earlier messages stay in this one.'),
        members.length < maxMembers &&
          btn(
            'Add people',
            () => a.show('newGroup', { members, group: m.draft.group, expand: true }),
            'secondary compact',
            'UserRoundPlus',
          ),
        btn(
          'Choose a different group',
          () => a.show('newGroup', { members }),
          'text',
          'UsersRound',
        ),
      ),
    access.changed && access.info,
    controls,
    (start > 0 || end < events.length || m.returnTo) &&
      div(
        'chatPages',
        start > 0 && btn('Earlier messages', () => move(start), 'text', 'ArrowUp'),
        m.returnTo &&
          btn(
            'Back to reply',
            () => {
              jumpTo(m, m.returnTo)
              a.renderModal(true)
            },
            'text',
            'Reply',
          ),
        end < events.length && [
          btn('Newer messages', () => move(end + pageSize), 'text', 'ArrowDown'),
          btn(
            'Latest',
            () => {
              m.scrollToEnd = true
              a.renderModal(true)
            },
            'text',
          ),
        ],
      ),
    events.length
      ? body
      : div(
          'chatStart',
          firstConnection
            ? [
                fine(
                  members.length > 2
                    ? 'To chat now, everyone needs direct connections on and 302 open.'
                    : 'To chat now, turn on direct connections on both devices.',
                ),
                btn(
                  'Set up direct connections',
                  () => a.show('live', { returnToChat: true }),
                  'secondary',
                  'Radio',
                ),
                fine('Or save a message here and send it via another app.'),
              ]
            : fine(
                manualDelivery(s)
                  ? 'Save a message here, then send it via another app.'
                  : 'Write a message or a longer letter. You can switch as you type.',
              ),
        ),
    m.conflict ? reviewPrompt(a, m) : composer(a, m, id, access),
  )
}

export function letterView(a, m, signal) {
  const { s } = a
  const { chat, event } = m
  const pane = stack(title('Letter'))
  if (!s.canChat(chat.members)) return stack(title('Letter'), warn('Messages are unavailable.'))
  void readLine(s, event)
    .then((data) => {
      if (signal.aborted || !stillHere(pane, s, chat.members)) return
      const author = s.person(event.author).name
      pane.replaceChildren(
        title(data.subject),
        fine(author + ' · ' + stamp(event)),
        h('p', { class: 'fullLetter' }, webText(data.text)),
        btn(
          'Reply',
          () => {
            a.back()
            replyTo(a, chat, event, data)
          },
          'primary',
          'Reply',
        ),
      )
      a.dialog.setAttribute('aria-label', data.subject)
    })
    .catch(() => {
      if (!signal.aborted) pane.append(warn('Couldn’t open this letter.'))
    })
  return pane
}
