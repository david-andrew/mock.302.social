// SPDX-License-Identifier: AGPL-3.0-only
import { endpoint, permitted, freshNonce } from '../protocol/live.js'
import { devicesFor } from '../protocol/devices.js'

// Legacy clients remembered the checkbox when direct connections was turned off.
// That preference alone is never consent to start a background connection.
export function syncEnabled(prefs) {
  return (
    prefs.transport.get('deviceSync') === true ||
    (prefs.live && prefs.transport.get('devices') === true)
  )
}

export function hasOtherDevice(s) {
  return s.slot !== s.user || devicesFor(s.net, s.user).some((d) => d.state === 'active')
}

export function canConnect(s, slot) {
  if (!permitted(s.net, s.me, slot)) return false
  // Look up ownership in signed history at each use, including after a change
  // of settings or device revocation while a connection is being established.
  return s.prefs.live || (syncEnabled(s.prefs) && endpoint(s.net, slot)?.owner === s.user)
}

export function setDeviceSync(prefs, enabled) {
  prefs.transport.delete('devices')
  if (enabled) prefs.transport.set('deviceSync', true)
  else prefs.transport.delete('deviceSync')
}

export function enableDeviceSync(s, active, ice = false) {
  if (s.demo || !s.vault || s.frozen) throw Error('Use your active profile to change device sync.')
  if (active && (!globalThis.RTCPeerConnection || !globalThis.WebSocket))
    throw Error('This browser can’t connect directly. You can still send a private update.')
  return s.changePreferences((p) => {
    if (active && !hasOtherDevice(s)) throw Error('Link another device first.')
    setDeviceSync(p, active)
    if (!active) return
    if (!p.transport.has('room')) p.transport.set('room', freshNonce())
    if (!p.live) p.transport.set('ice', ice === true)
  })
}
