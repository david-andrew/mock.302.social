// SPDX-License-Identifier: AGPL-3.0-only

import { quickMethods, unlockLabel } from './access-methods.js'
import { receiveRequest } from '../protocol/approval.js'
import { answerRequest } from '../protocol/membership.js'
import { canSign } from '../protocol/devices.js'
import { stored } from './store.js'
import { unlock } from './vault.js'
import { openDeviceSnapshot } from './device-pages.js'
import {
  h,
  logo,
  p,
  strong,
  stack,
  note,
  warn,
  fine,
  form,
  label,
  input,
  submit,
  btn,
  errorText,
} from './dom.js'

// Dedicated approval window. Never open a relay or offer signup here.
// Even an already unlocked app tab must approve this exact request afresh.
const root = document.getElementById('approval')
const heading = (text) => h('h1', null, text)
function stopped(message) {
  root.replaceChildren(
    logo(),
    heading('No proof shared'),
    p(message),
    btn('Close window', () => window.close(), 'secondary'),
  )
}
async function start() {
  const channel = await receiveRequest()
  const { request, signal } = channel
  const origin = h('bdi', { class: 'proofOrigin', dir: 'ltr' }, request.origin)
  const recipient = note(strong('Requesting site'), origin)
  const changes = globalThis.BroadcastChannel ? new BroadcastChannel('302-device') : null
  let finished = false
  signal.addEventListener(
    'abort',
    () => {
      changes?.close()
      if (!finished)
        stopped('The request expired or was closed. Start again on the requesting site.')
    },
    { once: true },
  )
  const cancel = () => {
    finished = true
    channel.cancel()
    stopped('You can close this window.')
  }
  if (changes)
    changes.onmessage = (e) => {
      if (e.data === 'lock') cancel()
    }
  const decline = btn('Cancel', cancel, 'secondary')
  const v = await stored()
  if (signal.aborted) return
  if (!v?.history) {
    root.replaceChildren(
      logo(),
      heading('Use your original device'),
      recipient,
      p(
        'Open the requesting site in the browser where you started your 302.social profile. No information has been shared.',
      ),
      decline,
    )
    return
  }
  async function verifyHere() {
    const latest = await stored()
    if (
      signal.aborted ||
      latest?.id !== v.id ||
      latest?.history?.iv !== v.history.iv ||
      latest.password.data !== v.password.data ||
      latest.unlockRevision !== v.unlockRevision ||
      latest.passkey?.credential !== v.passkey?.credential
    )
      throw Error('Your profile was locked or changed. Start again on the other site.')
  }
  async function review(password, credential) {
    const me = await unlock(v, password, credential)
    const { net, state } = await openDeviceSnapshot(me, v.history)
    await verifyHere()
    if (me.device) throw Error('Only the original device can share this proof.')
    if (!canSign(net, me) || new Map(state.recovery ?? []).has('restoring'))
      throw Error('This profile is paused. Check your status in 302.social first.')
    const approve = btn(
      'Share one-time proof',
      async () => {
        await verifyHere()
        const proof = await answerRequest(me, request)
        await verifyHere()
        finished = true
        channel.respond(proof)
        root.replaceChildren(
          logo(),
          heading('Proof shared'),
          recipient,
          p('Return to the requesting site.'),
          btn('Close window', () => window.close(), 'secondary'),
        )
      },
      'primary',
      'ShieldCheck',
    )
    root.replaceChildren(
      logo(),
      heading('Share a proof?'),
      recipient,
      stack(
        strong('Your profile on this device'),
        h('bdi', null, net.people.get(me.id).name),
        h('code', { class: 'selectable' }, me.id),
      ),
      p(
        'This site will receive the public ID above and a signed answer to its request. Your name, links, messages and private keys stay here.',
      ),
      warn(
        'Your ID stays the same across sites. Only continue if you started this check and recognize the address.',
      ),
      approve,
      decline,
    )
    decline.focus({ preventScroll: true })
  }
  root.replaceChildren(
    logo(),
    heading('Verify for another site'),
    recipient,
    p('Unlock your profile here to review the request. Nothing is sent until you approve.'),
    stack(
      // A service-backed profile must check for lock requests before quick
      // unlock. This private window deliberately has no network connection.
      !v.browser &&
        v.passkey &&
        fine(
          'Use your passphrase here. This window can’t check your service for a lock request, so quick unlock is off.',
        ),
      v.browser &&
        quickMethods(v).map((item) =>
          btn(
            unlockLabel(item),
            () => review(undefined, item.credential),
            'secondary',
            'Fingerprint',
          ),
        ),
      form(
        (d) => review(d.get('password')),
        label(
          '302.social passphrase',
          input('password', 'Your passphrase', {
            type: 'password',
            required: true,
            autocomplete: 'current-password',
          }),
        ),
        submit('Unlock to review', 'LockKeyhole'),
      ),
    ),
    decline,
    fine(
      'Request expires at ' +
        new Date(request.until).toLocaleTimeString() +
        '. Only use this window on your usual 302.social address.',
    ),
  )
}
start().catch((e) => stopped(errorText(e)))
