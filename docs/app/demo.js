// SPDX-License-Identifier: AGPL-3.0-only
import { identity, encrypt } from '../protocol/events.js'
import { Network } from '../protocol/network.js'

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
  for (const [n, [i, text, topic, place, minutes, scene, alt]] of posts.entries()) {
    const post = await add(
      i,
      { type: 'post', text, topic, place, ...(alt ? { alt } : {}) },
      minutes * mins,
    )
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
  return { net, keys, photos, art, me }
}
