"""Python defence in depth, NOT an OS/native network sandbox."""
import ipaddress
import os
import socket
import sys
import threading
from functools import wraps

_lock = threading.RLock()
_installed = False
_blocked = 0
_probe_seen = False


def _deny():
    global _blocked
    with _lock:
        _blocked += 1
    raise PermissionError("INTENTFLOW_EXTERNAL_NETWORK_BLOCKED")


def _loopback(host):
    if not isinstance(host, str) or "%" in host:
        return False
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _address(sock, addr):
    return (sock.family in (socket.AF_INET, socket.AF_INET6)
            and isinstance(addr, tuple) and len(addr) in (2, 4)
            and _loopback(addr[0]) and type(addr[1]) is int
            and 0 <= addr[1] <= 65535)


def _numeric_service(port):
    return port is None or (type(port) is int and 0 <= port <= 65535)


def _audit(event, args):
    global _probe_seen
    if event == "intentflow.offline.probe":
        _probe_seen = True
    elif event in ("socket.connect", "socket.sendto", "socket.bind"):
        if not _address(args[0], args[1]):
            _deny()
    elif event == "socket.getaddrinfo":
        if not _loopback(args[0]) or not _numeric_service(args[1]):
            _deny()
    elif event in ("socket.gethostbyname", "socket.gethostbyaddr", "socket.getnameinfo"):
        # getnameinfo's audit event exposes only sockaddr, not flags.
        _deny()


def _wrap_address(name):
    original = getattr(socket.socket, name)

    @wraps(original)
    def guarded(self, address, *args, **kwargs):
        # CPython may resolve hostnames before its native audit event.
        if not _address(self, address):
            _deny()
        return original(self, address, *args, **kwargs)

    setattr(socket.socket, name, guarded)


def install_guard():
    global _installed, _probe_seen
    with _lock:
        if _installed:
            return
        for key in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "HF_HUB_DISABLE_TELEMETRY", "DO_NOT_TRACK"):
            os.environ[key] = "1"
        _probe_seen = False
        sys.addaudithook(_audit)
        sys.audit("intentflow.offline.probe")
        if not _probe_seen:
            raise RuntimeError("OFFLINE_AUDIT_HOOK_NOT_INSTALLED")
        for name in ("connect", "connect_ex", "bind"):
            _wrap_address(name)
        original_sendto = socket.socket.sendto

        @wraps(original_sendto)
        def sendto(self, data, *args):
            if not args or not _address(self, args[-1]):
                _deny()
            return original_sendto(self, data, *args)

        socket.socket.sendto = sendto
        if hasattr(socket.socket, "sendmsg"):
            original_sendmsg = socket.socket.sendmsg

            @wraps(original_sendmsg)
            def sendmsg(self, buffers, ancdata=(), flags=0, address=None):
                if address is not None and not _address(self, address):
                    _deny()
                return original_sendmsg(self, buffers, ancdata, flags, address)

            socket.socket.sendmsg = sendmsg
        original_getaddrinfo = socket.getaddrinfo

        @wraps(original_getaddrinfo)
        def getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
            if not _loopback(host) or not _numeric_service(port):
                _deny()
            return original_getaddrinfo(host, port, family, type, proto,
                                        flags | socket.AI_NUMERICHOST | socket.AI_NUMERICSERV)

        socket.getaddrinfo = getaddrinfo
        _installed = True


def blocked_attempts():
    with _lock:
        return _blocked
