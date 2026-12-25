#!/usr/bin/env bash
set -euo pipefail

# Acme AI Studio — Linux Setup Installer
# Usage:
#   ./Install-Linux.sh             # Install desktop app, icon, menu entry & CLI symlink
#   ./Install-Linux.sh --uninstall # Remove installed app & desktop integration
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_ID="acme-ai-studio"

if [ "$(id -u)" -eq 0 ]; then
  INSTALL_DIR="/opt/${APP_ID}"
  BIN_DIR="/usr/local/bin"
  APPLICATIONS_DIR="/usr/share/applications"
  ICON_DIR="/usr/share/icons/hicolor/256x256/apps"
else
  INSTALL_DIR="${HOME}/.local/opt/${APP_ID}"
  BIN_DIR="${HOME}/.local/bin"
  APPLICATIONS_DIR="${HOME}/.local/share/applications"
  ICON_DIR="${HOME}/.local/share/icons/hicolor/256x256/apps"
fi

DESKTOP_FILE="${APPLICATIONS_DIR}/${APP_ID}.desktop"
ICON_FILE="${ICON_DIR}/${APP_ID}.png"
BIN_LINK="${BIN_DIR}/${APP_ID}"

if [ "${1:-}" = "--uninstall" ]; then
  echo "Uninstalling Acme AI Studio..."
  rm -rf "$INSTALL_DIR"
  rm -f "$DESKTOP_FILE" "$ICON_FILE" "$BIN_LINK"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPLICATIONS_DIR" >/dev/null 2>&1 || true
  echo "Done. (Your encrypted vault data was preserved.)"
  exit 0
fi

echo "============================================================"
echo " Acme AI Studio — Linux Setup"
echo "============================================================"

SRC_DIR=""
TMP_EXTRACT=""
cleanup() {
  if [ -n "$TMP_EXTRACT" ] && [ -d "$TMP_EXTRACT" ]; then
    rm -rf "$TMP_EXTRACT"
  fi
}
trap cleanup EXIT

# 1. Look for AppImage first (self-contained single file)
APPIMAGE=""
for f in "${SCRIPT_DIR}"/*.AppImage "${SCRIPT_DIR}/release"/*.AppImage; do
  if [ -f "$f" ]; then
    APPIMAGE="$f"
    break
  fi
done

if [ -n "$APPIMAGE" ]; then
  echo "Installing AppImage: $(basename "$APPIMAGE")"
  mkdir -p "$INSTALL_DIR" "$BIN_DIR" "$APPLICATIONS_DIR" "$ICON_DIR"
  cp "$APPIMAGE" "${INSTALL_DIR}/${APP_ID}.AppImage"
  chmod +x "${INSTALL_DIR}/${APP_ID}.AppImage"
  ln -sf "${INSTALL_DIR}/${APP_ID}.AppImage" "$BIN_LINK"
  if [ -f "${SCRIPT_DIR}/electron/build/icon.png" ]; then
    cp "${SCRIPT_DIR}/electron/build/icon.png" "$ICON_FILE"
  fi
  EXEC_PATH="${INSTALL_DIR}/${APP_ID}.AppImage"
else
  # 2. Look for linux-unpacked directory
  for candidate in "${SCRIPT_DIR}/linux-unpacked" "${SCRIPT_DIR}/release/linux-unpacked"; do
    if [ -d "$candidate" ] && [ -f "${candidate}/${APP_ID}" ]; then
      SRC_DIR="$candidate"
      break
    fi
  done

  # 3. Look for packaged .tar.gz archive
  if [ -z "$SRC_DIR" ]; then
    for z in "${SCRIPT_DIR}"/*linux*.tar.gz "${SCRIPT_DIR}"/*.tar.gz "${SCRIPT_DIR}/release"/*.tar.gz; do
      if [ -f "$z" ]; then
        echo "Extracting $(basename "$z")..."
        TMP_EXTRACT="$(mktemp -d)"
        tar -xzf "$z" -C "$TMP_EXTRACT"
        INNER="$(find "$TMP_EXTRACT" -maxdepth 2 -type f -name "$APP_ID" | head -n 1 || true)"
        if [ -n "$INNER" ]; then
          SRC_DIR="$(dirname "$INNER")"
          break
        fi
      fi
    done
  fi

  # 4. Fallback: build natively if running inside repo
  if [ -z "$SRC_DIR" ] && [ -f "${SCRIPT_DIR}/scripts/build-linux-native.sh" ]; then
    echo "No prebuilt Linux archive found next to installer."
    echo "Building natively from source..."
    bash "${SCRIPT_DIR}/scripts/build-linux-native.sh"
    if [ -d "${SCRIPT_DIR}/release/linux-unpacked" ]; then
      SRC_DIR="${SCRIPT_DIR}/release/linux-unpacked"
    fi
  fi

  if [ -z "$SRC_DIR" ]; then
    echo "ERROR: Could not find Acme AI Studio .AppImage, .tar.gz, or linux-unpacked directory."
    exit 1
  fi

  echo "Installing files to ${INSTALL_DIR}..."
  rm -rf "$INSTALL_DIR"
  mkdir -p "$INSTALL_DIR" "$BIN_DIR" "$APPLICATIONS_DIR" "$ICON_DIR"
  cp -a "$SRC_DIR"/. "$INSTALL_DIR"/
  chmod +x "${INSTALL_DIR}/${APP_ID}"
  if [ -f "${INSTALL_DIR}/resources/backend-bin/acme-backend" ]; then
    chmod +x "${INSTALL_DIR}/resources/backend-bin/acme-backend"
  fi
  if [ -d "${INSTALL_DIR}/resources/python-runtime/bin" ]; then
    chmod +x "${INSTALL_DIR}/resources/python-runtime/bin/"* 2>/dev/null || true
  fi
  if [ -f "${INSTALL_DIR}/chrome-sandbox" ] && [ "$(id -u)" -eq 0 ]; then
    chown root:root "${INSTALL_DIR}/chrome-sandbox" || true
    chmod 4755 "${INSTALL_DIR}/chrome-sandbox" || true
  fi

  # Copy app icon
  for ic in \
    "${INSTALL_DIR}/resources/app.asar.unpacked/build/icon.png" \
    "${SCRIPT_DIR}/electron/build/icon.png" \
    "${INSTALL_DIR}/resources/frontend/icon.png"; do
    if [ -f "$ic" ]; then
      cp "$ic" "$ICON_FILE"
      break
    fi
  done

  ln -sf "${INSTALL_DIR}/${APP_ID}" "$BIN_LINK"
  EXEC_PATH="${INSTALL_DIR}/${APP_ID}"
fi

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Name=Acme AI Studio
Comment=Manage API keys, PATs, databases, projects & AI agents
Exec="${EXEC_PATH}" --no-sandbox %U
Icon=${ICON_FILE}
Terminal=false
Type=Application
Categories=Development;Utility;
StartupWMClass=Acme AI Studio
EOF
chmod 644 "$DESKTOP_FILE"

command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPLICATIONS_DIR" >/dev/null 2>&1 || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "${ICON_DIR%/256x256/apps}" >/dev/null 2>&1 || true

# Verify Python 3 availability if using cross-built backend-src fallback
if [ -d "$INSTALL_DIR" ] && [ ! -f "${INSTALL_DIR}/resources/backend-bin/acme-backend" ] && [ -f "${INSTALL_DIR}/resources/backend-src/devflow.py" ]; then
  if command -v python3 >/dev/null 2>&1; then
    echo "OK: Python 3 runtime detected for cross-built backend."
  else
    echo ""
    echo "NOTE: Install Python 3 to run the cross-built backend:"
    echo "  Debian/Ubuntu: sudo apt install python3"
    echo "  Fedora:        sudo dnf install python3"
    echo "  Arch:          sudo pacman -S python"
  fi
fi

echo ""
echo "Done! Acme AI Studio is installed:"
echo "  App Directory : ${INSTALL_DIR}"
echo "  Desktop Entry : ${DESKTOP_FILE}"
echo "  CLI Command   : ${BIN_LINK}"
echo "Launch from your applications menu or run: acme-ai-studio"
