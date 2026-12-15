# Manual

## Decks and Tapes

Load a video on P1, P2 or P3. The timecode under a player is that of its first picture. Change it to match your source.

**Black tape...** makes a tape for the recorder, black with timecode. Choose drop-frame or non-drop timecode to match the editor's own setting (INIT, MENU 1, FRAME CONTROL MODE).

**Tape** shows what is on the tape, and **PGM** what would be recorded. **Undo rec** takes the last recording off again.

Only what the record deck records goes on the tape. Previews, and edits that are only stored in the EDL, do not. Sound is recorded only from decks at play speed, and wipes are recorded as dissolves.

**File > Save Project** keeps the tape, the loaded media and the mixer. The EDL stays in the editor's own memory.

## Editing

- **Transport:** select a deck (R or P1-P6), then PLAY, STOP, STILL, FF, REW, SLOW or the search dial.
- **Go to a timecode:** type it, press **SET IN**, then **GO TO**.
- **Mark an edit:** press **MARK IN** and **MARK OUT**, or type a timecode and press **SET IN** or **SET OUT**. Then choose CUT, DISS or WIPE.
- **Preview and record:** **PREVIEW** rehearses the edit, **CTRL+REC** records it and **ALL STOP** aborts.
- **Store and recall:** **CTRL+3** (STOR ED) stores the edit in the EDL. To recall one, type its number and press **BS**.
- **Record the whole EDL:** **AUTO REC** (SHIFT+E), ENTER, ENTER.
- **Pre-read:** R is a source too. Dissolve from R to a player to dissolve out of the previous edit.

### Switcher and Mixer Events

An edit can cut or fade the M/E, the key and the mixer's channels at set times.

1. Press SWMEM (SHIFT+MOD EVENT) for the switcher, or MXMEM (SHIFT+DEL EVENT) for the mixer.
2. Press **F4** (SET EFF). On the switcher, pick M/E or KEY.
3. Press CUT, or FADE and a length, or type a source number: 1 is R, 2-4 are P1-P3, 8 is AX1, 9 is AX2 and 10 is black or silence.
4. Press **ENTER**, type the record time, then **SET IN** and **STOR ED**.

A second event on the key takes it off again. **BS** and **FS** step through the events, and **RET** leaves the menu.

## AX1 and AX2

**AX2** is SMPTE color bars, with 1 kHz tone at -20 dBFS on all four tracks.

**AX1** is the live output of MAXINE! Studio, running on the same Mac with its live feed on.

- **KEY ON** keys it over the program. The key is recorded with the program.
- KEY edits with AX1 as the foreground do the same from the EDL. MIX IN (F2) fades the key in over the background, and FADE IN (F4) brings the whole keyed picture up from black.
- Each recording keeps its own copy of the titles in `~/Movies/BVE-9100 keys`, so the tape doesn't need the MAXINE! afterwards.

## GPI

GPI events in an edit, and TEST FIRE in GPI mode, fire the editor's four GPI outputs. They trigger the MAXINE! emulator on the same computer: GPI-0 is MAXINE input 1, GPI-1 is input 2, and so on.

## Keyboard

The small top legend on a key is its SHIFT function and the bottom legend its CTRL function. Hold Shift or Ctrl on your own keyboard, or click SHIFT or CTRL before the key.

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

### Search Dial

Press **JOG**, **SHTL** or **DMC**, then drag the dial or scroll over it. In shuttle, the further you drag, the faster the deck winds. The dial stays with its deck when you select another one. Press JOG or SHTL again to take it along, as on the real machine.

## Screen Colors

**Palette** edits the editor's 16 colors. Pick your own or load a preset, then press **Inject into SRAM** to apply them. INIT > LAYOUT sets which color each part of the screen uses.

## Assigning the Decks

A new machine has its decks assigned. After a factory reset, assign them once:

1. Press **INIT**, then **F3** (ASSIGN).
2. Press **F7** for the second page, then **F4** (DFLT ALL) and **YES**.
3. Press **RET** until you are back on the edit page.
