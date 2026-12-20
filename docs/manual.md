# Manual

## Decks and Tapes

Load a video on P1, P2 or P3. The timecode under a player is that of its first picture. Change it to match your source.

When **Auto name reels** is on (top right, beside DeckLink), loading a video gives that player's reel the first 6 letters and digits of the file name, in capitals, without the extension. For example, `tone_01.mp4` becomes reel `TONE01`. The app types it on the editor, as REEL does: the source key, REEL, the name, ENTER and RET. Then it selects the source that you had before. It does not do this while a deck records or edits.

A deck with a video goes no further than 10 seconds before the video's first picture and 10 seconds after its last, as a tape has two ends. Play, FF, REW and the search dial stop there, and GO TO and a cue to a point further out go to that end. An edit whose pre-roll would start before it has a shorter pre-roll, and the deck still reaches its in point on time. A deck that runs past the end in an edit shows the last picture until the edit ends. The recorder R has no such ends.

Everything is NTSC: 720x486, 29.97 frames a second, interlaced, lower field first. All monitors show that frame at 4:3. A video keeps its true shape, also when its pixels are square, as in HD.

- **Drag the divider** between the editor and the monitors to give either more width. Double-click it to give the editor its largest size again. The monitors size themselves to the height they have. The divider stops where the monitors can grow no more.
- **Viewer layouts:** **1** shows one monitor. **1×2** shows the recorder on the left and a source monitor on the right. Choose its player in the bar, or **Auto** to follow the source selected on the editor. In **2×2**, the recorder's PGM / Tape choice is **PGM / R** in place of its name, as P3 / AX1 is on the third monitor: R shows the record tape. **2×2** shows all of them. Turn off **Controls** to hide the monitors' controls and keep only the pictures.
- **16:9 videos** are letterboxed. Each player has its own framing button beside its Load button: **LB** (letterbox) or **CUT** (center cut). Click it to switch. CUT fills the frame with the video's middle and loses its sides. The video on that deck changes at once, and the player keeps the choice for the next video. Each recording keeps the framing it was made with. The recorder's monitor always shows the whole 4:3 frame.
- **4:3 videos** fill the frame.
- **NTSC videos** (720x486, or 720x480 from DV or DVD) go in line for line, so both fields stay as they were. A 720x480 picture has 4 black lines above it and 2 below.
- **Frame rates:** the frame rate of a video decides which of its pictures each field shows. The monitors, the program, the DeckLink output and the export all do the same:

  | Video | Plays at | Fields |
  |---|---|---|
  | 29.97 interlaced NTSC | its own speed | line for line, its own two fields |
  | 29.97p | its own speed | both fields from one picture |
  | 59.94p | its own speed | each field from its own picture: true interlace |
  | 23.976p, 23.976 PsF | its own speed | 2:3 pulldown: each picture gives 2 or 3 fields |
  | 24p, 30p, 60p | 0.1 % slow | then as 23.976p, 29.97p and 59.94p |
  | 25p, 50i, 50p (PAL) | its own speed | 50 fields a second; one field in about six shows twice |
  | 29.97i HD (1080i) | its own speed | each field made a picture of its own, then as 59.94p |
  | other rates, phone video | its own speed | each field shows the picture of its moment |

  24, 30 and 60 frames a second play 0.1 % slow, as on a telecine: 24 becomes 23.976. Their sound plays 0.1 % slow too, so it stays in sync, and its pitch drops by as much. Such a video is 0.1 % longer on the tape: 10 s of 24p is 300 frames (10.01 s).

  An interlaced HD video always gets a preview copy, with a picture for each field. On a busy computer the monitors can miss a picture now and then, and show the one before it. The export is always exact.

**Black tape...** makes a tape for the recorder, black with timecode. Choose drop-frame or non-drop timecode to match the editor's own setting (INIT, MENU 1, FRAME CONTROL MODE). A capital D or N on the recorder's line means the two differ. **Reel** names the tape: up to 6 letters and digits, which the app gives the recorder on the editor, as REEL does. The dialog keeps the last name for the next tape. Leave it empty to keep the recorder's reel as it is.

**Tape** shows what is on the tape, and **PGM** what would be recorded. The recorder's monitor changes by itself, as in an edit suite: to **Tape** while the recorder records, and back to **PGM** when the edit ends, after its post-roll. It also goes to **PGM** when you choose a source or the editor starts a preview. While the recorder records, **Tape** shows what goes on the tape: the program on the tracks it records, and the tape on the others. The two buttons, the recorder's transport and its tape strip still change it at any time. **Undo rec** takes the last recording off again.

Only what the record deck records goes on the tape. Previews, and edits that are only stored in the EDL, do not. Sound is recorded only from decks at play speed, and wipes are recorded as dissolves.

**File > Save Project** keeps the tape, the loaded media and the mixer. It refers to your video files where they are, so don't move them. The EDL stays in the editor's own memory.

**Export...** makes a ProRes 422 HQ file with A1-A4 as separate tracks, or H.264 in stereo with A1 and A3 on the left, A2 and A4 on the right. Both are 720x486 at 29.97. ProRes is interlaced, lower field first. H.264 is for watching: it has the same lines, but it is marked progressive, because the Mac's H.264 encoder cannot make interlaced video.

## Editing

- **Transport:** select a deck (R or P1-P6), then PLAY, STOP, STILL, FF, REW, SLOW or the search dial. Clicking a picture selects its deck.
- **Go to a timecode:** type it, press **SET IN**, then **GO TO**.
- **Mark an edit:** press **MARK IN** and **MARK OUT**, or type a timecode and press **SET IN** or **SET OUT**. Then choose CUT, DISS or WIPE.
- **Preview and record:** **PREVIEW** rehearses the edit, **CTRL+REC** records it and **ALL STOP** aborts.
- **Store and recall:** **CTRL+3** (STOR ED) stores the edit in the EDL. To recall one, type its number and press **BS**.
- **Record the whole EDL:** **AUTO REC** (SHIFT+E), ENTER, ENTER.
- **Pre-read:** R is a source too. Dissolve from R to a player to dissolve out of the previous edit.

### Switcher and Mixer Events

An edit can cut or mix M/E 1, turn its key on and off, fade the picture to black and cut or fade the mixer's channels at set times.

1. Press SWMEM (SHIFT+MOD EVENT) for the switcher, or MXMEM (SHIFT+DEL EVENT) for the mixer.
2. Press **F4** (SET EFF). On the switcher, press **F1** (M/E 1).
3. Pick the effect:
   - Switcher: **F1** CUT or **F2** MIX takes the PVW bus. **F3** KEY CUT or **F4** KEY MIX turns the key on, and the next one turns it off. **F5** FADE BLK fades the picture to black, and the next one fades it up. Or type a source number for the PVW bus: 1 is R, 2-4 are P1-P3, 8 is AX1, 9 is AX2 and 10 is black.
   - Mixer: **F1**-**F4** for CH-1 to CH-4, **F8** for all, or a source number. 10 is silence.
4. Type a length for MIX, KEY MIX, FADE BLK and the mixer's fades. Press **ENTER**.
5. Type the record time, then press **SET IN** and **STOR ED**.

**BS** and **FS** step through the events, and **RET** leaves the menu.

The key is AX1, the MAXINE!. It stays on until the next key event, also when the edit cuts to its source at the in point.

At the first STOR ED of an edit's events, the switcher keeps its panel: M/E 1 and PVW, the next transition, the key, the fade to black and **KEY ON**. Before each preview and recording of the edit, it puts the panel back, and the events then run from there. Set up the panel first, then store the events. For example, put P3 on PVW, and a CUT event cuts to P3.

- The switcher keeps one panel: that of the edit whose events you stored last. It forgets the panel when the app quits.
- Without a kept panel, PVW holds R until a source number sets it.
- After the edit, the panel stays as the events left it.

### Gang Switches

The **Gang** switch under A1 and A2 joins those two faders, and the switch under A3 and A4 joins the other two. Use them for stereo pairs.

- A ganged pair moves together. Drag either fader, and both take its level. **Mute** and a double-click on a fader also work on both.
- When you turn a gang on, the right channel takes the level and mute of the left channel.
- When you turn a gang off, the faders stay where they are and then move apart.
- The app keeps the gang switches with the mixer and in a project. They do not go to the emulator or to remote control.

## AX1 and AX2

**AX2** is SMPTE color bars, with 1 kHz tone at -20 dBFS on all four tracks.

**AX1** is the live output of MAXINE! Studio, running on the same Mac with its live feed on.

- **KEY ON** keys it over the program. The key is recorded with the program.
- KEY edits with AX1 as the foreground do the same from the EDL. MIX IN (F2) fades the key in over the background, and FADE IN (F4) brings the whole keyed picture up from black.
- Each recording keeps its own copy of the titles in `~/Movies/BVE-9100 keys`, so the tape doesn't need the MAXINE! afterwards.
- Its picture goes in line for line, so the two fields of its animations stay apart, on the monitors, on the DeckLink and in the export.

## DeckLink Output

A Blackmagic DeckLink card can play what the recorder's monitor shows, to a real monitor or recorder. It needs Blackmagic Desktop Video installed.

1. Press **DeckLink** in the top bar.
2. Choose the card under **Device**. **Off** stops the output.

The card plays NTSC 525i59.94, 8-bit 4:2:2. It plays the app's own frame line for line, so the fields stay as they are. It plays what the recorder's monitor shows, **PGM** or **Tape**, also while the recorder is hidden.

The card plays the sound with the picture, at 48 kHz. Channels 1 and 2 have what the loudspeakers play, left and right: the editor's monitor keys A1-A4 set them (see Monitor Keys), and the monitor volume does not. Channels 3 to 6 have A1 to A4 of the program or the tape, as the monitor shows. Channels 7 and 8 are silent. A card with only 2 channels of sound gets channels 1 and 2. The light on the button is green while the card plays, and amber after an error. The app chooses the same card again the next time it starts. **Refresh** lists the cards again after you connect one.

## GPI

GPI events in an edit, and TEST FIRE in GPI mode, fire the editor's four GPI outputs. They trigger the MAXINE! emulator on the same computer, so a title can play at a set point in an edit. GPI-0 is MAXINE input 1, GPI-1 is input 2, and so on.

To trigger something else, listen for UDP on 127.0.0.1, port 49100. Each pulse is one datagram with the text `gpi 1` to `gpi 4`.

When you start the emulator with `npm start`, these options change where the pulses go. Put them after `--`, for example `npm start -- --gpi-udp 192.168.1.20:49100`.

| Option | |
|---|---|
| `--gpi-udp HOST:PORT` | Send to another IP address |
| `--gpi-base N` | Number the first output N instead of 1 |
| `--no-gpi-udp` | Send nothing |

## Keyboard

The small top legend on a key is its SHIFT function and the bottom legend its CTRL function. Hold Shift or Ctrl on your own keyboard while you type or click the key, or click SHIFT or CTRL before the key.

Letters, digits and Space are the same positions on the Sony keyboard: A is P1, V is PLAY and Space is ALL STOP. The others are:

| Your keyboard | Editor |
|---|---|
| F1-F8 | F1-F8 |
| F9-F12 | PF1-PF4 |
| Esc, backquote | INIT |
| Tab | PREVIEW |
| P, [, ] | CUT, DISS, WIPE |
| ' | KEY |
| = | BS |
| Backspace, Home | RET |
| Page Up, Page Down | YES |
| Delete | NO |
| Numeric-pad . | 00 |

Switch **F keys** to **Source** (Shift+Space) to use them as source keys: Esc is R, F1-F6 are P1-P6, F7 and F8 are AUX1 and AUX2, and F9 is BLACK. With Shift, each key does what it does in the other mode.

### Monitor Keys

The monitor row of the keyboard has the source keys R, P1-P6, AUX1, AUX2 and BLACK, then A1-A4. A source key selects the device that you monitor. A1-A4 select the channels that you hear on the loudspeakers.

1. Press A1, A2, A3 or A4 to switch that channel on or off. Its lamp comes on when the channel plays.
2. Look at the four dots next to the monitor volume on the mixer. They show the same channels as the lamps.

A1 and A3 play on the left loudspeaker, A2 and A4 on the right. Two channels on the same side add. The editor starts with A1 and A2 on. The keys do not change the recording. DeckLink channels 1 and 2 follow them too.

### Search Dial

Press **JOG**, **SHTL** or **DMC**, then drag the dial or scroll over it. In shuttle, the further you drag, the faster the deck winds. The dial stays with its deck when you select another one. Press JOG or SHTL again to take it along, as on the real machine.

## Speed Editor

The desktop app uses a Blackmagic DaVinci Resolve Speed Editor as a second keyboard, connected by USB. Plug it in at any time. A **Speed Editor** button appears in the bar above the editor, next to **Palette**. The Speed Editor's Bluetooth connection is not used.

| Speed Editor | Editor |
|---|---|
| SOURCE, TIMELINE | P1, R (the deck that you control) |
| CAM1-CAM3 | P1-P3 (source keys) |
| CAM4, CAM5, CAM6 | AUX1, AUX2, BLACK |
| CUT, DIS, SMTH CUT | CUT, DISS, KEY |
| IN, OUT | MARK IN, MARK OUT |
| SHTL, JOG, SCRL | SHTL, JOG, DMC |
| SNAP, RIPL DEL | BS, FS |
| FULL VIEW | PREVIEW |

The jog wheel is the search dial. In SHTL, the further you turn it from where you pressed SHTL, the faster the deck winds. Turn it back to the centre to stop. In JOG and DMC, it moves the deck as you turn it. The lamps of the CAM keys show the selected source. The lamps of SHTL, JOG and SCRL show the dial's mode.

### Change what the keys do

Each Speed Editor key presses one editor key.

1. Click **Speed Editor** in the bar above the editor. A picture of the Speed Editor opens over the display. Each key shows the editor key that it presses.
2. Drag a key of the editor's keyboard onto a key in the picture. Or click a key in the picture (or press it on the Speed Editor), then click a key of the editor's keyboard.
3. Hold SHIFT or CTRL (on the editor's keyboard or on your own) while you drag or click, for a key's SHIFT or CTRL function. For example, CTRL with REC gives a key CTRL+REC, which records the edit.
4. Click **Clear** to remove the selected key's function, or **Defaults** to go back to the table above.
5. Close the picture. While it is open, the Speed Editor and the editor's keyboard only choose keys for the map. They do not press keys on the editor.

The app keeps the map with its other settings.

**Linux:** the app needs permission to open the Speed Editor. Add a udev rule, then plug the Speed Editor in again:

```sh
echo 'KERNEL=="hidraw*", ATTRS{idVendor}=="1edb", ATTRS{idProduct}=="da0e", MODE="0660", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/70-speed-editor.rules
sudo udevadm control --reload-rules
```

## Floppy

The desktop app uses a folder on your computer as the floppy in the editor's drive B. EDLs that you save to drive B appear in the folder as files. EDL files that you put in the folder load in the editor, also CMX 3600 EDLs from other edit systems.

1. Press **Floppy**, right of Palette, over the editor.
2. Press **Choose folder…** and choose a folder. The folder goes in drive B at once. The green light on the button shows that it is in the drive.

The app keeps the folder and puts it in drive B again at the next start, when the editor has started. Drive A keeps the system disk.

### Save an EDL

1. Press **SAVE EDL** (SHIFT+2), then **F1** (MFD) and **F2** (B(MFD)).
2. Type a name of up to six letters and digits, then **ENTER**.
3. Type a comment, or none, then **ENTER**.
4. Press **ENTER** three times: first edit, last edit, START OK.

A few seconds later the file is in the folder, for example `SHOW1.EDL`. If the name is there already, the editor asks "FILE NAME NOT UNIQUE OK ?". **YES** replaces the file and keeps the old one as `SHOW1_A@.EDL`, which the editor lists as deleted (`*A`).

The editor writes in the format set in INIT MENU 2, item 3 **EDL FORMAT**. BVE-9100, the default, keeps everything the editor knows. Choose **CMX** to save a CMX 3600 EDL that other systems read. The BVE-9100 format is text with the eighth bit of each byte used for parity, so it looks garbled in a text editor.

### Load an EDL

1. Put the EDL file in the folder. Files that end in `.edl` are for the editor.
2. If the floppy is in the drive, press **Refresh** in the Floppy panel. New and changed files show **new** or **changed** until you do.
3. Press **LOAD EDL** (SHIFT+1), then **F1** (MFD) and **F2** (B(MFD)).
4. Move to the file with ↑ and ↓, newest first, then press **ENTER**.
5. Press **F2** (REPLACE) and **F2** (CLEAR EDL) to replace the EDL in the editor, then **ENTER**. Or press **F1** (ASSEMBLE) to add it to the end.

The editor reads its own EDLs and CMX 3600 EDLs, whatever EDL FORMAT is set to.

- **File names:** the editor shows names of up to eight characters. A longer name is shortened to six letters and digits for the floppy: `Night News.edl` is `NIGHTN.EDL` in the editor. The panel shows both names. When you save over `NIGHTN.EDL`, the editor writes to `Night News.edl`.
- **Reel names:** the editor knows reels by numbers of up to four characters. In a CMX EDL, reel `001` is reel 0001, which P1 has as you get it. `AX` is AUX and `BL` is black. A longer reel name, such as `A001C003`, does not come through as it is. Give the reels short names before you load the EDL.

### The panel

- **Refresh** puts the folder in drive B again, with what changed on your computer. For the editor, this is a new disk.
- **Eject** takes the floppy out. The editor then says "DRIVE B(MFD) NOT READY". **Insert** puts it back.
- **Open folder** shows the folder in your file manager.
- **Change…** puts another folder in the drive.

A floppy holds 1.44 MB. Other small files with short names, such as setups saved with SAVE SSU (`.SS1`), also go on the floppy. If the editor deletes a file from the floppy, the file goes to your computer's Trash (Recycle Bin on Windows).

## Screen Colors

**Palette** edits the editor's 16 colors. Pick your own or load a preset, then press **Inject into SRAM** to apply them.

INIT > LAYOUT sets which color each part of the screen uses. Color 0 draws the frame lines, and color 8 is the background.

## Remote Control

Scripts and other programs can run the decks, the switcher and the mixer over HTTP while the emulator is running. It answers only on the same computer, at `http://127.0.0.1:8090`. The desktop app takes the next free port, up to 8099, when 8090 is in use.

```sh
curl http://127.0.0.1:8090/devices                              # the state of every device, as JSON
curl -d "play" http://127.0.0.1:8090/devices/B                  # play P1
curl -d "cue 108000" http://127.0.0.1:8090/devices/B            # cue P1 to 01:00:00:00
curl -d "pgm 3" http://127.0.0.1:8090/devices/E                 # put P2 on the M/E
```

| Port | Device | Commands |
|---|---|---|
| A | R | `play`, `stop`, `still`, `ff`, `rew`, `rec`, `cue FRAME`, `goto FRAME`, `eject`, `load` |
| B, C, D | P1, P2, P3 | The same, and `limits FIRST LAST`, `limits off` |
| E | Switcher | `pgm N`, `pst N`, `cut`, `auto FRAMES`, `trans cut`, `trans mix`, `trans wipe`, `rate FRAMES`, `key 1`, `key 0`, `dsk 1`, `dsk 0` |
| F | Audio mixer | `fader TRACK DB`, `mute TRACK 1`, `mute TRACK 0` |

- `cue` winds the tape there, and `goto` jumps. Positions are frame counts from 00:00:00:00. 01:00:00:00 is frame 108000 in non-drop timecode and 107892 in drop-frame.
- `limits` gives the tape two ends, as frame counts. The desktop app sets them for each player with a video.
- `pst` is the PVW bus. `key` puts the key of M/E 1 on or takes it off. `dsk` is **KEY ON**.
- Crosspoints are 1 for R, 2-4 for P1-P3, 8 for AX1, 9 for AX2 and 10 for black.
- A fader at -90 is off. The desktop app's own faders don't move with remote changes.

Two more addresses work the editor itself:

```sh
curl -d "+20" http://127.0.0.1:8090/dial                        # turn the search dial; a minus turns it back
curl http://127.0.0.1:8090/palette                              # the 16 colors, as 6-bit red, green and blue
```

Post 48 numbers, 0-63, to `/palette` to set the colors.

```sh
curl -d "$PWD/edls.img" http://127.0.0.1:8090/disk/b              # put a 1.44 MB FAT12 image in drive B; post nothing to eject
curl http://127.0.0.1:8090/disks                                # what is in each drive, and how much the editor wrote to it
curl http://127.0.0.1:8090/disk/b -o now.img                    # the image in drive B as it is now
```

How the editor itself talks to its devices is in [RS-422 protocols](rs422-idc.md).

## The Editor's Memory

The setup, device assignment, palette and EDL are kept between sessions, as in the real machine's battery-backed memory.

| | Where |
|---|---|
| Desktop app, Mac | `~/Library/Application Support/BVE-9100/machine` |
| Desktop app, Windows | `%APPDATA%\BVE-9100\machine` |
| Desktop app, Linux | `~/.config/BVE-9100/machine` |
| `npm start` | `work/run/sram.bin` in the repository |
| Web version | In that browser, with the settings and the record tape |

To start over with a new machine, press **Reset to defaults**, left of Start emulator, and confirm. This erases the EDL, the setup and the INIT settings (`sram.bin` and `eeprom.bin`), then starts the emulator again. The old memory goes to `backups` first. The web version has the same button, but keeps no backup. Outside the apps, quit and delete `sram.bin`.

The desktop app keeps copies of the last ten memories in `backups`, in the same folder. To go back to one, quit and put it in place of `sram.bin`.

In the desktop app, use the floppy folder (see [Floppy](#floppy)) to keep EDLs on floppy: an EDL saved to drive B lands in that folder as a file. Without a floppy folder, and in `npm start`, the floppy disks are new at every start, so an EDL saved to floppy is gone after you quit. The web version keeps the floppy disks in the browser with the memory.

## Assigning the Decks

A new machine has its decks assigned. After a factory reset, assign them once:

1. Press **INIT**, then **F3** (ASSIGN).
2. Press **F7** for the second page, then **F4** (DFLT ALL) and **YES**.
3. Press **RET** until you are back on the edit page.

## Web Version

The web version at [bve.retrograde.tools](https://bve.retrograde.tools) is the desktop app in your browser: the players, the recorder and its record tape, the switcher, the mixer, the viewers and the editor. Press **Launch in browser** on its start page. The emulator starts by itself. Use a recent Chrome or Edge: they do the most (see Your Video Files).

Most of this manual is true for it too. These are the differences.

### Your Video Files

- **Load...** on a player opens a file dialog. You can also drop a file on a player.
- The browser plays the files as they are. It makes no preview copies, so it plays only what it can play itself: H.264, HEVC on some computers, VP8, VP9 and AV1 video, AAC, MP3, Opus, FLAC and WAV sound, in MP4, MOV, WebM or WAV files. For a file it cannot play, such as ProRes, DV or MPEG-2, the player says so. Convert such a file to H.264 in MP4, or use the desktop app.
- The browser plays the first sound stream of a file only. Its channels are the player's tracks.
- An interlaced HD video plays as whole frames, not as a picture for each field.
- Chrome and Edge remember the files that you chose. After a reload, a bar at the bottom of the page lists them. Press **Allow access** to let the page read them again. Other browsers cannot open a file by themselves: press **Find files...** in the bar and choose the files again, or load or drop them again on their players. The same file, with the same name, size and date, is the same tape.

### File Menu

The browser has no menu bar for the app, so the commands of the desktop's File and Tape menus are in the **File** menu at the left of the top bar: Open project, Save project, Save project as, Black tape, Undo last recording and Redo recording. The shortcuts are the same as on the desktop (Ctrl+S, or Cmd+S on a Mac, and so on). The browser keeps Ctrl+1 to Ctrl+8 for its tabs: use the buttons in the top bar to show and hide the sections.

**Save project** saves a `.bveproj` file, the same as the desktop app's. In Chrome and Edge it asks where the first time and then saves to the same file. Other browsers download a new copy each time. **Open project** opens a project from the desktop app too. Its video files are found by their names: choose them with **Find files...**.

### Not in the Web Version

- **Export** of the tape. Use the desktop app, or open the project there.
- The **DeckLink** output and the **floppy folder**. The emulator still has its floppy disks.
- **AX1**, the live MAXINE! Studio key, and **KEY ON**. AX1 is black. AX2, bars and tone, works.
- The **Speed Editor**. Use the desktop app.

The record tape, the settings and the editor's memory stay in the browser that you use. Clearing the site's data in the browser erases them. On a phone, the app starts with only the editor's display and keyboard. Turn the other sections on in the top bar, which scrolls sideways.
