import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const required = [
  'index.html', 'src/styles.css', 'src/app.js', 'src/live-map.js', 'src/api-client.js',
  'src/sync-client.js', 'src/config.js', 'src/media-tools.js', 'assets/logo.svg',
  'server.mjs', 'README.md', 'DEPLOY_STEPS.md', 'data/.gitkeep'
];
const missing = required.filter((file) => !existsSync(file));
if (missing.length) {
  console.error(`Missing required files: ${missing.join(', ')}`);
  process.exit(1);
}
const html = readFileSync('index.html', 'utf8');
const app = readFileSync('src/app.js', 'utf8');
if (!html.includes('leaflet') || !html.includes('type="module"') || !app.includes('RoomApi.create') || !app.includes('startLocationSharing')) {
  console.error('Dynamic room, real map or location entry point is incomplete.');
  process.exit(1);
}
for (const file of ['src/app.js','src/live-map.js','src/api-client.js','src/sync-client.js','src/config.js','src/media-tools.js','server.mjs','scripts/stress-test.mjs']) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout);
    process.exit(result.status || 1);
  }
}
console.log('Static validation and JavaScript syntax checks passed.');
