// SPDX-License-Identifier: AGPL-3.0-only
// Keep the original vault key. The header and any new encrypted history
// pages are committed in the same IndexedDB transaction.
const key = '302-v1'
const pageKey = (i) => [key, i]
const pageRange = (end = Number.MAX_SAFE_INTEGER) => IDBKeyRange.bound(pageKey(0), pageKey(end))
let database
function open() {
  if (database) return database
  const release = () => {
    if (database === pending) database = null
  }
  const pending = new Promise((resolve, reject) => {
    const failed = () =>
      reject(
        Error('Can’t open local storage. Allow site storage and try again. Keep any saved data.'),
      )
    let req,
      blocked = false
    try {
      req = indexedDB.open('keyval-store', 1)
    } catch {
      return failed()
    }
    req.onupgradeneeded = () => req.result.createObjectStore('keyval')
    req.onerror = failed
    req.onblocked = () => {
      blocked = true
      reject(Error('Close other 302.social tabs and try again. Keep this tab open.'))
    }
    req.onsuccess = () => {
      const db = req.result
      if (blocked) return db.close()
      db.onclose = release
      db.onversionchange = () => {
        db.close()
        release()
      }
      resolve(db)
    }
  })
  database = pending
  pending.catch(release)
  return pending
}

async function access(write, run, retry = true) {
  const pending = open()
  const db = await pending
  let tx
  try {
    // Losing an acknowledged signing head can leave an offline device
    // about to sign a second successor. Request durable commits wherever
    // the browser supports this hint. Backups and recovery still matter.
    tx = write
      ? db.transaction('keyval', 'readwrite', { durability: 'strict' })
      : db.transaction('keyval', 'readonly')
  } catch (e) {
    // A browser may have closed the connection before 'close' arrives.
    // Only reopen before a transaction exists. Never replay a failed write.
    if (e.name !== 'InvalidStateError' || !retry) throw e
    if (database === pending) database = null
    return access(write, run, false)
  }
  return new Promise((resolve, reject) => {
    tx.onabort = () =>
      reject(
        Error(
          write
            ? 'Couldn’t save this change. Check available storage and try again.'
            : 'Couldn’t read the saved profile. Keep this copy and try again.',
        ),
      )
    run(tx, resolve, reject)
  })
}
export function readPages(count) {
  return access(false, (tx, resolve) => {
    const request = tx.objectStore('keyval').getAll(pageRange(count - 1), count)
    tx.oncomplete = () => resolve(request.result)
  })
}
function transaction(change, pages = []) {
  return access(!!change, (tx, resolve, reject) => {
    const data = tx.objectStore('keyval')
    const req = data.get(key)
    let result
    tx.oncomplete = () => resolve(result)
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
      prior.idleMinutes !== previous.idleMinutes ||
      prior.unlockRevision !== previous.unlockRevision ||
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
