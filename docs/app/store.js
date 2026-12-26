// SPDX-License-Identifier: AGPL-3.0-only
import { trace } from './diagnostics.js'
// Keep the original vault key. The header and any new encrypted history
// pages are committed in the same IndexedDB transaction.
const key = '302-v1'
// This entry is local to one browser. It is never part of a profile read,
// backup, device update, or the service worker's public files.
const loginKey = '302-signed-in'
const clockKey = '302-last-use'
const pendingLockKey = '302-lock-pending'
const photoKey = (iv) => [key, 'photo', iv]
const photoRange = () => IDBKeyRange.bound(photoKey(''), photoKey('~'))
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
export function readPhotoPages(marks) {
  return access(false, (tx, resolve) => {
    const store = tx.objectStore('keyval')
    const requests = marks.map(({ iv }) => store.get(photoKey(iv)))
    tx.oncomplete = () => resolve(requests.map((r) => r.result))
  })
}
function transaction(change, pages = [], login) {
  return access(!!change, (tx, resolve, reject) => {
    const data = tx.objectStore('keyval')
    const req = data.get(key)
    let result
    tx.oncomplete = () => resolve(result)
    req.onsuccess = () => {
      try {
        result = change ? change(req.result) : req.result
        if (!change) return
        const old = req.result
        // Never carry a grant over to a different vault, unlock policy,
        // passphrase, or service. Commit its replacement with the header.
        if (login) {
          if (result?.sessionMode !== 'stay' || result.lockReason) throw Error('Unlock again.')
          result = { ...result, loginId: login.token }
          const { last, ...sealed } = login
          data.put(sealed, loginKey)
          data.put({ token: login.token, last, minutes: result.idleMinutes }, clockKey)
        } else if (
          !old ||
          !result ||
          old.unlockRevision !== result.unlockRevision ||
          old.password.data !== result.password.data ||
          old.relay !== result.relay ||
          old.browser !== result.browser ||
          old.sessionMode !== result.sessionMode ||
          old.idleMinutes !== result.idleMinutes ||
          result.lockReason
        ) {
          data.delete(loginKey)
          data.delete(clockKey)
          if (result?.loginId) {
            result = { ...result }
            delete result.loginId
          }
        }
        if (
          !req.result ||
          result === undefined ||
          (req.result.history?.format >= 2 && !(result.history?.format >= 2))
        )
          data.delete(pageRange())
        if (!old || !result || (old.history?.format === 3 && result.history?.format !== 3))
          data.delete(photoRange())
        if (result === undefined) data.delete(key)
        else {
          for (const { index, photo, data: encrypted } of pages) {
            if (photo && encrypted === undefined) data.delete(photoKey(photo))
            else data.add(encrypted, photo ? photoKey(photo) : pageKey(index))
          }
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
export const replace = (previous, next, pages, login) =>
  transaction(
    (prior) => {
      if (
        !prior ||
        prior.id !== previous.id ||
        !!prior.browser !== !!previous.browser ||
        (prior.relay ?? '') !== (previous.relay ?? '') ||
        prior.history?.iv !== previous.history?.iv ||
        prior.password.data !== previous.password.data ||
        prior.idleMinutes !== previous.idleMinutes ||
        prior.sessionMode !== previous.sessionMode ||
        prior.loginId !== previous.loginId ||
        prior.unlockRevision !== previous.unlockRevision ||
        prior.passkey?.credential !== previous.passkey?.credential
      )
        throw Error('The profile changed in another tab. Refresh before saving again.')
      return next
    },
    pages,
    login,
  )

export function savedLogin() {
  return access(false, (tx, resolve) => {
    const data = tx.objectStore('keyval')
    const request = data.get(loginKey)
    const clock = data.get(clockKey)
    tx.oncomplete = () => {
      const item = request.result
      resolve(
        item && clock.result?.token === item.token
          ? { ...item, last: clock.result.last }
          : undefined,
      )
    }
  })
}
export function loginClock() {
  return access(false, (tx, resolve) => {
    const request = tx.objectStore('keyval').get(clockKey)
    tx.oncomplete = () => resolve(request.result)
  })
}
// Late events from an old tab can neither recreate a login nor refresh a
// replacement. Avoid reading or writing the key on each interaction.
export function recordActivity(token, at) {
  return access(true, (tx, resolve) => {
    const data = tx.objectStore('keyval')
    const request = data.get(clockKey)
    let current = false
    request.onsuccess = () => {
      const clock = request.result
      if (!token || clock?.token !== token || !Number.isSafeInteger(at) || at > Date.now()) return
      if (clock.minutes && at - clock.last >= clock.minutes * 60000) return
      current = true
      if (at > clock.last) data.put({ ...clock, last: at }, clockKey)
    }
    tx.oncomplete = () => resolve(current)
  })
}
export function endLogin(token, last = Infinity) {
  return access(true, (tx, resolve) => {
    const data = tx.objectStore('keyval')
    const header = data.get(key)
    const request = data.get(clockKey)
    let extended = false
    request.onsuccess = () => {
      const v = header.result
      if (token && v?.loginId !== token) return
      // A frozen tab might have missed a later interaction in another tab.
      if (token && request.result?.token === token && request.result.last > last) {
        extended = true
        return
      }
      data.delete(loginKey)
      data.delete(clockKey)
      if (v?.loginId) {
        delete v.loginId
        data.put(v, key)
      }
    }
    tx.oncomplete = () => resolve(extended)
  })
}
export async function forget(previous) {
  await replace(previous, undefined)
  for (const suffix of ['saved', 'following']) localStorage.removeItem(previous.id + suffix)
  localStorage.removeItem('welcome' + previous.id)
  notifyLock()
}
export async function lockAll() {
  trace('lockAll')
  // If the tab closes or a storage write fails, finish locking on the
  // next visit before trying to open a saved sign-in. No profile data here.
  try {
    localStorage.setItem(pendingLockKey, '1')
  } catch {}
  try {
    await finishLock()
  } catch {
    try {
      sessionStorage.setItem('302-locked', 'true')
    } catch {}
  } finally {
    notifyLock()
  }
}
async function finishLock() {
  await endLogin()
  try {
    localStorage.removeItem(pendingLockKey)
  } catch {}
}
export async function storedForOpening() {
  let pending
  try {
    pending = localStorage.getItem(pendingLockKey)
  } catch {}
  if (pending) await finishLock()
  return stored()
}
export function notifyLock() {
  if (globalThis.BroadcastChannel) {
    const channel = new BroadcastChannel('302-device')
    channel.postMessage('lock')
    channel.close()
  }
  location.reload()
}
