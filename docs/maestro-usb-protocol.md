# Maestro native USB protocol

Pololu's Maestro Control Center and UscCmd change the Maestro's stored
settings through its native USB interface, not the serial command protocol.
The protocol is in Pololu's USB SDK (C#, MIT license):
https://github.com/pololu/pololu-usb-sdk (`Maestro/Usc/`).

Pololu's [Maestro Servo Controller User's Guide](https://www.pololu.com/docs/0j40/all) documents the serial
side, not the native USB requests (its section 8 points to the USB SDK for those):

- [5.a Serial Settings](https://www.pololu.com/docs/0j40/all#5.a): serial modes (USB Dual Port, USB Chained,
  UART detect or fixed baud), baud rate, timeout, never sleep.
- [5.c Command Protocols](https://www.pololu.com/docs/0j40/all#5.c): compact, Pololu (device number) and
  Mini SSC (offset) protocols.
- [5.d Cyclic Redundancy Check](https://www.pololu.com/docs/0j40/all#5.d): the serial CRC setting.
- [5.e Serial Servo Commands](https://www.pololu.com/docs/0j40/all#5.e) and [5.f Serial Script Commands](https://www.pololu.com/docs/0j40/all#5.f).
- [6 The Maestro Scripting Language](https://www.pololu.com/docs/0j40/all#6), command reference in
  [6.b](https://www.pololu.com/docs/0j40/all#6.b). Section [4.d](https://www.pololu.com/docs/0j40/all#4.d) says the compiled bytecode isn't
  published.

Marks used below:

- **Measured**: read from a real Micro Maestro 6 (firmware 1.04), or where it
  says so, a Mini Maestro 18 (firmware 1.02).
- **SDK**: from a summary of the SDK source, not yet checked on hardware.

## Device

- USB vendor ID `0x1FFB`. Product IDs: Micro 6 `0x0089`, Mini 12 `0x008A`,
  Mini 18 `0x008B`, Mini 24 `0x008C` (SDK; Micro and Mini 18 measured).
- Interfaces on the Micro (measured): 0 and 2 are CDC control (class `0x02`),
  1 and 3 are CDC data (class `0x0A`) for the Command and TTL serial ports, and
  4 is vendor-specific (class `0xFF`) with no endpoints. The Mini 18 has the
  same five interfaces (measured).
- All native requests are control transfers to the device: `0xC0` for
  device-to-host, `0x40` for host-to-device (SDK). Reads work without
  claiming any interface, from libusb and from Chrome's WebUSB on macOS
  (measured).

## Requests

| Request | Value | Direction | wValue | wIndex | Data |
| --- | --- | --- | --- | --- | --- |
| GET_PARAMETER | `0x81` | in | 0 | parameter ID | 1 or 2 bytes, little-endian (measured) |
| SET_PARAMETER | `0x82` | out | value | `(size << 8) \| ID` | none (measured) |
| GET_VARIABLES | `0x83` | in | 0 | 0 | 140 bytes on the Micro, 8 on the Mini 18 (measured) |
| SET_SERVO_VARIABLE | `0x84` | out | speed or accel | channel, `\| 0x80` for accel | none (SDK) |
| SET_TARGET | `0x85` | out | target, quarter-µs | channel | none (measured, from Chrome's WebUSB) |
| CLEAR_ERRORS | `0x86` | out | 0 | 0 | none (SDK) |
| GET_SERVO_SETTINGS / GET_STACK / GET_CALL_STACK | `0x87`–`0x89` | in | 0 | 0 | Mini only: 7 bytes per channel; 2 per stack entry, 0 when empty (measured on the Mini 18) |
| SET_PWM | `0x8A` | out | on time, 1/48 µs | period, 1/48 µs | none; Mini only (measured on the Mini 18) |
| REINITIALIZE | `0x90` | out | 0 | 0 | none; apply settings (measured) |
| ERASE_SCRIPT / WRITE_SCRIPT / SET_SCRIPT_DONE | `0xA0`–`0xA2` | out | | | script upload, 16-byte blocks (SDK; measured on the Micro 6 and Mini 18); details in [maestro-script-bytecode.md](maestro-script-bytecode.md#uploading-from-the-sdks-uscscs) |
| RESTART_SCRIPT_AT_SUBROUTINE (with parameter) / RESTART_SCRIPT | `0xA3`–`0xA5` | out | | | (SDK; measured on the Micro 6); same |
| START_BOOTLOADER | `0xFF` | out | 0 | 0 | none; the Maestro restarts in its bootloader (SDK; measured on the Mini 18). Sent only by the firmware page and `tools/maestro_bootloader_probe.py` |

The SDK reinitializes after every settings change (about 50 ms wait; 1500 ms
after restoring defaults).

REINITIALIZE turns servo pulses off (measured: channel 0 had target 6000 and
read 0 afterward, with no setting changed; only channel 0 was read). The page
assumes every channel does the same, so after saving it sends each servo and
output that was on back to its target, except a channel whose mode changed.
When SCRIPT_DONE is 0 (run at startup), REINITIALIZE also starts the script
from the beginning (measured on the Mini 18), and the script sets its own
targets at once, so the page sends none back: they'd undo the script's.

## Parameters

Sizes are not reported by the device; the caller must know them.

| ID | Name | Size | Notes |
| --- | --- | --- | --- |
| 0 | INITIALIZED | 1 | 0 on the Micro and Mini 18 test boards (measured). Writing `0xFF` then reinitializing restores defaults (SDK) |
| 1 | SERVOS_AVAILABLE | 1 | Micro. 6 (measured) |
| 2 | SERVO_PERIOD | 1 | Micro. Period µs = value × 256 × servos ÷ 12 (SDK `periodToMicroseconds`); 156 → 19,968 µs (measured) |
| 3 | SERIAL_MODE | 1 | 0 USB Dual Port, 1 USB Chained, 2 UART detect baud, 3 UART fixed baud. 0 on the Micro test board; the Mini 18 came with 2 (the factory default, measured) and has since been set to 0 so its servos get pulses. In mode 2 no servo pulses are sent until a 0xAA byte arrives on RX; see below. Modes explained in the [user's guide, section 5.a](https://www.pololu.com/docs/0j40/all#5.a) |
| 4 | SERIAL_FIXED_BAUD_RATE | 2 | SPBRG: bps = 12,000,000 ÷ (value + 1); 0 = autodetect. 1249 = 9600 (measured) |
| 6 | SERIAL_TIMEOUT | 2 | 10 ms units; 0 = off. 0 (measured) |
| 8 | SERIAL_ENABLE_CRC | 1 | (SDK) |
| 9 | SERIAL_NEVER_SUSPEND | 1 | (SDK) |
| 10 | SERIAL_DEVICE_NUMBER | 1 | 0–127. 12 (measured) |
| 11 | SERIAL_BAUD_DETECT_TYPE | 1 | 0 = `0xAA`, 1 = `0xFF` (SDK) |
| 16, 17 | IO_MASK_C, OUTPUT_MASK_C | 1 each | Micro channel modes, below. Both 0 (measured). On the Mini, 12–17 are CHANNEL_MODES instead (SDK; measured on the Mini 18) |
| 18, 19 | MINI_MAESTRO_SERVO_PERIOD | 1 + 2 | Mini; 24-bit, quarter-µs. 80000 (20 ms) at factory settings (SDK; measured on the Mini 18) |
| 21 | ENABLE_PULLUPS | 1 | Mini 24 only (SDK): pull-ups on channels 18–20 ([4.b](https://www.pololu.com/docs/0J40/4.b)) |
| 22 | SCRIPT_CRC | 2 | `0xDEDC` on the Micro test board (measured) |
| 24 | SCRIPT_DONE | 1 | whether the script runs at startup: 0 runs it, 1 doesn't (SDK: copied to the live scriptDone on startup); 1 on the Micro and Mini 18 test boards (measured) |
| 25 | SERIAL_MINI_SSC_OFFSET | 1 | 0–254 (SDK) |
| 26 | SERVO_MULTIPLIER | 1 | Mini; stored as multiplier − 1 (SDK; measured on the Mini 18) |
| 30 + 9n | per-channel block | | below |

Per channel `n`, starting at `30 + 9n` (layout from the SDK; the values read
back as Pololu's factory defaults, measured):

| Offset | Setting | Size | Encoding | Test board |
| --- | --- | --- | --- | --- |
| +0 | HOME | 2 | 0 off, 1 ignore, else target in quarter-µs | 0 (off) |
| +2 | MIN | 1 | × 64, quarter-µs | 62 → 3968 (992 µs) |
| +3 | MAX | 1 | × 64, quarter-µs | 125 → 8000 (2000 µs) |
| +4 | NEUTRAL | 2 | quarter-µs | 6000 (1500 µs) |
| +6 | RANGE | 1 | × 127, quarter-µs; 1–50 (SDK). Used only by the Mini SSC serial protocol | 15 → 1905 |
| +7 | SPEED | 1 | `(mantissa << 3) \| exponent`, speed = mantissa × 2^exponent, 0–3968; values above 31 lose low bits (SDK `normalSpeedToExponentialSpeed`) | 0 |
| +8 | ACCELERATION | 1 | 0–255 | 0 |

Speed and acceleration are the startup defaults: they limit how fast the Maestro
moves toward any new target, from USB, serial or a script; 0 means no limit.
They can also be changed while running (SET_SERVO_VARIABLE 0x84, or the serial
Set Speed and Set Acceleration commands) until the next reinitialize or power-up
(SDK and Pololu's user's guide).

### Micro Maestro channel modes

Channel `ch` uses port bit `ch` for channels 0–3 and `ch + 2` for channels 4–5
(SDK). IO bit 0 = Servo; IO 1 and OUTPUT 0 = Input; IO 1 and OUTPUT 1 = Output.
The Micro cannot store Servo Multiplied. When a channel is Input or Output,
Pololu's tools also force its other settings (for example Output gets
neutral 6000) (SDK `fixSettings`).

Setting a channel to Input, as Pololu's tools do (SDK `setUscSettings` and
`fixSettings`; measured on channel 4 of the Micro test board): write the channel's
block as home 1 (ignore), min 0, max 16 (1024 ÷ 64), neutral 1024, range 15,
speed 0, accel 0; set its bit in IO_MASK_C and clear it in OUTPUT_MASK_C; then
REINITIALIZE. All values read back as written, and the channel's position in
GET_VARIABLES then reads the analog input: 187 with the test pot as found.
Pololu's serial protocol docs give the scale as 0–1023 for 0–5 V (not yet
checked across the pot's full travel). Factory Servo settings, to go back: home 0, min 62, max 125,
neutral 6000, range 15, speed 0, accel 0, mode bits cleared.

Setting a channel to Output (SDK; done on channel 5 of the Micro test board from the
web page): min 62 (3986 ÷ 64), max 125, neutral 6000, range 15, speed 0, accel
0; set its bit in both IO_MASK_C and OUTPUT_MASK_C. Pololu's user's guide says a
target below 6000 (1500 µs) drives the pin low and 6000 or more drives it high.
Measured with channel 5 (Output) wired signal-to-signal to channel 3 (Input):
target 8000 read 1020 on channel 3 (about 4.99 V), and low read near 0 (reported
by eye from the page; no number recorded). At power-up: with channel 5's home
set to ignore (1), unplugging and replugging the Maestro left its target at 0
and channel 3 read 0, so the output started low (measured). Servo channels with
home off (0) also started at target 0, with no pulses (measured). Home off on an
Output also sets target 0, so it should start low too (not measured).

Other channel features: the Micro has only Servo, Input and Output. Every Micro
channel's Input is analog (0–1023). The Mini Maestros add Servo Multiplied,
digital-only inputs and a hardware PWM output; see "Mini Maestros" below.

## Control Center settings files (SDK)

From Pololu's USB SDK (`Maestro/Usc/ConfigurationFile.cs`); `web/settings-file.js`
reads and writes them. XML, root `<UscSettings version="1">`:

- Elements: `NeverSuspend`, `SerialMode` (`USB_DUAL_PORT`, `USB_CHAINED`,
  `UART_DETECT_BAUD_RATE`, `UART_FIXED_BAUD_RATE`; anything else reads as detect),
  `FixedBaudRate` (bps), `SerialTimeout` (10 ms units), `EnableCrc`,
  `SerialDeviceNumber`, `SerialMiniSscOffset`, and `EnablePullups` on the Mini 24.
- `<Channels>` attributes: `ServosAvailable` and `ServoPeriod` (Micro), or
  `MiniMaestroServoPeriod` (quarter-µs) and `ServoMultiplier` (Mini).
- One `<Channel>` per channel: `name`, `mode` (`Servo`, `ServoMultiplied`, `Input`,
  `Output`), `min`, `max`, `homemode` (`Off`, `Ignore`, `Goto`), `home`, `speed`
  (0–3968), `acceleration`, `neutral`, `range`. min, max, home, neutral and range
  are in quarter-µs; the Maestro stores min and max in steps of 64 and range in
  steps of 127. Off and Ignore are written with `home="0"`.
- `<Sequences>`: `<Sequence name>` holding `<Frame name duration>` with the
  targets as space-separated text.
- `<Script ScriptDone="true|false">`: the script's source.
- Fixed baud rate is stored as SPBRG: `spbrg = (12000000 − bps/2) / bps` and
  `bps = (12000000 + (spbrg + 1)/2) / (spbrg + 1)`, integer division. 9600 is 1249.
- Channel names, sequences and the script source are not stored on the Maestro;
  Control Center keeps them in the Windows registry.

## Mini Maestros

From Pololu's USB SDK; web/models/mini-maestro*.js hold these. Checked on a Mini
Maestro 18 (firmware 1.02) where marked measured; the Mini 12 and 24 haven't
been tried.

- Channels: 12, 18 or 24 (product IDs `0x008A`, `0x008B`, `0x008C`).
- Channel modes: two bits per channel, four channels per byte, in parameters
  12–17 (CHANNEL_MODES_0_3 … CHANNEL_MODES_20_23). Values: Servo 0, Servo
  Multiplied 1, Output 2, Input 3.
- Servo period: 3 bytes in quarter-µs, low byte in parameter 18 and the upper two
  in 19. SERVO_MULTIPLIER (26) is stored as multiplier − 1. Factory: 80000
  (20 ms) and multiplier 1 (Mini 18, measured). Servo Multiplied channels pulse
  every multiplier × period. Mini 18, measured with one hobby servo at a 20 ms
  period: multiplier 3 (a pulse every 60 ms) moved it normally; 4 and 5 (80 and
  100 ms) didn't move it at all. Many servos ignore pulses that come too seldom.
- ENABLE_PULLUPS (21): the SDK reads and writes it only on the Mini 24. It reads
  0 on the Mini 18 (measured), which the page ignores.
- Inputs: channels 0–11 read an analog voltage (0–1023); on the Mini 18 and 24,
  channels 12 and up are digital-only inputs (user's guide). A digital input
  reads 1023 for high and 0 for low (Mini 18, measured: channel 15 wired to
  channel 14 as an Output). The page shows high from a reading of 512 up.
- One hardware PWM output: channel 8 on the Mini 12, 12 on the Mini 18 and 24
  (SDK disablePWM), only while that channel is an Output (user's guide 4.a).
  SET_PWM sets it (Mini 18, measured: an LED dims with the on time); on time and
  period are in 1/48 µs, the period at most 16384.
  The on-time step is 1 up to a period of 1024, 4 up to 4096 and 16 above;
  Pololu recommends periods 1020, 4080 and 16320, which allow 0% and 100%. The
  SDK turns it off with target 0 on that channel. Scripts drive it with `pwm`
  (on time, then period, on the stack).
- Scripts: up to 8192 bytes, stack 126, call stack 126, subroutine table offset
  512 blocks. The Micro's: 1024 bytes, stack 32, call stack 10, offset 64.

## No servo pulses in detect-baud mode

In serial mode 2, UART detect baud rate (the factory default), the Maestro sends
no servo pulses until it has detected the baud rate from a 0xAA byte on its RX
pin, and its yellow LED blinks slowly meanwhile (user's guide 1.c). Measured on
the Mini 18 at factory settings: a Servo channel's target was accepted and
reported back (position = target, no errors), but the pin stayed low, even with a
3 ms period and a 2000 µs target; the same pin as an Output went high and low.
Changing the serial mode to USB Dual Port fixes it. The page warns on the Control,
Sequences and Settings tabs while the stored mode is 2.

## Status on the Mini

Four requests, where the Micro has one (SDK getVariablesMiniMaestro; lengths
measured on the Mini 18):

- GET_VARIABLES (`0x83`), 8 bytes: stack pointer (u8), call stack pointer (u8),
  errors (u16), program counter (u16), script done (u8), performance flags (u8).
- GET_SERVO_SETTINGS (`0x87`), 7 bytes per channel: position (u16), target
  (u16), speed (u16), acceleration (u8), as in the Micro's reply.
- GET_STACK (`0x88`) and GET_CALL_STACK (`0x89`): the stacks, 2 bytes per entry
  (s16 and u16), 0 bytes when empty.

Performance flags (SDK): bit 0 advanced update, 1 basic update, 2 period; set
when the Maestro couldn't keep up. The SDK reads the variables once after
REINITIALIZE to clear flags left by it, and so does the page.

## GET_VARIABLES on the Micro

140 bytes (measured; the SDK's `protocol.h` says 139, but its packed structs
give 140, which matches the board):

| Offset | Field |
| --- | --- |
| 0 | stack pointer (u8) |
| 1 | call stack pointer (u8) |
| 2 | errors (u16) |
| 4 | program counter (u16) |
| 6 | buffer (3 × s16) |
| 12 | stack (32 × s16) |
| 76 | call stack (10 × u16) |
| 96 | script done (u8) |
| 97 | buffer (u8) |
| 98 + 7n | channel n: position (u16), target (u16), speed (u16), acceleration (u8) |

Error bits (SDK): 0 serial signal, 1 overrun, 2 buffer full, 3 CRC,
4 protocol, 5 timeout, 6 script stack, 7 script call stack, 8 script
program counter.

## Firmware upgrades

The firmware page (`web/firmware.html`, experimental) follows these notes: `web/firmware-file.js`
checks the files, and `web/bootloader.js` speaks the bootloader's protocol.

Pololu's firmware files, latest versions:

| File | Maestro | Version | Flash written |
| --- | --- | --- | --- |
| `usc02a_v1.04.pgm` | Micro Maestro 6 | 1.04 | `0x1000`–`0x3FFF` |
| `usc03a_v1.03.pgm` | Mini Maestro 12 | 1.03 | `0x2000`–`0x7Fxx` |
| `usc03b_v1.03.pgm` | Mini Maestro 18 | 1.03 | `0x2000`–`0x7Fxx` |
| `usc03c_v1.03.pgm` | Mini Maestro 24 | 1.03 | `0x2000`–`0x7Fxx` |

Pololu's user's guide (4.f) says an upgrade resets every setting to its
default, so save a settings file first.

They're Pololu's to distribute, not this repository's: `.gitignore` keeps
`*.pgm` out.

- **Format.** Each file is Intel HEX text with CRLF line ends: 16-byte data
  records with valid checksums, ending in the end-of-file record
  `:00000001FF`.
- **Encrypted.** The data bytes are encrypted: 7.99 bits of entropy per
  byte, and none of the `0xFF` padding or repeated instructions real PIC code
  has. The bootloader decrypts them, so a program can't read or change the
  firmware.
- **A header record.** Each file starts with a 16-byte record at address
  `0xFFFF`, which isn't flash. Its purpose is unknown; a key ID or a starting
  value for the decryption is a guess.
- **Flash ranges.** They imply a 4 KB bootloader on the Micro and an 8 KB one
  on the Minis, below the ranges in the table.

How Pololu's `FirmwareUpgrade.cs` sends a file:

1. **Find the port.** The Maestro must already be in its bootloader. It then
   shows up as a separate USB device with a serial port. START_BOOTLOADER
   (`0xFF`) is the request that puts it there (SDK). The bootloader's USB
   product IDs aren't known, except the Mini 18's (below).
2. **Handshake.** Send `fwbootload`; the bootloader echoes it upper case,
   `FWBOOTLOAD`.
3. **Erase.** Send `s` to erase the old firmware; the reply is `S`.
4. **Upload.** Send the file's text unchanged, 1000 bytes at a time. Bytes
   the bootloader sends back meanwhile are thrown away.
5. **Check.** After 100 ms, the last byte received must be `|`. If it isn't,
   the next byte must be. Over Web Serial, the Mini 18's bootloader was still
   sending `.` (0x2E) after the last piece had been sent (measured). So the
   firmware page reads through any `.` until the `|`, and treats anything else
   as an error.
6. **Finish.** Send `*` to leave the bootloader.

Measured on the Mini Maestro 18 (firmware 1.02) on macOS, with
`tools/maestro_bootloader_probe.py --start`:

- **Entering the bootloader.** START_BOOTLOADER makes the Maestro disconnect.
  Within 10 s it comes back as a different USB device:
  - USB `1FFB:008E`, device version 0.01;
  - product "Pololu usc03b Bootloader", the same serial number as the
    Maestro (00516883);
  - only two interfaces, 0 (CDC control) and 1 (CDC data).
- **Its serial port.** macOS gives it one serial port,
  `/dev/cu.usbmodem005168831`: the same name the Maestro's Command Port has.
  The bootloader's serial port works on macOS. Pololu says firmware 1.03 fixed
  the Maestro's own serial ports on macOS 10.11 and later; on 1.02 they show
  up, but weren't tried.
- **The handshake works:** `fwbootload` comes back as `FWBOOTLOAD`.
- **Leaving without erasing.** Sending `*` straight after the handshake leaves
  the bootloader. The Maestro came back on its old firmware (1.02) with
  nothing unplugged.
- **A whole upgrade** (2026-12-18, the firmware page in Chrome on macOS). The
  Mini 18 went from 1.02 to 1.03 with `usc03b_v1.03.pgm`:
  - The first try erased and sent the whole file, then stopped: the page
    expected `|` straight after the upload, and the bootloader sent `.`.
  - The Maestro stayed in its bootloader. From there, the page's "already in
    bootloader mode" path erased and installed again, and it came back
    reporting 1.03.
  - As Pololu says, the upgrade reset the settings to their defaults: the
    serial mode came back as UART, detect baud rate.
- **Reinstalling 1.04 on the Micro Maestro 6** (2026-12-18, the firmware page
  in Chrome on macOS, `usc02a_v1.04.pgm`). It worked twice. The Micro
  bootloader's USB ID wasn't recorded.
  - After the first reinstall the Micro didn't come back. It blinked, but
    macOS saw nothing on USB. Pololu's bootloader reset (shorting the pads)
    gave the green double-blink, but still nothing on USB, with two cables.
  - The cause was the USB hub between the Mac and the Maestro. The known-good
    Mini 18 wasn't seen on it either. `ioreg -w0 -r -c AppleUSBHostPort -l`
    showed the hub port with 185 connects and 171 enumeration failures
    (`kPortStatEnumerationFailureCount`). Unplugging the hub from the Mac and
    plugging it back in fixed it: the Micro was on 1.04 and working.
  - The hub probably got stuck from many plug and unplug cycles that day,
    and from the Maestro dropping off USB at random earlier (see below).
  - So when a Maestro doesn't come back after an upgrade, try another board
    or reset the hub before deciding the Maestro is broken. A stuck hub looks
    the same as a dead board: the LEDs are on and nothing is on USB.

## Things seen on the Micro test board

- Once, every request (including standard GET_STATUS) stalled until the
  board was unplugged and plugged back in. Every other USB device answered
  normally at the time. Cause unknown.
