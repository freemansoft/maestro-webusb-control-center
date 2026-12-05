# Pololu Maestro Control Center for the web

A browser version of Pololu's Maestro Control Center, talking to the Maestro
over WebUSB. Work in progress: the Micro Maestro 6 works; the Mini Maestros
are described but not yet decoded.

## Status

- `web/` is the web app, plain HTML and JavaScript modules with no build step:
  - `index.html` and `style.css`: the page, with four tabs: **Status**
    (sliders, output buttons, live status and the log), **Sequences**,
    **Script** (the script editor, upload and run) and **Settings** (device,
    channels and settings files);
  - `app.js`: connecting, the shared status poll, saving and redrawing;
    `tabs.js`: the tabs;
  - `device-panel.js`, `channels-panel.js`, `controls-panel.js`,
    `status-panel.js`: the device settings, the stored channel settings, the
    servo sliders and output buttons, and the live status;
  - `sequences-panel.js`, `sequence-player.js` and `sequence-file.js`: the
    Sequences tab, playing a sequence from the page, and the sequence data
    and files (no page code in the last two);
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
    and saving script files; `script-listing.js`: the listing, and which
    source line an address is on;
  - `ui.js`: small helpers the panels share;
  - `build-info.js`: which build is running, from `version.txt`, for the
    header;
  - `connection.js`: WebUSB support check, device picker, opening the device,
    noticing an unplug;
  - `maestro.js`: the Maestro's USB protocol and stored-value encodings, with
    no page code, including script upload, start, stop, step and restart.
    Each operation (a save, a status read, slider moves, an upload) runs on
    its own, never interleaved with another;
  - `models/`: one file per Maestro model with everything that differs
    between them (channels, modes and how they're stored, timing, script
    limits, the status reply's layout).

  It connects to a Maestro and shows its stored settings and live channel
  status. It writes only when you ask:
  - targets (SET_TARGET 0x85): a slider per Servo channel, off until you turn
    it on, and Low/High buttons per Output channel, always inside the
    channel's stored min and max;
  - stored settings (SET_PARAMETER 0x82, then REINITIALIZE 0x90): the device
    settings (serial mode, fixed baud rate, serial timeout, CRC, never sleep,
    device number, Mini SSC offset, servos available, servo period), each
    channel's mode (Servo, Input or Output), each servo's home, min, max,
    neutral, range, speed and accel, and each output's home (low, no change
    or high). Reinitializing turns every servo and output off for a moment;
    the page then sends each one back to its target, except a channel whose
    mode changed.

  Input channels show their analog reading. Only the Micro Maestro 6 is
  decoded.

  Sequences work as in Control Center, and the page plays them, not the
  Maestro. A sequence is a list of frames; each frame has a name, a
  duration, and a target for every channel: a position in µs (or off) for a
  servo, low or high for a digital output. Input channels are skipped. A
  servo value is always kept inside that channel's stored min and max: one
  below min becomes min and one above max becomes max, whether it is typed,
  loaded from a file, or was saved before the limits changed (each change is
  logged). 0 is kept, because it means off.
  - **Add current as frame** records the Maestro's current targets, set with the Status
    tab's sliders and output buttons; each frame's targets and duration can
    also be edited in place, and **Go** sends one frame now.
  - **Play** sends each frame's targets, then waits its duration, once or in a
    loop. Waits are timed in a worker, which Chrome doesn't slow down the way
    it slows timers on a page in a background tab, so playback should keep
    time while another tab is in front. The Sequences tab shows **playing**
    while a sequence runs, and the Status tab's sliders follow it.
  - **Save sequences to file** and **Load sequences from file** use the
    `<Sequences>` element of a Control Center settings file, inside a
    `<MaestroSequences>` root so Control Center can't mistake it for a
    settings file. Loading also accepts a Control Center settings file and
    takes only its sequences, replacing the ones here or adding to them.
  - Saving settings, disconnecting or unplugging stops playback; each channel
    stays at its last target.

  Settings files: **Export settings file** saves the Maestro's settings in
  Control Center's XML format. **Import settings file** shows every setting
  that would change, plus any rounding and anything not applied, and writes
  nothing until you click **Apply to Maestro**. Importing never uploads or
  starts a script: the Maestro can't give its script back, so a file's
  script, sequences and channel names are kept in the browser (the script
  goes to the Script tab) and written back on the next export. Tested against files this
  page writes and against the SDK's reader code, not yet against a file from
  Control Center itself.
- `tools/maestro_probe.py` reads the same values from Python with pyusb, as a
  baseline to check the web page against.
- `tools/maestro_set_channel_mode.py` sets one channel to Input, Output, or
  Servo with factory settings. This **changes stored settings**. Without
  `--write` it only shows what would change. It reinitializes the Maestro,
  which turns servos off, and doesn't send their targets back.
- `tools/maestro_usb.py` holds the constants and USB helpers both tools use.
- `tools/bytecode-reference/`: runs Pololu's script compiler on test scripts;
  its output, `golden.json`, is what the app's compiler is tested against.
- `samples/`: sample scripts for the Script tab, one plain-text file each.
- `tests/`: `node --test` from the repository root runs them (the compiler
  against Pololu's, the upload against a fake Maestro, and the samples).

Tested on macOS with Chrome and a Micro Maestro 6 (firmware 1.04): the page
opened the board and read its settings without claiming any USB interface.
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
- **Micro Maestro 6 only.** The Mini Maestros (12, 18 and 24 channels) store
  their channel modes differently and send a different status reply. The model
  files describe both from Pololu's SDK, but there's no Mini board to test
  with. Connected to a Mini, the page shows its name and serial number and
  reads or writes nothing else, rather than risk writing wrong settings.
- **Scripts are tested on the Micro Maestro 6 only.**
  - The Script tab edits a script, compiles it as you type (errors and
    call-depth warnings with their line), opens and saves script files (Chrome
    and Edge save back to the same file; dropping a file on the editor opens
    it), uploads it, and starts it (from the beginning or a subroutine),
    stops, continues or steps it, showing the running line and the stack.
    [samples/](samples/README.md) has scripts for the test board below,
    including one program made smaller step by step.
  - On the Micro Maestro 6 test board, everything on the Script tab works:
    upload (the board confirmed each upload's SCRIPT_CRC), start, stop, step,
    continue, starting at a subroutine with a number on the stack, and run at
    startup. It's also tested against a fake device
    (`tests/maestro-script.test.mjs`, and the page in the browser with a
    stand-in for WebUSB). The Mini Maestros' upload has never run on a board,
    and the page refuses to upload to them.
  - Pololu's compiler (Bytecode.dll in the SDK) is closed source and the
    bytecode isn't published; running the DLL on test scripts mapped the
    encoding
    ([docs/maestro-script-bytecode.md](docs/maestro-script-bytecode.md)), and
    the app's compiler matches the DLL's output for every test script in
    [tools/bytecode-reference](tools/bytecode-reference/README.md), the
    samples included (`node --test`).
  - The Maestro stores only compiled bytecode and has no USB request to read
    it back, so the app can't show the script on the board. It compares the
    board's SCRIPT_CRC with the editor's script to say whether they match.
- **Sequences run only from the computer.** The Maestro doesn't know about
  sequences: Control Center keeps them on the PC and plays them by sending
  targets over USB, and so does this page. Playback stops if the page is
  closed or reloaded, the Maestro is disconnected or unplugged, or the
  computer sleeps, and the Maestro won't play a sequence at power-up. To run
  on the Maestro by itself, a sequence has to be turned into a script; the
  app can't do that yet.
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
- **No firmware upgrades.** Upgrading uses the Maestro's bootloader, a
  separate USB mode whose protocol isn't in Pololu's USB SDK. Use Pololu's
  Control Center for that.
- **Native USB only.** The app doesn't use the Maestro's serial ports (Command
  Port and TTL Port), so it can't send serial commands or act as a terminal.

## Running the web app

WebUSB needs Chrome or Edge, and a page served from `https://` or `localhost`.
The Claude desktop app's browser pane has the WebUSB API but no device
picker, so use Chrome.

Start a local web server from the repository root:

```bash
python3 -m http.server 8770 --bind 127.0.0.1 --directory web
```

From any other folder, give the full path to `web/` instead, for example:

```bash
python3 -m http.server 8770 --bind 127.0.0.1 --directory ~/path/to/maestro-webusb-control-center/web
```

Open http://localhost:8770/, click **Connect to Maestro**, and pick the
Maestro in Chrome's device picker. The page loads JavaScript modules, so it has to be
served over http(s); opening `index.html` as a file doesn't work.

- After changing files in `web/`, reload with Cmd+Shift+R (Ctrl+Shift+R on
  Windows and Linux) so Chrome doesn't use cached modules.
- Stop the server with Ctrl+C in its terminal. A page that is already open
  keeps working with what it has loaded, but can't load anything new until
  the server is started again.

## Running the Python probe

```bash
pip install pyusb libusb-package
python3 tools/maestro_probe.py
```

## Test hardware

- Micro Maestro 6, serial number 00012381, firmware 1.04.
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

- Turn a sequence into a script, so it can run on the Maestro by itself.
- Mini Maestro support: decode their status reply and test on hardware.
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
- [Micro Maestro 6-Channel USB Servo Controller](https://www.pololu.com/product/1350):
  the board this was tested on.
- [WebUSB API on MDN](https://developer.mozilla.org/en-US/docs/Web/API/WebUSB_API)
  and the [WebUSB specification](https://wicg.github.io/webusb/): the browser
  side (`requestDevice`, `controlTransferIn`/`Out`).
- [pyusb](https://github.com/pyusb/pyusb) and
  [libusb-package](https://github.com/pyocd/libusb-package): used by the Python
  probe in `tools/` to check values on the board.

## License

MIT; see [LICENSE](LICENSE).

## Notes

See [docs/maestro-usb-protocol.md](docs/maestro-usb-protocol.md) for the USB
protocol, which values were measured on the board, and which come from
Pololu's USB SDK source and are not yet checked.
