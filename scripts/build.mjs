import { cpSync, mkdirSync, rmSync } from 'node:fs';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
for (const file of ['index.html', 'src', 'assets', 'README.md', '.env.example', 'server.mjs', 'package.json', 'TEST_REPORT.md', 'DEPLOY_STEPS.md', 'data']) {
  cpSync(file, `dist/${file}`, { recursive: true });
}
cpSync('scripts', 'dist/scripts', { recursive: true });
console.log('Built deployable V0.5 into dist/. Run: npm start');
