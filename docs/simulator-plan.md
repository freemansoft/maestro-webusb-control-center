# Plan: a script simulator in the browser

A way to run or step a Maestro script in the page with no board attached, watching the stack,
the servos and the outputs. It's for people without a board, for classrooms, and for checking a
script before it moves real hardware. This is a plan; nothing here is built yet.

## What exists to model on

There is no Maestro simulator to copy. Pololu's own Maestro Control Center has an editor and a
step button, but they step the script on a real board
([4.d Entering a Script](https://www.pololu.com/docs/0J40/4.d)). A search found no third-party
Maestro emulator. The pieces it needs do have good models elsewhere:

| Model | What to take from it |
|---|---|
| **This page's Script tab** | The controls (upload, start, stop, continue, step, start from a subroutine with a number) and the "Running" line. The simulator should drive the same buttons, so moving between the simulator and a board changes nothing else. |
| **Pololu's Maestro Control Center** | Its step-one-instruction debugger, which this page already copies for real boards. |
| **Easy Forth** ([ruv.github.io/easyforth](https://ruv.github.io/easyforth), [source](https://www.github.com/skilldrick/easyforth)) | A stack language taught with a small JavaScript interpreter and the stack drawn after each step. The Maestro's language is described by Pololu as very like Forth. |
| **RunForth** ([source](https://github.com/rlamorea/runforth)) | Showing the stack beside each line as it executes. That's the stack column (`web/stack-analyzer.js`) with real values instead of predicted ones. |
| **Wokwi** ([docs](https://docs.wokwi.com), [supported parts](https://docs.wokwi.com/getting-started/supported-hardware)) | A virtual board in the browser: servos, potentiometers and LEDs you can see and turn. Its parts are drawn by an open-source set of web components that might be reusable here, if their licence allows. Its Arduino engine (AVR8js) emulates a whole CPU, which isn't needed: the Maestro's bytecode can be run directly. |

## What the simulator runs

**The compiled bytecode, not the source.** It takes the same bytes as an upload: the bytecode,
the subroutine table, the Micro or Mini limits. Two benefits:
- it checks the compiler too;
- its program counter means what the board's does, so the Running line ("at 0x0012 (line 5)")
  works unchanged. Highlighting the running line in the editor would be new work, useful for
  the board too.

The parts:

1. **The interpreter** (`web/script-vm.js`, no page code, like the compiler). It covers:
   - the data stack (32 or 126 numbers) and the call stack (10 or 126);
   - the program counter;
   - the error bits the board sets: 6 stack, 7 call stack, 8 program counter;
   - a millisecond timer for GET_MS, wrapping like the board's;
   - DELAY as simulated time;
   - every opcode in `OPCODES`, with stack effects already listed in `script-commands.js` and
     PEEK and POKE as measured on the Mini 18.
2. **The board model.**
   - **Each channel:** mode, min and max, target, and position.
   - **Servo positions** move toward their targets under speed and acceleration limits, in the
     units Pololu gives.
   - **Inputs** come from sliders: 0–1023 for analog inputs, and 0 or 1023 for digital-only ones
     (channel 12 and up on a Mini 18 or 24).
   - **Outputs** are high or low.
   - **The rest:** the PWM output, the red LED, and bytes sent with SERIAL_SEND_BYTE.
   - **Settings** come from the connected board if there is one, otherwise a chosen model at
     factory settings, edited in the Settings tab as now.
3. **The page.**
   - A **Simulate** switch on the Script tab makes the run buttons act on the simulator instead
     of the board.
   - A **virtual board** panel shows servo dials, input sliders, output and LED lights, the PWM
     duty, and a log of serial bytes.
   - A **speed** control: real time, fast, or one step at a time.
   - While stepping, the stack column shows the real stack beside its prediction.

## Checking it against real boards

A simulator is only useful if it does what the board does. We have the tools for that from
testing the Mini 18: upload over USB, step one instruction (SET_SCRIPT_DONE 2), and read the
program counter, stack and call stack.

A `tools/` script would run a test script on a board one step at a time, record each step's
program counter and stack, and compare that trace with the simulator's. Run on the Micro 6 and
the Mini 18 with the samples and Pololu's examples, any difference shows a behaviour to fix or
to measure.

## Behaviour to measure on a board first

Pololu's guide doesn't settle these:

- DIVIDE and MOD with negative numbers, and SHIFT_RIGHT of a negative number (sign kept or not).
- What happens on a script error: does the script stop, and where does the program counter stay?
- How positions move under speed and acceleration, tick by tick, and when GET_MOVING_STATE drops
  to 0.
- What GET_POSITION gives on an Output channel, and on a servo channel that is off (target 0).
- SERVO_8BIT's mapping with a channel's neutral and range.
- Time: how long instructions take (a loop with no DELAY), and DELAY 0 or a negative DELAY.
- PEEK and POKE past the top of the stack.

## Steps

1. **Interpreter and tests.** Run every sample and Pololu example to a known state; a trace tool
   for comparing with a board; measure the behaviours above. About the size of the compiler.
2. **Board model.** Channels, inputs, outputs, PWM, the LED, speed and acceleration, the serial
   log.
3. **The page.** The Simulate switch, the virtual board panel, and stepping with the stack
   column.
4. **Extras.**
   - Serial loopback in the simulator, so `samples/mini/07-serial-loopback.txt` works there.
   - Mailbox values set from the virtual board, as with `06-mailbox.txt`.
   - A time-scaled view of servo moves.

## Not in scope

- Emulating USB or the serial command protocols. The page's other tabs talk to real boards only.
- Exact timing. Simulated time follows DELAY and the servo period, not instruction cycles.
