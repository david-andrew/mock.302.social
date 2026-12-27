// SPDX-License-Identifier: AGPL-3.0-only
import { pausedFiles } from './service-status.js'
import { manualDelivery } from './conversations.js'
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
  toast,
  errorText,
  download,
} from './dom.js'
import { decode } from '../protocol/fields.js'
import { deviceDelta, checkAudience } from '../protocol/audience.js'
import { maxVoiceMs } from '../protocol/mail.js'
import { MediaUnavailable } from '../protocol/relay-access.js'
import { size } from './storage.js'
import { recordingType, recordNote, privatePhoto } from './capture.js'
import { displayNames } from './conversations.js'
import { webText } from './web-links.js'

const isVoice = (data) => data.mode === 'voice'
const seconds = (ms) => Math.ceil(ms / 1000) + 's'
const duration = (days) => days + (days === 1 ? ' day' : ' days')
const nameOf = (data) => (isVoice(data) ? 'Voice note · ' + seconds(data.duration) : 'Photo')
export function messageSummary(data) {
  if (data.mode === 'message') return data.text
  if (data.mode === 'letter') return 'Letter · ' + data.subject
  return nameOf(data) + (data.text || data.alt ? ' · ' + (data.text || data.alt) : '')
}

// Use local URLs only for the lifetime of the open conversation. An inbox
// preview or search result never decodes a picture or starts a download.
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
export function attachmentLine(a, chat, event, data, signal) {
  const voice = isVoice(data)
  const opened = (content) => {
    const file = voice ? 'voice-note.' + data.mime.split('/')[1] : 'photo.jpg'
    const media = player(content, signal)
    return [
      voice
        ? media
        : btn(
            media,
            () => {
              if (!signal.aborted && a.modal === chat && a.s.canChat(chat.members))
                a.show('photoViewer', { event, temporary: data.file ? content : undefined })
            },
            'enlargePhoto',
            null,
            { 'aria-label': 'Enlarge photo', title: 'Enlarge photo' },
          ),
      h(
        'details',
        null,
        h('summary', null, 'Save a copy'),
        fine('A downloaded copy is outside this conversation and no longer encrypted.'),
        btn(
          'Download copy',
          () => download(file, decode(content.data), data.mime),
          'text',
          'Download',
        ),
      ),
    ]
  }
  const status = h('small', { role: 'status' })
  const cached = data.file ? chat.loadedFiles?.get(event.id) : data
  const automatic = a.s.prefs.transport.get('chatMedia') !== false && !a.v.pause(event.author)
  const show = cached && (automatic || chat.openMedia.has(event.id))
  const toggle = btn(
    voice ? 'Open voice note' : 'Show photo',
    async () => {
      const current = () => !signal.aborted && a.modal === chat && a.s.canChat(chat.members)
      if (!current()) return
      let content = cached
      if (!content) {
        status.textContent = 'Loading…'
        try {
          content = await a.s.openFile(event, signal)
        } catch (error) {
          if (current())
            status.textContent =
              error instanceof MediaUnavailable
                ? 'File unavailable. It may have expired. You can ask for a new copy.'
                : 'Couldn’t open this file. Check the original service and try again.'
          return
        }
        if (!current()) return
        // Retain a few recent files across chat repaints and zoom.
        const files = (chat.loadedFiles ??= new Map())
        if (files.size >= 4) files.delete(files.keys().next().value)
        files.set(event.id, content)
        status.textContent = ''
      }
      chat.openMedia.add(event.id)
      toggle.replaceWith(...opened(content))
    },
    'secondary compact',
    voice ? 'AudioLines' : 'Image',
  )
  // A separate temporary file discloses its request to the group host.
  // Only opted-in readers fetch it as it comes into view, never from search.
  if (!cached && automatic && a.s.restricted && a.s.prefs.transport.get('chatDownloads') === true) {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || signal.aborted) return
      observer.disconnect()
      toggle.click()
    })
    observer.observe(toggle)
    signal.addEventListener('abort', () => observer.disconnect(), { once: true })
  }
  return div(
    'privateMedia',
    voice
      ? fine(seconds(data.duration) + ' · Voice note')
      : (!show || data.alt !== 'Photo') && fine(data.alt),
    data.file && fine(size(data.file.bytes) + ' · Shared for up to ' + duration(data.file.days)),
    show
      ? opened(cached)
      : data.file && !a.s.restricted
        ? fine('Open this conversation on its original service to load the file.')
        : [toggle, data.file && fine('Your service sees when you open it.')],
    data.file && status,
    data.text && p(webText(data.text)),
  )
}

// Reopen from the signed record on entry. The previous view's blob URL has
// been released, and a change in the current link graph can close this view.
export function photoViewer(a, m, signal) {
  const { s } = a
  m.dispose = () => {
    delete m.temporary
  }
  const record = s.net.events.get(m.event.id)
  const available = () =>
    record?.body.type === 'mail' &&
    s.canChat(record.body.members) &&
    !s.net.archived.has(record.id) &&
    !s.net.withdrawn.has(record.id)
  if (!available()) {
    m.dispose()
    return stack(title('Photo'), warn('Messages are unavailable.'))
  }
  m.keep = available
  const body = div('photoViewer', fine('Opening photo…'))
  void s
    .openMessage(record)
    .then((data) => {
      if (signal.aborted || a.modal !== m || !available()) return
      if (data.mode !== 'photo') throw Error('Photo unavailable.')
      const photo = player(data.file ? m.temporary : data, signal)
      const zoom = btn(
        'Zoom in',
        () => {
          const enlarged = photo.classList.toggle('zoomed')
          zoom.textContent = enlarged ? 'Fit to screen' : 'Zoom in'
          zoom.setAttribute('aria-pressed', String(enlarged))
          photo.scrollTo(0, 0)
        },
        'secondary compact',
        null,
        { 'aria-pressed': 'false' },
      )
      photo.tabIndex = 0
      photo.setAttribute('role', 'region')
      photo.setAttribute('aria-label', 'Photo')
      body.replaceChildren(
        photo,
        row(
          zoom,
          btn('Back to conversation', () => a.back(), 'text'),
        ),
        p(data.alt),
      )
      if (data.text) body.append(p(webText(data.text)))
    })
    .catch(() => {
      if (!signal.aborted) body.replaceChildren(warn('This photo is unavailable.'))
    })
  return stack(title('Photo'), body)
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
  const prepare = async (file) => {
    const media = await privatePhoto(file)
    if (signal.aborted || a.modal !== m || !a.s.canChat(m.members)) return
    delete m.incoming
    m.media = media
    a.renderModal()
  }
  if (m.incoming) {
    void prepare(m.incoming).catch((error) => {
      if (signal.aborted || a.modal !== m) return
      delete m.incoming
      a.renderModal()
      toast(
        error.name === 'InvalidStateError'
          ? 'Couldn’t open that picture. Try another file.'
          : errorText(error),
        true,
      )
    })
    return h('p', { role: 'status' }, 'Preparing your preview…')
  }
  return stack(
    fileButton('Choose a photo', 'image/jpeg,image/webp,image/png', prepare),
    fine(
      'JPEG, PNG or WebP under 10 MB. Your browser resizes it and leaves out the original file information.',
    ),
  )
}

function fileOptions(m) {
  const { policy, media } = m
  if (!policy) return null
  const bytes = Math.floor((media.data.length * 3) / 4)
  const option = (value, label, detail) =>
    h(
      'label',
      { class: 'consent' },
      h('input', {
        type: 'radio',
        name: 'keepFile',
        value,
        checked: m.storage === value,
        required: true,
        onchange: () => {
          m.storage = value
        },
      }),
      div('', strong(label), fine(detail)),
    )
  return stack(
    h(
      'fieldset',
      { class: 'fileOptions' },
      h('legend', null, 'File storage'),
      option(
        'service',
        'Load on request · up to ' + duration(policy.days),
        size(bytes) + ' on this service. The text stays in chat.',
      ),
      option(
        'inline',
        'Keep with chat history',
        'Adds about ' + size(Math.ceil((media.data.length * 4) / 3)) + ' to each copy and backup.',
      ),
    ),
    policy.byteLimit - policy.bytes < bytes + 16
      ? warn('This service reported too little file space. You can still send text.')
      : policy.bytes >= 0.8 * policy.byteLimit && fine('Shared file space is at least 80% full.'),
  )
}

export function attachment(a, m, signal) {
  const { s } = a
  const { chat, members, media } = m
  const voice = m.type === 'voice'
  const heading = title(voice ? 'Voice note' : 'Share a photo')
  m.dispose = () => {
    delete m.incoming
    delete m.media
    delete m.caption
    delete m.alt
    delete m.policy
    delete m.storage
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
  if (media && !m.storage) {
    m.policy = s.fileStorage
    m.storage = m.policy ? 'service' : 'inline'
  }
  const startOver = () => {
    if (m.sending) return
    m.dispose()
    a.renderModal()
  }
  const send = async (formData) => {
    if (m.sending || signal.aborted || a.modal !== m || !media) return
    if (pausedFiles(s)) return a.show('serviceStatus')
    const data = { ...media, text: formData.get('caption').trim() }
    if (!voice) {
      data.alt = formData.get('alt').trim()
      if (!data.alt) throw Error('Please describe the photo first.')
    }
    if (reply) data.reply = chat.draft.reply
    if (members.length > 2 && chat.draft.group) data.group = chat.draft.group
    m.sending = true
    try {
      if (m.policy && formData.get('keepFile') !== m.storage)
        throw Error('Choose how to keep this file.')
      if (m.storage === 'service') await s.sendFile(members, data, view.slots, m.policy.days)
      else await s.mail(members, data, view.slots)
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
          fileOptions(m),
          manualDelivery(s) && fine('This stays on your device until you share it from the chat.'),
          div(
            'sendLine',
            btn(voice ? 'Record again' : 'Change photo', startOver, 'text'),
            manualDelivery(s)
              ? submit('Save to chat', 'MessageCircle')
              : submit(voice ? 'Send voice note' : 'Send photo', 'Send'),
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
