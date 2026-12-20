## 1.5.2
- Added gang to fader pairs

## 1.5.1
- Desktop: the Blackmagic DaVinci Resolve Speed Editor as a second keyboard, by USB, on Mac, Windows and Linux: source and deck keys, CUT, DISS, KEY, MARK IN and OUT, BS, FS and PREVIEW
- Desktop: the Speed Editor's jog wheel is the search dial in SHTL, JOG and DMC, and its lamps show the selected source and the dial's mode
- Desktop: a map of the Speed Editor's keys, in a picture of it: drag a key of the editor's keyboard onto one of its keys
- Desktop: the Speed Editor is not in the browser version
- AX1 and BLK are silent on the mixer: selecting them after AX2 no longer keeps the tone, and after a deck no longer keeps its sound

## 1.5.0
- Web: the desktop app in your browser: three players with your own video files, the recorder and its record tape, the switcher, the four-track mixer and the viewers, beside the editor
- Web: load a video with Load... or drop it on a player; Chrome and Edge open the same files again after a reload
- Web: AUTO REC, manual recordings, Black tape and Undo rec, with sound through the mixer
- Web: projects save and open as .bveproj files, the same as the desktop app's
- Web: a File menu in the top bar, with the desktop app's shortcuts
- Web: not yet in the browser: Export, the DeckLink output, the floppy folder and the MAXINE! key on AX1
- Web: on a phone the app starts with the display and keyboard only

## 1.4.7
- Desktop: a new icon, the REC key on a dark tile
- Desktop: loading a video names the player's reel after the file (Auto name reels, on or off)
- Desktop: Black tape names the recorder's reel, and keeps the last name for the next tape
- Desktop: Reset to defaults, which asks first, then erases the EDL and the setup and starts again
- Ctrl held on a Mac while you click an on-screen key gives its CTRL function

## 1.4.6
- A new machine starts with PREROLL and POSTROLL TIME at 2:00
- Desktop: DeckLink output, NTSC 525i59.94, with the monitor's sound: the loudspeakers on 1-2, A1-A4 on 3-6
- Desktop: one frame for everything, 720x486 at 29.97, interlaced; each player letterboxes (LB) or center-cuts (CUT) its file
- Desktop: each source frame rate goes to fields by its own rule: 59.94p as true fields, 2:3 pulldown for 23.976, 24/30/60 played 0.1 % slow, PAL by field repeats
- Desktop: a folder on your computer as the floppy in drive B, to load and save EDLs
- Desktop: the monitor keys A1-A4 choose what the loudspeakers play; four lamps on the mixer show them
- Desktop: a player with a file stops 10 s past either end of the file
- Desktop: a divider between the editor and the monitors; 1, 1x2 and 2x2 viewers; Controls off for pictures only
- Desktop: the recorder's monitor switches between PGM and Tape by itself
- SWMEM: one bank, M/E 1, with KEY CUT, KEY MIX and FADE BLK; the switcher keeps its panel and puts it back before the events
- SWMEM: a key cut stays on until the next key event
- Shift or Ctrl held on your keyboard while you click an on-screen key gives its SHIFT or CTRL function
- Smoother playback: less work for each screen frame, no pitch wobble when a player rolls, steadier DeckLink frames

## 1.3.2
- Windows: an installer
- Linux: one AppImage with everything inside, which needs no sandbox and shows the app's icon in the dock and menu

## 1.3.1
- Desktop: viewers at the top right, 2×2 or one at a time, with the switcher and mixer below them
- Desktop: switcher panel in the style of the Sony DVS-2000
- Desktop: the display and keyboard fill the width of their pane, and the layout adapts to the size of the window
- The OBS Studio script and toolbar are gone: the desktop app records and exports by itself

## 1.3.0
- Emulated switcher and mixer now have SWMEM and MXMEM definitions
- New desktop app: use video files as three tape decks, a recorder with pre-read, a switcher and a four-track mixer
- Desktop: MAXINE! Studio input live on AX1 with matte and fill
- Desktop: SMPTE bars and tone on AX2
- Desktop: viewers pop out to their own window, one at a time or 2×2
- Desktop: GPIs fire to 127.0.0.1:49100
- Drop-frame recorder timecode, now the default (INIT MENU 1, FRAME CONTROL MODE)
- 3 On screen keyboard options - the BKE-9400, a compacted version for on-screen use, and the BBC non-QWERTY layout
- Improved on-screen jogwheel behavior
- AUTO REC assembles the whole edit list by itself, joining consecutive edits of different players in one pass
- CONTINUOUS REC is on by default, so AUTO REC does not stop before manual and live edits
- Desktop: apps for Mac, Windows and Linux
- The self-test (TEST, BLOCK TST) passes for the CPU, DSC and SIO blocks
- Because the default machine changed, a machine saved in this browser starts over once

## 1.2.0
- A video switcher on port E, like a Sony BVS-2000. Source keys cut it live, and previews and edits run their cuts, dissolves and wipes at the in point.
- SWMEM (SHIFT + MOD EVENT) opens the switcher's E-FILE register menu: bank ME1, registers 0-99.
- AUX1, AUX2 and BLACK have switcher crosspoints (8, 9 and 10) unless you set others, so edits to them switch too.
- The four GPI outputs work: GPI events in an edit and TEST FIRE in GPI mode fire them for their pulse width.
- An F keys / Source switch in the top bar (Shift+Space): Esc and F1-F9 become R, P1-P6, AUX1, AUX2 and BLACK.
- More computer keys: Tab = PREVIEW, [ = DISS, ] = WIPE, = = BS, ` = INIT, ' = KEY, numeric-pad . = 00. Holding Shift or Ctrl works like the keyboard's SHIFT and CTRL.
- A little overscan around the screen.
- A new machine starts with EDL DISPLAY and DISP RECORDED EDIT on, so recorded edits stay in the EDL window. Because the default machine changed, a machine saved in this browser starts over once.

## 1.1.0
- The boot screens as the real machine draws them: the large serif "BVE-9100 MULTITASK OPERATING SYSTEM" title, and the application switcher's SONY wallpaper with the stencil BVE-9100 wordmark, reconstructed from the software's own tile maps (the DSC-63 character ROM is not available).
- Screen text in a condensed sans-serif, like the DSC-63's font.
- Faster start: the machine skips the kernel's idle loop while booting, so the fast-forward takes about half the time.
- The MAXINE! Emulator's icon next to its link.

## 1.0.0
The first public release of the BVE-9100 Emulator
