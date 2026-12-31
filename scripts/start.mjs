// npm start: installs and builds only what is missing or out of date, then runs the app.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { install, npm, ROOT } from './npm.mjs';

install(ROOT);
const stamp = join(ROOT, 'backend', 'dist', '.built');
const newest = (path) => {
  const s = statSync(path);
  return s.isDirectory() ? Math.max(s.mtimeMs, ...readdirSync(path).map((f) => newest(join(path, f)))) : s.mtimeMs;
};
const sources = ['backend/src', 'frontend/src', 'frontend/public', 'frontend/angular.json', 'frontend/package-lock.json', 'package-lock.json'];
if (!existsSync(stamp) || !existsSync(join(ROOT, 'frontend/dist/frontend/browser/index.html')) || Math.max(...sources.map((s) => newest(join(ROOT, s)))) > statSync(stamp).mtimeMs) {
  console.log('Building WhatSells...');
  npm(['run', 'build']);
}
process.env.WHATSELLS_DATA ||= join(ROOT, 'backend', 'data');
await import('../bin/whatsells.js');
