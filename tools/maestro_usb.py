"""Shared Micro Maestro USB constants and helpers for the Python tools.

The same values are in web/maestro.js, web/maestro-settings.js and
web/models/micro-maestro-6.js; keep them in sync. docs/maestro-usb-protocol.md says which were measured and which come from
Pololu's USB SDK.
"""

import time

import libusb_package

VENDOR_ID, MICRO_MAESTRO_6 = 0x1FFB, 0x0089
IN, OUT = 0xC0, 0x40  # vendor request to the device: device-to-host, host-to-device
GET_PARAMETER, SET_PARAMETER, GET_VARIABLES, REINITIALIZE = 0x81, 0x82, 0x83, 0x90

# Parameter IDs.
INITIALIZED, SERVOS_AVAILABLE, SERVO_PERIOD, SERIAL_MODE = 0, 1, 2, 3
SERIAL_FIXED_BAUD_RATE, SERIAL_TIMEOUT, SERIAL_DEVICE_NUMBER = 4, 6, 10
IO_MASK_C, OUTPUT_MASK_C, SCRIPT_CRC, SCRIPT_DONE = 16, 17, 22, 24

SERIAL_MODES = ["USB_DUAL_PORT", "USB_CHAINED", "UART_DETECT_BAUD_RATE", "UART_FIXED_BAUD_RATE"]
CHANNELS = 6

# Each channel's settings block starts at parameter 30 + 9 * channel: (name, offset, size).
BLOCK = [("home", 0, 2), ("min", 2, 1), ("max", 3, 1), ("neutral", 4, 2),
         ("range", 6, 1), ("speed", 7, 1), ("accel", 8, 1)]


def channel_base(ch):
    return 30 + 9 * ch


def port_bit(ch):
    """Channel ch's bit in IO_MASK_C and OUTPUT_MASK_C: ch for 0-3, ch + 2 for 4-5."""
    return 1 << (ch if ch < 4 else ch + 2)


def servo_period_ms(period, servos):
    """SDK periodToMicroseconds: value * 256 * servos / 12 µs (156 with 6 servos = 19.97 ms)."""
    return period * 256 * servos / 12 / 1000


class MicroMaestro:
    """A Micro Maestro 6 opened with pyusb. Reads need no claimed interface on macOS."""

    def __init__(self):
        self.dev = libusb_package.find(idVendor=VENDOR_ID, idProduct=MICRO_MAESTRO_6)
        if self.dev is None:
            raise SystemExit("no Micro Maestro found")

    @property
    def serial_number(self):
        return self.dev.serial_number

    def get(self, pid, size=1):
        data = self.dev.ctrl_transfer(IN, GET_PARAMETER, 0, pid, size)
        if len(data) != size:
            raise RuntimeError(f"parameter {pid}: {len(data)} bytes, expected {size}")
        return int.from_bytes(bytes(data), "little")

    def put(self, pid, size, value):
        if not 0 <= value < 1 << (8 * size):
            raise ValueError(f"parameter {pid}: {value} doesn't fit in {size} byte(s)")
        self.dev.ctrl_transfer(OUT, SET_PARAMETER, value, (size << 8) | pid)

    def reinitialize(self):
        """Apply stored settings. This also turns every servo's pulses off."""
        self.dev.ctrl_transfer(OUT, REINITIALIZE, 0, 0)
        time.sleep(0.05)  # the SDK waits 50 ms

    def variables(self):
        """GET_VARIABLES: 140 bytes on the Micro. Channel n is at 98 + 7n."""
        raw = bytes(self.dev.ctrl_transfer(IN, GET_VARIABLES, 0, 0, 256))
        u16 = lambda o: int.from_bytes(raw[o:o + 2], "little")  # noqa: E731
        return {
            "bytes": len(raw),
            "errors": u16(2),
            "script_done": raw[96],
            "channels": [{"position": u16(98 + 7 * ch), "target": u16(100 + 7 * ch),
                          "speed": u16(102 + 7 * ch), "accel": raw[104 + 7 * ch]}
                         for ch in range(CHANNELS)],
        }
