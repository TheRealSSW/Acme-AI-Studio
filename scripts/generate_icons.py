#!/usr/bin/env python3
"""Generate cross-platform app icons (.png, .ico, .icns) for Acme AI Studio.

Pure Python stdlib (no Pillow required). Renders a matte-obsidian rounded square
with a steel-blue metallic rim and a crisp key/vault geometric emblem.
"""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "electron" / "build"


def _clamp01(v: float) -> float:
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def _smoothstep(edge0: float, edge1: float, x: float) -> float:
    t = _clamp01((x - edge0) / (edge1 - edge0)) if edge1 != edge0 else 0.0
    return t * t * (3.0 - 2.0 * t)


def _blend(dst, src):
    """Alpha-over blend src RGBA (0..1) onto dst RGBA (0..1)."""
    sr, sg, sb, sa = src
    dr, dg, db, da = dst
    out_a = sa + da * (1.0 - sa)
    if out_a <= 1e-6:
        return (0.0, 0.0, 0.0, 0.0)
    out_r = (sr * sa + dr * da * (1.0 - sa)) / out_a
    out_g = (sg * sa + dg * da * (1.0 - sa)) / out_a
    out_b = (sb * sa + db * da * (1.0 - sa)) / out_a
    return (out_r, out_g, out_b, out_a)


def _sd_rounded_box(px: float, py: float, bx: float, by: float, r: float) -> float:
    dx = abs(px) - (bx - r)
    dy = abs(py) - (by - r)
    outside = math.hypot(max(dx, 0.0), max(dy, 0.0))
    inside = min(max(dx, dy), 0.0)
    return outside + inside - r


def _sd_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    pax, pay = px - ax, py - ay
    bax, bay = bx - ax, by - ay
    denom = bax * bax + bay * bay
    h = _clamp01((pax * bax + pay * bay) / denom) if denom > 1e-9 else 0.0
    return math.hypot(pax - bax * h, pay - bay * h)


def _render_icon(size: int) -> bytes:
    """Render an RGBA pixel buffer of size x size."""
    aa = 1.6 / size
    buf = bytearray(size * size * 4)

    for y in range(size):
        ny = (y + 0.5) / size * 2.0 - 1.0  # -1..1
        for x in range(size):
            nx = (x + 0.5) / size * 2.0 - 1.0

            col = (0.0, 0.0, 0.0, 0.0)

            # Outer rounded-square base (matte obsidian with subtle top-down glow)
            d_bg = _sd_rounded_box(nx, ny, 0.90, 0.90, 0.34)
            alpha_bg = 1.0 - _smoothstep(-aa, aa, d_bg)
            if alpha_bg > 0.0:
                grad = _clamp01(0.5 - ny * 0.45)
                radial = math.exp(-((nx + 0.12) ** 2 + (ny + 0.25) ** 2) * 2.2)
                br = (13.0 + grad * 8.0 + radial * 24.0) / 255.0
                bg = (15.0 + grad * 10.0 + radial * 34.0) / 255.0
                bb = (20.0 + grad * 18.0 + radial * 58.0) / 255.0
                col = _blend(col, (br, bg, bb, alpha_bg))

            # Inner subtle rim border
            d_rim = abs(_sd_rounded_box(nx, ny, 0.855, 0.855, 0.30)) - 0.030
            alpha_rim = 1.0 - _smoothstep(-aa, aa, d_rim)
            if alpha_rim > 0.0:
                rim_t = _clamp01(0.55 - (nx * 0.35 + ny * 0.45))
                rr = (56.0 + rim_t * 52.0) / 255.0
                rg = (82.0 + rim_t * 68.0) / 255.0
                rb = (130.0 + rim_t * 88.0) / 255.0
                col = _blend(col, (rr, rg, rb, alpha_rim * 0.88))

            # Vault inner badge subtle sheen
            d_inner = _sd_rounded_box(nx, ny, 0.68, 0.68, 0.21)
            alpha_inner = 1.0 - _smoothstep(-aa, aa, d_inner)
            if alpha_inner > 0.0:
                col = _blend(col, (24 / 255.0, 31 / 255.0, 46 / 255.0, alpha_inner * 0.62))

            # Diagonal geometric Key emblem (rotated -45 deg for crisp iconic balance)
            c45 = 0.70710678
            # Rotate into key-local space where key head is on the left and shaft goes right
            kx = (nx * c45 - ny * c45)
            ky = (nx * c45 + ny * c45)

            # Key head ring centered at (-0.23, 0)
            d_ring = abs(math.hypot(kx + 0.23, ky) - 0.19) - 0.068
            # Key shaft from (-0.04, 0) to (0.39, 0)
            d_shaft = _sd_segment(kx, ky, -0.05, 0.0, 0.38, 0.0) - 0.062
            # Key teeth pointing downward (+ky)
            d_tooth1 = _sd_segment(kx, ky, 0.19, 0.0, 0.19, 0.145) - 0.052
            d_tooth2 = _sd_segment(kx, ky, 0.33, 0.0, 0.33, 0.185) - 0.052
            d_key = min(d_ring, d_shaft, d_tooth1, d_tooth2)

            # Soft shadow under key emblem
            d_key_sh = min(
                abs(math.hypot(kx + 0.23, ky - 0.045) - 0.19) - 0.08,
                _sd_segment(kx, ky - 0.045, -0.05, 0.0, 0.38, 0.0) - 0.075,
                _sd_segment(kx, ky - 0.045, 0.19, 0.0, 0.19, 0.145) - 0.065,
                _sd_segment(kx, ky - 0.045, 0.33, 0.0, 0.33, 0.185) - 0.065,
            )
            a_sh = (1.0 - _smoothstep(-aa, aa + 0.04, d_key_sh)) * 0.45
            if a_sh > 0.0:
                col = _blend(col, (0.0, 0.0, 0.0, a_sh))

            a_key = 1.0 - _smoothstep(-aa, aa, d_key)
            if a_key > 0.0:
                kt = _clamp01(0.55 - ky * 1.4 - kx * 0.3)
                kr = (186.0 + kt * 62.0) / 255.0
                kg = (210.0 + kt * 40.0) / 255.0
                kb = (248.0 + kt * 7.0) / 255.0
                col = _blend(col, (kr, kg, kb, a_key))

            # Subtle steel-blue dot inside key head (vault indicator)
            d_dot = math.hypot(kx + 0.23, ky) - 0.055
            a_dot = 1.0 - _smoothstep(-aa, aa, d_dot)
            if a_dot > 0.0:
                col = _blend(col, (91 / 255.0, 132 / 255.0, 204 / 255.0, a_dot))

            idx = (y * size + x) * 4
            buf[idx] = int(round(_clamp01(col[0]) * 255.0))
            buf[idx + 1] = int(round(_clamp01(col[1]) * 255.0))
            buf[idx + 2] = int(round(_clamp01(col[2]) * 255.0))
            buf[idx + 3] = int(round(_clamp01(col[3]) * 255.0))

    return bytes(buf)


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def _encode_png(size: int, rgba: bytes) -> bytes:
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    stride = size * 4
    raw = bytearray()
    for y in range(size):
        raw.append(0)  # filter type None
        raw.extend(rgba[y * stride : (y + 1) * stride])
    idat = zlib.compress(bytes(raw), level=9)
    return b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", idat) + _png_chunk(b"IEND", b"")


def _write_ico(path: Path, png_map: dict[int, bytes]) -> None:
    sizes = [16, 32, 48, 64, 128, 256]
    header = struct.pack("<HHH", 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    entries = bytearray()
    payload = bytearray()
    for s in sizes:
        data = png_map[s]
        dim_byte = 0 if s >= 256 else s
        entries.extend(struct.pack("<BBBBHHII", dim_byte, dim_byte, 0, 0, 1, 32, len(data), offset))
        payload.extend(data)
        offset += len(data)
    path.write_bytes(header + bytes(entries) + bytes(payload))


def _write_icns(path: Path, png_map: dict[int, bytes]) -> None:
    chunk_types = [
        (b"ic07", 128),
        (b"ic08", 256),
        (b"ic09", 512),
    ]
    body = bytearray()
    for tag, s in chunk_types:
        data = png_map[s]
        body.extend(tag)
        body.extend(struct.pack(">I", len(data) + 8))
        body.extend(data)
    total_len = 8 + len(body)
    path.write_bytes(b"icns" + struct.pack(">I", total_len) + bytes(body))


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    needed_sizes = [16, 32, 48, 64, 128, 256, 512]
    png_map: dict[int, bytes] = {}
    for s in needed_sizes:
        rgba = _render_icon(s)
        png_map[s] = _encode_png(s, rgba)

    png_path = OUT_DIR / "icon.png"
    ico_path = OUT_DIR / "icon.ico"
    icns_path = OUT_DIR / "icon.icns"

    png_path.write_bytes(png_map[512])
    _write_ico(ico_path, png_map)
    _write_icns(icns_path, png_map)

    print(f"Generated {png_path} ({png_path.stat().st_size} bytes)")
    print(f"Generated {ico_path} ({ico_path.stat().st_size} bytes)")
    print(f"Generated {icns_path} ({icns_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
