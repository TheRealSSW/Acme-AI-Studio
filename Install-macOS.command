#!/usr/bin/env bash
set -euo pipefail

# Acme AI Studio — macOS Setup Installer
# Double-click this script in Finder or run: ./Install-macOS.command
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_NAME="Acme AI Studio.app"
DEST_APP="/Applications/${APP_NAME}"
ARCH="$(uname -m)"

echo "============================================================"
echo " Acme AI Studio — macOS Setup (${ARCH})"
echo "============================================================"

if [ "${1:-}" = "--uninstall" ]; then
  if [ -d "$DEST_APP" ]; then
    echo "Removing ${DEST_APP}..."
    rm -rf "$DEST_APP" || sudo rm -rf "$DEST_APP"
    echo "Uninstalled Acme AI Studio."
  else
    echo "Acme AI Studio is not installed in /Applications."
  fi
  exit 0
fi

FOUND_APP=""
TMP_EXTRACT=""
cleanup() {
  if [ -n "$TMP_EXTRACT" ] && [ -d "$TMP_EXTRACT" ]; then
    rm -rf "$TMP_EXTRACT"
  fi
}
trap cleanup EXIT

# 1. Check for pre-unpacked .app next to script or inside release/
for candidate in \
  "${SCRIPT_DIR}/${APP_NAME}" \
  "${SCRIPT_DIR}/release/mac-${ARCH}/${APP_NAME}" \
  "${SCRIPT_DIR}/release/mac-arm64/${APP_NAME}" \
  "${SCRIPT_DIR}/release/mac/${APP_NAME}"; do
  if [ -d "$candidate" ]; then
    FOUND_APP="$candidate"
    break
  fi
done

# 2. Check for packaged .zip archives (prefer matching CPU architecture)
if [ -z "$FOUND_APP" ]; then
  ZIP_CANDIDATES=()
  if [ "$ARCH" = "arm64" ]; then
    ZIP_CANDIDATES+=( "${SCRIPT_DIR}"/*arm64*mac*.zip "${SCRIPT_DIR}/release"/*arm64*mac*.zip )
  fi
  ZIP_CANDIDATES+=( "${SCRIPT_DIR}"/*-mac.zip "${SCRIPT_DIR}/release"/*-mac.zip )

  for z in "${ZIP_CANDIDATES[@]}"; do
    if [ -f "$z" ]; then
      echo "Extracting $(basename "$z")..."
      TMP_EXTRACT="$(mktemp -d)"
      ditto -x -k "$z" "$TMP_EXTRACT"
      if [ -d "${TMP_EXTRACT}/${APP_NAME}" ]; then
        FOUND_APP="${TMP_EXTRACT}/${APP_NAME}"
        break
      fi
    fi
  done
fi

# 3. Fallback: build natively from source if running inside the repo
if [ -z "$FOUND_APP" ] && [ -f "${SCRIPT_DIR}/scripts/build-macos-native.sh" ]; then
  echo "No prebuilt macOS app archive found next to installer."
  echo "Building natively from source..."
  bash "${SCRIPT_DIR}/scripts/build-macos-native.sh"
  for candidate in "${SCRIPT_DIR}/release/mac-${ARCH}/${APP_NAME}" "${SCRIPT_DIR}/release/mac-arm64/${APP_NAME}" "${SCRIPT_DIR}/release/mac/${APP_NAME}"; do
    if [ -d "$candidate" ]; then
      FOUND_APP="$candidate"
      break
    fi
  done
fi

if [ -z "$FOUND_APP" ] || [ ! -d "$FOUND_APP" ]; then
  echo "ERROR: Could not find Acme AI Studio.app or macOS .zip archive."
  echo "Place the matching Acme AI Studio-*.zip next to Install-macOS.command and re-run."
  exit 1
fi

echo "Installing to ${DEST_APP}..."
rm -rf "$DEST_APP" 2>/dev/null || sudo rm -rf "$DEST_APP"
cp -R "$FOUND_APP" "$DEST_APP" 2>/dev/null || sudo cp -R "$FOUND_APP" "$DEST_APP"

# Remove Gatekeeper quarantine attribute & refresh ad-hoc signature for unsigned local builds
echo "Clearing macOS quarantine flag..."
xattr -cr "$DEST_APP" 2>/dev/null || sudo xattr -cr "$DEST_APP" 2>/dev/null || true

if command -v codesign >/dev/null 2>&1; then
  echo "Applying local ad-hoc code signature..."
  codesign --force --deep --sign - "$DEST_APP" 2>/dev/null || sudo codesign --force --deep --sign - "$DEST_APP" 2>/dev/null || true
fi

# Ensure bundled Python runtime is executable and self-test it
BUNDLED_PY=""
for cand in \
  "${DEST_APP}/Contents/Resources/python-runtime/bin/python3.11" \
  "${DEST_APP}/Contents/Resources/python-runtime/bin/python3"; do
  if [ -f "$cand" ]; then
    chmod +x "${DEST_APP}/Contents/Resources/python-runtime/bin/"* 2>/dev/null || sudo chmod +x "${DEST_APP}/Contents/Resources/python-runtime/bin/"* 2>/dev/null || true
    BUNDLED_PY="$cand"
    break
  fi
done

if [ -n "$BUNDLED_PY" ]; then
  echo "OK: Built-in Python runtime ready ($("$BUNDLED_PY" --version 2>&1)) — no Homebrew/Python install needed."
elif [ ! -f "${DEST_APP}/Contents/Resources/backend-bin/acme-backend" ]; then
  if command -v python3 >/dev/null 2>&1 || [ -x /opt/homebrew/bin/python3 ] || [ -x /usr/local/bin/python3 ]; then
    echo "OK: System Python 3 runtime detected."
  else
    echo ""
    echo "NOTE: Python 3.9+ is required. Install with: brew install python3"
    echo "Or download from: https://www.python.org/downloads/"
  fi
fi

echo ""
echo "Done! Acme AI Studio is installed in /Applications."
echo "Opening Acme AI Studio..."
open "$DEST_APP" || true
