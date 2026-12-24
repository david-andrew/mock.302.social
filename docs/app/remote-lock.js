// SPDX-License-Identifier: AGPL-3.0-only
import { lockStatus } from '../protocol/locks.js'
import { quickMethods, removeMethod } from './access-methods.js'

// A signed primary stop notice can disable THIS device before the rest of
// the history arrives. It never changes the graph or any other device.
export function pendingLock(net, me, vault, retired = false) {
  const slot = me.grant ?? me.id
  const done = new Set(vault.handledLocks)
  const methods = new Set()
  let reason
  for (const [receipt, request] of lockStatus(net).requests) {
    if (request.owner !== me.id || request.slot !== slot || done.has(receipt)) continue
    if (request.method) {
      const method = quickMethods(vault).find((m) => m.removal === request.method)
      if (!method) continue
      methods.add(method.credential)
      reason ??= 'method'
    } else reason = request.helper ? 'helper' : 'original'
    done.add(receipt)
  }
  if (
    me.grant &&
    (retired || net.devices.get(me.grant)?.state === 'revoked') &&
    !done.has(me.grant)
  ) {
    reason = 'revoked'
    done.add(me.grant)
  }
  if (!reason) return
  const next = {
    ...vault,
    handledLocks: [...done],
    unlockRevision: (vault.unlockRevision ?? 0) + 1,
    lockReason: reason,
  }
  delete next.loginId
  if (next.sessionMode === 'stay') next.sessionMode = 'tab'
  if (reason === 'method') {
    for (const credential of methods) removeMethod(next, credential)
  } else {
    delete next.passkey
    delete next.extraUnlocks
  }
  return next
}

export function lockExplanation(reason) {
  if (reason === 'helper')
    return 'Someone you chose asked to lock this device. Quick unlock is off. Use your passphrase to get back in.'
  if (reason === 'original')
    return 'Your original device asked to lock this one. Quick unlock is off. Use your passphrase to get back in.'
  if (reason === 'method')
    return 'Your original device removed a way to unlock here. Sign in again to continue.'
  if (reason === 'revoked')
    return 'This device no longer has access. Use your passphrase to read the copy saved here.'
}
