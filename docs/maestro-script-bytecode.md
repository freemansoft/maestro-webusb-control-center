# Maestro script bytecode

How Pololu's compiler turns the Maestro scripting language into the bytes the Maestro runs,
and how those bytes get onto the board. Pololu doesn't publish the bytecode, and its compiler
(`Bytecode.dll` in the [Pololu USB SDK](https://github.com/pololu/pololu-usb-sdk/tree/master/Maestro/Bytecode))
ships without source. Everything here was found by running that DLL as a black box: loading
it from .NET, reading its public types (the opcode enum and keyword table), and compiling
the test scripts (291 of them, the samples included) for both the Micro and Mini Maestros. The harness, the test scripts and
the DLL's output are in [tools/bytecode-reference](../tools/bytecode-reference/README.md).
`golden.json` there is the reference: the app's compiler,
[web/script-compiler.js](../web/script-compiler.js), matches it byte for byte (bytes, CRC,
subroutine addresses and opcodes, and the subroutine table built from them) on every script
Pololu's accepts, and rejects every script Pololu's
rejects (`node --test` from the repository root). Its error messages are its own.

The upload side comes from the SDK's `Usc.cs`, which has source. On the Micro Maestro 6 test
board, all of it works: upload (the board confirmed each upload's SCRIPT_CRC), start, stop,
step, continue, starting at a subroutine with a number on the stack, and run at startup. On
the Mini Maestro 18 test board, scripts uploaded (table at block 512), started and ran: a
blinking LED, `pwm` dimming an LED, `peek` and `poke` (results in the command reference),
and `serial_send_byte` (set-target commands sent out of TX and wired back to RX were
carried out), nested subroutine calls (the stack and call stack read back as expected), and
starting at a subroutine with and without a number on the stack
(samples/09-red-led-from-usb.txt), stepping (one instruction per step) and run at startup
(the script started by itself after the board was unplugged and plugged back in; both in
tests/fixtures/mini18-stepping.json).

Language reference: [6 The Maestro Scripting Language](https://www.pololu.com/docs/0J40/6),
in particular [6.b Command Reference](https://www.pololu.com/docs/0J40/6.b),
[6.c Example Scripts](https://www.pololu.com/docs/0J40/6.c) and
[6.d Script Specifications](https://www.pololu.com/docs/0J40/6.d).

## Opcodes

One byte each. Every command in the language is exactly its opcode, one byte, with no
arguments in the bytecode: arguments come from the stack. Opcodes 0x00–0x36 are the
`Opcode` enum in `Bytecode.dll`; 0x80–0xFF are calls to the first 128 subroutines.

| Op | Command | Op | Command | Op | Command |
|---|---|---|---|---|---|
| 0x00 | QUIT | 0x13 | BITWISE_AND | 0x26 | MIN |
| 0x01 | *LITERAL* (+2 bytes) | 0x14 | BITWISE_OR | 0x27 | MAX |
| 0x02 | *LITERAL8* (+1 byte) | 0x15 | BITWISE_XOR | 0x28 | LESS_THAN |
| 0x03 | *LITERAL_N* (+1+2n bytes) | 0x16 | SHIFT_RIGHT | 0x29 | GREATER_THAN |
| 0x04 | *LITERAL8_N* (+1+n bytes) | 0x17 | SHIFT_LEFT | 0x2A | SERVO |
| 0x05 | RETURN | 0x18 | LOGICAL_NOT | 0x2B | SERVO_8BIT |
| 0x06 | *JUMP* (+2 bytes) | 0x19 | LOGICAL_AND | 0x2C | SPEED |
| 0x07 | *JUMP_Z* (+2 bytes) | 0x1A | LOGICAL_OR | 0x2D | ACCELERATION |
| 0x08 | DELAY | 0x1B | NEGATE | 0x2E | GET_POSITION |
| 0x09 | GET_MS | 0x1C | PLUS | 0x2F | GET_MOVING_STATE |
| 0x0A | DEPTH | 0x1D | MINUS | 0x30 | LED_ON |
| 0x0B | DROP | 0x1E | TIMES | 0x31 | LED_OFF |
| 0x0C | DUP | 0x1F | DIVIDE | 0x32 | PWM (Mini only) |
| 0x0D | OVER | 0x20 | MOD | 0x33 | PEEK (Mini only) |
| 0x0E | PICK | 0x21 | POSITIVE | 0x34 | POKE (Mini only) |
| 0x0F | SWAP | 0x22 | NEGATIVE | 0x35 | SERIAL_SEND_BYTE (Mini only) |
| 0x10 | ROT | 0x23 | NONZERO | 0x36 | *CALL* (+2 bytes, Mini only) |
| 0x11 | ROLL | 0x24 | EQUALS | 0x80+n | call subroutine n (n < 128) |
| 0x12 | BITWISE_NOT | 0x25 | NOT_EQUALS | | |

These numbers were checked against Pololu's `Opcode.cs`, the source of that enum: the
same 55 names in the same order, numbered from 0. Its comments describe the opcodes that
aren't commands:

- LITERAL and LITERAL8 push the next 2 or 1 bytes of bytecode onto the stack.
- LITERAL_N and LITERAL8_N, for long lists of numbers, take a byte giving how many bytes
  follow, then push those bytes as 16-bit or 8-bit values. LITERAL_N's count is therefore
  even.
- JUMP takes a 2-byte address from the bytecode. JUMP_Z pops a value and jumps only if
  it is 0.
- CALL is JUMP that first pushes the program counter onto the call stack. It isn't
  available on the Micro Maestro.
- 0x80–0xFF call the first 128 subroutines with one byte. Their addresses are kept apart
  from the bytecode, in the subroutine table (the SDK's `writeScript` and `setSubroutines`
  in `Usc.cs` load both).

`Opcode.cs` marks PWM, PEEK, POKE, SERIAL_SEND_BYTE and CALL as not available on the
Micro Maestro: the same five the compiler refuses there.

The italic ones are produced by the compiler and can't be written in a script: writing
`LITERAL…`, `JUMP` or `JUMP_Z` is an error, and so is `CALL` (on the Micro it says
"only available on the Mini Maestro"; on a Mini the DLL throws an internal error). For
the Micro, `PWM`, `PEEK`, `POKE`, `SERIAL_SEND_BYTE` and `CALL` are compile errors.

All multi-byte values are little-endian.

## Command reference

The same data as [web/script-commands.js](../web/script-commands.js), which the Script tab shows; `tests/docs.test.mjs` fails if the two differ. What each command does and its stack effect follow [6.b](https://www.pololu.com/docs/0J40/6.b); opcodes are from the compiler. Commands take their arguments from the stack, never from the bytecode, so every command is one byte. Stack effects read `in → out`, top of the stack last: `4000 0 servo` pushes 4000 and then 0, and SERVO takes them as `target channel`.

| Keyword | Takes | What it does |
|---|---|---|
| `BEGIN … REPEAT` |  | A loop: REPEAT jumps back to BEGIN. |
| `WHILE` | `condition` | Inside BEGIN … REPEAT: leaves the loop (jumps past REPEAT) if condition is 0. |
| `IF … ENDIF` | `condition` | Runs the block only if condition is nonzero. |
| `IF … ELSE … ENDIF` | `condition` | Runs the first block if condition is nonzero, otherwise the second. |
| `GOTO label` |  | Jumps to label, defined by writing label: anywhere. |
| `SUB name` |  | Starts a subroutine. Writing name calls it; RETURN comes back. The first 128 can also be started over USB or serial. |
| `123, -5, 0x1F` |  | A number pushes itself: decimal −32768 to 32767, or hex 0x0 to 0xFFFE. Numbers next to each other share one instruction. |
| `# comment` |  | Everything after # on a line is ignored. |

| Command | Opcode | Stack | What it does |
|---|---|---|---|
| QUIT | 0x00 | `– → –` | Stops the script. |
| RETURN | 0x05 | `– → –` | Returns from a subroutine to just after the call. |
| DELAY | 0x08 | `ms → –` | Waits ms milliseconds. |
| GET_MS | 0x09 | `– → ms` | The millisecond timer. It counts up and wraps from 32767 to -32768, so compare times by subtracting. |
| DEPTH | 0x0A | `– → count` | How many numbers are on the stack (before this one). |
| DROP | 0x0B | `x → –` | Throws away the top number. |
| DUP | 0x0C | `x → x x` | Copies the top number. |
| OVER | 0x0D | `a b → a b a` | Copies the number just below the top onto the top. |
| PICK | 0x0E | `n → copy` | Copies the number n places below the top (after n is taken), 0–63. 0 PICK is DUP. |
| SWAP | 0x0F | `a b → b a` | Swaps the top two numbers. |
| ROT | 0x10 | `a b c → b c a` | Moves the third number to the top. |
| ROLL | 0x11 | `… n → …` | Moves the number n places below the top (after n is taken) to the top, shifting the ones above it down. 2 ROLL is ROT. |
| PEEK (Mini only) | 0x33 | `n → copy` | Copies the nth number counted from the bottom of the stack (0 is the bottom) to the top. |
| POKE (Mini only) | 0x34 | `value n → –` | Takes n, then value, and puts value at the nth place counted from the bottom of the stack (0 is the bottom), replacing what was there. Pololu's table gives −2, +1, but nothing goes back on top: on the Mini 18, `5 7 0 poke` leaves just 7. |
| BITWISE_NOT | 0x12 | `x → result` | Inverts every bit. |
| LOGICAL_NOT | 0x18 | `x → result` | 1 if x is 0, otherwise 0. |
| NEGATE | 0x1B | `x → result` | −x. |
| POSITIVE | 0x21 | `x → result` | 1 if x > 0, otherwise 0. |
| NEGATIVE | 0x22 | `x → result` | 1 if x < 0, otherwise 0. |
| NONZERO | 0x23 | `x → result` | 1 if x isn't 0, otherwise 0. |
| PLUS | 0x1C | `a b → result` | a + b. |
| MINUS | 0x1D | `a b → result` | a − b. |
| TIMES | 0x1E | `a b → result` | a × b. |
| DIVIDE | 0x1F | `a b → result` | a ÷ b. |
| MOD | 0x20 | `a b → result` | The remainder of a ÷ b. |
| MIN | 0x26 | `a b → result` | The smaller of a and b. |
| MAX | 0x27 | `a b → result` | The larger of a and b. |
| EQUALS | 0x24 | `a b → result` | 1 if a = b, otherwise 0. |
| NOT_EQUALS | 0x25 | `a b → result` | 1 if a ≠ b, otherwise 0. |
| LESS_THAN | 0x28 | `a b → result` | 1 if a < b, otherwise 0. |
| GREATER_THAN | 0x29 | `a b → result` | 1 if a > b, otherwise 0. |
| LOGICAL_AND | 0x19 | `a b → result` | 1 if a and b are both nonzero, otherwise 0. |
| LOGICAL_OR | 0x1A | `a b → result` | 1 if a or b is nonzero, otherwise 0. |
| BITWISE_AND | 0x13 | `a b → result` | The bits set in both a and b. |
| BITWISE_OR | 0x14 | `a b → result` | The bits set in a or b. |
| BITWISE_XOR | 0x15 | `a b → result` | The bits set in exactly one of a and b. |
| SHIFT_LEFT | 0x17 | `a b → result` | a shifted left by b bits. |
| SHIFT_RIGHT | 0x16 | `a b → result` | a shifted right by b bits. |
| SERVO | 0x2A | `target channel → –` | Sets the channel's target in quarter-µs (4000 = 1 ms, 6000 = 1.5 ms). On an Output channel, below 6000 is low and 6000 or more is high. |
| SERVO_8BIT | 0x2B | `value channel → –` | Sets the channel's target from 0–254, mapped across the channel's neutral ± range, as the Mini SSC serial command does. |
| SPEED | 0x2C | `speed channel → –` | Sets the channel's speed limit, in (0.25 µs)/(10 ms); 0 is no limit. |
| ACCELERATION | 0x2D | `accel channel → –` | Sets the channel's acceleration limit, 0–255; 0 is no limit. |
| GET_POSITION | 0x2E | `channel → position` | A servo's current position in quarter-µs, or an Input channel's reading, 0–1023 for 0–5 V. |
| GET_MOVING_STATE | 0x2F | `– → moving` | 1 while any servo held back by its speed or acceleration limit is still moving, otherwise 0. |
| LED_ON | 0x30 | `– → –` | Turns the red LED on. |
| LED_OFF | 0x31 | `– → –` | Turns the red LED off (it stays on while an error bit is set). |
| PWM (Mini only) | 0x32 | `on time period → –` | Turns on the PWM output, with the on time and period in units of 1/48 µs. |
| SERIAL_SEND_BYTE (Mini only) | 0x35 | `byte → –` | Sends the low byte on the TTL serial output (TX). |

## Numbers

A number pushes a value onto the stack. Numbers that are next to each other in the source
(only whitespace and comments between them) become one instruction:

| Numbers in the run | All values 0–255 | Any value outside 0–255 |
|---|---|---|
| one | `02 v` (LITERAL8) | `01 lo hi` (LITERAL) |
| n ≥ 2 | `04 n v1 … vn` (LITERAL8_N) | `03 2n lo1 hi1 … lon hin` (LITERAL_N) |

- LITERAL8_N's count byte is the number of values; LITERAL_N's is the number of bytes
  that follow (2 per value). If any value in a run is outside 0–255, every value in it
  is stored as 2 bytes.
- Negative numbers are two's complement: `-1` is `01 FF FF`.
- A run ends at anything that isn't a number: a command, a keyword, a label, `sub`, or a
  subroutine call. `1 2 if 3 4 endif 5 6` is three runs.
- A run is limited to the stack size: 32 numbers on the Micro, 126 on a Mini. One more is
  a compile error ("Too many literals (> 32) in a row").

Syntax:

- Decimal: optional `-` then digits, -32768 to 32767. Leading zeros are fine (`007`).
  `+5`, `1.5`, `1e3`, `1_000`, `--1` are errors.
- Hex: `0x` or `0X` then hex digits, 0 to 0xFFFF, stored as the 16-bit pattern
  (`0x8000` is `01 00 80`, the same as -32768). No negative hex (`-0x10` is an error).
- Quirk: `0xFFFF` compiles to `02 00` (zero), not to -1. `0xFFFE` is `01 FE FF` as
  expected. It's probably a bug in Pololu's parser. The app's compiler rejects `0xFFFF`
  and asks for `-1`, its one deliberate difference from Pololu's.

## Flow control

Every jump is 3 bytes: `06 lo hi` (JUMP) or `07 lo hi` (JUMP_Z, pops a value and jumps if
it is zero). The address is absolute: the byte offset from the start of the script.
There's no short or relative form, whatever the distance; this was checked from 0 to over
4000 bytes, forward and back.

| Source | Bytes |
|---|---|
| `label:` | nothing; marks the address of the next byte |
| `goto label` | `06` address of label |
| `begin` | nothing; marks the loop start |
| `while` | `07` address just after the loop's closing jump |
| `repeat` | `06` address of the matching `begin` |
| `if` | `07` address of the else branch, or of the end if there's no `else` |
| `else` | `06` address after `endif`, then marks the else branch |
| `endif` | nothing; marks the end |

Examples (addresses from the start of each script):

```
begin 1 while 2 repeat        02 01  07 0A 00  02 02  06 00 00
1 if 2 else 3 endif           02 01  07 0A 00  02 02  06 0C 00  02 03
goto a 1 a: 2                 06 05 00  02 01  02 02
```

Rules the compiler enforces:

- Blocks must close: `BEGIN block was never closed`, `Found REPEAT without a corresponding
  BEGIN`, `Found ELSE/ENDIF without a corresponding IF`, a second `else` in one `if` is an
  error.
- `while` must be directly inside a `begin…repeat`, not inside an `if` within it. A loop
  can have several `while`s (each jumps to the loop's end), and a nested `begin` inside the
  `if` can have its own.
- Blocks aren't tied to subroutines: a `begin` before `sub f` can be closed by a `repeat`
  after it.
- `goto` to an undefined label is an error. Labels and subroutines have separate names: a
  label can share a subroutine's name, `goto` can't target a subroutine, and calling a
  label is an error.
- `return` and `quit` can appear anywhere and are just their opcodes.

## Subroutines

- `sub name` emits nothing. It records the current address as the subroutine's start.
  The compiler doesn't add a `return`; falling off the end runs into whatever follows.
- Subroutines are numbered in the order they are defined, not the order they're first
  called. The first 128 are called with one byte, `0x80 + n`. They can also be started over
  USB or serial by number (RESTART_SCRIPT_AT_SUBROUTINE).
- From the 129th on (Mini only), a call is `36 lo hi`, CALL with the subroutine's
  absolute address.
- The Micro allows only **127** subroutines (0x80–0xFE). The compiler rejects the 128th,
  even though its message says "The limit for the Micro Maestro is 128" and 6.d says 128.
  A Mini uses 0xFF for its 128th.
- A call can come before or after the definition. Calling an undefined subroutine is
  `Did not understand 'FOO'`.
- Names: any word that isn't a number, keyword or command; `sub dup`, `sub begin` and
  `sub 5` are errors. Names are case-insensitive and may contain digits, `_`, `.`, even a
  trailing `:` (`sub a:` defines `A:`). Names don't reach the board: the bytes and CRC
  depend only on the numbering.

The bytecode holds only the call opcodes. The subroutine addresses go in a separate
**subroutine table** (below).

## Words, case and comments

- The source is split on spaces, tabs and newlines (`\n` or `\r\n`). A lone `\r` and a
  no-break space don't separate words.
- `#` starts a comment to the end of the line, even inside a word (`du#p` reads as `du`).
- Everything is case-insensitive.
- A word ending in `:` is a label; the label is the word minus that last colon
  (`a::` defines `a:`, `:` alone defines an empty label). `a : 1` is an error (`a` isn't
  a known word).
- Keywords: `goto`, `sub`, `begin`, `while`, `repeat`, `if`, `else`, `endif`. A
  `goto` or `sub` at the very end of the script, with no name after it, is silently ignored.
- Anything else that isn't a number, a command or a defined subroutine is
  `Did not understand '…'`. Error messages give `script:line:column`.

## CRC

The SDK writes a CRC of the script to the SCRIPT_CRC parameter (22) after uploading.
It is CRC-16/ARC (polynomial 0x8005 reflected, so `0xA001`; initial value 0; no final XOR)
over **256 bytes of subroutine table followed by the bytecode**. In that table, entry n at
offset 2n holds subroutine n's address, little-endian, and **unused entries count as 0x00**
(although they're written to the board as 0xFF). Because leading zero bytes don't change
an ARC CRC, a script with no subroutines, or whose subroutines all start at address 0, has
the same CRC as its bytecode alone. Subroutines reached by CALL (the 129th on) aren't in the
table. The appended QUIT (below) isn't included. This model matches every successful
compile in golden.json.

```js
function crc16arc(bytes, crc = 0) {
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xA001 : crc >>> 1;
  }
  return crc;
}
// scriptCrc = crc16arc([...subroutineTable /* 256 bytes, 0x00 for unused */, ...bytecode])
```

## Uploading (from the SDK's Usc.cs)

1. Check the length: at most 1024 bytes on the Micro, 8192 on a Mini
   (`usc.maxScriptLength`). The compiler itself doesn't check; the SDK refuses a longer script.
2. If the script is shorter than the maximum, append one `00` (QUIT), so a script that
   runs off the end stops instead of running stale flash.
3. Stop the script: SET_SCRIPT_DONE (0xA2) with value 1.
4. ERASE_SCRIPT (0xA0).
5. Write the subroutine table: 256 bytes, every byte 0xFF except the used entries, as 16
   WRITE_SCRIPT (0xA1) requests of 16 bytes, at block indexes starting from 64 on the Micro
   (byte offset 1024) or 512 on a Mini (8192), i.e. just past the script area.
6. Write the bytecode with WRITE_SCRIPT, 16 bytes per request, at block 0, 1, 2…; the last
   block is padded with 0xFF (erased flash, so the write changes nothing there).
7. Set SCRIPT_CRC (parameter 22) to the CRC above.
8. REINITIALIZE (0x90), as UscCmd does after loading a script. This turns servo pulses off
   and starts the script if SCRIPT_DONE (parameter 24, "run at startup" when 0) is 0.
9. Start it, if wanted, with SET_SCRIPT_DONE 0, or RESTART_SCRIPT (0xA5) /
   RESTART_SCRIPT_AT_SUBROUTINE (0xA3) followed by SET_SCRIPT_DONE 0.

The board can't send the script back, so the only way to check what's on it is SCRIPT_CRC.

Requests (all vendor, host to device; SDK Usc_protocol.cs and Usc.cs):

| Request | Code | wValue | wIndex | Data |
|---|---|---|---|---|
| ERASE_SCRIPT | 0xA0 | 0 | 0 | none |
| WRITE_SCRIPT | 0xA1 | 0 | block index (16 bytes each) | 16 bytes |
| SET_SCRIPT_DONE | 0xA2 | 0 run, 1 stop, 2 run one instruction | 0 | none |
| RESTART_SCRIPT_AT_SUBROUTINE | 0xA3 | 0 | subroutine number (0–127) | none |
| RESTART_SCRIPT_AT_SUBROUTINE_WITH_PARAMETER | 0xA4 | parameter (16-bit) | subroutine number | none |
| RESTART_SCRIPT | 0xA5 | 0 | 0 | none |

The SDK's comment says a restart leaves the script paused, so it's followed by
SET_SCRIPT_DONE 0 to run it.

`Maestro.uploadScript(compiled)` in [web/maestro.js](../web/maestro.js) does steps 1–8 and
then reads SCRIPT_CRC back to check it. It checks the size and that the script was compiled
for this kind of Maestro before erasing anything. `startScript`, `stopScript`, `stepScript`
and `restartScript(subroutine, parameter)` do the rest. `tests/maestro-script.test.mjs`
checks the requests against a fake Micro; on the Micro Maestro 6 test board, every one of
them works, and on the Mini Maestro 18, upload, start and run do.

## Limits (6.d)

| | Micro Maestro | Mini Maestro 12, 18, 24 |
|---|---|---|
| Script size | 1024 bytes | 8192 bytes |
| Stack | 32 values (and the longest run of numbers) | 126 |
| Call stack | 10 | 126 |
| Subroutines | 128 per 6.d, 127 in practice (the compiler refuses the 128th) | unlimited (after 128, calls are 3 bytes and can't be started over USB or serial) |
| Extra commands | | PEEK, POKE, PWM, SERIAL_SEND_BYTE |

Pololu's compiler checks only the number-run and subroutine limits; it doesn't check the
call stack, stack depth at run time, or script size. The app checks the script size when
uploading, and its compiler warns (but still compiles) when the call stack can overflow:

- Every jump and call goes to a fixed address, so the compiler follows every path from the
  start and from each subroutine (through branches, loops and `goto`s, up to `return` or
  `quit`) and collects the calls on them into a call graph.
- Without cycles, the longest chain in that graph is an upper bound on the calls open at
  once. It's checked from the start of the script and from each of the first 128
  subroutines (which USB or serial can start; counted as one open call). The bound can
  count a chain the data never takes, but it is never too low. The warning gives the chain.
- A cycle has no bound the compiler can work out: a subroutine that calls itself, directly
  or through others, or that `goto`s back into code that calls it again without returning
  (each pass leaves a call open). The warning names it, for example `A → B → A`. A
  recursion that is meant to stop is reported too, since its depth depends on the data.
- Loops that call subroutines, and subroutines that return from inside a loop, are fine.
  None of Pololu's 6.c examples get a warning.

## Pololu's example scripts

The scripts from section 6.c compile to the sizes the manual gives: the five-position
servo loop is 58 bytes, 31 with a subroutine, 29 with 8-bit positions, 26 with the
numbers on one line. The sine-wave example is the exception: the manual says 34 bytes but
the compiler gives 54, and its 31 numbers alone take 33 bytes (`04 1F` + 31), so the
manual's figure looks out of date. All sixteen examples are in golden.json.
