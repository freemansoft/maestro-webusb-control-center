# Pololu Maestro Control Center for the web

A browser version of Pololu's Maestro Control Center, talking to the Maestro
over WebUSB. Work in progress: the Micro Maestro 6 and the Mini Maestro 18 have
been tried on boards; the Mini Maestro 12 and 24 use the same code but haven't.

## Status

- `web/` is the web app, plain HTML and JavaScript modules with no build step:
  - `index.html` and `style.css`: the page, with four tabs: **Control**
    (sliders, output buttons, input readings and a Mini's PWM output, each
    channel with its live position or state), **Sequences**, **Script** (the
    script editor, upload and run) and **Settings** (device, channels and
    settings files, stored on the Maestro). The status bar under the title
    shows the latest message and, on every tab, whether the script is running
    and the Maestro's errors; the log is folded under every tab;
  - `app.js`: connecting, the shared status poll, saving and redrawing;
    `tabs.js`: the tabs. Panels don't import each other: what one needs
    from another (stopping playback, putting a script in the editor) is
    passed to every panel in `ctx` by `app.js`; `device-status.js`: the
    script and error line in the status bar;
  - `device-panel.js`, `channels-panel.js`, `controls-panel.js`: the device
    settings, the stored channel settings, and the Control tab;
  - `sequences-panel.js`, `sequence-clipboard.js`, `sequence-player.js` and
    `sequence-file.js`: the Sequences tab, its Copy frames and Paste frames,
    playing a sequence from the page, and the sequence data, files and
    fitting to a Maestro's channels and limits (no page code in the last
    two);
  - `file-panel.js` and `settings-file.js`: exporting and importing Pololu
    Maestro Control Center settings files (the page, and the file format with
    no page code); `extras.js` keeps what a file holds that the Maestro doesn't
    (channel names, sequences, the script's source) in the browser;
  - `script-compiler.js`: compiles Pololu's script language to Maestro
    bytecode, with the subroutine table and SCRIPT_CRC (no USB or page code;
    tested by `node --test` against Pololu's compiler, see
    `tests/script-compiler.test.mjs`); `script-commands.js`: every command,
    its stack effect and what it does, for the Script tab's command list and
    the doc; `scripts-panel.js`: the Script tab; `script-file.js`: opening
    and saving script files; `sequence-script.js`: sequences made into a
    script (no page code); `script-listing.js`: the listing, and which
    source line an address is on; `stack-analyzer.js`: the stack column,
    an experimental static stack analysis: what's on the stack after each
    line, worked out without running the script (no USB or page code);
  - `ui.js`: small helpers the panels share (reporting failures, the
    detect-baud warning, help folds, tables, downloads, file choosers, the
    replace-or-add question when loading or pasting);
    `icons.js`: the buttons' SVG icons, icon-only buttons and buttons with
    icons before their text;
  - `build-info.js`: which build is running, from `version.txt`, for the
    status bar;
  - `connection.js`: WebUSB support check, device picker, opening the device,
    noticing an unplug;
  - `maestro.js`: the Maestro's USB protocol, with no page code, including
    script upload, start, stop, step and restart. Each operation (a save, a
    status read, slider moves, an upload) runs on its own, never interleaved
    with another;
  - `maestro-settings.js`: what the stored settings mean and the units
    people edit them in (servo fields, mode settings, target limits, PWM and
    input units, serial modes), with no USB or page code, for the panels and
    the settings and sequence files;
  - `firmware.html` and `firmware-page.js`: the firmware upgrade page
    (experimental). Its steps unlock one at a time: connect, save the
    settings, choose a firmware file that checks out, confirm it's safe, type
    the Maestro's name. Then it restarts the Maestro in its bootloader,
    connects to the bootloader's serial port, erases, installs and shows the
    new version. `firmware-file.js` checks Pololu's firmware files (no USB or
    page code); `bootloader.js` speaks the bootloader's serial protocol over
    Web Serial (no page code); `firmware-steps.js` has the page's decisions
    and text (which steps are unlocked, the port checks, the result; no page
    code); `firmware-panel.js` is the Settings tab's
    Firmware fold, which links to the page;
  - `models/`: one file per Maestro model with everything that differs
    between them (channels, modes and how they're stored, timing, script
    limits, how status is read, the PWM channel, which inputs are analog, and
    settings only one model has, such as the Mini 24's pull-ups);
    `models/index.js` finds the model by USB product ID,
    `models/servo-status.js` decodes the per-channel status record every
    model shares, and `models/script-limits.js` holds the script language's
    limits on the Micro and the Minis, for the models, the compiler and the
    stack analyzer.

  It connects to a Maestro and shows its stored settings and live channel
  status. It writes only when you ask:
  - targets (SET_TARGET 0x85): a slider per Servo channel, off until you turn
    it on, and Low/High buttons per Output channel, always inside the
    channel's stored min and max;
  - on a Mini Maestro, the hardware PWM output (SET_PWM 0x8A), while its
    channel (8 on the Mini 12, 12 on the 18 and 24) is an Output: on or off, a
    frequency (47.1, 11.8 or 2.94 kHz) and a duty from 0 to 100%;
  - stored settings (SET_PARAMETER 0x82, then REINITIALIZE 0x90): the device
    settings (serial mode, fixed baud rate, serial timeout, CRC, never sleep,
    device number, Mini SSC offset, servos available and servo period on the
    Micro, servo period and multiplier on a Mini, pull-ups on the Mini 24),
    each channel's mode (Servo, Input or Output, and Servo Multiplied on a
    Mini), each servo's home, min, max,
    neutral, range, speed and accel, and each output's home (low, no change
    or high). Reinitializing turns every servo and output off for a moment;
    the page then sends each one back to its target, except a channel whose
    mode changed. When the script runs at startup, reinitializing starts it,
    so the page leaves the targets to the script and sends none back.

  Input channels show their analog reading, or high or low on the Mini
  Maestros' digital-only inputs (channel 12 and up on the Mini 18 and 24).
  Wiring a button, switch or pot to an input, and why a button needs a
  pull-up resistor: [docs/wiring-inputs.md](docs/wiring-inputs.md). On
  a Mini, the status bar also shows performance flags. While the serial mode
  is "UART, detect baud rate", the Control, Sequences and Settings tabs warn
  that the Maestro sends no servo pulses until it receives 0xAA on RX.

  Sequences work as in Control Center, and the page plays them, not the
  Maestro. A sequence is a list of frames; each frame has a name, a
  duration, and a target for every channel: a position in µs (or off) for a
  servo, low or high for a digital output. Input channels are skipped. A
  servo value is always kept inside that channel's stored min and max: one
  below min becomes min and one above max becomes max, whether it is typed,
  loaded from a file, or was saved before the limits changed (each change is
  logged). 0 is kept, because it means off.
  - **Add current as frame** records the Maestro's current targets, set with the Control
    tab's sliders and output buttons; each frame's targets and duration can
    also be edited in place, and its play button sends that one frame now.
  - **Play** sends each frame's targets, then waits its duration, once or in a
    loop. Waits are timed in a worker, which Chrome doesn't slow down the way
    it slows timers on a page in a background tab, so playback should keep
    time while another tab is in front. The Sequences tab shows **playing**
    while a sequence runs, and the Control tab's sliders follow it.
  - **Save sequences to file** and **Load sequences from file** use the
    `<Sequences>` element of a Control Center settings file, inside a
    `<MaestroSequences>` root so Control Center can't mistake it for a
    settings file. Loading also accepts a Control Center settings file and
    takes only its sequences, replacing the ones here or adding to them.
  - **Copy frames** and **Paste frames** move frames through the clipboard
    as Control Center's Copy Frame and Paste Frame do: one line per frame, its
    name, duration (ms) and each channel's target in quarter-µs, separated by
    tabs (Pololu's SDK, `Frame.copyToClipboard`). A spreadsheet pastes that as
    rows, so frames can be edited there and copied back; frames copied in
    Control Center paste here too, fitted to this Maestro's channels and
    limits. Pasted frames replace the sequence's frames or go after them. If
    the browser won't let the page use the clipboard, a box shows the frames
    to copy, or takes the paste.
  - Saving settings, disconnecting or unplugging stops playback; each channel
    stays at its last target.
  - **Copy sequence to script** and **Copy all sequences to script** turn
    sequences into a script on the Script tab, so they run on the Maestro
    without this page, as Control Center's buttons of the same names do. The
    first replaces the script with one that plays the shown sequence over and
    over; the second adds one subroutine per sequence, each playing it once,
    to the end of the script, for the script's own code to call (for example
    when a button on an input is pressed) or to start with "Start from". Each
    frame sends only the targets that changed, through shared helper
    subroutines named after the channels they set (`set_ch_1` sets channel 1;
    `web/sequence-script.js` describes the layout); playing a
    sequence on the page and from a script send the same targets. Speed and
    acceleration come from the channel settings. Upload the script, and tick
    "Run the script when the Maestro starts up" to play without a computer.

  Settings files: **Export settings file** saves the Maestro's settings in
  Control Center's XML format. **Import settings file** shows every setting
  that would change, plus any rounding and anything not applied, and writes
  nothing until you click **Apply to Maestro**. Importing never uploads or
  starts a script: the Maestro can't give its script back, so a file's
  script, sequences and channel names are kept in the browser (the script
  goes to the Script tab) and written back on the next export. Tested against files this
  page writes and against the SDK's reader code, not yet against a file from
  Control Center itself.
- `tools/maestro_probe.py` (Micro Maestro 6 only) reads the same values from
  Python with pyusb, as a baseline to check the web page against.
- `tools/maestro_set_channel_mode.py` (Micro Maestro 6 only) sets one channel to Input, Output, or
  Servo with factory settings. This **changes stored settings**. Without
  `--write` it only shows what would change. It reinitializes the Maestro,
  which turns servos off, and doesn't send their targets back.
- `tools/maestro_usb.py` holds the constants and USB helpers both tools use.
- `tools/bytecode-reference/`: runs Pololu's script compiler on test scripts;
  its output, `golden.json`, is what the app's compiler is tested against.
- `samples/`: sample scripts for the Script tab, one plain-text file each;
  `samples/mini/` has the ones that need a Mini Maestro.
- `tests/`: `node --test` from the repository root runs them: the compiler
  against Pololu's, the script upload against a fake Micro and a fake Mini,
  saving settings against a fake Micro (each save's parameter writes, the
  Micro's mode bits and status layout, the targets sent back after a save,
  the unit encodings and the failure paths), the Mini Maestros' settings,
  status, PWM and Mini 24 pull-ups against a fake Mini (the fakes, which turn
  targets off on reinitialize as a board does, are in
  `tests/fake-maestro.mjs`), writing settings and sequences files and
  converting a file's settings to what a Maestro stores (reading files needs
  the browser's XML parser, so it isn't tested), sequence playback, replays of
  every transfer captured from a real Mini 18 (`tests/fixtures/mini18-capture.json`:
  settings and status read, a script uploaded and run, its stacks and a
  moving servo read back; `mini18-stepping.json`: a script stepped one
  instruction at a time, and run at startup across a power cycle), firmware
  files (and Pololu's own, if they're in the repository root), the
  bootloader's protocol against a fake bootloader, the firmware page's steps
  and text and the Settings tab's Firmware fold, the docs'
  command table, build info, script
  files, the samples, scripts made from sequences, and the stack column: its
  whole output for
  every sample, Pololu's examples and the scripts in
  `tests/stack-snapshots/scripts/` is saved in `tests/stack-snapshots/expected/`
  and compared line by line. When the column changes on purpose, run
  `node tests/stack-snapshots.mjs --update` and read the diff.

Tested on macOS with Chrome, a Micro Maestro 6 (firmware 1.04) and a Mini
Maestro 18 (firmware 1.02): the page opened each board and read its settings
without claiming any USB interface.
Windows and Linux have not been tried.

## Limitations

What the app can't do, and why.

- **Chrome or Edge only, served from `https://` or `localhost`.** The app
  reaches the Maestro through WebUSB, which only Chromium-based browsers
  implement; Firefox and Safari don't. Browsers allow WebUSB only on secure
  pages, so the app can't be opened as a local file.
- **Tested only on macOS.** On macOS the page needs no USB interface claim. On
  Windows, Chrome can only open interfaces that use the WinUSB driver. Pololu's
  SDK talks to the Maestro through WinUSB, so its driver probably works, but
  this hasn't been tried. On Linux the user needs permission to open the
  device, normally from a udev rule like Pololu's; that hasn't been tried
  either.
- **Mini Maestro 12 and 24 untried.** The Mini Maestros store their channel
  modes differently from the Micro and send their status in four replies. The
  model files follow Pololu's SDK, and the replies' lengths were checked on a
  Mini Maestro 18; the 12 and 24 use the same code but haven't been tried, and
  the Settings tab says so when one is connected. The Mini 24's pull-up
  setting hasn't been tried on any board.
  The Control tab's PWM control works on the Mini 18 (an LED on channel 12
  dims with the duty). The Maestro can't report its PWM setting, so the
  control always starts off.
- **Scripts are tested fully on the Micro Maestro 6, and partly on the Mini
  Maestro 18.**
  - The Script tab edits a script, compiles it as you type (errors and
    call-depth warnings with their line), opens and saves script files (Chrome
    and Edge save back to the same file; dropping a file on the editor opens
    it), uploads it, and starts it (from the beginning or a subroutine),
    stops, continues or steps it, showing the running line and the stack.
    A gray stack column beside the editor (it can be turned off) is an
    experimental static stack analysis: it shows what each line's commands
    are given and what's on the stack after it, worked out without running
    the script, and warns about lines that go wrong only when it runs: too
    few numbers for a command, too many for the stack, loops that grow or
    shrink the stack each time round, IF and ELSE leaving different depths,
    POKE past the top of the stack, subroutines that can return with
    different depths, and code that never runs (the full list is in
    `web/stack-analyzer.js` and the page's About stack tracing).
    In a narrow window (under about 830 pixels) the column and its checkbox
    are hidden for lack of room, but its warnings are still listed under the
    editor (a known gap: see Planned work).
    [samples/](samples/README.md) has scripts for the Micro Maestro 6 test
    board below, including one program made smaller step by step, and
    [samples/mini/](samples/mini/README.md) has scripts for the Mini Maestro
    18 test board (PWM, PEEK and POKE, serial output, digital-only inputs).
  - On the Micro Maestro 6 test board, everything on the Script tab works:
    upload (the board confirmed each upload's SCRIPT_CRC), start, stop, step,
    continue, starting at a subroutine with a number on the stack, and run at
    startup. It's also tested against a fake device
    (`tests/maestro-script.test.mjs`, and the page in the browser with a
    stand-in for WebUSB).
  - On the Mini Maestro 18 test board, scripts uploaded (8 KB memory, the
    subroutine table at block 512), started and ran: a loop blinking an LED
    on channel 12, the Mini-only `pwm` command dimming it, and `peek` and
    `poke` (`5 7 0 poke` leaves just 7: POKE puts nothing back on the stack,
    although Pololu's table says −2, +1), and `serial_send_byte` (a script
    sent set-target commands out of TX, wired back to RX, and the board
    carried them out: `samples/mini/07-serial-loopback.txt`), and nested
    subroutine calls, whose stack and call stack read back as expected
    (`tests/fixtures/mini18-capture.json`), and starting at a subroutine,
    with and without a number on the stack (`red_on`, `red_off` and `blink`
    in `samples/09-red-led-from-usb.txt`), and stepping (one instruction
    per step, as the listing says) and run at startup (the script started by
    itself after the board was unplugged and plugged back in), both in
    `tests/fixtures/mini18-stepping.json`.
  - Pololu's compiler (Bytecode.dll in the SDK) is closed source and the
    bytecode isn't published; running the DLL on test scripts mapped the
    encoding
    ([docs/maestro-script-bytecode.md](docs/maestro-script-bytecode.md)), and
    the app's compiler matches the DLL's output for every test script in
    [tools/bytecode-reference](tools/bytecode-reference/README.md), every
    sample included, Micro and Mini (`node --test`).
  - The Maestro stores only compiled bytecode and has no USB request to read
    it back, so the app can't show the script on the board. It compares the
    board's SCRIPT_CRC with the editor's script to say whether they match.
- **Sequences play from the computer unless copied to a script.** The
  Maestro doesn't know about sequences: Control Center keeps them on the PC
  and plays them by sending targets over USB, and so does this page. Playback
  stops if the page is closed or reloaded, the Maestro is disconnected or
  unplugged, or the computer sleeps, and the Maestro won't play a sequence at
  power-up. To run on the Maestro by itself, copy it to a script (**Copy
  sequence to script** or **Copy all sequences to script**) and upload that.
  The scripts these make compile and pass the stack analysis in the tests,
  but haven't yet been run on a board.
- **Scripts, sequences and channel names live in this browser, per board.**
  The Maestro can't store them, so the app keeps them in the browser's local
  storage, separately for each Maestro by serial number: connecting another
  board shows that board's script and sequences. For scripts it's the editor's
  latest text, which may differ from what was last uploaded, and the board
  can't give its script back. Clearing site data loses them, and another
  browser or computer doesn't see them, so save scripts to files (and
  sequences with **Save sequences to file**) to keep them.
- **Exported files have no script unless one was imported or written on the
  Script tab.** Because the script can't be read back, an export includes the
  Script tab's script, which may not be the one on the board. Loading a file
  without one in Control Center may replace the board's script with an empty
  one.
- **Settings import is checked only against files this app writes** and
  against Pololu's reader code, not yet against a file saved by Control
  Center.
- **Settings files must match the board's channel count.** A settings file
  made for a different Maestro, such as an 18-channel file on a Mini Maestro 12,
  is refused ("The file has 18 channels; the Mini Maestro 12 has 12."). Pololu's
  Control Center instead drops the extra channels or gives the missing ones
  default settings, with a warning. To move settings between models, edit the
  file's `<Channel>` list to match first. Between a Micro and a Mini, the
  `<Channels>` timing attributes differ too (ServosAvailable and ServoPeriod
  on the Micro, MiniMaestroServoPeriod and ServoMultiplier on a Mini), and the
  file is refused until they match the board.
- **Firmware upgrades are experimental.** `firmware.html` upgrades a
  Maestro's firmware from a file downloaded from Pololu. It needs Web Serial
  as well as WebUSB (Chrome or Edge on a computer), because the bootloader is
  a serial port. On macOS it has upgraded the Mini 18 below from 1.02 to
  1.03, and reinstalled 1.04 on the Micro below twice. The Mini 12 and 24
  haven't been tried. It
  follows Pololu's `FirmwareUpgrade.cs` and is tested against a fake
  bootloader. The Settings
  tab's Firmware fold links to it. Pololu's Control Center on Windows or Linux
  is the proven way.
- **Native USB only.** The app doesn't use the Maestro's serial ports (Command
  Port and TTL Port), so it can't send serial commands or act as a terminal.

## Running the web app

WebUSB needs Chrome or Edge, and a page served from `https://` or `localhost`.
The Claude desktop app's browser pane has the WebUSB API but no device
picker, so use Chrome.

Start a local web server from the repository root:

```bash
python3 tools/serve.py
```

It serves `web/` on port 8770 (`--port` picks another), works from any folder
(`python3 ~/path/to/maestro-webusb-control-center/tools/serve.py`), and tells
the browser to check every file for changes, so a plain reload always gets the
current code. `python3 -m http.server 8770 --bind 127.0.0.1 --directory web`
also works, but then Chrome may keep old copies of some modules after files in
`web/` change: reload with Cmd+Shift+R (Ctrl+Shift+R on Windows and Linux), or
a mix of old and new modules can stop the page loading and Connect does nothing.

Open http://localhost:8770/, click **Connect to Maestro**, and pick the
Maestro in Chrome's device picker. The page loads JavaScript modules, so it has to be
served over http(s); opening `index.html` as a file doesn't work.

- Stop the server with Ctrl+C in its terminal. A page that is already open
  keeps working with what it has loaded, but can't load anything new until
  the server is started again.

## Running the Python probe

For the Micro Maestro 6 only: the Python tools look for its USB product ID.

```bash
pip install pyusb libusb-package
python3 tools/maestro_probe.py
```

`tools/maestro_bootloader_probe.py` works with any Maestro. It checks whether
the Maestro's bootloader, which firmware upgrades use, shows up as a serial
port on this computer and answers. It needs pyserial too
(`pip install pyserial`). On its own it only lists Pololu devices and serial
ports. With `--start` it puts the Maestro in its bootloader, sends the
bootloader's handshake, and leaves the bootloader without erasing anything.
The script's own notes say what to do if the Maestro doesn't come back.

## Test hardware

Micro Maestro 6, serial number 00012381, firmware 1.04 (reinstalled twice
with the firmware page on 2026-12-18):

- Servos on channels 0 and 1, a potentiometer on channel 4, and a wire from
  channel 5's signal pin to channel 3's signal pin to check outputs (channels
  numbered 0 to 5).
- Changed from factory settings with the web page: channels 0 and 1 min 496 µs,
  max 2496 µs; channel 3 Input; channel 5 Output, home low (0). Remove the
  wire before setting channel 3 or 5 back to Servo.
- Changed from factory settings: channel 4 is Input
  (`maestro_set_channel_mode.py 4 input`). To undo:
  `python3 tools/maestro_set_channel_mode.py 4 servo --write`. Don't set
  channel 4 to Servo or Output while the pot is wired to it.
- The servos are powered from USB. With both servos plugged in, a script that
  drives one continuously (`samples/03a-pot-follow.txt`, with no delay) made
  the Maestro reset and drop off USB; with only the driven servo plugged in it
  ran without resets. For two servos, use a separate servo supply (or a gentler
  script like `samples/03d-pot-follow-gently.txt`), and leave "run at startup"
  off while testing.

Mini Maestro 18, serial number 00516883, firmware 1.02 (upgraded to 1.03 with
the firmware page on 2026-12-18; the measurements were made on 1.02), at factory settings when
first connected (every channel Servo, 20 ms period, serial mode UART detect baud
rate, in which it sends no servo pulses until it receives 0xAA on RX: set it to
USB Dual Port for servos to move):

- A potentiometer on channel 0 (outer legs to 5V (out) and GND), a servo on
  channel 1, an LED with a resistor on channel 12 (the PWM channel), a wire
  from channel 14's signal pin to channel 15's, and a wire from channel 16's
  signal pin to the servo power bus.
- Power: USB, 9 V on VIN and GND (the processor only), and 5 V on one
  channel's + and − pins, which powers the whole servo bus (USB doesn't power a
  Mini's servo bus). The VSRV=VIN jumper is off: with it on, the 9 V would
  reach the servos.
- Changed with the web page: serial mode USB Dual Port (with UART detect baud
  rate the servo didn't move); channel 0 Input, channel 12 Output, channel 14
  Output, channel 15 Input (set 15 before 14, so the wire never joins two
  outputs), channel 16 Input. Remove the wires before setting 14, 15 or 16 to
  Servo or Output.
- Tried on it: settings, live status, the pot (0–1023), digital input (0 and
  1023), outputs, script upload and run, PWM (the LED dims), and the servo on
  channel 1, as Servo and as Servo Multiplied (it moved with multiplier 3, a
  pulse every 60 ms, and not at all with 4 or 5).
- A script was uploaded and left on the board.

## Publishing

The app is published at <https://freemansoft.com/maestro-control-center/>
(`https://freemansoft.github.io/maestro-control-center/` redirects there), from
the GitHub Pages repository [freemansoft.github.io](https://github.com/freemansoft/freemansoft.github.io),
cloned next to this one. There's no build step: `web/` is the site, and every path
in it is relative, so it works from a subfolder. To publish `main`:

```bash
tools/publish-pages.sh
```

It replaces `maestro-control-center/` in the Pages repository with `web/`, adds
`samples/` and a `version.txt` naming this repository's commit, and commits nothing.
Review it there, then commit and push; Pages serves it a minute or two later over
https, which WebUSB needs.

The page shows which build is running at the right of the status bar, for example
**build f96a8d6 · Dec 4, 2026**, read from that `version.txt`; the commit links to
GitHub. A copy run from `web/` has no `version.txt` and shows **local build**.

## Planned work

- A script simulator in the page, to run and step a script with no board:
  [docs/simulator-plan.md](docs/simulator-plan.md).
- The stack column in a narrow window: it's hidden there for lack of room,
  along with its checkbox, but its warnings still appear under the editor
  and can't be turned off. Either show the column some other way (below the
  editor, or over it on demand), or keep its checkbox and let it turn the
  warnings off too.
- Mini Maestros: try a Mini 12 and a Mini 24.
- Publish automatically on merge to main (a GitHub Actions workflow), instead
  of running `tools/publish-pages.sh` by hand.

## References

The sources this app was built from, most useful first.

- [pololu/pololu-usb-sdk](https://github.com/pololu/pololu-usb-sdk): Pololu's
  USB SDK (C#, MIT license). The native USB protocol comes from here.
  The files used most:
  - [Usc/Usc_protocol.cs](https://github.com/pololu/pololu-usb-sdk/blob/master/Maestro/Usc/Usc_protocol.cs): request codes, parameter
    numbers and the status reply layout.
  - [Usc/Usc.cs](https://github.com/pololu/pololu-usb-sdk/blob/master/Maestro/Usc/Usc.cs): reading and writing settings, channel
    modes, speed encoding, the baud rate formula and REINITIALIZE.
  - [Usc/UscSettings.cs](https://github.com/pololu/pololu-usb-sdk/blob/master/Maestro/Usc/UscSettings.cs) and
    [Usc/ConfigurationFile.cs](https://github.com/pololu/pololu-usb-sdk/blob/master/Maestro/Usc/ConfigurationFile.cs): the settings
    model and the Control Center settings file format.
  - [Sequencer/Frame.cs](https://github.com/pololu/pololu-usb-sdk/blob/master/Maestro/Sequencer/Frame.cs) and
    [Sequencer/Sequence.cs](https://github.com/pololu/pololu-usb-sdk/blob/master/Maestro/Sequencer/Sequence.cs): sequences in the
    settings file.
  - [UscCmd/Program.cs](https://github.com/pololu/pololu-usb-sdk/blob/master/Maestro/UscCmd/Program.cs): the command-line tool, as an
    example of the calls in use.
- [Maestro Servo Controller User's Guide](https://www.pololu.com/docs/0j40/all): what the settings mean.
  Most useful: [4.b Channel Settings](https://www.pololu.com/docs/0j40/all#4.b),
  [5.a Serial Settings](https://www.pololu.com/docs/0j40/all#5.a), [5.c Command Protocols](https://www.pololu.com/docs/0j40/all#5.c),
  [6 The Maestro Scripting Language](https://www.pololu.com/docs/0j40/all#6) and
  [8 Writing PC Software to Control the Maestro](https://www.pololu.com/docs/0j40/all#8).
- [Pololu USB Software Development Kit page](https://www.pololu.com/docs/0J41):
  Pololu's description of the SDK.
- [Micro Maestro 6-Channel USB Servo Controller](https://www.pololu.com/product/1350)
  and [Mini Maestro 18-Channel USB Servo Controller](https://www.pololu.com/product/1354):
  the boards this was tested on.
- [WebUSB API on MDN](https://developer.mozilla.org/en-US/docs/Web/API/WebUSB_API)
  and the [WebUSB specification](https://wicg.github.io/webusb/): the browser
  side (`requestDevice`, `controlTransferIn`/`Out`).
- [pyusb](https://github.com/pyusb/pyusb) and
  [libusb-package](https://github.com/pyocd/libusb-package): used by the Python
  probe in `tools/` to check values on the board.

## License

MIT; see [LICENSE](LICENSE).

## Notes

See [docs/wiring-inputs.md](docs/wiring-inputs.md) for wiring buttons,
switches and potentiometers to a Maestro's inputs (pull-up resistors, analog
and digital-only channels).

See [docs/maestro-usb-protocol.md](docs/maestro-usb-protocol.md) for the USB
protocol, which values were measured on the Micro 6 or the Mini 18, and which come from
Pololu's USB SDK source and are not yet checked.
