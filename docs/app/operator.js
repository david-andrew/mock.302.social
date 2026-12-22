// SPDX-License-Identifier: AGPL-3.0-only

import { networkPin } from '../protocol/network-file.js'
import { refreshAt } from './pending.js'
import {
  area,
  btn,
  copyText,
  download,
  fine,
  form,
  h,
  label,
  link,
  note,
  p,
  stack,
  strong,
  submit,
  title,
  warn,
} from './dom.js'

const windows = [
  [15, '15 minutes'],
  [60, '1 hour'],
  [240, '4 hours'],
  [1440, '1 day'],
]
const guide = () => link('guide.html#my-app', 'How to connect my app')
const fullDate = (until) =>
  new Date(until).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

// This export never goes to a remote party automatically. Only an operator
// setting up their own relying site needs the exact public file and settings.
export function operator(a, m, signal) {
  const { s } = a
  if (!s.browser || s.demo || s.frozen)
    return warn('Use an active browser profile to prepare this file.')
  const { data, pin } = m
  m.keep = () => m.preparing || (!s.frozen && (!pin || s.net.tip === pin.tip))
  const restart = () => {
    delete m.pin
    delete m.data
    a.renderModal()
  }
  if (pin) {
    const expired = Date.now() >= pin.until
    if (expired || s.net.tip !== pin.tip) {
      return stack(
        title(expired ? 'Time’s up' : 'Your network changed'),
        warn(
          'Prepare a new file and matching settings. If your app is using an earlier copy, stop it or replace both together.',
        ),
        btn('Prepare another copy', restart, 'secondary', 'FileDown'),
        guide(),
      )
    }
    refreshAt(signal, pin.until, () => a.renderModal())
    const check = () => {
      if (signal.aborted || s.frozen || pin.tip !== s.net.tip || Date.now() >= pin.until)
        throw Error('Prepare a new network file with fresh settings.')
    }
    const settings = JSON.stringify(pin)
    return stack(
      title('Your network file'),
      note(strong('Use until ' + fullDate(pin.until) + '. '), 'This copy will miss later changes.'),
      p('For an app you run. Use both parts together, outside the public website.'),
      btn(
        '1 · Save network file',
        () => {
          check()
          download('302-update.llap', JSON.stringify(data))
        },
        'primary',
        'FileDown',
      ),
      btn(
        '2 · Copy settings',
        () => {
          check()
          return copyText(settings)
        },
        'secondary',
        'Copy',
      ),
      h(
        'details',
        { class: 'localSetup' },
        h('summary', null, 'Select settings manually'),
        label(
          'App settings',
          area('networkPin', '', { readonly: true, value: settings, rows: 5, spellcheck: 'false' }),
        ),
      ),
      fine(
        'The deadline tells your app when to stop using this file. Anyone with a copy can still read or share the history.',
      ),
      guide(),
      btn('Choose a different time', restart, 'text', 'CalendarDays'),
    )
  }
  m.minutes ??= 60
  return stack(
    title('Use in an app I run'),
    p(
      'Your app can check whether someone is linked to ',
      strong(s.person(a.me).name),
      '. It can use a saved copy for a short time, even without a relay.',
    ),
    warn(
      'The file contains your whole public history, including profiles, past links, reports, blocks and who messaged whom. Only give it to a service you control. Never send a backup.',
    ),
    form(
      async () => {
        m.preparing = true
        try {
          await s.refresh()
          if (signal.aborted) return
          const data = await s.packet()
          if (signal.aborted) return
          if (data.tip !== s.net.tip || s.frozen) throw Error('Your network changed. Try again.')
          const pin = networkPin({
            root: data.sender,
            tip: data.tip,
            until: Date.now() + m.minutes * 60000,
          })
          Object.assign(m, { data, pin })
        } finally {
          m.preparing = false
        }
        a.renderModal()
      },
      label(
        'Let my app use this copy for',
        h(
          'select',
          {
            name: 'minutes',
            onchange: (e) => {
              m.minutes = Number(e.target.value)
            },
          },
          windows.map(([n, name]) => h('option', { value: n, selected: n === m.minutes }, name)),
        ),
      ),
      fine(
        'A saved copy can miss a block or a new link. Get the latest updates first. Choose the shortest time that works.',
      ),
      submit('Prepare network file', 'FileDown'),
    ),
    guide(),
  )
}
