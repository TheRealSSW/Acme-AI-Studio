#!/usr/bin/env python3
"""Compile the Python backend (devflow.py + backend/) into a standalone native binary.

Uses PyInstaller (--onedir) so end users do NOT need Python installed.
Output location: electron/resources/backend-bin/acme-backend[.exe]
"""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
import sys
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENV_DIR = ROOT / ".build-venv"
DIST_TMP = ROOT / "electron" / "resources" / ".pyi-dist"
WORK_DIR = VENV_DIR / "pyi-work"
SPEC_DIR = VENV_DIR / "pyi-spec"
TARGET_DIR = ROOT / "electron" / "resources" / "backend-bin"


def _has_pyinstaller(python_exe: str) -> bool:
    try:
        res = subprocess.run(
            [python_exe, "-m", "PyInstaller", "--version"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        return res.returncode == 0
    except Exception:
        return False


def _venv_python() -> Path:
    if platform.system() == "Windows":
        return VENV_DIR / "Scripts" / "python.exe"
    return VENV_DIR / "bin" / "python"


def _ensure_pyinstaller_python() -> str:
    if _has_pyinstaller(sys.executable):
        print(f"Using current Python with PyInstaller: {sys.executable}")
        return sys.executable

    vpy = _venv_python()
    if not vpy.exists():
        print(f"Creating build virtualenv at {VENV_DIR}...")
        venv.create(str(VENV_DIR), with_pip=True)

    if not _has_pyinstaller(str(vpy)):
        print("Installing PyInstaller into .build-venv...")
        subprocess.run([str(vpy), "-m", "pip", "install", "--upgrade", "pip"], check=True)
        subprocess.run([str(vpy), "-m", "pip", "install", "pyinstaller"], check=True)

    return str(vpy)


def main() -> None:
    py_exe = _ensure_pyinstaller_python()
    DIST_TMP.mkdir(parents=True, exist_ok=True)
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    SPEC_DIR.mkdir(parents=True, exist_ok=True)

    cmd = [
        py_exe,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--noconsole",
        "--name",
        "acme-backend",
        "--distpath",
        str(DIST_TMP),
        "--workpath",
        str(WORK_DIR),
        "--specpath",
        str(SPEC_DIR),
        "--exclude-module",
        "unittest",
        "--exclude-module",
        "pydoc",
        "--exclude-module",
        "test",
        str(ROOT / "devflow.py"),
    ]

    print(f"Running: {' '.join(cmd)}")
    subprocess.run(cmd, cwd=str(ROOT), check=True)

    built_dir = DIST_TMP / "acme-backend"
    exe_name = "acme-backend.exe" if platform.system() == "Windows" else "acme-backend"
    built_exe = built_dir / exe_name
    if not built_exe.exists():
        raise FileNotFoundError(f"Expected built backend executable at {built_exe}")

    if TARGET_DIR.exists():
        shutil.rmtree(TARGET_DIR)
    shutil.move(str(built_dir), str(TARGET_DIR))

    if DIST_TMP.exists():
        shutil.rmtree(DIST_TMP, ignore_errors=True)

    final_exe = TARGET_DIR / exe_name
    if not final_exe.exists():
        raise FileNotFoundError(f"Final backend executable missing at {final_exe}")

    if platform.system() != "Windows":
        try:
            os.chmod(final_exe, 0o755)
        except OSError:
            pass

    size_mb = final_exe.stat().st_size / (1024 * 1024)
    print(f"Built standalone backend: {final_exe} ({size_mb:.2f} MB)")


if __name__ == "__main__":
    main()
