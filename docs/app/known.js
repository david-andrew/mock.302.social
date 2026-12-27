// SPDX-License-Identifier: AGPL-3.0-only
// This is a personal audience. Never use it to establish a network path.
export function known(s, id) {
  return !!(s.net.edges.get(s.user)?.has(id) || s.shared?.friends?.get(id)?.accepted)
}

export function acceptsCall(s, id) {
  const choice = s.prefs.transport.get('calls')
  if (choice === 'known') return known(s, id)
  if (choice === 'direct') return !!s.net.edges.get(s.user)?.has(id)
  return choice == null || choice === 'network'
}
