// Builds the interface and the server into the files that are published.
import { copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { install, npm, ROOT, run } from './npm.mjs';

const web = join(ROOT, 'frontend'), out = join(web, 'dist', 'frontend');
install(web);
// npm pack reads standard output, so everything here goes to standard error.
const quiet = { stdio: ['ignore', 2, 2] };
npm(['run', 'build'], { cwd: web, ...quiet });
// The licence of the fonts asks for its text to travel with them.
for (const [from, name] of [['@fontsource-variable/anek-latin', 'anek-latin'], ['@fontsource/noto-nastaliq-urdu', 'noto-nastaliq-urdu']]) copyFileSync(join(web, 'node_modules', from, 'LICENSE'), join(out, `font-${name}-license.txt`));
rmSync(join(ROOT, 'backend', 'dist'), { recursive: true, force: true });
run(process.execPath, [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'backend/tsconfig.build.json'], quiet);
writeFileSync(join(ROOT, 'backend', 'dist', '.built'), '');
