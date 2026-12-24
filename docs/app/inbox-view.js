// SPDX-License-Identifier: AGPL-3.0-only
import { automaticSync, chooseAutomatic, hasOtherDevice, syncEnabled } from './device-sync.js'
import { deviceName } from './device-names.js'
import { endpoints } from './live.js'
import { h, p, title, strong, fine, stack, row, div, btn, link } from './dom.js'

const labels = {
  off: 'Sync is paused',
  sending: 'Syncing changes…',
  changed: 'Checking for changes…',
  offline: 'Offline · Saved here',
  tab: 'Syncing in another tab',
  waiting: 'Ready for pickup',
  saved: 'Changes saved',
  busy: 'Sync service busy · Will retry',
  unavailable: 'Can’t sync yet · Will retry',
  invalid: 'Couldn’t verify an update',
  size: 'Update too large to sync',
  storage: 'More space needed to sync',
}

export function inboxLabel(inbox) {
  const multiple = inbox.details.size > 1
  if (inbox.state === 'saved')
    return multiple ? 'Saved on all your devices' : 'Saved on both devices'
  if (inbox.state === 'waiting')
    return multiple ? 'Waiting for your devices' : 'Ready for your other device'
  return labels[inbox.state]
}

export function inboxOffer(a) {
  return div(
    'syncLink syncOffer',
    strong('Keep your devices in sync'),
    p(
      'Turn this on once per device. Encrypted updates wait up to 7 days, so you can open 302 at different times.',
    ),
    row(
      btn('Turn on sync', () => chooseAutomatic(a.s, true), 'primary compact', 'RefreshCw'),
      btn('Keep off', () => chooseAutomatic(a.s, false), 'text'),
      btn('Details', () => a.show('deviceSync'), 'text'),
    ),
  )
}

export function inboxSettings(a, m, signal) {
  const { s, inbox } = a
  const enabled = automaticSync(s)
  const change = async (on) => {
    await chooseAutomatic(s, on)
    if (a.modal === m) a.renderModal()
  }
  const panel = h('div', { class: 'notice syncDevices', role: 'status' })
  const instructions = p()
  function render() {
    const state = inbox.state
    panel.replaceChildren(
      strong(inboxLabel(inbox)),
      ...[...inbox.details].map(([slot, status]) =>
        fine(deviceName(s, slot) + ' · ' + labels[status]),
      ),
    )
    instructions.textContent =
      {
        waiting: 'Open 302 on your other device and unlock it. If it asks, turn on sync there too.',
        saved: 'Your other devices have confirmed saving these changes.',
        sending: 'Keep this tab open while it sends.',
        offline: 'Your changes are saved here. Sync will try again when you’re online.',
        busy: 'Your copy is safe here. We’ll try again automatically.',
        unavailable: 'Your copy is safe here. Check your connection or try again later.',
        invalid:
          'Update 302 on both devices. If this keeps happening, send a private update instead.',
        size: 'Send a private update or try connecting both devices directly.',
        storage: 'Back up this device and free some space before trying again.',
      }[state] ?? 'Automatic sync runs when you open 302 and unlock your profile.'
  }
  if (enabled) {
    render()
    const unsubscribe = inbox.subscribe(render)
    signal.addEventListener('abort', unsubscribe, { once: true })
  }
  const others = hasOtherDevice(s)
  return stack(
    title('Sync my devices'),
    !others
      ? p('Link another device to sync changes.')
      : enabled
        ? [panel, instructions]
        : [
            p(
              'Turn this on once per device. You can open your phone and computer at different times.',
            ),
            fine(
              'The service holds encrypted updates for up to 7 days. It can see network addresses, timing and sizes.',
            ),
            btn('Turn on sync', () => change(true), 'primary', 'RefreshCw'),
          ],
    enabled && others && btn('Check now', () => inbox.retry(), 'secondary', 'RefreshCw'),
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'What gets shared?'),
      stack(
        p(
          'Your linked devices get posts, profile details, pets, new messages, drafts, saved items and some settings. Your passphrase and unlock keys stay here.',
        ),
        fine(
          'Only your active devices can open these updates. This doesn’t deliver messages to friends.',
        ),
        fine(
          'If an update expires, reopen the sending device. To share older private items, send a private update.',
        ),
        link('guide.html#device-sync', 'How sync works'),
      ),
    ),
    others &&
      h(
        'details',
        { class: 'localSetup' },
        h('summary', null, 'Other ways to sync'),
        stack(
          btn(
            syncEnabled(s.prefs) ? 'Manage direct sync' : 'Connect while both devices are open',
            () => a.show('deviceSync', { direct: true }),
            'text',
          ),
          ...endpoints(s, s.user).map((slot) =>
            btn(
              'Send to ' + deviceName(s, slot),
              () => a.show('sendDevice', { slot }),
              'secondary',
              'Send',
            ),
          ),
          btn('Receive private update', () => a.show('receiveDevice'), 'secondary', 'FileUp'),
        ),
      ),
    enabled &&
      btn('Turn off automatic sync here', () => change(false), 'text danger', 'CircleStop'),
    enabled &&
      fine('Turning this off leaves updates already sent available until pickup or expiry.'),
    syncEnabled(s.prefs) && fine('Direct sync is also on. It works while both devices are open.'),
    btn('Done', () => a.back(), 'text'),
  )
}
