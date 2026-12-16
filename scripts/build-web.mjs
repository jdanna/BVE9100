#!/usr/bin/env node
// Builds the web version into dist-web/, a static site for Cloudflare Pages (npm run deploy:web) or any host:
//
//   index.html app/   the desktop app's interface for the browser, with the landing page (Vite: desktop/vite.web.config.ts,
//                     desktop/src/web/; web/landing.html with web/CHANGELOG.md in it, styled by web/web.css)
//   editor.html       the editor's page (display and keyboard) for the interface's frame: ui/index.html with web/editor.js
//   worker.js         the worker that runs the emulator (web/), icon.svg, favicon.ico, assets/ (the landing page's)
//   emulator/         bve9100.js + .wasm (Emscripten build in build-web/), the default machine from web/defaults/
//                     gzipped, and manifest.json naming them with a hash of the defaults (a browser drops its saved
//                     machine when that changes)
//
// Needs Emscripten in ~/emsdk or $EMSDK (git clone https://github.com/emscripten-core/emsdk ~/emsdk; ./emsdk
// install latest; ./emsdk activate latest), and the desktop app's packages (npm ci in desktop/). BVE_SKIP_EMULATOR=1
// rebuilds only the site from the last build. The default machine is web/defaults/ (scripts/snapshot-defaults.mjs
// samples it from the running emulator).
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = join(ROOT, 'build-web');
const SITE = join(ROOT, 'dist-web');
const EMU = join(SITE, 'emulator');
const DEFAULTS = join(ROOT, 'web/defaults');
const MACHINE = [
  { name: 'rms.abs' }, { name: 'a.img' }, { name: 'b.img' }, { name: 'sram.bin' }, { name: 'eeprom.bin', optional: true },
];

if (!process.env.BVE_SKIP_EMULATOR) {
  const emsdk = process.env.EMSDK || join(homedir(), 'emsdk');
  if (!existsSync(join(emsdk, 'emsdk_env.sh'))) throw new Error(`No Emscripten SDK in ${emsdk} (see the top of this script)`);
  execFileSync('bash', ['-c',
    `command -v emcc >/dev/null || . "${emsdk}/emsdk_env.sh" >/dev/null 2>&1
     emcmake cmake -S . -B build-web -DCMAKE_BUILD_TYPE=Release && cmake --build build-web -j`], { cwd: ROOT, stdio: 'inherit' });
}

rmSync(SITE, { recursive: true, force: true });
mkdirSync(EMU, { recursive: true });
for (const f of ['bve9100.js', 'bve9100.wasm']) copyFileSync(join(BUILD, f), join(EMU, f));
for (const f of ['worker.js', 'icon.svg', 'favicon.ico']) copyFileSync(join(ROOT, 'web', f), join(SITE, f));
cpSync(join(ROOT, 'web/assets'), join(SITE, 'assets'), { recursive: true });

// The editor's page, with web/editor.js before its own script: its API calls go to the interface around it
const at = (page, find) => {
  const i = page.indexOf(find);
  if (i < 0) throw new Error(`ui/index.html: no ${find.trim()}`);
  return i;
};
let editor = readFileSync(join(ROOT, 'ui/index.html'), 'utf8');
const script = at(editor, '\n<script>');
editor = `${editor.slice(0, script)}\n<script>\n${readFileSync(join(ROOT, 'web/editor.js'), 'utf8')}</script>${editor.slice(script)}`;
writeFileSync(join(SITE, 'editor.html'), editor);

// The interface and the landing page (Vite)
execFileSync('npx', ['vite', 'build', '--config', 'vite.web.config.ts', '--logLevel', 'warn'],
  { cwd: join(ROOT, 'desktop'), stdio: 'inherit', shell: process.platform === 'win32' });

const hash = createHash('sha256'), files = [];
for (const { name, optional } of MACHINE) {
  const path = join(DEFAULTS, name);
  if (!existsSync(path)) {
    if (optional) continue;
    throw new Error(`web/defaults/${name} is missing: run node scripts/snapshot-defaults.mjs`);
  }
  const data = readFileSync(path);
  hash.update(name).update(data);
  writeFileSync(join(EMU, `${name}.gz`), gzipSync(data, { level: 9 }));
  files.push({ name, url: `${name}.gz` });
}
writeFileSync(join(EMU, 'manifest.json'), JSON.stringify({ image: hash.digest('hex').slice(0, 16), files }, null, 2));
// Make browsers check for a newer page / emulator / machine each time (an unchanged file is a quick 304)
writeFileSync(join(SITE, '_headers'), '/*\n  Cache-Control: no-cache\n');
console.log('dist-web is ready (try it: npm run preview:web)');
