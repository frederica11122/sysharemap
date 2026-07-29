const base = process.env.BASE_URL || 'http://127.0.0.1:4173';

async function jsonRequest(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${response.status} ${data.error || path}`);
  return data;
}

const owner = { id: crypto.randomUUID(), name: '压力测试房主', status: '测试中' };
const created = await jsonRequest('/api/rooms', { method: 'POST', body: JSON.stringify({ name: '稳定性测试房间', profile: owner }) });
const code = created.room.inviteCode;
const members = [created.membership];
for (let i = 0; i < 40; i += 1) {
  const profile = { id: crypto.randomUUID(), name: `成员${i + 1}` };
  const joined = await jsonRequest('/api/join', { method: 'POST', body: JSON.stringify({ code, profile }) });
  members.push(joined.membership);
}

const started = performance.now();
const jobs = [];
for (let round = 0; round < 10; round += 1) {
  for (let index = 0; index < members.length; index += 1) {
    const membership = members[index];
    jobs.push(jsonRequest('/api/event', {
      method: 'POST',
      body: JSON.stringify({ ...membership, clientId: `stress-${index}`, type: 'location', payload: { lat: 22.53 + index * .0001, lng: 114.05 + round * .0001, recordedAt: new Date().toISOString() } }),
    }));
  }
}
const results = await Promise.allSettled(jobs);
const elapsed = performance.now() - started;
const failed = results.filter((result) => result.status === 'rejected');
const query = new URLSearchParams(created.membership).toString();
const snapshot = await jsonRequest(`/api/state?${query}`, { headers: {} });
console.log(JSON.stringify({
  inviteCode: code,
  members: members.length,
  requests: jobs.length,
  failed: failed.length,
  elapsedMs: Math.round(elapsed),
  requestsPerSecond: Math.round(jobs.length / (elapsed / 1000)),
  storedLocations: Object.keys(snapshot.locations || {}).length,
}, null, 2));
if (failed.length) process.exit(1);
