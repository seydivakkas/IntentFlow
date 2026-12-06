"""Local wheel evidence. No downloads, installs, or native model invocation."""
import argparse
import hashlib
import importlib.metadata as metadata
import json
import re
from email.parser import BytesParser
from pathlib import Path
from zipfile import ZipFile


def canonical(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def pins(path):
    result = {}
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        match = re.fullmatch(r"([A-Za-z0-9_.-]+)==([A-Za-z0-9_.+-]+)", line)
        if not match:
            raise ValueError("UNPINNED_REQUIREMENT")
        name, version = match.groups()
        key = canonical(name)
        if key in result:
            raise ValueError("DUPLICATE_REQUIREMENT")
        result[key] = version
    if not result:
        raise ValueError("EMPTY_REQUIREMENTS")
    return result


def inventory(wheels, requirements):
    expected = pins(requirements)
    found = {}
    for path in sorted(wheels.iterdir()):
        if path.is_symlink() or not path.is_file() or path.suffix != ".whl":
            raise ValueError("UNEXPECTED_WHEELHOUSE_ENTRY")
        with ZipFile(path) as archive:
            names = [n for n in archive.namelist() if n.endswith(".dist-info/METADATA")]
            if len(names) != 1 or archive.getinfo(names[0]).file_size > 1024**2:
                raise ValueError("INVALID_WHEEL_METADATA")
            info = BytesParser().parsebytes(archive.read(names[0]))
        name = canonical(info.get("Name", ""))
        version = info.get("Version", "")
        if name in found or expected.get(name) != version:
            raise ValueError("UNEXPECTED_OR_DUPLICATE_WHEEL")
        found[name] = {"name": name, "version": version, "file": path.name,
                       "sha256": sha256(path), "size_bytes": path.stat().st_size}
    if set(found) != set(expected):
        raise ValueError("WHEEL_MISSING")
    return [found[name] for name in sorted(found)]


def lock_text(rows):
    return "".join(f'{r["name"]}=={r["version"]} --hash=sha256:{r["sha256"]}\n' for r in rows)


def record(wheels, requirements, manifest, lock):
    rows = inventory(wheels, requirements)
    manifest.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
    lock.write_text(lock_text(rows), encoding="utf-8")
    return rows


def verify(wheels, requirements, manifest, lock, installed=False):
    rows = inventory(wheels, requirements)
    if json.loads(manifest.read_text(encoding="utf-8")) != rows:
        raise ValueError("WHEEL_MANIFEST_MISMATCH")
    if lock.read_text(encoding="utf-8") != lock_text(rows):
        raise ValueError("WHEEL_LOCK_MISMATCH")
    if installed:
        for row in rows:
            if metadata.version(row["name"]) != row["version"]:
                raise ValueError("INSTALLED_VERSION_MISMATCH")
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("record", "verify"))
    for arg in ("wheels", "requirements", "manifest", "lock"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("--installed", action="store_true")
    args = parser.parse_args()
    if args.action == "record" and args.installed:
        parser.error("--installed only with verify")
    try:
        paths = (args.wheels, args.requirements, args.manifest, args.lock)
        rows = record(*paths) if args.action == "record" else verify(*paths, installed=args.installed)
        print(json.dumps({"wheel_count": len(rows), "verified_installed_versions": args.installed}))
        return 0
    except (OSError, ValueError, metadata.PackageNotFoundError, __import__("zipfile").BadZipFile) as exc:
        print(json.dumps({"error": str(exc)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
