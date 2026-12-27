// SPDX-License-Identifier: AGPL-3.0-only
import { automaticSync, chooseAutomatic, hasOtherDevice, syncEnabled } from './device-sync.js'
import { deviceName } from './device-names.js'
import { endpoints } from './live.js'
import { h, p, title, strong, fine, stack, div, btn, link, toast } from './dom.js'

const labels = {
  off: 'Sync is paused',
  sending: 'Syncing changes…',
  changed: 'Checking for changes…',
  offline: 'Offline · Saved here',
  tab: 'Syncing in another tab',
  waiting: 'Update ready',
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
  if (inbox.state === 'waiting') return 'Waiting for pickup'
  return labels[inbox.state]
}

// Routine progress belongs in Devices. A failed exchange can change state
// without a new app render, including when a background retry succeeds.
const problems = {
  offline: 'Offline. Your devices will sync when you reconnect.',
  busy: 'Device sync is delayed. We’ll retry automatically.',
  unavailable: 'Can’t sync your devices yet. We’ll retry automatically.',
  invalid: 'Couldn’t verify a device update.',
  size: 'This update is too large to sync automatically.',
  storage: 'Device sync needs more storage space.',
}

export function syncProblem(a, signal) {
  const text = h('span', { role: 'status' })
  const line = div(
    'syncProblem',
    text,
    btn('Review sync', () => a.show('deviceSync'), 'text', 'RefreshCw'),
  )
  const draw = () => {
    const problem = problems[a.inbox.state]
    line.hidden = !problem
    text.textContent = problem ?? ''
  }
  const unsubscribe = a.inbox.subscribe(draw)
  signal.addEventListener('abort', unsubscribe, { once: true })
  draw()
  return line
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
  const retry = btn(
    'Check now',
    async () => {
      const result = await inbox.checkNow()
      if (signal.aborted || a.modal !== m) return
      if (result === 'checking') toast('Already checking for changes.')
      else if (result === 'busy')
        toast('The sync service is busy. We’ll check again automatically.')
      else if (result === 'waiting') toast('Checked just now. Updates are ready for pickup.')
      else if (result === 'saved') toast('Checked just now. Your changes are saved on all devices.')
      else toast(problems[result] ?? inboxLabel(inbox))
    },
    'secondary',
    'RefreshCw',
    { 'data-progress': 'Checking…' },
  )
  const storage = btn('Review storage', () => a.show('storage'), 'text', 'HardDrive')
  function render() {
    const state = inbox.state
    retry.hidden = state === 'offline'
    storage.hidden = state !== 'storage'
    panel.replaceChildren(
      strong(inboxLabel(inbox)),
      ...[...inbox.details].map(([slot, status]) =>
        fine(deviceName(s, slot) + ' · ' + labels[status]),
      ),
    )
    instructions.textContent =
      {
        waiting:
          'You can close this tab. Each device picks up the changes when you unlock 302. Updates wait up to 7 days.',
        saved: 'Your other devices have confirmed saving these changes.',
        sending: 'Keep this tab open while it sends.',
        offline: 'Your changes are saved here. Sync will try again when you’re online.',
        busy: 'Your copy is safe here. We’ll try again automatically.',
        unavailable: 'Your copy is safe here. Check your connection or try again later.',
        invalid:
          'Update 302 on both devices. If this keeps happening, choose Other ways to sync below.',
        size: 'Choose Other ways to sync below to send a private update or connect both devices directly.',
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
            p('Sync is off on this device. Turn it on to pick up changes from your other devices.'),
            fine(
              'The service holds encrypted updates for up to 7 days. It can see network addresses, timing and sizes.',
            ),
            btn('Turn on sync', () => change(true), 'primary', 'RefreshCw'),
          ],
    enabled && others && [retry, storage],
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
