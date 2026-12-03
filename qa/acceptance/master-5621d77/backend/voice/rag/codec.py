"""Portable little-endian IEEE-754 binary16 persistence codec."""
from __future__ import annotations

import math
import struct
from typing import Sequence


FLOAT16_LE = "f16le"


class VectorCodecError(ValueError):
    pass


def encode_float16(vector: Sequence[float]) -> bytes:
    if not vector:
        raise VectorCodecError("vector must not be empty")
    values = tuple(float(value) for value in vector)
    if not all(math.isfinite(value) for value in values):
        raise VectorCodecError("vector must contain finite values")
    if not any(values):
        raise VectorCodecError("zero vector is not searchable")
    try:
        return struct.pack("<" + "e" * len(values), *values)
    except OverflowError as exc:
        raise VectorCodecError("float16 overflow") from exc


def decode_float16(data: bytes, dimensions: int) -> tuple[float, ...]:
    if dimensions < 1 or len(data) != dimensions * 2:
        raise VectorCodecError("invalid float16 byte length")
    values = struct.unpack("<" + "e" * dimensions, bytes(data))
    if not all(math.isfinite(value) for value in values) or not any(values):
        raise VectorCodecError("invalid stored vector")
    return tuple(float(value) for value in values)