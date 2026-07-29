const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:4173';
const clients = Number(process.env.CLIENTS || 120);
const eventsPerClient = Number(process.env.EVENTS || 20);
const started = performance.now();

async function post(clientIndex, eventIndex) {
  const userId = `stress-${clientIndex}`;
  const response = await fetch(`${baseUrl}/api/event`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      roomId: 'stress-room',
      clientId: `stress-client-${clientIndex}`,
      type: 'location',
      payload: {
        userId,
        lat: 22.54 + clientIndex * 0.00001,
        lng: 114.05 + eventIndex * 0.00001,
        accuracy: 12,
        recordedAt: new Date().toISOString(),
      },
    }),
  });
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
}

const jobs = [];
for (let i = 0; i < clients; i += 1) {
  jobs.push((async () => {
    for (let j = 0; j < eventsPerClient; j += 1) await post(i, j);
  })());
}

const results = await Promise.allSettled(jobs);
const failed = results.filter((result) => result.status === 'rejected');
const health = await fetch(`${baseUrl}/api/health`).then((response) => response.json());
const state = await fetch(`${baseUrl}/api/state?roomId=stress-room`).then((response) => response.json());
const elapsedMs = Math.round(performance.now() - started);
const totalEvents = clients * eventsPerClient;

console.log(JSON.stringify({
  clients,
  eventsPerClient,
  totalEvents,
  successfulEvents: totalEvents - failed.length * eventsPerClient,
  failedClients: failed.length,
  elapsedMs,
  eventsPerSecond: Math.round(totalEvents / (elapsedMs / 1000)),
  storedLatestLocations: Object.keys(state.locations || {}).length,
  serverHealth: health,
  sampleError: failed[0]?.reason?.message || null,
}, null, 2));

if (failed.length) process.exitCode = 1;
