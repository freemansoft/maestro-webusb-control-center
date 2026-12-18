"""Probe a Maestro's bootloader: does it show up as a serial port, and does it answer?

    python3 tools/maestro_bootloader_probe.py           # list Pololu devices and serial ports
    python3 tools/maestro_bootloader_probe.py --start   # bootloader, handshake, leave

Without --start this only lists: nothing is sent to the Maestro.

With --start it sends START_BOOTLOADER (0xFF) to the one Maestro plugged in.
The Maestro disconnects and comes back as its bootloader, a different USB
device. The probe lists that device and its serial ports, then sends the
handshake from Pololu's FirmwareUpgrade.cs: "fwbootload", which the bootloader
should echo as "FWBOOTLOAD". It never sends the erase command ("s"), so the
Maestro's firmware is left alone. Last it sends "*", which FirmwareUpgrade.cs
sends to leave the bootloader, and waits for the Maestro to come back.

If a Maestro is already in its bootloader, --start does only the handshake
and leave steps.

If the Maestro doesn't come back, unplug it and plug it back in. That should
start its firmware again, but it hasn't been tried. If it doesn't, Pololu's
Control Center on Windows or Linux can reinstall the firmware (user's guide
4.f and 4.f.1).
"""

import argparse
import sys
import time

import libusb_package
import usb.core
import usb.util
from serial import Serial, SerialException
from serial.tools import list_ports

VENDOR_ID = 0x1FFB
MAESTROS = {0x0089: "Micro Maestro 6", 0x008A: "Mini Maestro 12",
            0x008B: "Mini Maestro 18", 0x008C: "Mini Maestro 24"}
OUT = 0x40  # vendor request, host-to-device
START_BOOTLOADER = 0xFF
HANDSHAKE, LEAVE = b"fwbootload", b"*"


def version(d):
    """bcdDevice as a version: 0x0102 is 1.02."""
    return f"{d.bcdDevice >> 8:x}.{d.bcdDevice & 0xFF:02x}"


def text(read):
    try:
        return read()
    except (usb.core.USBError, ValueError, NotImplementedError):
        return None


def pololu_devices():
    return list(libusb_package.find(find_all=True, idVendor=VENDOR_ID))


def pololu_ports():
    return [p for p in list_ports.comports() if p.vid == VENDOR_ID]


def describe(d):
    name = MAESTROS.get(d.idProduct, "not a Maestro: a bootloader?")
    print(f"  USB {VENDOR_ID:04x}:{d.idProduct:04x} ({name}), version {version(d)}, "
          f"serial number {text(lambda: d.serial_number)}, product {text(lambda: d.product)!r}")
    for cfg in d:
        for i in cfg:
            print(f"    interface {i.bInterfaceNumber}: class 0x{i.bInterfaceClass:02x}, "
                  f"endpoints {[hex(e.bEndpointAddress) for e in i]}")


def show():
    devices, ports = pololu_devices(), pololu_ports()
    print("Pololu USB devices:" if devices else "No Pololu USB devices.")
    for d in devices:
        describe(d)
    print("Pololu serial ports:" if ports else "No Pololu serial ports.")
    for p in ports:
        print(f"  {p.device}: USB {p.vid:04x}:{p.pid:04x}, serial number {p.serial_number}, {p.description}")
    return devices


def wait_for(find, seconds, what):
    print(f"Waiting up to {seconds} s for {what}...")
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        found = find()
        if found:
            return found
        time.sleep(0.25)
    return None


def handshake(port):
    """Send the bootloader handshake, and leave the bootloader if it answers. True if it did."""
    print(f"Opening {port}...")
    try:
        with Serial(port, 9600, timeout=2, write_timeout=2) as s:
            s.reset_input_buffer()
            s.write(HANDSHAKE)
            got = s.read(len(HANDSHAKE))
            print(f"Sent {HANDSHAKE!r}, received {got!r} (expected {HANDSHAKE.upper()!r}).")
            if got != HANDSHAKE.upper():
                return False
            print(f"Handshake worked. Sending {LEAVE!r} to leave the bootloader.")
            s.write(LEAVE)
            s.flush()
            time.sleep(0.2)
            return True
    except SerialException as e:
        print(f"Serial port error: {e}")
        return False


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--start", action="store_true",
                        help="put the Maestro in its bootloader, handshake and leave (default: only list)")
    args = parser.parse_args()

    devices = show()
    if not args.start:
        return
    maestros = [d for d in devices if d.idProduct in MAESTROS]
    others = [d for d in devices if d.idProduct not in MAESTROS]

    if len(maestros) == 1 and not others:
        m = maestros[0]
        print(f"\nSending START_BOOTLOADER to the {MAESTROS[m.idProduct]} "
              f"(serial number {text(lambda: m.serial_number)}, firmware {version(m)}).")
        try:
            m.ctrl_transfer(OUT, START_BOOTLOADER, 0, 0)
        except usb.core.USBError as e:
            print(f"The request ended with {e} (the Maestro may have reset before answering).")
        usb.util.dispose_resources(m)
        found = wait_for(lambda: [d for d in pololu_devices() if d.idProduct not in MAESTROS], 10,
                         "the bootloader's USB device")
        if not found:
            print("No bootloader appeared. Pololu devices now:")
            show()
            sys.exit("Unplug the Maestro and plug it back in.")
    elif not maestros and len(others) == 1:
        print("\nNo Maestro, one other Pololu device: treating it as a Maestro left in its bootloader.")
        found = others
    else:
        sys.exit("\nPlug in exactly one Maestro, or one Maestro in its bootloader, and nothing else from Pololu.")

    boot = found[0]
    print("The bootloader:")
    describe(boot)
    ports = wait_for(lambda: [p for p in pololu_ports() if p.pid == boot.idProduct], 5, "its serial port")
    if not ports:
        print("The bootloader has no serial port on this computer. Serial ports now:")
        show()
        sys.exit("Unplug the Maestro and plug it back in.")
    for p in ports:
        print(f"  {p.device}: {p.description}")
    if len(ports) > 1:
        print("More than one port: trying the first.")

    if not handshake(ports[0].device):
        sys.exit("The bootloader didn't answer the handshake. Unplug the Maestro and plug it back in.")
    back = wait_for(lambda: [d for d in pololu_devices() if d.idProduct in MAESTROS], 10, "the Maestro to come back")
    if not back:
        print("The Maestro didn't come back. Pololu devices now:")
        show()
        sys.exit("Unplug the Maestro and plug it back in.")
    print(f"The Maestro is back: {MAESTROS[back[0].idProduct]}, firmware {version(back[0])}.")


if __name__ == "__main__":
    main()
