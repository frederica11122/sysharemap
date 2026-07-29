import http from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import crypto from 'node:crypto';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || process.argv[2] || 4173);
const host = process.env.HOST || '0.0.0.0';
const dataDir = path.resolve(root, process.env.DATA_DIR || './data');
const storePath = path.join(dataDir, 'store.json');
const allowReset = String(process.env.ALLOW_RESET || '').toLowerCase() === 'true';
const clients = new Map();
const rateBuckets = new Map();
const startedAt = Date.now();
const MAX_BODY = 2 * 1024 * 1024;
const MAX_POSTS = 500;
const MAX_COMMENTS = 3000;
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let store = { rooms: {} };
let persistTimer = null;

await mkdir(dataDir, { recursive: true });
try {
  const loaded = JSON.parse(await readFile(storePath, 'utf8'));
  if (loaded && typeof loaded === 'object' && loaded.rooms && typeof loaded.rooms === 'object') store = loaded;
} catch {
  await persistNow();
}

function cleanText(value, max = 120) {
  return String(value ?? '').trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);
}

function normalizeProfile(input = {}) {
  const id = cleanText(input.id, 80) || crypto.randomUUID();
  const name = cleanText(input.name, 20) || '新朋友';
  const status = cleanText(input.status, 60);
  const avatarData = typeof input.avatarData === 'string' && /^data:image\/(?:png|jpe?g|webp);base64,/i.test(input.avatarData) && input.avatarData.length < 950000
    ? input.avatarData
    : null;
  return { id, name, status, avatarData };
}

function makeInviteCode() {
  let code = '';
  for (let i = 0; i < 8; i += 1) code += INVITE_ALPHABET[crypto.randomInt(INVITE_ALPHABET.length)];
  return code;
}

function uniqueInviteCode() {
  const existing = new Set(Object.values(store.rooms).map((room) => room.inviteCode));
  let code;
  do code = makeInviteCode(); while (existing.has(code));
  return code;
}

function newMembership(profile, role = 'member') {
  return {
    profile,
    role,
    token: crypto.randomBytes(24).toString('base64url'),
    joinedAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
  };
}

function publicRoom(room, { includeMembers = true } = {}) {
  return {
    id: room.id,
    name: room.name,
    subtitle: room.subtitle,
    theme: room.theme,
    inviteCode: room.inviteCode,
    ownerId: room.ownerId,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
    memberCount: Object.keys(room.members || {}).length,
    members: includeMembers
      ? Object.values(room.members || {}).map((membership) => ({
          ...membership.profile,
          role: membership.role,
          joinedAt: membership.joinedAt,
          lastSeenAt: membership.lastSeenAt,
        }))
      : undefined,
  };
}

function publicState(room) {
  return {
    room: publicRoom(room),
    locations: room.locations || {},
    posts: (room.posts || []).slice(-MAX_POSTS),
    updatedAt: room.updatedAt,
  };
}

function persistSoon() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => persistNow().catch((error) => console.error('persist failed', error)), 120);
}

async function persistNow() {
  const tempPath = `${storePath}.tmp`;
  await writeFile(tempPath, JSON.stringify(store, null, 2), 'utf8');
  await rename(tempPath, storePath);
}

function json(res, status, value, extraHeaders = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('请求内容过大'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('JSON 格式错误'), { statusCode: 400 })); }
    });
    req.on('error', reject);
  });
}

function allowed(key, limit = 300) {
  const now = Date.now();
  const bucketKey = key || 'anonymous';
  const bucket = rateBuckets.get(bucketKey) || { start: now, count: 0 };
  if (now - bucket.start > 60_000) {
    bucket.start = now;
    bucket.count = 0;
  }
  bucket.count += 1;
  rateBuckets.set(bucketKey, bucket);
  return bucket.count <= limit;
}

function roomByInvite(code) {
  const normalized = cleanText(code, 12).toUpperCase();
  return Object.values(store.rooms).find((room) => room.inviteCode === normalized) || null;
}

function authenticate(roomId, memberId, token) {
  const room = store.rooms[roomId];
  if (!room) return { error: '房间不存在', status: 404 };
  const membership = room.members?.[memberId];
  const expected = membership ? Buffer.from(membership.token) : Buffer.alloc(0);
  const received = Buffer.from(String(token || ''));
  if (!membership || !token || expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
    return { error: '无权访问该房间', status: 403 };
  }
  membership.lastSeenAt = new Date().toISOString();
  return { room, membership };
}

function authFromRequest(req, url, body = {}) {
  return {
    roomId: cleanText(body.roomId || url.searchParams.get('roomId'), 80),
    memberId: cleanText(body.memberId || url.searchParams.get('memberId'), 80),
    token: String(body.token || url.searchParams.get('token') || req.headers['x-room-token'] || ''),
  };
}

function broadcast(roomId, event, skipClientId = '') {
  const roomClients = clients.get(roomId);
  if (!roomClients) return;
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const client of roomClients) {
    if (client.clientId !== skipClientId) {
      try { client.res.write(data); } catch { /* closed connection */ }
    }
  }
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.json': 'application/json; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
  }[ext] || 'application/octet-stream';
}

async function serveStatic(req, res, pathname) {
  let relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  relative = path.normalize(relative).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.join(root, relative);
  if (!filePath.startsWith(root)) return json(res, 403, { error: 'forbidden' });
  if (!existsSync(filePath)) filePath = path.join(root, 'index.html');
  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = path.join(filePath, 'index.html');
    res.writeHead(200, {
      'content-type': contentType(filePath),
      'cache-control': filePath.endsWith('index.html') ? 'no-cache' : 'public, max-age=300',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'permissions-policy': 'geolocation=(self)',
      'content-security-policy': "default-src 'self'; script-src 'self' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; img-src 'self' data: blob: https://*.tile.openstreetmap.org; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'",
    });
    createReadStream(filePath).pipe(res);
  } catch {
    json(res, 404, { error: 'not found' });
  }
}

function removeMemberFromRoom(room, memberId) {
  delete room.members[memberId];
  delete room.locations[memberId];
  room.updatedAt = Date.now();
  if (room.ownerId === memberId) {
    const next = Object.values(room.members)[0];
    if (next) {
      room.ownerId = next.profile.id;
      next.role = 'owner';
    } else {
      delete store.rooms[room.id];
      return true;
    }
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    if (pathname === '/api/health') {
      const openConnections = [...clients.values()].reduce((sum, set) => sum + set.size, 0);
      return json(res, 200, {
        ok: true,
        version: '0.5.0',
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        rooms: Object.keys(store.rooms).length,
        openConnections,
        persistencePath: storePath,
        memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      });
    }

    if (pathname === '/api/rooms' && req.method === 'POST') {
      const body = await parseBody(req);
      const profile = normalizeProfile(body.profile);
      if (!allowed(`create:${profile.id}`, 30)) return json(res, 429, { error: '创建过于频繁，请稍后再试' });
      const name = cleanText(body.name, 50);
      if (!name) return json(res, 400, { error: '请输入房间名称' });
      const roomId = crypto.randomUUID();
      const membership = newMembership(profile, 'owner');
      const room = {
        id: roomId,
        name,
        subtitle: cleanText(body.subtitle, 120) || '把今天收进同一张地图',
        theme: cleanText(body.theme, 30) || 'peach',
        inviteCode: uniqueInviteCode(),
        ownerId: profile.id,
        createdAt: new Date().toISOString(),
        updatedAt: Date.now(),
        members: { [profile.id]: membership },
        locations: {},
        posts: [],
      };
      store.rooms[roomId] = room;
      persistSoon();
      return json(res, 201, {
        room: publicRoom(room),
        membership: { roomId, memberId: profile.id, token: membership.token },
      });
    }

    const inviteMatch = pathname.match(/^\/api\/invites\/([A-Za-z0-9]+)$/);
    if (inviteMatch && req.method === 'GET') {
      const room = roomByInvite(inviteMatch[1]);
      if (!room) return json(res, 404, { error: '邀请码无效或已被重置' });
      return json(res, 200, { room: publicRoom(room, { includeMembers: true }) });
    }

    if (pathname === '/api/join' && req.method === 'POST') {
      const body = await parseBody(req);
      const profile = normalizeProfile(body.profile);
      if (!allowed(`join:${profile.id}`, 60)) return json(res, 429, { error: '操作过于频繁，请稍后再试' });
      const room = roomByInvite(body.code);
      if (!room) return json(res, 404, { error: '邀请码无效或已被重置' });
      let membership = room.members[profile.id];
      if (!membership) membership = room.members[profile.id] = newMembership(profile, 'member');
      else membership.profile = { ...membership.profile, ...profile };
      room.updatedAt = Date.now();
      persistSoon();
      broadcast(room.id, {
        id: crypto.randomUUID(),
        type: 'member_joined',
        payload: { member: { ...membership.profile, role: membership.role } },
        roomId: room.id,
        at: new Date().toISOString(),
      });
      return json(res, 200, {
        room: publicRoom(room),
        membership: { roomId: room.id, memberId: profile.id, token: membership.token },
      });
    }

    if (pathname === '/api/room' && req.method === 'GET') {
      const auth = authFromRequest(req, url);
      const result = authenticate(auth.roomId, auth.memberId, auth.token);
      if (result.error) return json(res, result.status, { error: result.error });
      persistSoon();
      return json(res, 200, { room: publicRoom(result.room) });
    }

    if (pathname === '/api/state' && req.method === 'GET') {
      const auth = authFromRequest(req, url);
      const result = authenticate(auth.roomId, auth.memberId, auth.token);
      if (result.error) return json(res, result.status, { error: result.error });
      persistSoon();
      return json(res, 200, publicState(result.room));
    }

    if (pathname === '/api/events' && req.method === 'GET') {
      const auth = authFromRequest(req, url);
      const result = authenticate(auth.roomId, auth.memberId, auth.token);
      if (result.error) return json(res, result.status, { error: result.error });
      const clientId = cleanText(url.searchParams.get('clientId'), 100) || `sse-${crypto.randomUUID()}`;
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write(`data: ${JSON.stringify({ type: 'connected', payload: { roomId: auth.roomId, clientId } })}\n\n`);
      if (!clients.has(auth.roomId)) clients.set(auth.roomId, new Set());
      const item = { clientId, memberId: auth.memberId, res };
      clients.get(auth.roomId).add(item);
      broadcast(auth.roomId, { type: 'presence', payload: { memberId: auth.memberId, online: true } }, clientId);
      const heartbeat = setInterval(() => res.write(': ping\n\n'), 20_000);
      req.on('close', () => {
        clearInterval(heartbeat);
        clients.get(auth.roomId)?.delete(item);
        broadcast(auth.roomId, { type: 'presence', payload: { memberId: auth.memberId, online: false } }, clientId);
      });
      return;
    }

    if (pathname === '/api/event' && req.method === 'POST') {
      const body = await parseBody(req);
      const auth = authFromRequest(req, url, body);
      const result = authenticate(auth.roomId, auth.memberId, auth.token);
      if (result.error) return json(res, result.status, { error: result.error });
      const clientId = cleanText(body.clientId, 100) || 'anonymous';
      if (!allowed(`event:${auth.memberId}`, 600)) return json(res, 429, { error: '发送过于频繁' });
      const type = cleanText(body.type, 40);
      const payload = body.payload && typeof body.payload === 'object' ? structuredClone(body.payload) : null;
      if (!type || !payload) return json(res, 400, { error: '事件格式无效' });
      const room = result.room;
      const membership = result.membership;
      const event = { id: crypto.randomUUID(), type, payload, roomId: room.id, at: new Date().toISOString() };

      if (type === 'location_remove') {
        delete room.locations[auth.memberId];
        event.type = 'location_removed';
        event.payload = { userId: auth.memberId };
      } else if (type === 'location') {
        const lat = Number(payload.lat ?? payload.latitude);
        const lng = Number(payload.lng ?? payload.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
          return json(res, 400, { error: '位置坐标无效' });
        }
        const location = {
          userId: auth.memberId,
          lat,
          lng,
          accuracy: Number.isFinite(Number(payload.accuracy)) ? Number(payload.accuracy) : null,
          heading: Number.isFinite(Number(payload.heading)) ? Number(payload.heading) : null,
          speed: Number.isFinite(Number(payload.speed)) ? Number(payload.speed) : null,
          recordedAt: cleanText(payload.recordedAt, 50) || new Date().toISOString(),
          updated: '刚刚',
          online: true,
        };
        room.locations[auth.memberId] = location;
        event.payload = location;
      } else if (type === 'profile') {
        membership.profile = normalizeProfile({ ...membership.profile, ...payload, id: auth.memberId });
        event.payload = { member: { ...membership.profile, role: membership.role } };
      } else if (type === 'post') {
        const post = payload.post && typeof payload.post === 'object' ? payload.post : null;
        if (!post) return json(res, 400, { error: '动态内容无效' });
        post.id = cleanText(post.id, 100) || crypto.randomUUID();
        post.authorId = auth.memberId;
        post.body = cleanText(post.body, 3000);
        post.status = cleanText(post.status, 80);
        post.comments = [];
        post.reactions = {};
        if (typeof post.photoData === 'string' && post.photoData.length > 950000) post.photoData = null;
        room.posts.push(post);
        if (room.posts.length > MAX_POSTS) room.posts.splice(0, room.posts.length - MAX_POSTS);
        event.payload = { post };
      } else if (type === 'comment') {
        const post = room.posts.find((item) => item.id === payload.postId);
        if (!post) return json(res, 404, { error: '动态不存在' });
        const comment = payload.comment && typeof payload.comment === 'object' ? payload.comment : {};
        comment.id = cleanText(comment.id, 100) || crypto.randomUUID();
        comment.authorId = auth.memberId;
        comment.body = cleanText(comment.body, 1000);
        comment.time = cleanText(comment.time, 20);
        if (!comment.body) return json(res, 400, { error: '评论不能为空' });
        post.comments = Array.isArray(post.comments) ? post.comments : [];
        post.comments.push(comment);
        if (post.comments.length > MAX_COMMENTS) post.comments.shift();
        event.payload = { postId: post.id, comment };
      } else if (type === 'reaction') {
        const post = room.posts.find((item) => item.id === payload.postId);
        if (!post) return json(res, 404, { error: '动态不存在' });
        const emoji = cleanText(payload.emoji, 12);
        post.reactions = post.reactions || {};
        post.reactions[emoji] = Math.max(0, Number(payload.count) || 0);
        event.payload = { postId: post.id, emoji, count: post.reactions[emoji] };
      } else {
        return json(res, 400, { error: '不支持的事件类型' });
      }

      room.updatedAt = Date.now();
      persistSoon();
      broadcast(room.id, event, clientId);
      return json(res, 202, { ok: true, eventId: event.id });
    }

    if (pathname === '/api/invite/rotate' && req.method === 'POST') {
      const body = await parseBody(req);
      const auth = authFromRequest(req, url, body);
      const result = authenticate(auth.roomId, auth.memberId, auth.token);
      if (result.error) return json(res, result.status, { error: result.error });
      if (!['owner', 'admin'].includes(result.membership.role)) return json(res, 403, { error: '只有房主或管理员可以重置邀请码' });
      result.room.inviteCode = uniqueInviteCode();
      result.room.updatedAt = Date.now();
      persistSoon();
      broadcast(result.room.id, { type: 'invite_rotated', payload: { inviteCode: result.room.inviteCode } });
      return json(res, 200, { inviteCode: result.room.inviteCode });
    }

    if (pathname === '/api/leave' && req.method === 'POST') {
      const body = await parseBody(req);
      const auth = authFromRequest(req, url, body);
      const result = authenticate(auth.roomId, auth.memberId, auth.token);
      if (result.error) return json(res, result.status, { error: result.error });
      const deleted = removeMemberFromRoom(result.room, auth.memberId);
      persistSoon();
      if (!deleted) broadcast(auth.roomId, { type: 'member_left', payload: { memberId: auth.memberId } });
      return json(res, 200, { ok: true, roomDeleted: deleted });
    }

    if (pathname === '/api/reset' && req.method === 'POST') {
      if (!allowReset) return json(res, 404, { error: 'not found' });
      store = { rooms: {} };
      await persistNow();
      return json(res, 200, { ok: true });
    }

    return serveStatic(req, res, pathname);
  } catch (error) {
    console.error(error);
    return json(res, error.statusCode || 500, { error: error.message || '服务器错误' });
  }
});

server.keepAliveTimeout = 65_000;
server.headersTimeout = 70_000;
server.maxRequestsPerSocket = 0;
server.listen(port, host, () => {
  const addresses = Object.values(os.networkInterfaces()).flat().filter((item) => item && item.family === 'IPv4' && !item.internal).map((item) => item.address);
  console.log(`\n同频地图 V0.5 已启动：`);
  console.log(`  本机：http://localhost:${port}`);
  for (const address of addresses) console.log(`  局域网：http://${address}:${port}`);
  console.log(`  数据：${storePath}\n`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    try { await persistNow(); } catch { /* best effort */ }
    process.exit(0);
  });
}
