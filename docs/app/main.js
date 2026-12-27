// SPDX-License-Identifier: AGPL-3.0-only
import { trace, traced, traceState } from './diagnostics.js'
import { privacy, defaultAudience, changeAudience, addDetail, detailOptions } from './privacy.js'
import { defaults } from './visibility.js'
import {
  captureState,
  openDiagnostics,
  setupDiagnostics,
  reviewViewer,
  viewerPage,
  drawBadge,
} from './troubleshoot.js'
import {
  h,
  div,
  stack,
  row,
  p,
  link,
  strong,
  btn,
  tool,
  submit,
  input,
  form,
  face,
  logo,
  icon,
  toast,
  errorText,
} from './dom.js'
import { unlockSettings } from './unlock-settings.js'
import { lockHelpers, lockAction } from './lock-help.js'
import {
  profileNotice,
  bondDesk,
  bondCard,
  petPhoto,
  bondDetail,
  bondGroups,
  bondRecipients,
  removeBond,
} from './profile-items.js'
import { bondCreate, bondChoose, bondPropose, bondReview } from './bond-invites.js'
import { Session } from './session.js'
import { chatAlerts, stopFilteredAlerts } from './alerts.js'
import { activeThreads, unreadThreads, unreadLabel } from './conversations.js'
import { recovery, checkBackup } from './recovery.js'
import { delivery, inboxFile } from './carrier.js'
import { storedForOpening } from './store.js'
import { storage, capacityNotice } from './storage.js'
import {
  serviceNotice,
  serviceStatus,
  updateService,
  compareHistory,
  accessPaused,
} from './service-status.js'
import { Live } from './live.js'
import { DeliveryHelp, deliveryHelp } from './delivery-help.js'
import { helpPrefix, readHelpLink } from './delivery-report.js'
import { Presence } from './presence.js'
import { MessageInbox } from './message-inbox.js'
import { deliverySettings } from './message-delivery.js'
import { DeviceInbox } from './inbox.js'
import { inboxLabel, inboxOffer } from './inbox-view.js'
import { presetReview } from './presets.js'
import { Calls } from './calls.js'
import { callBar, placeCall, call } from './call-view.js'
import { liveSettings, sharingLabel, deviceSync, syncLabel } from './live-view.js'
import {
  syncEnabled,
  hasOtherDevice,
  automaticSync,
  canOfferInbox,
  chooseAutomatic,
} from './device-sync.js'
import { view } from './views.js'
import {
  start,
  settings,
  gate,
  backupDialog,
  verify,
  edit,
  forgetDialog,
  changePassphrase,
} from './account.js'
import {
  feed,
  topics,
  compose,
  thread,
  removeDialog,
  readingPosition,
  postPicture,
} from './feed.js'
import { writingDrafts, writingReview } from './writing.js'
import { guide, allGuides } from './guides.js'
import { activity } from './activity.js'
import {
  writer,
  writerSource,
  writerReady,
  openWriter,
  shareWriter,
  writerUpdates,
  takeAuthorLink,
  publicAuthor,
} from './authors.js'
import { friendNotice, friend } from './friends.js'
import { network, networkCard, profile, report, cut } from './people.js'
import { reviews, reportPreview, connectionPreview } from './reviews.js'
import { pathsReview } from './reach.js'
import { linkUp, transfer } from './link.js'
import { operator } from './operator.js'
import { relaySettings } from './relay-settings.js'
import {
  invitationPrefix,
  readServiceInvite,
  joinService,
  invitePerson,
  inviteSomeone,
  openInvitation,
  carryInvitation,
  invitationButton,
} from './service-invite.js'
import { pendingMeetings, withdrawLink } from './pending.js'
import { pendingLinks } from '../protocol/links.js'
import { polls } from './polls.js'
import { explore } from './explore.js'
import { makeList, sharedList, addEntry, myEntries, listAction } from './tools.js'
import { debate, idea, related, withdrawPoint } from './consensus.js'
import { translate, offer, languageDialog, withdrawVersion, suggestAxis } from './translations.js'
import { inbox, chat, newGroup, letterView, reactTo, reviewDrafts } from './talk.js'
import { attachment, photoViewer } from './attachments.js'
import { findInChat } from './chat-find.js'
import {
  devices,
  deviceAccess,
  addDevice,
  sendDevice,
  receiveDevice,
  removeDevice,
} from './devices.js'
import { audience, deviceWords, lostDevice, replacement } from './audience.js'
import { readInvitation } from '../protocol/encounter.js'
import { offline, offlineNotice, prepareOffline } from './offline.js'
import { profilePhoto } from './profile-photo.js'

const nav = [
  ['Home', 'House'],
  ['My network', 'UsersRound'],
  ['Messages', 'MessageCircle'],
  ['Explore', 'Compass'],
  ['Saved', 'Bookmark'],
  ['Profile', 'UserRound'],
]
const root = document.getElementById('app')
const modalViews = {
  privacy,
  defaultAudience,
  changeAudience,
  addDetail,
  detailOptions,
  bondDesk,
  bondCard,
  petPhoto,
  bondDetail,
  bondRecipients,
  bondGroups,
  endBond: removeBond,
  bondCreate,
  bondChoose,
  bondPropose,
  bondReview,
  unlockSettings,
  lockHelpers,
  lockAction,
  delivery,
  inboxFile,
  recovery,
  checkBackup,
  writer,
  writerSource,
  writerReady,
  openWriter,
  shareWriter,
  writerUpdates,
  call,
  placeCall,
  deliverySettings,
  deliveryHelp,
  live: liveSettings,
  deviceSync,
  start,
  settings,
  preset: presetReview,
  devices,
  deviceAccess,
  audience,
  deviceWords,
  lostDevice,
  replacement,
  storage,
  serviceStatus,
  compareHistory,
  chatAlerts,
  offline,
  addDevice,
  sendDevice,
  receiveDevice,
  removeDevice,
  changePassphrase,
  edit,
  profilePhoto,
  backup: backupDialog,
  verify,
  forget: forgetDialog,
  link: linkUp,
  pendingMeetings,
  withdrawLink,
  transfer,
  operator,
  relaySettings,
  openInvitation,
  joinService,
  invitePerson,
  inviteSomeone,
  profile,
  friend,
  reviews,
  reportPreview,
  connectionPreview,
  pathsReview,
  report,
  cut,
  write: compose,
  writingDrafts,
  writingReview,
  post: thread,
  guide,
  allGuides,
  activity,
  remove: removeDialog,
  polls,
  makeList,
  sharedList,
  addEntry,
  myEntries,
  listAction,
  debate,
  idea,
  related,
  withdrawPoint,
  translate,
  offer,
  languageDialog,
  withdrawVersion,
  suggestAxis,
  chat,
  reviewDrafts,
  attachment,
  photoViewer,
  findInChat,
  newGroup,
  letterView,
  reactTo,
  photo: postPicture,
  find: (a) =>
    form(
      (d) => a.search(d.get('query')),
      h('h2', null, 'Search your network'),
      input('query', 'People, posts, replies, topics or places', {
        'aria-label': 'Search',
        autofocus: true,
        value: a.query,
      }),
      submit('Search', 'Search'),
      topics(a),
    ),
}

class App {
  page = 'Home'
  tab = 'Network'
  query = ''
  offset = 0
  modals = []
  latestFirst = true
  get modal() {
    return this.modals.at(-1)
  }
  get me() {
    return this.s.me.id
  }
  constructor(s) {
    this.s = s
    this.live = new Live(s)
    this.messages = new MessageInbox(s)
    this.presence = new Presence(s, () => {
      for (const node of root.querySelectorAll('.onlineNow')) node.refreshPresence()
    })
    this.live.presence = this.messages.presence = this.presence
    this.help = new DeliveryHelp(this)
    this.inbox = new DeviceInbox(s)
    this.audio = div('audioRack')
    this.dock = div('callDock')
    this.calls = new Calls(this.live, this.audio)
    this.open = open
    this.main = h('main', { id: 'main', tabindex: -1 })
    this.right = h('aside', { class: 'right' })
    this.left = h('aside', { class: 'left' })
    this.dialog = h('dialog', {
      'aria-label': '302.social',
      oncancel: (e) => {
        e.preventDefault()
        this.dismiss()
      },
    })
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog && this.modal?.kind === 'photo') this.dismiss()
    })
    this.searchField = input('search', 'Search people, posts, replies or places', {
      type: 'search',
      'aria-label': 'Search',
      oninput: (e) => this.search(e.target.value),
    })
    this.top = div('topActions')
    this.startButton = () =>
      btn('Create a profile', () => this.show('start'), 'text', 'ArrowUpRight')
    root.className = ''
    root.replaceChildren(
      h(
        'header',
        null,
        div(
          'wrap top',
          btn(logo(), () => this.go('Home'), '', '', { 'aria-label': 'Home' }),
          div('search', icon('Search'), this.searchField),
          this.top,
        ),
        this.help.badge,
      ),
      this.audio,
      this.dock,
      div('wrap layout', this.left, this.main, this.right),
      this.dialog,
    )
    this.render()
    this.observeCalls = this.calls.subscribe(() => {
      if (this.modal?.kind === 'call') this.renderModal(true)
      else this.renderCallBar()
    })
    this.observeLive = this.live.subscribe(() => {
      captureState(this)
      const label = this.main.querySelector('.liveSummary')
      if (label) label.textContent = sharingLabel(this.live)
      const sync = this.main.querySelector('.deviceSummary')
      if (sync) sync.textContent = syncLabel(this.live)
    })
    this.observeInbox = this.inbox.subscribe(() => {
      const label = this.main.querySelector('.inboxSummary')
      if (label) label.textContent = inboxLabel(this.inbox)
    })
    this.lastLevel = s.serviceAccess?.service?.level
    this.unsubscribe = s.subscribe(({ revealPosts, writing, serviceChanged, inboxOnly }) => {
      if (inboxOnly) return
      this.presence.prune()
      if (serviceChanged) return updateService(this)
      if (revealPosts) this.reading = null
      const restore = !this.modal ? readingPosition(this.main) : null
      this.render()
      restore?.()
      if (
        this.modal &&
        !this.modal.keep?.(writing) &&
        [
          'link',
          'pendingMeetings',
          'withdrawLink',
          'transfer',
          'operator',
          'relaySettings',
          'joinService',
          'invitePerson',
          'recovery',
          'newGroup',
          'chat',
          'reviewDrafts',
          'attachment',
          'photoViewer',
          'photo',
          'findInChat',
          'delivery',
          'letterView',
          'reactTo',
          'placeCall',
          'profile',
          'friend',
          'privacy',
          'detailOptions',
          'bondDesk',
          'bondCard',
          'petPhoto',
          'bondDetail',
          'bondGroups',
          'bondRecipients',
          'bondChoose',
          'bondReview',
          'reviews',
          'reportPreview',
          'connectionPreview',
          'pathsReview',
          'cut',
          'write',
          'writingDrafts',
          'writingReview',
          'post',
          'guide',
          'allGuides',
          'activity',
          'polls',
          'sharedList',
          'myEntries',
          'listAction',
          'settings',
          'preset',
          'storage',
          'serviceStatus',
          'compareHistory',
          'chatAlerts',
          'devices',
          'deviceAccess',
          'lockHelpers',
          'audience',
          'deviceWords',
          'lostDevice',
          'replacement',
          'debate',
          'related',
          'translate',
        ].includes(this.modal.kind)
      )
        this.renderModal(true)
    })
    s.watch(() => this.lockOnHide())
  }
  disconnect() {
    clearTimeout(this.visibilityTimer)
    clearTimeout(this.lapseTimer)
    this.pageLifetime?.abort()
    this.observeCalls?.()
    this.calls.close()
    this.observeLive?.()
    this.live.close()
    this.observeInbox?.()
    this.help.close()
    this.presence.prune(true)
    this.messages.close()
    this.inbox.close()
    this.unsubscribe?.()
  }
  async lockOnHide() {
    const { s } = this
    const drafts = this.modals
      .flatMap((m) => (m.kind === 'chat' ? [m] : [...(m.editors?.values() ?? [])]))
      .filter((d) => d.flush && (d.dirty || d.saving) && !d.sending && !d.publishing)
    if (!drafts.length) return s.lockHere()
    // A phone can hide the page before the editor's save timer fires.
    // Conceal it synchronously. Only wait for local drafts, never a send.
    root.replaceChildren()
    const finish = () => s.lockHere()
    const timeout = setTimeout(finish, 1500)
    document.addEventListener('visibilitychange', finish, { once: true })
    try {
      s.stopWatching()
      this.disconnect()
      this.abort?.abort()
      this.modals = []
      await Promise.allSettled(drafts.map((d) => d.flush()))
    } finally {
      clearTimeout(timeout)
      document.removeEventListener('visibilitychange', finish)
      finish()
    }
  }
  destroy() {
    this.disconnect()
    this.dismiss()
    this.s.close()
  }
  go(page, tab = 'Network') {
    trace(page)
    this.dismiss()
    this.reading = null
    this.waitingPosts = 0
    this.page = page
    this.exploreQuery = ''
    this.exploreLimit = 6
    this.tab = tab
    this.offset = 0
    this.query = this.searchField.value = ''
    this.render()
    window.scrollTo(0, 0)
    this.main.focus({ preventScroll: true })
  }
  search(query) {
    this.dismiss()
    this.reading = null
    this.waitingPosts = 0
    this.page = 'Home'
    this.query = this.searchField.value = query
    this.offset = 0
    this.tab = 'Network'
    this.render()
    window.scrollTo(0, 0)
  }
  show(kind, fields = {}) {
    if (
      this.s.frozen &&
      [
        'link',
        'pendingMeetings',
        'withdrawLink',
        'write',
        'edit',
        'profilePhoto',
        'addDetail',
        'detailOptions',
        'changeAudience',
        'defaultAudience',
        'idea',
        'offer',
        'report',
        'cut',
        'verify',
        'addDevice',
        'bondCreate',
        'bondChoose',
        'bondPropose',
        'bondReview',
        'bondRecipients',
        'endBond',
        'sendDevice',
        'friend',
        'newGroup',
        'transfer',
        'operator',
        'delivery',
        'attachment',
        'inboxFile',
        'shareWriter',
        'receiveDevice',
        'addEntry',
        'makeList',
        'listAction',
      ].includes(kind)
    ) {
      if (this.s.restoring) {
        if (this.modal?.kind !== 'recovery') this.show('recovery')
        return
      }
      toast('This device can’t sign new changes. Check Settings → Devices.', true)
      return
    }
    if (kind === 'start' && this.s.demo) {
      const target = document.documentElement.dataset.home || new URL('./', document.baseURI).href
      location.assign(target + '#start')
      return
    }
    trace(kind === 'inviteSomeone' ? 'invitePerson' : kind)
    this.modals.push({ kind, ...fields })
    this.renderModal()
  }
  back() {
    const m = this.modals.pop()
    m?.dispose?.()
    if (!this.modal) this.dismiss()
    else this.renderModal()
  }
  dismiss() {
    this.abort?.abort()
    for (const m of this.modals) m.dispose?.()
    this.modals = []
    this.dialog.close()
    this.dialog.replaceChildren()
    drawBadge()
    this.renderCallBar()
    document.querySelectorAll('.toast').forEach((el) => el.remove())
  }
  renderCallBar() {
    this.dialog.querySelector('.callBar')?.remove()
    this.dock.replaceChildren()
    const bar = callBar(this)
    if (bar) (this.dialog.open ? this.dialog : this.dock).prepend(bar)
  }
  renderModal(refresh = false) {
    const m = this.modal
    if (!m) return
    this.abort?.abort()
    this.abort = new AbortController()
    const signal = this.abort.signal
    const y = refresh ? this.dialog.scrollTop : 0
    const old = document.activeElement
    const activeName = old?.getAttribute('name')
    const sel =
      activeName && old.selectionStart != null ? [old.selectionStart, old.selectionEnd] : null
    const tools = div(
      'dialogTools',
      this.modals.length > 1 && tool('Back', 'ArrowLeft', () => this.back()),
      tool('Close', 'X', () => this.dismiss()),
    )
    const body = modalViews[m.kind](this, m, signal)
    if (
      this.s.restricted &&
      ['chat', 'attachment', 'invitePerson', 'write', 'petPhoto', 'newGroup'].includes(m.kind)
    )
      body.querySelector('h2')?.after(serviceNotice(this, true))
    this.dialog.replaceChildren(div('dialogBody', tools, body))
    const heading = body.querySelector('h2')
    this.dialog.setAttribute('aria-label', heading?.textContent || '302.social')
    if (!this.dialog.open) this.dialog.showModal()
    drawBadge()
    this.renderCallBar()
    this.dialog.scrollTop = y
    if (refresh && activeName) {
      const next = this.dialog.querySelector('[name="' + CSS.escape(activeName) + '"]')
      next?.focus({ preventScroll: true })
      if (sel && next?.setSelectionRange) next.setSelectionRange(...sel)
    } else if (!refresh) {
      const next = body.querySelector('[autofocus]') || heading || tools.lastElementChild
      if (next === heading) next.tabIndex = -1
      next?.focus({ preventScroll: true })
    }
  }
  // Reset an unanswered first confirmation when its ten minutes end, and say so.
  expire() {
    const s = this.s
    clearTimeout(this.lapseTimer)
    if (!s.primary || s.frozen || s.demo) return
    const now = Date.now()
    const open = pendingLinks(s.net, s.user, now).filter((state) => state.mine && !state.direct)
    if (open.length)
      this.lapseTimer = setTimeout(() => s.notify(), Math.max(0, open[0].expires - now) + 50)
    if (this.lapsing || !s.lapsed.length || now - (this.lapseTried ?? 0) < 60000) return
    this.lapsing = true
    this.lapseTried = now
    s.resetLapsed()
      .then((peers) => {
        if (peers.length)
          toast(
            'Your confirmation with ' +
              peers.map((id) => s.person(id)?.name ?? 'someone').join(', ') +
              ' expired before they answered. Compare again together to link.',
          )
      })
      .catch(() => {})
      .finally(() => (this.lapsing = false))
  }
  render() {
    this.pageLifetime?.abort()
    this.pageLifetime = new AbortController()
    const s = this.s
    clearTimeout(this.visibilityTimer)
    const now = Date.now()
    let next = defaults(s, now).until ?? Infinity
    for (const { until } of s.shared.paused.values()) if (until > now) next = Math.min(next, until)
    if (Number.isFinite(next))
      this.visibilityTimer = setTimeout(() => s.notify(), Math.min(2147483647, next - now + 1))
    this.expire()
    this.v = view(s)
    this.threads = activeThreads(s)
    captureState(this)
    stopFilteredAlerts(this)
    this.unread = unreadThreads(s, this.v, this.threads)
    const count = this.unread.reduce((n, t) => n + t.unread.length, 0)
    this.top.replaceChildren(
      tool('Open search', 'Search', () => this.show('find'), 'icon mobile'),
      btn('Link up', () => this.show('link'), 'secondary linkButton', 'QrCode'),
      btn(
        [face(s, this.me, 36), icon('ChevronDown')],
        () => this.show('settings'),
        'account',
        null,
        { 'aria-label': 'Account and settings' },
      ),
    )
    const menu = h(
      'nav',
      { 'aria-label': 'Your space' },
      nav.map(([name, symbol]) =>
        btn(name, () => this.go(name), this.page === name && !this.query ? 'active' : '', symbol, {
          'aria-current': this.page === name && !this.query ? 'page' : null,
          ...(name === 'Messages' && count
            ? {
                'aria-label': name,
                'aria-description': unreadLabel(count),
                'data-unread': count > 99 ? '99+' : count,
                title: unreadLabel(count),
              }
            : {}),
        }),
      ),
    )
    this.left.replaceChildren(
      menu,
      btn('New post', () => this.show('write'), 'primary newPost', 'Plus'),
    )
    this.left.append(
      div(
        'foot',
        btn('Network polls', () => this.show('polls'), '', 'ChartNoAxesColumn'),
        h('a', { href: 'guide.html#about' }, icon('CircleHelp'), 'Why 302?'),
        btn('Settings', () => this.show('settings'), '', 'Settings2'),
        h('a', { href: 'source.html' }, icon('FileText'), 'Source & licenses'),
      ),
    )
    const notices = []
    if (!s.frozen && ['Home', 'Profile', 'My network'].includes(this.page))
      notices.push(profileNotice(this))
    if (['Home', 'Messages', 'My network'].includes(this.page)) {
      const request = friendNotice(this)
      if (request) notices.push(request)
    }
    if (s.restricted) notices.push(serviceNotice(this))
    const capacity = capacityNotice(this)
    if (capacity) notices.push(capacity)
    if (this.page === 'Home' && !s.demo)
      notices.push(offlineNotice(this.pageLifetime.signal, () => this.show('offline')))
    if (s.restoring)
      notices.push(
        btn(
          [
            strong(s.moving ? 'Profile · Read-only' : 'Backup · Read-only'),
            s.moving ? 'Review changes ↗' : 'Finish restoring ↗',
          ],
          () => this.show('recovery'),
          'syncLink restoreLink',
          'History',
          { 'aria-label': s.moving ? 'Review changes' : 'Finish restoring' },
        ),
      )
    else if (s.frozen)
      notices.push(
        h(
          'p',
          { class: 'warning', role: 'alert' },
          !s.primary && !s.net.forks.has(s.user)
            ? 'This device no longer has access. Check Settings → Devices on your original device. You can forget this copy here.'
            : 'This profile signed conflicting histories. Links and new changes are paused. Create a new profile and link up again in person.',
        ),
      )
    if (s.demo)
      notices.push(
        div(
          'demoNotice',
          h('span', null, strong('Demo. '), 'Fictional people and posts. Reload to reset.'),
          this.startButton(),
        ),
      )
    // Before a first friendship, the relevant exchange is with your own
    // devices. A public history file wouldn't sync private drafts or settings.
    const ownOnly = s.browser && !s.net.edges.get(s.user)?.size && hasOtherDevice(s)
    const automatic = automaticSync(s) && hasOtherDevice(s)
    const offer =
      canOfferInbox(s) &&
      hasOtherDevice(s) &&
      !s.prefs.transport.has('inbox') &&
      this.page === 'Home'
    if (offer) notices.push(inboxOffer(this))
    if (automatic)
      notices.push(
        div(
          'syncLink ownSync',
          btn(
            h(
              'span',
              { id: 'inboxStatus', class: 'inboxSummary', role: 'status' },
              inboxLabel(this.inbox),
            ),
            () => this.show('deviceSync'),
            'text',
            'RefreshCw',
            { 'aria-label': 'Sync my devices', 'aria-describedby': 'inboxStatus' },
          ),
          !ownOnly &&
            !s.prefs.live &&
            btn('Exchange updates ↗', () => this.show('transfer'), 'text'),
        ),
      )
    if (s.prefs.live && !s.demo)
      notices.push(
        btn(
          [h('span', { class: 'liveSummary' }, sharingLabel(this.live)), 'Manage ↗'],
          () => this.show('live'),
          'syncLink',
          'Radio',
        ),
      )
    else if (
      !automatic &&
      !offer &&
      !s.demo &&
      !s.frozen &&
      syncEnabled(s.prefs) &&
      hasOtherDevice(s)
    )
      notices.push(
        div(
          'syncLink ownSync',
          btn(
            h('span', { class: 'deviceSummary' }, syncLabel(this.live)),
            () => this.show('deviceSync'),
            'text',
            'RefreshCw',
            { 'aria-label': 'Sync my devices' },
          ),
          s.browser && !ownOnly && btn('Exchange updates ↗', () => this.show('transfer'), 'text'),
        ),
      )
    else if (
      !automatic &&
      !offer &&
      s.browser &&
      !s.frozen &&
      !(s.canJoinInvitation && s.net.events.size === 1)
    )
      notices.push(
        btn(
          [
            h('span', null, 'Saved in this browser'),
            ownOnly ? 'Sync my devices ↗' : 'Exchange updates ↗',
          ],
          () => this.show(ownOnly ? 'deviceSync' : 'transfer'),
          'syncLink',
          null,
          ownOnly ? { 'aria-label': 'Sync my devices' } : {},
        ),
      )
    if (s.offline)
      notices.push(
        div(
          'warning',
          s.refreshIssue === 'access'
            ? accessPaused(s) + ' '
            : s.refreshIssue === 'storage'
              ? 'This device couldn’t save your latest network. Messages and calls are paused. '
              : s.refreshIssue === 'relay'
                ? 'The relay sent more data than this device can accept in one update. Contact its operator. '
                : 'Messages and calls are paused until we can check your links again.',
          div(
            'row wrapRow',
            s.refreshIssue === 'storage' &&
              btn('Review storage', () => this.show('storage'), 'text'),
            btn('Try again', () => s.refresh(), 'text'),
            s.restricted && btn('Who can help?', () => this.show('serviceStatus'), 'text'),
            !s.browser && !s.demo && btn('Shared relay', () => this.show('relaySettings'), 'text'),
          ),
        ),
      )
    const body =
      this.page === 'My network'
        ? network(this)
        : this.page === 'Messages'
          ? inbox(this)
          : this.page === 'Explore'
            ? explore(this)
            : this.page === 'Profile'
              ? profile(this, { id: this.me }, this.pageLifetime.signal)
              : feed(this)
    this.main.replaceChildren(...notices, body)
    this.help.changed()
    this.right.replaceChildren(
      this.v.paths.size > 1
        ? networkCard(this)
        : div(
            'startHelp',
            h('h2', null, 'Getting started'),
            link('guide.html#links', 'Link with a friend', ''),
            link('guide.html#group', 'Set up a group chat', ''),
            link('guide.html#safety', 'What people can see', ''),
            link('guide.html#recovery', 'Protect your profile', ''),
          ),
      ...(this.v.guides.size ? [topics(this)] : []),
      div(
        'fine',
        link('guide.html', 'How it works', ''),
        ' · ',
        link('protocol/protocol.md', 'Open protocol ↗', ''),
      ),
    )
  }
}
let current,
  requestedWriter,
  requestedInbox = false
let pendingMeeting,
  pendingService,
  meetingTimer,
  requestNumber = 0
function dismissMeeting() {
  clearTimeout(meetingTimer)
  pendingMeeting = null
  pendingService = null
  root.querySelector('.incomingMeeting')?.remove()
}
function captureMeeting() {
  if (!location.hash.startsWith('#llap:meet:') && !location.hash.startsWith('#' + invitationPrefix))
    return null
  const text = location.hash.slice(1)
  history.replaceState(history.state, '', location.origin + location.pathname + location.search)
  return text
}
let pendingHelp
async function visitLink(text = captureMeeting()) {
  const request = ++requestNumber
  if (text === null && (location.hash === '#debug' || location.hash.startsWith(helpPrefix))) {
    const help = location.hash === '#debug' ? {} : { viewer: readHelpLink(location.hash) }
    history.replaceState(history.state, '', location.pathname + location.search)
    if ('viewer' in help && !help.viewer)
      toast('This delivery help link is invalid or expired.', true)
    else if (current && !current.s.closed) current.show('deliveryHelp', help)
    else if (document.querySelector('.gate form')) {
      pendingHelp = help
      toast('Unlock to open diagnostics.')
    } else toast('Open this link in the browser with your profile.', true)
    return
  }
  if (text === null && location.hash.startsWith('#diagnostics=')) {
    try {
      await reviewViewer()
    } catch {
      toast('This troubleshooting link is invalid or expired. Ask for a new one.', true)
    }
    return
  }
  if (text === null && location.hash === '#diagnostics') {
    history.replaceState(history.state, '', location.pathname + location.search)
    openDiagnostics()
    return
  }
  if (text === null) return visitWriter(request)
  dismissMeeting()
  requestedWriter = null
  if (text.startsWith(invitationPrefix)) {
    let invitation
    try {
      invitation = readServiceInvite(text)
    } catch (e) {
      toast(errorText(e), true)
      return
    }
    if (document.querySelector('dialog[open]')) {
      toast('Finish what you’re doing, then open the invitation again.')
      return
    }
    if (current && !current.s.closed) {
      current.show('joinService', { invitation })
      return
    }
    const gate = root.querySelector('.gate')
    const intro = div(
      'notice incomingMeeting',
      strong('Group invitation'),
      h('bdi', { dir: 'ltr', class: 'selectable' }, invitation.origin),
      h(
        'span',
        null,
        gate
          ? 'Unlock to review the invitation.'
          : 'Create or open a profile to review this invitation.',
      ),
      h(
        'small',
        null,
        'Joining lets you pick up messages later. To chat, you’ll still need to link up in person.',
      ),
      carryInvitation(invitation),
      btn('Dismiss invitation', dismissMeeting, 'text'),
    )
    if (gate) gate.firstElementChild.after(intro)
    else root.querySelector('.entry')?.before(intro)
    pendingService = invitation
    meetingTimer = setTimeout(
      () => {
        if (pendingService !== invitation || invitation.until > Date.now()) return
        pendingService = null
        intro.replaceChildren(
          strong('This invitation expired.'),
          h('span', null, 'Ask your friend for a fresh link.'),
          btn('Dismiss invitation', dismissMeeting, 'text'),
        )
      },
      Math.min(2147483647, Math.max(0, invitation.until - Date.now() + 1)),
    )
    return
  }
  let guest
  try {
    guest = await readInvitation(text)
  } catch {
    if (request === requestNumber)
      toast('This meeting code is incomplete or expired. Ask to scan a new one.', true)
    return
  }
  if (request !== requestNumber) return
  if (current && !current.s.closed) {
    if (current.modal) {
      toast('Finish what you’re doing, then scan the meeting code again.')
      return
    }
    current.show('link', { guest })
    return
  }
  const gate = root.querySelector('.gate')
  const intro = div(
    'notice incomingMeeting',
    strong(['Meet ', h('bdi', null, guest.name), ' in person?']),
    h(
      'span',
      null,
      gate
        ? 'Unlock to check this meeting code.'
        : 'Create or open a profile to check this meeting code.',
    ),
    h(
      'small',
      null,
      'No link yet. Expires at ' + new Date(guest.expires).toLocaleTimeString() + '.',
    ),
    btn('Dismiss meeting', dismissMeeting, 'text'),
  )
  if (gate) gate.firstElementChild.after(intro)
  else root.querySelector('.entry')?.before(intro)
  pendingMeeting = guest
  meetingTimer = setTimeout(
    () => {
      if (pendingMeeting !== guest) return
      pendingMeeting = null
      intro.replaceChildren(
        strong('This meeting code expired.'),
        h('span', null, 'Finish setting up, then ask to scan a new code.'),
      )
    },
    Math.max(0, guest.expires - Date.now()),
  )
}
async function visitWriter(request) {
  try {
    const select = location.hash === '#read-writer'
    if (select) history.replaceState(history.state, '', location.pathname + location.search)
    const page = select ? null : await takeAuthorLink()
    if (request !== requestNumber || (!page && !select)) return
    if (document.querySelector('dialog[open]')) {
      toast('Finish what you’re doing, then open the writer page again.')
      return
    }
    if (current && !current.s.closed) {
      if (page) current.show('writer', { page })
      else current.show('openWriter')
    } else
      publicAuthor(page, (edition) => {
        requestedWriter = edition
        dismissMeeting()
        const begin = root.querySelector('#begin')
        if (begin) begin.click()
        else root.querySelector('input[name=password]')?.focus()
      })
  } catch (e) {
    toast('Couldn’t open this writer page. ' + errorText(e), true)
  }
}
function open(s, fresh = false) {
  current?.destroy()
  const help = pendingHelp
  pendingHelp = null
  const guest = pendingMeeting
  const invitation = pendingService
  dismissMeeting()
  current = new App(s)
  trace('open')
  if (s.missingPhotos)
    toast(
      'Some larger photos couldn’t be opened. Previews are still here. Keep any earlier backups.',
      true,
    )
  else if (s.loginUnavailable)
    toast('You’re signed in for this tab. This browser couldn’t save your sign-in.', true)
  const page = requestedWriter
  requestedWriter = null
  const offer = () => {
    if (s.closed || current?.s !== s) return
    if (help && !fresh) current.show('deliveryHelp', help)
    else if (guest) current.show('link', { guest })
    else if (page) current.show('writer', { page })
    else if (requestedInbox && !fresh && !s.frozen && !s.demo) current.go('Messages')
    requestedInbox = false
  }
  if (s.restoring) current.show('recovery', { dispose: () => queueMicrotask(offer) })
  else if (invitation) current.show('joinService', { invitation, fresh })
  else if (fresh) current.show('backup', { fresh: true, dispose: () => queueMicrotask(offer) })
  else offer()
  // Linked devices stay in sync unless this device was told otherwise. A
  // choice to keep it off, a restore and a relay switch all record that.
  if (canOfferInbox(s) && hasOtherDevice(s) && !s.prefs.transport.has('inbox'))
    chooseAutomatic(s, true).then(
      () => {
        if (current?.s === s && automaticSync(s))
          toast('Your devices now stay in sync. To change this, see Settings → Devices.')
      },
      // The offer on Home remains if this browser couldn't save the setting.
      () => {},
    )
}
function welcome() {
  const dialog = root.querySelector('dialog')
  let m = {},
    controller
  const clear = () => {
    controller?.abort()
    m.dispose?.()
    m = {}
    dialog.replaceChildren()
  }
  // A native close event can arrive after the next dialog has opened.
  dialog.addEventListener('close', () => {
    if (!dialog.open) clear()
    drawBadge()
  })
  dialog.addEventListener('cancel', () => controller?.abort())
  const ui = {
    open(s, fresh) {
      clear()
      open(s, fresh)
    },
    get signal() {
      return controller.signal
    },
    restart() {
      begin(true)
    },
    renderModal() {
      controller?.abort()
      controller = new AbortController()
      dialog.replaceChildren(
        div(
          'dialogBody',
          div(
            'dialogTools',
            tool('Close', 'X', () => {
              clear()
              dialog.close()
            }),
          ),
          start(ui, m),
        ),
      )
      if (!dialog.open) dialog.showModal()
      drawBadge()
      dialog.scrollTop = 0
      dialog.setAttribute('aria-label', dialog.querySelector('h2')?.textContent || 'Your profile')
      dialog.querySelector('[autofocus]')?.focus()
    },
  }
  const begin = (existing) => {
    m.dispose?.()
    m = { existing, invited: !!pendingService }
    ui.renderModal()
  }
  root.querySelector('.entry').hidden = false
  root.querySelector('#return').after(invitationButton(root, visitLink))
  const reader = root.querySelector('#readWriter')
  if (reader) reader.href = '#read-writer'
  root.querySelector('#begin').onclick = () => begin(false)
  root.querySelector('#return').onclick = () => begin(true)
  if (location.hash === '#start') begin(false)
}
async function boot() {
  const sample = document.documentElement.dataset.sample === 'true'
  if (sample && location.hash) return
  const meeting = captureMeeting()
  if (!isSecureContext || !crypto.subtle)
    throw Error('Use HTTPS or localhost to unlock profiles. You can keep reading here.')
  if (window.top !== window.self) throw Error('Open 302.social in its own tab to sign in.')
  if (sample) {
    open(await Session.sample())
    return
  }
  if (location.hash === '#diagnostic-viewer') return viewerPage(root)
  setupDiagnostics(() => current)
  // A back/forward cache can retain an unlocked document without its
  // timers or broadcast messages running. Never display it on return.
  window.addEventListener('pagehide', (e) => {
    if (e.persisted && current) {
      current.s.close()
      root.replaceChildren()
    }
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && current) location.reload()
  })
  if (location.hash === '#messages') {
    requestedInbox = true
    history.replaceState(history.state, '', location.pathname + location.search)
  }
  navigator.serviceWorker?.addEventListener('message', (event) => {
    if (
      event.data !== '302.inbox' ||
      !event.source ||
      event.source !== navigator.serviceWorker.controller
    )
      return
    if (!current || current.s.closed) requestedInbox = true
    else {
      current.s.stream?.wake?.()
      if (current.modal) toast('New activity in Messages. Your current screen is still open.')
      else if (!current.s.frozen) current.go('Messages')
    }
  })
  await openProfile(meeting)
}
async function openProfile(meeting) {
  let v, returning, locked, notice
  try {
    locked = sessionStorage.getItem('302-locked') || sessionStorage.getItem('302-access-paused')
    sessionStorage.removeItem('302-locked')
  } catch {
    locked = true
  }
  try {
    v = await traced('storage', storedForOpening)
    if (v?.loginId && !locked) {
      const status = h(
        'p',
        { role: 'status' },
        v.browser ? 'Opening your profile…' : 'Checking for lock requests…',
      )
      root.querySelector('main').prepend(status)
      try {
        const result = await traced('automatic', () => Session.reopen(v))
        returning = result.session
        notice = result.notice
        v = await storedForOpening()
        if (returning && v?.loginId !== returning.vault.loginId) {
          returning.close()
          returning = null
        }
      } finally {
        status.remove()
      }
    }
  } catch (e) {
    // Keep the captured invitation here while the person retries. A reload
    // would lose it because the address bar has already been cleared.
    const problem = div(
      'warning storageProblem',
      h('p', { role: 'alert' }, errorText(e)),
      meeting &&
        h('p', null, 'Your invitation is still in this tab. Keep it open while you retry.'),
      div(
        'row wrapRow',
        btn(
          'Try again',
          () => {
            problem.remove()
            return openProfile(meeting)
          },
          'text',
        ),
        link('guide.html#reading', 'Reading mode'),
      ),
    )
    root.querySelector('main').prepend(problem)
    return
  }
  if (returning) open(returning)
  else if (v) {
    trace('gate')
    traceState({ screen: 1, methods: v.passkey ? 1 + (v.extraUnlocks?.length || 0) : 0 })
    const body = gate(v, open, false, notice)
    root.className = ''
    root.replaceChildren(
      h(
        'main',
        { id: 'main', class: 'gate', tabindex: -1 },
        logo(),
        body,
        h(
          'details',
          { class: 'gateMore unlockHelp' },
          h('summary', null, 'Other options'),
          invitationButton(root, visitLink),
          link('#read-writer', 'Read a writer page'),
        ),
      ),
    )
  } else {
    trace('welcome')
    traceState({ screen: 0 })
    welcome()
  }
  window.addEventListener('hashchange', () => void visitLink())
  // A short link can arrive while IndexedDB is opening, before hashchange
  // has a listener. Prefer the most recent link on this visit.
  await visitLink(location.hash ? captureMeeting() : meeting)
  prepareOffline()
}
boot().catch((e) => {
  const where = document.querySelector('main') || root
  where.prepend(div('warning', errorText(e), ' ', link('guide.html#reading', 'Reading mode')))
})
