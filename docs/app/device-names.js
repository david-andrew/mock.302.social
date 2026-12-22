// SPDX-License-Identifier: AGPL-3.0-only
import { devicesFor } from '../protocol/devices.js'

// All grants for a person belong to one ordered signing chain. Count retired
// grants too, so the same number always means the same keys across profiles.
export function publicDeviceName(s, owner, slot) {
  if (owner === slot) return 'Original device'
  const position = devicesFor(s.net, owner).findIndex((d) => d.grant === slot)
  return position < 0 ? 'Unknown device' : 'Linked device ' + (position + 1)
}

export function deviceName(s, slot) {
  return s.prefs.labels.get(slot) || publicDeviceName(s, s.user, slot)
}

export function distinctName(s, slot, label) {
  const normalized = (str) => str.trim().normalize('NFC').toLowerCase()
  if (
    /^linked device [1-9]\d*$/i.test(label) &&
    normalized(label) !== normalized(publicDeviceName(s, s.user, slot))
  )
    throw Error('Those numbers identify specific devices. Choose a different name.')
  for (const id of [
    s.user,
    ...devicesFor(s.net, s.user)
      .filter((d) => d.state !== 'revoked')
      .map((d) => d.grant),
  ])
    if (
      id !== slot &&
      (normalized(deviceName(s, id)) === normalized(label) ||
        normalized(publicDeviceName(s, s.user, id)) === normalized(label))
    )
      throw Error('Another device uses that name. Choose a name you can tell apart.')
}
