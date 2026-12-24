// SPDX-License-Identifier: AGPL-3.0-only
import { automaticSync } from './device-sync.js'
import { leaveAlerts } from './alerts.js'

import {
  h,
  title,
  stack,
  note,
  p,
  strong,
  check,
  label,
  form,
  submit,
  btn,
  warn,
  fine,
  input,
  link,
  area,
  copyText,
  download,
  toast,
} from './dom.js'

// A collapsed optional setup must never cause a new profile or linked device
// to publish. The submit handlers check .open as well as the consent field.
export function optionalRelay({ linked = false, onClose } = {}) {
  const url = input('relay', 'https://relay.example.org', { type: 'url', autocomplete: 'off' })
  return h(
    'details',
    {
      class: 'localSetup signupSetup',
      ontoggle: ({ currentTarget }) => {
        if (currentTarget.open) return
        url.value = ''
        for (const box of currentTarget.querySelectorAll('[type=checkbox]')) box.checked = false
        onClose?.()
      },
    },
    h('summary', null, 'Advanced setup'),
    p(
      linked
        ? 'Leave this blank unless your original device uses a shared relay. Check its address in Settings.'
        : 'Leave this blank unless someone gave you a public relay address.',
    ),
    !linked && p('Have a group invitation? Open it before linking a person or adding a device.'),
    label(linked ? 'Relay address' : 'Public relay address', url),
    linked && check('restricted', 'My relay is invitation-only. Sign in with this linked device.'),
    check(
      'publish',
      linked
        ? 'I checked this address in Settings. Anyone with relay access can see profiles, public posts, links, reports, blocks and who messaged whom.'
        : 'I understand anyone can download my profile, posts, links, reports and blocks from this relay and see who messaged whom.',
    ),
  )
}

const guide = () => link('guide.html#relays', 'How shared relays work')
const count = (n) => n.toLocaleString() + (n === 1 ? ' signed change' : ' signed changes')
const address = (value) => h('bdi', { dir: 'ltr', class: 'selectable' }, value)
const privacy = () =>
  warn(
    'Anyone with relay access can download public history, including profiles, old posts, links, reports, blocks and who messaged whom. Your private keys and drafts stay here.',
  )
const otherTabs = () =>
  fine(
    'Save your work and close other tabs first. Switching ends calls, turns off direct connections and locks other tabs. Your other devices keep their own settings.',
  )

export function relaySettings(a, m, signal) {
  const { s } = a
  const tip = s.net.tip
  const offline = s.offline
  m.keep = () => s.net.tip === tip && s.offline === offline
  if (!s.browser)
    return stack(
      title('Shared relay'),
      note(
        strong(s.restricted ? 'Invitation-only service' : 'Connected service'),
        p(address(s.base || location.origin)),
      ),
      s.restricted && btn('Service status', () => a.show('serviceStatus'), 'secondary', 'Radio'),
      s.restricted &&
        s.primary &&
        !offline &&
        !s.frozen &&
        s.access?.canInvite &&
        btn('Invite a friend', () => a.show('invitePerson'), 'primary', 'UserRoundPlus'),
      offline
        ? warn(
            'We can’t confirm the latest history here. Check with a contact before publishing elsewhere.',
          )
        : fine('Your browser has ' + count(s.net.events.size) + '.'),
      p(
        'Stop using this relay on this device and keep your profile, contacts and drafts. After leaving, check the last change before you publish again.',
      ),
      warn(
        'Leaving can’t erase earlier copies. To reach people who stay here, you’ll need to exchange updates another way.',
      ),
      otherTabs(),
      s.restricted &&
        fine(
          'Leaving also stops chat alerts on this browser. If you’re offline, check notification permissions too.',
        ),
      btn(
        'Check for updates',
        async () => {
          await s.refresh()
          if (a.modal === m) toast('Checked for updates.')
        },
        'secondary',
        'RefreshCw',
      ),
      form(
        async () => {
          if (s.restricted) await leaveAlerts(s)
          const next = await s.moveRelay(tip, null, signal)
          a.open(next)
        },
        check('leave', 'Keep the copy on this device and stop using this relay.', {
          required: true,
        }),
        submit('Switch to browser only', 'WifiOff', 'secondary'),
      ),
      guide(),
    )
  if (m.plan && tip !== m.plan.tip) {
    delete m.plan
    m.changed = true
  }
  if (m.setup) return prepareRelay(a, m, signal)
  if (m.plan) {
    const plan = m.plan
    const review = s.restoring
    return stack(
      title('History matches'),
      address(plan.base),
      note(
        strong('Your signed history is here.'),
        p(plan.added ? count(plan.added) + ' to add.' : 'No additional changes.'),
      ),
      plan.differentOrder &&
        fine(
          'Some changes arrived in a different order. We’ll keep the order on this device and track the relay separately.',
        ),
      !plan.active
        ? warn('This relay has a signed conflict or removal. Your profile will be read-only here.')
        : plan.changed &&
            warn('This copy has newer changes signed by your device. Review them before posting.'),
      review
        ? p(
            'Check your last signed change against this copy. You’ll keep using this browser. Nothing will be posted to the relay.',
          )
        : [
            p(
              'New posts and updates will go through this relay. The check so far only downloaded records.',
            ),
            automaticSync(s) &&
              fine(
                'Switching turns off automatic device sync here. Set up the same relay on your other devices for new posts and messages.',
              ),
            privacy(),
            otherTabs(),
          ],
      form(
        async () => {
          if (review) {
            await s.inspectRelay(plan, signal)
            if (a.modal === m) a.back()
            return
          }
          const next = await s.moveRelay(tip, plan, signal)
          a.open(next)
          if (!next.frozen) toast('Using the shared relay. Direct connections are off.')
        },
        check(
          'trust',
          review
            ? 'I trust this source for this check.'
            : 'I trust this relay to publish my updates.',
          { required: true },
        ),
        submit(
          review ? 'Check and add changes' : 'Use this relay',
          review ? 'RefreshCw' : 'Network',
        ),
      ),
      btn(
        'Choose another address',
        () => {
          delete m.plan
          a.renderModal()
        },
        'text',
        'ArrowLeft',
      ),
      guide(),
    )
  }
  return stack(
    title(s.restoring ? 'Check with a relay' : 'Shared relay'),
    m.changed && note('Your history changed. Check the relay again.'),
    s.restoring
      ? p('Use the address of a relay that already has your signed history.')
      : [
          note(
            strong(automaticSync(s) ? 'Syncing your own devices' : 'Saved in this browser'),
            p(
              'You can keep exchanging updates directly. A shared relay lets you publish and get updates automatically.',
            ),
          ),
          p(
            'Choose a relay with every signed change you already have. We’ll check it before switching.',
          ),
        ],
    form(
      async (d) => {
        const plan = await s.checkRelay(d.get('server').trim(), !!d.get('restricted'), signal)
        if (signal.aborted || a.modal !== m) return
        m.plan = plan
        a.renderModal()
      },
      label(
        'Relay address',
        input('server', 'https://relay.example.org', {
          required: true,
          type: 'url',
          autocomplete: 'off',
          spellcheck: 'false',
          value: m.address ?? '',
          oninput: (e) => (m.address = e.target.value),
        }),
      ),
      check(
        'restricted',
        'I already joined this invitation-only service. Sign in with my device to check it.',
        {
          checked: m.restricted,
          onchange: (e) => {
            m.restricted = e.target.checked
          },
        },
      ),
      fine(
        'Checking downloads public records. The service sees your internet address. Signing in also identifies your profile. No history is uploaded.',
      ),
      submit('Check relay', 'Search', 'secondary'),
    ),
    !s.frozen &&
      btn(
        'Prepare a new relay',
        () => {
          m.setup = true
          a.renderModal()
        },
        'text',
        'FileDown',
      ),
    !s.frozen &&
      h(
        'a',
        { href: 'host.html', class: 'text', target: '_blank', rel: 'noreferrer' },
        'Host a new invitation-only group',
      ),
    guide(),
  )
}

function prepareRelay(a, m, signal) {
  const { s } = a
  const data = m.seed
  const retry = () => {
    delete m.seed
    a.renderModal()
  }
  if (s.frozen || (data && data.tip !== s.net.tip))
    return stack(
      title('Network changed'),
      warn('Get the latest updates before creating your relay.'),
      !s.frozen && btn('Prepare again', retry, 'secondary'),
    )
  if (!data)
    return stack(
      title('Prepare a new relay'),
      p(
        'For people who run their own server. Start an empty relay from this browser’s signed history. No server will be started here.',
      ),
      note(count(s.net.events.size), ' · ', s.net.people.size.toLocaleString(), ' profiles'),
      privacy(),
      fine(
        'Discuss this with the people involved. Get the latest updates first and wait to publish more changes until you switch.',
      ),
      form(
        async () => {
          await s.refresh()
          if (signal.aborted) return
          const data = await s.packet()
          if (signal.aborted || a.modal !== m) return
          m.seed = data
          a.renderModal()
        },
        check('permission', 'I intend to share this public history on a relay I run.', {
          required: true,
        }),
        submit('Prepare relay files', 'FileDown'),
      ),
      guide(),
    )
  // Only two canonical public IDs enter the example command. The selected
  // service, user names and arbitrary profile content never enter the shell.
  const settings = JSON.stringify({ root: data.sender, tip: data.tip })
  const command =
    "node examples/init-relay.js --public-history 302-update.llap new.sqlite '" + settings + "'"
  const current = () => {
    if (signal.aborted || s.frozen || s.net.tip !== data.tip)
      throw Error('Your network changed. Prepare the files again.')
  }
  return stack(
    title('Set up your relay'),
    p(
      'Save the signed file. In your LLAP checkout, run the setup command next to it. Use a new database name. Keep both files outside your public website.',
    ),
    btn(
      'Save signed file',
      () => {
        current()
        download('302-update.llap', JSON.stringify(data))
      },
      'primary',
      'FileDown',
    ),
    btn(
      'Copy setup command',
      () => {
        current()
        return copyText(command)
      },
      'secondary',
      'Copy',
    ),
    h(
      'details',
      { class: 'localSetup' },
      h('summary', null, 'Read the command'),
      area('setup', '', {
        readonly: true,
        rows: 7,
        spellcheck: 'false',
        value: command,
        'aria-label': 'Setup command',
      }),
    ),
    note('This prepares the database only. Once your service is available, check it here.'),
    btn(
      'Check an address',
      () => {
        delete m.setup
        retry()
      },
      'secondary',
      'Network',
    ),
    link(
      'https://github.com/david-andrew/llap#start-a-new-relay-from-a-browser-network',
      'Relay setup instructions',
    ),
  )
}
