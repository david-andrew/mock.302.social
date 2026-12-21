// SPDX-License-Identifier: AGPL-3.0-only
// Keep the original vault key. The header and any new encrypted history
// pages are committed in the same IndexedDB transaction.
const key = '302-v1'
const pageKey = (i) => [key, i]
const pageRange = (end = Number.MAX_SAFE_INTEGER) => IDBKeyRange.bound(pageKey(0), pageKey(end))
let database
function open() {
  if (database) return database
  database = new Promise((resolve, reject) => {
    const req = indexedDB.open('keyval-store', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('keyval')
    req.onerror = () =>
      reject(Error('This browser won’t store data here. Allow site storage or use reading mode.'))
    req.onsuccess = () => {
      req.result.onversionchange = () => {
        req.result.close()
        database = null
      }
      resolve(req.result)
    }
  })
  return database
}

export async function readPages(count) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('keyval', 'readonly')
    const request = tx.objectStore('keyval').getAll(pageRange(count - 1), count)
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () =>
      reject(Error('Couldn’t read the saved history. Keep this copy and check the browser.'))
  })
}
async function transaction(change, pages = []) {
  const db = await open()
  return new Promise((resolve, reject) => {
    // Losing an acknowledged signing head can leave an offline device
    // about to sign a second successor. Request durable commits wherever
    // the browser supports this hint. Backups and recovery still matter.
    const tx = change
      ? db.transaction('keyval', 'readwrite', { durability: 'strict' })
      : db.transaction('keyval', 'readonly')
    const data = tx.objectStore('keyval')
    const req = data.get(key)
    let result
    tx.oncomplete = () => resolve(result)
    tx.onabort = () =>
      reject(Error('Couldn’t save this change. Check available storage and try again.'))
    req.onsuccess = () => {
      try {
        result = change ? change(req.result) : req.result
        if (!change) return
        if (
          !req.result ||
          result === undefined ||
          (req.result.history?.format === 2 && result.history?.format !== 2)
        )
          data.delete(pageRange())
        if (result === undefined) data.delete(key)
        else {
          for (const { index, data: encrypted } of pages) data.add(encrypted, pageKey(index))
          data.put(result, key)
        }
      } catch (error) {
        tx.abort()
        reject(error)
      }
    }
  })
}
export const stored = () => transaction()
export const create = (value, pages) =>
  transaction((prior) => {
    if (prior) throw Error('Another profile is already saved here. Reload to unlock it.')
    return value
  }, pages)
export const replace = (previous, next, pages) =>
  transaction((prior) => {
    if (
      !prior ||
      prior.id !== previous.id ||
      !!prior.browser !== !!previous.browser ||
      (prior.relay ?? '') !== (previous.relay ?? '') ||
      prior.history?.iv !== previous.history?.iv ||
      prior.password.data !== previous.password.data ||
      prior.passkey?.credential !== previous.passkey?.credential
    )
      throw Error('The profile changed in another tab. Refresh before saving again.')
    return next
  }, pages)
export async function forget(previous) {
  await replace(previous, undefined)
  for (const suffix of ['saved', 'following']) localStorage.removeItem(previous.id + suffix)
  localStorage.removeItem('welcome' + previous.id)
  lockAll()
}
export function lockAll() {
  if (globalThis.BroadcastChannel) {
    const channel = new BroadcastChannel('302-device')
    channel.postMessage('lock')
    channel.close()
  }
  location.reload()
}
