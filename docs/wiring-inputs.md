# Wiring buttons, switches and potentiometers to a Maestro

How to connect an input to a Pololu Maestro, and why a button on its own doesn't work. The
official version is section [7.b Attaching Servos and Peripherals](https://www.pololu.com/docs/0J40/7.b)
of Pololu's user's guide; this page says the same with diagrams, plus what was found on the test
boards.

## Set the channel to Input first

On the Settings tab, set the channel to **Input** and save, then wire it. Never set a channel with
a button or pot on it to Servo or Output: the Maestro would then drive the pin, and pressing the
button (or turning the pot to one end) would short that output to 5 V or ground.

## A button or switch needs a pull-up resistor

An input that's connected to nothing "floats": it reads whatever stray voltage it picks up, so
an open button reads random values. A resistor holds the pin at a known level while the button is
open. Of the Maestros, **only the Mini Maestro 24 has pull-ups built in**, and only on **channels
18–20** (the setting "Enable pull-ups on channels 18-20", section
[4.b](https://www.pololu.com/docs/0J40/4.b)). On every other channel, and on the Micro Maestro 6,
Mini Maestro 12 and Mini Maestro 18, add a resistor.

**Pull-up (the usual way, and Pololu's).** A resistor from the signal pin to 5 V, and the button
from the signal pin to ground. Pololu gives 1–100 kΩ; 10 kΩ is a common choice.

```
5V (out) ──[ 10 kΩ ]──┬── signal pin of the input channel
                      │
                   [button]
                      │
GND ──────────────────┘
```

- Released: the resistor pulls the pin up to 5 V, so it reads **1023**.
- Pressed: the button connects the pin to ground, so it reads **0**.
- In a script, "pressed" is `0 get_position 500 less_than` (for channel 0), as in Pololu's
  button examples (section [6.c](https://www.pololu.com/docs/0J40/6.c)).

**Pull-down (the other way round).** The button from 5 V to the signal pin, and the resistor from
the signal pin to ground. Pressed then reads 1023 and released 0, so "pressed" is
`500 greater_than`.

```
5V (out) ─────────────┐
                   [button]
                      │
                      ├── signal pin of the input channel
GND ──────[ 10 kΩ ]───┘
```

**Never wire a button straight between 5 V and ground** with no resistor in the path: pressing it
would short the supply.

On a Mini Maestro 24, with "Enable pull-ups on channels 18-20" on, a button on channel 18, 19 or
20 needs no resistor: wire it from the signal pin to ground. (Not yet tried on a board: the test
boards are a Micro 6 and a Mini 18.)

## A potentiometer

The two outer legs to 5 V and ground, the middle leg (the wiper) to the signal pin. Pololu asks for
at least 1 kΩ; the Mini 18 test board uses a 10 kΩ pot on channel 0, reading 0–1023 as it turns.

```
5V (out) ──── outer leg
                 pot ◄── wiper ── signal pin of the input channel
GND ───────── outer leg
```

A pot needs an **analog** input (below).

## Analog and digital-only inputs

| Maestro | Analog inputs (read 0–1023) | Digital-only inputs (read 0 or 1023) |
|---|---|---|
| Micro Maestro 6 | channels 0–5 | none |
| Mini Maestro 12 | channels 0–11 | none |
| Mini Maestro 18 | channels 0–11 | channels 12–17 |
| Mini Maestro 24 | channels 0–11 | channels 12–23 |

- An analog input reads the pin's voltage, 0–5 V as 0–1023. A button on one is read with a
  threshold (`500 less_than`).
- A digital-only input reads exactly 0 or 1023 (measured on the Mini 18), which suits a button
  but not a pot.

## Which 5 V to use

Use the **5V (out)** pin, which comes from the Maestro's own regulator (or from USB). On the Mini
18 test board it's the pin the pot's top leg goes to. Pololu says how much current it can spare
for your own parts: about 50 mA on a Mini Maestro, about 20 mA on a Micro Maestro, when the board
is powered through VIN. A pull-up or a pot draws well under 1 mA.

Don't take the 5 V for an input from the servo power rail. Pololu doesn't forbid it, but the rail
carries whatever the servo supply is: often 6 V or more, which is above the 0–5 V an input reads,
and on a Mini nothing at all unless a servo supply is connected (USB doesn't power a Mini's servo
rail).

## Where to plug in on the test boards

The test boards in the main [README](../README.md#test-hardware) have these inputs in use, so a
button would go on a free channel:

- Micro Maestro 6: the pot on channel 4, and a wire from channel 5 to channel 3.
- Mini Maestro 18: the pot on channel 0, the LED on 12, a wire from 14 to 15, and channel 16. A
  button could go on 13 or 17 (digital-only), or on any free channel from 2 to 11.
