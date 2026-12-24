// SPDX-License-Identifier: AGPL-3.0-only
import { membership, requireCaregiver, addPhoto, removePhoto } from './pet-photos.js'
import { photo } from './capture.js'
import { traced } from './diagnostics.js'
import { pausedFiles } from './service-status.js'
import {
  h,
  div,
  stack,
  sub,
  p,
  fine,
  btn,
  form,
  input,
  label,
  fileButton,
  submit,
  toast,
  note,
  warn,
} from './dom.js'

// A profile book is shared across private preference changes. Always filter
// against the current view again, including the thumbnail on a profile row.
const allowed = new WeakMap()
function visible(a, post) {
  const { v } = a
  if (!allowed.has(v)) allowed.set(v, new Set(v.posts))
  return allowed.get(v).has(post) && v.linked(post.author) && !v.pause(post.author)
}
const images = (a, card) => [...card.photos.values()].filter(({ post }) => visible(a, post))
export function cover(a, card) {
  for (const { post } of card.photos.values()) {
    if (visible(a, post))
      return h('img', { class: 'petCover', src: post.body.image, loading: 'lazy', alt: '' })
  }
}

function grid(a, m, items, choose, selecting = false) {
  const size = 6
  const page = Math.min(m.page ?? 0, Math.floor((items.length - 1) / size))
  const move = (step) => {
    m.page = page + step
    a.renderModal()
  }
  return div(
    'petAlbum',
    div(
      'petGrid',
      items.slice(page * size, (page + 1) * size).map((post) => {
        const description = post.body.alt || post.body.text.slice(0, 100)
        const name = (selecting ? 'Choose photo' : 'Open photo') + ' · ' + description
        return btn(
          h('img', { src: post.body.image, alt: description, loading: 'lazy' }),
          () => choose(post),
          'petPicture',
          null,
          { 'aria-label': name },
        )
      }),
    ),
    items.length > size &&
      div(
        'row wrapRow',
        btn('Previous', () => move(-1), 'text', null, { disabled: page === 0 }),
        fine('Page ' + (page + 1) + ' of ' + Math.ceil(items.length / size)),
        btn('Next', () => move(1), 'text', null, { disabled: (page + 1) * size >= items.length }),
      ),
  )
}

export function album(a, m, card) {
  const items = images(a, card)
  const member = membership(card, a.me)
  const open = (extra) => a.show('petPhoto', { id: card.id, name: card.name, member, ...extra })
  return [
    items.length > 0 &&
      grid(
        a,
        m,
        items.map(({ post }) => post),
        (post) => open({ post: post.id, entry: card.photos.get(post.id).id }),
      ),
    member &&
      !a.s.frozen &&
      btn('Add a photo', () => open(), items.length ? 'text' : 'secondary', 'Image'),
  ]
}

function preview(post) {
  return h('img', {
    class: 'petPreview',
    src: post.body.image,
    alt: post.body.alt || post.body.text.slice(0, 100),
  })
}
function showPhoto(a, m, signal, card) {
  const item = card.photos.get(m.post)
  if (!item || item.id !== m.entry || !visible(a, item.post))
    return note('This photo is no longer available.')
  const { post } = item
  return stack(
    preview(post),
    p(post.body.text),
    fine('Posted by ' + (post.author === a.me ? 'you' : a.s.person(post.author).name)),
    btn('Open post', () => a.show('post', { id: post.id }), 'secondary', 'MessageCircle'),
    !a.s.frozen &&
      [post.author, card.owner].includes(a.me) &&
      h(
        'details',
        { class: 'localSetup' },
        h('summary', null, 'Remove from pet…'),
        p(
          'This removes the photo from ' +
            card.name +
            ' on every profile that lists them. The public post stays.',
        ),
        btn(
          'Remove from pet',
          async () => {
            m.busy = true
            try {
              await a.s.send(async () => {
                const body = await removePhoto(a.s.net, a.me, m.id, post.id, m.entry)
                signal.throwIfAborted()
                return body
              })
              if (a.modal === m) {
                a.back()
                toast('Photo removed from ' + card.name + '. The post stays public.')
              }
            } finally {
              m.busy = false
            }
          },
          'text danger',
          'Trash2',
        ),
      ),
  )
}

function pick(a, m, signal, card) {
  const choices = a.v.profilePosts(a.me).filter((p) => p.body.image && !card.photos.has(p.id))
  const pending = fine('Preparing photo…')
  pending.hidden = true
  const choose = (fields) => {
    if (signal.aborted || a.modal !== m) return
    Object.assign(m, fields)
    a.renderModal()
  }
  return stack(
    pausedFiles(a.s)
      ? note(
          'New photo uploads are paused. ',
          btn('Service status', () => a.show('serviceStatus'), 'text'),
        )
      : fileButton('Choose a photo', 'image/jpeg,image/png,image/webp', async (file) => {
          pending.hidden = false
          m.busy = true
          try {
            const image = await traced('photo', () => photo(file))
            const existing = a.v.profilePosts(a.me).find((item) => item.body.image === image)
            if (existing)
              return choose({
                post: existing.id,
                expected: card.removals.get(existing.id),
                matched: true,
              })
            choose({ image })
          } finally {
            pending.hidden = true
            m.busy = false
          }
        }),
    pending,
    choices.length > 0 && [
      sub('Or choose from your posts'),
      grid(
        a,
        m,
        choices,
        (post) => choose({ post: post.id, expected: card.removals.get(post.id) }),
        true,
      ),
    ],
  )
}

export function photoPanel(a, m, signal, card) {
  if (card?.kind !== 'pet') return note('This pet is no longer listed.')
  if (m.entry) return showPhoto(a, m, signal, card)
  const { s } = a
  if (s.frozen || !m.member || m.member !== membership(card, a.me))
    return note('Check your access to this pet before adding photos.')
  if (!m.image && !m.post) return pick(a, m, signal, card)
  const post = m.post && a.v.profilePosts(a.me).find((p) => p.id === m.post && p.body.image)
  if (m.post && (!post || card.photos.has(m.post)))
    return note(
      card.photos.has(m.post) ? 'This photo is already here.' : 'This post is no longer available.',
    )
  const reset = () => {
    if (m.busy) return
    delete m.image
    delete m.post
    delete m.expected
    delete m.caption
    delete m.alt
    delete m.posted
    delete m.matched
    a.renderModal()
  }
  const submitPhoto = async (d) => {
    if (m.busy) return
    if ((m.image && pausedFiles(s)) || ['chat', 'safety'].includes(s.serviceAccess?.service?.level))
      return a.show('serviceStatus')
    m.busy = true
    const uploading = !!m.image
    try {
      if (m.image) {
        const published = await s.send(async () => {
          const refreshed = await requireCaregiver(s.net, a.me, card.id, m.member)
          signal.throwIfAborted()
          // Refresh runs inside the serialized send. A previous attempt may
          // have lost its receipt, or another device may have just posted it.
          const old = a.v.profilePosts(a.me).find((item) => item.body.image === m.image)
          if (old) {
            m.post = old.id
            m.expected = refreshed.removals.get(old.id)
            m.matched = true
            delete m.image
            throw Error('You already posted this photo.')
          }
          if (pausedFiles(s)) throw Error('New photo uploads are paused. Check Service status.')
          return {
            type: 'post',
            text: d.get('caption').trim() || card.name,
            topic: 'Pets',
            place: '',
            image: m.image,
            alt: d.get('alt').trim(),
          }
        })
        // A post and a card reference are independent signed records. After
        // publishing, a retry can only use the existing post, never upload it again.
        m.post = published.id
        m.posted = true
        delete m.image
      }
      await s.send(async () => {
        const body = await addPhoto(s.net, a.me, card.id, m.member, m.post, m.expected)
        signal.throwIfAborted()
        return body
      })
      if (a.modal === m) {
        const parent = a.modals.at(-2)
        if (parent?.kind === 'bondCard') parent.page = 0
        a.back()
        toast(
          s.browser && !s.prefs.live && !s.demo
            ? 'Saved here. Share an update to show others.'
            : 'Photo added to ' + card.name + '.',
        )
      }
    } catch (error) {
      if (uploading && (m.posted || m.matched) && a.modal === m) {
        a.renderModal()
        return
      }
      throw error
    } finally {
      m.busy = false
    }
  }
  return stack(
    m.posted && warn('The photo was posted. Add it here to finish.'),
    m.matched && note('You already posted this photo. You can use that post.'),
    post ? preview(post) : h('img', { class: 'petPreview', src: m.image, alt: 'Selected photo' }),
    post && p(post.body.text),
    form(
      submitPhoto,
      post
        ? fine(
            'This adds your public post to ' +
              card.name +
              ' on every caregiver’s profile. It won’t post again.',
          )
        : [
            label(
              'Caption (optional)',
              input('caption', card.name, {
                maxlength: 4000,
                value: m.caption ?? '',
                oninput: (e) => (m.caption = e.target.value),
              }),
            ),
            h(
              'details',
              { class: 'localSetup' },
              h('summary', null, 'Add an image description'),
              label(
                'For people who can’t see the photo',
                input('alt', 'Describe the photo', {
                  maxlength: 200,
                  value: m.alt ?? '',
                  oninput: (e) => (m.alt = e.target.value),
                }),
              ),
            ),
            fine(
              'This creates a public post and adds it to ' +
                card.name +
                ' on every caregiver’s profile. People can keep copies.',
            ),
          ],
      submit(
        post ? 'Add to ' + card.name : 'Post publicly and add photo',
        'Image',
        'primary',
        'Saving…',
      ),
    ),
    btn('Choose another photo', reset, 'text'),
  )
}
