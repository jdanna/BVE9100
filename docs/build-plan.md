# Plan: one build structure for BVE9100 and MAXINE Studio

Status: done on 2026-12-15, except optional step 6. See "Progress" at the end.

This plan covers two repos. Run it from this repo (`~/github/BVE9100`).
The other repo is `~/github/MaxineStudio`. Read its `CLAUDE.md` before you change it.
Keep all work on `main` in both repos, unless the user asks for a branch.

## Goal

Give both desktop apps the same build commands, stages and outputs, so one person can maintain both.
Do not force the same folder layout. BVE keeps its Electron app in `desktop/`. MAXINE keeps its app at the repo root.

## Current state

| | MAXINE Studio | BVE9100 |
|---|---|---|
| Where packages build | Local only. A Mac builds all three platforms (`npm run release`, `scripts/release.mjs`). | GitHub Actions (`.github/workflows/package.yml`), one native runner per OS, on `workflow_dispatch` or a push to `package/**`. `npm run package:app` builds for the host. |
| Packager | electron-builder, `electron-builder.yml`: DMG, NSIS, AppImage. `build/afterPackHook.js` adds `--no-sandbox` for the AppImage. | `@electron/packager` plus hand-written code in `scripts/package-app.mjs`: DMG, zip, deb, tar.gz |
| App location | Repo root | `desktop/`, with its own `package.json`. The version is in two places (root and `desktop/`). |
| Emulator build | MAME overlay (`emulator/build.sh`). Mac native. Linux in Docker on Ubuntu 22.04 (`emulator/Dockerfile.linux`). Windows cross-compiled with mingw in Docker (`emulator/Dockerfile.windows`). `scripts/vendor-emulator.mjs` drives it. | CMake + Musashi, native on each runner. Windows uses MSYS2 UCRT64. |
| Extra runtime | python-build-standalone + vendored packages (`download-python.mjs`, `vendor-python-packages.mjs`) | None |
| ffmpeg | `emulator/build-ffmpeg.sh`: n7.1.5, `ffmpeg` only, ProRes only, LGPL only. `vendor-emulator.mjs` refuses a GPL build. | `scripts/build-ffmpeg.sh`: n9.1, `ffmpeg` + `ffprobe`. GPL on Linux and Windows (x264). VideoToolbox on Mac. |
| Mac signing | None (`identity: null`) | Ad-hoc `codesign`. `CODESIGN_IDENTITY` for a Developer ID. |
| Test after packaging | None | `scripts/headless/app-smoke.mjs` starts each package and takes a screenshot |
| Output | `dist/releases/<version>/` + `manifest.json` | `desktop/dist/`, kept as CI artifacts |
| Web | `scripts/build-web.mjs` → `dist-web/` → Cloudflare Pages | Same shape |

## Facts to keep

- MAXINE Studio is a public repo. Its builds are unsigned.
- MAXINE must never ship GPL code. Never add `--enable-gpl` to its ffmpeg build.
- No part of MAXINE has run on real Windows yet: the app, keys, UAC, TAP, the firewall rule or the installer.
- On Linux with Wine 11 Staging, electron-builder's NSIS step hangs. `--win --dir` works.
- MAXINE's Windows emulator uses the SDL OSD, statically linked, with fixes in `emulator/patches/windows/`. Upstream MAME CI does not build that combination.
- MAXINE's Linux emulator needs glibc 2.35 or newer. `collect-libs.sh` bundles SDL and similar libraries, but not glibc or the GL stack.
- `emulator/roms/maxine-v11.01.chd` and `maxine-default.chd` are read-only. Never modify them.
- PROM dumps and a real unit's site ID must never go into either repo.

## Decisions

1. **GitHub Actions builds release packages in both repos. Local builds are for the host OS only.**
   - Use one matrix: `macos-15`, `ubuntu-22.04`, `windows-2022`.
   - Trigger on `workflow_dispatch` and on a pushed `v*` tag. Upload the packages as artifacts, or as a draft GitHub Release.
   - The `ubuntu-22.04` runner gives glibc 2.35 natively, so CI needs no Docker for Linux.
   - MAXINE Windows: keep the proven mingw cross-compile in Docker on the Ubuntu runner. Upload `maxine.exe` and `ffmpeg.exe` as an artifact. A `windows-2022` job downloads them, runs electron-builder natively and smoke-tests the result. This gives the first real-Windows run and avoids the Wine NSIS hang.
   - Cache MAME's object tree. Key the cache on the MAME commit, `emulator/patches/` and `BUILD_KEY` from `build.sh`.

2. **Both repos use electron-builder.** Use the same targets in both: DMG arm64, NSIS x64, AppImage x64 and deb x64.
   - Ad-hoc sign MAXINE on the Mac as BVE does. Check whether electron-builder 26 accepts `mac.identity: "-"`. If it does not, move BVE's `codesign` step into an `afterSign` hook.
   - The deb gets a setuid `chrome-sandbox`. The AppImage cannot, so keep the `--no-sandbox` wrapper for it.

3. **Both repos use the same npm script names.** CI calls only these scripts, so CI and local builds run the same code.

   | Script | Does |
   |---|---|
   | `build:emulator` | Builds the native emulator for this OS |
   | `build:ffmpeg` | Builds ffmpeg into one standard output folder |
   | `vendor` | Puts the files for packaging into `resources/<platform>-<arch>/` (MAXINE also adds Python here) |
   | `package` | Runs electron-builder for this OS, into `dist/` (`desktop/dist/` in BVE) |
   | `test:package` | Runs `app-smoke.mjs` on the package |
   | `build:web`, `deploy:web` | As now |

   Keep one version source per repo. In BVE, that is `desktop/package.json`. Remove `version` from the root `package.json`.

4. **The two `build-ffmpeg.sh` scripts use one layout with a licence setting.** Use the same pinned-commit pattern, build-key file and output folder in both. The licence rules differ on purpose: MAXINE stays LGPL-only and keeps its GPL refusal, and BVE keeps x264.

5. **Copy shared scripts. Do not make a shared package.** Use the same file name in both repos for `app-smoke.mjs`, the workflow and `build-ffmpeg.sh`. Give each a header comment that names its twin in the other repo.

## Steps

1. MAXINE: add `scripts/headless/app-smoke.mjs`, adapted from BVE's. `scripts/headless/driver.mjs` already has `launch({ binary })`.
2. MAXINE: add the npm script names from decision 3. Keep `predist:*`, `dist:*` and `release` working until step 4 is done.
3. MAXINE: add `.github/workflows/package.yml` with the MAME cache. Run it once and record the cold and warm build times here.
4. BVE: move from `@electron/packager` to electron-builder. Add the script names. Update the package paths in `package.yml` and `app-smoke.mjs` (the deb install path is now `/opt/BVE-9100/bve-9100`).
5. Both: make the two `build-ffmpeg.sh` scripts the same layout (decision 4).
6. Optional: remove MAXINE's Mac cross-build (Docker Linux build from a Mac, Wine). Keep it if the user wants an offline fallback. Ask first.
7. Update `CLAUDE.md` in MaxineStudio and `docs/development.md` here, so they describe the new build.

## Open risks

- A cold MAME build on a 4-core runner can be slow. Measure it in step 3 before you depend on it.
- MAME's object tree for three platforms can be large compared with the repo's Actions cache limit.
- The ad-hoc signing method under electron-builder is not confirmed (decision 2).

## Other changes

- BVE: a DeckLink output in the desktop app, modelled on MAXINE's, on the branch `decklink-output` (not on `main`).

## Progress

- Steps 1-3 (MAXINE), done 2026-12-15, 8 commits on MaxineStudio `main` (not pushed; CI ran on `package/build-unify`).
  `app-smoke.mjs`, the npm scripts, `package.yml` with a MAME cache, and a deb. CI passed on Mac, Linux and real Windows,
  the first real-Windows run of MAXINE: silent NSIS install, Python font conversion, emulator boot, NVRAM save, uninstall.
  Times per job, cold / warm:

  | Job | Cold | Warm |
  |---|---|---|
  | mac (macos-15) | 17 min (MAME 13 min) | 3-4 min |
  | linux (ubuntu-22.04, native) | 30 min (MAME 24 min) | 5-6 min |
  | windows-emulator (mingw in Docker on ubuntu-22.04) | 29 min | 2 min |
  | windows (windows-2022: electron-builder, install, test) | 4 min | 4 min |
  | deb-on-ubuntu-24 | - | 2 min |

  The three MAME caches take about 1.6 GB compressed (about 2 GB each uncompressed), well under the 10 GB limit. A warm
  run still compiles the driver's own files and links MAME. Open risks 1 and 2 are closed by these numbers.
- Step 4 (BVE), done 2026-12-15: electron-builder (`desktop/electron-builder.config.cjs`), the npm scripts from decision 3,
  `package.yml` on them. CI passed on all three systems (run 49653818622): Linux 6 min, Mac 2 min, Windows 4 min with
  ffmpeg cached; about 10, 7 and 16 min with a cold ffmpeg. Found on the way:
  - electron-builder 26 accepts `mac.identity: "-"` and signs ad hoc (decision 2). Use `hardenedRuntime: false` with it.
  - The AppImage target uses the legacy runtime by default, which needs libfuse2. `toolsets.appimage: "1.0.3"` gives the
    static runtime.
  - The deb needs `homepage` in `package.json` and `linux.maintainer`.
  - The Linux wrapper renames the program to `<name>-bin`. electron-builder's AppArmor profile names the wrapper, so the
    deb needs its own profile for `<name>-bin`.
  - NSIS names the per-user folder after the npm package name, so BVE's is now `bve-9100`. The installer removes
    1.3.2 and older, which had a hand-written installer.
- Step 5, done in both: MAXINE's `scripts/build-ffmpeg.sh` (moved from `emulator/`) stays LGPL and refuses `--enable-gpl`. BVE's `scripts/build-ffmpeg.sh` in the shared layout, into `build-ffmpeg/<platform>-<arch>/`.
- Step 6: not done. The Mac cross-build in MAXINE stays as an offline fallback, until the user decides.
- Step 7, done: `docs/development.md`, "Packages", here, and MaxineStudio's `CLAUDE.md`.
- Both workflows also start the deb on Ubuntu 24.04 with `kernel.apparmor_restrict_unprivileged_userns=1`, as on a
  desktop install, to check the AppArmor profile.
