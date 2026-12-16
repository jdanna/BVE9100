# Performance audit: video playback, sound and DeckLink (2026-12-15)

This note records an audit of the desktop app's playback path. It gives the findings, the measurements, the fixes, what
remains, and what to measure on other computers.

## How it was measured

* Computer: Linux, Xeon W-3245 (24 threads), Intel Arc A750 (Mesa), a real X display at 60 Hz, VA-API video decode.
  PulseAudio on PipeWire with a null sink, so no sound card ran.
* Load: all sections open, the 2x2 layout. P1 plays a 640x480 29.97p counter clip (997 Hz tone, a click on each white
  picture) to PGM. P2 has a 1080p29.97 file, P3 a 720p59.94 file. The recorder plays back a tape of a 23.976p file. The
  DeckLink output plays to the dump device (`BVE_DECKLINK_DUMP`).
* Each run lasts 20 s. A script drives the app over the remote debugging port. It counts main-thread busy time, long tasks,
  `requestAnimationFrame` rate, video frames that each element drops (`getVideoPlaybackQuality`,
  `requestVideoFrameCallback`), `playbackRate` changes, and `AudioContext.playbackStats`. It reads the dumped UYVY frames
  back and finds the counter in each, so it counts the frames that the output repeats or skips while the deck plays. It
  looks for gaps, clicks and pitch errors in the dumped sound.

## Findings and fixes

### 1. The DeckLink feed moved the program canvas to main memory (the largest cost)

`decklinkFeed.ts` called `getImageData` on the program canvas 30 times a second. On a GPU, Chromium then keeps that canvas
in main memory. Each `drawImage` of a GPU-decoded video into it became a copy back from the GPU. The program draws all
layers each screen refresh, so this cost most of the main thread.

Before (HEAD 50383e2): main thread busy 99.4 %. `requestAnimationFrame` ran at 27.5 a second (p50 33 ms). 70.9 % of the
profile was `drawImage`. Dropped video frames in 20 s: P1 60, P2 109, P3 (59.94p) 671 of 1219, tape 226. With the
DeckLink off, the main thread was busy 27-31 %.

Fix: the GPU converts the canvas to UYVY with WebGL2 (`uyvyReader.ts`). The shader uses the integer Rec. 601 formula of
`convert()` in `bve-decklink`. A pixel buffer takes the result, and a fence tells when it is ready, so nothing waits. On the
Arc GPU, 6 test pictures (edges, random, all values) gave the same bytes as `convert()`. Where WebGL2 fails (no GPU,
`--disable-gpu`), the feed copies the canvas to a second canvas in main memory and sends RGBA. The program canvas stays on
the GPU in both paths.

After: main thread busy 41-45 %, `requestAnimationFrame` 60.4 a second (p50 16.7 ms), no long tasks. Dropped frames: P1 2,
P2 3. P3 still drops (see What remains).

### 2. The output repeated and skipped pictures

The feed sent a picture by a timer of 30000/1001 on screen frames of 60 Hz. `bve-decklink` played the newest picture
when the card asked. The two clocks beat, and pictures came a few ms either side of the card's frame. The readback took
8-14 ms (p10-p90), at most 160 ms. The deck position from `/devices` wanders by 0.8 ms (sd), at most 4.7 ms.

Before: 199 repeats and 181 skips in 735 frames while the deck played. The sound `Timeline` made 929 one-sample corrections
in 20 s.

Fixes:

1. While the deck on the program plays, the feed sends each of its frames once. It sends in the screen frame after the
   deck passes the middle of the frame (`program.rollingFrame()`).
2. Each frame header gives the picture's age: µs since its moment. The moment is one screen refresh after the draw.
3. `bve-decklink` keeps up to 4 pictures by their moments (`Picture`). It averages where the moments fall in the card's
   frames. It holds the pictures so that they become due in the middle of a card frame. It holds them longer if they
   come late: never less than the mean lateness plus 3 times its spread, plus 1 ms.
4. When the hold changes, the `Timeline` moves the sound with the pictures at once. Before, it moved the sound one sample
   at a time.

After: 30 repeats and 17 skips in 716 frames (20 s), 586 one-sample corrections. Most repeats come at the start, before
the average settles, and when the hold changes. `desktop/test/decklink.test.ts` passes. Clicks land within ±5.3 ms of
their pictures on average (limit 6). The test makes deliberate quarter-frame steps, so the mean sits near 4.5 ms.

### 3. Easing changed the pitch (the likely sound stutter)

The `Follower` keeps each video on the deck by `playbackRate`. `preservesPitch` is off, so a change of rate is a change
of pitch. Two things made it ease:

1. A busy main thread (finding 1). Videos fell behind, and the `Follower` eased by up to 10 % (rates 1.09-1.099, about 20
   changes in 20 s for P3 and the tape). That is a pitch rise of up to a semitone and a half, then a fall.
2. Each start. `play()` takes about 25 ms to move the picture. The video then starts behind, and the `Follower` eased by
   3-3.5 % for about 1 s after each roll.

Measured with a 1 kHz tone file in P1, three rolls of 6 s each:

| | rate changes | highest rate | time eased |
|---|---|---|---|
| Before, roll 1 | 9 | 1.035 | 18 % |
| Before, roll 2 | 7 | 1.030 | 14 % |
| Before, roll 3 | 0 | 1.000 | 0 % |
| After, rolls 1-3 | 0 | 1.000 | 0 % |

Fixes: easing is at most 3 % (`MAX_EASE`). The `Follower` learns how long a start takes and starts the video that much
ahead (`startLag`, 25 ms at first, at most 200 ms).

This null sink had no underruns before or after (`playbackStats`). So a gap from the sound card was not seen here. The
log now says when the sound card runs out of sound (every 10 s, from `playbackStats`).

### 4. Draws that nobody sees

* `drawLatest` drew each video every time a canvas asked, also when the picture had not changed. It now draws a video only
  when it shows a new picture or the screen refreshes. A paused video costs nothing.
* A monitor drew while it was hidden (another layout, the window minimized). It now checks `onScreen()`. The `Follower`
  still runs.
* The recorder's monitor drew the program while hidden. It now says when it wants the program, and the program composes
  only while someone wants it.
* The tape player drew its picture each refresh. It now draws only when the program asks for it.

### 5. The DeckLink tap made garbage on the audio thread

`decklinkTap.worklet.ts` made a new 16 KB array for each block of 10.7 ms. The blocks now go back to the worklet after they
are sent, to be filled again.

## Levels

| Path | Result |
|---|---|
| DeckLink, GPU path | Rec. 601, Y 16-235, C 16-240: the same bytes as `convert()` (tested on 6 pictures) |
| DeckLink, RGBA path | `convert()` in `bve-decklink`, as `desktop/test/decklink.test.ts` checks |
| Monitors and program, a studio-range file (601 or untagged) | Y 16, 30, 60, 100, 126, 180, 220, 235 give RGB 0, 16, 51, 98, 128, 191, 238, 255: exact |
| Monitors, a full-range file (`yuvj420p`, `pc`) | Y 0-255 gives RGB 0-255: exact |
| Monitors, a file tagged BT.709 | grey is tinted by up to 3 codes (R 14, G 16, B 15 for Y 30). Chromium does this, also with `--disable-gpu`. |
| Preview copies (`media.ts`) | a full-range file stays full range and tagged `pc`, so Chromium shows it right; a studio-range file stays 16-235 |
| Export (ProRes, H.264) | studio range, tagged `tv` and SMPTE 170M. Full-range black 0 and white 255 become 64 and 937 (10-bit; 940 is exact) |

The DeckLink output is at studio range in both paths. Full-range sources are read as full range. No fix was necessary.
The BT.709 tint and the export's white of 937 are small; they remain.

## What remains

1. P3, a 720p59.94 file, drops 230-340 of 1210 frames in 20 s, also with the DeckLink off (115 of 484 in 8 s). This is
   decode or presentation of 60 pictures a second beside the other videos.
2. The DeckLink output still repeats or skips about 1 frame in 20 while the deck plays, mostly when the hold changes.
   A steadier deck clock (`/devices` comes 22 times a second, 39-51 ms apart, and up to 67 ms late) would help both the
   feed and the `Follower`.
3. The `Timeline` still makes about 30 one-sample corrections a second. Each drops or doubles one sample of 1200 at most.
4. `App.tsx` sets state on each `/devices` poll and renders the whole tree. Script took 24 % of the main thread.
5. The GPU process crashed with SIGBUS (exit code 135) in about 4 of 10 early runs with the WebGL reader, and in none of
   about 8 later runs. The cause is not known. The feed then uses the RGBA path and tries a new reader after 3 s, 5 times.
6. These numbers come from one Linux computer with a null sink. A real sound card and a real DeckLink card were not tested.

## What to measure on the user's computers

1. Play a source to PGM with the DeckLink output on. Look in the log for "Sound: the sound card ran out of sound". If it
   comes, note the computer and what played.
2. Listen to a steady tone (AX2 bars) while P1 rolls and stops. The pitch must not rise or fall after the start.
3. On the DeckLink output, play the counter clip and record it. Count repeated and skipped frames while the deck plays.
4. Look in the developer console for "The DeckLink output lost the GPU" or "The DeckLink output reads the picture without
   the GPU". They mean the RGBA path runs.
5. On an SDI scope, check the DeckLink output with AX2 bars: black at Y 16 (0 mV), white at Y 235 (700 mV).
