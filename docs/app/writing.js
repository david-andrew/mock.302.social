// SPDX-License-Identifier: AGPL-3.0-only
import { publishContent } from './visibility.js'
import { deviceName } from './device-names.js'

import { encode } from '../protocol/fields.js'
import {
  draftChoices,
  draftRows,
  draftStamp,
  editDraft,
  requireDraft,
  validWriting,
  writingKey,
} from './drafts.js'
import { replyContext, snippet } from './discovery.js'
import {
  btn,
  copyText,
  div,
  errorText,
  fine,
  h,
  p,
  row,
  stack,
  strong,
  title,
  toast,
  warn,
} from './dom.js'

export const newPostKey = () => 'post.' + encode(crypto.getRandomValues(new Uint8Array(32)))
const writing = (s) => Array.from(s.prefs.drafts.keys()).filter(writingKey).reverse()
const latest = (s, key) => draftRows(s.prefs, key, s.user)
const hasWords = (value) =>
  !!(value.text.trim() || value.topic?.trim() || value.place?.trim() || value.photo)

function save(s, key, value, base, resolve = false, writing) {
  if (!validWriting(s.net, key, value)) throw Error('Check the draft text and length.')
  return s.changePreferences(
    (prefs) => {
      if (resolve) requireDraft(prefs, key, s.user, base)
      return editDraft(prefs, key, s.me, value, base)
    },
    { writing },
  )
}

// One editor per exact target. Switching parents keeps any pending timer,
// text and revision tied to the original parent for the lifetime of the sheet.
export function editorFor(a, m, key, initial) {
  const { s } = a
  if (!m.editors) {
    m.editors = new Map()
    m.writing = Symbol('editor')
    m.dispose = () => {
      for (const editor of m.editors.values()) if (!editor.publishing) editor.autosave()
    }
  }
  const existing = m.editors.get(key)
  if (existing && (existing.dirty || existing.saving || existing.publishing || !existing.stale()))
    return existing
  const base = latest(s, key)
  const stored = s.prefs.drafts.get(key)
  const editor = {
    key,
    base,
    value: { ...(stored ?? initial) },
    conflict: draftChoices(base).length > 1,
    status: h('small', { 'aria-live': 'polite' }, stored ? 'Draft saved privately' : ''),
  }
  m.editors.set(key, editor)
  editor.stale = () => draftStamp(editor.base) !== draftStamp(latest(s, key))
  editor.flush = async (beforeSend = false) => {
    clearTimeout(editor.timer)
    while (editor.saving) await editor.saving
    if (!editor.dirty || (editor.publishing && !beforeSend)) return
    editor.dirty = false
    const copy = hasWords(editor.value) ? { ...editor.value } : null
    editor.saving = Promise.resolve().then(async () => {
      try {
        editor.base = await save(s, key, copy, editor.base, false, m.writing)
        if (!editor.dirty) editor.status.textContent = copy ? 'Draft saved privately' : ''
      } catch (error) {
        editor.dirty = true
        editor.status.textContent = 'Draft not saved. Keep a copy of your text.'
        throw error
      } finally {
        editor.saving = null
        if (a.modal === m && !editor.dirty && !editor.publishing && editor.stale())
          a.renderModal(true)
      }
    })
    return editor.saving
  }
  editor.autosave = () => editor.flush().catch((error) => toast(errorText(error), true))
  editor.change = (fields) => {
    if (editor.publishing || editor.conflict) return
    Object.assign(editor.value, fields)
    editor.dirty = true
    editor.status.textContent = 'Saving…'
    if (editor.actions) editor.actions.hidden = !hasWords(editor.value)
    clearTimeout(editor.timer)
    editor.timer = setTimeout(editor.autosave, 650)
  }
  editor.publish = async (body, form, audience = 'public', root) => {
    if (editor.publishing || editor.conflict) throw Error('Check this draft before publishing.')
    editor.publishing = true
    form.inert = true
    clearTimeout(editor.timer)
    try {
      // A quick tap on Post can beat the autosave timer. Keep the words
      // until the same transaction that saves the signed post or reply.
      await editor.flush(true)
      const draft = { key, base: editor.base }
      if (body.type === 'post') {
        if (audience === 'public' && editor.value.audience && editor.value.audience !== 'public')
          throw Error('Check who can see this post.')
        await publishContent(s, { kind: 'post', body }, audience, draft)
      } else if (audience !== 'public') {
        const value = { kind: 'reply', parent: body.parent, text: body.text, root }
        await publishContent(s, value, audience, draft, () => {
          const post = s.shared.posts.get(root)
          const parent = s.shared.replies.get(body.parent)
          if (
            !post ||
            (body.parent !== root && parent?.access.value.root !== root) ||
            post.access.members.join() !== audience.members.join()
          )
            throw Error('The discussion changed. Check the post again.')
        })
      } else await s.send(body, s.me, draft)
      editor.dirty = false
      m.editors.delete(key)
    } finally {
      form.inert = false
      editor.publishing = false
      if (editor.dirty) void editor.autosave()
      else if (a.modal === m && editor.stale() && m.editors.has(key)) a.renderModal(true)
    }
  }
  return editor
}

export function writingControls(a, m, editor) {
  const { key } = editor
  const finish = async (discard) => {
    if (!a.s.prefs.drafts.has(key) && !editor.saving && hasWords(editor.value)) editor.change({})
    await editor.flush()
    if (a.modal !== m) return
    if (editor.stale()) return a.renderModal(true)
    if (discard) a.show('writingReview', { key, discard: true })
    else {
      a.back()
      toast('Saved to Drafts.')
    }
  }
  editor.actions = h(
    'details',
    { class: 'writingActions' },
    h('summary', null, 'Draft options'),
    div(
      'row wrapRow',
      btn('Save draft', () => finish(false), 'text', 'FileText'),
      btn('Discard draft', () => finish(true), 'text danger'),
    ),
  )
  editor.actions.hidden =
    !hasWords(editor.value) || (!editor.dirty && !editor.saving && !a.s.prefs.drafts.has(key))
  return div('writingControls', editor.status, editor.actions)
}

export function writingConflict(a, editor) {
  return stack(
    warn('Your devices have different drafts. Review the versions before publishing.'),
    btn(
      'Review drafts',
      () => a.show('writingReview', { key: editor.key }),
      'secondary',
      'FileText',
    ),
  )
}

function replyTarget(a, key) {
  const { s, v } = a
  const parent = v.item(key.slice(6))
  let root = parent?.access?.value.root ? v.item(parent.access.value.root) : parent
  while (root?.body.type === 'reply' && !root.access) root = v.item(root.body.parent)
  if (
    !root ||
    !v.posts.includes(root) ||
    !v.linked(root.author) ||
    v.pause(root.author) ||
    (root.author !== s.user && !s.canTalk(root.author))
  )
    return
  if (parent === root) return { id: root.id }
  if ((parent.author === s.user || s.canTalk(parent.author)) && replyContext(v, root, parent.id))
    return { id: root.id, focus: parent.id, reply: parent.id, fromDraft: true }
}

export function writingButton(a, except) {
  const count = writing(a.s).filter((k) => k !== except).length
  return (
    count > 0 &&
    btn('Drafts · ' + count, () => a.show('writingDrafts'), 'text writingButton', 'FileText', {
      'aria-label': 'Drafts',
    })
  )
}
export function writingDrafts(a, m) {
  const { s } = a
  const keys = writing(s)
  const limit = m.limit ?? 12
  return stack(
    title('Drafts'),
    fine(
      'Unpublished posts and replies stay private. They can travel in a backup or a private update to your own devices. Photos stay out of drafts.',
    ),
    !keys.length && p('No unfinished posts or replies.'),
    keys.slice(0, limit).map((key) => {
      const reply = key.startsWith('reply.')
      const target = reply && replyTarget(a, key)
      const data = s.prefs.drafts.get(key)
      const conflict = draftChoices(latest(s, key)).length > 1
      const name = target && s.person(s.net.events.get(key.slice(6)).author).name
      return div(
        'draftChoice',
        strong(reply ? (target ? 'Reply to ' + name : 'Reply · Discussion unavailable') : 'Post'),
        data.topic && fine('#' + data.topic),
        data.place && fine(data.place),
        data.photo && fine('Add the photo again before posting.'),
        data.text &&
          (reply && !target
            ? h('p', { dir: 'auto', tabindex: 0 }, data.text)
            : h('p', { dir: 'auto' }, snippet(data.text, '', 240))),
        row(
          conflict
            ? btn('Review drafts', () => a.show('writingReview', { key }), 'secondary compact')
            : !reply
              ? btn(
                  'Continue post',
                  () => a.show('write', { key, resuming: true }),
                  'secondary compact',
                )
              : target
                ? btn('Continue reply', () => a.show('post', target), 'secondary compact')
                : btn('Copy text', () => copyText(data.text), 'secondary compact', 'Copy'),
          btn(
            'Discard draft',
            () => a.show('writingReview', { key, discard: true }),
            'text danger',
          ),
        ),
      )
    }),
    keys.length > limit &&
      btn(
        'Show more drafts',
        () => {
          m.limit = limit + 12
          a.renderModal(true)
        },
        'secondary',
      ),
  )
}

export function writingReview(a, m) {
  const { s } = a
  const { key } = m
  const rows = latest(s, key)
  const choices = draftChoices(rows)
  m.keep = () => m.busy || draftStamp(latest(s, key)) === draftStamp(rows)
  if (!s.prefs.drafts.has(key) || (!m.discard && choices.length < 2))
    return stack(
      title('Draft updated'),
      fine('These versions have changed.'),
      btn('Go back', () => a.back(), 'secondary'),
    )
  const keep = async (value) => {
    if (a.modal !== m || m.busy) return
    m.busy = true
    try {
      await save(s, key, value, rows, true)
      if (a.modal === m) {
        a.back()
        if (!value && a.modal?.kind === 'write') a.back()
        toast(value ? 'Version saved. Nothing was published.' : 'Draft discarded.')
      }
    } finally {
      m.busy = false
    }
  }
  return stack(
    title(m.discard ? 'Discard this draft?' : 'Choose a draft'),
    p(
      m.discard
        ? 'This removes the versions below on this device and the next time your devices sync.'
        : 'Choosing one version replaces the others. Nothing will be published.',
    ),
    choices.map(([slot, , data]) =>
      div(
        'draftChoice',
        strong(
          slot === s.slot
            ? 'This device'
            : slot === s.user
              ? 'Original device'
              : deviceName(s, slot),
        ),
        data
          ? [
              data.topic && fine('#' + data.topic),
              data.place && fine(data.place),
              data.photo && fine('Photo description · ' + (data.alt || 'No description')),
              h('p', { dir: 'auto', tabindex: 0 }, data.text || 'No text yet'),
            ]
          : fine('Published or discarded on this device. Check the discussion before posting.'),
        !m.discard &&
          btn(
            data ? 'Keep this version' : 'Leave the draft blank',
            () => keep(data),
            'secondary compact',
          ),
      ),
    ),
    m.discard && btn('Discard', () => keep(null), 'secondary danger', 'Trash2'),
    btn(m.discard ? 'Keep editing' : 'Decide later', () => a.back(), 'text', 'ArrowLeft'),
  )
}
