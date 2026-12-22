// SPDX-License-Identifier: AGPL-3.0-only
import { identity, encrypt } from '../protocol/events.js'
import { Network } from '../protocol/network.js'
import { prepareMail } from '../protocol/mail.js'
import { consensus } from '../protocol/consensus.js'
import { translation } from '../protocol/translations.js'
import { tools } from '../protocol/tools.js'
import { bonds, offerBond, acceptBond } from '../protocol/bonds.js'

export const names = [
  'Alex',
  'Maya',
  'Jon',
  'Leila',
  'Sam',
  'Nina',
  'David',
  'Eli',
  'Bea',
  'Val',
  'Zara',
  'Robin',
  'Kit',
]
export async function example() {
  const net = new Network()
  const keys = await Promise.all(names.map(() => identity()))
  const me = keys[0]
  const stamp = Date.now()
  const mins = 60_000,
    day = 1440 * mins
  async function add(i, b, age) {
    return net.ingest(await net.make(keys[i], b, Math.round(stamp - age)))
  }
  for (const [i, name] of names.entries()) {
    const k = keys[i]
    await add(
      i,
      {
        type: 'profile',
        name,
        bio: '',
        box: k.box,
      },
      180 * day,
    )
  }
  for (const [i, j] of [
    [11, 12],
    [0, 1],
    [0, 2],
    [0, 4],
    [0, 6],
    [0, 9],
    [1, 3],
    [2, 3],
    [4, 5],
    [4, 8],
    [5, 7],
    [6, 7],
    [9, 7],
    [3, 10],
    [8, 10],
    [1, 9],
  ]) {
    const age = (i === 0 && j === 6 ? 104 : 40 - i - j) * day
    for (const [u, v] of [
      [i, j],
      [j, i],
    ])
      await add(u, { type: 'meet', to: keys[v].id, epoch: [] }, age)
  }
  const posts = [
    [
      1,
      'Anyone want to walk down to the river before breakfast?',
      'Outdoors',
      'Yosemite Valley, CA',
      12,
    ],
    [
      2,
      'Does anyone have a sewing machine we could use at the repair café on Saturday?',
      'Community',
      'Oakland, CA',
      37,
    ],
    [5, 'How much coffee do you use for one cup? Mine keeps coming out bitter.', 'Coffee', '', 87],
    [3, 'Which side of the bridge do bikes use on weekends?', 'Cycling', 'Golden Gate Bridge', 142],
    [4, 'Could I borrow a pair of binoculars this weekend?', 'Outdoors', 'Berkeley, CA', 248],
    [9, 'Does anyone still have a slide projector?', 'Photography', 'Nevada', 630],
    [7, 'Which used bookstores have a good poetry section?', 'Books', 'San Francisco, CA', 730],
    [
      10,
      'What time does the upstairs reading room close on Fridays?',
      'Books',
      'Oakland, CA',
      1600,
    ],
    [8, 'I’ve got some basil seeds left. Anyone want them?', 'Community', 'Berkeley, CA', 2400],
    [
      6,
      'I made a map of the public bike pumps around town. I’m still missing a few in West Oakland. Any leads?',
      'Cycling',
      'Oakland, CA',
      3200,
    ],
  ]
  const posted = []
  for (const [n, [i, text, topic, place, minutes]] of posts.entries()) {
    const post = await add(i, { type: 'post', text, topic, place }, minutes * mins)
    posted.push(post.id)
    for (const j of [[3, 4], [4, 5, 8], [], [2], [3], [], [9, 10]][n] ?? [])
      if (j !== i) await add(j, { type: 'vote', parent: post.id, value: 1 }, (minutes - 1) * mins)
    if (n === 0 || n === 1) {
      const r = await add(
        3,
        {
          type: 'reply',
          text: n ? 'I can bring my machine! Do we have power?' : 'By Sentinel Beach?',
          parent: post.id,
        },
        (minutes - 4) * mins,
      )
      await add(
        i,
        {
          type: 'reply',
          parent: r.id,
          text: n
            ? 'Yes, there are outlets along the back wall.'
            : 'Yes! Just a short walk upstream from the picnic area.',
        },
        (minutes - 6) * mins,
      )
      await add(
        4,
        {
          type: 'reply',
          parent: post.id,
          text: n ? 'Count me in for bike repairs.' : 'I’m in. What time?',
        },
        (minutes - 8) * mins,
      )
      await add(2 + n, { type: 'vote', parent: r.id, value: 1 }, (minutes - 9) * mins)
    }
  }
  for (const [article, author, text] of [
    [
      2,
      4,
      '15 g to 250 g water. I write it on the bag so I can remember which beans needed a little more.',
    ],
    [2, 0, 'We should have a taste test at the repair café.'],
    [6, 9, 'How about the little one by the park?'],
    [6, 10, 'Try the library sale for local poets.'],
  ]) {
    await add(
      author,
      { type: 'reply', parent: posted[article], text },
      (posts[article][4] - author - 3) * mins,
    )
  }
  await add(
    1,
    await encrypt(keys[1], me.id, me.box, 'Want to join us for the next photo walk?'),
    42 * mins,
  )
  await add(
    0,
    await encrypt(me, keys[1].id, keys[1].box, 'Yes! Sunday morning works for me.'),
    30 * mins,
  )
  const group = [me.id, keys[1].id, keys[2].id]
  const invitation = await add(
    2,
    await prepareMail(net, keys[2], group, {
      mode: 'letter',
      group: 'Sunday photo walk',
      subject: 'A short route by the bay',
      text: 'How about meeting by the ferry building at nine?\n\nWe can follow the water toward the marina and stop at the pier to trade cameras. I’ll bring the little film camera with the sticky shutter.\n\nIf the fog sticks around, let’s go straight to the bakery instead.\n\nJon',
    }),
    20 * mins,
  )
  await add(
    1,
    await prepareMail(net, keys[1], group, {
      mode: 'message',
      group: 'Sunday photo walk',
      reply: invitation.id,
      text: 'See you at nine! I’ll bring a spare roll of film.',
    }),
    15 * mins,
  )
  await add(
    11,
    {
      type: 'post',
      topic: 'Transit',
      place: 'San Francisco, CA',
      text: 'Is there room for bikes on the first ferry?',
    },
    18 * mins,
  )
  await add(
    12,
    { type: 'post', topic: 'Garden', place: '', text: 'The first lemons of the season are here.' },
    16 * mins,
  )
  const claim = (i, value, minutes) => add(i, consensus.event(value), minutes * mins)
  const vote = (i, point, position) =>
    claim(i, { type: 'stance', point: point.id, position, revision: 1 }, 1)
  const reading = await claim(
    7,
    {
      type: 'claim',
      text: 'The upstairs reading room stays open until 8 on weekdays.',
      target: posted[7],
      source: 'The weekly schedule by the entrance.',
    },
    130,
  )
  const exception = await claim(
    3,
    {
      type: 'point',
      relation: 'challenge',
      parent: reading.id,
      text: 'It closes at 5 on Fridays. I arrived at 5:30 last Friday and the stairs were roped off.',
      source: 'Friday’s notice at the foot of the stairs.',
    },
    106,
  )
  await claim(
    6,
    {
      type: 'point',
      relation: 'steelman',
      parent: exception.id,
      text: 'There may be two schedules here. The building stays open later than the upstairs room.',
    },
    95,
  )
  await claim(
    2,
    {
      type: 'point',
      relation: 'support',
      parent: reading.id,
      text: 'I stayed until 8 twice this week, on Tuesday and Thursday.',
    },
    88,
  )
  await claim(
    1,
    {
      type: 'point',
      relation: 'alternative',
      parent: reading.id,
      text: 'A narrower claim we can check is whether the room stays open until 8 Monday through Thursday.',
    },
    80,
  )
  const repair = await claim(
    2,
    {
      type: 'claim',
      target: posted[1],
      text: 'Taking walk-ins alongside bookings would make the repair café easier to use.',
      source: 'Last month, several people left when they saw a full sign-up sheet.',
    },
    21,
  )
  await claim(
    9,
    {
      type: 'point',
      relation: 'challenge',
      parent: repair.id,
      text: 'People on a lunch break need to know when a repair will start. Could we reserve half the slots?',
    },
    18,
  )
  for (const [p, agree, unsure, disagree] of [
    [reading, [2, 4], [9], [1, 6]],
    [exception, [1, 2, 4, 9], [5], []],
    [repair, [1, 4, 6, 9], [7], [3]],
  ]) {
    for (const [position, group] of [
      ['agree', agree],
      ['unsure', unsure],
      ['disagree', disagree],
    ])
      for (const i of group) await vote(i, p, position)
  }
  const trans = (i, value) => add(i, translation.event(value), 2 * mins)
  for (const [index, language, requesters] of [
    [0, 'es', [3, 5, 7]],
    [1, 'fr', [1, 8]],
    [7, 'zh-Hans', [2]],
  ]) {
    for (const i of requesters)
      await trans(i, {
        type: 'request',
        target: posted[index],
        language,
        active: true,
        revision: 1,
      })
  }
  const spanish = await trans(4, {
    type: 'version',
    target: posted[0],
    language: 'es',
    text: '¿Alguien quiere ir caminando al río antes de desayunar?',
  })
  await trans(5, {
    type: 'version',
    target: posted[0],
    language: 'es',
    text: '¿Quién se apunta a bajar al río a pie antes de desayunar?',
    note: 'A more conversational version.',
  })
  for (const i of [1, 3])
    await trans(i, { type: 'thanks', version: spanish.id, active: true, revision: 1 })
  const axis = await claim(
    2,
    { type: 'axis', target: spanish.id, text: 'Sounds like an invitation between friends' },
    1,
  )
  for (const i of [1, 3, 6]) await vote(i, axis, 'agree')
  const clinic = await add(
    2,
    tools.event({
      type: 'list',
      title: 'Repair café',
      purpose: 'What can you bring or help fix on Saturday?',
      fields: [
        { label: 'Tool or skill', options: [] },
        { label: 'Shift', options: ['Morning', 'Afternoon', 'All day'] },
      ],
    }),
    7 * 60 * mins,
  )
  for (const [i, answers] of [
    [2, ['Bike stand and pump', 'All day']],
    [3, ['Sewing machine', 'Morning']],
    [6, ['Lamp repair', 'Afternoon']],
  ]) {
    await add(i, tools.event({ type: 'entry', tool: clinic.id, answers, revision: 1 }), 30 * mins)
  }
  // These fictional profiles use the same consent and encryption as a real invitation.
  async function agree(i, value) {
    const invitation = await add(0, await offerBond(net, me, keys[i].id, value), 12 * mins)
    await add(i, await acceptBond(net, keys[i], invitation.id), 11 * mins)
  }
  await agree(1, { kind: 'relationship', fromRole: 'Housemate', toRole: 'Housemate' })
  for (const [kind, name, about, role, people] of [
    ['pet', 'Dot', 'Black cat with one white toe.', 'Caregiver', [1]],
    ['pet', 'Pip', 'Orange tabby. Usually on the back of the sofa.', 'Caregiver', [1]],
    ['community', 'Sunday photo walk', 'We meet by the ferry building at nine.', 'Member', [1, 2]],
  ]) {
    const card = await add(0, bonds.event({ type: 'card', kind, name, about, role }), 13 * mins)
    for (const i of people) await agree(i, { kind: 'member', card: card.id, role })
  }
  return { net, keys, me, following: [1, 3, 6].map((i) => keys[i].id) }
}
