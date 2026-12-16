# BVE-9100 Emulator

Runs the original software of the **Sony BVE-9100** edit controller, with virtual tape decks, a switcher and an audio mixer attached.

**Try it in your browser at [bve.retrograde.tools](https://bve.retrograde.tools)**, with your own video files on its players. The desktop app also exports the tape, plays every format and has the DeckLink output and the MAXINE! key (see [Web Version](docs/manual.md#web-version)).

![The desktop app during AUTO REC](docs/desktop.png)

## The desktop app

- Your video files as tape decks P1-P3
- A recorder with pre-read: preview, record single edits, or assemble the whole EDL with AUTO REC
- A switcher and a four-track audio mixer, run by the editor
- Export to ProRes 422 HQ or H.264
- Titles from [MAXINE! Studio](https://github.com/jdanna/MaxineStudio), keyed live over the program
- The recorder's picture on a Blackmagic DeckLink card, as NTSC video
- A Blackmagic DaVinci Resolve Speed Editor as a second keyboard, with its jog wheel as the search dial
- Three on-screen keyboards: the BKE-9400, a compact one and the BBC's non-QWERTY layout

## Get the app

[Download the latest release](https://github.com/jdanna/BVE9100/releases/latest) for Apple Silicon Macs, Windows or Linux.

The apps aren't signed, so the first start needs your permission:

- **Mac:** try to open the app, then System Settings > Privacy & Security > Open Anyway.
- **Windows:** run the installer, then More info > Run anyway.
- **Linux:** make the AppImage executable (`chmod +x`), then open it. It needs nothing else installed.

## Make your first edit

1. Drop a video on P1, P2 or P3.
2. Press **Black tape...** to put a tape in the recorder. Leave some tape before your first edit for the pre-roll.
3. Select the player, find your shot and press **MARK IN**. Do the same on R, then set a duration.
4. Press **PREVIEW** to rehearse the edit and **CTRL+REC** to record it.
5. Press **Export...** to save the tape as a file.

The [manual](docs/manual.md) covers the keyboard, AUTO REC, switcher and mixer events, keying, GPI and remote control.

## Build it

You need macOS or Linux, Node.js, Python 3 and a C++ compiler.

```sh
brew install lhasa cmake ffmpeg                 # macOS
sudo apt install lhasa cmake g++ unzip ffmpeg   # Debian, Ubuntu

./tools/unpack_ref.sh          # once: unpacks the Sony installer disks
npm start                      # the emulator in your browser, at http://127.0.0.1:8090

npm --prefix desktop install   # once
npm run app                    # the desktop app
```

## More

- [Manual](docs/manual.md)
- [Development notes](docs/development.md): how the emulator works, the web version and packaging
- Reverse-engineered [hardware](docs/hardware.md), [RS-422 protocols](docs/rs422-idc.md), [firmware](docs/firmware.md) and [keyboard codes](docs/keyboard-codes.md)

This is an independent preservation project, not affiliated with Sony.

`vendor/decklink` holds the include files of the Blackmagic Desktop Video SDK, under Blackmagic Design's licence, which is in
each file. Nothing of the SDK is linked: the DeckLink output loads Desktop Video's library at run time.
