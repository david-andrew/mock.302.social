// SPDX-License-Identifier: AGPL-3.0-only
// A preset is a shortcut over the individual connection settings of this one
// browser. It adds no way to connect, never touches how the profile locks and
// is never stored itself, so what Settings shows always follows what is on.
import { configureMail, mailEnabled } from './message-inbox.js'
import {
  canOfferInbox,
  hasOtherDevice,
  resumeAutomatic,
  setAutomatic,
  setDeviceSync,
  syncChoice,
  syncEnabled,
  syncHeld,
} from './device-sync.js'
import { h, div, stack, title, sub, p, fine, strong, note, warn, btn, icon, toast } from './dom.js'

// Direct connections share a public history with other people. Turning them on
// needs its own review, so Automatic leaves them as they are.
const presets = {
  automatic: { sync: true, ice: true },
  private: { help: false, mail: false, sync: false, direct: false, live: false, ice: false },
}
const names = { automatic: 'Automatic', private: 'Private' }
const labels = {
  help: 'Share delivery checks',
  mail: 'Message delivery',
  sync: 'Sync between my devices',
  direct: 'Direct sync while both are open',
  live: 'Direct connections with people',
  ice: 'Google’s help with connecting',
}

export const canPreset = (s) => !s.demo && !!s.vault && !s.frozen && !s.closed

function currently(s, prefs) {
  return {
    ...(canOfferInbox(s)
      ? { sync: syncChoice(prefs), mail: mailEnabled(s), help: prefs.transport.has('deliveryHelp') }
      : {}),
    direct: syncEnabled(prefs),
    live: prefs.live,
    ice: prefs.transport.get('ice'),
  }
}

// A setting nobody has chosen yet follows the site's defaults. Those fit
// Automatic. Private only counts once every switch is really off.
export function planPreset(s, name, prefs = s.prefs) {
  const have = currently(s, prefs)
  const changes = Object.entries(presets[name])
    .filter(([key, to]) => key in have && (to ? have[key] === false : have[key] !== false))
    .map(([key, to]) => ({ key, from: have[key], to }))
  const held = name === 'automatic' && syncHeld(prefs) && changes.some((c) => c.key === 'sync')
  return { changes: held ? changes.filter((c) => c.key !== 'sync') : changes, held }
}

export function currentPreset(s) {
  return (
    Object.keys(presets).find((name) => {
      const { changes, held } = planPreset(s, name)
      return !changes.length && !held
    }) ?? 'custom'
  )
}

const set = {
  help: (s, prefs) => prefs.transport.delete('deliveryHelp'),
  mail: (s, prefs, on) => configureMail(prefs, on),
  sync: (s, prefs, on) => (on ? resumeAutomatic(s, prefs) : setAutomatic(prefs, false)),
  direct: (s, prefs, on) => setDeviceSync(prefs, on),
  live(s, prefs, on) {
    prefs.live = on
    prefs.transport.set('confirmSaves', false)
  },
  ice: (s, prefs, on) => prefs.transport.set('ice', on),
}

// Apply exactly what was on screen. Another tab may have changed a setting
// since, including a restore or a new relay turning sync off.
export function applyPreset(s, name, reviewed) {
  return s.changePreferences((prefs) => {
    if (!canPreset(s) || !s.browser) throw Error('Use your active profile to change this.')
    if (JSON.stringify(planPreset(s, name, prefs)) !== JSON.stringify(reviewed))
      throw Error('Your settings changed. Review them once more.')
    for (const { key, to } of reviewed.changes) set[key](s, prefs, to)
    if (name === 'private' && !prefs.transport.has('mail')) configureMail(prefs, false)
  })
}

function sentence(s, name) {
  if (name === 'private')
    return 'This device contacts no helper service until you ask it to. You send changes to your other devices yourself.'
  return canOfferInbox(s)
    ? 'Your devices keep each other up to date through our sync service. Nothing to manage.'
    : 'Connects with the usual helper services when needed. This site has no automatic sync between devices.'
}

export function presetControl(a) {
  const { s } = a
  if (!canPreset(s)) return null
  const heading = sub('How 302 runs on this device')
  // A relay is contacted for as long as the profile is open. Calling any
  // choice here private would be untrue.
  if (!s.browser)
    return h(
      'section',
      { class: 'presets', 'data-preset': 'relay' },
      heading,
      note(
        strong('Uses your shared service'),
        p(
          'It keeps this device up to date and is contacted whenever 302 is open. Manage it below in Chats and sharing.',
        ),
      ),
    )
  const current = currentPreset(s)
  const text = (name, detail) => h('span', null, strong(name), fine(detail))
  const chosen = (name, detail) =>
    h(
      'div',
      { class: 'preset', 'data-choice': current, 'aria-current': 'true' },
      icon('CircleCheck'),
      text(name, detail),
    )
  return h(
    'section',
    { class: 'presets', 'data-preset': current },
    heading,
    current === 'custom' && chosen('Custom', 'This device has its own mix of settings.'),
    Object.keys(presets).map((name) =>
      name === current
        ? chosen(names[name], sentence(s, name))
        : btn(
            [h('span', { class: 'presetMark' }), text(names[name], sentence(s, name))],
            () => a.show('preset', { name }),
            'preset',
            null,
            { 'aria-label': names[name], 'data-choice': name },
          ),
    ),
  )
}

function value(s, key, on) {
  if (key === 'sync' && on !== false && !hasOtherDevice(s)) return 'On once you add a device'
  return on === undefined ? 'Not chosen yet' : on ? 'On' : 'Off'
}

export function presetReview(a, m) {
  const { s } = a
  const name = names[m.name]
  if (!canPreset(s) || !s.browser)
    return stack(title(name), p('Use your active profile to change this.'))
  const plan = planPreset(s, m.name)
  const paired = hasOtherDevice(s)
  return stack(
    title(plan.changes.length ? 'Switch to ' + name + '?' : name),
    p(sentence(s, m.name)),
    plan.changes.length > 0 &&
      h(
        'dl',
        { class: 'presetChanges' },
        plan.changes.map(({ key, from, to }) =>
          h(
            'div',
            { 'data-setting': key },
            h('dt', null, labels[key]),
            h('dd', null, h('span', null, value(s, key, from)), ' → ', strong(value(s, key, to))),
          ),
        ),
      ),
    plan.held &&
      div(
        'warning presetHeld',
        strong('Sync between your devices stays off'),
        p(
          'It was turned off here earlier, for example after restoring a backup or leaving a shared service. Check that this device is up to date, then turn it on yourself.',
        ),
        paired && btn('Sync my devices', () => a.show('deviceSync'), 'text', 'RefreshCw'),
      ),
    m.name === 'private' &&
      paired &&
      warn(
        'Until you sync, this device also won’t hear about a lock or removal from your other devices.',
      ),
    m.name === 'private' &&
      fine(
        'Linking up and other things you start yourself still use the connection service. 302 still loads and updates from this website.',
      ),
    plan.changes.some((c) => c.key === 'ice' && c.to) &&
      fine('Google sees your internet address when it helps you connect.'),
    fine(
      'This changes only this device. ' +
        (paired ? 'Your other devices keep their own choice. ' : '') +
        'Your passphrase and automatic lock stay as they are.',
    ),
    plan.changes.length > 0 &&
      btn(
        'Use ' + name,
        async () => {
          await applyPreset(s, m.name, plan)
          if (a.modal === m) a.back()
          toast(
            plan.held ? 'Saved. Sync between your devices is still off.' : name + ' is on here.',
          )
        },
        'primary',
        'Check',
      ),
    btn(plan.changes.length ? 'Cancel' : 'Done', () => a.back(), 'text'),
  )
}
