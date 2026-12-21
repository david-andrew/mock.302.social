// SPDX-License-Identifier: AGPL-3.0-only
import { encode, decode, utf } from '../protocol/events.js'
import { binary, id, matches, literal } from '../protocol/fields.js'
import { maxBundleBytes, parseJson } from '../protocol/codec.js'
export { stored, forget } from './store.js'

const random = (n) => crypto.getRandomValues(new Uint8Array(n))
export const minPassphrase = 16,
  maxPassphrase = 1024
export function passphraseIssue(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || /[\r\n]/.test(value))
    return 'Enter a single line of text.'
  const count = Array.from(value).length
  if (count > maxPassphrase)
    return (
      'The limit is ' +
      maxPassphrase.toLocaleString('en-US') +
      ' characters. Remove ' +
      (count - maxPassphrase).toLocaleString('en-US') +
      ' to continue.'
    )
  if (count < minPassphrase || !value.trim())
    return 'Use at least ' + minPassphrase + ' characters. Try several unrelated words.'
  return ''
}
async function derive(password, salt) {
  const material = await crypto.subtle.importKey('raw', utf(password), 'PBKDF2', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: decode(salt), iterations: 600000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}
async function seal(me, key, salt) {
  const iv = random(12)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, utf(JSON.stringify(me)))
  const item = { salt, iv: encode(iv), data: encode(new Uint8Array(data)) }
  // Use the same read path as unlock before committing new credentials or
  // publishing a new profile. Reuse the derived key for this local check.
  try {
    await readKeys(await unseal(item, key), me.id)
  } catch {
    throw Error(
      'This browser couldn’t reopen the new keys. Nothing was saved. Try again or update your browser.',
    )
  }
  return item
}
function unseal(item, key) {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(item.iv) }, key, decode(item.data))
}
export async function protect(me, password) {
  const problem = passphraseIssue(password)
  if (problem) throw Error(problem)
  const salt = encode(random(16))
  return { version: 1, id: me.id, password: await seal(me, await derive(password, salt), salt) }
}
async function deviceKey(credential, salt) {
  const response = await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      userVerification: 'required',
      allowCredentials: [{ type: 'public-key', id: decode(credential) }],
      extensions: {
        prf: { eval: { first: decode(salt) } },
      },
    },
  })
  const result = response?.getClientExtensionResults()

  if (!result?.prf?.results?.first)
    throw Error('This passkey can’t unlock local data. Use your passphrase instead.')
  return crypto.subtle.importKey('raw', result.prf.results.first, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ])
}
export async function enablePasskey(me, name, v) {
  if (!window.PublicKeyCredential) throw Error('This browser doesn’t support passkeys.')
  const result = await navigator.credentials.create({
    publicKey: {
      challenge: random(32),
      rp: { name: '302.social' },
      user: {
        id: decode(me.device ?? me.id),
        name: name + ' · ' + (me.device ?? me.id).slice(0, 6),
        displayName: name,
      },
      pubKeyCredParams: [
        { alg: -7, type: 'public-key' },
        { alg: -257, type: 'public-key' },
      ],
      authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
      extensions: { prf: {} },
    },
  })
  if (!result) throw Error('Passkey creation cancelled.')
  const salt = encode(random(32)),
    credential = encode(new Uint8Array(result.rawId))
  const key = await deviceKey(credential, salt)
  const next = { ...v, passkey: { ...(await seal(me, key, salt)), credential } }
  return next
}
export async function unlock(v, password) {
  if (!v || v.version !== 1 || !id(v.id) || !validSeal(v.password))
    throw Error('Choose a 302.social backup file.')
  const item = password === undefined ? v.passkey : v.password
  if (!item) throw Error('Use your passphrase on this device.')
  const key =
    password === undefined
      ? await deviceKey(v.passkey.credential, item.salt)
      : await derive(password, item.salt)
  let raw
  try {
    raw = await unseal(item, key)
  } catch {
    throw Error(
      password === undefined
        ? 'Couldn’t unlock this profile with that passkey. Try your passphrase.'
        : 'Couldn’t unlock this profile. Check your passphrase, including spaces, and try again.',
    )
  }
  return readKeys(raw, v.id)
}
async function readKeys(raw, expected) {
  try {
    const me = JSON.parse(new TextDecoder().decode(raw))
    if (('device' in me || 'grant' in me) && (!id(me.device) || !id(me.grant))) throw Error()
    if (
      me.id !== expected ||
      !id(me.box) ||
      !binary(48, 96)(me.signKey) ||
      !binary(48, 96)(me.boxKey)
    )
      throw Error()
    for (const [name, field, usage, publicID] of [
      ['Ed25519', 'signKey', 'sign', me.device ?? me.id],
      ['X25519', 'boxKey', 'deriveBits', me.box],
    ]) {
      const privateKey = await crypto.subtle.importKey('pkcs8', decode(me[field]), name, true, [
        usage,
      ])
      const jwk = await crypto.subtle.exportKey('jwk', privateKey)
      if (jwk.x !== publicID) throw Error()
    }
    return me
  } catch {
    throw Error(
      'This browser couldn’t verify the profile keys. Try again or update your browser. Keep your profile and backups.',
    )
  }
}
export function backup(v, history) {
  const blob = new Blob(
    [JSON.stringify({ version: 1, id: v.id, password: v.password, history, browser: true })],
    {
      type: 'application/json',
    },
  )
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = '302-' + v.id.slice(0, 7) + '.302backup'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

const validSeal = (value) =>
  matches(value, { salt: binary(16), iv: binary(12), data: binary(17, 4096) })
export const maxBackupBytes = Math.ceil((maxBundleBytes * 4) / 3) + 16384
export function readBackup(raw) {
  const data = parseJson(raw, maxBackupBytes)
  // A backup never selects a server, passes a credential or turns on live networking.
  if (
    !matches(data, {
      version: literal(1),
      id,
      password: validSeal,
      browser: literal(true),
      history: (v) =>
        matches(v, {
          salt: binary(16),
          iv: binary(12),
          tip: id,
          data: binary(17, maxBundleBytes + 16),
        }),
    })
  )
    throw Error('Choose a full 302.social backup. Legacy key-only files need their original relay.')
  return data
}
