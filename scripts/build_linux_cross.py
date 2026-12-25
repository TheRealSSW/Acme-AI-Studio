#!/usr/bin/env python3
"""Build self-contained Linux x64 tarballs bundling Astral CPython 3.11.18.

Outputs:
  - release/acme-ai-studio-<version>.tar.gz (portable)
  - release/Acme-AI-Studio-<version>-Linux-Setup.tar.gz (includes Install-Linux.sh, Start-Cloud-Backend.sh & icon)
"""

from __future__ import annotations

import io
import json
import tarfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PY_CACHE_DIR = ROOT / ".build-venv" / "python-cache"
RELEASE_DIR = ROOT / "release"

LINUX_PY_URL = "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.11.18%2B20261215-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz"
EXEC_NAMES = {"acme-ai-studio", "chrome-sandbox", "chrome_crashpad_handler", "libvulkan.so.1"}

_SKIP_PY_PREFIXES = (
    "include/",
    "share/",
    "lib/python3.11/test/",
    "lib/python3.11/idlelib/",
    "lib/python3.11/ensurepip/",
    "lib/python3.11/turtledemo/",
    "lib/python3.11/unittest/",
    "lib/python3.11/pydoc_data/",
    "lib/python3.11/site-packages/",
    "lib/python3.11/tkinter/",
    "lib/python3.11/lib2to3/",
    "lib/python3.11/distutils/",
)


def _should_skip_py_rel(rel: str) -> bool:
    if not rel or rel == ".":
        return True
    if any(rel.startswith(p) for p in _SKIP_PY_PREFIXES):
        return True
    if "__pycache__" in rel.split("/"):
        return True
    if rel.endswith(".a"):
        return True
    return False


def _download_linux_python() -> Path:
    PY_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    dest = PY_CACHE_DIR / "cpython-3.11.18-linux-x64.tar.gz"
    if dest.exists() and dest.stat().st_size > 10_000_000:
        print(f"Using cached {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")
        return dest
    print(f"Downloading {LINUX_PY_URL} ...")
    tmp = dest.with_name(dest.name + ".part")
    req = urllib.request.Request(LINUX_PY_URL, headers={"User-Agent": "AcmeAIStudio-Builder/1.0"})
    with urllib.request.urlopen(req, timeout=240) as resp, tmp.open("wb") as out:
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            out.write(chunk)
    tmp.replace(dest)
    print(f"Downloaded {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")
    return dest


def _add_bytes(tf: tarfile.TarFile, arcname: str, data: bytes, mode: int, mtime: int | None = None) -> None:
    ti = tarfile.TarInfo(arcname)
    ti.size = len(data)
    ti.mode = mode
    ti.mtime = int(time.time() if mtime is None else mtime)
    tf.addfile(ti, io.BytesIO(data))


def _build_tarball(unpacked: Path, py_tgz: Path, out_path: Path, prefix: str, include_setup: bool) -> None:
    tmp = out_path.with_name(out_path.name + ".part")
    base_prefix = f"{prefix}/linux-unpacked" if include_setup else prefix
    py_files = 0
    py_syms = 0

    with tarfile.open(tmp, "w:gz", compresslevel=5) as tf:
        for f in sorted(unpacked.rglob("*")):
            rel_p = f.relative_to(unpacked).as_posix()
            arc = f"{base_prefix}/{rel_p}"
            if f.is_dir():
                ti = tf.gettarinfo(str(f), arcname=arc)
                ti.mode = 0o755
                tf.addfile(ti)
            else:
                raw = f.read_bytes()
                if f.suffix == ".py":
                    raw = raw.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
                is_exec = (f.name in EXEC_NAMES) or (".so" in f.name)
                _add_bytes(tf, arc, raw, 0o755 if is_exec else 0o644, int(f.stat().st_mtime))

        # Stream standalone CPython 3.11.18 directly into resources/python-runtime/
        with tarfile.open(py_tgz, "r:gz") as ptf:
            for pti in ptf.getmembers():
                raw_name = pti.name.lstrip("./")
                rel = raw_name[len("python/") :] if raw_name.startswith("python/") else raw_name
                if _should_skip_py_rel(rel):
                    continue
                arc = f"{base_prefix}/resources/python-runtime/{rel}"
                if pti.issym():
                    ni = tarfile.TarInfo(arc)
                    ni.type = tarfile.SYMTYPE
                    ni.linkname = pti.linkname
                    ni.mode = 0o777
                    ni.mtime = pti.mtime
                    tf.addfile(ni)
                    py_syms += 1
                elif pti.isfile():
                    fobj = ptf.extractfile(pti)
                    if fobj is None:
                        continue
                    mode = pti.mode & 0o777
                    if rel.startswith("bin/"):
                        mode |= 0o111
                    _add_bytes(tf, arc, fobj.read(), mode, pti.mtime)
                    py_files += 1

        if include_setup:
            for src_rel, arc_rel, mode, norm_lf in [
                ("Install-Linux.sh", f"{prefix}/Install-Linux.sh", 0o755, True),
                ("Start-Cloud-Backend.sh", f"{prefix}/Start-Cloud-Backend.sh", 0o755, True),
                ("electron/build/icon.png", f"{prefix}/electron/build/icon.png", 0o644, False),
            ]:
                sp = ROOT / src_rel
                raw = sp.read_bytes()
                if norm_lf:
                    raw = raw.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
                _add_bytes(tf, arc_rel, raw, mode, int(sp.stat().st_mtime))

    tmp.replace(out_path)
    print(f"Built {out_path.name} ({out_path.stat().st_size / 1e6:.2f} MB) | Python 3.11: {py_files} files ({py_syms} symlinks)")


def main() -> None:
    pkg = json.loads((ROOT / "electron" / "package.json").read_text("utf-8"))
    ver = str(pkg.get("version") or "2.2.1")
    unpacked = RELEASE_DIR / "linux-unpacked"
    if not (unpacked / "resources" / "app.asar").exists():
        raise FileNotFoundError(f"Missing {unpacked / 'resources' / 'app.asar'} — run build-cross.js linux --dir first")
    py_tgz = _download_linux_python()
    _build_tarball(unpacked, py_tgz, RELEASE_DIR / f"acme-ai-studio-{ver}.tar.gz", f"acme-ai-studio-{ver}", False)
    _build_tarball(unpacked, py_tgz, RELEASE_DIR / f"Acme-AI-Studio-{ver}-Linux-Setup.tar.gz", f"Acme-AI-Studio-{ver}-Linux-Setup", True)


if __name__ == "__main__":
    main()
