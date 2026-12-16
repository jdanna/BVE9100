# Development notes

Technical background for the BVE-9100 emulator. The user guide is `docs/manual.md`.

No hardware, schematics or ROM dump were available: the machine model was reconstructed by decompiling
the firmware with Ghidra (the kernel ships with a full symbol table) and from Sony documentation found
online. See `docs/hardware.md` for the reconstructed memory map and `docs/firmware.md` for the file formats.

## Status

* Boots `RMS.SYS` -> SRMS kernel -> `STRTUP.SYS` ("Kernel ( SRMS V2.32 ) Started", module list) -> STRAPL
  application switcher (large-font "BVE-9100 MULTITASK OPERATING SYSTEM" title and logo) -> the editing
  application comes up with its **edit page** (recorder R, players P1-P4, AX1/AX2, BLK, edit number, CUT) after
  about 2 minutes of emulated time (a few seconds of wall time).
* Emulated: 68030 + PMMU (Musashi, patched for TT0/TT1), DRAM/SRAM, 2 x 8254, 2 x 8259A, 8251 console,
  custom DMA controller, WD177x-style FDC with raw 1.44 MB images, RTC, EEPROM, LEDs/DIP switches,
  DSC-63 text VRAM + keyboard/printer mailboxes, SPF board (field interrupt, GPI timers), SIO-4 RS-232
  mailboxes, WD33C93 SCSI stub (no HDD).
* Emulated as stand-ins: IF-508 network board presence (required by this software edition), WD33C93 with no
  disk attached. The terminal view decodes the double-width title and shows other graphics cells as `#`/`%`.
* The kernel's idle loop is skipped: while the CPU sits in `__sysstp`'s NOP loop the devices are ticked straight to
  the next interrupt (`--no-idle-skip` runs it for real). This makes the boot about twice as fast in wall time
  without changing emulated time.
* Keyboard: wire codes reach the application and act on the edit page (player select keys verified);
  `keymap.txt` maps host keys to wire codes (full table: `docs/keyboard-codes.md`). `--tty` gives a live terminal
  view with keyboard input. The application's key-assignment table is loaded with the factory defaults by the
  emulator (`--no-keyassign` to disable), as a fresh machine's INIT MENU would.
* RS-422 interface boards with virtual VTRs and a switcher (`src/devices/rs422.cpp`, `idc_peers.cpp`,
  protocol in `docs/rs422-idc.md`): timecode, transport, GO TO, jog/shuttle, PREVIEW and recorded edits work;
  the switcher takes live crosspoints and runs each edit's timed cuts, mixes and wipes. The SWMEM
  and MXMEM menus are our own (`tools/mkdlg.py`), and their events run in previews and edits.
* Not yet: the DSC-63 character-generator ROM (the browser UI draws the text fonts and the boot title with system
  fonts, and the SONY wallpaper and BVE-9100 wordmark from vector outlines made by `tools/gen_cg.py`, see
  `docs/hardware.md`), hard disk.

## Build and command-line runs

```sh
brew install lhasa cmake          # lha is needed to unpack the Sony installer files
./tools/unpack_ref.sh             # unzips ref/*.ZIP into work/, builds work/sys1.img + work/sys2.img, raw modules in work/raw
cmake -B build && cmake --build build -j
./build/bve9100 --boot work/raw/rms.abs --disk-a work/sys1.img --disk-b work/sys2.img --cycles 2600000000
# browser front-end: live screen with proper fonts and a clickable BKE-9400A keyboard
./run_ui.sh                      # boots in turbo mode (~10 s), then runs in real time at http://127.0.0.1:8090/
# terminal front-end (live screen, keys from the terminal, Ctrl-] quits):
./build/bve9100 --boot work/raw/rms.abs --disk-a work/sys1.img --disk-b work/sys2.img --sram work/sram.bin --tty
```

The browser page (`ui/index.html`, served by the emulator's built-in HTTP server) polls `/screen` ten times a
second, draws the 80x29 display with text, line-drawing and double-width fonts, and shows the BKE-9400A keyboard
transcribed from the photos in `ref/`: click a key (or type on your keyboard) to send its wire code. Buttons in the top bar
pick its layout: Full, Mini (five rows, without digits and letters) or BBC (the dedicated layout, transcribed from a
photo); SHIFT/CTRL arm the next key (each key/modifier combination has its own wire code, taken from the factory key-assignment
table - hover a key to see them); the raw-bytes field sends anything.

The emulated system writes to the floppy images, so keep the generated `work/sys*.img` as masters and copy them
for each run if you want a clean boot.

The run stops after the given number of 20 MHz cycles (75 s emulated here, a few seconds of wall time)
and prints the DSC-63 text screen. Useful options: `-vv` device log, `--profile` PC histogram with
kernel symbol names (`--syms work/raw/rmsbdy.abs`), `--tp HEX` tracepoints, `--trace-from HEX`,
`--screen 500` to redraw the screen every 500 ms of emulated time, `--vram-dump FILE`.

## Running it in the browser

`npm start` rebuilds if the source changed, then runs `./run_ui.sh`. `PORT=9000 npm start` picks another port, and `npm start --
--no-swmem` passes any emulator option through. The machine (setup, device assignment, EDL) is kept in `work/run/sram.bin` when
you stop it with Ctrl-C. Delete that file to start from a new machine (`web/defaults/sram.bin`), the same as in the desktop app
and the web version.

GPI options and control over HTTP are in `docs/manual.md`.

## Web version

The web version is the desktop app's interface in the browser. The emulator builds to WebAssembly and runs in a worker.
The whole site is static. Each browser keeps its own machine, settings, record tape and chosen files. Building it needs
Node, the desktop app's packages and [Emscripten](https://emscripten.org/) in `~/emsdk`:

```sh
git clone --depth 1 https://github.com/emscripten-core/emsdk.git ~/emsdk
(cd ~/emsdk && ./emsdk install latest && ./emsdk activate latest)
(cd desktop && npm ci)

npm run snapshot:web   # default machine: sampled from the emulator running on port 8090
npm run build:web      # builds dist-web/ (BVE_SKIP_EMULATOR=1 reuses the last emulator build)
npm run preview:web    # serves it at http://127.0.0.1:8091/
npm run test:web       # boots it in headless Chrome and checks it
npm run deploy:web     # builds and publishes to Cloudflare Pages (npx wrangler login first)
```

The Pages project is `bve9100-emulator`. The landing page is `web/landing.html`, styled by `web/web.css`, and its changelog
is `web/CHANGELOG.md`.

### How it is made

`scripts/build-web.mjs` puts these into `dist-web/`:

| File | From | What it is |
|---|---|---|
| `index.html`, `app/` | `desktop/src/web/`, `desktop/vite.web.config.ts` | the landing page, then the interface (Vite) |
| `editor.html` | `ui/index.html` with `web/editor.js` | the editor's page (display and keyboard) for the interface's frame |
| `worker.js` | `web/worker.js` | runs the emulator |
| `emulator/` | `build-web/`, `web/defaults/` | `bve9100.js` and `.wasm`, the default machine, `manifest.json` |

The interface is `desktop/src/renderer/src`, the same code as on the desktop. It uses only `Platform`
(`desktop/src/shared/types.ts`). `desktop/src/web/platform.ts` implements it in the page, and `install.ts` puts it at
`window.bve` before the interface loads, as the preload script does. `main.tsx` loads the interface only after
**Launch in browser**: the landing page comes up at once, and the sound starts after a click, as browsers want.

* **Emulator** (`emulator.ts`): it starts, stops and resets `web/worker.js`, and reads the decks 30 times a second, as
  `src/main/emulator.ts` does. The worker answers the emulator API by messages: `req` for one request, `poll` for
  `/status` and `/devices` at one moment, with `Date.now()` of the reading. The worker paces the machine itself, so
  `poll` sets `realtime` when the fast-forward ends. Its boot progress and its speed go to `EmulatorState.note`, which
  the top bar shows. What the emulator prints goes to the log. Reset to defaults asks with `confirm()`, then the worker
  empties the saved machine and a new worker starts from the defaults.
* **Editor's page**: `editorUrl` is `editor.html?embed`, on the same origin. `web/editor.js` sends the page's `fetch()`
  calls to the API to `window.parent.bveRequest`, which the worker answers. It also gives Ctrl keys (Cmd on a Mac) to
  `window.parent.bveShortcut`, so that the shortcuts of the desktop's menu work while the editor has the keyboard.
  Opened on its own, `editor.html` goes to the main page.
* **Media** (`media.ts`, `probe.ts`): files come from a file dialog or a drop, and play from object URLs. A file's key is
  `name|size|date`, so the same file chosen again is the same tape. With the File System Access API (Chrome, Edge),
  the file's handle goes into IndexedDB (`bve9100-app`, store `media`), and the file opens again after a reload. When
  the browser wants permission first, or has no handle, a bar at the bottom lists the files that are waited for, with
  **Allow access** and **Find files…**. A file found there, or loaded or dropped again, plays at once. A path from a
  desktop project matches a file of the same name. `probe.ts` reads what ffprobe gives the desktop: the picture
  (size, pixel shape, scan, frame rate) and the channels of each audio stream, from MP4 and QuickTime boxes, the
  WebM/Matroska Tracks element and WAV. For other files the video element gives the size, and a short silent play
  with `requestVideoFrameCallback` measures the frame rate. The browser plays only the first audio stream, so its
  channels are the tracks. There is no ffmpeg, so there are no preview copies: `makePreview` gives a sound-only file a
  second address, and for a picture the browser cannot show it says why (ProRes, DV, MPEG-2 and the like), so the
  player shows that. An interlaced file that is not NTSC plays as frames: the desktop makes a picture of each field
  for it.
* **Settings** are in `localStorage` (`bve9100-settings`). The record tape is in IndexedDB (`bve9100-app`, store
  `app`), kept a moment after each change and when the page goes away. The machine is in IndexedDB (`bve9100`, store
  `files`), as the worker keeps it.
* **Projects** (`projects.ts`) are the desktop's `.bveproj` files. With the File System Access API, Save writes the same
  file again; otherwise each save is a download, and Open takes a file from a file dialog.
* `Platform.menuBar` is false: the top bar has a **File** menu for the commands of the desktop's File and Tape menus.
  The shortcuts are the desktop's. A browser keeps some of them (Ctrl+1 to Ctrl+8 go to its tabs).
* On a phone (a touch screen under 600 px), the interface starts with the display and keyboard only, and its top bar
  scrolls sideways. The editor's page has its own phone layout, as before.

Left out, because a browser has no equivalent: the floppy folder and the DeckLink output (`Platform.floppy` and
`Platform.decklink` are missing, so their buttons are not there) and the MAXINE!'s live key (`keyStream` is empty, so
there is no AX1 picture, no P3 / AX1 choice and no KEY ON). Export is left out too (`exportTape` is missing, so its
button and menu item are not there). An exact export needs each source's frames decoded in step with the tape map,
which in a browser means a WebCodecs demuxer and decoder for each container, and the audio of every file. That is a
large piece of work for a later version.

The web version replaces the earlier editor-only page (`web/web.js`). The interface shows what that page showed when
only Display and Keyboard are on, and a phone starts that way. Its phone layout is in the editor's page, so it stays.

`npm run test:web` (`scripts/headless/web-boot.mjs`) checks the landing page, the boot and its speed, the editor's
page in the frame, the save to IndexedDB, a video dropped on P1 (`scripts/headless/media/clip.mp4`) that plays with its
deck and is heard on the mixer's meters, the switcher and the mixer, Stop, and a second visit from the saved machine.
`desktop/test/probe.test.ts` (`npm test` in `desktop/`) checks `probe.ts`.

## Layout

```
src/            emulator (bus, machine, CPU glue, devices/, httpd for the browser UI, tty front-end)
ui/             browser front-end (screen renderer + on-screen keyboard)
vendor/musashi  68k core (MIT), m68kmmu.h/m68kcpu.h patched for 68030 transparent translation
tools/          absfile.py (.abs parser/extractor), mkfat12.py (disk image builder), unpack_ref.sh
analysis/       Ghidra headless scripts, decompiled C of kernel/boot/startup/diag (gzip), symbol tables, I/O maps
docs/           hardware.md (memory map), firmware.md, research/ (brochure, user's guide OCR, protocol PDFs)
ref/            original Sony installer archives (input)
work/           generated, ignored by git
```

## Re-running the decompilation

With Ghidra installed at `$GHIDRA_HOME` (default `~/ghidra`): `analysis/ghidra/batch_ghidra.sh` writes
`work/ghidra/out/<module>.{c,asm,funcs}`. The checked-in `analysis/decomp/*.c.gz` are those outputs.

## Virtual VTRs and switcher

The emulator fits RS-422 interface boards with virtual devices: VTRs on ports A-D and a video switcher on
port E (`--device P=KIND[:TYPE]` to change, `--no-devices` to remove). Assign them once in the editor:
INIT, F3 (ASSIGN), F7, F4 (DFLT ALL), YES; this puts R on A and P1-P3 on B-D and is kept in SRAM. The reel
lines then show timecode and transport state; PLAY, STOP, STILL, FF, REW, JOG/SHTL and GO TO (select deck,
type timecode, SET IN, GO TO) work. PREVIEW, CTRL+REC (single edit) and AUTO REC run complete edits: the decks cue, roll in sync, the recorder punches in and out, and ALL STOP aborts. The search dial in the UI can be dragged (or scrolled) for JOG, SHTL and DMC. `GET /devices`
shows device state and `POST /devices/<port>` (body `play`, `stop`, `cue <frame>`, ...) drives a device from
outside. `GET /edits` (`src/edit_log.cpp`) is the as-run log: for each recording, the tape frames and tracks, the
switcher's and the audio mixer's takes, the mixer's faders, mutes and patches, and where every deck was, exact to the frame (`npm run test:edits` checks it); `desktop/` builds on
it. Protocol notes: `docs/rs422-idc.md`.

SWMEM: the switcher keeps its panel in a register at the first STOR ED of an edit's events and puts it back before they
run (`docs/rs422-idc.md`, "Event 0, the panel"). `npm run test:swmem` (`scripts/headless/swmem.mjs`) stores KEY CUT, KEY CUT
and CUT events of M/E 1 through the editor's keys and checks the switcher frame by frame in a preview, and the takes and the
key in the recordings of CTRL+REC and AUTO REC.

Tape ends: `limits <first> <last>` gives a virtual VTR two ends, as frame counts (`limits off` takes them away). The deck
treats them as the ends of a real tape. A cue (GO TO, CUE UP `22 05`, the pre-roll cue `22 14`, an AUTO REC cue `40 30`) or
`goto` beyond an end lands on it. Play, FF, REW and variable speed stop there (STOP); shuttle and jog stay in their mode
with the speed at 0, so that the dial brings the deck back. A deck that rolls in an edit holds at the end in STILL, and the
edit timeline goes on (`beyond_`): the edit, its AUTO REC pass and the sequencer's phases end as they would without the end.
A pre-roll that would start before the first end is shorter: the deck parks on the end, reports its later place on the
edit timeline (`60 03`), and the IDC rolls it when the timeline gets there, so that it is at its in point on time. The
research gives no tape-end status for the IDC, so the deck reports the transport code (STOP, STILL, SHTL) only.
`/devices` has `limits` (`[first, last]` or null) and `end` (`"first"`, `"last"` or null) for each deck.
`npm run test:limits` (`scripts/headless/deck-limits.mjs`) checks them through HTTP and the editor's keys, with an edit on
each end.

## Desktop app

`desktop/` (Electron, React) is the video editor around the emulator. `npm run app` runs it from the source (see Packages
below for the packages), `npm run test:autorec` runs a six-edit list with AUTO REC in a minute, `npm run test:app` checks the tape and the export, `npm run test:edits` the log they rest on.

* `src/main/emulator.ts` runs the emulator and polls `/devices` 30 times a second; the emulator's own page (`/?embed`) is
  the display and keyboard. It has no top bar there: the app's has those controls and works them with messages.
* `src/shared/frame.ts` is the one frame standard: NTSC 720x486, 30000/1001, interlaced, lower field first, 10:11 pixels. Every
  monitor, the program, the tape, the MAXINE! key, the DeckLink output and the export use it. `conform(picture, fit)` gives
  the crop of a source and its place in the frame, from the source's size and pixel shape (ffprobe, `Media.picture`):
  * A square-pixel source keeps its true shape on the 10:11 raster. 1920x1080 letterboxed is 720x368 on lines 60-427;
    centre cut takes the middle 1454 of its 1920 pixels (from pixel 234) and fills 720x486.
  * Within 2 % of 4:3, a source fills the frame. 640x480 goes to 720x486.
  * NTSC pictures go line for line: 720x486 as it is, 720x480 on lines 4-483. A file at that size that does not say its pixel
    shape, or says square pixels, counts as NTSC. 16:9 anamorphic NTSC goes by its shape.
  * Sizes and places are even, so that the fields and the colour samples stay in step.

  The fit is `Tape.fit`, chosen when a file is loaded on a deck (`Settings.centerCut` by deck, each player's Cut box; a
  change also applies to the file on that deck now). Recordings keep it in their media. Without it a file is letterboxed. `desktop/test/frame.test.ts` has the
  numbers.
* Fields: what is already in the frame goes in 1:1, with `imageSmoothingEnabled` off: the MAXINE! key, its captures, the bars,
  the tape and NTSC files. Each line stays a line of the same field. Cuts, dissolves, the key and fades work pixel by pixel,
  so they keep the fields too. Which picture of another source each field shows goes by the source's frame rate: see Frame
  rates below.
* Frame rates: `src/shared/rate.ts` gives each file a plan, from ffprobe's `r_frame_rate`, `avg_frame_rate` and field order
  (`ratePlan`, `planFor`). The lower field is the first, on the frame's odd lines from 0; the upper field is the second, on
  the even lines, half a frame later.

  | Source | Speed | Cadence | Slots a second |
  |---|---|---|---|
  | 29.97i NTSC (`isNtsc`) | 1 | `frame`: line for line, its own fields | 29.97 |
  | 29.97p | 1 | `frame`: both fields from one picture (PsF) | 29.97 |
  | 59.94p | 1 | `fields`: lower field picture 2n, upper 2n+1 | 59.94 |
  | 23.976p, 23.976 PsF | 1 | `pulldown`: 2:3, AA BB BC CD DD | 23.976 |
  | 24p | 1000/1001 | `pulldown` | 24 |
  | 30p | 1000/1001 | `frame` | 30 |
  | 60p | 1000/1001 | `fields` | 60 |
  | 25p, 50i, 50p | 1 | `pal`: field F shows field floor(F × 1001 / 1200) of 50 | 50 |
  | 29.97i, 30i not NTSC | 1 or 1000/1001 | `fields`, after yadif (`split`) | 59.94 or 60 |
  | other rates, VFR | 1 | `nearest`: by time | 59.94 |

  * A file is read as "slots": a steady stream at its plan's rate, where each slot shows the last picture that begins before
    the slot's middle (`pictureFor`). Field F of a file (F = floor(2q), q its position in tape frames from its first picture)
    shows slot `slotOf(plan, F)`. `slotsAt(plan, mid, speed)` gives the slots of a frame's two fields from the file's position
    in the middle of the frame. Both fields of a still (speed 0) show the same picture, and so do those of `frame` plans at any
    speed.
  * Speed: 24, 30 and 60 play 1000/1001 slow, as a telecine's pull-down does, and become 23.976, 29.97 and 59.94. Their file
    time is tape time × 1000/1001 (`fileSeconds`), and their length on the tape is 0.1 % longer (`tapeFrames`): 10 s of 24p
    is 300 frames. The sound slows as much, and its pitch drops as much.
  * PAL: no ratio of whole frames fits. The source counts as 50 fields a second: a 25p picture gives two fields of one moment,
    50i its own fields in order, 50p a field for each picture. Of each 1200 output fields, 199 show the source field before
    again, 6 or 7 fields apart. A field shown again in the other field of the frame needs to sit half a line higher or lower.
    The source is progressive (25p, 50p) or is made so first (50i: yadif, a picture for each field), and its picture is
    scaled to the frame whole, so each field's lines are taken from a full picture at their own height. Smooth motion
    (minterpolate) was left out: it is slow and makes its own faults.
  * Truly interlaced sources that are not NTSC (1080i, 50i) are `split`: yadif (`mode=send_field`) makes a picture of each
    field, at twice the frame rate. 23.976 and 24 stored as fields are PsF and stay whole.
  * Variable frame rate (`avg_frame_rate` more than 0.05 % from `r_frame_rate`, as from phones) and other rates go by the
    timestamps: each field shows the picture of its moment.
  * `test/rate.test.ts` checks the plans and the exact cadences; `test/export.test.ts` checks the fields that each kind of
    source gives in the export.
* `src/renderer/src/Players.tsx`, `follow.ts`: a video element per deck that keeps to the deck's position. Each player with
  a file sends its deck `limits`: from 300 frames (10 s) before `Tape.start` to 300 frames after `Tape.start` + the length in
  tape frames (`tapeFrames()`), and `limits off` without a file. It sends them again when the tape, its start or its
  length changes and after the emulator starts. The recorder has none.
  A seek leaves the video with no picture (readyState 1) until the new frame is decoded, so the monitors, the program and
  the tape draw it through `drawLatest()` (`frameCanvas.ts`), which keeps its last picture: a fast scrub does not flash black. The monitor draws it
  through `conform()` on a canvas of the frame (`frameCanvas.ts`). Formats Chromium cannot play get a preview copy
  (`src/main/media.ts`); NTSC files and keys keep their lines and fields there. A copy keeps its file's own pictures and
  times (its plan's rate; 59.94 for faster files), and a `split` file always gets one, with a picture for each field, as the
  browser shows interlaced files as whole frames.
* The plan in the renderer: the `Follower` plays a 24, 30 or 60 frame file at `playbackRate` × 1000/1001 and maps tape frames
  to its time by that. It eases a video that drifts by 3 % of its speed at most: `preservesPitch` is off, so the ear hears
  easing as pitch. It starts a video ahead by what a start takes (learnt at each start, 25 ms at first), so that the video
  need not catch up after it starts. `drawSource()` (`frameCanvas.ts`) draws a file of a `frame` plan as before (`drawLatest`). For the
  others, `fields.ts` keeps each picture that the video element shows (`requestVideoFrameCallback`, with its `mediaTime`),
  drawn into the frame by `conform()`, eight at a time. A frame is put together from the two pictures that `slotsAt` gives
  its fields: the first drawn whole, then the second through a mask of the upper field's lines (`destination-in`), on a
  canvas kept while the two do not change. Nothing is read back from the GPU.
  * The frame is chosen by the deck's position, not by the picture the video shows: at tape position t, the frame of tape
    frame floor(t + 0.5) (the pictures run half a frame ahead, `SHOW_LEAD`), with the file's position in its middle
    (`midFrame`), as the export takes it. So the monitors, the program, the DeckLink output and the export agree. The tape
    player takes each layer's position the same way.
  * The upper field's picture is half a frame after the lower field's, and a picture comes up to a screen refresh after its
    time. So such a file plays `FIELD_LEAD` (2 frames) further ahead, and its sound goes through a `DelayNode` of as much
    (`sound.delay`), so that it stays with its picture. A still shows the picture that both fields of the still have.
  * A picture that Chromium does not show (a busy main thread, or 50 pictures a second on a 60 Hz screen, where
    `requestVideoFrameCallback` can miss one) is not kept: the field then takes the kept picture before it.
  * Measured in the app under Xvfb (software drawing, 2026-12-15), playing P1 to the program and the DeckLink dump device: of
    the frames dumped while playing, 59.94p 237 of 262 had both fields as the rule gives them, 23.976p 266 of 267, 24p 244 of
    245, 59.94p played back from the record tape 241 of 263, 50p 300 of 358. The others were the first frame after the start,
    or had one field from the picture before. (The still after the stop shows one picture in both fields, as a still does.)
    A 50i file's preview copy (50p) fared worst, 177 of 451: Chromium showed only about 5 of each 6 of its pictures to
    `requestVideoFrameCallback` there. The clicks of the test clips came 3 ms after their pictures (59.94p, 23.976p,
    24p 0.1 % slow; 2 ms in the earlier measurement below). Keeping a picture took about 3 ms of the main thread, and putting a
    frame together about 3 ms. The page's main thread was busy 92 % of the time with 59.94p, 67 % with 23.976p, and 87 % with
    a 29.97p file drawn the old way; on a computer that draws with its GPU, these draws cost little.
* `src/renderer/src/recordTape.ts` takes finished recordings from `GET /edits`, with the media that was loaded at the
  time. Nothing else writes to the tape.
* `src/shared/tape.ts` works out what is on the tape at any moment: later recordings cover earlier ones on their tracks
  only, and the recorder's own crosspoint (R) is the tape as it was before. Playback (`tapePlayer.ts`) and export
  (`src/main/exporter.ts`) both use it, with the levels from `src/shared/mix.ts`.
* `src/shared/timecode.ts`: positions are frames everywhere; `RecordTape.df` says whether they are drop-frame timecode's.
  `recordTape.ts` gives the recorder the tape's kind (`df 1`).
* `src/shared/bars.ts` is AX2's picture and tone, drawn by the monitors (`barsPicture.ts`, `sound.ts`) and the export. On the tape it
  is a layer like any other, with a key of its own in place of a file.
* `src/renderer/src/Viewers.tsx` shows the monitors in the main window or, through a portal, in one of their own, in a grid
  or one at a time. `SwitcherPanel.tsx`, after Sony's DVS-2000, and `MixerPanel.tsx` are under them.
  Each monitor's picture box always has the frame's shape, 400:297 (about 4:3). A divider between the editor and the column
  sets the column's width (`Settings.sideWidth`). Double-click it to go back to `sideWidth()` in `App.tsx`: what the display
  and keyboard leave when they fill the window's height. The editor's page is never wider than that (`editorWidth()`), and
  the stage pads the rest with black, so the keyboard does not grow and squeeze the display. The divider goes no further
  left than `widestColumn()`: past that the monitors are as large as the column's height allows, and only the padding grows.
* The viewers have three layouts: 1, 1×2 (the recorder, and right of it a source monitor: `viewers.pairSource`, or with `'auto'` the
  editor's selected source, from `EmulatorState.selected`)
  and 2×2. **Controls** off (`viewers.controls`) hides everything but the pictures (`data-bare`). `--pictures` follows the
  layout and the controls. `--pictures` is the height the
  column leaves for the pictures. A picture is no taller than its share of it, so it gets narrower, still 4:3, in the middle
  of its cell. In their own window, or with no display, the monitors fill their cells, and the 4:3 frame sits in the middle
  of each cell.
* `src/main/keyFeed.ts` reads MAXINE! Studio's live feed (`127.0.0.1:49101`: `GET /status`, `GET /video` with a 48-byte header
  and 720x486 BGRK per frame, premultiplied, lower field first), passes it to the window as `media://live/key` and captures it
  to lossless FFV1 while the recorder records. Its raster is the frame, so it goes over the program 1:1, field for field.
  `src/shared/key.ts` places the capture on the tape by its time stamps.
  Composite = fill + background x (1 - key). `BVE_KEY_PORT` sets another port.
* The export decodes the original files, mixes pictures (10-bit 4:2:2) and sound itself and encodes once. Its picture is the
  frame: each file goes in by `conform()` (ffmpeg crop, scale and pad), NTSC files and keys without yadif. A `PictureReader`
  gives a file's slots (`settb` to the slots' time base, then `fps` at their rate, so that the rounding is the same wherever
  a reader starts), and `weave()` puts the lines of two slots together where a frame's fields differ. The sound of a 24, 30
  or 60 frame file is resampled to 48048 a second and played at 48000 (`asetrate`): 0.1 % slow, to the sample. Colours are SMPTE
  170M. ProRes 422 HQ is coded as two fields, bottom first (`prores_ks -flags +ildct`, also on the Mac, as VideoToolbox's
  ProRes is progressive). ffprobe calls that `field_order=bt`, as it does for Apple's own NTSC ProRes (`fiel` 2, 14); each
  frame says `interlaced_frame=1`, `top_field_first=0`. H.264 has the same lines, marked progressive, because the Mac's
  encoder cannot code fields. `desktop/test/export.test.ts` checks every frame and sample of a tape made of numbered pictures,
  where 16:9, 4:3 and NTSC files go, and that the lines of NTSC files come out as they went in.
* `src/renderer/src/program.ts` composes what the recorder's monitor shows (PGM or Tape) on a 720x486 canvas, once for each
  screen refresh while anything wants it: the recorder while it is on screen, and the DeckLink output, which plays it while
  the recorder is hidden too. A monitor that is not on screen (another layout, a minimized window) does not draw
  (`onScreen()`, `frameCanvas.ts`). `drawLatest` draws a video again only when it shows a new picture or the screen
  refreshes, so a paused file costs nothing. The tape player draws its picture only when the program asks for it.
  Nothing reads the program's canvas back to main memory: on a GPU, that made each draw of a video into it a copy back
  from the GPU (see `docs/research/performance-audit.md`).
  `src/shared/monitor.ts` switches it by itself from the editor's state: Tape while the recorder records, PGM for the rest
  (a preview, a new source, the end of an edit after its post-roll) (E-E: the program on the tracks it records). Source and switcher changes during an edit, and for
  1.5 s after it, are the editor's own and do not count. It also chooses what the loudspeakers have.
* DeckLink output: `src/main/decklink.ts` runs `bve-decklink` (`src/decklink/bve_decklink.cpp`, built by CMake beside the
  emulator), which plays NTSC 525i59.94, 8-bit 4:2:2, by the Desktop Video SDK's scheduled playback. `decklinkFeed.ts` sends it
  `program.ts`'s canvas at 30000/1001 a second, as it is: line for line, so the fields stay as they are. NTSC
  plays the lower field first, as the frame has it. The GPU converts the canvas to UYVY (`uyvyReader.ts`, WebGL2) with the
  integer Rec. 601 studio-range formula of `convert()` in `bve-decklink` (Y 16-235, C 16-240), the same to the bit, and
  reads it back into a pixel buffer without a wait. Where WebGL2 fails, it sends RGBA from a copy of the canvas, and
  `bve-decklink` converts it. While the deck on the program plays, each of its frames goes once, in the screen frame after
  the deck passes the middle of the frame (`program.rollingFrame()`); else a clock of 30000/1001 takes the screen frames.
  Its stdin takes packets
  with a 16-byte header: `BVDY` UYVY frames, `BVDF` RGBA frames, `BVDA` sound and `BVDC` commands (`decklink list|<name>|off`).
  A frame's header has its age: the µs since the picture's moment (one screen refresh after it is drawn, as a player's
  picture is the one for the next refresh). It answers with `BVE_DECKLINK_*` lines,
  as MAXINE! Studio's emulator does with `MAXINE_DECKLINK_*`, whose device code it copies. Its `Picture` keeps up to 4
  pictures by their moments. It averages where the moments fall in the card's frames, and holds the pictures so that they
  become due in the middle of a card frame, and no sooner than nearly all of them came in lately. So a picture that comes a
  few ms early or late still goes in its own frame. The device shows the last one again when none is due. `BVE_DECKLINK_LIST=1` lists the devices and exits (the app uses it while the
  program is not running). `BVE_DECKLINK_DUMP=<file>` adds a device `dump` that writes the frames to a file
  (`ffplay -f rawvideo -pixel_format uyvy422 -video_size 720x486 -framerate 30000/1001 <file>`), and the sound to `<file>.pcm`
  (`ffplay -f s32le -ar 48000 -ch_layout 7.1 <file>.pcm`). `desktop/test/decklink.test.ts`
  checks the list, the dump, the colours, that the lines of the two fields arrive apart, and the sound. SDK headers: `vendor/decklink`. Tested without a card on Linux, and
  under Wine for the listing (2026-12-15). Real cards: the picture on Windows.
* DeckLink sound: 48 kHz, 8 channels of signed 32-bit samples, interleaved (`shared/decklink.ts`). 1-2: the loudspeakers'
  left and right (`sound.ts`'s `sides`), so the monitor keys A1-A4 and PGM or Tape count, but not the monitor volume.
* The loudspeakers play the channels whose monitor keys A1-A4 are lit on the editor. The emulator reads the lamps from
  the keyboard's 'L' command (`Dsc63::monitor_audio()`) and reports them in `/status` as `audio`, bits 0-3 for A1-A4.
  The value is -1 until the editor sends one: the firmware starts with A1 and A2 on, but lights no audio lamp before the
  first key press, so `monitorChannels()` in `shared/mix.ts` takes -1 as A1 and A2. `EmulatorState.monitor` carries the
  value to `sound.ts` and to the four dots on the mixer. The old 1/2 and 3/4 buttons (`MixerSettings.pairs`) are gone.
  3-6: A1-A4 after the faders, or the tape's four tracks, by the same choice as the loudspeakers (`monitorSources()`, with E-E).
  7-8: silent. A card that can't play 8 channels plays 1-2. The `AudioContext` runs at 48 kHz, so nothing is resampled.
  `decklinkTap.worklet.ts`, an `AudioWorkletNode` on those 8 channels, sends blocks of 512 sample frames (10.7 ms) while
  the output plays, as `BVDA` packets. The blocks go back to the worklet to be filled again, so the audio thread makes no
  garbage. In place of the picture's age, their header has the µs until the app's loudspeakers
  play the block's last sample (`getOutputTimestamp()`): a player shows each picture as its sound is heard, and a picture's
  moment is when it is on screen. `bve-decklink` plays the sound by the SDK's timestamped audio
  (`ScheduleAudioSamples` with a stream time at 48 kHz), on the same timeline as the pictures: picture n starts at sample
  frame 8008 n / 5. Its `Timeline` maps the program's clock to that timeline by the pictures the card takes and how long
  `Picture` holds them, and puts each block at the time it came in plus its lead. When the hold changes, the sound moves
  with it at once. The sound card's clock and the DeckLink's differ a little. The place is
  averaged: more than 2 ms off, it is put right one sample frame at a time (the one that differs least from the next is
  dropped or played twice, at most 1 in 1200); more than 60 ms off, or the first block after a pause of 200 ms, it goes to
  its place at once (silence put in, or the late part dropped). While no sound comes, the pictures bring silence.
  Measured without a card (dump device, Linux, 2026-12-15): in the test, clicks sent with white pictures land 1-4 ms after them on average, each within
  half a frame;
  with a clock 300 ppm fast or slow for 30 s, the same, with no gaps. In the app (`AX2` tone and a file with a click on each
  white picture, through the mixer, under Xvfb), the tone is on 1-6 at its level, Tape and PGM switch it, and in 7 runs the
  clicks land 2 ms after their pictures on average, from 14 ms before to 9 ms after by the run. A picture that comes just after the card takes one waits a
  frame, so a single click is up to half a frame from its picture, by where the app's frames fall in the card's.
* The floppy folder: a folder of the computer is the floppy in drive B. See Floppy disks below.
* The Speed Editor (Blackmagic, USB 1edb:da0e). `src/shared/speedEditor.ts` has its protocol (after Sylvain Munaut's
  `bmd.py`, checked on a unit 2026-12-16): the login over feature report 6 (`authResponse`, renewed before the 600 s it
  gives), the keys (input report 4, six le16 codes held), the wheel (input report 3, mode and le32 value), the key lamps
  (output 2) and the wheel's lamps and mode (outputs 4 and 3). `src/renderer/src/speedEditor.ts` drives it: a key presses
  the wire code its map gives (`Settings.speedEditor`, read by `readMap`, else `DEFAULT_PANEL_MAP`): one editor key each. The
  wheel sends `Platform.dial()` counts (`POST /dial`): in SHTL the panel's dead-zero mode, ±4096 for full speed (60
  counts); in JOG and DMC its position mode, 16384 units to 60 counts, started again from 0 past 2048. The editor's page
  sends its lamps (`bveLamps`), which light the CAM keys and the wheel keys and set the dial's mode.
  The desktop reaches the panel through hidapi (`node-hid`, `src/main/panel.ts`, `Platform.panel`), which looks for one every
  2 s. WebHID does not do: Chromium reads a feature report with the length of the device's longest one (33 bytes) and the
  panel stalls any read of report 6 that is not 10 bytes (tested with hidraw). So the web version has no Speed Editor
  (`Platform.panel` is missing).
  `node-hid` is the app's one runtime dependency; electron-builder puts it, with its prebuilt binaries for every system,
  in `app.asar.unpacked`.
  The map (`SpeedEditorPanel.tsx`): while it is open (`bveMapping`), the editor's page sends a clicked key (`bveMapKey`)
  in place of pressing it, and a dragged one (`bveDrag`, `bveDrop`). The pointer leaves the page's frame when it goes over
  the map, so the map follows it there itself.
  `desktop/test/speedEditor.test.ts` checks the login answers against ones a real panel took.
* `src/shared/types.ts` `Platform` is all the interface needs from Electron. The web version implements it in the page
  (`src/web/platform.ts`, see Web version above).

For tests, `BVE_PORT`, `BVE_ROOT` and `BVE_USER_DATA` give the app an emulator port, a source folder and settings of its own.

## Floppy disks

### What the editor does with them (tested 2026-12-15)

The BVE-9100 has two 3.5" drives, A and B (MFD). The system boots from A (EEPROM 0x7F9). The editor loads the modules on
both system disks at boot and does not read them again. Both disks are plain MS-DOS FAT12, 1.44 MB.

* **SAVE EDL** (SHIFT+2), F1 (MFD), then F1 (A) or F2 (B). The editor shows the disk's directory with only its EDL files,
  asks for a name of up to six letters and digits and a comment of up to 40 characters, then the first and the last edit.
  It writes `NAME.EDL` in the root directory, with date and time 0 (the BVE's RTC is not set). **LOAD EDL** (SHIFT+1) has
  the same drive keys, a list (newest first, files with the `.EDL` extension only, eight-character names too), then
  ASSEMBLE / REPLACE (KEEP EDL, CLEAR EDL).
* The file format follows INIT MENU 2, item 3 EDL FORMAT: BVE-5000, CMX, BVE-9000 or BVE-9100 (the default).
  * BVE-9000/9100: the printed list as text with **even parity in bit 7**, CR LF, and NUL bytes before some parts:
    `\0\0`, CR LF, `\x0f@` and the comment, a line of dashes, `\0EDT REL MODE TYP ...`, `\0MASTER RECORDER REEL 0990`,
    `BLOCK 001`, the edits (`0002 0002   VA1A2 D       01:00 01:02:00.00 01:02:02.00 01:00:33,00 01:00:35,00`; `,` is
    drop frame), `TIME`, `END ... TOTAL TIME`, then CR LFs and NULs.
  * CMX: plain ASCII CMX 3600 without parity: `TITLE: SONY BVE-9000 EDITING SYSTEM`, `FCM:`, then
    `002  002     AA/V  D    030 01:02:00:00 ...`. Reel numbers have three digits (reel 0001 is `001`).
* **LOAD EDL reads every format, whatever EDL FORMAT is set to.** Tested with CMX 3600 files as an edit system on a
  computer writes them: CR LF or LF only, the reel in an 8-character field and the track one column further right than the
  BVE's own (`001  001      V     C        01:01:00:00 ...`), `FCM: DROP FRAME` with `;`, `* FROM CLIP NAME` comments, `M2`
  lines, tracks V, A, A2, AA, AA/V and B, cuts, dissolves (`D 030`) and wipes (`W001 015`), reels `AX` (aux) and `BL`
  (black). It also reads its own format without the parity bit. So the desktop app puts CMX files on the floppy as they
  are, with no conversion.
* Reels: the BVE has reel numbers of up to four characters. `001` is reel 0001, `P1` becomes reel `__P1`. Longer names, as
  `A001C003` or `TAPE12`, get a reel number of their own that is not their name (`004`, `006`).
* Drop-frame timecode that does not exist (`01:01:00;00`) moves to the next frame (`01:01:00;02`), and the record out
  follows the source duration.
* A name that exists already: "FILE NAME NOT UNIQUE OK ?". YES writes the new file and keeps the old one with a delete mark,
  renamed `123AS_A@.EDL`: the name up to six characters with `_`, a letter, `@`. The directory shows it as `*A`, and
  DISK, HNDL FILE can take the mark off again or delete such files for good.
* **SAVE SSU** writes the setup as `NAME.SS1` (about 20 KB).
* An empty drive: "DRIVE B(MFD) NOT READY".

### In the emulator

`src/devices/fdc.cpp` keeps each image in memory and writes it back to its file when the disk comes out and at exit. The
CPU-88 has a disk-change latch for each drive (0x0F00B004 bit 1, active low); the floppy task reads it before each access
and clears it through 0x0F00B001 bit 4. A disk change sets it, and the editor reads the new directory at its next access.
The firmware selects the drive and reads FDC status bit 7 (not ready) before it sends a command. Thus the emulator
calculates that bit from the drive each time the status is read. Before, the bit kept the value of the last command, and
the editor said "NOT READY" after an eject and a new insertion.

* `--swap CYCLE:DRIVE:IMAGE` changes a disk at a cycle.
* `POST /disk/a` or `/disk/b` with the path of an image as the body changes it at run time; an empty body ejects. The change
  waits for the FDC to finish a command. The old image is written back to its file first, unless the new path is the same
  file: then the file on disk wins.
* `GET /disks`: for each drive, whether a disk is in, its path, the sectors written since it went in (`writes`), the seconds
  since the last write or the insertion (`idle`), and `busy` (the FDC has a command in progress).
* `GET /disk/a`, `/disk/b`: the image as it is in memory now.

### The floppy folder in the desktop app

`src/main/floppy.ts`, `src/shared/floppy.ts`, `src/shared/fat12.ts`, `src/renderer/src/FloppyPanel.tsx`.

* The user chooses a folder (`floppy.json` in the app's data folder keeps it). After the boot, when the emulator runs in
  real time, the app builds a FAT12 image of the folder in the run folder (`floppy-b.img`) and puts it in drive B. Drive
  A keeps the system disk. B holds system disk 2 until then, as the boot needs it.
* On the floppy: `.edl` files (any name), and files of up to 100 KB whose name is an 8.3 name already, so that what the
  editor saved there (`SU1.SS1`) comes back. EDLs first, then by name, while they fit. A long name gets the letters and
  digits of its name, six at most as the editor's own, and a number at the end when two would be the same: `Night News.edl` is
  `NIGHTN.EDL`, and a second `My Show...` is `MYSHO1.EDL`.
* The image has a new volume serial number each time. After the insert the app reads the image back from the emulator
  and checks that it is the one it made.
* Each second the app reads `GET /disks`. When the editor has written and then nothing for 1.5 s, the app reads the image
  (`GET /disk/b`), parses its FAT12 and compares it with what it held after the last time: new and changed files are
  written to the folder (a new file under its 8.3 name, a changed one over the file it came from), files that are gone go
  to the system's trash (`shell.trashItem`). A save that replaces a file thus gives the new file and the old one as
  `NAME_A@.EDL`. A floppy without the serial number (another disk, or one the editor formatted) is never compared.
* Before an insert, an eject, a new folder and the emulator's stop, the app waits for the writes to settle and copies
  them out first.
* The folder is watched (`fs.watch`). Files that are new or changed since the insert are marked in the panel, and
  **Refresh** builds the image again and puts it in. That is a disk change for the editor, as a new floppy.
* `desktop/test/floppy.test.ts` checks the image layout, names, files in pieces, what goes on the floppy and what changed.
  `scripts/headless/floppy.mjs` (`npm run test:floppy`, under `xvfb-run -a` on Linux) runs the app: it saves an EDL from the
  editor through its keys and finds it in the folder, puts a CMX 3600 file in the folder, presses Refresh, loads it through
  LOAD EDL, saves it again and compares the edits, then ejects.

## Packages

The desktop app's packages build with the same npm scripts as MAXINE! Studio's (`~/github/MaxineStudio`), in the same stages.
A local build makes the package for the system it runs on. `.github/workflows/package.yml` makes all three on GitHub Actions,
one native runner per system, and calls only these scripts:

```sh
npm run build:emulator   # the emulator for the package, into build-app/ (scripts/build-emulator.mjs)
npm run build:ffmpeg     # ffmpeg and ffprobe, into build-ffmpeg/<platform>-<arch>/ (scripts/build-ffmpeg.sh)
npm run vendor           # what goes into the package, into desktop/resources/<platform>-<arch>/ (scripts/vendor.mjs)
npm run package          # electron-builder, into desktop/dist/ (desktop/electron-builder.config.cjs)
npm run test:package     # starts the package and takes a picture (scripts/headless/app-smoke.mjs)
```

| System | Package | Build on |
|---|---|---|
| macOS | `BVE-9100-<version>-mac-arm64.dmg`, signed ad hoc (`CODESIGN_IDENTITY` for a Developer ID) | an Apple Silicon Mac with Xcode's tools and CMake |
| Windows | `BVE-9100-<version>-windows-x64-setup.exe`, for the current user, in `%LOCALAPPDATA%\Programs\bve-9100`. It removes 1.3.2 and older first, which had an installer of their own (`scripts/package/installer.nsh`) | an MSYS2 UCRT64 shell with gcc, cmake, nasm, pkgconf and zlib, and Node in its `PATH` |
| Linux | `BVE-9100-<version>-linux-x64.AppImage` and `.deb` (installs in `/opt/BVE-9100`) | Ubuntu 22.04, with the packages that the workflow installs |

* The version is in `desktop/package.json` only.
* Windows: the build scripts run cmake, gcc and sh from MSYS2 UCRT64 in `C:\msys64` (`MSYS2_ROOT` for another folder)
  through `scripts/msys2.mjs`, so they work from PowerShell as well as from an MSYS2 shell. `npm run setup` installs them.
* Run the workflow: it runs only when it is started by hand on `main`. A push or a tag starts nothing, and branches are for
  local tests. To build: `gh workflow run package.yml --ref main`. To release: change the version, push `main`, then run the
  same command with `-f release=true`. It tags the version and publishes the release after every job passes, with generated
  notes to edit after. ffmpeg is cached on the key of `scripts/build-ffmpeg.sh`; runs on `main` share that cache.
* `scripts/build-ffmpeg.sh` has a twin in MAXINE! Studio with the same layout: a pinned commit, a build key (`.build-key`), the
  same output folder and `FFMPEG-LICENSE.txt` and `FFMPEG-NOTICE.txt`. The licence differs on purpose: BVE adds x264 (GPL) on
  Linux and Windows, MAXINE! stays LGPL. So do `app-smoke.mjs` and the workflow; each names its twin in its header.
* Linux: `scripts/package/linux.mjs`, electron-builder's afterPack step, puts every library the app uses beside the program,
  so the AppImage and the deb run on a system with nothing installed. It renames the program to `bve-9100-bin` and puts
  `scripts/package/launcher.sh` in its place. That takes the system's graphics, sound and window libraries where it has
  them, from `host-lib/` otherwise, and adds `--no-sandbox` in the AppImage only. The deb keeps the sandbox: electron-builder's
  install script makes `chrome-sandbox` setuid where user namespaces do not work, and `scripts/package/apparmor-profile.tpl`
  allows them for `bve-9100-bin` on Ubuntu 24.04. The AppImage uses the static runtime, which needs no libfuse2.
  `scripts/headless/linux-smoke.sh` tries the AppImage here and in Ubuntu, Debian and Fedora containers, then installs the deb.
* Mac: electron-builder 26 signs ad hoc with `mac.identity: "-"`. It looks for a certificate whose name contains the
  identity first, so a keychain with a certificate whose name has a `-` in it gets that one.
