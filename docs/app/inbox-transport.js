// SPDX-License-Identifier: AGPL-3.0-only
import { readBounded, TransferLimit } from '../protocol/codec.js'
import { id, encode } from '../protocol/fields.js'
import { maxInboxBytes } from '../protocol/device-inbox.js'
import { inboxURL } from './inbox-service.js'

export class SyncIssue extends Error {
  constructor(state, retry = 0) {
    super('Device sync needs another check.')
    this.state = state
    this.retry = retry
  }
}

export async function tagFor(data) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return '"' + encode(hash) + '"'
}

// No bearer token in a URL, redirect, diagnostic report or service worker
// cache. Conditional writes also protect against an older tab finishing last.
export async function exchange(method, address, signal, { tag, data, receipt, online } = {}) {
  const headers = { Authorization: 'Bearer ' + address }
  if (method === 'GET' && online) headers['X-Online'] = online
  if (method === 'PUT') {
    headers['Content-Type'] = 'application/octet-stream'
    if (tag) headers['If-Match'] = tag
    else headers['If-None-Match'] = '*'
  }
  if (method === 'DELETE') {
    headers['If-Match'] = tag
    headers['X-Receipt'] = receipt
  }
  // Every reply from this endpoint carries Cache-Control: no-store. Use
  // the browser's normal fetch mode so it can reuse CORS permission for
  // reads. Forcing a reload also repeats the preflight on every poll.
  const response = await fetch(inboxURL, {
    method,
    headers,
    body: data,
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([
      signal,
      AbortSignal.timeout(method === 'PUT' || method === 'GET' ? 90000 : 15000),
    ]),
  })
  const { status } = response
  if (status === 412) throw new SyncIssue('changed')
  if (status === 413) throw new TransferLimit()
  if ([429, 503, 507].includes(status)) {
    const seconds = Math.min(3600, Math.max(10, Number(response.headers.get('Retry-After')) || 30))
    throw new SyncIssue('busy', seconds * 1000)
  }
  const etag = response.headers.get('ETag')
  const proof = response.headers.get('X-Receipt')
  if (
    (status !== 204 && !(status === 200 && (method === 'GET' || method === 'HEAD'))) ||
    (etag !== null && !/^"[a-zA-Z0-9_-]{43}"$/.test(etag)) ||
    (!etag && (status === 200 || proof || method === 'PUT')) ||
    (proof && (status !== 204 || (!id(proof) && proof !== 'full')))
  )
    throw new SyncIssue('unavailable')
  const result = { tag: etag, receipt: proof, waiting: status === 200 }
  if (method === 'GET') result.online = response.headers.get('X-Online')
  if (status === 200 && method === 'GET') {
    result.data = await readBounded(response.body, maxInboxBytes)
    if (etag !== (await tagFor(result.data))) throw new SyncIssue('invalid')
  }
  return result
}
