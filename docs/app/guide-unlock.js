// SPDX-License-Identifier: AGPL-3.0-only
import { support } from './unlock-support.js'

// A capability hint never establishes that a specific key will work.
function explain({ available, platform, prf }) {
  if (!available)
    return 'This browser doesn’t offer quick unlock here. You can use your passphrase.'
  if (prf === false)
    return 'This browser reports that it can’t unlock encrypted data this way. You can try a security key, keep using your passphrase or review the browser key option during setup.'
  const screen =
    platform === true
      ? 'This browser found a built-in way to check it’s you.'
      : platform === false
        ? 'This browser didn’t find a built-in screen lock. A separate security key may still work.'
        : 'This browser didn’t say whether it can use your screen lock.'
  const encryption =
    prf === true
      ? 'The browser supports unlocking encrypted data.'
      : 'The browser didn’t say whether it can unlock encrypted data.'
  return (
    screen +
    ' ' +
    encryption +
    ' Your password manager also needs to support it. Choose Settings → Sign-in and lock → Remember this device. Wait for “Device remembered”, then choose Try it now.'
  )
}

const check = document.getElementById('unlockCheck')
const button = check.querySelector('button')
const result = document.getElementById('unlockResult')
button.addEventListener('click', async () => {
  button.disabled = true
  result.textContent = 'Checking this browser…'
  try {
    result.textContent = explain(await support())
  } catch {
    result.textContent = 'This browser couldn’t check. You can still use your passphrase.'
  } finally {
    button.disabled = false
  }
})
check.hidden = false
