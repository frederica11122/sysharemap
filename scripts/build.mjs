import { cpSync, mkdirSync, rmSync } from 'node:fs';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
for (const file of ['index.html', 'src', 'assets', 'README.md', '.env.example', 'server.mjs', 'package.json', 'TEST_REPORT.md']) {
  cpSync(file, `dist/${file}`, { recursive: true });
}
mkdirSync('dist/scripts', { recursive: true });
cpSync('scripts/stress-test.mjs', 'dist/scripts/stress-test.mjs');
console.log('Built deployable live demo into dist/. Run: node server.mjs');
