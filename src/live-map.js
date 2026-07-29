import { APP_CONFIG } from './config.js';

function esc(value = '') {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function safeImage(value = '') {
  return /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(String(value));
}

function initials(member) {
  return esc(member.initials || member.name?.slice(0, 2) || '好友');
}

function avatarHtml(member, className = 'live-avatar') {
  const content = safeImage(member.avatarData)
    ? `<img src="${member.avatarData}" alt="${esc(member.name)}头像" decoding="async">`
    : initials(member);
  const background = safeImage(member.avatarData) ? '#eee7df' : (member.avatar || '#d9cfc4');
  return `<span class="${className}" style="background:${background}">${content}</span>`;
}

function memberIconHtml(member, isCurrent, isActive) {
  const statusClass = member.stale ? 'is-stale' : member.online ? 'is-online' : '';
  return `<button class="live-member-pin ${statusClass} ${isCurrent ? 'is-current' : ''} ${isActive ? 'is-active' : ''}" data-map-member="${esc(member.id)}" aria-label="查看${esc(member.name)}的位置">
    ${avatarHtml(member)}
    <span class="live-member-label"><strong>${esc(member.name)}</strong><small>${esc(member.updated || '等待更新')}</small></span>
  </button>`;
}

function postIconHtml(post, author, mode, isActive, offset = [0, 0]) {
  const compact = mode === 'compact';
  const expanded = mode === 'expanded';
  const image = safeImage(post.photoData)
    ? `<img src="${post.photoData}" alt="${esc(author.name)}发布的图片" decoding="async">`
    : post.photo ? `<span class="map-post-photo ${post.photo}"></span>` : '';
  return `<button class="live-post-pin ${compact ? 'is-compact' : ''} ${expanded ? 'is-expanded' : ''} ${isActive ? 'is-active' : ''}" style="--bubble-shift-x:${offset[0]}px;--bubble-shift-y:${offset[1]}px" data-map-post="${esc(post.id)}" aria-label="查看${esc(author.name)}发布的内容">
    ${compact ? avatarHtml(author) : `<span class="live-post-card">${image || avatarHtml(author, 'live-post-avatar')}<span class="live-post-copy"><strong>${esc(author.name)} · ${esc(post.status || '此刻')}</strong><span>${esc(post.body || post.status || '分享了此刻')}</span></span></span>`}
  </button>`;
}

function imageSignature(value = '') {
  return safeImage(value) ? `${value.length}:${value.slice(-28)}` : '';
}

export class LiveMap {
  constructor({ onMemberClick, onPostClick, onMapReady } = {}) {
    this.onMemberClick = onMemberClick || (() => {});
    this.onPostClick = onPostClick || (() => {});
    this.onMapReady = onMapReady || (() => {});
    this.map = null;
    this.memberLayer = null;
    this.postLayer = null;
    this.memberMarkers = new Map();
    this.postMarkers = new Map();
    this.members = [];
    this.posts = [];
    this.currentUserId = 'u1';
    this.selectedMemberId = 'all';
    this.selectedPostId = null;
    this.bubbleMode = 'standard';
    this.container = null;
  }

  init(container) {
    this.destroy();
    this.container = container;
    if (!container || !window.L) {
      container?.classList.add('map-load-error');
      if (container) container.innerHTML = '<div class="map-error-card"><strong>地图资源暂时无法加载</strong><span>请检查网络连接，页面其他功能仍可使用。</span></div>';
      return false;
    }
    this.map = window.L.map(container, {
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true,
      minZoom: 3,
      maxZoom: 19,
      zoomAnimation: true,
      fadeAnimation: true,
      markerZoomAnimation: true,
    }).setView(APP_CONFIG.defaultCenter, APP_CONFIG.defaultZoom);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      updateWhenIdle: true,
      keepBuffer: 3,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(this.map);
    this.memberLayer = window.L.layerGroup().addTo(this.map);
    this.postLayer = window.L.layerGroup().addTo(this.map);
    window.L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(this.map);
    this.onMapReady(this.map);
    return true;
  }

  render({ members, posts, currentUserId, selectedMemberId, selectedPostId, bubbleMode, memberById }) {
    if (!this.map) return;
    this.members = members;
    this.posts = posts;
    this.currentUserId = currentUserId;
    this.selectedMemberId = selectedMemberId;
    this.selectedPostId = selectedPostId;
    this.bubbleMode = bubbleMode;

    const memberIds = new Set(members.map((member) => member.id));
    for (const [id, item] of this.memberMarkers) {
      if (!memberIds.has(id)) {
        this.memberLayer.removeLayer(item.marker);
        this.memberMarkers.delete(id);
      }
    }

    members.filter((member) => Number.isFinite(member.lat) && Number.isFinite(member.lng)).forEach((member) => {
      const signature = [member.name, member.updated, member.online, member.stale, member.id === currentUserId, member.id === selectedMemberId, imageSignature(member.avatarData)].join('|');
      const icon = () => window.L.divIcon({
        className: 'leaflet-live-member-wrapper',
        html: memberIconHtml(member, member.id === currentUserId, member.id === selectedMemberId),
        iconSize: [132, 66],
        iconAnchor: [32, 32],
      });
      const existing = this.memberMarkers.get(member.id);
      if (existing) {
        existing.marker.setLatLng([member.lat, member.lng]);
        existing.marker.setZIndexOffset(member.id === currentUserId ? 800 : 500);
        if (existing.signature !== signature) {
          existing.marker.setIcon(icon());
          existing.signature = signature;
        }
      } else {
        const marker = window.L.marker([member.lat, member.lng], { icon: icon(), zIndexOffset: member.id === currentUserId ? 800 : 500, riseOnHover: true }).addTo(this.memberLayer);
        marker.on('click', () => this.onMemberClick(member.id));
        this.memberMarkers.set(member.id, { marker, signature });
      }
    });

    const postIds = new Set(posts.map((post) => post.id));
    for (const [id, item] of this.postMarkers) {
      if (!postIds.has(id)) {
        this.postLayer.removeLayer(item.marker);
        this.postMarkers.delete(id);
      }
    }

    const bubbleOffsets = [[0, 0], [58, -38], [-58, -38], [64, 34], [-64, 34], [0, 66], [82, 0], [-82, 0]];
    posts.filter((post) => Number.isFinite(post.lat) && Number.isFinite(post.lng)).forEach((post, index) => {
      const author = memberById(post.authorId);
      const offset = bubbleOffsets[index % bubbleOffsets.length];
      const signature = [post.body, post.status, bubbleMode, post.id === selectedPostId, imageSignature(post.photoData), imageSignature(author.avatarData), author.name].join('|');
      const icon = () => window.L.divIcon({
        className: 'leaflet-live-post-wrapper',
        html: postIconHtml(post, author, bubbleMode, post.id === selectedPostId, offset),
        iconSize: bubbleMode === 'expanded' ? [224, 150] : bubbleMode === 'compact' ? [46, 46] : [168, 112],
        iconAnchor: bubbleMode === 'compact' ? [23, 23] : [40, 100],
      });
      const existing = this.postMarkers.get(post.id);
      if (existing) {
        existing.marker.setLatLng([post.lat, post.lng]);
        if (existing.signature !== signature) {
          existing.marker.setIcon(icon());
          existing.signature = signature;
        }
      } else {
        const marker = window.L.marker([post.lat, post.lng], { icon: icon(), zIndexOffset: 200, riseOnHover: true }).addTo(this.postLayer);
        marker.on('click', () => this.onPostClick(post.id));
        this.postMarkers.set(post.id, { marker, signature });
      }
    });
  }

  focusMember(memberId) {
    const member = this.members.find((item) => item.id === memberId);
    if (member && this.map) this.map.flyTo([member.lat, member.lng], Math.max(this.map.getZoom(), 15), { duration: 0.45 });
  }

  fitMembers() {
    if (!this.map) return;
    const points = this.members.filter((member) => Number.isFinite(member.lat) && Number.isFinite(member.lng)).map((member) => [member.lat, member.lng]);
    if (points.length === 1) this.map.flyTo(points[0], 15, { duration: 0.45 });
    else if (points.length > 1) this.map.fitBounds(points, { padding: [70, 70], maxZoom: 15, animate: true, duration: 0.45 });
  }

  setView(lat, lng, zoom = 16) {
    this.map?.flyTo([lat, lng], zoom, { duration: 0.45 });
  }

  zoomIn() { this.map?.zoomIn(); }
  zoomOut() { this.map?.zoomOut(); }
  invalidateSize() { requestAnimationFrame(() => this.map?.invalidateSize({ animate: false })); }

  destroy() {
    if (this.map) this.map.remove();
    this.map = null;
    this.memberMarkers.clear();
    this.postMarkers.clear();
  }
}
