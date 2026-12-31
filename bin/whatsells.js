#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const HELP = `WhatSells: evidence-backed business ideas for your own area.

Usage: whatsells [options]

  -p, --port <number>  port to use (default 4310)
  -d, --data <folder>  where reports are kept (default ~/.whatsells)
      --no-open        do not open the browser
  -v, --version        show the version
  -h, --help           show this help

Settings can also be placed in a file named .env in the data folder.`;

const fail = (text) => { console.error(text); process.exit(1); };
if (Number(process.versions.node.split('.')[0]) < 24) fail(`WhatSells needs Node.js 24 or newer. This is ${process.versions.node}. Get it from https://nodejs.org`);

let args;
try {
  args = parseArgs({ options: {
    port: { type: 'string', short: 'p' }, data: { type: 'string', short: 'd' }, 'no-open': { type: 'boolean' },
    version: { type: 'boolean', short: 'v' }, help: { type: 'boolean', short: 'h' },
  } }).values;
} catch (e) { fail(`${e.message}\n\n${HELP}`); }

if (args.help) { console.log(HELP); process.exit(); }
if (args.version) { console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version); process.exit(); }

const data = resolve(args.data || process.env.WHATSELLS_DATA || join(homedir(), '.whatsells'));
try { mkdirSync(data, { recursive: true }); } catch (e) { fail(`Cannot use the data folder ${data}: ${e.message}`); }
process.env.WHATSELLS_DATA = data;
if (existsSync(join(data, '.env'))) process.loadEnvFile(join(data, '.env'));
if (args.port) process.env.PORT = args.port;
const port = Number(process.env.PORT || 4310);
if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`"${process.env.PORT}" is not a port number.`);
const url = `http://localhost:${port}`;

function open() {
  if (args['no-open'] || !process.stdout.isTTY) return;
  const [cmd, list] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  spawn(cmd, list, { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => { /* the address is printed anyway */ }).unref();
}

// Started a second time: show the one that is already running.
const running = await fetch(`http://127.0.0.1:${port}/api/config`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json()).catch(() => null);
if (running?.app === 'whatsells') { console.log(`WhatSells is already running at ${url}`); open(); }
else {
  await import('../backend/dist/server.js');
  console.log(`Reports are kept in ${data}\nPress Ctrl+C to stop.`);
  open();
}
