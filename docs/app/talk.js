// SPDX-License-Identifier: AGPL-3.0-only
import {
  h,
  div,
  stack,
  p,
  btn,
  tool,
  icon,
  form,
  submit,
  area,
  input,
  label,
  title,
  sub,
  strong,
  person,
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
import { conversationId, roster, maxMembers, maxLetter } from '../protocol/mail.js'
import { conversationStatus, copyStatus } from './live-view.js'
import { callActions } from './call-view.js'
import { draftRows, draftStamp, draftChoices } from './drafts.js'
import { chatDevices } from './audience.js'
import { attachmentLine, messageSummary } from './attachments.js'
import {
  activeThreads,
  threadOf,
  displayNames,
  readLine,
  blankDraft,
  hasDraft,
  savedDraft,
} from './conversations.js'

const stamp = (e) =>
  new Date(e.time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const stillHere = (node, s, members) => node.isConnected && s.canChat(members)
function peopleFor(s) {
  const paths = s.paths
  return [...paths.keys()]
    .filter((id) => s.canTalk(id))
    .sort(
      (left, right) =>
        paths.distance(left) - paths.distance(right) ||
        s.person(left).name.localeCompare(s.person(right).name),
    )
}
function preview(a, t) {
  const { s } = a
  const name = displayNames(s, t.others)
  const groupLabel = t.draft?.group || name
  const header = strong(groupLabel)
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
      div('threadPreview', header, detail),
      div('threadTime', date, t.unread && h('span', { class: 'newDot', 'aria-label': 'Unread' })),
    ],
    () =>
      a.show('chat', {
        members: t.members,
        group: header.textContent === name ? '' : header.textContent,
      }),
    'openChat',
    null,
    { 'aria-label': t.group ? 'Open group with ' + name : 'Message ' + name },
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
  const threads = [...activeThreads(s).values()].sort(
    (x, y) => (y.latest?.time ?? 0) - (x.latest?.time ?? 0),
  )
  const limit = a.messageLimit ?? 20
  const contacts = div('stack contactList')
  const renderContacts = () => {
    const query = (a.peopleQuery ?? '').toLocaleLowerCase().trim()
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
    value: a.peopleQuery ?? '',
    'aria-label': 'Find someone to message',
    oninput: (e) => {
      a.peopleQuery = e.target.value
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
    fine(
      'Write, record or call in the same conversation. Everyone needs a current path to everyone else.',
    ),
    s.browser &&
      !s.demo &&
      !s.frozen &&
      btn('Open encrypted update', () => a.show('inboxFile'), 'text', 'FileUp'),
    !people.length &&
      empty(
        'MessageCircle',
        s.offline ? 'Waiting for updates' : 'No conversations yet',
        s.offline
          ? 'Reconnect to check your links before opening messages.'
          : 'Link up with someone you know to start a conversation.',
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
      div('panel stack', sub('Start a conversation'), people.length > 5 && search, contacts),
  )
}
export function newGroup(a, m) {
  const { s, me } = a
  const selection = (m.selection ??= new Set((m.members ?? []).filter((id) => id !== me)))
  const people = peopleFor(s)
  const search = input('filter', 'Find people', {
    type: 'search',
    'aria-label': 'Find group members',
    value: m.query ?? '',
  })
  const list = div('groupPicker')
  const status = h('small', { 'aria-live': 'polite' })
  const count = h('div', { class: 'selectedPeople' })
  const open = submit('Start conversation', 'ArrowRight')
  const render = () => {
    count.replaceChildren(
      ...[...selection].map((id) =>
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
    const valid = selection.size >= 2 && selection.size < maxMembers && s.canChat(members)
    open.disabled = !valid
    status.textContent =
      members.length +
      ' of ' +
      maxMembers +
      ' people, including you. ' +
      (selection.size < 2
        ? 'Choose at least two others.'
        : !valid
          ? 'Everyone needs a path to everyone else.'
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
    if (!shown.length) list.append(fine('No matching people in your network.'))
  }
  search.oninput = (e) => {
    m.query = e.target.value
    m.limit = 30
    render()
  }
  render()
  return stack(
    title('New group'),
    p(
      'Choose who can read and reply. If this group has talked before, you’ll return to its conversation. Other groups keep their own history.',
    ),
    form(
      (d) => {
        const members = roster([me, ...selection])
        if (members.length < 3 || !s.canChat(members))
          throw Error('Check that everyone can still reach each other.')
        const group = d.get('group').trim()
        a.show('chat', { members, group })
      },
      label(
        'Group name (optional)',
        input('group', 'For example, Sunday walkers', { maxlength: 64 }),
      ),
      fine('The name is encrypted. People who receive network history can see the participants.'),
      search,
      count,
      status,
      list,
      open,
    ),
  )
}

function markRead(s, m, id, time) {
  if (time && (s.prefs.read.get(id) ?? 0) < time && m.mark !== time) {
    m.mark = time
    void s
      .changePreferences((prefs) => prefs.read.set(id, Math.max(prefs.read.get(id) ?? 0, time)))
      .catch(() => {})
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
    if (!m.dirty || !s.canChat(m.members)) return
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
        if (a.modal === m && !m.dirty && !m.sending && m.stale()) a.renderModal(true)
      })
    return m.saving
  }
  m.save = () => m.flush().catch((error) => toast(errorText(error), true))
  m.dispose = () => {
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
      slot === s.slot
        ? 'This device'
        : slot === s.user
          ? 'Original device'
          : s.prefs.labels.get(slot) || 'Linked device · ' + slot.slice(0, 7)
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
function bubble(a, m, signal, body, e) {
  const { s } = a
  const mine = e.author === a.me
  const name = mine ? 'You' : s.person(e.author).name
  const line = div(
    'messageLine' + (mine ? ' sent' : ''),
    fine(name + ' · ' + stamp(e)),
    p('Opening…'),
  )
  body.append(line)
  void readLine(s, e)
    .then((data) => {
      if (signal.aborted || !stillHere(line, s, m.members)) return
      if (data.group && e === m.last && !m.draft.group) {
        m.draft.group = data.group
        m.heading.textContent = data.group
      }
      const letter = data.mode === 'letter'
      const reply = data.reply && s.net.events.get(data.reply)
      const replyName = reply && (reply.author === s.user ? 'you' : s.person(reply.author).name)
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
            p(data.text),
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
          ? p(data.text)
          : attachmentLine(data, signal)
      const action = btn('Reply', () => replyTo(a, m, e, data), 'replyAction', 'Reply')
      const saved = mine && copyStatus(a, e, signal)
      line.replaceChildren(
        div('messageHead', fine(name + ' · ' + stamp(e)), action),
        ...(reply ? [fine('In reply to ' + replyName)] : []),
        content,
        ...(saved ? [saved] : []),
      )
      if (m.scrollToEnd) body.scrollTop = body.scrollHeight
    })
    .catch(() => {
      if (!signal.aborted)
        line.replaceChildren(
          fine('Can’t open this entry. Older messages may need a sync from the original device.'),
        )
    })
}
function composer(a, m, id, access) {
  const { s } = a
  const draft = m.draft
  const letter = draft.mode === 'letter'
  const attach = (type, label, symbol) =>
    btn(
      label,
      () => {
        if (m.sending || a.modal !== m) return
        if (access.changed) return access.review()
        a.show('attachment', { chat: m, members: m.members, reviewed: access.slots, type })
      },
      'attachMode',
      symbol,
      { 'aria-label': label, title: label },
    )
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
  const send = submit(
    access.changed ? 'Review devices first' : letter ? 'Send letter' : 'Send message',
    access.changed ? 'ShieldCheck' : 'Send',
  )
  const update = () => {
    const long = !letter && text.value.length > 2000
    remaining.textContent = long
      ? 'This is over 2,000 characters. Switch to Letter to keep the whole text.'
      : ''
    remaining.hidden = !long
    send.disabled = long || !!m.sending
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
        m.draft = blankDraft(draft.group)
        m.replyHint = ''
        m.dirty = false
        m.discard = false
        m.scrollToEnd = true
        m.fromSync = false
        try {
          if (s.prefs.drafts.has(id)) m.base = await savedDraft(s, id, m.draft, m.base)
        } catch {
          toast('Message sent. Check your draft before sending anything else.', true)
        }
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
export function chat(a, m, signal) {
  const { s } = a
  const members = (m.members ??= roster([s.user, m.id]))
  const id = conversationId(members)
  if (!s.canChat(members)) {
    m.keep = undefined
    return stack(title('Messages'), warn('You’re no longer connected. Messages are unavailable.'))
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
    m.fromSync = !m.conflict
  }
  const tip = s.net.tip
  m.keep = () =>
    s.canChat(members) && (m.sending || (s.net.tip === tip && (m.dirty || m.saving || !m.stale())))
  m.openLetters ??= new Set()
  m.scrollToEnd ??= true
  m.heading = title(m.draft.group || names)
  const body = div('bubbles')
  body.setAttribute('role', 'log')
  body.setAttribute('aria-label', 'Conversation')
  const limit = m.limit ?? 40
  for (const e of events.slice(-limit)) bubble(a, m, signal, body, e)
  markRead(s, m, id, m.last?.time)
  return div(
    'stack chatPane',
    m.heading,
    group &&
      h(
        'details',
        { class: 'chatMembers' },
        h('summary', null, icon('UsersRound'), members.length + ' people · ' + names),
        others.map((id) => person(a, id)),
        btn(
          'Choose a different group',
          () => a.show('newGroup', { members }),
          'text',
          'UsersRound',
        ),
      ),
    div(
      'chatInfo',
      access.info,
      fine('Encrypted content. Participants, times and sizes are public.'),
    ),
    div(
      'chatDelivery',
      conversationStatus(a, m, signal),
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
    ),
    callActions(a, m, access),
    events.length > limit &&
      btn(
        'Earlier messages',
        () => {
          m.limit = limit + 40
          m.scrollToEnd = false
          a.renderModal(true)
        },
        'text',
      ),
    events.length
      ? body
      : fine('Start with a quick note or write a longer letter. Switch as you write.'),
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
        h('p', { class: 'fullLetter' }, data.text),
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
