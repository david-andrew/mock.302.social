// SPDX-License-Identifier: AGPL-3.0-only
import { mailEnabled } from './message-inbox.js'
import { postPhoto, reference, largePhoto } from './public-photos.js'
import { pausedFiles } from './service-status.js'
import { previewShare } from '../protocol/sharing.js'
import { defaults, pausedUntil, removeRestricted } from './visibility.js'
import { picker as readerPicker, audienceLabel } from './privacy.js'
import {
  h,
  div,
  stack,
  row,
  p,
  btn,
  tool,
  icon,
  input,
  form,
  submit,
  label,
  area,
  title,
  sub,
  face,
  person,
  age,
  note,
  warn,
  empty,
  fine,
  strong,
  fileButton,
  toast,
  download,
  link,
} from './dom.js'
import { photo } from './capture.js'
import { webText } from './web-links.js'
import { unreadLabel, displayNames } from './conversations.js'
import { translationLink, translationMatches } from './translations.js'
import { subscriptions } from './authors.js'
import { openGuide, savedGuides, findGuides, replyMatch } from './guides.js'
import { guideKey, replyContext, fold } from './discovery.js'
import { watchDiscussion, catchUpButton, readingWindow } from './activity.js'
import {
  editorFor,
  newPostKey,
  writingControls,
  writingConflict,
  writingButton,
} from './writing.js'

// The DOM is replaced on an incoming update. Keep the visible post in
// place and restore a focused action only if that action still exists.
export function readingPosition(main) {
  const cards = main.querySelectorAll('.feed article[data-post]')
  if (!cards.length) return null
  const active = document.activeElement
  const focused = active.closest('article[data-post]')
  const action = active.dataset.action
  const anchor =
    window.scrollY > 0 && [...cards].find((card) => card.getBoundingClientRect().bottom > 90)
  const top = anchor && anchor.getBoundingClientRect().top
  const find = (card) =>
    main.querySelector('article[data-post="' + CSS.escape(card.dataset.post) + '"]')
  return () => {
    if (action && focused && active !== document.activeElement && !active.isConnected)
      find(focused)
        ?.querySelector('[data-action="' + CSS.escape(action) + '"]')
        ?.focus({ preventScroll: true })
    if (anchor) {
      const next = find(anchor)
      if (next) window.scrollBy(0, next.getBoundingClientRect().top - top)
    }
  }
}

const follow = (a, id) =>
  btn(
    a.s.following.has(id) ? 'Following' : 'Follow',
    () => a.s.toggle('following', id),
    'secondary compact',
    a.s.following.has(id) ? 'Check' : 'Plus',
  )
export function topics(a) {
  const symbols = {
    Outdoors: 'Mountain',
    Community: 'Wrench',
    Cycling: 'Bike',
    Coffee: 'Coffee',
    Books: 'BookOpen',
    Photography: 'Aperture',
  }
  const choices = [...a.v.guides.values()]
    .filter((item) => item.kind === 'topic')
    .sort((x, y) => y.posts.length - x.posts.length)
    .slice(0, 5)
  return div(
    'panel topics',
    sub('In your network'),
    choices.length
      ? choices.map(({ name: topic, posts: { length: count } }) =>
          btn(
            [
              h('span', null, icon(Object.hasOwn(symbols, topic) ? symbols[topic] : 'Hash'), topic),
              fine(count + (count === 1 ? ' post' : ' posts')),
            ],
            () => openGuide(a, 'topic', topic),
          ),
        )
      : p('Topics appear here as people post.'),
    btn(['Topics and places', icon('ChevronRight')], () => a.show('allGuides'), 'text viewGuides'),
  )
}
// A new network can be busy in private long before anyone posts in public.
function firstConversation(a, people) {
  const { s, unread } = a
  const one = unread.length === 1 ? unread[0] : null
  const total = unread.reduce((n, t) => n + t.unread.length, 0)
  const single = people.length === 1
  const direct = single && !s.prefs.muted.has(people[0]) && !a.v.pause(people[0])
  const message = direct && !a.threads.size
  const start = !single && !a.threads.size
  const label = one
    ? 'Open conversation'
    : message
      ? 'Message ' + s.person(people[0]).name
      : start
        ? 'Start a group chat'
        : 'Open Messages'
  return empty(
    'MessageCircle',
    total
      ? unreadLabel(total)
      : direct
        ? 'You’re linked with ' + s.person(people[0]).name
        : 'No public posts yet',
    one
      ? 'With ' + displayNames(s, one.others)
      : total
        ? 'Across ' + unread.length + ' conversations.'
        : mailEnabled(s)
          ? 'You can leave messages for friends to pick up when they open 302.'
          : s.browser
            ? s.prefs.live
              ? 'Keep both screens open to catch up. Send a file if you miss each other.'
              : 'Turn on direct connections to chat here, or send a file through another app.'
            : 'The group’s service keeps messages for friends who open the app later.',
    [
      btn(
        label,
        () =>
          one
            ? a.show('chat', { members: one.members })
            : message
              ? a.show('chat', { id: people[0] })
              : start
                ? a.show('newGroup')
                : a.go('Messages'),
        'primary',
        'MessageCircle',
      ),
      s.browser &&
        !s.prefs.live &&
        !mailEnabled(s) &&
        btn('Set up direct connections', () => a.show('live'), 'text', 'Radio'),
    ],
  )
}
function firstStep(a) {
  const { s } = a
  if (s.frozen || s.offline)
    return empty(
      'MessageCircle',
      'No public posts here yet',
      s.frozen
        ? 'You can read updates saved on this device.'
        : 'Reconnect to check for posts from your network.',
    )
  const people = [...(s.net.edges.get(s.user) ?? [])].filter((id) => s.canTalk(id))
  if (people.length) return firstConversation(a, people)
  if (!s.browser) {
    const host = s.restricted && s.primary && s.access?.canInvite
    return empty(
      host ? 'UserRoundPlus' : 'QrCode',
      host ? 'Invite your first friend' : 'Link with someone in the group',
      host
        ? 'Send each friend a separate invitation. When you meet, link up to start chatting.'
        : 'You’ve joined the group. Meet one friend in person to start chatting and see posts from their network.',
      [
        host && btn('Invite a friend', () => a.show('invitePerson'), 'primary', 'UserRoundPlus'),
        btn('Link up', () => a.show('link'), host ? 'secondary' : 'primary', 'QrCode'),
        link('guide.html#group', 'How to start a group chat'),
      ],
    )
  }
  return empty(
    'UsersRound',
    'Link with your first friend',
    'When you’re together, link up to start chatting.',
    div(
      'firstLinks',
      btn('Link up', () => a.show('link'), 'primary', 'QrCode'),
      s.canJoinInvitation &&
        div(
          'joinFirst',
          btn('I have a group invitation', () => a.show('openInvitation'), 'text'),
          fine('Use it before linking. It won’t work afterward.'),
        ),
    ),
  )
}

export function feed(a) {
  const { s } = a
  const q = a.query.trim()
  const saved = a.page === 'Saved'
  const tab = saved ? 'Saved' : q ? 'Search' : a.tab
  const entries = a.v.results(tab, q)
  const home = !q && !saved
  // My own posts can arrive from another device while I am reading. Admit
  // them immediately without releasing the rest of a finite reading window.
  if (home && a.reading?.size)
    for (const { post } of entries) if (post.author === s.user) a.reading.add(post.id)
  const held = home ? readingWindow(a.reading, entries, ({ post }) => post.id) : null
  const items = held?.items ?? entries
  a.reading = held?.ids
  a.waitingPosts = held?.waiting ?? 0
  const result = div('feed')
  const heading = q ? 'Search results' : saved ? 'Saved posts' : 'Your feed'
  const catchUp = home && (a.v.posts.length || a.waitingPosts)
  // With an empty feed the composer follows the first meeting steps.
  // Keep a saved draft within reach even when those fill the screen.
  const drafts = (home || saved) && writingButton(a)
  const draftsAtTop = home && !items.length && !catchUp
  const sort = btn(
    a.latestFirst ? 'Latest' : 'Oldest',
    () => {
      a.latestFirst = !a.latestFirst
      a.offset = 0
      a.render()
    },
    'sort',
    'ArrowUpDown',
    { 'aria-label': 'Change order, ' + (a.latestFirst ? 'latest first' : 'oldest first') },
  )
  result.append(
    div(
      'feedHead',
      h('h1', null, heading),
      row(
        catchUp ? catchUpButton(a, a.waitingPosts) : null,
        draftsAtTop && drafts,
        items.length > 1 && sort,
      ),
    ),
  )
  if (saved) {
    if (drafts) result.append(drafts)
    result.append(savedGuides(a))
  }
  if (q)
    result.append(
      btn([q, icon('X')], () => a.search(''), 'secondary compact clearQuery', null, {
        'aria-label': 'Clear search',
      }),
    )
  const fresh = home && tab === 'Network'
  const resume = fresh && s.interruptedJoin
  // When there is no audience yet, lead with how to meet or start a chat.
  // Keep writing, drafts and Following available without requiring a link.
  const start = fresh && !items.length && !s.demo
  const composer =
    home &&
    div(
      'panel composer',
      face(s, a.me, 42),
      btn('Write a post', () => a.show('write')),
      tool('Add a photo', 'Image', () => a.show('write', { photo: true })),
      tool('Add a place', 'MapPin', () => a.show('write', { place: true })),
      !draftsAtTop && drafts,
    )
  if (home) {
    if (!start) result.append(composer)
    result.append(
      div(
        'tabs',
        ...['Network', 'Following'].map((t) =>
          btn(
            t === 'Network' ? 'My network' : t,
            () => a.go('Home', t),
            a.tab === t ? 'selected' : '',
            null,
            { 'aria-pressed': String(a.tab === t) },
          ),
        ),
        btn(
          'Find people',
          () => a.go('My network', 'Discover'),
          'push discoverPeople',
          'UserRoundPlus',
        ),
      ),
    )
  }
  if (q) {
    const related = findGuides(a, q)
    if (related) result.append(related)
    const found = [...new Set([...s.net.people.keys(), ...s.prefs.cards.keys()])].filter(
      (id) =>
        a.v.readable(id) && !s.prefs.muted.has(id) && fold(s.person(id).name).includes(fold(q)),
    )
    if (found.length)
      result.append(
        div('panel stack', sub('People'), ...found.slice(0, 5).map((id) => person(a, id))),
      )
    result.append(
      btn(
        'Look outside your network',
        () => {
          a.peopleQuery = q
          a.go('My network', 'Discover')
        },
        'text extraSearch',
        'Search',
      ),
    )
  }
  if (tab === 'Following')
    result.append(
      div(
        'footnote',
        icon('Info'),
        'Only the people you follow appear here. People outside your network can’t contact you.',
      ),
    )
  if (tab === 'Following' && !s.demo)
    result.append(
      div(
        'row wrapRow writerActions',
        btn('Open a writer page', () => a.show('openWriter'), 'text', 'BookOpen'),
        subscriptions(a).length > 0 &&
          btn('Check for updates', () => a.show('writerUpdates'), 'text', 'RefreshCw'),
      ),
    )
  if (resume) {
    result.append(
      empty(
        'Network',
        'Finish joining this group?',
        'Your profile is saved in this browser. Review what the group will receive before trying again.',
        btn(
          'Review signup',
          () => a.show('joinService', { invitation: null, resume }),
          'primary',
          'ArrowRight',
        ),
      ),
    )
  }
  if (start) {
    if (!resume) result.append(firstStep(a))
    result.append(composer)
    return result
  }
  if (!items.length) {
    result.append(
      empty(
        saved ? 'Bookmark' : 'Search',
        saved
          ? 'No saved posts yet'
          : q
            ? 'No matching posts'
            : fresh
              ? 'No posts here yet'
              : 'Who would you like to read?',
        saved
          ? 'Use the bookmark on a post to keep it here.'
          : q
            ? 'Try a different topic, person or place.'
            : 'Follow someone in your network or read an outside writer’s public posts.',
        !saved &&
          !q &&
          btn('Find people', () => a.go('My network', 'Discover'), 'primary', 'Search'),
      ),
    )
    return result
  }
  if (!a.latestFirst) items.reverse()
  const perPage = 6
  a.offset = Math.min(a.offset, Math.floor((items.length - 1) / perPage) * perPage)
  const step = (by) => {
    a.offset += by
    a.render()
    window.scrollTo(0, 0)
    a.main.focus({ preventScroll: true })
  }
  result.append(
    ...items.slice(a.offset, a.offset + perPage).map(({ post: e, reply, versions }) => {
      if (!a.v.pause(e.author)) {
        const article = post(a, e)
        if (reply) article.append(replyMatch(a, e, reply, q))
        if (versions?.length) article.append(translationMatches(a, versions, q))
        return article
      }
      const folded = div(
        'panel stack reviewPost',
        sub('Post paused for review'),
        person(a, e.author),
        fine(
          'New reports meet your private check-in setting. You can still read the post or check the reports.',
        ),
        div(
          'row wrapRow',
          btn('Show this post', () => folded.replaceWith(post(a, e)), 'secondary compact', 'Eye'),
          btn('Review reports', () => a.show('profile', { id: e.author }), 'text', 'ShieldCheck'),
        ),
      )
      return folded
    }),
  )
  result.append(
    div(
      'pager',
      a.offset > 0 && btn('Previous', () => step(-perPage), 'secondary', 'ChevronLeft'),
      a.offset + perPage < items.length
        ? btn(
            a.latestFirst ? 'Older posts' : 'Newer posts',
            () => step(perPage),
            'secondary',
            'ChevronRight',
          )
        : a.waitingPosts
          ? btn('Show new posts', () => a.go('Home', a.tab), 'secondary', 'RefreshCw')
          : fine('You’re all caught up.'),
    ),
  )
  return result
}

function tag(a, body, outside) {
  if (!body.topic && !body.place) return null
  const tagButton = (kind, name, symbol) => {
    if (!name) return null
    return outside || !guideKey(kind, name)
      ? h('span', null, icon(symbol), name)
      : btn(name, () => openGuide(a, kind, name), '', symbol)
  }
  return div(
    'tags',
    tagButton('place', body.place, 'MapPin'),
    tagButton('topic', body.topic, 'Hash'),
  )
}
function vote(a, e, value) {
  const mine = a.s.net.votes.get(a.me + '/' + e.id) ?? 0
  const active = mine === value
  const name = value > 0 ? 'Upvote' : 'Downvote'
  return btn(
    value > 0 ? a.v.score(e.id) : null,
    () => a.s.send({ type: 'vote', parent: e.id, value: active ? 0 : value }),
    active ? 'liked' : '',
    value > 0 ? 'ArrowUp' : 'ArrowDown',
    { 'aria-label': name, title: name, 'aria-pressed': String(active), 'data-action': name },
  )
}
function byline(a, e) {
  const show = () => a.show('profile', { id: e.author })
  const outside = !a.v.linked(e.author)
  const date = new Date(e.time)
  const stamp = Number.isFinite(date.getTime())
    ? h('time', { datetime: date.toISOString(), title: date.toLocaleString() }, age(e.time))
    : fine('Date unavailable')
  return div(
    'byline',
    btn(face(a.s, e.author, 44), show, '', '', {
      'aria-label': 'View ' + a.s.person(e.author).name,
    }),
    div(
      'bylineText',
      row(btn(a.s.person(e.author).name, show, 'author'), h('span', null, '·'), stamp),
      btn(
        a.v.distance(e.author),
        show,
        'distance' + (outside ? ' outside' : ''),
        outside ? 'Link2Off' : 'Link2',
      ),
    ),
    outside
      ? follow(a, e.author)
      : tool('Post options', 'Ellipsis', () => a.show('remove', { id: e.id }), 'icon more'),
  )
}
// Keep a real discussion visible. Starting a new one belongs in the menu,
// so ordinary questions and replies don't all look like disputed facts.
function attachedClaims(a, id) {
  const count = a.v.debates.attached
    .get(id)
    ?.filter((root) => root.value.type === 'claim' && !root.withdrawn).length
  return count
    ? btn('Consensus · ' + count, () => a.show('related', { id }), 'text', 'MessagesSquare')
    : null
}
export function postPicture(a, m) {
  const image = (src) => h('img', { class: 'largePhoto', src, alt: m.alt })
  if (!m.key) return image(m.src)
  const e = a.v.item(m.key)
  if (!e || !a.v.posts.includes(e)) return note('This photo is no longer available.')
  const full = a.s.prefs.photoFiles.get(m.key)
  if (full) return image(full)
  const connections = a.live.connected(e.author).filter((p) => p.photos.canRequest(m.key))
  return stack(
    image(e.body.image),
    fine('Preview · The larger photo isn’t on this device.'),
    connections.length
      ? btn(
          'Load larger photo',
          () => {
            for (const p of connections) p.photos.request(m.key)
            a.renderModal()
          },
          'secondary',
        )
      : null,
  )
}

export function post(a, e, expanded = false) {
  const { s, v } = a
  const open = () => a.show('post', { id: e.id })
  const outside = !v.linked(e.author)
  const image = postPhoto(s, e)
  const saved = s.saved.has(e.id)
  const count = v.count(e)
  const replyText = count + ' ' + (count === 1 ? 'reply' : 'replies')
  const actions = div('postActions')
  const extras = div('row wrapRow extras')
  if (!outside && (e.author === a.me || s.canTalk(e.author))) {
    if (!e.access) actions.append(vote(a, e, 1), vote(a, e, -1))
    if (!expanded)
      actions.append(
        btn(replyText, open, '', 'MessageCircle', {
          'aria-label': 'Open ' + replyText,
          'data-action': 'replies',
        }),
      )
    else actions.append(fine(replyText))
    const translated = !e.access && translationLink(a, e.id, expanded)
    if (translated) extras.append(translated)
    if (expanded) extras.append(watchDiscussion(a, e))
    const claims = !e.access && attachedClaims(a, e.id)
    if (claims) extras.append(claims)
  } else if (outside) actions.append(fine('Reading only'))
  actions.append(
    btn(null, () => s.toggle('saved', e.id), saved ? 'marked' : '', 'Bookmark', {
      'aria-label': saved ? 'Remove bookmark' : 'Bookmark',
      'data-action': 'bookmark',
      'aria-pressed': String(saved),
      title: saved ? 'Remove bookmark' : 'Bookmark',
    }),
  )
  return h(
    'article',
    { class: 'panel post', 'data-post': e.id },
    byline(a, e),
    audienceLabel(a, e),
    expanded || outside || /https?:\/\//iu.test(e.body.text)
      ? pText(e.body.text)
      : h(
          'button',
          { class: 'postText openPost', type: 'button', onclick: open, 'data-action': 'open' },
          e.body.text,
        ),
    image &&
      btn(
        h('img', { src: image, alt: e.body.alt || 'Post photo', loading: 'lazy' }),
        () =>
          a.show('photo', {
            src: image,
            alt: e.body.alt || 'Post photo',
            key: !e.access && reference(s.net, e.id) ? e.id : null,
          }),
        'picture',
      ),
    tag(a, e.body, outside),
    !!extras.childElementCount && extras,
    actions,
  )
}
const pText = (text) => h('p', { class: 'postText' }, webText(text))

function replyBox(a, m, parent) {
  const editor = editorFor(a, m, 'reply.' + parent.id, { text: '' })
  if (editor.conflict) return writingConflict(a, editor)
  const root = a.v.item(m.id)
  let audience
  if (root?.access) {
    const others = root.access.members.filter((id) => id !== a.me)
    try {
      audience = previewShare(a.s.net, a.me, others.length ? others : 'self')
    } catch {
      return note(
        'You can no longer reach everyone who could see this post. You can still read it here.',
      )
    }
  }
  const text = area('reply', audience ? 'Write a reply…' : 'Write a public reply…', {
    rows: parent.id === m.id ? 1 : 2,
    'aria-label': audience ? 'Restricted reply' : 'Public reply',
    required: true,
    maxlength: 2000,
    value: editor.value.text,
    oninput: (e) => editor.change({ text: e.target.value }),
  })
  return form(
    async (d, form) => {
      const value = d.get('reply').trim()
      if (!value) throw Error('Write a reply first.')
      await editor.publish({ type: 'reply', parent: parent.id, text: value }, form, audience, m.id)
      m.reply = null
      if (a.modal === m) a.renderModal(true)
    },
    parent.id !== m.id && fine('Replying to ', strong(a.s.person(parent.author).name)),
    text,
    audience &&
      fine(
        audience.members.length === 1
          ? 'Only you can read this.'
          : 'Your reply goes to the same people as the post.',
      ),
    writingControls(a, m, editor),
    row(
      submit('Post reply', 'Send'),
      parent.id !== m.id &&
        btn(
          'Back to discussion',
          () => {
            void editor.autosave()
            m.reply = null
            a.renderModal(true)
          },
          'text',
        ),
    ),
  )
}
export function thread(a, m) {
  const { s, v } = a,
    root = v.item(m.id)
  // An autosave must not replace the focused field or interrupt composition.
  // Public changes and private edits from other devices still refresh the thread.
  m.keep = (writing) => writing && m.writing === writing
  if (!root || !v.linked(root.author) || !v.posts.includes(root))
    return warn('This discussion is no longer available.')
  const allowed = root.author === a.me || s.canTalk(root.author)
  const focus = m.focus && replyContext(v, root, m.focus)
  if (m.focus && !focus)
    return stack(
      warn('This reply is no longer available.'),
      btn(
        'Show all replies',
        () => {
          delete m.focus
          a.renderModal()
        },
        'secondary',
      ),
    )
  const hidden = (m.collapsed ??= new Set())
  const sort = (items) =>
    items
      .slice()
      .sort((x, y) =>
        m.newest ? y.time - x.time : v.score(y.id) - v.score(x.id) || x.time - y.time,
      )
  const container = div(
    'thread stack',
    post(a, root, true),
    focus &&
      focus.parent !== root &&
      div(
        'parentReply',
        fine('In reply to ', s.person(focus.parent.author).name),
        p(focus.parent.body.text),
      ),
    focus
      ? row(
          sub(m.fromActivity || m.fromDraft ? 'Reply' : 'Matching reply'),
          btn(
            'Show all replies',
            () => {
              delete m.focus
              m.limit = 40
              a.renderModal()
            },
            'text push',
            'MessagesSquare',
          ),
        )
      : row(
          sub('Replies'),
          btn(
            m.newest ? 'Newest first' : 'Top replies',
            () => {
              m.newest = !m.newest
              a.renderModal(true)
            },
            'text push',
            'ArrowUpDown',
          ),
        ),
    !focus && allowed && !m.reply && replyBox(a, m, root),
  )
  // An iterative walk keeps long discussions usable and avoids recursive rendering.
  const queue = (focus ? [focus.reply] : sort(v.children(root))).reverse().map((e) => [e, 0])
  let shown = 0,
    showingReply = false
  while (queue.length && shown++ < (m.limit ?? 40)) {
    const [e, depth] = queue.pop(),
      collapsed = hidden.has(e.id)
    const toggle = () => {
      if (collapsed) hidden.delete(e.id)
      else hidden.add(e.id)
      a.renderModal(true)
    }
    const children = sort(v.children(e))
    const rate = allowed && (e.author === a.me || s.canTalk(e.author))
    const comment = div(
      'comment' + (m.focus === e.id ? ' matchedReply' : ''),
      row(
        tool(
          collapsed ? 'Expand replies' : 'Collapse replies',
          collapsed ? 'Plus' : 'Minus',
          toggle,
        ),
        face(s, e.author, 26),
        btn(s.person(e.author).name, () => a.show('profile', { id: e.author }), 'author'),
        fine(age(e.time)),
        collapsed && fine('· ' + children.length + ' below'),
        !collapsed &&
          (rate || e.author === a.me) &&
          tool('Reply options', 'Ellipsis', () => a.show('remove', { id: e.id }), 'icon more'),
      ),
      !collapsed && p(webText(e.body.text)),
    )
    if (!collapsed) {
      comment.append(
        div(
          'ratings row',
          rate && !e.access && vote(a, e, 1),
          rate && !e.access && vote(a, e, -1),
          rate &&
            btn(
              a.s.prefs.drafts.has('reply.' + e.id) ? 'Continue reply' : 'Reply',
              () => {
                m.reply = e.id
                a.renderModal(true)
                a.dialog.querySelector('[name="reply"]')?.focus()
              },
              'text',
              'Reply',
            ),
          rate && !e.access && translationLink(a, e.id, true),
          rate && !e.access && attachedClaims(a, e.id),
        ),
      )
      if (m.reply === e.id && rate) {
        comment.append(replyBox(a, m, e))
        showingReply = true
      }
      for (const child of children.reverse()) queue.push([child, depth + 1])
    }
    if (depth) {
      comment.classList.add('indent')
      comment.style.marginLeft = Math.min(depth * 12, 60) + 'px'
    }
    container.append(comment)
    if (e.id === m.focus && !m.jumped) {
      comment.tabIndex = -1
      queueMicrotask(() => {
        if (!comment.isConnected) return
        m.jumped = true
        comment.focus({ preventScroll: true })
        comment.scrollIntoView({ block: 'center' })
      })
    }
  }
  if (m.reply && !showingReply) {
    // The parent just collapsed, moved beyond the page or disappeared.
    // Leave the nested draft on that parent and restore the root editor.
    m.reply = null
    return thread(a, m)
  }
  if (queue.length)
    container.append(
      btn(
        'Show more replies',
        () => {
          m.limit = (m.limit ?? 40) + 40
          a.renderModal(true)
        },
        'secondary',
      ),
    )
  return container
}

// A deliberate, one-post public export. No script, remote font, key, graph, reaction or reply.
export function readingCopy(e, name) {
  if (e.access || e.body.type !== 'post') throw Error('Choose a public post.')
  const doc = document.implementation.createHTMLDocument('A note from ' + name)
  doc.documentElement.lang = 'en'
  doc.head.prepend(
    h('meta', { charset: 'utf-8' }),
    h('meta', { name: 'viewport', content: 'width=device-width,initial-scale=1' }),
    h('meta', {
      'http-equiv': 'Content-Security-Policy',
      content:
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
    }),
  )
  doc.head.append(
    h(
      'style',
      null,
      'body{font:18px/1.6 system-ui;color:#202723;background:#fff;max-width:39em;margin:7vh auto;padding:1em;overflow-wrap:anywhere}h1{font-size:1.35em}p{white-space:pre-wrap}small{color:#536258}img{width:100%;border-radius:1em}',
    ),
  )
  doc.body.append(
    h(
      'main',
      null,
      fine('302.social · Reading copy'),
      h('h1', null, name),
      fine(new Date(e.time).toUTCString()),
      p(e.body.text),
      e.body.image && h('img', { src: e.body.image, alt: e.body.alt || '' }),
      p([e.body.topic, e.body.place].filter(Boolean).join(' · ')),
      fine(
        'Static copy shared by the author. This page cannot verify authorship or show later changes.',
      ),
    ),
  )
  return '<!doctype html>\n' + doc.documentElement.outerHTML
}
function canExchangePosts(s) {
  return s.browser && !s.demo && !s.frozen && !s.prefs.live && !!s.net.edges.get(s.user)?.size
}
export function removeDialog(a, m) {
  const e = a.v.item(m.id)
  if (!e || !['post', 'reply'].includes(e.body.type)) return warn('That post is unavailable.')
  const reply = e.body.type === 'reply'
  const checkClaim =
    !e.access &&
    a.v.languages.originals.has(e.id) &&
    (e.author === a.me || a.s.canTalk(e.author)) &&
    btn('Check a claim', () => a.show('related', { id: e.id }), 'secondary', 'MessagesSquare')
  if (e.author !== a.me)
    return stack(
      title(reply ? 'Reply options' : 'Post options'),
      checkClaim,
      !reply &&
        btn(
          'Hide this post on my device',
          async () => {
            await a.s.toggle('hidden', e.id)
            a.dismiss()
          },
          'secondary',
          'EyeOff',
        ),
      btn('Open profile', () => a.show('profile', { id: e.author }), 'secondary', 'UserRound'),
      btn('Report', () => a.show('report', { id: e.author }), 'text danger', 'Flag'),
    )
  return stack(
    title(e.body.type === 'post' ? 'Your post' : 'Your reply'),
    checkClaim,
    !reply &&
      btn('Change audience', () => a.show('changeAudience', { id: e.id }), 'secondary', 'Users'),
    !reply &&
      !e.access &&
      !pausedUntil(a.s, e.id) &&
      btn(
        'Save a reading copy',
        () =>
          download(
            '302-note.html',
            readingCopy(e, a.s.person(a.me).name),
            'text/html;charset=utf-8',
          ),
        'secondary',
        'Download',
      ),
    !reply &&
      !e.access &&
      !pausedUntil(a.s, e.id) &&
      fine(
        'A standalone HTML page with your name, words and photo. You decide who gets the file. No replies, links or JavaScript.',
      ),
    !reply &&
      canExchangePosts(a.s) &&
      (!e.access || e.access.members.length > 1) &&
      !pausedUntil(a.s, e.id) &&
      stack(
        fine('An update includes other posts and network history.'),
        btn('Exchange updates', () => a.show('transfer'), 'secondary', 'FileUp'),
      ),
    warn('Removing this hides it and replies below it. People may still have copies.'),
    btn(
      'Hide this in the app',
      async () => {
        if (e.access) await removeRestricted(a.s, e.id)
        else await a.s.send({ type: 'remove', parent: e.id })
        a.back()
        toast('Removed from the conversation.')
      },
      'secondary danger',
      'Trash2',
    ),
  )
}
// An optional tag is either in view or absent from the submitted form. This
// also applies when starting in a guide or returning to a saved draft.
function postTag(editor, name, title, symbol, placeholder, maxlength, requested = false) {
  const field = input(name, placeholder, {
    maxlength,
    autocomplete: 'off',
    autofocus: requested,
    value: editor.value[name],
    oninput: () => editor.change({ [name]: field.value }),
  })
  const add = btn(
    title,
    () => {
      show(true)
      field.focus()
    },
    'text',
    symbol,
    { 'aria-label': 'Add a ' + name },
  )
  const remove = tool('Remove ' + name, 'X', () => {
    field.value = ''
    editor.change({ [name]: '' })
    show(false)
    add.focus()
  })
  const line = div('postTag', label(title, field), remove)
  function show(visible) {
    add.hidden = visible
    line.hidden = field.disabled = !visible
  }
  show(requested || !!field.value)
  return { add, line }
}

export function compose(a, m) {
  m.key ??= newPostKey()
  const editor = editorFor(a, m, m.key, {
    text: '',
    topic: m.topicName ?? '',
    place: m.placeName ?? '',
    photo: false,
    alt: '',
    audience: m.privateGuide ? 'self' : defaults(a.s).rule,
  })
  m.keep = () => editor.publishing || editor.saving || editor.dirty || !editor.stale()
  if (editor.conflict) return stack(title('Post draft'), writingConflict(a, editor))
  const data = editor.value
  const image = div('stack postImage'),
    alt = input('alt', 'Describe the image for someone who can’t see it', {
      maxlength: 200,
      value: data.alt,
      oninput: (e) => editor.change({ alt: e.target.value }),
    })
  const remove = () => {
    delete editor.image
    alt.value = ''
    editor.change({ photo: false, alt: '' })
    image.replaceChildren()
  }
  const photoHint = fine(
    'Public posts include a preview. Friends can get the larger photo when you connect directly.',
  )
  const renderPhoto = () => {
    if (!data.photo) return
    image.replaceChildren(
      editor.image
        ? h('img', { src: editor.image, alt: 'New photo', class: 'preview' })
        : warn('Photos stay out of drafts. Choose Photo to add it again or remove it below.'),
      label('Image description', alt),
    )
    if (editor.image)
      image.append(
        fine('Photos stay out of drafts. Posting removes the file’s camera and location details.'),
      )
    if (a.s.browser && largePhoto(editor.image)) {
      photoHint.hidden = data.audience !== 'public'
      image.append(photoHint)
    }
    image.append(btn('Remove photo', remove, 'text'))
  }
  renderPhoto()
  const picker = fileButton(
    'Photo',
    'image/jpeg,image/png,image/webp',
    async (file) => {
      editor.preparing = true
      try {
        const result = await photo(file)
        if (a.modal !== m || m.editors.get(m.key) !== editor || editor.publishing) return
        editor.image = result
        editor.change({ photo: true })
        renderPhoto()
      } finally {
        editor.preparing = false
      }
    },
    'Image',
  )
  picker.className = 'file text'
  picker.querySelector('input').setAttribute('aria-label', 'Add a photo')
  const text = area('text', 'What would you like to share?', {
    'aria-label': 'Post text',
    rows: 5,
    maxlength: 4000,
    required: true,
    autofocus: !m.place,
    value: data.text,
    oninput: (e) => editor.change({ text: e.target.value }),
  })
  const topic = postTag(editor, 'topic', 'Topic', 'Hash', 'e.g. Outdoors', 40)
  const place = postTag(editor, 'place', 'Place', 'MapPin', 'e.g. Redwood trail', 80, m.place)
  m.place = false
  const local = a.s.browser && !a.s.prefs.live
  const postButton = submit('Post publicly', 'Send', 'primary', 'Saving…')
  const delivery = fine('')
  const invitation =
    a.s.canJoinInvitation &&
    btn(
      'use a group invitation',
      async () => {
        if (editor.publishing || editor.preparing) return
        await editor.flush()
        if (a.modal === m && !editor.stale()) a.show('openInvitation')
      },
      'postInvitation',
    )
  const audience = readerPicker(a, {
    rule: data.audience ?? 'public',
    previousSlots: data.slots,
    hint: m.privateGuide
      ? 'This will make the post and any place or topic you include public.'
      : 'Anyone with a copy can pass this post on.',
    changed: (rule, expected, edited) => {
      postButton.lastChild.textContent =
        rule === 'public' ? 'Post publicly' : rule === 'self' ? 'Save for me' : 'Share post'
      photoHint.hidden = rule !== 'public'
      postButton.disabled = !expected
      delivery.hidden = (!local && !invitation) || (rule === 'self' && !invitation)
      delivery.replaceChildren()
      if (rule !== 'public' && invitation)
        delivery.append(
          'Joining a hosted group? You’ll need to ',
          invitation,
          ' before saving this post.',
        )
      else if (local && rule !== 'self') {
        if (invitation)
          delivery.append('This stays here until you share updates or ', invitation, '.')
        else if (canExchangePosts(a.s))
          delivery.append(
            mailEnabled(a.s)
              ? rule === 'public'
                ? 'People you message get this post with your next message to them.'
                : 'Selected readers get this post when you next message them.'
              : 'To share this later, open Post options → Exchange updates.',
          )
        else delivery.append('You can share this when you link with someone.')
      } else if (invitation) delivery.append('You can ', invitation, ' before posting.')
      const fields = { audience: rule, slots: expected?.slots ?? [] }
      if (edited) editor.change(fields)
      else if (!data.slots) Object.assign(data, fields)
    },
  })
  if (m.photo) {
    m.photo = false
    queueMicrotask(() => {
      if (picker.isConnected) picker.querySelector('input').click()
    })
  }
  return div(
    'stack postEditor',
    title(m.resuming ? 'Continue post' : 'New post'),
    !m.resuming && writingButton(a, m.key),
    form(
      async (d, form) => {
        const t = d.get('text').trim()
        if (!t) throw Error('Add some words before posting.')
        if (editor.preparing) throw Error('Wait for the photo to finish.')
        if (
          ['chat', 'safety'].includes(a.s.serviceAccess?.service?.level) ||
          (editor.image && pausedFiles(a.s))
        )
          return a.show('serviceStatus')
        if (data.photo && !editor.image)
          throw Error('Add the photo again or remove it before posting.')
        const readers = audience.get()
        await editor.publish(
          {
            type: 'post',
            text: t,
            topic: d.get('topic')?.trim().replace(/^#/, '') ?? '',
            place: d.get('place')?.trim() ?? '',
            ...(editor.image ? { image: editor.image, alt: alt.value.trim() } : {}),
          },
          form,
          readers,
        )
        if (m.returnToGuide && a.modal === m) {
          const parent = a.modals.at(-2)
          parent.page = 0
          parent.query = ''
          a.back()
        } else if (a.modal === m) a.go('Home')
        toast(
          readers.rule === 'self'
            ? 'Saved for you.'
            : !a.s.browser
              ? 'Posted.'
              : canExchangePosts(a.s) && !mailEnabled(a.s)
                ? 'Saved. To share now, open Post options → Exchange updates.'
                : 'Post saved.',
        )
      },
      text,
      div('postTools', picker, topic.add, place.add),
      topic.line,
      place.line,
      image,
      writingControls(a, m, editor),
      m.privateGuide && fine('This name may be private. Choose who can see it before sharing.'),
      audience.field,
      delivery,
      postButton,
    ),
  )
}
