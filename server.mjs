import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || process.argv[2] || 4173);
const host = process.env.HOST || '0.0.0.0';
const rooms = new Map();
const clients = new Map();
const rateBuckets = new Map();
const startedAt = Date.now();
const MAX_BODY = 2 * 1024 * 1024;
const MAX_EVENTS = 1000;

function roomState(roomId) {
  if (!rooms.has(roomId)) rooms.set(roomId, { locations: {}, events: [], updatedAt: Date.now() });
  return rooms.get(roomId);
}

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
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
        reject(Object.assign(new Error('payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('invalid json'), { statusCode: 400 })); }
    });
    req.on('error', reject);
  });
}

function allowed(clientId) {
  const now = Date.now();
  const key = clientId || 'anonymous';
  const bucket = rateBuckets.get(key) || { start: now, count: 0 };
  if (now - bucket.start > 60_000) {
    bucket.start = now;
    bucket.count = 0;
  }
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  return bucket.count <= 600;
}

function broadcast(roomId, event, skipClientId = '') {
  const roomClients = clients.get(roomId);
  if (!roomClients) return;
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const client of roomClients) {
    if (client.clientId !== skipClientId) client.res.write(data);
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
    });
    createReadStream(filePath).pipe(res);
  } catch {
    json(res, 404, { error: 'not found' });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname === '/api/health') {
    const openConnections = [...clients.values()].reduce((sum, set) => sum + set.size, 0);
    return json(res, 200, {
      ok: true,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      rooms: rooms.size,
      openConnections,
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    });
  }

  if (pathname === '/api/state' && req.method === 'GET') {
    const roomId = url.searchParams.get('roomId') || 'r1';
    const room = roomState(roomId);
    return json(res, 200, { locations: room.locations, events: room.events.slice(-250), updatedAt: room.updatedAt });
  }

  if (pathname === '/api/events' && req.method === 'GET') {
    const roomId = url.searchParams.get('roomId') || 'r1';
    const clientId = url.searchParams.get('clientId') || `sse-${Math.random()}`;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write(`data: ${JSON.stringify({ type: 'connected', payload: { roomId, clientId } })}\n\n`);
    if (!clients.has(roomId)) clients.set(roomId, new Set());
    const item = { clientId, res };
    clients.get(roomId).add(item);
    broadcast(roomId, { type: 'presence', payload: { clientId, online: true } }, clientId);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 20_000);
    req.on('close', () => {
      clearInterval(heartbeat);
      clients.get(roomId)?.delete(item);
      broadcast(roomId, { type: 'presence', payload: { clientId, online: false } }, clientId);
    });
    return;
  }

  if (pathname === '/api/event' && req.method === 'POST') {
    try {
      const body = await parseBody(req);
      const { roomId = 'r1', clientId = 'anonymous', type, payload } = body;
      if (!allowed(clientId)) return json(res, 429, { error: 'rate limit exceeded' });
      if (!type || typeof type !== 'string' || !payload || typeof payload !== 'object') return json(res, 400, { error: 'invalid event' });
      const room = roomState(roomId);
      const event = { id: crypto.randomUUID(), type, payload, roomId, at: new Date().toISOString() };
      if (type === 'location' && payload.userId) room.locations[payload.userId] = payload;
      else {
        room.events.push(event);
        if (room.events.length > MAX_EVENTS) room.events.splice(0, room.events.length - MAX_EVENTS);
      }
      room.updatedAt = Date.now();
      broadcast(roomId, event, clientId);
      return json(res, 202, { ok: true, eventId: event.id });
    } catch (error) {
      return json(res, error.statusCode || 500, { error: error.message || 'server error' });
    }
  }

  if (pathname === '/api/reset' && req.method === 'POST') {
    rooms.clear();
    return json(res, 200, { ok: true });
  }

  return serveStatic(req, res, pathname);
});

server.keepAliveTimeout = 65_000;
server.headersTimeout = 70_000;
server.maxRequestsPerSocket = 0;
server.listen(port, host, () => {
  const addresses = Object.values(os.networkInterfaces()).flat().filter((item) => item && item.family === 'IPv4' && !item.internal).map((item) => item.address);
  console.log(`\n同频地图已启动：`);
  console.log(`  本机：http://localhost:${port}`);
  for (const address of addresses) console.log(`  局域网：http://${address}:${port}`);
  console.log(`\n多设备请连接同一 Wi-Fi，并在各设备打开局域网地址。\n`);
});
