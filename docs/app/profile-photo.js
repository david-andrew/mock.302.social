// SPDX-License-Identifier: AGPL-3.0-only
import { savePortrait, removePortrait } from './visibility.js'
import { audienceLabel, picker } from './privacy.js'
import { portrait } from './capture.js'
import { traced } from './diagnostics.js'
import { h, stack, title, p, fine, btn, form, face, fileButton, submit, div, toast } from './dom.js'

export const photoButton = (a, style = 'secondary') =>
  btn(
    a.s.shared.portraits.has(a.me) ? 'Change photo' : 'Add a photo',
    () => a.show('profilePhoto'),
    style,
    'Image',
  )

export function profilePhoto(a, m, signal) {
  const { s } = a
  const current = s.shared.portraits.get(a.me)
  const status = h('small', { role: 'status', hidden: true }, 'Preparing photo…')
  const choose = fileButton(
    current || m.image ? 'Choose another photo' : 'Choose a photo',
    'image/*',
    async (file) => {
      status.hidden = false
      try {
        const image = await traced('photo', () => portrait(file))
        if (signal.aborted) return
        m.image = image
        m.replaces = current?.id
        a.renderModal()
      } finally {
        status.hidden = true
      }
    },
    'Image',
  )
  const preview = div('portraitPreview', face(s, a.me, 144, undefined, m.image ?? current?.image))
  if (m.image) {
    const audience = picker(a, {
      caption: 'Who can see your photo?',
      hint: 'Anyone who can see your profile can see this photo.',
      rule: m.rule ?? current?.access?.rule ?? (current ? 'public' : undefined),
      previousSlots: current?.access?.record.box.keys.map((k) => k.slot),
      changed: (rule) => (m.rule = rule),
    })
    return stack(
      title('Profile photo'),
      preview,
      form(
        async () => {
          await savePortrait(s, m.replaces, m.image, audience.get())
          if (a.modal !== m) return
          a.back()
          toast('Photo saved.')
        },
        audience.field,
        fine('People can keep a copy, even if you change or remove it later.'),
        submit('Save photo', 'Check', 'primary', 'Saving…'),
      ),
      choose,
      status,
    )
  }
  return stack(
    title('Profile photo'),
    preview,
    current
      ? audienceLabel(a, { ...current, author: a.me })
      : p(
          'It appears next to your name on posts and messages. Until then, people see your initial.',
        ),
    choose,
    status,
    current && [
      btn(
        'Change audience',
        () => a.show('changeAudience', { id: current.id }),
        'secondary',
        'Users',
      ),
      fine('People who already received this photo can keep a copy.'),
      btn(
        'Remove photo',
        async () => {
          await removePortrait(s, current.id)
          if (a.modal !== m) return
          a.back()
          toast('Photo removed.')
        },
        'text danger',
        'Trash2',
      ),
    ],
  )
}

// Keep the signup form (including a password-manager fill) intact while cropping.
export function signupPhoto() {
  const preview = div('portraitPreview')
  const status = h('small', { role: 'status' })
  let image,
    preparing = false
  const remove = btn(
    'Remove photo',
    () => {
      image = undefined
      preview.replaceChildren()
      selected.hidden = true
      choose.hidden = false
      choose.querySelector('input').focus()
    },
    'text',
  )
  const selected = stack(
    preview,
    fine(
      'Public photo. People can keep a copy. For more privacy options, add it later in Edit profile.',
    ),
    remove,
  )
  selected.hidden = true
  const choose = fileButton(
    'Choose a photo',
    'image/*',
    async (file) => {
      preparing = true
      status.textContent = 'Preparing photo…'
      try {
        image = await traced('photo', () => portrait(file))
        preview.replaceChildren(
          h('img', { src: image, width: 80, height: 80, alt: 'Profile photo preview' }),
        )
        choose.hidden = true
        selected.hidden = false
        remove.focus()
      } finally {
        preparing = false
        status.textContent = ''
      }
    },
    'Image',
  )
  return {
    field: h('details', {}, h('summary', {}, 'Add a photo (optional)'), choose, status, selected),
    get() {
      if (preparing) throw Error('Wait for your photo to finish loading.')
      return image
    },
  }
}
