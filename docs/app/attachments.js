// SPDX-License-Identifier: AGPL-3.0-only
import {
  h,
  div,
  stack,
  row,
  p,
  btn,
  form,
  submit,
  area,
  input,
  fileButton,
  label,
  title,
  strong,
  warn,
  fine,
  errorText,
  download,
} from './dom.js'
import { decode } from '../protocol/fields.js'
import { deviceDelta, checkAudience } from '../protocol/audience.js'
import { maxVoiceMs } from '../protocol/mail.js'
import { recordingType, recordNote, privatePhoto } from './capture.js'
import { displayNames } from './conversations.js'
import { webText } from './web-links.js'

const isVoice = (data) => data.mode === 'voice'
const seconds = (ms) => Math.ceil(ms / 1000) + 's'
const nameOf = (data) => (isVoice(data) ? 'Voice note · ' + seconds(data.duration) : 'Photo')
export function messageSummary(data) {
  if (data.mode === 'message') return data.text
  if (data.mode === 'letter') return 'Letter · ' + data.subject
  return nameOf(data) + (data.text || data.alt ? ' · ' + (data.text || data.alt) : '')
}

// Use a local URL for the lifetime of this view only. Readers explicitly
// open media. A conversation preview never asks a decoder to handle it.
function player(data, signal) {
  const voice = isVoice(data)
  const bytes = decode(data.data)
  const url = URL.createObjectURL(new Blob([bytes], { type: data.mime }))
  const media = voice
    ? h('audio', { controls: true, preload: 'metadata', 'aria-label': 'Voice note' })
    : h('img', { alt: data.alt || 'Photo preview' })
  const box = div('messageMedia', media)
  const pause = () => {
    if (voice) media.pause()
  }
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) pause()
    },
    { signal },
  )
  signal.addEventListener(
    'abort',
    () => {
      pause()
      media.removeAttribute('src')
      if (voice) media.load()
      URL.revokeObjectURL(url)
    },
    { once: true },
  )
  media.addEventListener(
    'error',
    () => {
      if (signal.aborted) return
      box.replaceChildren(
        warn(
          voice
            ? 'Couldn’t play this voice note. Ask for a written version or try another browser.'
            : 'Couldn’t show this photo. Ask for a new copy.',
        ),
      )
    },
    { once: true },
  )
  media.src = url
  return box
}
export function attachmentLine(data, signal) {
  const voice = isVoice(data)
  const toggle = btn(
    voice ? 'Open voice note' : 'Show photo',
    () => {
      if (signal.aborted) return
      const file = voice ? 'voice-note.' + data.mime.split('/')[1] : 'photo.jpg'
      toggle.replaceWith(
        player(data, signal),
        h(
          'details',
          null,
          h('summary', null, 'Save a copy'),
          fine('A downloaded copy is outside this conversation and no longer encrypted.'),
          btn(
            'Download copy',
            () => download(file, decode(data.data), data.mime),
            'text',
            'Download',
          ),
        ),
      )
    },
    'secondary compact',
    voice ? 'AudioLines' : 'Image',
  )
  return div(
    'privateMedia',
    fine(voice ? seconds(data.duration) + ' · Voice note' : data.alt),
    toggle,
    data.text && p(webText(data.text)),
  )
}
function recorder(a, m, signal) {
  if (!recordingType())
    return warn(
      'Voice recording isn’t available here. Use a current browser over HTTPS or write a message.',
    )
  const panel = div('recorder stack')
  const idle = (issue) => {
    const start = btn(
      'Start recording',
      async () => {
        if (signal.aborted || a.modal !== m) return
        if (a.calls.current) return idle('Finish the call first.')
        if (document.hidden) return idle('Keep this page open to record.')
        const capture = new AbortController()
        const cancel = () => capture.abort()
        const status = h('span', { role: 'status' }, 'Waiting for microphone permission…')
        const cancelButton = btn('Cancel recording', cancel, 'text danger')
        panel.replaceChildren(status, cancelButton)
        const visibility = () => {
          if (document.hidden) cancel()
        }
        const unsubscribe = a.calls.subscribe(() => {
          if (a.calls.current && !a.calls.incoming) cancel()
        })
        signal.addEventListener('abort', cancel, { once: true })
        addEventListener('pagehide', cancel, { signal: capture.signal })
        document.addEventListener('visibilitychange', visibility, { signal: capture.signal })
        // A browser may leave the permission promise pending indefinitely.
        // Let the user return to the idle state immediately when cancelling.
        const reset = () => {
          unsubscribe()
          signal.removeEventListener('abort', cancel)
          if (!signal.aborted) idle('Recording cancelled. Nothing was sent.')
        }
        capture.signal.addEventListener('abort', reset, { once: true })
        const time = h('b', { role: 'timer' }, '0s / ' + seconds(maxVoiceMs))
        try {
          const { media, stoppedEarly } = await recordNote(
            capture.signal,
            (finish) => {
              status.textContent = 'Recording'
              panel.replaceChildren(
                row(status, time),
                btn('Stop recording', finish, 'primary', 'MicOff'),
                cancelButton,
              )
            },
            (ms) => {
              time.textContent = Math.floor(ms / 1000) + 's / ' + seconds(maxVoiceMs)
            },
          )
          if (signal.aborted || capture.signal.aborted) return
          m.media = media
          m.early = stoppedEarly
          a.renderModal()
        } catch (error) {
          if (!signal.aborted && !capture.signal.aborted)
            idle(
              error.name === 'NotAllowedError' || error.name === 'NotFoundError'
                ? 'Microphone unavailable. Check browser permissions or write a message.'
                : errorText(error),
            )
        } finally {
          unsubscribe()
          signal.removeEventListener('abort', cancel)
          capture.signal.removeEventListener('abort', reset)
          cancel()
        }
      },
      'primary',
      'Mic',
    )
    panel.replaceChildren(
      ...(issue ? [warn(issue)] : []),
      start,
      fine(
        'Up to ' + seconds(maxVoiceMs) + '. Stay on this screen. You can listen before sending.',
      ),
    )
  }
  idle()
  return panel
}
function picker(a, m, signal) {
  return stack(
    fileButton('Choose a photo', 'image/jpeg,image/webp,image/png', async (file) => {
      const media = await privatePhoto(file)
      if (signal.aborted || a.modal !== m) return
      m.media = media
      a.renderModal()
    }),
    fine(
      'JPEG, PNG or WebP under 10 MB. Your browser resizes it and leaves out the original file information.',
    ),
  )
}

export function attachment(a, m, signal) {
  const { s } = a
  const { chat, members, media } = m
  const voice = m.type === 'voice'
  const heading = title(voice ? 'Voice note' : 'Share a photo')
  m.dispose = () => {
    delete m.media
    delete m.caption
    delete m.alt
  }
  if (!s.canChat(members)) {
    m.dispose()
    return stack(heading, warn('This conversation is unavailable. Nothing was sent.'))
  }
  const view = deviceDelta(s.net, members, m.reviewed)
  m.keep = () => {
    if (!s.canChat(members)) return false
    try {
      checkAudience(s.net, members, view.slots)
      return true
    } catch {
      return false
    }
  }
  const to = div(
    'mediaAudience',
    strong('To '),
    displayNames(
      s,
      members.filter((id) => id !== s.user),
    ),
  )
  if (view.added.length || view.removed.length)
    return stack(
      heading,
      to,
      warn('The receiving devices changed. Review the list before continuing.'),
      btn(
        'Review devices',
        () => a.show('audience', { chat: m, attachment: true }),
        'primary',
        'ShieldCheck',
      ),
    )
  const reply = chat.draft.reply && !chat.draft.text.trim() && !chat.draft.subject.trim()
  const startOver = () => {
    if (m.sending) return
    m.dispose()
    a.renderModal()
  }
  const send = async (formData) => {
    if (m.sending || signal.aborted || a.modal !== m || !media) return
    const data = { ...media, text: formData.get('caption').trim() }
    if (!voice) {
      data.alt = formData.get('alt').trim()
      if (!data.alt) throw Error('Please describe the photo first.')
    }
    if (reply) data.reply = chat.draft.reply
    if (members.length > 2 && chat.draft.group) data.group = chat.draft.group
    m.sending = true
    try {
      await s.mail(members, data, view.slots)
      chat.reviewed = view.slots
      chat.scrollToEnd = true
      if (reply && a.modal === m && !chat.stale()) {
        chat.change('reply', null)
        chat.replyHint = ''
      }
      if (a.modal === m) a.back()
    } finally {
      m.sending = false
    }
  }
  return stack(
    heading,
    to,
    reply && fine('Replying to ' + (chat.replyHint || 'an earlier entry')),
    media
      ? form(
          send,
          voice && fine('Listen back · ' + seconds(media.duration)),
          m.early &&
            warn('The note reached the size limit early. Check the ending before sending.'),
          player(media, signal),
          !voice &&
            label(
              'Image description',
              input('alt', 'Describe what’s in the photo', {
                value: m.alt,
                required: true,
                maxlength: 200,
                oninput: (e) => {
                  m.alt = e.target.value
                },
              }),
            ),
          label(
            voice ? 'Transcript or note (optional)' : 'Caption (optional)',
            area('caption', '', {
              rows: 2,
              value: m.caption,
              maxlength: 2000,
              oninput: (e) => {
                m.caption = e.target.value
              },
            }),
          ),
          div(
            'sendLine',
            btn(voice ? 'Record again' : 'Change photo', startOver, 'text'),
            submit(voice ? 'Send voice note' : 'Send photo', 'Send'),
          ),
        )
      : voice
        ? recorder(a, m, signal)
        : picker(a, m, signal),
    fine(
      'Encrypted for this conversation. Leaving discards unsent media. Your text draft stays separate.',
    ),
  )
}
