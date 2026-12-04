"""Read-only probe of a Micro Maestro over its native USB interface.

Only device-to-host requests: GET_PARAMETER (0x81) and GET_VARIABLES (0x83).
Nothing is written to the board.

    python3 tools/maestro_probe.py
"""

from maestro_usb import (
    BLOCK, CHANNELS, INITIALIZED, IO_MASK_C, OUTPUT_MASK_C, SCRIPT_CRC, SCRIPT_DONE,
    SERIAL_DEVICE_NUMBER, SERIAL_FIXED_BAUD_RATE, SERIAL_MODE, SERIAL_MODES, SERIAL_TIMEOUT,
    SERVO_PERIOD, SERVOS_AVAILABLE, MicroMaestro, channel_base, port_bit, servo_period_ms,
)


def main():
    m = MicroMaestro()
    print("serial number:", m.serial_number, "| bcdDevice:", hex(m.dev.bcdDevice))
    for cfg in m.dev:
        for intf in cfg:
            eps = [hex(ep.bEndpointAddress) for ep in intf]
            print(f"  interface {intf.bInterfaceNumber} alt {intf.bAlternateSetting}: "
                  f"class 0x{intf.bInterfaceClass:02x} sub 0x{intf.bInterfaceSubClass:02x} "
                  f"endpoints {eps}")

    print("INITIALIZED:", m.get(INITIALIZED))
    servos, period = m.get(SERVOS_AVAILABLE), m.get(SERVO_PERIOD)
    print("SERVOS_AVAILABLE:", servos)
    print(f"SERVO_PERIOD: {period} -> {servo_period_ms(period, servos):.2f} ms")
    mode = m.get(SERIAL_MODE)
    print("SERIAL_MODE:", mode, SERIAL_MODES[mode] if mode < len(SERIAL_MODES) else "?")
    print("SERIAL_FIXED_BAUD_RATE (SPBRG):", m.get(SERIAL_FIXED_BAUD_RATE, 2))
    print("SERIAL_TIMEOUT (10 ms):", m.get(SERIAL_TIMEOUT, 2))
    print("SERIAL_DEVICE_NUMBER:", m.get(SERIAL_DEVICE_NUMBER))
    io, out = m.get(IO_MASK_C), m.get(OUTPUT_MASK_C)
    print(f"IO_MASK_C: {io:08b}  OUTPUT_MASK_C: {out:08b}")
    print("SCRIPT_CRC:", hex(m.get(SCRIPT_CRC, 2)), "| SCRIPT_DONE:", m.get(SCRIPT_DONE))

    for ch in range(CHANNELS):
        bit = port_bit(ch)
        ch_mode = "Servo" if not io & bit else ("Output" if out & bit else "Input")
        block = {name: m.get(channel_base(ch) + off, size) for name, off, size in BLOCK}
        print(f"  ch{ch}: {ch_mode:6} home={block['home']} min={block['min'] * 64} "
              f"max={block['max'] * 64} neutral={block['neutral']} range={block['range'] * 127} "
              f"speed_byte={block['speed']} accel={block['accel']}")

    v = m.variables()
    print("GET_VARIABLES returned", v["bytes"], "bytes")
    print("  errors:", hex(v["errors"]), "| scriptDone:", v["script_done"])
    for ch, c in enumerate(v["channels"]):
        print(f"  ch{ch}: position={c['position']} target={c['target']} "
              f"speed={c['speed']} accel={c['accel']}")


if __name__ == "__main__":
    main()
