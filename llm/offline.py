"""Process-wide Python audit guard. Native-code isolation requires OS enforcement."""
import ipaddress
import os
import socket
import sys
import threading

_lock = threading.Lock()
_installed = False
_blocked = 0
_events = {"socket.connect", "socket.sendto", "socket.getaddrinfo",
           "socket.gethostbyname", "socket.gethostbyaddr", "socket.getnameinfo"}


def _loopback(host):
    if not isinstance(host, str):
        return False
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _audit(event, args):
    global _blocked
    if event not in _events:
        return
    if event in ("socket.connect", "socket.sendto"):
        addr = args[1]
        permitted = isinstance(addr, tuple) and bool(addr) and _loopback(addr[0])
    elif event == "socket.getnameinfo":
        addr = args[0]
        permitted = isinstance(addr, tuple) and bool(addr) and _loopback(addr[0]) and bool(args[1] & socket.NI_NUMERICHOST)
    elif event == "socket.getaddrinfo":
        permitted = _loopback(args[0]) and bool(args[4] & socket.AI_NUMERICHOST) if len(args) > 4 else False
        # CPython audit args are host, port, family, type, protocol (no flags).
        # Numeric addresses need no DNS; reject names.
        permitted = _loopback(args[0])
    else:
        permitted = False
    if not permitted:
        with _lock:
            _blocked += 1
        raise PermissionError("INTENTFLOW_EXTERNAL_NETWORK_BLOCKED")


def install_guard():
    global _installed
    with _lock:
        if not _installed:
            for key in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "HF_HUB_DISABLE_TELEMETRY", "DO_NOT_TRACK"):
                os.environ[key] = "1"
            sys.addaudithook(_audit)
            _installed = True


def blocked_attempts():
    with _lock:
        return _blocked
