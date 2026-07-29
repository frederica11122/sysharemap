import { currentUser, rooms, members, seedPosts, report } from './data.js';
import { LiveMap } from './live-map.js';
import { SyncClient } from './sync-client.js';
import { APP_CONFIG } from './config.js';
import { isSafeImageDataUrl, openAvatarCropper, optimizeImageFile } from './media-tools.js';

const app = document.querySelector('#app');
const portal = document.querySelector('#portal');

const state = {
  route: location.hash || '#/',
  activeRoomId: 'r1',
  selectedMemberId: 'all',
  selectedDate: '2026-07-29',
  contentType: 'all',
  bubbleMode: 'standard',
  selectedPostId: null,
  rightCollapsed: false,
  drawerState: 'collapsed',
  zoom: 1,
  locationEnabled: false,
  locationDenied: false,
  composerType: 'text',
  composerStatus: '记录此刻',
  composerMentions: [],
  composerImage: null,
  composerImageLoading: false,
  composerBody: '',
  composerLocationMode: 'precise',
  customStatuses: loadQuickStatuses(),
  pendingRoomAvatar: null,
  posts: loadPosts(),
  reactionsByMe: {},
  currentUserId: new URLSearchParams(location.search).get('member') || localStorage.getItem('tongpin-current-user') || 'u1',
  liveMap: null,
  syncClient: null,
  syncRoomId: null,
  syncOnline: false,
  syncMode: 'local',
  currentCoords: null,
  locationWatchId: null,
  lastLocationSentAt: 0,
  lastLocationSent: null,
};

function loadPosts() {
  try {
    const saved = localStorage.getItem('tongpin-posts');
    return saved ? JSON.parse(saved) : structuredClone(seedPosts);
  } catch {
    return structuredClone(seedPosts);
  }
}

function savePosts() {
  try {
    localStorage.setItem('tongpin-posts', JSON.stringify(state.posts));
  } catch {
    // Mock still works when storage is unavailable or full.
  }
}

const DEFAULT_QUICK_STATUSES = ['工作中','在路上','吃饭中','散步中','开会中','到家了','下班啦','有点累','今天很开心'];

function loadQuickStatuses() {
  try {
    const saved = JSON.parse(localStorage.getItem('tongpin-custom-statuses') || '[]');
    return Array.isArray(saved) ? saved.filter((item) => typeof item === 'string').slice(0, 12) : [];
  } catch {
    return [];
  }
}

function saveQuickStatuses() {
  try { localStorage.setItem('tongpin-custom-statuses', JSON.stringify(state.customStatuses)); } catch { /* local-only enhancement */ }
}

function hydrateProfiles() {
  try {
    const saved = JSON.parse(localStorage.getItem('tongpin-profiles-v1') || '{}');
    for (const member of members) {
      const profile = saved[member.id];
      if (!profile || typeof profile !== 'object') continue;
      if (typeof profile.name === 'string' && profile.name.trim()) member.name = profile.name.trim().slice(0, 20);
      if (typeof profile.status === 'string') member.status = profile.status.slice(0, 60);
      if (isSafeImageDataUrl(profile.avatarData)) member.avatarData = profile.avatarData;
    }
    const primary = members.find((item) => item.id === currentUser.id);
    if (primary) Object.assign(currentUser, { name: primary.name, status: primary.status, avatarData: primary.avatarData });
  } catch {
    // Corrupted local profile data should not block the app.
  }
}

function persistProfiles() {
  try {
    const profiles = Object.fromEntries(members.map((member) => [member.id, {
      name: member.name,
      status: member.status,
      avatarData: isSafeImageDataUrl(member.avatarData) ? member.avatarData : null,
    }]));
    localStorage.setItem('tongpin-profiles-v1', JSON.stringify(profiles));
  } catch {
    toast('头像已应用，但浏览器存储空间不足，刷新后可能丢失');
  }
}

function updateProfile(userId, patch, { broadcast = true } = {}) {
  const member = memberById(userId);
  if (!member) return;
  if (typeof patch.name === 'string' && patch.name.trim()) member.name = patch.name.trim().slice(0, 20);
  if (typeof patch.status === 'string') member.status = patch.status.trim().slice(0, 60);
  if (isSafeImageDataUrl(patch.avatarData)) member.avatarData = patch.avatarData;
  if (patch.removeAvatar) delete member.avatarData;
  if (member.id === currentUser.id) Object.assign(currentUser, { name: member.name, status: member.status, avatarData: member.avatarData });
  persistProfiles();
  if (broadcast) state.syncClient?.publish('profile', {
    userId: member.id,
    name: member.name,
    status: member.status,
    avatarData: isSafeImageDataUrl(member.avatarData) ? member.avatarData : null,
  });
}

hydrateProfiles();

function esc(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function memberById(id) {
  return members.find((item) => item.id === id) || currentUser;
}

function currentProfile() {
  return memberById(state.currentUserId);
}

function logoMark() {
  return '<img class="brand-logo" src="./assets/logo.svg" alt="同频地图">';
}

function activeRoom() {
  return rooms.find((room) => room.id === state.activeRoomId) || rooms[0];
}

function initialsAvatar(member, cls = '') {
  const image = isSafeImageDataUrl(member?.avatarData)
    ? `<img src="${member.avatarData}" alt="${esc(member.name || '用户')}头像" loading="lazy" decoding="async">`
    : esc(member?.initials || member?.name?.slice(0, 2) || '好友');
  const background = isSafeImageDataUrl(member?.avatarData) ? '#eee7df' : (member?.avatar || '#d9cfc4');
  return `<span class="avatar ${cls}" style="background:${background}">${image}</span>`;
}

function icon(name) {
  const icons = {
    arrow: '←', close: '×', plus: '+', map: '⌖', locate: '◎', users: '◉', more: '•••',
    zoomIn: '+', zoomOut: '−', camera: '▣', image: '▧', text: 'Aa', status: '☺',
    report: '✦', settings: '⚙', lock: '⌁', comment: '◌', chevron: '›', home: '⌂',
    filter: '⌇', bell: '◒', link: '↗', copy: '⧉', upload: '↑', calendar: '□',
  };
  return icons[name] || '•';
}

function navigate(path) {
  location.hash = path.startsWith('#') ? path : `#${path}`;
}

function toast(message) {
  const node = document.createElement('div');
  node.className = 'toast';
  node.textContent = message;
  document.body.appendChild(node);
  setTimeout(() => node.remove(), 2200);
}

function pageTopbar(actions = '') {
  return `<header class="topbar container">
    <button class="brand btn-ghost" data-nav="/" aria-label="返回首页">
      ${logoMark()}<span>同频地图</span>
    </button>
    <nav class="nav-actions">${actions}</nav>
  </header>`;
}

function welcomePage() {
  return `<main class="page">
    ${pageTopbar(`<button class="btn btn-ghost" data-nav="/auth">登录</button><button class="btn btn-primary" data-nav="/rooms">进入 Mock</button>`)}
    <section class="hero container">
      <div>
        <div class="eyebrow">Private shared map</div>
        <h1>我们在不同的地方，<span>也在同一张地图里。</span></h1>
        <p class="hero-copy">和重要的人共享位置、照片与此刻，让每一天都有一张属于你们的共同地图。</p>
        <div class="hero-actions">
          <button class="btn btn-primary" data-nav="/rooms/new">创建我们的地图 ${icon('chevron')}</button>
          <button class="btn btn-secondary" data-nav="/join/A7KM29">输入邀请码加入</button>
        </div>
        <div class="hero-note"><span>⌁ 私密房间</span><span>◎ 位置随时暂停</span><span>✦ 自动生成一天手账</span></div>
      </div>
      <div class="hero-visual" aria-label="产品界面预览">
        <div class="preview-shell">
          <div class="preview-top"><strong>周末不失联</strong><span class="pill"><span class="dot"></span>5 人在场</span></div>
          <div class="preview-map map-pattern">
            <div class="preview-card photo-a"><div class="preview-photo photo-green"></div><strong class="small">早上路过的花店</strong><div class="tiny muted">09:42 · 阿喵</div></div>
            <div class="preview-card photo-b"><div class="preview-photo photo-peach"></div><strong class="small">今天的午饭</strong><div class="tiny muted">12:40 · Fayee</div></div>
            <button class="member-marker current" style="left:49%;top:53%"><span class="member-pin">${initialsAvatar(members[0])}<span class="marker-label">王奕 · 刚刚</span></span></button>
            <button class="member-marker" style="left:70%;top:24%"><span class="member-pin">${initialsAvatar(members[1])}<span class="marker-label">Fayee · 2分钟前</span></span></button>
            <button class="member-marker" style="left:27%;top:38%"><span class="member-pin">${initialsAvatar(members[2])}<span class="marker-label">Willow · 在路上</span></span></button>
          </div>
        </div>
        <div class="floating-note">今天大家都在城市里认真生活。</div>
      </div>
    </section>
  </main>`;
}

function authPage() {
  return `<main class="page auth-page">
    <section class="auth-card card">
      <button class="btn btn-ghost btn-icon" data-nav="/">${icon('arrow')}</button>
      <h1>欢迎来到同频地图</h1>
      <p class="muted">先用 Mock 登录进入，之后再接入真实邮箱验证码。</p>
      <form class="form-grid" id="authForm">
        <div class="field"><label for="email">邮箱地址</label><input class="input" id="email" type="email" value="hello@example.com" required /></div>
        <button class="btn btn-primary" type="submit">获取验证码</button>
        <div class="divider">其他方式即将开放</div>
        <div class="soon-row"><button class="btn btn-secondary" type="button" disabled>微信登录 · 即将开放</button><button class="btn btn-secondary" type="button" disabled>Apple 登录 · 即将开放</button></div>
        <p class="tiny muted">登录即代表同意用户协议与隐私政策。本页面只进行本地 Mock，不会发送真实邮件。</p>
      </form>
    </section>
  </main>`;
}

function verifyPage(email) {
  return `<main class="page auth-page">
    <section class="auth-card card">
      <button class="btn btn-ghost btn-icon" data-nav="/auth">${icon('arrow')}</button>
      <h1>输入验证码</h1>
      <p class="muted">验证码已模拟发送至 ${esc(email || 'hello@example.com')}。</p>
      <form class="form-grid" id="verifyForm">
        <div class="field"><label for="otp">六位验证码</label><input class="input" id="otp" inputmode="numeric" value="202629" maxlength="6" required /></div>
        <button class="btn btn-primary" type="submit">继续</button>
        <button class="btn btn-ghost" type="button" data-toast="新的 Mock 验证码已生成：202629">重新发送</button>
      </form>
    </section>
  </main>`;
}

function onboardingPage() {
  const profile = currentProfile();
  return `<main class="page auth-page">
    <section class="auth-card card">
      <div class="eyebrow">Set up your profile</div>
      <h1>先让朋友认出你</h1>
      <p class="muted">上传后可拖动和缩放裁剪，头像会同步显示在地图标记、时间线和发布内容中。</p>
      <form class="form-grid" id="onboardingForm">
        <div class="avatar-editor"><div id="profileAvatarPreview">${initialsAvatar(profile, 'avatar-lg')}</div><div class="avatar-editor-actions"><label class="btn btn-secondary" for="avatarInput">上传并裁剪头像</label><input id="avatarInput" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden>${profile.avatarData?'<button class="btn btn-ghost" type="button" data-remove-avatar>移除头像</button>':''}<p class="tiny muted">建议选择正方形附近的照片，最大 12MB</p></div></div>
        <div class="field"><label for="username">用户名</label><input class="input" id="username" value="${esc(profile.name)}" minlength="2" maxlength="20" required /></div>
        <div class="field"><label for="bio">一句话状态</label><input class="input" id="bio" value="${esc(profile.status || '')}" maxlength="60" /></div>
        <div class="field"><label for="defaultLocation">默认位置模式</label><select class="select" id="defaultLocation"><option>每次询问</option><option>精确位置</option><option>模糊位置</option><option>默认隐藏</option></select></div>
        <button class="btn btn-primary" type="submit">完成并进入房间</button>
      </form>
    </section>
  </main>`;
}

function roomCard(room, index) {
  const roomMembers = members.filter((m) => room.members.includes(m.id));
  const colors = ['#efc1ad', '#cfc1e6'];
  return `<article class="room-card card" data-open-room="${room.id}" style="--room-color:${colors[index]}">
    <div class="room-card-head"><div class="room-icon">${index === 0 ? '☀' : '∞'}</div>${room.unread ? `<span class="unread">${room.unread}</span>` : '<span class="pill">已同步</span>'}</div>
    <h2>${esc(room.name)}</h2><p class="muted">${esc(room.subtitle)}</p>
    <div class="room-meta"><div class="avatar-stack">${roomMembers.slice(0,5).map((m) => initialsAvatar(m)).join('')}</div><span class="small muted">${roomMembers.length} 位成员 ${icon('chevron')}</span></div>
  </article>`;
}

function roomsPage() {
  return `<main class="page">
    ${pageTopbar(`${initialsAvatar(currentUser)}`)}
    <section class="container">
      <div class="dashboard-head"><div><div class="eyebrow">Your shared spaces</div><h1>你的地图</h1><p class="muted">重要的人与生活碎片，都在这里。</p></div><div class="nav-actions"><button class="btn btn-secondary" data-nav="/join/A7KM29">输入邀请码</button><button class="btn btn-primary" data-nav="/rooms/new">＋ 创建房间</button></div></div>
      <div class="room-grid">${rooms.map(roomCard).join('')}</div>
    </section>
  </main>`;
}

function createRoomPage() {
  return `<main class="page auth-page">
    <section class="auth-card card">
      <button class="btn btn-ghost btn-icon" data-nav="/rooms">${icon('arrow')}</button>
      <h1>创建共同地图</h1><p class="muted">先给这段关系一个名字。</p>
      <form class="form-grid" id="createRoomForm">
        <div class="avatar-editor"><div class="avatar-lg room-avatar-preview" id="roomAvatarPreview" style="background:#efc1ad;color:#7c4f42">${state.pendingRoomAvatar?`<img src="${state.pendingRoomAvatar}" alt="房间头像预览">`:'☀'}</div><div><label class="btn btn-secondary" for="roomAvatar">上传房间头像</label><input id="roomAvatar" type="file" accept="image/*" hidden></div></div>
        <div class="field"><label for="roomName">房间名称</label><input class="input" id="roomName" value="周末不失联" required maxlength="30" /></div>
        <div class="field"><label for="roomSubtitle">房间签名</label><input class="input" id="roomSubtitle" value="今天也要交换生活碎片" maxlength="60" /></div>
        <div class="field"><label>房间主题色</label><div class="theme-options">${['#efc1ad','#bfd3c3','#c8dbe5','#d4c6e8','#ead8a8','#e7b5bb'].map((c,i)=>`<button type="button" class="theme-swatch ${i===0?'active':''}" style="background:${c}" data-theme="${c}" aria-label="选择主题色"></button>`).join('')}</div></div>
        <div class="field"><label for="invitePermission">谁可以邀请新成员</label><select class="select" id="invitePermission"><option>所有成员</option><option>仅房主与管理员</option><option>仅房主</option></select></div>
        <button class="btn btn-primary" type="submit">创建房间</button>
      </form>
    </section>
  </main>`;
}

function createSuccessPage(name = '周末不失联') {
  return `<main class="page auth-page"><section class="auth-card card" style="text-align:center">
    <div class="room-icon" style="margin:0 auto">☀</div><h1>房间创建成功</h1><p class="muted">“${esc(name)}”已经准备好了。</p>
    <div class="card" style="padding:22px;margin:26px 0;background:white"><div class="tiny muted">邀请码</div><div style="font-size:38px;font-weight:850;letter-spacing:.16em;margin-top:6px">A7KM29</div></div>
    <div class="form-grid"><button class="btn btn-secondary" data-copy="A7KM29">${icon('copy')} 复制邀请码</button><button class="btn btn-secondary" data-copy="${location.href.split('#')[0]}#/join/A7KM29">${icon('link')} 复制邀请链接</button><button class="btn btn-primary" data-open-room="r1">进入房间</button></div>
  </section></main>`;
}

function joinPage(code) {
  const valid = code === 'A7KM29' || code === 'LOVE21';
  if (!valid) return `<main class="page auth-page"><section class="auth-card card" style="text-align:center"><div style="font-size:56px">⌁</div><h1>邀请码无法使用</h1><p class="muted">它可能已经失效、被重置或输入错误。</p><button class="btn btn-primary" data-nav="/rooms">返回房间列表</button></section></main>`;
  const room = rooms.find((r) => r.inviteCode === code) || rooms[0];
  const roomMembers = members.filter((m) => room.members.includes(m.id));
  return `<main class="page auth-page"><section class="auth-card card" style="text-align:center">
    <div class="room-icon" style="margin:0 auto;background:${room.theme==='lavender'?'#d4c6e8':'#efc1ad'}">${room.id==='r1'?'☀':'∞'}</div>
    <div class="eyebrow" style="margin-top:22px">Invitation</div><h1>${esc(room.name)}</h1><p class="muted">Fayee 邀请你加入共同地图</p>
    <div class="avatar-stack" style="justify-content:center;margin:24px 0">${roomMembers.map((m)=>initialsAvatar(m)).join('')}</div>
    <div class="card" style="padding:16px;text-align:left;background:#fff9ed"><strong>加入前请知道</strong><p class="small muted" style="line-height:1.7">加入后，你可以看到房间成员主动共享的位置和内容。你可以自行决定是否共享自己的位置，并随时暂停。</p></div>
    <button class="btn btn-primary" style="width:100%;margin-top:20px" data-join-room="${room.id}">加入房间</button>
    <button class="btn btn-ghost" style="width:100%;margin-top:8px" data-nav="/rooms">暂时不加入</button>
  </section></main>`;
}

function filterPosts() {
  return state.posts.filter((post) => {
    if (state.selectedDate && post.date !== state.selectedDate) return false;
    if (state.selectedMemberId !== 'all' && post.authorId !== state.selectedMemberId) return false;
    if (state.contentType !== 'all' && post.type !== state.contentType) return false;
    return true;
  }).sort((a,b) => b.time.localeCompare(a.time));
}

function roomSidebar() {
  const room = activeRoom();
  const profile = currentProfile();
  return `<aside class="app-panel sidebar">
    <div class="sidebar-head"><button class="brand btn-ghost" data-nav="/rooms">${logoMark()}</button><span class="sync-pill ${state.syncOnline?'online':'local'}"><span class="dot"></span>${state.syncOnline?'多人实时':'本地模式'}</span></div>
    <div class="room-switcher">${rooms.map((r)=>`<button class="room-nav-item ${r.id===room.id?'active':''}" data-switch-room="${r.id}"><span class="room-mini-icon">${r.id==='r1'?'☀':'∞'}</span><span><strong class="small">${esc(r.name)}</strong><span class="tiny muted" style="display:block;margin-top:3px">${r.members.length} 人</span></span>${r.unread?`<span class="unread">${r.unread}</span>`:''}</button>`).join('')}</div>
    <div class="sidebar-section"><div class="section-title"><h3>实时位置</h3><span class="tiny muted">${room.members.length} 人</span></div><div class="member-list">${members.filter((m)=>room.members.includes(m.id)).map((m)=>`<button class="member-row ${m.stale?'stale':''} ${state.selectedMemberId===m.id?'active':''}" data-member="${m.id}">${initialsAvatar(m)}<span class="member-info"><strong>${esc(m.name)} ${m.online?'<span class="online-dot"></span>':''}</strong><span>${esc(m.status)} · ${esc(m.updated)}</span></span></button>`).join('')}</div></div>
    <div class="sidebar-footer"><div class="test-identity"><label for="identitySwitcher">当前测试身份</label><select class="select compact-select" id="identitySwitcher">${members.filter((m)=>room.members.includes(m.id)).map((m)=>`<option value="${m.id}" ${m.id===state.currentUserId?'selected':''}>${esc(m.name)}</option>`).join('')}</select><button class="btn btn-secondary" data-simulate-location>发送模拟位置</button></div><div class="user-menu">${initialsAvatar(profile)}<div><strong class="small">${esc(profile.name)}</strong><span class="tiny muted" style="display:block">${state.locationEnabled?'正在共享实时位置':'位置未开启'}</span></div><button class="btn btn-ghost btn-icon" data-open-test-panel>${icon('settings')}</button></div></div>
  </aside>`;
}

function mapHead() {
  const room = activeRoom();
  return `<div class="map-head desktop-only"><div class="room-heading">${logoMark()}<div><h2>${esc(room.name)}</h2><p>${esc(room.subtitle)}</p></div></div><div class="filters">
    <span class="live-status ${state.syncOnline?'online':''}"><span class="pulse-dot"></span>${state.syncOnline?'房间实时同步中':'单机预览'}</span>
    <select class="filter-select" id="dateFilter"><option value="2026-07-29" ${state.selectedDate==='2026-07-29'?'selected':''}>今天 · 7月29日</option><option value="2026-07-28" ${state.selectedDate==='2026-07-28'?'selected':''}>昨天 · 7月28日</option></select>
    <select class="filter-select" id="memberFilter"><option value="all">所有人</option>${members.map((m)=>`<option value="${m.id}" ${state.selectedMemberId===m.id?'selected':''}>${esc(m.name)}</option>`).join('')}</select>
    <select class="filter-select" id="typeFilter"><option value="all">全部内容</option><option value="image" ${state.contentType==='image'?'selected':''}>图片</option><option value="text" ${state.contentType==='text'?'selected':''}>文字</option><option value="status" ${state.contentType==='status'?'selected':''}>状态</option></select>
    <select class="filter-select" id="bubbleFilter"><option value="compact" ${state.bubbleMode==='compact'?'selected':''}>缩略气泡</option><option value="standard" ${state.bubbleMode==='standard'?'selected':''}>标准气泡</option><option value="expanded" ${state.bubbleMode==='expanded'?'selected':''}>展开气泡</option></select>
  </div></div>`;
}

function postBubble(post, index) {
  const author = memberById(post.authorId);
  const mode = state.bubbleMode;
  const isSelected = state.selectedPostId === post.id;
  const positions = [[75,20],[55,39],[24,25],[61,72],[82,55],[40,65]];
  const [bubbleX,bubbleY] = positions[index % positions.length];
  return `<button class="post-bubble ${mode} ${isSelected?'active':''}" data-post="${post.id}" style="left:${bubbleX}%;top:${bubbleY}%;z-index:${isSelected?12:5+index%3}" aria-label="查看${esc(author.name)}的内容">
    <span class="bubble-card">${post.photoData?`<img class="bubble-photo" style="display:block;width:100%;object-fit:cover" src="${post.photoData}" alt="发布图片">`:post.photo?`<span class="bubble-photo ${post.photo}" style="display:block"></span>`:''}<span class="bubble-row">${initialsAvatar(author)}<span class="bubble-copy">${esc(post.body)}</span></span><span class="bubble-meta"><span>${esc(post.time)}</span><span>${Object.values(post.reactions||{}).reduce((a,b)=>a+b,0)} 回应</span></span></span>
  </button>`;
}

function mapCanvas() {
  return `<div class="map-canvas real-map-shell">
    <div id="realMap" class="real-map" aria-label="房间成员实时位置地图"></div>
    <div class="map-controls"><button class="btn btn-secondary btn-icon" data-show-all title="查看所有成员">${icon('users')}</button><button class="btn btn-secondary btn-icon" data-locate title="回到自己">${icon('locate')}</button><div class="control-stack"><button class="btn btn-icon" data-zoom="in">${icon('zoomIn')}</button><button class="btn btn-icon" data-zoom="out">${icon('zoomOut')}</button></div></div>
    <div class="composer-fab"><button class="btn btn-primary" data-open-composer>＋ 记录此刻</button></div>
    <div class="map-provider-badge">OpenStreetMap · 实时坐标</div>
    ${state.locationEnabled ? `<button class="location-sharing-pill" data-pause-location><span class="pulse-dot"></span>正在共享 · 点击暂停</button>` : `<div class="permission-banner"><span class="permission-icon">📍</span><p><strong>${state.locationDenied?'位置未开启':'开启实时位置共享'}</strong><br>${state.locationDenied?'可以发送模拟位置测试多人同步。':'参照微信共享位置，持续更新你在地图上的坐标。'}</p><button class="btn btn-soft" data-enable-location>${state.locationDenied?'重试':'开启'}</button><button class="btn btn-ghost btn-icon" data-dismiss-location>×</button></div>`}
  </div>`;
}

function timelineItem(post) {
  const author = memberById(post.authorId);
  const reactionCount = Object.values(post.reactions||{}).reduce((a,b)=>a+b,0);
  return `<article class="timeline-item ${state.selectedPostId===post.id?'active':''}" data-post="${post.id}"><div class="timeline-author">${initialsAvatar(author)}<div><strong class="small">${esc(author.name)}</strong><div class="tiny muted">${esc(post.time)} · ${esc(post.status || post.type)}</div></div></div><p class="timeline-copy">${esc(post.body)}</p>${post.photoData?`<img class="timeline-photo" style="width:100%;object-fit:cover" src="${post.photoData}" alt="发布图片">`:post.photo?`<div class="timeline-photo ${post.photo}"></div>`:''}<div class="timeline-meta"><span>${esc(post.location || '未显示位置')}</span><span>${icon('comment')} ${post.comments?.length||0} · ${reactionCount} 回应</span></div></article>`;
}

function timelineContent() {
  const posts = filterPosts();
  if (!posts.length) return `<div class="card" style="padding:32px;text-align:center"><div style="font-size:34px">□</div><h3>这个时间段还没有记录</h3><p class="small muted">换个日期或成员看看。</p><button class="btn btn-primary" data-open-composer>发布第一条</button></div>`;
  return posts.map(timelineItem).join('');
}

function timelinePanel() {
  return `<aside class="app-panel timeline-panel"><div class="timeline-head"><div class="timeline-head-row"><div><h3>今天的时间线</h3><div class="tiny muted" data-timeline-count>${filterPosts().length} 条共同记录</div></div><button class="btn btn-ghost btn-icon" data-collapse-right>${icon('close')}</button></div><div class="date-strip"><button class="date-chip ${state.selectedDate==='2026-07-29'?'active':''}" data-date="2026-07-29">今天 29</button><button class="date-chip ${state.selectedDate==='2026-07-28'?'active':''}" data-date="2026-07-28">昨天 28</button><button class="date-chip" data-nav="/room/r1/report/2026-07-29">${icon('report')} 日报</button></div></div><div class="timeline-list" id="desktopTimelineList">${timelineContent()}</div><div class="timeline-footer"><button class="btn btn-secondary" style="width:100%" data-nav="/room/r1/report/2026-07-29">查看今日共同手账 ${icon('chevron')}</button></div></aside>`;
}

function mobileDrawer() {
  return `<div class="mobile-drawer mobile-only ${state.drawerState}" id="mobileDrawer"><div class="drawer-handle"></div><div class="drawer-bar"><div><strong class="small">今天的时间线</strong><span class="tiny muted" style="display:block" data-timeline-count>${filterPosts().length} 条共同记录</span></div><div><button class="btn btn-ghost btn-icon" data-drawer="toggle">${state.drawerState==='full'?'↓':'↑'}</button><button class="btn btn-ghost btn-icon" data-nav="/room/r1/report/2026-07-29">✦</button></div></div><div class="drawer-content" id="mobileTimelineList">${timelineContent()}</div></div>`;
}

function roomPage() {
  const room = activeRoom();
  const columns = state.rightCollapsed ? '246px minmax(420px,1fr)' : '';
  return `<main class="room-page"><div class="app-shell" style="${state.rightCollapsed?`grid-template-columns:${columns}`:''}">${roomSidebar()}<section class="app-panel map-panel">${mapHead()}<div class="mobile-room-head mobile-only"><button class="mobile-room-title" data-nav="/rooms"><strong>${esc(room.name)}</strong><span>${room.members.length} 位成员 · 私密房间</span></button><button class="btn btn-secondary btn-icon" data-open-test-panel>${icon('more')}</button></div>${mapCanvas()}${mobileDrawer()}</section>${state.rightCollapsed?`<button class="btn btn-secondary btn-icon desktop-only" style="position:fixed;right:18px;top:22px;z-index:40" data-collapse-right>‹</button>`:timelinePanel()}</div></main>`;
}

function reportPage() {
  return `<main class="report-page"><div class="report-shell"><div class="topbar"><button class="brand btn-ghost" data-open-room="r1">${logoMark()}<span>返回地图</span></button><button class="btn btn-primary" data-toast="已生成 Mock 分享图，正式版将支持下载长图">保存为图片</button></div>
    <section class="report-cover card"><span class="report-date">${esc(report.date)}</span><h1>${esc(report.roomName)}<br>今天的共同手账</h1><p class="hero-copy">${esc(report.summary)}</p></section>
    <section class="report-stats">${report.stats.map(([number,label])=>`<div class="stat-card card"><strong>${number}</strong><span class="small muted">${label}</span></div>`).join('')}</section>
    <section class="report-grid"><div class="report-section card"><h2>今日地图</h2><div class="mini-map map-pattern">${members.slice(0,4).map((m)=>`<span class="member-marker" style="left:${m.x}%;top:${m.y}%"><span class="member-pin">${initialsAvatar(m)}</span></span>`).join('')}</div></div><div class="report-section card"><h2>今日关键词</h2><div class="keyword-cloud">${report.keywords.map((k)=>`<span class="keyword">${esc(k)}</span>`).join('')}</div><h2 style="margin-top:28px">有趣时刻</h2><p class="muted" style="line-height:1.8">Fayee 的午饭照片成为今天互动最多的记录。三位成员在不同地点同时进入“工作中”状态。</p></div></section>
    <section class="report-section card" style="margin-top:16px"><h2>今日时间线</h2><div class="report-timeline">${report.timeline.map(([time,text])=>`<div class="report-time"><strong>${time}</strong><span>${esc(text)}</span></div>`).join('')}</div></section>
    <section class="quote-card">“${esc(report.summary)}”</section>
  </div></main>`;
}

function renderRoute() {
  state.liveMap?.destroy();
  state.liveMap = null;
  state.route = location.hash || '#/';
  const route = state.route.slice(1);
  document.body.classList.toggle('room-runtime', route.startsWith('/room/') && !route.includes('/report/'));
  portal.innerHTML = '';
  if (route === '/' || route === '') app.innerHTML = welcomePage();
  else if (route === '/auth') app.innerHTML = authPage();
  else if (route.startsWith('/verify')) app.innerHTML = verifyPage(new URLSearchParams(route.split('?')[1] || '').get('email'));
  else if (route === '/onboarding') app.innerHTML = onboardingPage();
  else if (route === '/rooms') app.innerHTML = roomsPage();
  else if (route === '/rooms/new') app.innerHTML = createRoomPage();
  else if (route.startsWith('/rooms/success')) app.innerHTML = createSuccessPage(new URLSearchParams(route.split('?')[1] || '').get('name') || undefined);
  else if (route.startsWith('/join/')) app.innerHTML = joinPage(route.split('/').pop());
  else if (route.includes('/report/')) app.innerHTML = reportPage();
  else if (route.startsWith('/room/')) {
    const roomId = route.split('/')[2];
    if (rooms.some((r)=>r.id===roomId)) state.activeRoomId = roomId;
    app.innerHTML = roomPage();
  } else app.innerHTML = `<main class="auth-page"><section class="auth-card card"><h1>页面未找到</h1><button class="btn btn-primary" data-nav="/">返回首页</button></section></main>`;
  bindRouteEvents();
  if (route.startsWith('/room/') && !route.includes('/report/')) initRoomRuntime();
}

function bindRouteEvents() {
  document.querySelectorAll('[data-nav]').forEach((el)=>el.addEventListener('click',()=>navigate(el.dataset.nav)));
  document.querySelectorAll('[data-open-room]').forEach((el)=>el.addEventListener('click',()=>{ state.activeRoomId=el.dataset.openRoom; state.selectedMemberId='all'; navigate(`/room/${state.activeRoomId}`); }));
  document.querySelectorAll('[data-toast]').forEach((el)=>el.addEventListener('click',()=>toast(el.dataset.toast)));
  document.querySelectorAll('[data-copy]').forEach((el)=>el.addEventListener('click',async()=>{ try{ await navigator.clipboard.writeText(el.dataset.copy); toast('已复制'); }catch{ toast(`请手动复制：${el.dataset.copy}`); } }));

  const authForm = document.querySelector('#authForm');
  authForm?.addEventListener('submit',(event)=>{ event.preventDefault(); const email=document.querySelector('#email').value; navigate(`/verify?email=${encodeURIComponent(email)}`); });
  document.querySelector('#verifyForm')?.addEventListener('submit',(event)=>{ event.preventDefault(); const otp=document.querySelector('#otp').value.trim(); if(otp.length!==6){ toast('请输入六位验证码'); return; } navigate('/onboarding'); });
  document.querySelector('#onboardingForm')?.addEventListener('submit',(event)=>{ event.preventDefault(); updateProfile(state.currentUserId,{ name:document.querySelector('#username').value, status:document.querySelector('#bio').value }); toast('资料与头像已保存'); navigate('/rooms'); });
  document.querySelector('#avatarInput')?.addEventListener('change',handleProfileAvatarInput);
  document.querySelector('[data-remove-avatar]')?.addEventListener('click',()=>{ updateProfile(state.currentUserId,{removeAvatar:true}); renderRoute(); toast('已恢复文字头像'); });
  document.querySelector('#createRoomForm')?.addEventListener('submit',(event)=>{ event.preventDefault(); const name=document.querySelector('#roomName').value; navigate(`/rooms/success?name=${encodeURIComponent(name)}`); });
  document.querySelector('#roomAvatar')?.addEventListener('change',handleRoomAvatarInput);
  document.querySelectorAll('[data-theme]').forEach((el)=>el.addEventListener('click',()=>{ document.querySelectorAll('[data-theme]').forEach((x)=>x.classList.remove('active')); el.classList.add('active'); document.querySelector('#roomAvatarPreview').style.background=el.dataset.theme; }));
  document.querySelector('[data-join-room]')?.addEventListener('click',(event)=>{ state.activeRoomId=event.currentTarget.dataset.joinRoom; navigate(`/room/${state.activeRoomId}`); setTimeout(()=>openLocationIntro(),100); });

  bindRoomEvents();
}

function bindRoomEvents() {
  document.querySelectorAll('[data-switch-room]').forEach((el)=>el.addEventListener('click',()=>{ state.activeRoomId=el.dataset.switchRoom; state.selectedMemberId='all'; state.selectedPostId=null; navigate(`/room/${state.activeRoomId}`); }));
  document.querySelectorAll('[data-member]').forEach((el)=>el.addEventListener('click',()=>selectMember(el.dataset.member)));
  document.querySelectorAll('[data-post]').forEach((el)=>el.addEventListener('click',()=>{ state.selectedPostId=el.dataset.post; refreshLiveMap(); openPostDetail(el.dataset.post); }));
  document.querySelectorAll('[data-date]').forEach((el)=>el.addEventListener('click',()=>{ state.selectedDate=el.dataset.date; state.selectedPostId=null; refreshRoomView(); }));
  document.querySelector('#dateFilter')?.addEventListener('change',(e)=>{ state.selectedDate=e.target.value; refreshRoomView(); });
  document.querySelector('#memberFilter')?.addEventListener('change',(e)=>{ state.selectedMemberId=e.target.value; refreshRoomView(); if(state.selectedMemberId==='all')state.liveMap?.fitMembers(); else state.liveMap?.focusMember(state.selectedMemberId); });
  document.querySelector('#typeFilter')?.addEventListener('change',(e)=>{ state.contentType=e.target.value; refreshRoomView(); });
  document.querySelector('#bubbleFilter')?.addEventListener('change',(e)=>{ state.bubbleMode=e.target.value; refreshRoomView(); });
  document.querySelectorAll('[data-open-composer]').forEach((el)=>el.addEventListener('click',openComposer));
  document.querySelector('[data-collapse-right]')?.addEventListener('click',()=>{ state.rightCollapsed=!state.rightCollapsed; renderRoute(); });
  document.querySelector('[data-show-all]')?.addEventListener('click',()=>{ state.selectedMemberId='all'; state.liveMap?.fitMembers(); refreshLiveMap(); toast('已显示所有成员'); });
  document.querySelector('[data-locate]')?.addEventListener('click',()=>{ const me=currentProfile(); state.selectedMemberId=me.id; state.liveMap?.setView(me.lat,me.lng,16); refreshLiveMap(); toast('已回到你的位置'); });
  document.querySelectorAll('[data-zoom]').forEach((el)=>el.addEventListener('click',()=>el.dataset.zoom==='in'?state.liveMap?.zoomIn():state.liveMap?.zoomOut()));
  document.querySelector('[data-enable-location]')?.addEventListener('click',enableLocation);
  document.querySelector('[data-pause-location]')?.addEventListener('click',pauseLocation);
  document.querySelector('[data-dismiss-location]')?.addEventListener('click',()=>{ state.locationDenied=true; document.querySelector('.permission-banner')?.remove(); });
  document.querySelectorAll('[data-drawer]').forEach((el)=>el.addEventListener('click',()=>{ const order=['collapsed','half','full']; state.drawerState=order[(order.indexOf(state.drawerState)+1)%order.length]; document.querySelector('#mobileDrawer').className=`mobile-drawer mobile-only ${state.drawerState}`; }));
  document.querySelector('#identitySwitcher')?.addEventListener('change',(event)=>switchIdentity(event.target.value));
  document.querySelectorAll('[data-simulate-location]').forEach((el)=>el.addEventListener('click',sendSimulatedLocation));
  document.querySelectorAll('[data-open-test-panel]').forEach((el)=>el.addEventListener('click',openTestPanel));
}


async function handleProfileAvatarInput(event) {
  const input = event.currentTarget;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    await openAvatarCropper(file, {
      portal,
      title: '裁剪个人头像',
      onSave: async (avatarData) => {
        updateProfile(state.currentUserId, { avatarData });
        renderRoute();
        toast('头像已裁剪并应用到地图与动态');
      },
    });
  } catch (error) {
    toast(error.message || '头像处理失败，请换一张图片');
  }
}

async function handleRoomAvatarInput(event) {
  const input = event.currentTarget;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    await openAvatarCropper(file, {
      portal,
      title: '裁剪房间头像',
      onSave: async (avatarData) => {
        state.pendingRoomAvatar = avatarData;
        const preview = document.querySelector('#roomAvatarPreview');
        if (preview) preview.innerHTML = `<img src="${avatarData}" alt="房间头像预览">`;
        toast('房间头像已裁剪');
      },
    });
  } catch (error) {
    toast(error.message || '图片处理失败，请换一张图片');
  }
}

function bindTimelineInteractions(root = document) {
  root.querySelectorAll('[data-post]').forEach((el) => el.addEventListener('click', () => {
    state.selectedPostId = el.dataset.post;
    openPostDetail(el.dataset.post);
  }));
  root.querySelectorAll('[data-open-composer]').forEach((el) => el.addEventListener('click', openComposer));
  root.querySelectorAll('[data-nav]').forEach((el) => el.addEventListener('click', () => navigate(el.dataset.nav)));
}

function refreshRoomView() {
  refreshLiveMap();
  const content = timelineContent();
  for (const id of ['desktopTimelineList', 'mobileTimelineList']) {
    const list = document.querySelector(`#${id}`);
    if (!list) continue;
    list.innerHTML = content;
    bindTimelineInteractions(list);
  }
  document.querySelectorAll('[data-timeline-count]').forEach((node) => { node.textContent = `${filterPosts().length} 条共同记录`; });
  document.querySelectorAll('[data-date]').forEach((node) => node.classList.toggle('active', node.dataset.date === state.selectedDate));
  document.querySelectorAll('.member-row').forEach((node) => node.classList.toggle('active', node.dataset.member === state.selectedMemberId));
  const dateFilter = document.querySelector('#dateFilter'); if (dateFilter) dateFilter.value = state.selectedDate;
  const memberFilter = document.querySelector('#memberFilter'); if (memberFilter) memberFilter.value = state.selectedMemberId;
  const typeFilter = document.querySelector('#typeFilter'); if (typeFilter) typeFilter.value = state.contentType;
  const bubbleFilter = document.querySelector('#bubbleFilter'); if (bubbleFilter) bubbleFilter.value = state.bubbleMode;
}


function roomMembers() {
  const room = activeRoom();
  return members.filter((member) => room.members.includes(member.id));
}

function refreshLiveMap() {
  state.liveMap?.render({
    members: roomMembers(),
    posts: filterPosts(),
    currentUserId: state.currentUserId,
    selectedMemberId: state.selectedMemberId,
    selectedPostId: state.selectedPostId,
    bubbleMode: state.bubbleMode,
    memberById,
  });
}

function initRoomRuntime() {
  const container = document.querySelector('#realMap');
  if (!container) return;
  state.liveMap = new LiveMap({
    onMemberClick: selectMember,
    onPostClick: (postId)=>{ state.selectedPostId=postId; refreshLiveMap(); openPostDetail(postId); },
  });
  state.liveMap.init(container);
  refreshLiveMap();
  if (state.selectedMemberId !== 'all') state.liveMap.focusMember(state.selectedMemberId);
  else state.liveMap.fitMembers();
  connectSync();
}

function selectMember(memberId) {
  state.selectedMemberId = state.selectedMemberId === memberId ? 'all' : memberId;
  state.selectedPostId = null;
  refreshRoomView();
  if (state.selectedMemberId === 'all') state.liveMap?.fitMembers();
  else state.liveMap?.focusMember(memberId);
}

async function connectSync() {
  if (new URLSearchParams(location.search).get('nosync') === '1') return;
  if (state.syncRoomId === state.activeRoomId && state.syncClient) return;
  state.syncClient?.disconnect();
  state.syncClient = new SyncClient({ onEvent: applySyncEvent, onStatus: ({online,mode})=>{ state.syncOnline=online; state.syncMode=mode; document.querySelectorAll('.sync-pill,.live-status').forEach((node)=>{ node.classList.toggle('online',online); node.lastChild.textContent=online?'多人实时':'本地模式'; }); } });
  state.syncRoomId = state.activeRoomId;
  await state.syncClient.connect(state.activeRoomId);
}

function applySyncEvent(event) {
  if (event.type === 'snapshot') {
    Object.values(event.payload.locations || {}).forEach(applyRemoteLocation);
    (event.payload.events || []).forEach(applySyncEvent);
    refreshLiveMap();
    return;
  }
  if (event.type === 'location') {
    applyRemoteLocation(event.payload);
    refreshLiveMap();
    return;
  }
  if (event.type === 'profile' && event.payload?.userId) {
    updateProfile(event.payload.userId, event.payload, { broadcast: false });
    renderRoute();
    return;
  }
  if (event.type === 'post' && event.payload.post && !state.posts.some((post)=>post.id===event.payload.post.id)) {
    state.posts=[event.payload.post,...state.posts]; savePosts(); refreshRoomView(); return;
  }
  if (event.type === 'comment') {
    const post=state.posts.find((item)=>item.id===event.payload.postId);
    if (post && !post.comments.some((comment)=>comment.id===event.payload.comment.id)) { post.comments.push(event.payload.comment); savePosts(); refreshRoomView(); }
    return;
  }
  if (event.type === 'reaction') {
    const post=state.posts.find((item)=>item.id===event.payload.postId);
    if (post) { post.reactions[event.payload.emoji]=event.payload.count; savePosts(); refreshRoomView(); }
  }
}

function applyRemoteLocation(payload) {
  const member=memberById(payload.userId);
  if (!member || payload.paused) {
    if (member && payload.paused) { member.updated='已暂停'; member.online=false; member.stale=true; }
    return;
  }
  if (!Number.isFinite(payload.lat) || !Number.isFinite(payload.lng)) return;
  member.lat=payload.lat; member.lng=payload.lng; member.accuracy=payload.accuracy; member.online=true; member.stale=false;
  member.updated=formatRelativeTime(payload.recordedAt);
}

function formatRelativeTime(value) {
  const delta=Math.max(0,Date.now()-new Date(value).getTime());
  if (delta<60000) return '刚刚';
  if (delta<3600000) return `${Math.floor(delta/60000)}分钟前`;
  return `${Math.floor(delta/3600000)}小时前`;
}

function distanceMeters(a,b) {
  if (!a || !b) return Infinity;
  const R=6371000; const rad=(n)=>n*Math.PI/180;
  const dLat=rad(b.lat-a.lat); const dLng=rad(b.lng-a.lng);
  const h=Math.sin(dLat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dLng/2)**2;
  return 2*R*Math.asin(Math.sqrt(h));
}

function handlePosition(position) {
  const firstUpdate=!state.locationEnabled;
  const coords={lat:position.coords.latitude,lng:position.coords.longitude,accuracy:position.coords.accuracy,recordedAt:new Date(position.timestamp||Date.now()).toISOString()};
  state.currentCoords=coords; state.locationEnabled=true; state.locationDenied=false;
  const me=currentProfile(); Object.assign(me,coords,{online:true,stale:false,updated:'刚刚'});
  document.querySelector('.permission-banner')?.remove();
  if (!state.lastLocationSent || Date.now()-state.lastLocationSentAt>=APP_CONFIG.locationSendIntervalMs || distanceMeters(state.lastLocationSent,coords)>=APP_CONFIG.locationMinDistanceMeters) {
    state.lastLocationSent=coords; state.lastLocationSentAt=Date.now();
    state.syncClient?.publish('location',{userId:state.currentUserId,...coords});
  }
  if (firstUpdate) {
    renderRoute();
    setTimeout(()=>state.liveMap?.setView(coords.lat,coords.lng,16),80);
    state.lastLocationCentered=true;
    return;
  }
  refreshLiveMap();
  if (!state.lastLocationCentered) { state.liveMap?.setView(coords.lat,coords.lng,16); state.lastLocationCentered=true; }
}

function pauseLocation() {
  if (state.locationWatchId !== null) navigator.geolocation?.clearWatch(state.locationWatchId);
  state.locationWatchId=null; state.locationEnabled=false; state.lastLocationCentered=false;
  const me=currentProfile(); me.updated='已暂停'; me.online=false; me.stale=true;
  state.syncClient?.publish('location',{userId:state.currentUserId,paused:true,recordedAt:new Date().toISOString()});
  renderRoute(); toast('位置共享已暂停');
}

function switchIdentity(userId) {
  pauseLocation();
  state.currentUserId=userId; localStorage.setItem('tongpin-current-user',userId); state.selectedMemberId=userId;
  renderRoute(); toast(`已切换为 ${memberById(userId).name}`);
}

function sendSimulatedLocation() {
  const me=currentProfile();
  const baseLat=22.5431; const baseLng=114.0579;
  const coords={lat:baseLat+(Math.random()-.5)*.08,lng:baseLng+(Math.random()-.5)*.12,accuracy:15,recordedAt:new Date().toISOString()};
  state.currentCoords=coords; Object.assign(me,coords,{online:true,stale:false,updated:'刚刚'});
  state.syncClient?.publish('location',{userId:state.currentUserId,...coords,simulated:true});
  refreshLiveMap(); state.liveMap?.setView(coords.lat,coords.lng,15); toast(state.syncOnline?'模拟位置已同步给房间成员':'模拟位置已显示在本机');
}

function openTestPanel() {
  const room=activeRoom();
  const profile=currentProfile();
  portal.innerHTML=`<div class="overlay"><section class="modal test-panel"><div class="modal-head"><h2>成员与定位设置</h2><button class="btn btn-ghost btn-icon" data-close-modal>×</button></div><div class="modal-body"><div class="logo-showcase">${logoMark()}<div><strong>同频地图</strong><span>头像会同步出现在地图和动态中</span></div></div><div class="profile-settings-card"><div id="testAvatarPreview">${initialsAvatar(profile,'avatar-lg')}</div><div><strong>${esc(profile.name)}</strong><span class="small muted">当前设备身份</span><div class="profile-settings-actions"><label class="btn btn-secondary" for="testAvatarInput">上传并裁剪头像</label><input id="testAvatarInput" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden>${profile.avatarData?'<button class="btn btn-ghost" type="button" data-test-remove-avatar>移除</button>':''}</div></div></div><div class="field"><label>这台设备代表谁</label><select class="select" id="testIdentity">${members.filter((member)=>room.members.includes(member.id)).map((member)=>`<option value="${member.id}" ${member.id===state.currentUserId?'selected':''}>${esc(member.name)}</option>`).join('')}</select></div><div class="test-actions"><button class="btn btn-primary" data-apply-identity>切换身份</button><button class="btn btn-secondary" data-simulate-location>发送模拟位置</button></div><div class="privacy-note"><strong>真实定位说明</strong><p>localhost 可以直接获取定位；手机通过局域网 IP 访问时，浏览器通常要求 HTTPS。部署到 HTTPS 后即可正常授权真实位置。</p></div></div></section></div>`;
  portal.querySelector('[data-close-modal]')?.addEventListener('click',()=>portal.innerHTML='');
  portal.querySelector('[data-apply-identity]')?.addEventListener('click',()=>switchIdentity(portal.querySelector('#testIdentity').value));
  portal.querySelector('[data-simulate-location]')?.addEventListener('click',()=>{ sendSimulatedLocation(); portal.innerHTML=''; });
  portal.querySelector('[data-test-remove-avatar]')?.addEventListener('click',()=>{ updateProfile(state.currentUserId,{removeAvatar:true}); renderRoute(); openTestPanel(); toast('已恢复文字头像'); });
  portal.querySelector('#testAvatarInput')?.addEventListener('change',async(event)=>{
    const input=event.currentTarget;
    const file=input.files?.[0];
    input.value='';
    if(!file)return;
    try {
      await openAvatarCropper(file,{
        portal,
        title:'裁剪个人头像',
        onSave:async(avatarData)=>{ updateProfile(state.currentUserId,{avatarData}); renderRoute(); openTestPanel(); toast('头像已同步到地图与动态'); },
        onCancel:()=>openTestPanel(),
      });
    } catch(error) {
      toast(error.message||'头像处理失败，请换一张图片');
      openTestPanel();
    }
  });
}

function openLocationIntro() {
  portal.innerHTML = `<div class="overlay"><section class="modal" style="max-width:480px"><div class="modal-head"><h2>让朋友知道你此刻在哪里</h2><button class="btn btn-ghost btn-icon" data-close-modal>×</button></div><div class="modal-body"><div style="font-size:54px;text-align:center;margin:14px">◎</div><div class="card" style="padding:18px;background:white"><p>开启后：</p><p class="small muted" style="line-height:1.9">· 你的头像会显示在房间地图中<br>· 只有当前房间成员可以看到<br>· 你可以随时暂停共享<br>· 旧位置会标注最后更新时间</p></div><div class="form-grid"><button class="btn btn-primary" data-confirm-location>继续并开启位置</button><button class="btn btn-ghost" data-close-modal>暂时不开启</button></div></div></section></div>`;
  portal.querySelectorAll('[data-close-modal]').forEach((el)=>el.addEventListener('click',()=>portal.innerHTML=''));
  portal.querySelector('[data-confirm-location]')?.addEventListener('click',()=>{ portal.innerHTML=''; enableLocation(); });
}

function enableLocation() {
  if (!navigator.geolocation) {
    state.locationDenied=true; toast('当前浏览器不支持定位'); renderRoute(); return;
  }
  if (state.locationWatchId !== null) navigator.geolocation.clearWatch(state.locationWatchId);
  state.locationWatchId = navigator.geolocation.watchPosition(
    handlePosition,
    (error)=>{ state.locationDenied=true; state.locationEnabled=false; toast(error.code===1?'未获得位置权限，可使用模拟位置测试':'暂时无法获取位置，请稍后重试'); renderRoute(); },
    { enableHighAccuracy:true, timeout:15000, maximumAge:5000 }
  );
  toast('正在获取实时位置…');
}

function openComposer() {
  state.composerType = 'text';
  state.composerStatus = '记录此刻';
  state.composerMentions = [];
  state.composerImage = null;
  state.composerImageLoading = false;
  state.composerBody = '';
  state.composerLocationMode = 'precise';
  renderComposer();
}

function captureComposerDraft() {
  const body = portal.querySelector('#composerBody');
  const locationMode = portal.querySelector('#locationMode');
  if (body) state.composerBody = body.value;
  if (locationMode) state.composerLocationMode = locationMode.value;
}

function addCustomStatus() {
  captureComposerDraft();
  const input = portal.querySelector('#customStatusInput');
  const value = input?.value.trim().replace(/\s+/g, ' ');
  if (!value) { toast('输入一个新的状态'); return; }
  if (value.length > 12) { toast('快速状态最多 12 个字'); return; }
  if (![...DEFAULT_QUICK_STATUSES, ...state.customStatuses].includes(value)) {
    if (state.customStatuses.length >= 12) { toast('最多保存 12 个自定义状态'); return; }
    state.customStatuses = [...state.customStatuses, value];
    saveQuickStatuses();
  }
  state.composerStatus = value;
  renderComposer();
  requestAnimationFrame(() => portal.querySelector('#customStatusInput')?.focus());
}

function renderComposer() {
  const statuses = [...DEFAULT_QUICK_STATUSES, ...state.customStatuses];
  portal.innerHTML = `<div class="overlay"><section class="modal composer-modal"><div class="modal-head"><div><h2>记录此刻</h2><p class="tiny muted">照片会压缩后保存在本机，减少卡顿和存储占用</p></div><button class="btn btn-ghost btn-icon" data-close-modal>${icon('close')}</button></div><form class="modal-body" id="composerForm">
    <div class="composer-tabs">${[['text','Aa','文字'],['image','▧','相册'],['camera','▣','拍照'],['status','☺','状态']].map(([id,symbol,label])=>`<button class="composer-tab ${state.composerType===id?'active':''}" type="button" data-composer-type="${id}">${symbol} ${label}</button>`).join('')}</div>
    <div class="field"><label for="composerBody">今天在做什么？</label><textarea class="textarea" id="composerBody" placeholder="写下一句此刻……">${esc(state.composerBody)}</textarea></div>
    ${(state.composerType==='image'||state.composerType==='camera')?`<label class="upload-zone ${state.composerImageLoading?'is-loading':''}" for="composerImage">${state.composerImageLoading?`<span class="upload-processing"><span class="spinner"></span><strong>正在优化图片…</strong><span class="small muted">大图会自动压缩，发布更流畅</span></span>`:state.composerImage?`<img src="${state.composerImage}" alt="上传预览"><span class="upload-change">点击更换图片</span>`:`<span class="upload-empty"><strong>${icon('upload')} 选择一张照片</strong><span class="small muted">支持 JPG、PNG、WebP，最大 12MB</span></span>`}</label><input id="composerImage" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" ${state.composerType==='camera'?'capture="environment"':''} hidden>`:''}
    <div class="field"><label>快速状态</label><div class="status-options">${statuses.map((status)=>`<button type="button" class="status-chip ${state.composerStatus===status?'active':''}" data-status="${esc(status)}">${esc(status)}</button>`).join('')}</div><div class="custom-status-row"><input class="input" id="customStatusInput" maxlength="12" placeholder="新增自定义状态，例如：看展中"><button type="button" class="btn btn-secondary" data-add-status>＋ 添加</button></div></div>
    <div class="field"><label for="locationMode">位置显示</label><select class="select" id="locationMode"><option value="precise" ${state.composerLocationMode==='precise'?'selected':''}>当前位置</option><option value="approximate" ${state.composerLocationMode==='approximate'?'selected':''}>模糊位置</option><option value="hidden" ${state.composerLocationMode==='hidden'?'selected':''}>不显示位置</option></select></div>
    <div class="field"><label>提到房间成员</label><div class="mention-list">${members.filter((member)=>member.id!==state.currentUserId).map((member)=>`<button type="button" class="mention ${state.composerMentions.includes(member.id)?'active':''}" data-mention="${member.id}">${initialsAvatar(member)} ${esc(member.name)}</button>`).join('')}</div></div>
    <div class="composer-actions"><span class="small muted">以 ${initialsAvatar(currentProfile())}<strong>${esc(currentProfile().name)}</strong> 发布到「${esc(activeRoom().name)}」</span><button class="btn btn-primary" type="submit" ${state.composerImageLoading?'disabled':''}>发布到地图</button></div>
  </form></section></div>`;

  portal.querySelector('[data-close-modal]')?.addEventListener('click',()=>portal.innerHTML='');
  portal.querySelector('#composerBody')?.addEventListener('input',(event)=>{ state.composerBody=event.target.value; }, { passive:true });
  portal.querySelector('#locationMode')?.addEventListener('change',(event)=>{ state.composerLocationMode=event.target.value; });
  portal.querySelectorAll('[data-composer-type]').forEach((element)=>element.addEventListener('click',()=>{ captureComposerDraft(); state.composerType=element.dataset.composerType; renderComposer(); }));
  portal.querySelectorAll('[data-status]').forEach((element)=>element.addEventListener('click',()=>{ captureComposerDraft(); state.composerStatus=element.dataset.status; renderComposer(); }));
  portal.querySelectorAll('[data-mention]').forEach((element)=>element.addEventListener('click',()=>{ captureComposerDraft(); const id=element.dataset.mention; state.composerMentions=state.composerMentions.includes(id)?state.composerMentions.filter((item)=>item!==id):[...state.composerMentions,id]; renderComposer(); }));
  portal.querySelector('[data-add-status]')?.addEventListener('click',addCustomStatus);
  portal.querySelector('#customStatusInput')?.addEventListener('keydown',(event)=>{ if(event.key==='Enter'){ event.preventDefault(); addCustomStatus(); } });
  portal.querySelector('#composerImage')?.addEventListener('change',async(event)=>{
    const input=event.currentTarget;
    const file=input.files?.[0];
    input.value='';
    if(!file)return;
    captureComposerDraft();
    state.composerImageLoading=true;
    renderComposer();
    try {
      state.composerImage=await optimizeImageFile(file,{maxDimension:1600,quality:.82});
      toast('图片已优化，可继续发布');
    } catch(error) {
      toast(error.message||'图片读取失败，请换一张图片');
    } finally {
      state.composerImageLoading=false;
      renderComposer();
    }
  });
  portal.querySelector('#composerForm')?.addEventListener('submit',async(event)=>{
    event.preventDefault();
    captureComposerDraft();
    const body=state.composerBody.trim();
    if(state.composerImageLoading){ toast('图片仍在处理中'); return; }
    if(!body&&!state.composerImage){ toast('写点什么，或者选择一张照片'); return; }
    const now=new Date();
    const mode=state.composerLocationMode;
    const me=currentProfile();
    const hasLocation=mode!=='hidden'&&Number.isFinite(me.lat)&&Number.isFinite(me.lng);
    const offset=mode==='approximate'?0.0035:0;
    const post={
      id:`local-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,
      authorId:state.currentUserId,
      type:(state.composerType==='image'||state.composerType==='camera')?'image':state.composerType==='status'?'status':'text',
      body:body||'分享了一张照片',
      status:state.composerStatus,
      time:now.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}),
      date:[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-'),
      lat:hasLocation?me.lat+(offset?(Math.random()-.5)*offset:0):null,
      lng:hasLocation?me.lng+(offset?(Math.random()-.5)*offset:0):null,
      photo:state.composerImage?'photo-upload':null,
      photoData:state.composerImage,
      location:hasLocation?(mode==='approximate'?'模糊位置':'实时位置'):'未显示位置',
      mentions:state.composerMentions,
      reactions:{},
      comments:[],
    };
    state.posts=[post,...state.posts];
    savePosts();
    await state.syncClient?.publish('post',{post:{...post,photoData:post.photoData?.length<950000?post.photoData:null}});
    portal.innerHTML='';
    state.selectedDate=post.date;
    refreshRoomView();
    toast(state.syncOnline?'已同步发布到房间':'已保存在本机');
  });
}

function openPostDetail(postId) {
  const post=state.posts.find((item)=>item.id===postId); if(!post)return;
  const author=memberById(post.authorId);
  const reactions=['❤️','😂','👀','🥹','👍','📍'];
  portal.innerHTML = `<div class="overlay"><section class="modal"><div class="modal-head"><div class="timeline-author">${initialsAvatar(author)}<div><strong>${esc(author.name)}</strong><div class="tiny muted">${esc(post.time)} · ${esc(post.status||post.type)}</div></div></div><button class="btn btn-ghost btn-icon" data-close-modal>×</button></div><div class="modal-body">
    ${post.photoData?`<img class="post-detail-photo" style="width:100%;object-fit:cover" src="${post.photoData}" alt="发布图片">`:post.photo?`<div class="post-detail-photo ${post.photo}"></div>`:''}
    <p class="detail-copy">${esc(post.body)}</p><div class="detail-meta"><span class="pill">◎ ${esc(post.location||'未显示位置')}</span>${post.mentions?.map((id)=>`<span class="pill">@${esc(memberById(id).name)}</span>`).join('')||''}</div>
    <div class="reaction-bar">${reactions.map((emoji)=>`<button class="reaction-btn ${state.reactionsByMe[`${post.id}-${emoji}`]?'active':''}" data-reaction="${emoji}">${emoji} ${post.reactions?.[emoji]||0}</button>`).join('')}</div>
    <section class="comment-section"><strong>评论 ${post.comments?.length||0}</strong><div id="commentList">${(post.comments||[]).map((comment)=>{const cm=memberById(comment.authorId);return`<div class="comment">${initialsAvatar(cm)}<div class="comment-bubble"><strong class="small">${esc(cm.name)}</strong><p>${esc(comment.body)}</p><span class="tiny muted">${esc(comment.time)}</span></div></div>`}).join('')||'<p class="small muted">还没有评论，先说点什么。</p>'}</div><form class="comment-form" id="commentForm"><input class="input" id="commentInput" placeholder="写下评论……" required><button class="btn btn-primary" type="submit">发送</button></form></section>
  </div></section></div>`;
  portal.querySelector('[data-close-modal]')?.addEventListener('click',()=>{ portal.innerHTML=''; state.selectedPostId=null; refreshRoomView(); });
  portal.querySelectorAll('[data-reaction]').forEach((el)=>el.addEventListener('click',()=>{ const emoji=el.dataset.reaction; const key=`${post.id}-${emoji}`; const active=!state.reactionsByMe[key]; state.reactionsByMe[key]=active; post.reactions[emoji]=Math.max(0,(post.reactions[emoji]||0)+(active?1:-1)); savePosts(); state.syncClient?.publish('reaction',{postId:post.id,emoji,count:post.reactions[emoji]}); openPostDetail(post.id); }));
  portal.querySelector('#commentForm')?.addEventListener('submit',(event)=>{ event.preventDefault(); const input=portal.querySelector('#commentInput'); const body=input.value.trim(); if(!body)return; const comment={id:`c-${Date.now()}`,authorId:state.currentUserId,body,time:new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})}; post.comments.push(comment); savePosts(); state.syncClient?.publish('comment',{postId:post.id,comment}); openPostDetail(post.id); toast('评论已发送'); });
}

window.addEventListener('hashchange',renderRoute);
window.addEventListener('keydown',(event)=>{ if(event.key==='Escape'&&portal.innerHTML){ portal.innerHTML=''; state.selectedPostId=null; } });
renderRoute();

export { renderRoute };
