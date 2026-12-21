// SPDX-License-Identifier: AGPL-3.0-only
// Keep all device state in a single, atomically replaced IndexedDB record.
// These names also let the original development client read its existing vault.
const key = '302-v1'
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

async function transaction(change) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('keyval', change ? 'readwrite' : 'readonly')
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
        if (result === undefined) data.delete(key)
        else data.put(result, key)
      } catch (error) {
        tx.abort()
        reject(error)
      }
    }
  })
}
export const stored = () => transaction()
export const create = (value) =>
  transaction((prior) => {
    if (prior) throw Error('Another profile is already saved here. Reload to unlock it.')
    return value
  })
export const replace = (previous, next) =>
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
  })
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
