import { LiveMap } from './live-map.js';
import { SyncClient } from './sync-client.js';
import { RoomApi } from './api-client.js';
import { APP_CONFIG } from './config.js';
import { isSafeImageDataUrl, openAvatarCropper, optimizeImageFile } from './media-tools.js';

const app = document.querySelector('#app');
const portal = document.querySelector('#portal');
const PROFILE_KEY = 'tongpin-device-profile-v2';
const MEMBERSHIP_KEY = 'tongpin-room-memberships-v2';
const QUICK_STATUS_KEY = 'tongpin-custom-statuses-v2';
const DEFAULT_QUICK_STATUSES = ['工作中','在路上','吃饭中','散步中','开会中','到家了','下班啦','有点累','今天很开心'];

const state = {
  ready: false,
  loading: false,
  route: location.hash || '#/',
  profile: loadProfile(),
  memberships: loadMemberships(),
  rooms: [],
  activeRoomId: null,
  members: [],
  locations: {},
  presence: {},
  posts: [],
  selectedMemberId: 'all',
  selectedDate: todayKey(),
  contentType: 'all',
  bubbleMode: 'standard',
  selectedPostId: null,
  rightCollapsed: false,
  drawerState: 'collapsed',
  locationEnabled: false,
  locationDenied: false,
  locationWatchId: null,
  lastLocationSentAt: 0,
  lastLocationSent: null,
  currentCoords: null,
  liveMap: null,
  syncClient: null,
  syncRoomId: null,
  syncOnline: false,
  syncMode: 'offline',
  invitePreview: null,
  inviteError: '',
  lastCreatedRoom: null,
  composerType: 'text',
  composerStatus: '记录此刻',
  composerMentions: [],
  composerImage: null,
  composerImageLoading: false,
  composerBody: '',
  composerLocationMode: 'precise',
  customStatuses: loadQuickStatuses(),
  reactionsByMe: {},
};

function todayKey(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function randomGradient(id = '') {
  const palettes = [
    ['#efb78f','#d9786f'], ['#d5c5ef','#9c8bd7'], ['#bfd8c3','#7caf90'],
    ['#ecdca1','#d1a950'], ['#bdd9ea','#79aeca'], ['#efc2cf','#d6829c'],
  ];
  let hash = 0;
  for (const char of String(id)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const [a, b] = palettes[hash % palettes.length];
  return `linear-gradient(135deg,${a},${b})`;
}

function loadProfile() {
  try {
    const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null');
    if (saved?.id) return { ...saved, avatar: randomGradient(saved.id) };
  } catch { /* create a new device profile */ }
  const id = crypto.randomUUID?.() || `member-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return { id, name: '新朋友', status: '把今天收进地图里', avatarData: null, avatar: randomGradient(id) };
}

function saveProfile() {
  try {
    const { avatar, ...profile } = state.profile;
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch { toast('资料已应用，但浏览器存储空间不足'); }
}

function loadMemberships() {
  try {
    const value = JSON.parse(localStorage.getItem(MEMBERSHIP_KEY) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch { return {}; }
}

function saveMemberships() {
  localStorage.setItem(MEMBERSHIP_KEY, JSON.stringify(state.memberships));
}

function saveMembership(membership) {
  state.memberships[membership.roomId] = membership;
  saveMemberships();
}

function removeMembership(roomId) {
  delete state.memberships[roomId];
  saveMemberships();
  state.rooms = state.rooms.filter((room) => room.id !== roomId);
}

function loadQuickStatuses() {
  try {
    const saved = JSON.parse(localStorage.getItem(QUICK_STATUS_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((item) => typeof item === 'string').slice(0, 12) : [];
  } catch { return []; }
}

function saveQuickStatuses() {
  localStorage.setItem(QUICK_STATUS_KEY, JSON.stringify(state.customStatuses));
}

function esc(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function icon(name) {
  const icons = {
    arrow: '←', close: '×', plus: '+', locate: '◎', users: '◉', more: '•••',
    zoomIn: '+', zoomOut: '−', report: '✦', settings: '⚙', chevron: '›',
    link: '↗', copy: '⧉', upload: '↑', invite: '⌁', logout: '↪',
  };
  return icons[name] || '•';
}

function logoMark() {
  return '<img class="brand-logo" src="./assets/logo.svg" alt="同频地图">';
}

function initials(member) {
  const name = String(member?.name || '好友').trim();
  return name.slice(0, 2).toUpperCase();
}

function avatar(member, cls = '') {
  const image = isSafeImageDataUrl(member?.avatarData)
    ? `<img src="${member.avatarData}" alt="${esc(member.name || '用户')}头像" loading="lazy" decoding="async">`
    : esc(initials(member));
  return `<span class="avatar ${cls}" style="background:${member?.avatar || randomGradient(member?.id)}">${image}</span>`;
}

function navigate(path) {
  location.hash = path.startsWith('#') ? path : `#${path}`;
}

function toast(message) {
  const node = document.createElement('div');
  node.className = 'toast';
  node.textContent = message;
  document.body.appendChild(node);
  setTimeout(() => node.remove(), 2600);
}

function copyText(value, success = '已复制') {
  navigator.clipboard?.writeText(value).then(() => toast(success)).catch(() => {
    const input = document.createElement('textarea');
    input.value = value;
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    input.remove();
    toast(success);
  });
}

function activeRoom() {
  return state.rooms.find((room) => room.id === state.activeRoomId) || null;
}

function activeMembership() {
  return state.activeRoomId ? state.memberships[state.activeRoomId] : null;
}

function memberById(id) {
  return state.members.find((member) => member.id === id) || (id === state.profile.id ? state.profile : { id, name: '房间成员', avatar: randomGradient(id) });
}

function formatUpdated(recordedAt) {
  if (!recordedAt) return '未共享位置';
  const diff = Date.now() - new Date(recordedAt).getTime();
  if (!Number.isFinite(diff) || diff < 60_000) return '刚刚更新';
  if (diff < 60 * 60_000) return `${Math.max(1, Math.round(diff / 60_000))}分钟前`;
  if (diff < 24 * 60 * 60_000) return `${Math.round(diff / 3_600_000)}小时前`;
  return `${Math.round(diff / 86_400_000)}天前`;
}

function hydrateRoomState(snapshot) {
  if (!snapshot?.room) return;
  const room = snapshot.room;
  room.members = Array.isArray(room.members) ? room.members : [];
  const index = state.rooms.findIndex((item) => item.id === room.id);
  if (index >= 0) state.rooms[index] = room;
  else state.rooms.push(room);
  state.locations = snapshot.locations || {};
  state.posts = Array.isArray(snapshot.posts) ? snapshot.posts : [];
  rebuildMembers();
}

function rebuildMembers() {
  const room = activeRoom();
  state.members = (room?.members || []).map((profile) => {
    const location = state.locations[profile.id];
    const recordedAt = location?.recordedAt;
    const stale = recordedAt ? Date.now() - new Date(recordedAt).getTime() > APP_CONFIG.staleAfterMs : true;
    return {
      ...profile,
      avatar: randomGradient(profile.id),
      lat: Number.isFinite(Number(location?.lat)) ? Number(location.lat) : null,
      lng: Number.isFinite(Number(location?.lng)) ? Number(location.lng) : null,
      accuracy: location?.accuracy,
      updated: formatUpdated(recordedAt),
      online: Boolean(state.presence[profile.id]) || (!stale && Boolean(location)),
      stale,
      status: profile.status || (location ? '正在共享位置' : '尚未共享位置'),
    };
  });
  const mine = state.members.find((item) => item.id === state.profile.id);
  if (mine) state.profile = { ...state.profile, ...mine, avatar: randomGradient(mine.id) };
}

function filteredPosts() {
  return state.posts
    .filter((post) => {
      if (state.selectedDate && post.date !== state.selectedDate) return false;
      if (state.selectedMemberId !== 'all' && post.authorId !== state.selectedMemberId) return false;
      if (state.contentType !== 'all' && post.type !== state.contentType) return false;
      return true;
    })
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
}

async function bootstrapRooms() {
  state.loading = true;
  const valid = [];
  for (const membership of Object.values(state.memberships)) {
    try {
      const { room } = await RoomApi.room(membership);
      valid.push(room);
    } catch (error) {
      if ([403, 404].includes(error.status)) removeMembership(membership.roomId);
    }
  }
  state.rooms = valid;
  state.loading = false;
  state.ready = true;
}

function pageTopbar(actions = '') {
  return `<header class="topbar container"><button class="brand" data-nav="/">${logoMark()}<span>同频地图</span></button><div class="nav-actions">${actions}</div></header>`;
}

function welcomePage() {
  return `<main class="page landing-page">
    ${pageTopbar(`<button class="btn btn-ghost" data-nav="/rooms">我的房间</button>`)}
    <section class="hero container">
      <div class="hero-copy-wrap"><div class="eyebrow">Private shared map</div><h1>我们在不同的地方，<br><em>也在同一张地图里。</em></h1><p class="hero-copy">创建真正独立的房间，用唯一邀请码邀请好友。成员授权后，头像会显示在真实地图坐标上。</p><div class="hero-actions"><button class="btn btn-primary" data-nav="/rooms/new">创建我们的地图 ${icon('chevron')}</button><button class="btn btn-secondary" data-open-join>输入邀请码加入</button></div><div class="privacy-line">⌁ 房间隔离 · 独立邀请码 · 可随时暂停位置</div></div>
      <div class="hero-visual card"><div class="demo-map map-pattern"><span class="member-marker marker-a">${avatar(state.profile)}</span><span class="member-marker marker-b"><span class="avatar" style="background:${randomGradient('friend-a')}">好友</span></span><div class="demo-bubble"><strong>真实地图已经准备好</strong><span>创建房间后开启位置即可显示坐标</span></div></div></div>
    </section>
  </main>`;
}

function onboardingPage() {
  return `<main class="page auth-page"><section class="auth-card card wide-card">
    <button class="btn btn-ghost btn-icon" data-nav="/rooms">${icon('arrow')}</button>
    <div class="eyebrow">Device profile</div><h1>设置这台设备的身份</h1><p class="muted">这不是正式账号登录，但好友会在地图、动态和评论中看到这个名字与头像。</p>
    <form class="form-grid" id="profileForm">
      <div class="avatar-editor"><div id="profileAvatarPreview">${avatar(state.profile, 'avatar-lg')}</div><div class="avatar-editor-actions"><label class="btn btn-secondary" for="avatarInput">上传并裁剪头像</label><input id="avatarInput" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden>${state.profile.avatarData ? '<button class="btn btn-ghost" type="button" data-remove-avatar>移除头像</button>' : ''}<p class="tiny muted">头像会同步到当前加入的房间</p></div></div>
      <div class="field"><label for="profileName">昵称</label><input class="input" id="profileName" value="${esc(state.profile.name === '新朋友' ? '' : state.profile.name)}" minlength="1" maxlength="20" placeholder="例如：王奕" required></div>
      <div class="field"><label for="profileStatus">一句话状态</label><input class="input" id="profileStatus" value="${esc(state.profile.status || '')}" maxlength="60"></div>
      <button class="btn btn-primary" type="submit">保存资料</button>
    </form>
  </section></main>`;
}

function roomCard(room, index) {
  const colors = ['#efc1ad','#cfc1e6','#bfd3c3','#c8dbe5','#ead8a8','#e7b5bb'];
  return `<article class="room-card card" data-open-room="${room.id}" style="--room-color:${colors[index % colors.length]}"><div class="room-card-head"><div class="room-icon">${index % 2 ? '∞' : '☀'}</div><span class="pill">${room.memberCount || room.members?.length || 1} 人</span></div><h2>${esc(room.name)}</h2><p class="muted">${esc(room.subtitle || '把今天收进同一张地图')}</p><div class="room-meta"><div class="avatar-stack">${(room.members || []).slice(0, 5).map((member) => avatar({ ...member, avatar: randomGradient(member.id) })).join('')}</div><span class="small muted">进入地图 ${icon('chevron')}</span></div></article>`;
}

function roomsPage() {
  const cards = state.rooms.length
    ? `<div class="room-grid">${state.rooms.map(roomCard).join('')}</div>`
    : `<div class="card" style="padding:46px;text-align:center;max-width:760px;margin:30px auto"><div style="font-size:52px">🗺️</div><h2>还没有共同地图</h2><p class="muted">创建一个新房间，或者输入好友发来的邀请码。</p><div class="hero-actions" style="justify-content:center"><button class="btn btn-primary" data-nav="/rooms/new">＋ 创建房间</button><button class="btn btn-secondary" data-open-join>输入邀请码</button></div></div>`;
  return `<main class="page">${pageTopbar(`${avatar(state.profile)}<button class="btn btn-ghost" data-nav="/onboarding">编辑资料</button>`)}<section class="container"><div class="dashboard-head"><div><div class="eyebrow">Your shared spaces</div><h1>你的地图</h1><p class="muted">每个房间拥有独立成员、位置与邀请码。</p></div><div class="nav-actions"><button class="btn btn-secondary" data-open-join>输入邀请码</button><button class="btn btn-primary" data-nav="/rooms/new">＋ 创建房间</button></div></div>${cards}</section></main>`;
}

function createRoomPage() {
  return `<main class="page auth-page"><section class="auth-card card wide-card"><button class="btn btn-ghost btn-icon" data-nav="/rooms">${icon('arrow')}</button><div class="eyebrow">Create a private room</div><h1>创建新的共同地图</h1><p class="muted">提交后会真正写入服务器，并生成一个独立邀请码。</p><form class="form-grid" id="createRoomForm"><div class="field"><label for="roomName">房间名称</label><input class="input" id="roomName" maxlength="50" placeholder="例如：周末不失联" required></div><div class="field"><label for="roomSubtitle">房间签名</label><input class="input" id="roomSubtitle" maxlength="120" placeholder="今天也要交换生活碎片"></div><div class="field"><label>房间主题</label><div class="theme-options">${['peach','sage','blue','lavender','yellow','rose'].map((theme, index) => `<button type="button" class="theme-swatch ${index === 0 ? 'active' : ''}" data-theme="${theme}" style="background:${['#efc1ad','#bfd3c3','#c8dbe5','#d4c6e8','#ead8a8','#e7b5bb'][index]}" aria-label="选择主题"></button>`).join('')}</div></div><button class="btn btn-primary" type="submit">创建房间并生成邀请码</button></form></section></main>`;
}

function createSuccessPage() {
  const room = state.lastCreatedRoom || activeRoom();
  if (!room) return `<main class="page auth-page"><section class="auth-card card"><h1>房间资料未找到</h1><button class="btn btn-primary" data-nav="/rooms">返回房间列表</button></section></main>`;
  const link = `${location.origin}${location.pathname}#/join/${room.inviteCode}`;
  return `<main class="page auth-page"><section class="auth-card card" style="text-align:center"><div style="font-size:54px">🎉</div><h1>“${esc(room.name)}”创建成功</h1><p class="muted">这个邀请码只属于当前房间。</p><div class="card" style="padding:22px;margin:26px 0;background:white"><div class="tiny muted">邀请码</div><div style="font-size:36px;font-weight:850;letter-spacing:.14em;margin-top:6px">${esc(room.inviteCode)}</div></div><div class="form-grid"><button class="btn btn-secondary" data-copy="${esc(room.inviteCode)}">${icon('copy')} 复制邀请码</button><button class="btn btn-secondary" data-copy="${esc(link)}">${icon('link')} 复制邀请链接</button><button class="btn btn-primary" data-open-room="${room.id}">进入房间地图</button></div></section></main>`;
}

function joinPage(code) {
  if (state.inviteError) return `<main class="page auth-page"><section class="auth-card card" style="text-align:center"><div style="font-size:56px">⌁</div><h1>邀请码无法使用</h1><p class="muted">${esc(state.inviteError)}</p><button class="btn btn-primary" data-open-join>重新输入</button><button class="btn btn-ghost" data-nav="/rooms">返回房间列表</button></section></main>`;
  if (!state.invitePreview) return `<main class="page auth-page"><section class="auth-card card" style="text-align:center"><span class="spinner"></span><h2>正在验证邀请码</h2><p class="muted">${esc(code)}</p></section></main>`;
  const room = state.invitePreview;
  const alreadyJoined = Boolean(state.memberships[room.id]);
  const needsName = state.profile.name === '新朋友';
  return `<main class="page auth-page"><section class="auth-card card" style="text-align:center"><div class="room-icon" style="margin:auto">⌖</div><div class="eyebrow">Private invitation</div><h1>${esc(room.name)}</h1><p class="muted">${esc(room.subtitle || '好友邀请你进入一张共同地图')}</p><div class="avatar-stack" style="justify-content:center;margin:24px 0">${(room.members || []).slice(0, 6).map((member) => avatar({ ...member, avatar: randomGradient(member.id) })).join('')}</div>${needsName && !alreadyJoined ? '<div class="field" style="text-align:left;margin:18px 0"><label for="joinNickname">你在房间里的昵称</label><input class="input" id="joinNickname" maxlength="20" placeholder="例如：小夏" autocomplete="nickname" required></div>' : ''}<div class="privacy-note"><strong>加入后可以看到什么？</strong><p>只有房间成员能接收这个房间的位置和动态。你可以自行决定是否开启定位，并随时暂停。</p></div><button class="btn btn-primary" style="width:100%;margin-top:20px" data-join-code="${esc(code)}">${alreadyJoined ? '进入房间' : needsName ? '设置昵称并加入' : `以“${esc(state.profile.name)}”加入`}</button><button class="btn btn-ghost" style="width:100%;margin-top:8px" data-nav="/rooms">暂时不加入</button></section></main>`;
}

function roomMembers() {
  return state.members;
}

function roomSidebar() {
  const room = activeRoom();
  const membership = activeMembership();
  return `<aside class="app-panel sidebar"><div class="sidebar-head"><button class="brand" data-nav="/rooms">${logoMark()}</button><span class="sync-pill ${state.syncOnline ? 'online' : 'local'}"><span class="dot"></span>${state.syncOnline ? '多人实时' : '正在重连'}</span></div><div class="room-switcher">${state.rooms.map((item, index) => `<button class="room-nav-item ${item.id === room.id ? 'active' : ''}" data-open-room="${item.id}"><span class="room-mini-icon">${index % 2 ? '∞' : '☀'}</span><span><strong class="small">${esc(item.name)}</strong><span class="tiny muted" style="display:block;margin-top:3px">${item.memberCount || item.members?.length || 1} 人</span></span></button>`).join('')}</div><div class="sidebar-section"><div class="section-title"><h3>实时位置</h3><span class="tiny muted">${roomMembers().length} 人</span></div><div class="member-list">${roomMembers().map((member) => `<button class="member-row ${member.stale ? 'stale' : ''} ${state.selectedMemberId === member.id ? 'active' : ''}" data-member="${member.id}">${avatar(member)}<span class="member-info"><strong>${esc(member.name)} ${member.online ? '<span class="online-dot"></span>' : ''}</strong><span>${esc(member.status)} · ${esc(member.updated)}</span></span></button>`).join('') || '<p class="small muted">等待成员加入</p>'}</div></div><div class="sidebar-footer"><button class="btn btn-secondary" data-open-invite>${icon('invite')} 邀请好友</button><div class="user-menu">${avatar(state.profile)}<div><strong class="small">${esc(state.profile.name)}</strong><span class="tiny muted" style="display:block">${state.locationEnabled ? '正在共享位置' : '位置未开启'}</span></div><button class="btn btn-ghost btn-icon" data-open-settings>${icon('settings')}</button></div>${membership ? '<button class="btn btn-ghost" data-leave-room>退出房间</button>' : ''}</div></aside>`;
}

function mapHead() {
  const room = activeRoom();
  return `<div class="map-head desktop-only"><div class="room-heading">${logoMark()}<div><h2>${esc(room.name)}</h2><p>${esc(room.subtitle || '共同地图')}</p></div></div><div class="filters"><span class="live-status ${state.syncOnline ? 'online' : ''}"><span class="pulse-dot"></span>${state.syncOnline ? '实时同步中' : '正在连接'}</span><select class="filter-select" id="memberFilter"><option value="all">所有人</option>${roomMembers().map((member) => `<option value="${member.id}" ${state.selectedMemberId === member.id ? 'selected' : ''}>${esc(member.name)}</option>`).join('')}</select><select class="filter-select" id="typeFilter"><option value="all">全部内容</option><option value="image" ${state.contentType === 'image' ? 'selected' : ''}>图片</option><option value="text" ${state.contentType === 'text' ? 'selected' : ''}>文字</option><option value="status" ${state.contentType === 'status' ? 'selected' : ''}>状态</option></select><select class="filter-select" id="bubbleFilter"><option value="compact" ${state.bubbleMode === 'compact' ? 'selected' : ''}>缩略气泡</option><option value="standard" ${state.bubbleMode === 'standard' ? 'selected' : ''}>标准气泡</option><option value="expanded" ${state.bubbleMode === 'expanded' ? 'selected' : ''}>展开气泡</option></select><button class="btn btn-secondary" data-open-invite>邀请好友</button></div></div>`;
}

function locationControl() {
  return state.locationEnabled
    ? '<button class="location-sharing-pill" data-pause-location><span class="pulse-dot"></span>正在共享 · 点击暂停</button>'
    : `<div class="permission-banner"><span class="permission-icon">📍</span><p><strong>${state.locationDenied ? '位置尚未开启' : '开启实时位置共享'}</strong><br>${state.locationDenied ? '请检查浏览器和系统定位权限。' : '授权后，房间好友会在地图上看到你的当前位置。'}</p><button class="btn btn-soft" data-enable-location>${state.locationDenied ? '重试' : '开启'}</button><button class="btn btn-ghost btn-icon" data-dismiss-location>×</button></div>`;
}

function mapCanvas() {
  const noPositions = !roomMembers().some((member) => Number.isFinite(member.lat) && Number.isFinite(member.lng));
  return `<div class="map-canvas real-map-shell"><div id="realMap" class="real-map" aria-label="房间成员实时位置地图"></div><div class="map-controls"><button class="btn btn-secondary btn-icon" data-show-all title="查看所有成员">${icon('users')}</button><button class="btn btn-secondary btn-icon" data-locate title="回到自己">${icon('locate')}</button><div class="control-stack"><button class="btn btn-icon" data-zoom="in">${icon('zoomIn')}</button><button class="btn btn-icon" data-zoom="out">${icon('zoomOut')}</button></div></div><div class="composer-fab"><button class="btn btn-primary" data-open-composer>＋ 记录此刻</button></div><div class="map-provider-badge">OpenStreetMap · 房间实时坐标</div>${noPositions ? '<div class="map-empty-hint"><strong>地图已经加载</strong><span>开启位置后，你的头像会出现在真实坐标上。</span></div>' : ''}<div id="locationControl">${locationControl()}</div></div>`;
}

function timelineItem(post) {
  const author = memberById(post.authorId);
  const reactionCount = Object.values(post.reactions || {}).reduce((sum, count) => sum + Number(count || 0), 0);
  return `<article class="timeline-item ${state.selectedPostId === post.id ? 'active' : ''}" data-post="${post.id}"><div class="timeline-author">${avatar(author)}<div><strong class="small">${esc(author.name)}</strong><div class="tiny muted">${esc(post.time)} · ${esc(post.status || post.type)}</div></div></div><p class="timeline-copy">${esc(post.body)}</p>${isSafeImageDataUrl(post.photoData) ? `<img class="timeline-photo" style="width:100%;object-fit:cover" src="${post.photoData}" alt="发布图片">` : ''}<div class="timeline-meta"><span>${esc(post.location || '未显示位置')}</span><span>◌ ${post.comments?.length || 0} · ${reactionCount} 回应</span></div></article>`;
}

function timelineContent() {
  const posts = filteredPosts();
  if (!posts.length) return `<div class="card" style="padding:30px;text-align:center"><div style="font-size:34px">□</div><h3>房间还没有记录</h3><p class="small muted">开启位置，发布第一条此刻。</p><button class="btn btn-primary" data-open-composer>发布第一条</button></div>`;
  return posts.map(timelineItem).join('');
}

function timelinePanel() {
  return `<aside class="app-panel timeline-panel"><div class="timeline-head"><div class="timeline-head-row"><div><h3>今天的时间线</h3><div class="tiny muted">${filteredPosts().length} 条共同记录</div></div><button class="btn btn-ghost btn-icon" data-collapse-right>${icon('close')}</button></div></div><div class="timeline-list" id="desktopTimelineList">${timelineContent()}</div><div class="timeline-footer"><button class="btn btn-secondary" style="width:100%" data-open-invite>复制房间邀请链接</button></div></aside>`;
}

function mobileDrawer() {
  return `<div class="mobile-drawer mobile-only ${state.drawerState}" id="mobileDrawer"><div class="drawer-handle"></div><div class="drawer-bar"><div><strong class="small">今天的时间线</strong><span class="tiny muted" style="display:block">${filteredPosts().length} 条共同记录</span></div><div><button class="btn btn-ghost btn-icon" data-open-invite>${icon('invite')}</button><button class="btn btn-ghost btn-icon" data-drawer="toggle">${state.drawerState === 'full' ? '↓' : '↑'}</button></div></div><div class="drawer-content" id="mobileTimelineList">${timelineContent()}</div></div>`;
}

function roomPage() {
  const room = activeRoom();
  if (!room) return `<main class="page auth-page"><section class="auth-card card"><h1>无法进入房间</h1><p class="muted">本设备没有该房间的有效成员凭证。</p><button class="btn btn-primary" data-nav="/rooms">返回房间列表</button></section></main>`;
  const columns = state.rightCollapsed ? '246px minmax(420px,1fr)' : '';
  return `<main class="room-page"><div class="app-shell" style="${state.rightCollapsed ? `grid-template-columns:${columns}` : ''}">${roomSidebar()}<section class="app-panel map-panel">${mapHead()}<div class="mobile-room-head mobile-only"><button class="mobile-room-title" data-nav="/rooms"><strong>${esc(room.name)}</strong><span>${room.memberCount || room.members?.length || 1} 位成员 · 私密房间</span></button><button class="btn btn-secondary btn-icon" data-open-invite>${icon('invite')}</button></div>${mapCanvas()}${mobileDrawer()}</section>${state.rightCollapsed ? '<button class="btn btn-secondary btn-icon desktop-only" style="position:fixed;right:18px;top:22px;z-index:600" data-collapse-right>‹</button>' : timelinePanel()}</div></main>`;
}

function loadingPage(message = '正在连接房间') {
  return `<main class="page auth-page"><section class="auth-card card" style="text-align:center"><span class="spinner"></span><h2>${esc(message)}</h2><p class="muted">请保持网络连接</p></section></main>`;
}

async function loadInvitePreview(code) {
  state.invitePreview = null;
  state.inviteError = '';
  renderCurrentRoute();
  try {
    const { room } = await RoomApi.inviteInfo(code);
    state.invitePreview = room;
  } catch (error) {
    state.inviteError = error.message;
  }
  renderCurrentRoute();
}

async function connectRoom(roomId) {
  const membership = state.memberships[roomId];
  if (!membership) return false;
  state.activeRoomId = roomId;
  state.syncClient?.disconnect();
  state.syncClient = new SyncClient({
    onStatus: ({ online, mode, error }) => {
      state.syncOnline = online;
      state.syncMode = mode;
      document.querySelectorAll('.sync-pill,.live-status').forEach((node) => node.classList.toggle('online', online));
      if (error?.status === 403) toast('房间凭证已失效，请重新加入');
    },
    onEvent: handleSyncEvent,
  });
  return state.syncClient.connect(membership);
}

function handleSyncEvent(event) {
  const { type, payload } = event || {};
  if (type === 'snapshot') {
    hydrateRoomState(payload);
    refreshRoomView();
    setTimeout(() => state.liveMap?.fitMembers(), 120);
    return;
  }
  if (type === 'location') {
    state.locations[payload.userId] = payload;
  } else if (type === 'profile') {
    const member = payload.member;
    const room = activeRoom();
    if (room && member) {
      const index = room.members.findIndex((item) => item.id === member.id);
      if (index >= 0) room.members[index] = member;
      else room.members.push(member);
    }
  } else if (type === 'post' && payload.post) {
    if (!state.posts.some((item) => item.id === payload.post.id)) state.posts.push(payload.post);
  } else if (type === 'comment') {
    const post = state.posts.find((item) => item.id === payload.postId);
    if (post && !post.comments?.some((item) => item.id === payload.comment.id)) {
      post.comments = [...(post.comments || []), payload.comment];
    }
  } else if (type === 'reaction') {
    const post = state.posts.find((item) => item.id === payload.postId);
    if (post) post.reactions = { ...(post.reactions || {}), [payload.emoji]: payload.count };
  } else if (type === 'presence') {
    state.presence[payload.memberId] = Boolean(payload.online);
  } else if (type === 'member_joined' && payload.member) {
    const room = activeRoom();
    if (room && !room.members.some((item) => item.id === payload.member.id)) room.members.push(payload.member);
  } else if (type === 'member_left') {
    const room = activeRoom();
    if (room) room.members = room.members.filter((item) => item.id !== payload.memberId);
    delete state.locations[payload.memberId];
  } else if (type === 'location_removed') {
    delete state.locations[payload.userId];
  } else if (type === 'invite_rotated') {
    const room = activeRoom();
    if (room) room.inviteCode = payload.inviteCode;
  }
  rebuildMembers();
  refreshRoomView();
}

function renderCurrentRoute() {
  state.liveMap?.destroy();
  state.liveMap = null;
  const route = (location.hash || '#/').slice(1);
  state.route = route;
  document.body.classList.toggle('room-runtime', route.startsWith('/room/'));
  portal.innerHTML = '';
  if (!state.ready) app.innerHTML = loadingPage('正在读取你的房间');
  else if (route === '/' || route === '') app.innerHTML = welcomePage();
  else if (route === '/onboarding') app.innerHTML = onboardingPage();
  else if (route === '/rooms') app.innerHTML = roomsPage();
  else if (route === '/rooms/new') app.innerHTML = createRoomPage();
  else if (route.startsWith('/rooms/success')) app.innerHTML = createSuccessPage();
  else if (route.startsWith('/join/')) app.innerHTML = joinPage(route.split('/').pop());
  else if (route.startsWith('/room/')) app.innerHTML = roomPage();
  else app.innerHTML = `<main class="page auth-page"><section class="auth-card card"><h1>页面没有找到</h1><button class="btn btn-primary" data-nav="/">回到首页</button></section></main>`;
  bindPageEvents();
  if (route.startsWith('/room/') && activeRoom()) initLiveMap();
}

async function renderRoute() {
  const route = (location.hash || '#/').slice(1);
  if (route.startsWith('/join/')) {
    const code = route.split('/').pop();
    if (!state.invitePreview || state.invitePreview.inviteCode !== code) {
      renderCurrentRoute();
      await loadInvitePreview(code);
      return;
    }
  }
  if (route.startsWith('/room/')) {
    const roomId = route.split('/')[2];
    state.activeRoomId = roomId;
    if (!state.rooms.some((room) => room.id === roomId) && state.memberships[roomId]) {
      app.innerHTML = loadingPage();
      try {
        const { room } = await RoomApi.room(state.memberships[roomId]);
        state.rooms.push(room);
      } catch (error) {
        toast(error.message);
      }
    }
    renderCurrentRoute();
    if (activeRoom() && state.syncRoomId !== roomId) {
      state.syncRoomId = roomId;
      await connectRoom(roomId);
    }
    return;
  }
  renderCurrentRoute();
}

function refreshRoomView() {
  const route = (location.hash || '#/').slice(1);
  if (!route.startsWith('/room/')) return;
  const sidebar = document.querySelector('.sidebar');
  const head = document.querySelector('.map-head');
  const timeline = document.querySelector('.timeline-panel');
  const mobile = document.querySelector('#mobileDrawer');
  const location = document.querySelector('#locationControl');
  if (sidebar) sidebar.outerHTML = roomSidebar();
  if (head) head.outerHTML = mapHead();
  if (timeline) timeline.outerHTML = timelinePanel();
  if (mobile) mobile.outerHTML = mobileDrawer();
  if (location) location.innerHTML = locationControl();
  bindRoomEvents();
  refreshLiveMap();
}

function initLiveMap() {
  const container = document.querySelector('#realMap');
  if (!container) return;
  state.liveMap = new LiveMap({
    onMemberClick: (memberId) => {
      state.selectedMemberId = state.selectedMemberId === memberId ? 'all' : memberId;
      state.liveMap?.focusMember(memberId);
      refreshRoomView();
    },
    onPostClick: (postId) => {
      state.selectedPostId = postId;
      refreshLiveMap();
      openPostDetail(postId);
    },
  });
  state.liveMap.init(container);
  refreshLiveMap();
}

function refreshLiveMap() {
  state.liveMap?.render({
    members: roomMembers(),
    posts: filteredPosts(),
    currentUserId: state.profile.id,
    selectedMemberId: state.selectedMemberId,
    selectedPostId: state.selectedPostId,
    bubbleMode: state.bubbleMode,
    memberById,
  });
}

function bindPageEvents() {
  document.querySelectorAll('[data-nav]').forEach((node) => node.addEventListener('click', () => navigate(node.dataset.nav)));
  document.querySelectorAll('[data-open-room]').forEach((node) => node.addEventListener('click', () => navigate(`/room/${node.dataset.openRoom}`)));
  document.querySelectorAll('[data-open-join]').forEach((node) => node.addEventListener('click', openJoinPrompt));
  document.querySelectorAll('[data-copy]').forEach((node) => node.addEventListener('click', () => copyText(node.dataset.copy)));

  document.querySelector('#profileForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    state.profile.name = document.querySelector('#profileName').value.trim().slice(0, 20) || '新朋友';
    state.profile.status = document.querySelector('#profileStatus').value.trim().slice(0, 60);
    saveProfile();
    for (const membership of Object.values(state.memberships)) {
      if (membership.roomId === state.activeRoomId && state.syncClient) {
        await state.syncClient.publish('profile', state.profile);
      }
    }
    toast('资料已保存');
    navigate('/rooms');
  });

  document.querySelector('#avatarInput')?.addEventListener('change', async (event) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    try {
      const cropped = await openAvatarCropper(file, { title: '裁剪你的头像' });
      state.profile.avatarData = cropped;
      saveProfile();
      const preview = document.querySelector('#profileAvatarPreview');
      if (preview) preview.innerHTML = avatar(state.profile, 'avatar-lg');
    } catch (error) {
      if (error?.message !== 'cancelled') toast(error.message || '头像读取失败');
    }
  });
  document.querySelector('[data-remove-avatar]')?.addEventListener('click', () => {
    state.profile.avatarData = null;
    saveProfile();
    renderCurrentRoute();
  });

  document.querySelectorAll('[data-theme]').forEach((node) => node.addEventListener('click', () => {
    document.querySelectorAll('[data-theme]').forEach((item) => item.classList.remove('active'));
    node.classList.add('active');
  }));

  document.querySelector('#createRoomForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = '正在创建…';
    try {
      const result = await RoomApi.create({
        name: document.querySelector('#roomName').value,
        subtitle: document.querySelector('#roomSubtitle').value,
        theme: document.querySelector('[data-theme].active')?.dataset.theme || 'peach',
        profile: state.profile,
      });
      saveMembership(result.membership);
      state.rooms.push(result.room);
      state.lastCreatedRoom = result.room;
      state.activeRoomId = result.room.id;
      navigate(`/rooms/success?room=${result.room.id}`);
    } catch (error) {
      toast(error.message);
      button.disabled = false;
      button.textContent = '创建房间并生成邀请码';
    }
  });

  document.querySelector('[data-join-code]')?.addEventListener('click', async (event) => {
    const code = event.currentTarget.dataset.joinCode;
    const existing = state.invitePreview && state.memberships[state.invitePreview.id];
    const joinNickname = document.querySelector('#joinNickname')?.value.trim().slice(0, 20);
    if (!existing && state.profile.name === '新朋友') {
      if (!joinNickname) {
        document.querySelector('#joinNickname')?.focus();
        return toast('请先填写你的昵称');
      }
      state.profile.name = joinNickname;
      saveProfile();
    }
    if (existing) {
      navigate(`/room/${state.invitePreview.id}`);
      return;
    }
    event.currentTarget.disabled = true;
    event.currentTarget.textContent = '正在加入…';
    try {
      const result = await RoomApi.join({ code, profile: state.profile });
      saveMembership(result.membership);
      const index = state.rooms.findIndex((room) => room.id === result.room.id);
      if (index >= 0) state.rooms[index] = result.room;
      else state.rooms.push(result.room);
      state.activeRoomId = result.room.id;
      navigate(`/room/${result.room.id}`);
      setTimeout(() => openLocationIntro(), 350);
    } catch (error) {
      toast(error.message);
      event.currentTarget.disabled = false;
      event.currentTarget.textContent = '重新加入';
    }
  });

  bindRoomEvents();
}

function bindRoomEvents() {
  document.querySelectorAll('[data-member]').forEach((node) => node.addEventListener('click', () => {
    state.selectedMemberId = state.selectedMemberId === node.dataset.member ? 'all' : node.dataset.member;
    state.liveMap?.focusMember(node.dataset.member);
    refreshRoomView();
  }));
  document.querySelectorAll('[data-post]').forEach((node) => node.addEventListener('click', () => openPostDetail(node.dataset.post)));
  document.querySelectorAll('[data-open-composer]').forEach((node) => node.addEventListener('click', openComposer));
  document.querySelectorAll('[data-open-invite]').forEach((node) => node.addEventListener('click', openInvitePanel));
  document.querySelectorAll('[data-open-settings]').forEach((node) => node.addEventListener('click', () => navigate('/onboarding')));
  document.querySelector('[data-enable-location]')?.addEventListener('click', startLocationSharing);
  document.querySelector('[data-pause-location]')?.addEventListener('click', stopLocationSharing);
  document.querySelector('[data-dismiss-location]')?.addEventListener('click', (event) => event.currentTarget.closest('.permission-banner')?.remove());
  document.querySelector('[data-show-all]')?.addEventListener('click', () => {
    state.selectedMemberId = 'all';
    state.liveMap?.fitMembers();
    refreshRoomView();
  });
  document.querySelector('[data-locate]')?.addEventListener('click', () => {
    const me = memberById(state.profile.id);
    if (Number.isFinite(me.lat) && Number.isFinite(me.lng)) state.liveMap?.setView(me.lat, me.lng, 16);
    else toast('请先开启位置共享');
  });
  document.querySelectorAll('[data-zoom]').forEach((node) => node.addEventListener('click', () => node.dataset.zoom === 'in' ? state.liveMap?.zoomIn() : state.liveMap?.zoomOut()));
  document.querySelector('#memberFilter')?.addEventListener('change', (event) => {
    state.selectedMemberId = event.target.value;
    refreshRoomView();
  });
  document.querySelector('#typeFilter')?.addEventListener('change', (event) => {
    state.contentType = event.target.value;
    refreshRoomView();
  });
  document.querySelector('#bubbleFilter')?.addEventListener('change', (event) => {
    state.bubbleMode = event.target.value;
    refreshLiveMap();
  });
  document.querySelector('[data-collapse-right]')?.addEventListener('click', () => {
    state.rightCollapsed = !state.rightCollapsed;
    renderCurrentRoute();
  });
  document.querySelector('[data-drawer]')?.addEventListener('click', () => {
    state.drawerState = state.drawerState === 'collapsed' ? 'half' : state.drawerState === 'half' ? 'full' : 'collapsed';
    const drawer = document.querySelector('#mobileDrawer');
    if (drawer) drawer.className = `mobile-drawer mobile-only ${state.drawerState}`;
  });
  document.querySelector('[data-leave-room]')?.addEventListener('click', leaveCurrentRoom);
}

function openJoinPrompt() {
  portal.innerHTML = `<div class="overlay"><section class="modal"><div class="modal-head"><h2>输入房间邀请码</h2><button class="btn btn-ghost btn-icon" data-close-modal>×</button></div><form class="modal-body" id="joinCodeForm"><div class="field"><label for="joinCode">8 位邀请码</label><input class="input" id="joinCode" maxlength="12" autocomplete="off" autocapitalize="characters" placeholder="例如：7KQ9M2PX" required></div><button class="btn btn-primary" type="submit">验证邀请码</button></form></section></div>`;
  portal.querySelector('[data-close-modal]')?.addEventListener('click', () => { portal.innerHTML = ''; });
  portal.querySelector('#joinCodeForm')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const code = portal.querySelector('#joinCode').value.trim().toUpperCase();
    portal.innerHTML = '';
    state.invitePreview = null;
    state.inviteError = '';
    navigate(`/join/${code}`);
  });
  setTimeout(() => portal.querySelector('#joinCode')?.focus(), 50);
}

function openInvitePanel() {
  const room = activeRoom();
  if (!room) return;
  const membership = activeMembership();
  const mine = room.members.find((member) => member.id === state.profile.id);
  const canRotate = ['owner', 'admin'].includes(mine?.role);
  const link = `${location.origin}${location.pathname}#/join/${room.inviteCode}`;
  portal.innerHTML = `<div class="overlay"><section class="modal"><div class="modal-head"><div><h2>邀请好友加入</h2><p class="tiny muted">当前邀请码只对应“${esc(room.name)}”</p></div><button class="btn btn-ghost btn-icon" data-close-modal>×</button></div><div class="modal-body"><div class="card" style="padding:22px;text-align:center;background:white"><div class="tiny muted">房间邀请码</div><div id="inviteCodeText" style="font-size:34px;font-weight:850;letter-spacing:.14em;margin-top:6px">${esc(room.inviteCode)}</div></div><button class="btn btn-primary" data-copy-link style="width:100%">${icon('link')} 复制邀请链接</button><button class="btn btn-secondary" data-copy-code style="width:100%">${icon('copy')} 复制邀请码</button>${canRotate ? '<button class="btn btn-ghost" data-rotate-invite style="width:100%">重置邀请码</button>' : ''}<div class="privacy-note"><strong>邀请码有区别</strong><p>每个房间生成独立随机码。重置后旧邀请码立即失效，但已加入成员不会退出。</p></div></div></section></div>`;
  portal.querySelector('[data-close-modal]')?.addEventListener('click', () => { portal.innerHTML = ''; });
  portal.querySelector('[data-copy-link]')?.addEventListener('click', () => copyText(link, '邀请链接已复制'));
  portal.querySelector('[data-copy-code]')?.addEventListener('click', () => copyText(room.inviteCode, '邀请码已复制'));
  portal.querySelector('[data-rotate-invite]')?.addEventListener('click', async (event) => {
    event.currentTarget.disabled = true;
    try {
      const data = await RoomApi.rotateInvite(membership);
      room.inviteCode = data.inviteCode;
      portal.innerHTML = '';
      openInvitePanel();
      toast('邀请码已重置，旧码已失效');
    } catch (error) {
      toast(error.message);
      event.currentTarget.disabled = false;
    }
  });
}

function openLocationIntro() {
  portal.innerHTML = `<div class="overlay"><section class="modal"><div class="modal-head"><h2>让好友看到你的位置</h2><button class="btn btn-ghost btn-icon" data-close-modal>×</button></div><div class="modal-body"><div style="font-size:54px;text-align:center">📍</div><p class="muted" style="line-height:1.8">浏览器会询问定位权限。允许后，这台设备会持续把最新坐标发送到当前房间；暂停后，地图会移除你的位置。</p><button class="btn btn-primary" data-enable-location-modal style="width:100%">继续并开启位置</button><button class="btn btn-ghost" data-close-modal style="width:100%">暂时不开启</button></div></section></div>`;
  portal.querySelectorAll('[data-close-modal]').forEach((node) => node.addEventListener('click', () => { portal.innerHTML = ''; }));
  portal.querySelector('[data-enable-location-modal]')?.addEventListener('click', () => {
    portal.innerHTML = '';
    startLocationSharing();
  });
}

function distanceMeters(a, b) {
  if (!a || !b) return Infinity;
  const latitude = (a.lat + b.lat) / 2 * Math.PI / 180;
  const dy = (a.lat - b.lat) * 111320;
  const dx = (a.lng - b.lng) * 111320 * Math.cos(latitude);
  return Math.hypot(dx, dy);
}

async function publishLocation(position) {
  const coords = {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracy: position.coords.accuracy,
    heading: position.coords.heading,
    speed: position.coords.speed,
    recordedAt: new Date(position.timestamp || Date.now()).toISOString(),
  };
  const now = Date.now();
  if (now - state.lastLocationSentAt < APP_CONFIG.locationSendIntervalMs && distanceMeters(coords, state.lastLocationSent) < APP_CONFIG.locationMinDistanceMeters) return;
  state.lastLocationSentAt = now;
  state.lastLocationSent = coords;
  state.currentCoords = coords;
  state.locations[state.profile.id] = { ...coords, userId: state.profile.id };
  rebuildMembers();
  refreshRoomView();
  await state.syncClient?.publish('location', coords);
}

function startLocationSharing() {
  if (!window.isSecureContext && location.hostname !== 'localhost') {
    toast('真实定位需要 HTTPS，请使用 Render 的 https:// 地址');
    return;
  }
  if (!navigator.geolocation) {
    toast('当前浏览器不支持定位');
    return;
  }
  if (state.locationWatchId !== null) navigator.geolocation.clearWatch(state.locationWatchId);
  state.locationWatchId = navigator.geolocation.watchPosition(
    (position) => {
      state.locationEnabled = true;
      state.locationDenied = false;
      publishLocation(position).catch(() => toast('位置同步失败，正在重试'));
    },
    (error) => {
      state.locationEnabled = false;
      state.locationDenied = true;
      refreshRoomView();
      const messages = { 1: '定位权限被拒绝，请在浏览器设置中允许', 2: '暂时无法获取位置', 3: '定位超时，请重试' };
      toast(messages[error.code] || '定位失败');
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
  );
  state.locationEnabled = true;
  refreshRoomView();
}

async function stopLocationSharing() {
  if (state.locationWatchId !== null) navigator.geolocation.clearWatch(state.locationWatchId);
  state.locationWatchId = null;
  state.locationEnabled = false;
  delete state.locations[state.profile.id];
  rebuildMembers();
  await state.syncClient?.publish('location_remove', {});
  refreshRoomView();
  toast('已停止并移除当前房间中的位置');
}

function captureComposerDraft() {
  state.composerBody = portal.querySelector('#composerBody')?.value ?? state.composerBody;
  state.composerLocationMode = portal.querySelector('#locationMode')?.value ?? state.composerLocationMode;
}

function resetComposer() {
  state.composerType = 'text';
  state.composerStatus = '记录此刻';
  state.composerMentions = [];
  state.composerImage = null;
  state.composerImageLoading = false;
  state.composerBody = '';
  state.composerLocationMode = 'precise';
}

function addCustomStatus() {
  const input = portal.querySelector('#customStatusInput');
  const value = input?.value.trim().slice(0, 12);
  if (!value) return;
  if (![...DEFAULT_QUICK_STATUSES, ...state.customStatuses].includes(value)) state.customStatuses = [...state.customStatuses, value].slice(-12);
  state.composerStatus = value;
  saveQuickStatuses();
  captureComposerDraft();
  renderComposer();
}

function openComposer() {
  resetComposer();
  renderComposer();
}

function renderComposer() {
  const statuses = [...DEFAULT_QUICK_STATUSES, ...state.customStatuses];
  portal.innerHTML = `<div class="overlay"><section class="modal composer-modal"><div class="modal-head"><div><h2>记录此刻</h2><p class="tiny muted">动态只会发送到“${esc(activeRoom()?.name || '')}”</p></div><button class="btn btn-ghost btn-icon" data-close-modal>${icon('close')}</button></div><form class="modal-body" id="composerForm"><div class="composer-tabs">${[['text','Aa','文字'],['image','▧','相册'],['camera','▣','拍照'],['status','☺','状态']].map(([id, symbol, label]) => `<button class="composer-tab ${state.composerType === id ? 'active' : ''}" type="button" data-composer-type="${id}">${symbol} ${label}</button>`).join('')}</div><div class="field"><label for="composerBody">今天在做什么？</label><textarea class="textarea" id="composerBody" placeholder="写下一句此刻……">${esc(state.composerBody)}</textarea></div>${['image','camera'].includes(state.composerType) ? `<label class="upload-zone ${state.composerImageLoading ? 'is-loading' : ''}" for="composerImage">${state.composerImageLoading ? '<span class="upload-processing"><span class="spinner"></span><strong>正在优化图片…</strong></span>' : state.composerImage ? `<img src="${state.composerImage}" alt="上传预览"><span class="upload-change">点击更换图片</span>` : '<span class="upload-empty"><strong>↑ 选择一张照片</strong><span class="small muted">上传前会自动压缩</span></span>'}</label><input id="composerImage" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" ${state.composerType === 'camera' ? 'capture="environment"' : ''} hidden>` : ''}<div class="field"><label>快速状态</label><div class="status-options">${statuses.map((status) => `<button type="button" class="status-chip ${state.composerStatus === status ? 'active' : ''}" data-status="${esc(status)}">${esc(status)}</button>`).join('')}</div><div class="custom-status-row"><input class="input" id="customStatusInput" maxlength="12" placeholder="新增自定义状态"><button type="button" class="btn btn-secondary" data-add-status>＋ 添加</button></div></div><div class="field"><label for="locationMode">位置显示</label><select class="select" id="locationMode"><option value="precise" ${state.composerLocationMode === 'precise' ? 'selected' : ''}>当前位置</option><option value="approximate" ${state.composerLocationMode === 'approximate' ? 'selected' : ''}>模糊位置</option><option value="hidden" ${state.composerLocationMode === 'hidden' ? 'selected' : ''}>不显示位置</option></select></div><div class="field"><label>提到房间成员</label><div class="mention-list">${roomMembers().filter((member) => member.id !== state.profile.id).map((member) => `<button type="button" class="mention ${state.composerMentions.includes(member.id) ? 'active' : ''}" data-mention="${member.id}">${avatar(member)} ${esc(member.name)}</button>`).join('') || '<span class="small muted">还没有其他成员</span>'}</div></div><div class="composer-actions"><span class="small muted">以 ${avatar(state.profile)}<strong>${esc(state.profile.name)}</strong> 发布</span><button class="btn btn-primary" type="submit" ${state.composerImageLoading ? 'disabled' : ''}>发布到地图</button></div></form></section></div>`;
  portal.querySelector('[data-close-modal]')?.addEventListener('click', () => { portal.innerHTML = ''; });
  portal.querySelector('#composerBody')?.addEventListener('input', (event) => { state.composerBody = event.target.value; }, { passive: true });
  portal.querySelector('#locationMode')?.addEventListener('change', (event) => { state.composerLocationMode = event.target.value; });
  portal.querySelectorAll('[data-composer-type]').forEach((node) => node.addEventListener('click', () => { captureComposerDraft(); state.composerType = node.dataset.composerType; renderComposer(); }));
  portal.querySelectorAll('[data-status]').forEach((node) => node.addEventListener('click', () => { captureComposerDraft(); state.composerStatus = node.dataset.status; renderComposer(); }));
  portal.querySelectorAll('[data-mention]').forEach((node) => node.addEventListener('click', () => { captureComposerDraft(); const id = node.dataset.mention; state.composerMentions = state.composerMentions.includes(id) ? state.composerMentions.filter((item) => item !== id) : [...state.composerMentions, id]; renderComposer(); }));
  portal.querySelector('[data-add-status]')?.addEventListener('click', addCustomStatus);
  portal.querySelector('#customStatusInput')?.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); addCustomStatus(); } });
  portal.querySelector('#composerImage')?.addEventListener('change', async (event) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    captureComposerDraft();
    state.composerImageLoading = true;
    renderComposer();
    try {
      state.composerImage = await optimizeImageFile(file, { maxDimension: 1400, quality: 0.78 });
      if (state.composerImage.length > 900000) toast('图片仍较大，建议换一张或裁小一些');
    } catch (error) {
      toast(error.message || '图片读取失败');
    } finally {
      state.composerImageLoading = false;
      renderComposer();
    }
  });
  portal.querySelector('#composerForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    captureComposerDraft();
    const body = state.composerBody.trim();
    if (state.composerImageLoading) return toast('图片仍在处理中');
    if (!body && !state.composerImage) return toast('写点什么，或者选择一张照片');
    const now = new Date();
    const mode = state.composerLocationMode;
    const me = memberById(state.profile.id);
    const hasLocation = mode !== 'hidden' && Number.isFinite(me.lat) && Number.isFinite(me.lng);
    const blur = mode === 'approximate' ? 0.0035 : 0;
    const post = {
      id: crypto.randomUUID?.() || `post-${Date.now()}`,
      authorId: state.profile.id,
      type: ['image','camera'].includes(state.composerType) ? 'image' : state.composerType === 'status' ? 'status' : 'text',
      body: body || '分享了一张照片',
      status: state.composerStatus,
      time: now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }),
      date: todayKey(now),
      lat: hasLocation ? me.lat + (blur ? (Math.random() - 0.5) * blur : 0) : null,
      lng: hasLocation ? me.lng + (blur ? (Math.random() - 0.5) * blur : 0) : null,
      photoData: state.composerImage,
      location: hasLocation ? (mode === 'approximate' ? '模糊位置' : '实时位置') : '未显示位置',
      mentions: state.composerMentions,
      reactions: {},
      comments: [],
    };
    const success = await state.syncClient?.publish('post', { post });
    if (!success) return toast('发布失败，请检查房间连接');
    state.posts.push(post);
    portal.innerHTML = '';
    state.selectedDate = post.date;
    refreshRoomView();
    toast('已发布到房间地图');
  });
}

function openPostDetail(postId) {
  const post = state.posts.find((item) => item.id === postId);
  if (!post) return;
  state.selectedPostId = postId;
  const author = memberById(post.authorId);
  const reactions = ['❤️','😂','👀','🥹','👍','📍'];
  portal.innerHTML = `<div class="overlay"><section class="modal"><div class="modal-head"><div class="timeline-author">${avatar(author)}<div><strong>${esc(author.name)}</strong><div class="tiny muted">${esc(post.time)} · ${esc(post.status || post.type)}</div></div></div><button class="btn btn-ghost btn-icon" data-close-modal>×</button></div><div class="modal-body">${isSafeImageDataUrl(post.photoData) ? `<img class="post-detail-photo" style="width:100%;object-fit:cover" src="${post.photoData}" alt="发布图片">` : ''}<p class="detail-copy">${esc(post.body)}</p><div class="detail-meta"><span class="pill">◎ ${esc(post.location || '未显示位置')}</span></div><div class="reaction-bar">${reactions.map((emoji) => `<button class="reaction-btn ${state.reactionsByMe[`${post.id}-${emoji}`] ? 'active' : ''}" data-reaction="${emoji}">${emoji} ${post.reactions?.[emoji] || 0}</button>`).join('')}</div><section class="comment-section"><strong>评论 ${post.comments?.length || 0}</strong><div id="commentList">${(post.comments || []).map((comment) => { const member = memberById(comment.authorId); return `<div class="comment">${avatar(member)}<div class="comment-bubble"><strong class="small">${esc(member.name)}</strong><p>${esc(comment.body)}</p><span class="tiny muted">${esc(comment.time)}</span></div></div>`; }).join('') || '<p class="small muted">还没有评论。</p>'}</div><form class="comment-form" id="commentForm"><input class="input" id="commentInput" placeholder="写下评论……" required><button class="btn btn-primary" type="submit">发送</button></form></section></div></section></div>`;
  portal.querySelector('[data-close-modal]')?.addEventListener('click', () => { portal.innerHTML = ''; state.selectedPostId = null; refreshLiveMap(); });
  portal.querySelectorAll('[data-reaction]').forEach((node) => node.addEventListener('click', async () => {
    const emoji = node.dataset.reaction;
    const key = `${post.id}-${emoji}`;
    const active = !state.reactionsByMe[key];
    state.reactionsByMe[key] = active;
    const count = Math.max(0, Number(post.reactions?.[emoji] || 0) + (active ? 1 : -1));
    post.reactions = { ...(post.reactions || {}), [emoji]: count };
    await state.syncClient?.publish('reaction', { postId: post.id, emoji, count });
    openPostDetail(post.id);
  }));
  portal.querySelector('#commentForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = portal.querySelector('#commentInput').value.trim();
    if (!body) return;
    const comment = { id: crypto.randomUUID?.() || `comment-${Date.now()}`, authorId: state.profile.id, body, time: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) };
    const success = await state.syncClient?.publish('comment', { postId: post.id, comment });
    if (!success) return toast('评论发送失败');
    post.comments = [...(post.comments || []), comment];
    openPostDetail(post.id);
  });
}

async function leaveCurrentRoom() {
  const room = activeRoom();
  const membership = activeMembership();
  if (!room || !membership) return;
  if (!confirm(`确定退出“${room.name}”吗？本设备将不再收到该房间位置。`)) return;
  try {
    await RoomApi.leave(membership);
    state.syncClient?.disconnect();
    removeMembership(room.id);
    state.activeRoomId = null;
    state.syncRoomId = null;
    navigate('/rooms');
  } catch (error) {
    toast(error.message);
  }
}

window.addEventListener('hashchange', () => {
  state.invitePreview = null;
  state.inviteError = '';
  renderRoute();
});
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && portal.innerHTML) {
    portal.innerHTML = '';
    state.selectedPostId = null;
  }
});
window.addEventListener('beforeunload', () => state.syncClient?.disconnect());

await bootstrapRooms();
if (state.profile.name === '新朋友' && Object.keys(state.memberships).length === 0 && (location.hash === '' || location.hash === '#/')) {
  navigate('/onboarding');
} else {
  renderRoute();
}
