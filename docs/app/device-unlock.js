// SPDX-License-Identifier: AGPL-3.0-only
import { trace, traced } from './diagnostics.js'
// The browser protects a local copy of the vault. No credential, authenticator
// identifier, PRF result or device description belongs in a network event.
import { encode, decode, utf } from '../protocol/events.js'

const random = () => crypto.getRandomValues(new Uint8Array(32))
const invalid = () => {
  throw Error('The device check didn’t match. Use your passphrase to unlock this profile.')
}
// Only a freshly checked registration can offer a separate browser key.
// Never turn a failed sign-in into a different way to unlock.
class NoProviderKey extends Error {
  constructor() {
    super('This provider can’t unlock encrypted data here. Your passphrase still works.')
  }
}
const candidates = new WeakSet()
const digest = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))

// ES256 assertions use ASN.1 DER. Web Crypto verifies two fixed-width P-256
// integers. Accept only the canonical short-form encoding for that curve.
function es256(signature) {
  const bytes = new Uint8Array(signature)
  if (bytes.length < 8 || bytes.length > 72 || bytes[0] !== 48 || bytes[1] !== bytes.length - 2)
    invalid()
  let offset = 2
  const raw = new Uint8Array(64)
  for (const end of [32, 64]) {
    if (bytes[offset++] !== 2) invalid()
    let size = bytes[offset++]
    if (!size || size > 33 || offset + size > bytes.length || bytes[offset] >= 128) invalid()
    if (bytes[offset] === 0) {
      if (size === 1 || bytes[offset + 1] < 128) invalid()
      offset++
      size--
    }
    if (size > 32) invalid()
    raw.set(bytes.subarray(offset, offset + size), end - size)
    offset += size
  }
  if (offset !== bytes.length) invalid()
  return raw
}

async function ceremony(response, challenge, register) {
  const client = JSON.parse(new TextDecoder().decode(response.clientDataJSON))
  if (
    client.type !== (register ? 'webauthn.create' : 'webauthn.get') ||
    client.challenge !== encode(challenge) ||
    client.origin !== location.origin ||
    client.crossOrigin ||
    client.topOrigin
  )
    invalid()
  const data = new Uint8Array(
    register ? response.getAuthenticatorData() : response.authenticatorData,
  )
  const flags = data[32]
  if (
    data.length < 37 ||
    (flags & 5) !== 5 ||
    !!(flags & 64) !== register ||
    encode(data.subarray(0, 32)) !== encode(await digest(utf(location.hostname)))
  )
    invalid()
  const eligible = !!(flags & 8)
  if (!eligible && flags & 16) invalid()
  return { data, eligible }
}

async function verify(response, data, binding) {
  const { algorithm, publicKey, handle } = binding
  if (![-7, -257].includes(algorithm) || !publicKey || !handle) invalid()
  if (response.userHandle && encode(new Uint8Array(response.userHandle)) !== handle) invalid()
  const ec = algorithm === -7
  const key = await crypto.subtle.importKey(
    'spki',
    decode(publicKey),
    ec ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  const signed = new Uint8Array(data.length + 32)
  signed.set(data)
  signed.set(await digest(response.clientDataJSON), data.length)
  if (
    !(await crypto.subtle.verify(
      ec ? { name: 'ECDSA', hash: 'SHA-256' } : 'RSASSA-PKCS1-v1_5',
      key,
      ec ? es256(response.signature) : response.signature,
      signed,
    ))
  )
    invalid()
}

async function assertion(item, signal, useProviderKey) {
  const challenge = random()
  const result = await traced('biometric', () =>
    navigator.credentials.get({
      signal,
      publicKey: {
        challenge,
        userVerification: 'required',
        allowCredentials: [{ type: 'public-key', id: decode(item.credential) }],
        ...(useProviderKey ? { extensions: { prf: { eval: { first: decode(item.salt) } } } } : {}),
      },
    }),
  )
  if (result?.type !== 'public-key' || encode(new Uint8Array(result.rawId)) !== item.credential)
    invalid()
  const { data, eligible } = await ceremony(result.response, challenge, false)
  // Older vaults predate saved verification keys. Keep the original PRF +
  // authenticated decryption path so these profiles can be upgraded in place.
  if (item.binding) {
    if (eligible !== item.binding.eligible) invalid()
    await traced('assertion', () => verify(result.response, data, item.binding))
  } else if (!useProviderKey) invalid()
  return result
}
export async function deviceKey(item, signal) {
  const result = await assertion(item, signal, !item.browserKey)
  if (item.browserKey) {
    const key = item.browserKey
    if (!(key instanceof CryptoKey) || key.extractable || key.algorithm.name !== 'AES-GCM')
      invalid()
    return key
  }
  const bytes = result.getClientExtensionResults()?.prf?.results?.first
  if (!bytes) {
    trace('noEncryption')
    throw new NoProviderKey()
  }
  if (bytes.byteLength !== 32) invalid()
  trace('encryption')
  try {
    return await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
  } finally {
    new Uint8Array(bytes).fill(0)
  }
}

export async function createUnlock(
  name,
  { attachment, single = false, signal, browserSetup } = {},
) {
  if (!globalThis.PublicKeyCredential || !navigator.credentials?.create)
    throw Error('This browser doesn’t support device unlock. Use your passphrase.')
  if (attachment && !['platform', 'cross-platform'].includes(attachment)) invalid()
  if (browserSetup) {
    // The user separately opted into a weaker, browser-held key. Still
    // require a fresh verified assertion before saving it, and on every use.
    if (!candidates.has(browserSetup) || (single && browserSetup.binding.eligible)) invalid()
    trace('localKey')
    await assertion(browserSetup, signal, false)
    signal?.throwIfAborted()
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ])
    return { item: { ...browserSetup, browserKey: key }, key }
  }
  // A new random user handle avoids giving a provider the public profile ID
  // or replacing the previous credential before the new one has been tested.
  const handle = random()
  const challenge = random()
  const result = await traced('createKey', () =>
    navigator.credentials.create({
      signal,
      publicKey: {
        challenge,
        rp: { name: '302.social' },
        attestation: 'none',
        user: { id: handle, name: name + ' · ' + encode(handle).slice(0, 6), displayName: name },
        pubKeyCredParams: [-7, -257].map((alg) => ({ alg, type: 'public-key' })),
        authenticatorSelection: {
          userVerification: 'required',
          residentKey: 'preferred',
          ...(attachment ? { authenticatorAttachment: attachment } : {}),
        },
        extensions: { prf: {} },
      },
    }),
  )
  if (result?.type !== 'public-key') invalid()
  const response = result.response
  const spki = response.getPublicKey?.()
  if (!spki || !response.getAuthenticatorData || !response.getPublicKeyAlgorithm)
    throw Error('This browser can’t verify device unlock. Update it or use your passphrase.')
  const { data, eligible } = await traced('registration', () => ceremony(response, challenge, true))
  const credential = encode(new Uint8Array(result.rawId))
  if (
    !credential ||
    data.length < 55 ||
    encode(data.slice(55, 55 + data[53] * 256 + data[54])) !== credential
  )
    invalid()
  if (single && eligible)
    throw Error(
      'This credential can sync. To keep it on one device, choose a different provider or a physical security key. Quick unlock hasn’t changed.',
    )
  const item = {
    credential,
    salt: encode(random()),
    binding: {
      algorithm: response.getPublicKeyAlgorithm(),
      publicKey: encode(new Uint8Array(spki)),
      handle: encode(handle),
      eligible,
      attachment: result.authenticatorAttachment || 'unknown',
    },
  }
  // A successful registration alone doesn't demonstrate PRF availability.
  try {
    if (result.getClientExtensionResults()?.prf?.enabled === false) {
      trace('noEncryption')
      throw new NoProviderKey()
    }
    const key = await deviceKey(item, signal)
    return { item, key }
  } catch (error) {
    if (error instanceof NoProviderKey) {
      Object.freeze(item.binding)
      candidates.add(Object.freeze(item))
      error.browserSetup = item
    }
    throw error
  }
}
