// SPDX-License-Identifier: AGPL-3.0-only
import { savePortrait, removePortrait } from './visibility.js'
import { audienceLabel, picker } from './privacy.js'
import { portrait } from './capture.js'
import { openCrop, cropEditor } from './portrait-crop.js'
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
  const load = async (file) => {
    if (!status.hidden) return
    status.hidden = false
    try {
      const crop = await traced('photo', () => openCrop(file))
      if (signal.aborted) return crop.bitmap.close()
      m.dispose?.()
      m.crop = crop
      m.dispose = () => crop.bitmap.close()
      m.replaces = current?.id
      a.renderModal()
    } finally {
      status.hidden = true
    }
  }
  const choose = fileButton(
    current || m.crop ? 'Choose another photo' : 'Choose a photo',
    'image/*',
    load,
    'Image',
  )
  if (m.crop) {
    const audience = picker(a, {
      caption: 'Who can see your photo?',
      hint: '',
      rule: m.rule ?? current?.access?.rule ?? (current ? 'public' : undefined),
      previousSlots: current?.access?.record.box.keys.map((k) => k.slot),
      changed: (rule) => (m.rule = rule),
    })
    return stack(
      title('Profile photo'),
      form(
        async () => {
          if (!status.hidden) throw Error('Wait for your photo to finish loading.')
          await savePortrait(s, m.replaces, portrait(m.crop), audience.get())
          if (a.modal !== m) return
          a.back()
          toast('Photo saved.')
        },
        cropEditor(m.crop),
        audience.field,
        fine('Anyone who sees this photo can keep a copy.'),
        submit('Save photo', 'Check', 'primary', 'Saving…'),
        choose,
        status,
      ),
    )
  }
  return stack(
    title('Profile photo'),
    div('portraitPreview', face(s, a.me, 144, undefined, current?.image)),
    current
      ? audienceLabel(a, { ...current, author: a.me })
      : p(
          'It appears next to your name on posts and messages. Until then, people see your initial.',
        ),
    current && btn('Adjust crop', () => load(current.image), 'secondary'),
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
export function signupPhoto(signal) {
  const preview = div('')
  const status = h('small', { role: 'status' })
  let crop,
    preparing = false
  signal.addEventListener('abort', () => crop?.bitmap.close(), { once: true })
  const remove = btn(
    'Remove photo',
    () => {
      crop?.bitmap.close()
      crop = undefined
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
        const next = await traced('photo', () => openCrop(file))
        if (signal.aborted) return next.bitmap.close()
        crop = next
        preview.replaceChildren(cropEditor(crop))
        choose.hidden = true
        selected.hidden = false
        preview.querySelector('canvas').focus({ preventScroll: true })
        preview.scrollIntoView({ block: 'nearest' })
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
      return crop && portrait(crop)
    },
  }
}
