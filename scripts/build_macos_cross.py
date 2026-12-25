#!/usr/bin/env python3
"""Cross-build genuine, 100% self-contained macOS .app zip bundles (arm64 + x64).

Uses stream-to-stream zipfile assembly straight from:
  1. Official Electron darwin release zips (preserves POSIX 0o755 & .framework symlinks)
  2. Astral python-build-standalone CPython 3.11.18 (relocatable, ad-hoc signed, zero Homebrew/Python required!)
"""

from __future__ import annotations

import json
import plistlib
import tarfile
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".build-venv" / "electron-cache"
PY_CACHE_DIR = ROOT / ".build-venv" / "python-cache"
RELEASE_DIR = ROOT / "release"
ELECTRON_VERSION = "33.4.11"

PYTHON_URLS = {
    "arm64": "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.11.18%2B20261215-aarch64-apple-darwin-install_only_stripped.tar.gz",
    "x64": "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.11.18%2B20261215-x86_64-apple-darwin-install_only_stripped.tar.gz",
}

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
    parts = rel.split("/")
    if "__pycache__" in parts:
        return True
    if rel.endswith(".a"):
        return True
    return False


def _load_app_meta() -> tuple[str, str, str]:
    pkg = json.loads((ROOT / "electron" / "package.json").read_text("utf-8"))
    ver = str(pkg.get("version") or "2.2.1")
    product = str((pkg.get("build") or {}).get("productName") or "Acme AI Studio")
    app_id = str((pkg.get("build") or {}).get("appId") or "com.acme.aistudio")
    return ver, product, app_id


def _download_cached(url: str, dest: Path, min_bytes: int = 10_000_000) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > min_bytes:
        print(f"Using cached {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")
        return dest
    print(f"Downloading {url} ...")
    tmp = dest.with_name(dest.name + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "AcmeAIStudio-Builder/1.0"})
    with urllib.request.urlopen(req, timeout=240) as resp, tmp.open("wb") as out:
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            out.write(chunk)
    tmp.replace(dest)
    print(f"Downloaded {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")
    return dest


def _find_app_asar() -> Path:
    for cand in (
        RELEASE_DIR / "linux-unpacked" / "resources" / "app.asar",
        RELEASE_DIR / "win-unpacked" / "resources" / "app.asar",
    ):
        if cand.exists():
            return cand
    raise FileNotFoundError("Could not find built app.asar in release/linux-unpacked or release/win-unpacked")


def _make_info(arcname: str, mode: int, date_time: tuple[int, int, int, int, int, int] | None = None) -> zipfile.ZipInfo:
    zi = zipfile.ZipInfo(arcname)
    zi.create_system = 3  # Unix / POSIX
    zi.compress_type = zipfile.ZIP_DEFLATED
    zi.external_attr = (mode & 0xFFFF) << 16
    if date_time is None:
        t = time.localtime()
        date_time = (t.tm_year, t.tm_mon, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec)
    zi.date_time = date_time
    return zi


def _add_file(zf: zipfile.ZipFile, src: Path, arcname: str, mode: int = 0o100644, normalize_lf: bool = False) -> None:
    st = time.localtime(src.stat().st_mtime)
    dt = (st.tm_year, st.tm_mon, st.tm_mday, st.tm_hour, st.tm_min, st.tm_sec)
    raw = src.read_bytes()
    if normalize_lf:
        raw = raw.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
    zi = _make_info(arcname, mode, dt)
    zf.writestr(zi, raw)


def _patch_plist(raw: bytes, product: str, app_id: str, version: str) -> bytes:
    data = plistlib.loads(raw)
    data["CFBundleName"] = product
    data["CFBundleDisplayName"] = product
    data["CFBundleIdentifier"] = app_id
    data["CFBundleShortVersionString"] = version
    data["CFBundleVersion"] = version
    data["CFBundleIconFile"] = "electron.icns"
    return plistlib.dumps(data, fmt=plistlib.FMT_XML)


def _stream_python_runtime(zout: zipfile.ZipFile, py_tgz: Path, dest_prefix: str) -> tuple[int, int]:
    """Stream Astral standalone CPython 3.11 into zip preserving POSIX symlinks & modes."""
    files_added = 0
    symlinks_added = 0
    with tarfile.open(py_tgz, "r:gz") as tf:
        for ti in tf.getmembers():
            raw_name = ti.name.lstrip("./")
            if raw_name.startswith("python/"):
                rel = raw_name[len("python/") :]
            else:
                rel = raw_name
            if _should_skip_py_rel(rel):
                continue
            arc = f"{dest_prefix}{rel}"
            mt = time.localtime(ti.mtime or time.time())
            dt = (mt.tm_year, mt.tm_mon, mt.tm_mday, mt.tm_hour, mt.tm_min, mt.tm_sec)
            if ti.issym():
                zi = _make_info(arc, 0o120777, dt)
                zi.compress_type = zipfile.ZIP_STORED
                zout.writestr(zi, ti.linkname.encode("utf-8"))
                symlinks_added += 1
            elif ti.isfile():
                fobj = tf.extractfile(ti)
                if fobj is None:
                    continue
                mode = (ti.mode & 0o777) | 0o100000
                if rel.startswith("bin/"):
                    mode |= 0o111
                zi = _make_info(arc, mode, dt)
                zout.writestr(zi, fobj.read())
                files_added += 1
    return files_added, symlinks_added


def build_mac_zip(arch: str, version: str, product: str, app_id: str, asar_path: Path) -> Path:
    el_url = f"https://github.com/electron/electron/releases/download/v{ELECTRON_VERSION}/electron-v{ELECTRON_VERSION}-darwin-{arch}.zip"
    src_zip = _download_cached(el_url, CACHE_DIR / f"electron-v{ELECTRON_VERSION}-darwin-{arch}.zip", 20_000_000)
    py_tgz = _download_cached(PYTHON_URLS[arch], PY_CACHE_DIR / f"cpython-3.11.18-darwin-{arch}.tar.gz", 10_000_000)

    RELEASE_DIR.mkdir(parents=True, exist_ok=True)
    out_zip = RELEASE_DIR / f"{product}-{version}-{arch}-mac.zip"
    tmp_zip = out_zip.with_suffix(".zip.part")
    app_prefix = f"{product}.app/"
    icns_path = ROOT / "electron" / "build" / "icon.icns"

    print(f"Assembling {out_zip.name} ...")
    with zipfile.ZipFile(src_zip, "r") as zin, zipfile.ZipFile(
        tmp_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=5
    ) as zout:
        copied = 0
        el_symlinks = 0
        for item in zin.infolist():
            name = item.filename
            if not name.startswith("Electron.app/"):
                continue
            rel = name[len("Electron.app/") :]
            if (
                rel in ("Contents/Resources/default_app.asar", "Contents/Resources/electron.icns")
                or rel.startswith("Contents/_CodeSignature/")
            ):
                continue
            new_name = app_prefix + rel

            out_info = zipfile.ZipInfo(new_name, date_time=item.date_time)
            out_info.create_system = 3
            out_info.external_attr = item.external_attr
            out_info.compress_type = item.compress_type
            raw = zin.read(item.filename)

            if rel == "Contents/Info.plist":
                raw = _patch_plist(raw, product, app_id, version)

            mode = (item.external_attr >> 16) & 0o170000
            if mode == 0o120000:
                el_symlinks += 1
            zout.writestr(out_info, raw)
            copied += 1

        # Add Acme icon & app.asar
        _add_file(zout, icns_path, f"{app_prefix}Contents/Resources/electron.icns", 0o100644)
        _add_file(zout, asar_path, f"{app_prefix}Contents/Resources/app.asar", 0o100644)

        # Add frontend static assets
        fe_dir = ROOT / "frontend"
        for f in sorted(fe_dir.rglob("*")):
            if f.is_file():
                rel = f.relative_to(fe_dir).as_posix()
                _add_file(zout, f, f"{app_prefix}Contents/Resources/frontend/{rel}", 0o100644)

        # Add pure-stdlib Python backend-src (normalized to LF)
        _add_file(zout, ROOT / "devflow.py", f"{app_prefix}Contents/Resources/backend-src/devflow.py", 0o100644, normalize_lf=True)
        be_dir = ROOT / "backend"
        for f in sorted(be_dir.rglob("*.py")):
            if "__pycache__" in f.parts:
                continue
            rel = f.relative_to(be_dir).as_posix()
            _add_file(zout, f, f"{app_prefix}Contents/Resources/backend-src/backend/{rel}", 0o100644, normalize_lf=True)

        # Bundle standalone relocatable CPython 3.11.18 runtime inside the .app!
        py_files, py_syms = _stream_python_runtime(zout, py_tgz, f"{app_prefix}Contents/Resources/python-runtime/")

        print(f"  Electron entries: {copied} ({el_symlinks} symlinks) | Bundled Python 3.11: {py_files} files ({py_syms} symlinks)")

    tmp_zip.replace(out_zip)
    print(f"Built {out_zip} ({out_zip.stat().st_size / 1e6:.2f} MB)")
    return out_zip


def main() -> None:
    version, product, app_id = _load_app_meta()
    asar_path = _find_app_asar()
    print(f"Building self-contained macOS {product} v{version} using {asar_path}")
    for arch in ("arm64", "x64"):
        build_mac_zip(arch, version, product, app_id, asar_path)


if __name__ == "__main__":
    main()
