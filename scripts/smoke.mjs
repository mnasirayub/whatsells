// Packs the tool, installs that package in an empty folder and runs it, the way a user gets it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { npm, ROOT } from './npm.mjs';

const dir = mkdtempSync(join(tmpdir(), 'whatsells-')), port = String(20000 + Math.floor(Math.random() * 20000));
let app;
try {
  npm(['pack', '--pack-destination', dir]);
  const tgz = readdirSync(dir).find((f) => f.endsWith('.tgz'));
  writeFileSync(join(dir, 'package.json'), '{"private":true}');
  npm(['install', '--no-audit', '--no-fund', '--omit=dev', './' + tgz], { cwd: dir });
  const bin = join(dir, 'node_modules', 'whatsells', 'bin', 'whatsells.js'), args = [bin, '--port', port, '--data', join(dir, 'data'), '--no-open'];
  const env = { ...process.env }; delete env.PORT; delete env.REPORTS_DIR;
  app = spawn(process.execPath, args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  app.stdout.on('data', (d) => { said += d; });
  for (let i = 0; i < 100 && !said.includes('Ctrl+C') && app.exitCode === null; i++) await new Promise((ok) => setTimeout(ok, 100));
  assert.match(said, /is running at http:\/\/localhost/);
  const get = (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init);
  const page = await get('/'), html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /<app-root/);
  assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  for (const [, file] of html.matchAll(/(?:src|href)="([^":]+\.(?:js|css|svg))"/g)) assert.equal((await get('/' + file)).status, 200, file);
  assert.equal((await (await get('/api/config')).json()).app, 'whatsells');
  assert.deepEqual(await (await get('/api/reports')).json(), []);
  assert.ok(existsSync(join(dir, 'data', 'reports')));
  const again = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'inherit'] });
  let second = '';
  again.stdout.on('data', (d) => { second += d; });
  assert.equal(await new Promise((ok) => again.on('close', ok)), 0);
  assert.match(second, /already running/);
  console.log('The packed tool installs, starts and serves the app.');
} finally {
  if (app && app.exitCode === null) { app.kill(); await new Promise((ok) => app.on('close', ok)); }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
