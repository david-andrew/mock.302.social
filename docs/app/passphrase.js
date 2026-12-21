// SPDX-License-Identifier: AGPL-3.0-only
import { maxPassphrase } from './vault.js'
import { readBounded } from '../protocol/codec.js'

const digest = 'addd35536511597a02fa0a9ff1e5284677b8883b83e986e43f15a3db996b903e'
const entries = 7776
let dictionary
export async function readDictionary(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('') !== digest)
    throw Error('The word list could not be verified. Reload or use a password manager.')
  const list = new TextDecoder()
    .decode(bytes)
    .trimEnd()
    .split('\n')
    .map((line) => line.split('\t')[1])
  if (list.length !== entries || new Set(list).size !== entries)
    throw Error('Incomplete word list.')
  return Object.freeze(list)
}
async function load() {
  if (dictionary) return dictionary
  const r = await fetch(new URL('../vendor/eff-large-wordlist.txt', import.meta.url), {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  if (!r.ok) throw Error('The word list is unavailable. Use your password manager or try again.')
  dictionary = await readDictionary(await readBounded(r.body, 140000))
  return dictionary
}

// Discard the incomplete interval at the end of the 16-bit range. Keep
// repeated words. If an entire phrase is too long, draw a new one intact.
export async function generatePhrase(count = 6) {
  if (!Number.isInteger(count) || count < 5 || count > 8) throw Error('Choose five to eight words.')
  const list = await load()
  const limit = Math.floor(65536 / entries) * entries
  for (let attempt = 0; attempt < 128; attempt++) {
    const words = []
    for (const value of crypto.getRandomValues(new Uint16Array(32))) {
      if (value >= limit) continue
      words.push(list[value % entries])
      if (words.length === count) break
    }
    if (words.length === count) {
      const phrase = words.join(' ')
      if (phrase.length <= maxPassphrase) return phrase
    }
  }
  throw Error('Unable to generate a phrase. Use a password manager or try again.')
}
