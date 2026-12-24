// SPDX-License-Identifier: AGPL-3.0-only
// A report travels over its own temporary data channel. This module has no
// reference to a signed-in session, profile keys, DOM controls or a graph.
import { diagnosticViewer, diagnosticSource, freshNonce } from '../protocol/live.js'
import { listenDiagnostics, sendDiagnostics } from '../protocol/rendezvous.js'
import { id } from '../protocol/fields.js'
import { cleanReport, currentTrace, subscribeTrace, mayShare } from './diagnostics.js'
import { service, stun } from './live.js'

const prefix = '#diagnostics='
export const viewerLink = (address) =>
  new URL(
    './' + prefix + [address.v, address.key, address.box, address.until].join('.'),
    location.href,
  ).href
export function readViewer(fragment) {
  if (!fragment.startsWith(prefix)) return
  const [v, key, box, time, ...extra] = fragment.slice(prefix.length).split('.')
  if (v !== '1' || !id(key) || !id(box) || !/^\d{13}$/.test(time) || extra.length)
    throw Error('Use the whole link from the troubleshooting viewer.')
  return { v: 1, key, box, until: Number(time) }
}
export { diagnosticViewer, diagnosticSource }
export function checkCode(address) {
  return address.key.slice(0, 5) + ' ' + address.key.slice(5, 10)
}
const maxBytes = 16000

// Only the address the user approved can receive. The viewer accepts one
// reporting tab at a time. A random stream marker survives a page reload
// for this session only. It cannot sign, decrypt or name a user.
export function diagnosticPipe(route, { ice, marker, status, receive }) {
  const sending = route.sending
  let closed = false,
    listener,
    connection,
    retry,
    delay = 1000,
    flushTimer,
    owner
  const key = freshNonce()
  const valid = () => !closed && route.valid() && (!sending || mayShare())
  const expiry = setTimeout(close, Math.max(0, route.address.until - Date.now()))
  function detach() {
    const c = connection
    connection = null
    if (!c) return
    c.channel.onmessage =
      c.channel.onclose =
      c.channel.onerror =
      c.pc.onconnectionstatechange =
        null
    c.channel.close()
    c.pc.close()
  }
  function close() {
    if (closed) return
    closed = true
    clearTimeout(expiry)
    clearTimeout(retry)
    clearTimeout(flushTimer)
    unsubscribe?.()
    listener?.abort()
    detach()
    window.removeEventListener('pagehide', close)
    status('Closed')
  }
  function flush() {
    flushTimer = undefined
    if (!valid()) return close()
    if (!connection) return
    const { channel } = connection
    if (channel.readyState !== 'open') return
    if (channel.bufferedAmount > maxBytes) {
      schedule()
      return
    }
    const report = currentTrace()
    const text = JSON.stringify({ marker, report })
    if (!report || text.length > maxBytes) return close()
    try {
      channel.send(text)
    } catch {
      disconnected()
    }
  }
  function schedule() {
    if (!valid()) return close()
    if (!flushTimer && connection) flushTimer = setTimeout(flush, 250)
  }
  const unsubscribe = sending ? subscribeTrace(schedule) : null
  function again() {
    if (!valid()) return close()
    if (retry || closed) return
    if (!connection) status('Reconnecting')
    retry = setTimeout(start, delay)
    delay = Math.min(20000, delay * 2)
  }
  function disconnected() {
    detach()
    if (sending) return again()
    if (!closed) status('Waiting for the other screen')
  }
  function opened(c) {
    const { channel, pc } = c
    if (
      !valid() ||
      connection ||
      channel.label !== 'llap-diagnostic/1' ||
      pc.getTransceivers().length
    ) {
      pc.close()
      return
    }
    delay = 1000
    connection = c
    pc.ondatachannel = (e) => e.channel.close()
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) disconnected()
    }
    channel.onclose = channel.onerror = disconnected
    if (sending) {
      // No commands, acknowledgements or other input from the viewer.
      channel.onmessage = close
      status('Sharing live')
      flush()
      return
    }
    let last = -Infinity
    const first = setTimeout(() => {
      if (connection === c && last === -Infinity) disconnected()
    }, 5000)
    channel.onmessage = ({ data }) => {
      if (!valid()) return close()
      if (typeof data !== 'string' || data.length > maxBytes) return disconnected()
      try {
        const packet = JSON.parse(data)
        if (!id(packet?.marker) || (owner && owner !== packet.marker)) return disconnected()
        const report = cleanReport(packet.report)
        if (!report) return disconnected()
        clearTimeout(first)
        owner = packet.marker
        if (performance.now() - last < 50) return
        last = performance.now()
        status('Receiving live')
        receive(report)
      } catch {
        disconnected()
      }
    }
  }
  function start() {
    retry = null
    if (!valid()) return close()
    listener?.abort()
    listener = new AbortController()
    const { signal } = listener
    const options = {
      signal,
      url: service,
      iceServers: ice ? [{ urls: stun }] : [],
      allow: () => !connection && valid(),
      ready: () => {
        delay = 1000
        if (!connection) status('Waiting for the other screen')
      },
      opened,
      ended: (reason) => {
        if (!signal.aborted && reason) again()
      },
    }
    const promise = sending
      ? sendDiagnostics(route, options)
      : listenDiagnostics(route, key, options)
    void promise.catch(() => {
      if (!signal.aborted) again()
    })
  }
  window.addEventListener('pagehide', close, { once: true })
  status('Connecting')
  start()
  return close
}
