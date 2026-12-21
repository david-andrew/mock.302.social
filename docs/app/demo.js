// SPDX-License-Identifier: AGPL-3.0-only
import { identity, encrypt } from '../protocol/events.js'
import { Network } from '../protocol/network.js'
import { prepareMail } from '../protocol/mail.js'
import { consensus } from '../protocol/consensus.js'
import { translation } from '../protocol/translations.js'
import { tools } from '../protocol/tools.js'

export const names = [
  'Alex Morgan',
  'Maya Chen',
  'Jon Bell',
  'Leila Park',
  'Sam Rivera',
  'Nina Ellis',
  'David Kim',
  'Leo Brooks',
  'Annie Foster',
  'Jo Green',
  'Zara Woods',
  'Robin Field',
  'Kit Lane',
]
export async function example() {
  const net = new Network()
  const keys = await Promise.all(names.map(() => identity()))
  const photos = new Map()
  const art = new Map()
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
        bio: [
          'Bay Area · Good coffee and long walks.',
          'Film photos, long hikes, and a very old Subaru.',
          'Fixing bikes and growing tomatoes in the East Bay.',
          'Printmaker. Usually somewhere near the ocean.',
          'Coffee nerd and occasional trail runner.',
          'Making little things out of clay.',
          'Building small tools for my neighborhood.',
          'Weekend cyclist. Weekday librarian.',
          'Cook, swimmer, dog person.',
          'Wandering with a camera.',
          'Always carrying a book.',
          'Reporter covering the bay and the coast. This is my personal notebook.',
          'Garden tinkerer and ferry regular.',
        ][i],
        box: k.box,
      },
      180 * day,
    )
    if (i < 11) photos.set(k.id, 'art/p' + (i + 1) + '.jpg')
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
      'Woke up at 4 to catch the first light in Yosemite Valley. For about ten minutes, we had this whole bend in the river to ourselves.',
      'Outdoors',
      'Yosemite Valley, CA',
      12,
      8,
      'Pink light behind the granite walls and pines along the Merced River',
    ],
    [
      2,
      'Anyone up for a little neighborhood repair café this Saturday? I can bring tools for bikes and small appliances. Looking for someone who knows their way around a sewing machine.',
      'Community',
      'Oakland, CA',
      37,
    ],
    [
      5,
      'Finally figured out why my pour-overs were coming out bitter. A coarser grind did more than a new kettle ever did. What’s your go-to brew ratio?',
      'Coffee',
      '',
      87,
      6,
      'Freshly brewed coffee dripping into a glass carafe',
    ],
    [
      3,
      'The west sidewalk is open again. If you’re riding across this weekend, bring an extra layer for the way back.',
      'Cycling',
      'Golden Gate Bridge',
      142,
      11,
      'Golden Gate Bridge at dusk',
    ],
    [
      4,
      'My library started lending out backpacks with trail maps, binoculars, and a state parks pass. Check the front desk before you plan your next hike.',
      'Outdoors',
      'Berkeley, CA',
      248,
    ],
    [
      9,
      'I took one frame every mile on the drive through the desert. This is my favorite.',
      'Photography',
      'Nevada',
      630,
      4,
      'A road curving through red rocks',
    ],
    [
      7,
      'Who has a favorite used bookstore with a decent poetry section? Putting together a walking tour for friends.',
      'Books',
      'San Francisco, CA',
      730,
    ],
    [
      10,
      'The reading room upstairs has power outlets under the long table, and it’s actually quiet in the afternoon.',
      'Books',
      'Oakland, CA',
      1600,
    ],
    [
      8,
      'Our seed swap has more basil than we know what to do with. Bring an envelope on Sunday and take some home.',
      'Community',
      'Berkeley, CA',
      2400,
    ],
    [
      6,
      'I made a map of the public bike pumps around town. I’m still missing a few in West Oakland. Any leads?',
      'Cycling',
      'Oakland, CA',
      3200,
    ],
  ]
  const posted = []
  for (const [n, [i, text, topic, place, minutes, scene, alt]] of posts.entries()) {
    const post = await add(
      i,
      { type: 'post', text, topic, place, ...(alt ? { alt } : {}) },
      minutes * mins,
    )
    posted.push(post.id)
    if (scene) art.set(post.id, 'art/scene' + scene + '.jpg')
    for (const j of [3, 4, 5, 6, 7, 8, 9, 10].slice(0, 8 - (n % 6)))
      if (j !== i) await add(j, { type: 'vote', parent: post.id, value: 1 }, (minutes - 1) * mins)
    if (n === 0 || n === 1) {
      const r = await add(
        3,
        {
          type: 'reply',
          text: n
            ? 'I can bring my machine! Do we have power?'
            : 'That reflection! Was this near Sentinel Beach?',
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
          text: n ? 'Count me in for bike repairs.' : 'I can almost hear how quiet it was.',
        },
        (minutes - 8) * mins,
      )
      await add(2 + n, { type: 'vote', parent: r.id, value: 1 }, (minutes - 9) * mins)
    }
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
      text: 'I spent the morning on the first ferry of the day. The crew knows almost every regular by name.',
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
    text: 'Me levanté a las cuatro para ver la primera luz del día en el valle de Yosemite. Durante unos diez minutos tuvimos todo este recodo del río para nosotros solos.',
  })
  await trans(5, {
    type: 'version',
    target: posted[0],
    language: 'es',
    text: 'Madrugué a las cuatro para ver amanecer en el valle de Yosemite. Por unos diez minutos, ese recodo del río fue solo nuestro.',
    note: 'A more conversational version.',
  })
  for (const i of [1, 3])
    await trans(i, { type: 'thanks', version: spanish.id, active: true, revision: 1 })
  const axis = await claim(
    2,
    { type: 'axis', target: spanish.id, text: 'Keeps the quiet, personal tone' },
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
  return { net, keys, photos, art, me, following: [1, 3, 6].map((i) => keys[i].id) }
}
