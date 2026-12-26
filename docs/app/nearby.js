// SPDX-License-Identifier: AGPL-3.0-only
import { nearbyCode } from '../protocol/nearby.js'
import { encounterHandshake, invitationText, offerHistoryReuse } from '../protocol/encounter.js'

// Gather once. No server or trickle messages are needed. Browsers may hide
// every usable interface or the access point may isolate its clients.
async function description(pc) {
  await pc.setLocalDescription()
  if (pc.iceGatheringState !== 'complete')
    await new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer)
        pc.onicegatheringstatechange = null
        resolve()
      }
      const timer = setTimeout(finish, 2400)
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') finish()
      }
    })
  // Avoid sharing extra (TCP) candidates that don't help on a LAN.
  return pc.localDescription.sdp
    .split('\r\n')
    .filter((line) => !line.startsWith('a=candidate:') || / 1 udp /i.test(line))
    .join('\r\n')
}

export function nearby(me, context, signal, opened, failed) {
  const pc = new RTCPeerConnection({ iceServers: [] })
  const channel = pc.createDataChannel(context.ticket ? 'llap-near/1' : 'llap-device/1', {
    negotiated: true,
    id: 0,
    ordered: true,
  })
  const link = { pc, channel, prepare, accept, close, release }
  let stopped = false
  function release() {
    stopped = true
    channel.onopen = channel.onerror = channel.onclose = pc.onconnectionstatechange = null
    signal.removeEventListener('abort', close)
  }
  function close() {
    release()
    pc.close()
  }
  function fail() {
    if (stopped) return
    close()
    failed(link)
  }
  signal.addEventListener('abort', close, { once: true })
  if (signal.aborted) close()
  pc.ondatachannel = (e) => e.channel.close()
  channel.onopen = () => opened(link)
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') fail()
  }
  channel.onclose = channel.onerror = fail
  async function prepare(remote, offer) {
    if (remote) {
      link.peer = remote.peer
      link.remote = remote.sdp
      await pc.setRemoteDescription({ type: 'offer', sdp: remote.sdp })
    }
    const sdp = await description(pc)
    link.sdp = context.ticket ? offerHistoryReuse(sdp) : sdp
    link.code = await nearbyCode(me, context, link.sdp, offer)
    return link.code
  }
  async function accept(remote) {
    link.peer = remote.peer
    link.remote = remote.sdp
    await pc.setRemoteDescription({ type: 'answer', sdp: remote.sdp })
  }
  return link
}

// Reuse the normal authenticated encounter, over the provisional channel.
// Each side checks the exact description it scanned, then hands off to
// the ordinary word comparison and mutual release gate.
export function authenticate(s, ticket, link, ready, fail) {
  const { channel, peer, pc } = link
  const host = pc.localDescription.type === 'offer'
  let auth,
    step = 0,
    busy = false
  const check = (ok) => {
    if (!ok) throw Error('The two codes don’t match. Start again together.')
  }
  const finish = () => {
    check(auth.complete && auth.allowed())
    channel.onmessage = null
    link.release()
    ready({ channel, pc, peer, meeting: auth.meeting, outgoing: !host })
  }
  async function read(data) {
    check(!busy && typeof data === 'string' && data.length <= 124000)
    busy = true
    if (host) {
      if (step === 0) {
        await auth.read(data)
        check(invitationText(auth.peer) === invitationText(peer))
        channel.send(await auth.write(link.sdp))
      } else {
        check((await auth.read(data)) === link.remote)
        channel.send('ready')
        finish()
      }
    } else if (step === 0) {
      auth = encounterHandshake(s.net, s.me, ticket, peer, data)
      channel.send(await auth.write())
    } else if (step === 1) {
      check((await auth.read(data)) === link.remote)
      channel.send(await auth.write(link.sdp))
    } else {
      check(data === 'ready')
      finish()
    }
    step++
    busy = false
  }
  channel.onmessage = (event) => void read(event.data).catch(fail)
  if (host) {
    auth = encounterHandshake(s.net, s.me, ticket)
    channel.send(auth.challenge)
  }
}
