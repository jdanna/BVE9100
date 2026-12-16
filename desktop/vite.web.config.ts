import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// The browser build of the interface: the web version's page (src/web), with the landing page, into ../dist-web.
// scripts/build-web.mjs runs it, and adds the emulator, its worker and the editor's page (npm run build:web).

const ROOT = resolve('..')
const WEB = resolve(ROOT, 'web')
const version = (...paths: string[]): string => {
  const hash = createHash('sha256')
  for (const path of paths) hash.update(readFileSync(path))
  return hash.digest('hex').slice(0, 10)
}

// The changelog as written: # headings, - or * bullets, and every other line as text
const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
function changelog(): string {
  let html = ''
  let inList = false
  for (const raw of readFileSync(resolve(WEB, 'CHANGELOG.md'), 'utf8').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^#+\s+(.*)$/.exec(line)
    const item = /^[-*]\s+(.*)$/.exec(line)
    if (inList && !item) {
      html += '</ul>'
      inList = false
    }
    if (heading) html += `<h3>${esc(heading[1])}</h3>`
    else if (!item) html += `<p>${esc(line)}</p>`
    else {
      if (!inList) {
        html += '<ul>'
        inList = true
      }
      html += `<li>${esc(item[1])}</li>`
    }
  }
  return inList ? `${html}</ul>` : html
}

// Unfurlers (Slack and the like) show the site's icon beside the title, but not an SVG one: they take the PNGs
// (web/assets/icon-32.png, apple-touch-icon.png) or favicon.ico, all rendered from web/icon.svg. The thumbnail
// beside the text is og:image (rec-key-512.png, rendered from web/assets/rec-key.svg, the full key with all its
// legends that the landing page shows; an absolute URL, as unfurlers want), small because the card is "summary"
const ICON_URL = `https://bve.retrograde.tools/assets/rec-key-512.png?v=${version(resolve(WEB, 'assets/rec-key-512.png'))}`
const HEAD = `<title>BVE-9100 Emulator — Retrograde Labs</title>
    <meta name="description" content="The Sony BVE-9100, emulated in full and running in your browser.">
    <meta property="og:title" content="BVE-9100 Emulator">
    <meta property="og:description" content="The Sony BVE-9100, emulated in full and running in your browser.">
    <meta property="og:site_name" content="Retrograde Labs">
    <meta property="og:image" content="${ICON_URL}">
    <meta property="og:image:width" content="512">
    <meta property="og:image:height" content="512">
    <meta name="twitter:card" content="summary">
    <link rel="icon" type="image/svg+xml" href="icon.svg">
    <link rel="icon" type="image/png" sizes="32x32" href="assets/icon-32.png">
    <link rel="apple-touch-icon" sizes="180x180" href="assets/apple-touch-icon.png">`

// After Vite's own work on the page, so that it leaves the landing page's addresses (web/assets, copied as they are) alone
const landing: Plugin = {
  name: 'bve-landing',
  transformIndexHtml: {
    order: 'post',
    handler: (html) =>
      html.replace('<!--HEAD-->', HEAD).replace('<!--LANDING-->', readFileSync(resolve(WEB, 'landing.html'), 'utf8').replace('<!--CHANGELOG-->', changelog()))
  }
}

export default defineConfig({
  root: resolve('src/web'),
  base: './',
  resolve: { alias: { '@shared': resolve('src/shared'), '@renderer': resolve('src/renderer/src') } },
  plugins: [react(), landing],
  // the worker and the editor's page are not Vite's: each goes by a hash of its files, so that no browser runs a stale copy
  define: {
    __WORKER_URL__: JSON.stringify(`worker.js?v=${version(resolve(WEB, 'worker.js'))}`),
    __EDITOR_URL__: JSON.stringify(`editor.html?embed&v=${version(resolve(ROOT, 'ui/index.html'), resolve(WEB, 'editor.js'))}`)
  },
  build: { outDir: resolve(ROOT, 'dist-web'), emptyOutDir: false, assetsDir: 'app', target: 'es2022' }
})
