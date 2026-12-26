// SPDX-License-Identifier: AGPL-3.0-only
import { contentChannel } from '../protocol/content-channel.js'
import { endpoint, permitted } from '../protocol/live.js'
import { available, checkPhoto } from './public-photos.js'
import { usage } from './storage.js'

const prefix = 'data:image/jpeg;base64,'
const cacheLimit = 2 * 1024 * 1024

// Ask only the author of an already shared public post. A copy on a
// friend's device is never a source of files for someone else.
export function photoTransfer(s, pc, slot, current) {
  function allowed() {
    return (
      current() && !s.closed && !s.locking && !s.frozen && s.browser && permitted(s.net, s.me, slot)
    )
  }
  const peer = () => endpoint(s.net, slot)?.owner
  function visible(key, author, reader) {
    const pause = s.shared.paused.get(key)
    return (
      s.net.events.get(key)?.author === author &&
      available(s.net, s.user, key) &&
      (!pause || pause.until <= Date.now() || pause.readers.includes(reader))
    )
  }
  const channel = contentChannel(pc, {
    allowed,
    provide(key) {
      return s.serialize(async () => {
        await s.readDevice()
        if (allowed() && visible(key, s.user, peer()))
          return s.prefs.photoFiles.get(key)?.slice(prefix.length)
      })
    },
    async receive(key, data) {
      const image = prefix + data
      if (!visible(key, peer(), s.user)) return
      await checkPhoto(s.net, key, image)
      await s.serialize(async () => {
        await s.readDevice()
        if (
          !allowed() ||
          !visible(key, peer(), s.user) ||
          s.prefs.photoFiles.has(key) ||
          usage(s).near
        )
          return
        const files = new Map(s.prefs.photoFiles)
        let remaining = cacheLimit - image.length
        for (const [id, value] of [...files].reverse()) {
          if (s.net.events.get(id)?.author === s.user) continue
          if (value.length > remaining) files.delete(id)
          else remaining -= value.length
        }
        files.set(key, image)
        await s.persist(s.net, { ...s.prefs, photoFiles: files })
      })
    },
  })
  const asked = new Set()
  function canRequest(key) {
    return (
      allowed() &&
      peer() !== s.user &&
      !s.prefs.hidden.has(key) &&
      !s.prefs.muted.has(peer()) &&
      !s.prefs.photoFiles.has(key) &&
      visible(key, peer(), s.user) &&
      !usage(s).near &&
      !asked.has(key) &&
      asked.size < 8
    )
  }
  function request(key) {
    if (!canRequest(key)) return
    asked.add(key)
    channel.request(key)
  }
  let last
  function refresh() {
    if (!allowed() || last === s.net.tip || usage(s).near) return
    last = s.net.tip
    const author = peer()
    if (author === s.user) return
    const posts = s.shared.photoPosts.get(author) ?? []
    let recent = 0
    for (let i = posts.length - 1; i >= 0 && recent < 4; i--) {
      const key = posts[i]
      if (!visible(key, author, s.user)) continue
      recent++
      request(key)
    }
  }
  return { refresh, request, canRequest, accept: channel.accept, close: channel.close }
}
