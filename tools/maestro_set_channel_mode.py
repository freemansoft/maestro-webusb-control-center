"""Set one Micro Maestro channel to Input, Output, or Servo with factory settings.

    python3 tools/maestro_set_channel_mode.py 4 input            # show what would change
    python3 tools/maestro_set_channel_mode.py 4 input --write    # change it
    python3 tools/maestro_set_channel_mode.py 5 output --write   # digital output
    python3 tools/maestro_set_channel_mode.py 4 servo --write    # back to factory Servo

This changes the Maestro's stored settings, the same way Pololu's Maestro
Control Center does (SDK Usc.setUscSettings and fixSettings): it writes the
channel's settings and the channel mode masks with SET_PARAMETER (0x82), then
REINITIALIZE (0x90), and reads everything back to check it. Reinitializing turns
every servo's pulses off, and unlike the web page this tool doesn't send the
targets back.
"""

import argparse
import sys

from maestro_usb import BLOCK, CHANNELS, IO_MASK_C, OUTPUT_MASK_C, MicroMaestro, channel_base, port_bit

# The settings Pololu's tools store with each mode (SDK fixSettings), as stored
# values; servo is Pololu's factory servo settings. Same as MODE_SETTINGS in
# web/maestro-settings.js.
SETTINGS = {
    "input": {"home": 1, "min": 0, "max": 16, "neutral": 1024, "range": 15, "speed": 0, "accel": 0},
    "output": {"home": 0, "min": 62, "max": 125, "neutral": 6000, "range": 15, "speed": 0, "accel": 0},
    "servo": {"home": 0, "min": 62, "max": 125, "neutral": 6000, "range": 15, "speed": 0, "accel": 0},
}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("channel", type=int, choices=range(CHANNELS))
    parser.add_argument("mode", choices=SETTINGS)
    parser.add_argument("--write", action="store_true", help="change the board (default: only show)")
    args = parser.parse_args()

    m = MicroMaestro()
    ch, bit, base = args.channel, port_bit(args.channel), channel_base(args.channel)

    def read_state():
        state = {name: m.get(base + off, size) for name, off, size in BLOCK}
        state["io_mask"], state["output_mask"] = m.get(IO_MASK_C), m.get(OUTPUT_MASK_C)
        return state

    before = read_state()
    want = dict(SETTINGS[args.mode])
    want["io_mask"] = before["io_mask"] & ~bit if args.mode == "servo" else before["io_mask"] | bit
    want["output_mask"] = (before["output_mask"] | bit if args.mode == "output"
                           else before["output_mask"] & ~bit)

    print(f"Micro Maestro serial {m.serial_number}, channel {ch} -> {args.mode}")
    for key in want:
        mark = "" if before[key] == want[key] else "   <- changes"
        print(f"  {key:12} {before[key]:5} -> {want[key]:5}{mark}")
    if before == want:
        print("Already set; nothing to do.")
        return
    if not args.write:
        print("Not written. Add --write to change the board.")
        return

    for name, off, size in BLOCK:
        m.put(base + off, size, want[name])
    m.put(IO_MASK_C, 1, want["io_mask"])
    m.put(OUTPUT_MASK_C, 1, want["output_mask"])
    m.reinitialize()

    after = read_state()
    if after != want:
        sys.exit(f"Read back does not match: {after}")
    print("Written, reinitialized, and read back OK.")


if __name__ == "__main__":
    main()
