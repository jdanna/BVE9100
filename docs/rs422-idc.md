# RS-422 interface boards and the IDC protocol

The BVE-9100 does not speak Sony 9-pin to the decks itself. Each RS-422 interface board (SIO-3 BKE-9002,
IF-263, IF-328 BKE-9012/9014, IF-342) carries an **IDC** ("intelligent device controller") sub-CPU that
runs the line protocol to the device. The 68030 talks to the IDC through dual-port RAM using short
messages. Everything below was worked out from the SRMS kernel (`supsio3`, `ptcmdidc`, `ptprdcmd`,
`intrd`/`intred`, `i_semsg`), STRAPL, MAIN, the DIAG board test, and by booting the emulator with
virtual boards and logging what the application sends. Items marked *(guess)* work with the
application but are not confirmed against hardware.

## Board window

Option slot n (0-6) is at `0x0FFF9000 + n*0x1000`. Each 4 KB window is 4 channels of 1 KB. Port letters on
the DEVICE ASSIGNMENT page follow the kernel numbering: port A = slot 0 channel 0, B = slot 0 channel 1,
E = slot 1 channel 0, and so on (28 ports, A-Z then a, b).

| Offset (per channel) | Use |
|---|---|
| `+000` | RX: the latest reply message. The kernel posts the first `+3B8` bytes of it to the requesting task |
| `+120..1FF` | replies to the periodic slots; `+3B0 + 2k` holds the offset (from `+120`) of slot k's reply, 0 or FFFF = none |
| `+200` | TX: one host message (one-shot command); writing its length to `+398` sends it |
| `+300 + 0x20*k` | periodic command slot k = 1..3; length at `+398 + 2k`, period at `+390 + 2k` (high byte = fields) |
| `+380` (w) | host command: 3 = reset channel, 2 = acknowledge error |
| `+382` (w) | line format, kernel writes 0x0A77 |
| `+384` / `+386` (w) | interrupt vectors: reply ready (0x60 + 2·port) / error or time-out (0x61 + 2·port) |
| `+3A0` (w) | channel status: bit 15 present, bits 8-9 ready; `+3A1` = error code after a failure |
| `+3B8` (w) | length of the RX message |
| board `+3C0` (w) | 1 = start, 3 = reset |
| board `+3FC` (w) | firmware version |
| board `+3FE` (w) | board ID: `0x2xxx` = RS-422 board, bits 0-3 = channels fitted (`0x100F` = SIO-4 RS-232) |

## Messages

`[type, len, cmd, sub, data...]`. Type 0x02 is a normal message. The application's message constants carry
no checksum (the kernel copies one extra byte). Replies use the same layout with the command byte plus
0x10 (`09 00` → `19 00`, `61 20` → `71 20`).

In the RX area the first byte is a result code that STRAPL dispatches on: 4 = reply to the pending
command, 2 = data message for the device-class handler, 5 / 0xFF = error.

### IDC housekeeping (any device class)

| Message | Meaning |
|---|---|
| `09 00` → `19 00 TT TT` | status poll (periodic slot 3); TT TT = IDC device type, see below |
| `09 01` → `19 01 vv vv` | IDC version (DIAG) |
| `08 00` → `18 00 xx xx` | device state poll (slot 3, every 31 fields once a device is found) |
| `01 00 00` | mode set at start-up *(reply: ack)* |
| `42 xx yy`, `23 00`, `43 20 ...` | parameter set-up; `43 20` downloads the VTR model table from `VTRC30.IDT` / `VTRC25.IDT` |

### IDC device type word (reply to `09 00`)

| Type | Device class shown on DEVICE ASSIGNMENT |
|---|---|
| `01xx` | VTR |
| `02xx` | ATR |
| `03xx` | DISP |
| `1xxx` | SW'ER (video switcher) |
| `2xxx` | GPI |
| `3xxx` | DME |
| `4xxx` | CHANGER |
| `5xxx` | COLOR |
| `Exxx` | DISK |

### VTR

Status sense runs in periodic slot 2 every field: `61 20 1F` (data byte = mask of blocks wanted). Reply:

```
02 len 71 20 mask
  bit0: tc-type (bit7 set = no '.' after TC, bit6 set = drop-frame tape), frame count (4 bytes, big-endian), 4 more bytes
  bit1: s0, s1   s0 = 0xC0 when the IDC is talking to the deck and the deck is in remote
                 (0x80 alone shows LOCL / TOUT, otherwise XXXX); s1 = transport:
                 04 STOP, 0C FF, 0D REW, 10 forward (var/jog), 11 reverse, 12 STILL
  bit2: 2 bytes (unknown)
  bit3: servo group, play code, lock, extra (02 12 20 00 shows PLAY)
  bit4: 1 byte (unknown)
```

Drop frame belongs to the tape: with bit 6 set the editor converts that deck's count by drop-frame rules, and the points it
sends the deck (cue, edit in) are counts of the same kind, so 01:00:00;00 is 107892 and 01:01:00;00 goes to ;02. The last column
of the deck's line shows `d` / `n`, as a capital when the tape differs from the editor's FRAME CONTROL MODE (INIT MENU 1, item
5), which is at 0x00806033 in the battery SRAM (1 = drop-frame). The recorder follows that setting unless told otherwise
(`POST /devices/A`: `df 1`, `df 0`, `df auto`); the players' tapes are non-drop. `/devices` has `df` for each deck, `/status`
the setting as `drop_frame`.

Transport commands seen from the keyboard:

| Key | Message |
|---|---|
| STOP | `20 00` |
| PLAY | `20 01` |
| STILL | `20 03` |
| FF | `20 06` |
| REW | `20 07` |

| SHTL | `20 12` (dial speed messages not captured yet) |
| JOG | `20 10` |
| GO TO (deck selected, timecode typed, SET IN, GO TO) | `22 05` + target as a 4-byte frame count |
| SLOW | `20 11 00 14` |

`61 10 01` is polled too; the emulator answers with a `71 10` data message (24 bytes, contents guessed).

Variable speed and search (data = `[direction 0x80 = reverse, magnitude]`):

| Command | Meaning |
|---|---|
| `20 10 dd nn` | JOG mode |
| `20 20 dd nn` | jog step of nn frames (sent per dial movement) |
| `20 11 dd nn` | variable speed (SLOW, DMC dial mode) |
| `20 12 dd nn` | shuttle; nn grows with the dial position |

Speeds follow the Sony 9-pin curve 10^(nn/32 - 2) x play speed (an assumption; nn = 64 is play speed).

#### Edit sequences (PREVIEW, CTRL+REC single edit, AUTO REC)

The edit is run by the IDCs on a shared timeline; AUTOX drives it and waits on the status reply's servo
block, whose first byte (low nibble) is the sequencer phase:

| Phase / code | Meaning |
|---|---|
| `02` + `08` | cueing |
| `02` + `10` | parked at the cue point |
| `03 14` | parked and locked to the start timeline (`20` in place of `14` in AUTO REC) |
| `04 14` | rolling in sync, and after `23 01` "sequence ended" |
| `00` | idle |
| bit 3 | error |

Message flow for one edit (R recorder, P1 player):

1. Set-up per deck: `40 00 <now>`, `21 08`, `42 04 ..`, `42 06 <bit7 = record armed>`, `40 10 <pre-roll 150>`,
   `40 11`, `40 01 <rec in> <rec in>`, `40 02 <rec out>`, `40 03 <rec out + post-roll>`,
   `40 05 <this deck's in> <in>`, `42 01`, `42 03 xx`.
2. Recorder only: `41 01 <frame> <action>` timed events (10 = ?, 12 = record on at the in point, 11 = record
   off at the out point).
3. `22 14 00 08`: cue to in point minus pre-roll; AUTOX waits for phase 2 / code 10 ("parked").
4. `60 03`: data reply `70 03` + 4 bytes: the deck's position on the edit timeline as a frame count. The
   timeline is counted in the recorder's timecode, so a deck at tape position p stands at
   p - (its in point, `40 05`) + (recorder in, `40 01`); parked decks all report the same value. Answering the
   raw tape position only works while source and recorder in points are equal: otherwise AUTOX counts the
   timeline in the player's timecode and waits for the recorder to roll that much later. Without a data reply
   AUTOX reports CANNOT EXECUTE. The `60 xx` / `70 xx` reply sizes come from a table in CMNDB (0xD002E3A6).
5. `40 00 <start timeline>`: the same value for every deck, the timeline position minus a few frames. The IDC
   counts it up one per frame and rolls the deck when it reaches the deck's parked timeline position (so all
   decks roll together); AUTOX waits for phase 3 / code 14 first.
6. Rolling: phase 4 / code 14. The editor's own clock runs the edit (one tick per frame, see below) and sends
   `23 01` at the end of the post-roll; the deck stops and keeps reporting phase 4 / 14 ("ended").
7. `23 00` releases the decks (idle); `60 02` / `60 04` are read; STOP follows. `23 00` during a roll (ALL STOP)
   aborts the sequence.

AUTO REC runs the list with a protocol of its own, whatever the INIT settings. One pass does as many consecutive edits as it
can, and the deck gets a list of what it has to run in it:

1. The same set-up as above, the recorder's `12` and `11` events for the whole pass.
2. `40 31` clears the deck's list and `22 20 00` starts the pass. From here the second byte of the servo block is `20` in
   phases 2, 3 and 4 (`02 20 08`, `02 20 10`, `03 20`, `04 20`). In phase 2 that is how AUTOX tells a deck of this pass: one
   that reports `00` there is dropped, and the pass ends before its first edit.
3. `40 30 <flags> <speed> <rec in> <rec out> <rec out + post-roll> <this deck's in> ..` for each of the deck's edits. The first
   one cues it; the next can come while it cues or rolls, and the deck cues to them by itself in the gaps. The recorder gets
   one for the whole pass. `40 32` (jump segments, for consecutive edits of one player in one pass) comes only to decks with
   bit 3 of byte 22 of their device information (`71 10`); the virtual decks do without.
4. `60 03`, then `40 00` to every deck as soon as the first ones are parked: a player of a later edit may still be cueing and
   has to keep count of the timeline.
5. `23 01` follows within the second and here means "end when the list is done", each deck after its own last post-roll.
6. `23 10 <flags> <recorder frame>` ends the pass early, before the edit at that frame, with `40 31` for the decks and
   `41 00` / `41 01` `.. .. 06 <frame>` for the switcher and the mixer (drop the events from there on).

The crosspoints of an edit that joins a pass are sent on its in point; those of the first one come a frame ahead.

The editor's timing comes from the SPF reference interrupt (vector 0x5B): it must arrive once per frame
(29.97 Hz), not once per field. With a per-field interrupt the editor's clock runs twice as fast and every
edit ends early with CANNOT EXECUTE / NOT READY.

#### Search dial

The BKE-9400A dial is not a key code. The keyboard sub-CPU keeps a counter in the DSC-63 keyboard mailbox RAM;
the kernel's `dialstat()` returns `(word at 0x0D01CA00 + p) << 16 | (word at 0x0D01CA02 + p)` with
p = word at 0x0D01CBE0. The high word's top bits give the dial mode (0x2000 SHTL, 0x4000 JOG, 0x8000 DMC, set
by those keys); MANCNT only uses the counter when the mode matches. The emulator keeps the counter
(`POST /dial` with signed counts, `--dial CYCLE:COUNTS`), and the UI's dial sends 120 counts per turn.

### Switcher

With a SW'ER IDC on the port chosen as switcher, slot 1 polls the switcher every 3 fields: `64 80` for
type words with bit 0x40 clear, `6C 80 00 83` with it set. Both are answered by
`7C 80 00 flags status(2) [bit0: 4 bytes] [bit1: 2 bytes] [bit7: 2 bytes]`; status 0 = no fault. At
start-up the editor also sends `42 00 00`, `4F 44 0F FF`, `24 1F 00 FF 00 FF 00 FF` and `21 40 00 02 00 FF FF`.
Every other switcher command is answered with its command byte + 0x10.

Switcher commands (data after the `type len` header):

| Command | Meaning |
|---|---|
| `21 40 00 02 00 FF xx` | Live crosspoint: put source `xx` on program now (source keys with MONITOR SELECT = PGM; `FF` = none) |
| `41 00 00 02 07` | Clear the event list of the next preview / edit |
| `41 40 FL 02 <frame:4> t k A f B FF` | Crosspoint event at timeline frame: `t` 0 = cut to `A`; 4 = mix, 8 = wipe, `A` on program, `B` on preset. `k` and `f` are `FF` without a key (see Key edits) |
| `41 50 FL 02 <frame:4> w <rate:2>` | Start the transition at timeline frame, rate in fields. `w`: 04 the background, 02 the key, 01 the whole picture |
| `41 60 FL 02 <frame:4> hi lo FF FF` | Wipe pattern |
| `40 00 <frame:4>` | Start the timeline at this frame (the same start the VTRs get) |
| `24 10 00 03 00 01 00 01` / `24 18 ...` | At the roll / at the end of the preview or edit |

Crosspoint numbers are the editor's XPT ASSIGN values (INIT > ASSIGN, VIDEO EFF); the defaults are R = 1, P1 = 2,
P2 = 3, P3 = 4. AX1, AX2 and BLK, on the assignment's second page, start unassigned and are then sent as `FF`. The
emulator sets them to 8, 9 and 10 at boot while they are unassigned. They are kept in the battery SRAM as 5-byte
records (video EFF, video MON, audio EFF, audio MON, -) for P1-P12, AX1, AX2, BLK and EFF, AX1's at 0x00806156,
with `FF` = unassigned and no checksum. A DISS from
P1 to R at the in point gives `41 40` (cut to 2) and `41 40` with `t` = 4, `A` = 2, `B` = 1 plus `41 50` with the
rate, all at the in-point frame. Events stored with SWMEM go another way, see below.

#### Key edits

With a key, `f` is the crosspoint of its fill and `A` the background. Bit 0x40 of `k` says that what the transition moves is on before
it. `t` is 04 for a key that mixes, 08 for one that wipes; bit 0 (05) is a fade of the whole picture, with `B` = black. From
R as background and AX1 as foreground, at one second:

| Editor | `41 40`: `t k A f B` | `41 50`: `w rate` |
|---|---|---|
| CUT IN | `04 78 01 08 FF` | none |
| MIX IN (F2) | `04 38 01 08 FF` | `02 00 3C` at the in point |
| MIX OUT | `04 78 01 08 FF` | `02 00 3C` |
| WIPE IN | `08 38 01 08 FF` | `02 00 3C`, with a `41 60` pattern |
| FADE IN (F4) | `05 38 01 08 0A` | `01 00 3C` at the in point |
| FADE OUT | `05 78 01 08 0A` | `01 00 3C`, to end at the out point |

CUT OUT is a plain cut to the background. A plain cut or a live crosspoint takes the key off and the picture up again.

#### SWMEM and MXMEM: dialogue libraries and learned events

The editor gets the SWMEM and MXMEM menus from a "dialogue" library per device: SWDLG2.OBJ (text at 0xC4000000, data at
0xD4000000) and MXDLG2.OBJ (0xC2000000 / 0xD2000000) on system disk 2. Sony's disk carries empty ones, which answer
UNSUPPORTED FUNCTION; an option disk per switcher or mixer family overwrote them (the VSP-8000 mixer's is in
`ref/SS01CS_1.ZIP`, the switcher ones are not found). `tools/mkdlg.py` writes our own, for what the virtual devices
can do, and `tools/unpack_ref.sh` puts them on `work/sys2.img`:

| Menu | Bank | Entry |
|---|---|---|
| SWMEM | M/E 1 | F1 CUT or F2 MIX takes the preset bus. F3 KEY CUT or F4 KEY MIX turns the key on, the next one off; the fill is AX1. F5 FADE BLK fades the picture to black, the next one up. SOURCE # puts a crosspoint on the preset bus |
| MXMEM | (one) | CH-1 to CH-4 or ALL CH go to the preset source at the rate (0 = cut); SOURCE # sets it, 10 is silence |

The payload of an effect is `[3][1][0][effect: 0 CUT, 1 MIX, 2 KEY CUT, 3 KEY MIX, 4 FADE BLK]`. The first version of the
library had two banks, M/E (0) and KEY (1), with CUT (0) and FADE (1); the switcher still runs events stored with it.

**Why the key is in M/E 1.** The firmware draws the SET EFF menu from the library alone. STRTUP loads `SWDLG2.OBJ` at a fixed
place for every switcher (it is in `BOOT.MAP`), and MDISP takes the bank keys and names, the effect keys and their names from
its descriptor and string table (`tools/mkdlg.py`: descriptor +08 / +0A banks, +22 effect keys; strings 0-7 and 8-15 bank
names, 50-57 and 58-65 effect names). The virtual switcher answers `63 40` / `63 44` with zeros and keeps the type word `1041`,
and the menu shows what the library gives all the same. Nothing that it reports puts a bank or an effect key in the menu. The User's Guide (BZE-9101/9102, vol. 1, section 4-3) gives Sony's own layout for its E-FILE switchers, the
BVS-3000 series: one bank, ME 1 (the SWMEM ASSIGN page "shows no keys, because these devices have only one bank"), and SET EFF
offers `SWMEM-SET EFF ME1 REGISTER # = X?` with F1 AUTO TRAN, F2 DSK MIX and F3 FADE BLK. Our library follows that layout,
with the key under ME1.

**Event 0, the panel.** In the guide, event 0 of an edit's SWMEM events is the "initial data of the switcher panel". "At the
first STOR ED of an edit's events, the editor reads the data set on the switcher panel as event 0, and stores the event as
event 1." With the BVS-3000, register 9 of the E-FILE holds event 0 ("do not use number 9 for a register recall, as the
system uses it for event 0"). The guide changes event 0 with SWMEM, RECAL (SHIFT+0), 0, ENTER, the panel, SET IN, ENTER
and STOR ED. In the emulator, SHIFT+0 (`80 70`) in SWMEM shows no prompt, and STOR ED then says DEFINE EFFECT. On the wire:

1. `2E 00 <banks:2> <register:2>`: read the panel into the register. With our library the register is always 0, for every
   edit.
2. `69 20 <part> 00 80 <n> 00 00` for n = 0-8. The virtual switcher answers `79 20 <part> 00 80 <n> 00 00` (nothing). An
   answer with data makes the editor ask for parts 0-4 of each n. What it wants is not known; the EDL keeps no panel data.
3. Before each preview or edit with events: `2C 00 00 00 <banks:2> <register:2>`, put the register back on the panel.

So the panel is the switcher's, in its register, and the edits share it. The virtual switcher keeps M/E 1, the preset bus,
the next transition and its rate, the wipe pattern, the key and its fill, the fade to black and the desktop app's KEY ON
(`dsk`) in its registers, in memory. After a recall, the edit's own cuts leave the preset bus alone, so that a CUT event
takes the bus as the panel had it. Without a recall, the preset bus holds the recorder (1) at the start of every preview or
edit, unless the edit is a dissolve or a wipe.

A key that a SWMEM event, a register or the remote `key` put on stays on until the next key event. Only the key of a KEY
edit goes off at the edit's next crosspoint without a key (CUT OUT). A live crosspoint (`21 40`) takes any key off. Before,
every crosspoint without a key took the key off. The edit's crosspoint at the in point acts one frame after the point in a
preview, and in an edit that AUTO REC joins to the one before. So a KEY CUT at the in point put the key on for one frame.

Library entry points, as pointers in the text header (C arguments on the stack, result in D7): +4E descriptor, +52 string
table, +5A show(payload, text), +66 trim limits, +6E recall(record, payload) for a register, +7A trans(lib, record, payload)
for a transition, +8A called when SET EFF has picked a bank. `tools/mkdlg.py` names the descriptor fields it uses.

The events are only sent when all of these hold:

* the device's type word says it can learn: bit 0x40 for a switcher (`1041`), 0x800 with 0x600 for a mixer (`1A00`);
* LRN MODE is on and the banks are active: 0xD0079CAF bit 0 and 0xD0079CAE (switcher), 0xD0079CF0 bit 0 and 0xD0079CEF (mixer).
  They are reset at every boot; `hle_control_modes()` in `src/machine.cpp` sets them (`--no-swmem` does not);
* the start-up questions are answered (`LearnPort` in `src/devices/idc_peers.cpp`), or the editor repeats them for ever.

Commands, with the mixer's `sub` one higher (`49 11`, `2C 11`, `6C 81` ...):

| Command | Meaning |
|---|---|
| `63 40 <bank bit:2>`, `63 44 ...`, `63 00 07 11` | What each bank can do; all zero is accepted |
| `6C 80 00 83` | Status. Word at +6: 0F00 = busy. Word at +12: 00 idle, 20 events set up, 40 running. Word at +14: last effect learned on the device's panel, FFFF = none (0 makes the editor ask for effect 0 for ever) |
| `2F 00 00 10 <banks:2>` / `2F 00 00 00 ...` | SWMEM opened / left |
| `2E 00 <banks:2> <register:2>` | Read your panel into the register (the first STOR ED, event 0). Status must go busy (0800) and back |
| `69 20 ...` / `6E 20 ...` / `69 10 ...` | Fetch learned effects; answered as empty |
| `2C 20 00 00 <event>` | The event just entered, sent once at STOR ED |
| `49 10 <part> <60 bytes>` | The events of the next preview or edit, in parts |
| `2C 00 00 00 <banks:2> <register:2>` | Put the register back on the panel and set the events up; busy, then state 20 |
| `2C 10 <in:4> <out:4>` | Run them from this frame; state 40, idle after the out point |
| `2C 1E`, `2C 1F` | Stop, clear |

The list: `[length:2][count:2][0:4]`, then per event `[length:2][1 transition, 2 register][bank][fields after the in point:4]`,
the rate in fields (2) or the register, and the library's payload, ours being `[3][1 transition, 2 source][bank][value]`.

### Audio mixer

Bits `0600` of the IDC type word make a device an audio mixer. A pure one (`1200`, or `1A00` with MXMEM events) on the port assigned to MIXER1 shows
RDY. It is sent crosspoints only with PVW MODE and MON SEL set (MIXER LOCAL > CTRL MODE; 0xD0079CEC = 3 and 0xD0079CED = 1
are LINE); until then every channel gets `FF`. The four channels A1-A4 are the record tracks.

| Command | Meaning |
|---|---|
| `21 41 FL 01 a1 a2 a3 a4 [84 21]` | Live crosspoints, one per channel (`FE` or `E0` = leave, `FF` = none), and the routing word |
| `41 41 FL 02 <frame:4> a1 a2 a3 a4 84 21` | Timed crosspoints, program bus |
| `41 43 FL 02 <frame:4> a1 a2 a3 a4 84 21` | Timed crosspoints, preset bus |
| `41 51 FL 02 <frame:4> 03 <rate:2> FF FF 00 00` | Crossfade from program to preset, rate in fields |
| `21 49` / `41 49` with `F2 F2 F2 F2` (or `F0`) | Not known (per channel); acknowledged only |
| `41 01 00 03 07` | Clear the event list, before and after each preview or edit and after ALL STOP |
| `40 00`, `24 10` / `24 18` | As on the switcher |

A timed cut can come while other channels crossfade: an edit on V, A1 and A2 can send `E0 E0 01 01` at the in point, which puts
A3 and A4 on the recorder and must leave the crossfade on A1 and A2 alone.

The routing word has one hex digit per channel, A1 first, with the source tracks it takes: 8 = track 1 ... 1 = track 4, so
`8421` is straight. This edition of the software never sends another one (AUD ASIGN answers UNSUPPORTED FUNCTION).

Timed crosspoints, on the mixer and the switcher alike, carry the frame before the edit point and act at the edit point; the
transition events carry the edit point itself. Split edits show it: the recorder's own event for the video coming in is at
the in point, the switcher's cut one frame earlier. In a preview the crosspoints carry the edit point too, the same frame as
their transition, and have to act before it.

The recorder's timed event `41 01 <frame:4> 10 <tracks> 00` enables tracks: `40` + `10` for V and `01` `02` `04` `08` for A1-A4.
One comes well before record-on; a split edit has a second one where the late tracks join.

Assignments are in the battery SRAM: the device on port A is at 0x00806088, then every 5 bytes (`01` VTR, `14` switcher, `11`
MIXER1, `30` MIXER2, `FF` none). The source records with the crosspoints are interleaved with them, R's at 0x00806089.
At boot the emulator assigns its mixer's port to MIXER1 and gives R and P1-P3 the audio crosspoints 1-4 where nothing is
set, and sets both control modes to LINE (`hle_mixer_defaults()` in `src/machine.cpp`).

Faders, mutes and a patch for each deck are the virtual mixer's own, set with `POST /devices/F`: `fader 1 -6` (dB, -90 =
off), `mute 3 1`, `patch C 8811` (routing word). The as-run log has every change made during a
recording.

## Emulator

`src/devices/rs422.cpp` implements the board (window, one-shot and periodic slots, vectors);
`src/devices/idc_peers.cpp` holds the IDC behaviour and the virtual devices. By default the emulator fits
VTRs on ports A-D, a switcher on port E and an audio mixer on port F (`--device P=KIND[:TYPE]`, `--no-devices`). After the first
boot with devices, assign them once: INIT, F3 (ASSIGN), F7, F4 (DFLT ALL), YES. This gives R = A,
P1-P3 = B-D and is kept in SRAM.

HTTP: `GET /devices` returns each device's state. `POST /devices/<port>` with a body of `play`, `stop`,
`ff`, `rew`, `still`, `rec`, `eject`, `load`, `goto <frame>` (VTR) or `pgm N`, `pst N`, `cut`, `auto [frames]`,
`trans cut|mix|wipe`, `rate N` (switcher) drives a device from outside the editor. The virtual switcher runs the
event list on its timeline and counts every take (`take.n` in `/devices`, with type, from, to and length).
