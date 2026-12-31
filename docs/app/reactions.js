// SPDX-License-Identifier: AGPL-3.0-only
import {
  act,
  h,
  div,
  stack,
  btn,
  input,
  submit,
  form,
  fine,
  title,
  toast,
  fileButton,
} from './dom.js'
import { conversationId, reactionChoices, reactionLabel, reactionTarget } from '../protocol/mail.js'
import { manualDelivery } from './conversations.js'
import { prepareSticker, stickerView } from './stickers.js'

const selected = (s, target, choice) =>
  !!s.shared.reactions.get(target)?.get(choice)?.authors.has(s.user)
const labelOf = (group) => group.emoji ?? group.image.name
const names = (s, group) =>
  [...group.authors].map((id) => (id === s.user ? 'You' : s.person(id).name)).join(', ')
const available = (s, members, target) =>
  s.canChat(members) && reactionTarget(s.net, members, target) && !s.shared.mailControls.get(target)

function symbol(a, group, signal) {
  if (
    group.image &&
    a.s.prefs.transport.get('chatMedia') !== false &&
    !a.v.pause(a.s.net.events.get(group.source).author)
  )
    return stickerView(group.image, signal)
  return h('bdi', null, labelOf(group))
}

async function toggle(a, { members, target, expected }, group) {
  const { s } = a
  if (!available(s, members, target)) throw Error('This message is unavailable.')
  const active = !selected(s, target, group.choice)
  const value = group.emoji ? { emoji: group.emoji } : { sticker: group.source ?? group.image }
  await s.mail(members, { mode: 'reaction', target, active, ...value }, expected)
}

function delivery(s) {
  if (manualDelivery(s)) toast('Reaction saved. Choose “Send via another app” to deliver it.')
}

export function reactionChips(a, m, target, access, signal) {
  const { s } = a
  const groups = s.shared.reactions.get(target)
  if (!groups?.size) return []
  return [...groups.values()].map((group) => {
    const label = labelOf(group) + ' · ' + group.authors.size + ' · ' + names(s, group)
    const mine = group.authors.has(s.user)
    return btn(
      [symbol(a, group, signal), ' ' + group.authors.size],
      async () => {
        if (signal.aborted || a.modal !== m) return
        if (access.changed) return access.review()
        await toggle(a, { members: m.members, target, expected: access.slots }, group)
        delivery(s)
      },
      'reactionChip',
      null,
      {
        title: label,
        'aria-label': (mine ? 'Remove ' : 'React with ') + label,
        'aria-pressed': String(mine),
      },
    )
  })
}

function customReaction(a, m, choose, signal) {
  const preview = div('stickerPreview')
  const field = input('customReaction', 'Emoji or short text', {
    maxlength: 32,
    'aria-label': 'Emoji or short text',
    required: true,
  })
  const send = submit('React', null, 'primary', 'Adding…')
  const load = async (file) => {
    if (signal.aborted || send.disabled || m.busy) return
    send.disabled = true
    preview.replaceChildren(fine('Preparing preview…'))
    try {
      const image = await prepareSticker(file, signal)
      if (!signal.aborted) m.image = image
    } finally {
      send.disabled = false
      if (!signal.aborted) draw()
    }
  }
  const pick = fileButton(
    'Choose an image or GIF',
    'image/gif,image/png,image/jpeg,image/webp',
    load,
    'Image',
  )
  const draw = () => {
    const image = m.image
    preview.replaceChildren()
    if (image)
      preview.append(
        stickerView(image, signal),
        btn(
          'Remove image',
          () => {
            m.image = null
            draw()
          },
          'text',
          'X',
        ),
      )
    pick.hidden = !!image
    field.required = !image
    field.placeholder = image ? 'Name (optional)' : 'Emoji or short text'
    field.setAttribute('aria-label', field.placeholder)
    if (image && preview.isConnected) preview.scrollIntoView({ block: 'nearest' })
  }
  draw()
  const add = (group) => {
    if (selected(a.s, m.target, group.choice)) {
      toast('You’ve already added this reaction.')
      return
    }
    return choose(group)
  }
  const editor = form(
    async (data) => {
      const text = data.get('customReaction').trim().normalize('NFC')
      if ((text || !m.image) && !reactionLabel(text))
        throw Error('Choose an emoji or a short name.')
      if (m.image) {
        const image = { ...m.image, name: text || m.image.name }
        const palette = a.s.shared.palettes.get(conversationId(m.members))
        const existing = [...(palette?.values() ?? [])].find(
          ({ group }) =>
            group.image?.pixels === image.pixels &&
            group.image.ms === image.ms &&
            group.image.edge === image.edge,
        )
        return add(existing?.group ?? { image })
      }
      const emoji = reactionChoices.find((item) => item.replaceAll('\ufe0f', '') === text) ?? text
      return add({ choice: 'e:' + emoji, emoji })
    },
    preview,
    div('addReaction', field, send),
    pick,
    fine('Everyone in this chat can use it here. It won’t appear in other chats.'),
  )
  const details = h(
    'details',
    { class: 'customReaction' },
    h('summary', null, 'Add your own emoji, text or GIF'),
    editor,
  )
  details.addEventListener('toggle', () => {
    if (details.open && !signal.aborted) details.scrollIntoView({ block: 'nearest' })
  })
  details.addEventListener('paste', (event) => {
    const file = event.clipboardData?.files[0]
    if (!details.open || !file?.type.startsWith('image/')) return
    event.preventDefault()
    void act(pick.querySelector('input'), () => load(file))
  })
  // Keep the local file and partially entered name through incoming mail.
  m.keep = () => details.open && available(a.s, m.members, m.target)
  return details
}

export function reactTo(a, m, signal) {
  const { s } = a
  const { members, target } = m
  if (!available(s, members, target))
    return stack(
      title('Message unavailable'),
      btn('Back to chat', () => a.back(), 'secondary'),
    )
  const groups = s.shared.reactions.get(target) ?? new Map()
  const choose = async (group) => {
    if (signal.aborted || m.busy) return
    m.busy = true
    try {
      await toggle(a, m, group)
      if (a.modal === m) a.back()
      delivery(s)
    } finally {
      m.busy = false
    }
  }
  const option = (group, cls) => {
    const mine = selected(s, target, group.choice)
    const label = labelOf(group)
    return btn(symbol(a, group, signal), () => choose(group), cls, null, {
      'aria-pressed': String(mine),
      'aria-label': (mine ? 'Remove ' : 'React with ') + label,
      title: label,
    })
  }
  const palette = [...(s.shared.palettes.get(conversationId(members))?.values() ?? [])].sort(
    (a, b) => b.event.time - a.event.time,
  )
  const limit = m.limit ?? 12
  return stack(
    title('React to message'),
    palette.length > 0 &&
      h(
        'div',
        { class: 'chatPalette', role: 'group', 'aria-label': 'From this chat' },
        palette.slice(0, limit).map(({ group }) => option(group, 'reactionChip')),
        palette.length > limit &&
          btn(
            'More',
            () => {
              m.limit = limit + 24
              a.renderModal(true)
            },
            'text',
          ),
      ),
    div(
      'emojiPicker',
      reactionChoices.map((emoji) => option({ choice: 'e:' + emoji, emoji }, '')),
    ),
    customReaction(a, m, choose, signal),
    groups.size > 0 &&
      h(
        'div',
        { class: 'reactionList', role: 'group', 'aria-label': 'Who reacted' },
        [...groups.values()].map((group) =>
          div('reactionNames', symbol(a, group, signal), h('span', null, names(s, group))),
        ),
      ),
  )
}
