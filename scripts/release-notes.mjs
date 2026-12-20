#!/usr/bin/env node
// Writes the text of a release's page to stdout: the downloads, the first start, the version's section of web/CHANGELOG.md
// as "New", the ffmpeg note and a link to the full changes. The release job of .github/workflows/package.yml uses it, and
// its version job runs it first, so a version with no changelog section stops before the builds.
//   node scripts/release-notes.mjs VERSION [PREVIOUS_TAG] [OWNER/REPO]
// Without PREVIOUS_TAG or OWNER/REPO, there is no link to the full changes.
import { readFileSync } from 'fs'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const [version, previous, repo] = process.argv.slice(2)
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  console.error('usage: node scripts/release-notes.mjs VERSION [PREVIOUS_TAG] [OWNER/REPO]')
  process.exit(2)
}

// The lines under "## VERSION", up to the next heading
const lines = readFileSync(resolve(ROOT, 'web/CHANGELOG.md'), 'utf8').split('\n')
const start = lines.findIndex((line) => line.trim() === `## ${version}`)
if (start < 0) {
  console.error(`web/CHANGELOG.md has no "## ${version}" section: add one before the release`)
  process.exit(1)
}
const end = lines.findIndex((line, i) => i > start && /^#{1,2}\s/.test(line))
const changes = lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim()
if (!changes) {
  console.error(`The "## ${version}" section of web/CHANGELOG.md is empty`)
  process.exit(1)
}

const ffmpeg = /^FFMPEG_TAG=n(\S+)/m.exec(readFileSync(resolve(ROOT, 'scripts/build-ffmpeg.sh'), 'utf8'))?.[1] ?? ''
const file = (target) => `BVE-9100-${version}-${target}`

const notes = `One download for each system: an installer for Windows, a disk image for the Mac, and an AppImage or a .deb for Linux.

## Download

| | |
|---|---|
| Mac (Apple Silicon, macOS 13 or later) | \`${file('mac-arm64.dmg')}\` |
| Windows (64-bit) | \`${file('windows-x64-setup.exe')}\`: installs for you only, without an administrator |
| Linux (64-bit, Ubuntu 22.04, Debian 12, Fedora 36 or later) | \`${file('linux-x64.AppImage')}\`: make it executable, then open it |
| Linux (Ubuntu, Debian) | \`${file('linux-x64.deb')}\`: \`sudo apt install ./${file('linux-x64.deb')}\` |

The apps are not signed by Apple or Microsoft, so the first start needs your permission:
- **Mac:** try to open the app, then System Settings > Privacy & Security > Open Anyway.
- **Windows:** More info > Run anyway.

## New

${changes}

## ffmpeg

The apps contain ffmpeg${ffmpeg ? ` ${ffmpeg}` : ''} as a separate program: under the LGPL on the Mac, and with x264 under the GPL on Windows and Linux. They are built from unchanged sources by \`scripts/build-ffmpeg.sh\` in this repository, which names the exact versions.
${previous && repo ? `\n**Full Changelog**: https://github.com/${repo}/compare/${previous}...v${version}\n` : ''}`

process.stdout.write(notes)
