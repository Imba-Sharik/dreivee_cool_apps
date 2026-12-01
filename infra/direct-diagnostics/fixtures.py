"""Build the fixed diagnostic payloads and an operator-side checksum manifest."""

import argparse
import hashlib
from pathlib import Path


SIZES = {
    "1kb": 1024,
    "10kb": 10 * 1024,
    "16kb": 16 * 1024,
    "32kb": 32 * 1024,
    "100kb": 100 * 1024,
    "1mb": 1024 * 1024,
}


def build(directory):
    resources = directory / "public" / "test"
    resources.mkdir(parents=True, exist_ok=True)
    checksums = []
    for name, size in SIZES.items():
        seed = f"Drive Assist Network Diagnostics fixture v1 {name}".encode()
        payload = hashlib.shake_256(seed).digest(size)
        path = resources / name
        path.write_bytes(payload)
        checksums.append(f"{hashlib.sha256(payload).hexdigest()}  {path.relative_to(directory)}\n")
    (directory / "SHA256SUMS").write_text("".join(checksums), encoding="ascii")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Diagnostic installation directory")
    build(parser.parse_args().directory)
