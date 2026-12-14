#!/usr/bin/env python3
"""Raw TCP bridge for the EgeKey board's serial port (the transport src/device.ts speaks).

Run it on the PC the board is plugged into:

    python serial-bridge.py --port COM22 --listen 192.168.2.106:4820 --allow 172.16.2.33

- Only addresses given with --allow may connect (others are refused and logged).
- One client at a time. The serial port is opened when the client connects and released
  when it disconnects, with DTR/RTS held low so opening does not reset the ESP32-S3.
- Bytes are passed through unchanged. The board still asks for its PIN and a USER press
  before it signs anything. Stop with Ctrl+C.

Needs Python 3.8+. pyserial is installed for the current user if it is missing.
"""
import argparse
import logging
import socket
import subprocess
import sys
import threading

try:
    import serial
except ImportError:
    print("pyserial missing: installing it for this user...")
    subprocess.check_call([sys.executable, "-m", "pip", "install", "--user", "pyserial"])
    import importlib
    import site

    sys.path.append(site.getusersitepackages())
    importlib.invalidate_caches()
    import serial

log = logging.getLogger("bridge")


def pump_serial_to_socket(ser, conn, alive):
    while alive.is_set():
        try:
            data = ser.read(ser.in_waiting or 1)
        except (serial.SerialException, OSError) as e:
            log.warning("serial read failed (%s)", e)
            break
        if data:
            try:
                conn.sendall(data)
            except OSError:
                break
    alive.clear()


def handle(port_name, conn):
    try:
        ser = serial.serial_for_url(port_name, do_not_open=True)
        ser.baudrate = 115200
        ser.timeout = 0.05
        ser.dtr = False  # opening must not reset or strap the chip
        ser.rts = False
        ser.open()
    except (serial.SerialException, OSError) as e:
        log.error("cannot open %s: %s (is another program using it?)", port_name, e)
        return
    alive = threading.Event()
    alive.set()
    reader = threading.Thread(target=pump_serial_to_socket, args=(ser, conn, alive), daemon=True)
    reader.start()
    try:
        while alive.is_set():
            data = conn.recv(4096)
            if not data:
                break
            ser.write(data)
    except (OSError, serial.SerialException) as e:
        log.info("connection ended (%s)", e)
    finally:
        alive.clear()
        reader.join(2)
        ser.close()


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--port", required=True, help="serial port of the board, e.g. COM22")
    ap.add_argument("--listen", default="127.0.0.1:4820", help="host:port to listen on")
    ap.add_argument("--allow", action="append", default=[], help="client IP allowed to connect (repeatable)")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")

    host, port = args.listen.rsplit(":", 1)
    allowed = set(args.allow) | {"127.0.0.1"}
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind((host, int(port)))
    srv.listen(1)
    log.info("%s on %s:%s, allowed clients: %s", args.port, host, port, ", ".join(sorted(allowed)))
    try:
        while True:
            conn, (ip, _) = srv.accept()
            if ip not in allowed:
                log.warning("refused %s (not in --allow)", ip)
                conn.close()
                continue
            conn.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            log.info("client %s connected; %s open", ip, args.port)
            try:
                handle(args.port, conn)
            finally:
                conn.close()
                log.info("client %s disconnected; %s released", ip, args.port)
    except KeyboardInterrupt:
        log.info("stopped")


if __name__ == "__main__":
    main()
