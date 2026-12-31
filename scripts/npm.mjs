import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const ROOT = join(import.meta.dirname, '..');
/** Runs a program and stops everything if it fails. */
export function run(file, args, options = {}) {
  const r = spawnSync(file, args, { cwd: ROOT, stdio: 'inherit', ...options });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
  return r.stdout;
}
/** npm names its own script when it starts one. This way no shell is needed on any system. */
export function npm(args, options) {
  if (!process.env.npm_execpath) { console.error('Start this through npm, for example: npm start'); process.exit(1); }
  return run(process.execPath, [process.env.npm_execpath, ...args], options);
}
/** Installs the packages of a folder when they are missing or older than its lock file. */
export function install(folder) {
  const done = join(folder, 'node_modules', '.package-lock.json');
  if (existsSync(done) && statSync(done).mtimeMs >= statSync(join(folder, 'package-lock.json')).mtimeMs) return;
  console.log('Installing packages (first time only)...');
  npm(['ci', '--no-audit', '--no-fund'], { cwd: folder });
}
