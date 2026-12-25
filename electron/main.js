const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  WebContentsView,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  safeStorage,
  session,
  shell,
} = require("electron");
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const http = require("http");
const providerBridge = require("./providerBridge");

// Use a local userData directory on Windows so Chromium cache/LevelDB/cookies never hit UNC roaming profiles
function configureLocalUserData() {
  try {
    const current = app.getPath("userData");
    const isUnc = (p) => typeof p === "string" && p.startsWith("\\\\");
    if (process.platform === "win32" || isUnc(current)) {
      const localAppData = process.env.LOCALAPPDATA;
      const base = localAppData && !isUnc(localAppData) ? localAppData : os.tmpdir();
      const target = path.join(base, "AcmeAIStudio");
      fs.mkdirSync(target, { recursive: true });
      app.setPath("userData", target);
    }
  } catch {
    // Fallback to default userData if local override fails
  }
}

configureLocalUserData();

// Prevent GPU process error_code=18 when launched from Windows mapped network drives (e.g. Y:\)
app.commandLine.appendSwitch("disable-gpu-sandbox");
// Chromium's sandboxed renderer cannot launch from Windows UNC/mapped network shares
if (process.platform === "win32") {
  app.commandLine.appendSwitch("no-sandbox");
}

function logDiag(msg) {
  try {
    const logPath = path.join(app.getPath("userData"), "electron.log");
    const line = `[${new Date().toISOString()}] ${msg}\n`;
    fs.appendFileSync(logPath, line, "utf8");
  } catch {
    // Logging must never crash the app
  }
}

let pyProc = null;
let pyProcExited = false;
let pyProcExitCode = null;
let pyProcStderrLines = [];
let mainWindow = null;
let bgHostWindow = null;
let activeEmbedId = null;
let activeEmbedMode = "studio"; // "studio" | "live"
let syncTimer = null;
let boostSyncUntil = 0;
let mainWindowFocused = true;
let tray = null;
let spotlightWindow = null;
let isQuitting = false;
let clipboardClearTimer = null;
let lastCopiedSecret = "";
const popoutWindows = new Map();
const embedViews = new Map();
const lastSnapshotHashes = new Map();
const IDLE_SLEEP_MS = 10 * 60 * 1000; // 10 min RAM reclamation for inactive background AI tabs

const DEFAULT_PORT = 4821;
let activePort = DEFAULT_PORT;
let appUrl = `http://127.0.0.1:${activePort}`;
const PARTITION = "persist:acme-ai-accounts";
const USE_SANDBOX = process.platform !== "win32";

logDiag(`Startup: execPath=${process.execPath} packaged=${app.isPackaged} userData=${app.getPath("userData")} sandbox=${USE_SANDBOX}`);

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  logDiag("Another instance is already running; exiting.");
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else {
      createWindow().catch((err) => {
        logDiag(`second-instance createWindow fatal: ${err?.stack || err}`);
      });
    }
  });
}

// Origins allowed to open as clean child OAuth login windows sharing the same session partition
const AUTH_POPUP_HOSTS = [
  "accounts.google.com",
  "accounts.youtube.com",
  "myaccount.google.com",
  "claude.ai",
  "auth.anthropic.com",
  "console.anthropic.com",
  "auth0.com",
  "auth.openai.com",
  "chatgpt.com",
  "login.microsoftonline.com",
  "login.live.com",
  "github.com",
  "appleid.apple.com",
  "www.perplexity.ai",
];

function buildCleanChromeUserAgent(rawUa) {
  return (rawUa || "")
    .replace(/\s*Electron\/[^\s]+/gi, "")
    .replace(/\s*acme-ai-studio\/[^\s]+/gi, "")
    .replace(/\s*devflow-studio\/[^\s]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function isAllowedAuthPopup(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    const host = parsed.hostname.toLowerCase();
    return AUTH_POPUP_HOSTS.some((h) => host === h || host.endsWith("." + h));
  } catch {
    return false;
  }
}

function tryListen(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", () => resolve(null));
    srv.listen(port, "127.0.0.1", () => {
      const addr = srv.address();
      const chosen = addr && typeof addr === "object" ? addr.port : port;
      srv.close(() => resolve(chosen));
    });
  });
}

async function findFreePort(preferred = DEFAULT_PORT) {
  const first = await tryListen(preferred);
  if (first !== null) return first;
  const fallback = await tryListen(0);
  return fallback !== null ? fallback : preferred;
}

function isServerUp(url = appUrl) {
  return new Promise((resolve) => {
    const req = http.get(`${url}/api/bootstrap`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.setTimeout(600, () => {
      req.destroy();
      resolve(false);
    });
  });
}

function waitForServer(url = appUrl, retries = 75) {
  return new Promise((resolve, reject) => {
    const check = (left) => {
      if (pyProcExited) {
        const tail = pyProcStderrLines.length ? `\n\n${pyProcStderrLines.slice(-8).join("\n")}` : "";
        return reject(new Error(`Acme AI Studio backend exited early (code=${pyProcExitCode})${tail}`));
      }
      isServerUp(url).then((up) => {
        if (up) return resolve();
        if (left <= 0) return reject(new Error("Acme AI Studio backend did not start in time"));
        setTimeout(() => check(left - 1), 200);
      });
    };
    check(retries);
  });
}

let spawnedBackend = false;

function resolveBundledBackendPath() {
  const exeName = process.platform === "win32" ? "acme-backend.exe" : "acme-backend";
  return path.join(process.resourcesPath, "backend-bin", exeName);
}

function resolveBundledPythonPath() {
  const pyDir = path.join(process.resourcesPath, "python-runtime", "bin");
  for (const name of ["python3.11", "python3"]) {
    const p = path.join(pyDir, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function resolvePython3Command() {
  const candidates =
    process.platform === "win32"
      ? ["python", "py", "python3"]
      : [
          "/opt/homebrew/bin/python3",
          "/usr/local/bin/python3",
          "/Library/Frameworks/Python.framework/Versions/Current/bin/python3",
          "/Library/Frameworks/Python.framework/Versions/3.13/bin/python3",
          "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3",
          "/Library/Frameworks/Python.framework/Versions/3.11/bin/python3",
          "/Library/Frameworks/Python.framework/Versions/3.10/bin/python3",
          "/usr/bin/python3",
          "python3",
        ];
  for (const cmd of candidates) {
    try {
      const probe = spawnSync(cmd, ["-c", "import sys, sqlite3; assert sys.version_info >= (3, 9)"], {
        stdio: "ignore",
        windowsHide: true,
      });
      if (probe.status === 0) return cmd;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function setupMacMenu() {
  if (process.platform !== "darwin") return;
  const template = [
    {
      label: app.name || "Acme AI Studio",
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function startBackend(port) {
  pyProcExited = false;
  pyProcExitCode = null;
  pyProcStderrLines = [];
  spawnedBackend = true;

  let cmd;
  let args;
  let cwd;
  let env = { ...process.env };

  if (app.isPackaged) {
    const nativeBackend = resolveBundledBackendPath();
    const bundledPython = resolveBundledPythonPath();
    const dataDir = path.join(app.getPath("userData"), "data");
    const frontendDir = path.join(process.resourcesPath, "frontend");
    const backendSrcDir = path.join(process.resourcesPath, "backend-src");
    const devflowPy = path.join(backendSrcDir, "devflow.py");
    fs.mkdirSync(dataDir, { recursive: true });

    if (fs.existsSync(nativeBackend)) {
      cmd = nativeBackend;
      args = [
        "--server-only",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--data-dir",
        dataDir,
        "--frontend-dir",
        frontendDir,
      ];
      cwd = path.dirname(nativeBackend);
      logDiag(`Spawning bundled native backend: ${cmd} port=${port} dataDir=${dataDir} frontendDir=${frontendDir}`);
    } else if (fs.existsSync(devflowPy)) {
      const pyCmd = bundledPython || resolvePython3Command();
      if (!pyCmd) {
        const hint =
          process.platform === "darwin"
            ? "Install Python 3.9+ on macOS with: brew install python3 (or download from https://www.python.org/downloads/)"
            : "Install Python 3.9+ on Linux with: sudo apt install python3 (or your distro's package manager)";
        throw new Error(`Python 3.9+ is required to run the backend.\n${hint}`);
      }
      cmd = pyCmd;
      args = [
        "-s",
        devflowPy,
        "--server-only",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--data-dir",
        dataDir,
        "--frontend-dir",
        frontendDir,
      ];
      cwd = dataDir; // Always writable (safe under macOS App Translocation)
      delete env.PYTHONHOME;
      delete env.VIRTUAL_ENV;
      delete env.CONDA_PREFIX;
      env.PYTHONPATH = backendSrcDir;
      env.PYTHONDONTWRITEBYTECODE = "1";
      env.PYTHONNOUSERSITE = "1";
      env.PYTHONIOENCODING = "utf-8";
      logDiag(
        `Spawning ${bundledPython ? "bundled" : "system"} Python backend: ${cmd} ${devflowPy} port=${port} dataDir=${dataDir} frontendDir=${frontendDir}`
      );
    } else {
      throw new Error(`No bundled backend found at ${nativeBackend} or ${devflowPy}`);
    }
  } else {
    cmd = resolvePython3Command() || (process.platform === "win32" ? "python" : "python3");
    const scriptPath = path.join(__dirname, "..", "devflow.py");
    args = [scriptPath, "--server-only", "--port", String(port)];
    cwd = path.join(__dirname, "..");
    logDiag(`Spawning dev backend: ${cmd} ${scriptPath} --port ${port}`);
  }

  pyProc = spawn(cmd, args, {
    cwd,
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (pyProc.stdout) {
    pyProc.stdout.on("data", (chunk) => {
      const text = chunk.toString("utf8").trim();
      if (text) logDiag(`[backend stdout] ${text}`);
    });
  }
  if (pyProc.stderr) {
    pyProc.stderr.on("data", (chunk) => {
      const text = chunk.toString("utf8").trim();
      if (text) {
        logDiag(`[backend stderr] ${text}`);
        for (const line of text.split(/\r?\n/)) {
          const clean = line.trim();
          if (clean) {
            pyProcStderrLines.push(clean);
            if (pyProcStderrLines.length > 15) pyProcStderrLines.shift();
          }
        }
      }
    });
  }
  pyProc.on("error", (err) => {
    logDiag(`[backend error] ${err?.message || err}`);
    pyProcExited = true;
    pyProcExitCode = err?.code || "spawn-error";
  });
  pyProc.on("exit", (code, signal) => {
    logDiag(`[backend exit] code=${code} signal=${signal}`);
    pyProcExited = true;
    pyProcExitCode = code ?? signal;
  });
}

function stopBackend() {
  if (!pyProc || !spawnedBackend) return;
  const proc = pyProc;
  pyProc = null;
  spawnedBackend = false;
  try {
    if (proc.pid && process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } else if (!proc.killed) {
      proc.kill("SIGTERM");
    }
  } catch {
    try {
      proc.kill();
    } catch {
      // Ignore teardown errors
    }
  }
}

function sanitizeBounds(bounds) {
  return {
    x: Math.max(0, Math.round(bounds?.x || 0)),
    y: Math.max(0, Math.round(bounds?.y || 0)),
    width: Math.max(100, Math.round(bounds?.width || 400)),
    height: Math.max(100, Math.round(bounds?.height || 300)),
  };
}

function emitEmbedState(id, view) {
  if (!mainWindow || mainWindow.isDestroyed() || !view || view.webContents.isDestroyed()) return;
  const wc = view.webContents;
  const payload = {
    id,
    url: wc.getURL(),
    title: wc.getTitle(),
    loading: wc.isLoading(),
    canGoBack: wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack(),
    canGoForward: wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward(),
  };
  mainWindow.webContents.send("embed:state", payload);
  return payload;
}

function ensureBgHostWindow() {
  if (bgHostWindow && !bgHostWindow.isDestroyed()) return bgHostWindow;
  bgHostWindow = new BrowserWindow({
    show: false,
    width: 1280,
    height: 860,
    backgroundColor: "#0d0f14",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: USE_SANDBOX,
    },
  });
  bgHostWindow.setMenuBarVisibility(false);
  return bgHostWindow;
}

function attachViewToBg(view) {
  if (!view || view.webContents.isDestroyed()) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.contentView.removeChildView(view);
    } catch {
      // Not attached to mainWindow
    }
  }
  const host = ensureBgHostWindow();
  if (!host.isDestroyed()) {
    try {
      host.contentView.removeChildView(view);
    } catch {
      // Not yet attached
    }
    try {
      host.contentView.addChildView(view);
      view.setBounds({ x: 0, y: 0, width: 1280, height: 860 });
    } catch (err) {
      logDiag(`attachViewToBg error: ${err?.message || err}`);
    }
  }
  view.hostMode = "bg";
}

function attachViewToMain(view, bounds) {
  if (!mainWindow || mainWindow.isDestroyed() || !view || view.webContents.isDestroyed()) return;
  if (bgHostWindow && !bgHostWindow.isDestroyed()) {
    try {
      bgHostWindow.contentView.removeChildView(view);
    } catch {
      // Not attached to bgHostWindow
    }
  }
  try {
    mainWindow.contentView.removeChildView(view);
  } catch {
    // Not yet attached
  }
  mainWindow.contentView.addChildView(view);
  if (bounds) {
    view.setBounds(sanitizeBounds(bounds));
  }
  view.hostMode = "main";
}

function stopSyncLoop() {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
}

async function pullAndEmitSnapshot(id, force = false) {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const view = embedViews.get(id);
  if (!view || view.webContents.isDestroyed()) return null;
  try {
    const snap = await view.webContents.executeJavaScript(providerBridge.getExtractSnapshotScript(id), true);
    if (!snap) return null;
    const payload = { id, ...snap };
    const hashPayload = {
      url: snap.url,
      authStatus: snap.authStatus,
      modelLabel: snap.modelLabel,
      streaming: snap.streaming,
      chats: snap.chats,
      messages: snap.messages,
    };
    const hash = JSON.stringify(hashPayload);
    if (force || lastSnapshotHashes.get(id) !== hash) {
      lastSnapshotHashes.set(id, hash);
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.send("embed:snapshot", payload);
      }
    }
    return payload;
  } catch (err) {
    logDiag(`pullAndEmitSnapshot[${id}] error: ${err?.message || err}`);
    return null;
  }
}

function scheduleSnapshot(id, delayMs = 350) {
  setTimeout(() => {
    if (id === activeEmbedId || embedViews.has(id)) {
      pullAndEmitSnapshot(id, false);
    }
  }, delayMs);
}

function startSyncLoop(id) {
  stopSyncLoop();
  const tick = async () => {
    if (!mainWindow || mainWindow.isDestroyed() || activeEmbedId !== id || activeEmbedMode !== "studio") {
      syncTimer = null;
      return;
    }
    if (mainWindow.isMinimized() || !mainWindow.isVisible()) {
      syncTimer = setTimeout(tick, 4000);
      return;
    }
    const snap = await pullAndEmitSnapshot(id, false);
    if (activeEmbedId !== id || activeEmbedMode !== "studio") {
      syncTimer = null;
      return;
    }
    // Auto-sleep inactive background AI views after 10 minutes to free RAM
    const now = Date.now();
    embedViews.forEach((v, vid) => {
      if (vid !== activeEmbedId && v.lastActiveAt && now - v.lastActiveAt > IDLE_SLEEP_MS) {
        sleepEmbedView(vid);
      }
    });
    const fast = Boolean(snap?.streaming) || now < boostSyncUntil;
    syncTimer = setTimeout(tick, fast ? 450 : mainWindowFocused ? 3500 : 8000);
  };
  syncTimer = setTimeout(tick, 180);
}

function sleepEmbedView(id) {
  const view = embedViews.get(id);
  if (!view) return false;
  try {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(view);
  } catch {}
  try {
    if (bgHostWindow && !bgHostWindow.isDestroyed()) bgHostWindow.contentView.removeChildView(view);
  } catch {}
  try {
    if (!view.webContents.isDestroyed()) view.webContents.close();
  } catch {}
  embedViews.delete(id);
  lastSnapshotHashes.delete(id);
  if (activeEmbedId === id) {
    stopSyncLoop();
    activeEmbedId = null;
  }
  logDiag(`Slept background AI view [${id}] to free memory`);
  return true;
}

function getQuickUnlockPath() {
  return path.join(app.getPath("userData"), "quick-unlock.bin");
}

function getIconPath() {
  return path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png");
}

function openPopoutWindow(kind, query = {}) {
  const safeKind = String(kind || "spotlight");
  const existing = popoutWindows.get(safeKind);
  if (existing && !existing.isDestroyed()) {
    if (safeKind === "spotlight") {
      if (existing.isVisible()) {
        existing.hide();
        return { ok: true, hidden: true };
      }
      existing.center();
    }
    existing.show();
    existing.focus();
    return { ok: true, reused: true };
  }

  const iconFile = getIconPath();
  const basePrefs = {
    preload: path.join(__dirname, "preload.js"),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: USE_SANDBOX,
  };

  let opts;
  const params = new URLSearchParams({ mode: safeKind, ...query });
  if (safeKind === "spotlight") {
    opts = {
      width: 560,
      height: 430,
      frame: false,
      resizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      show: false,
      backgroundColor: "#0d0f14",
      webPreferences: basePrefs,
    };
  } else if (safeKind === "mini-ai") {
    opts = {
      width: 460,
      height: 680,
      minWidth: 360,
      minHeight: 480,
      alwaysOnTop: true,
      title: "Acme AI — Mini Assistant",
      backgroundColor: "#0d0f14",
      webPreferences: basePrefs,
    };
  } else if (safeKind === "popout-db") {
    opts = {
      width: 1000,
      height: 680,
      title: "Acme AI Studio — SQL Studio",
      backgroundColor: "#0d0f14",
      webPreferences: basePrefs,
    };
  } else {
    opts = {
      width: 760,
      height: 520,
      title: "Acme AI Studio — Live Logs",
      backgroundColor: "#0d0f14",
      webPreferences: basePrefs,
    };
  }
  if (fs.existsSync(iconFile)) opts.icon = iconFile;

  const win = new BrowserWindow(opts);
  win.setMenuBarVisibility(false);
  win.loadURL(`${appUrl}/?${params.toString()}`);
  win.once("ready-to-show", () => {
    if (safeKind === "spotlight") win.center();
    win.show();
    win.focus();
  });
  if (safeKind === "spotlight") {
    spotlightWindow = win;
    win.on("blur", () => {
      if (!win.isDestroyed()) win.hide();
    });
  }
  win.on("closed", () => {
    popoutWindows.delete(safeKind);
    if (safeKind === "spotlight") spotlightWindow = null;
  });
  popoutWindows.set(safeKind, win);
  return { ok: true };
}

function toggleSpotlightWindow() {
  if (spotlightWindow && !spotlightWindow.isDestroyed()) {
    if (spotlightWindow.isVisible()) {
      spotlightWindow.hide();
    } else {
      spotlightWindow.center();
      spotlightWindow.show();
      spotlightWindow.focus();
    }
    return;
  }
  openPopoutWindow("spotlight");
}

function createSystemTray() {
  try {
    if (tray) return;
    const iconFile = path.join(__dirname, "build", "icon.png");
    if (!fs.existsSync(iconFile)) return;
    const img = nativeImage.createFromPath(iconFile).resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.setToolTip("Acme AI Studio");
    const menu = Menu.buildFromTemplate([
      {
        label: "Open Acme AI Studio",
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
          } else {
            createWindow().catch(() => {});
          }
        },
      },
      { label: "Quick-Copy Spotlight (Ctrl+Shift+Space)", click: () => toggleSpotlightWindow() },
      { label: "Floating Mini AI", click: () => openPopoutWindow("mini-ai") },
      { type: "separator" },
      {
        label: "Quit Acme AI Studio",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on("click", () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      } else {
        createWindow().catch((err) => {
          logDiag(`tray click createWindow fatal: ${err?.stack || err}`);
        });
      }
    });
  } catch (err) {
    logDiag(`Tray init warning: ${err?.message || err}`);
  }
}

function getOrCreateEmbedView(id, url) {
  const existing = embedViews.get(id);
  if (existing && !existing.webContents.isDestroyed()) {
    return existing;
  }

  const ses = session.fromPartition(PARTITION);
  const cleanUA = buildCleanChromeUserAgent(ses.getUserAgent());
  ses.setUserAgent(cleanUA);

  const view = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: USE_SANDBOX,
    },
  });

  view.webContents.setUserAgent(cleanUA);
  view.webContents.setBackgroundThrottling(false);

  // Route OAuth/Google sign-in popups into a child window sharing the SAME persistent partition
  view.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (isAllowedAuthPopup(targetUrl)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          backgroundColor: "#0d0f14",
          autoHideMenuBar: true,
          webPreferences: {
            partition: PARTITION,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: USE_SANDBOX,
          },
        },
      };
    }
    shell.openExternal(targetUrl);
    return { action: "deny" };
  });

  // Ensure any child OAuth popup window also strips Electron from its User-Agent
  view.webContents.on("did-create-window", (popupWin) => {
    if (popupWin && !popupWin.isDestroyed()) {
      popupWin.webContents.setUserAgent(cleanUA);
    }
  });

  const pushState = () => emitEmbedState(id, view);
  view.webContents.on("did-start-loading", pushState);
  view.webContents.on("did-stop-loading", pushState);
  view.webContents.on("did-finish-load", () => {
    pushState();
    scheduleSnapshot(id, 350);
  });
  view.webContents.on("did-navigate", () => {
    pushState();
    scheduleSnapshot(id, 350);
  });
  view.webContents.on("did-navigate-in-page", () => {
    pushState();
    scheduleSnapshot(id, 350);
  });
  view.webContents.on("page-title-updated", pushState);
  view.webContents.on("did-fail-load", (_evt, errorCode, errorDescription, validatedURL) => {
    logDiag(`Embed[${id}] did-fail-load: code=${errorCode} desc=${errorDescription} url=${validatedURL}`);
  });
  view.webContents.on("render-process-gone", (_evt, details) => {
    logDiag(`Embed[${id}] render-process-gone: reason=${details?.reason} exitCode=${details?.exitCode}`);
  });

  view.homeUrl = url;
  view.lastActiveAt = Date.now();
  embedViews.set(id, view);
  // Start parked in the hidden desktop-sized background host so layout & DOM stay live
  attachViewToBg(view);
  if (url) {
    view.webContents.loadURL(url);
  }
  return view;
}

function detachActiveView() {
  if (!activeEmbedId) return;
  const view = embedViews.get(activeEmbedId);
  if (view && view.hostMode === "main") {
    attachViewToBg(view);
  }
}

function registerIpc() {
  ipcMain.handle("native:pickFolder", async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "Select Project Directory",
      properties: ["openDirectory", "createDirectory"],
    });
    return { path: res.canceled || !res.filePaths.length ? null : res.filePaths[0] };
  });

  ipcMain.handle("native:pickFile", async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "Select SQLite or Project File",
      properties: ["openFile"],
      filters: [
        { name: "SQLite DB", extensions: ["db", "sqlite", "sqlite3"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    return { path: res.canceled || !res.filePaths.length ? null : res.filePaths[0] };
  });

  ipcMain.handle("native:notify", (_evt, { title, body } = {}) => {
    try {
      if (!Notification.isSupported()) return { ok: false };
      const iconFile = getIconPath();
      const opts = {
        title: String(title || "Acme AI Studio"),
        body: String(body || ""),
      };
      if (fs.existsSync(iconFile)) opts.icon = iconFile;
      new Notification(opts).show();
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle("native:copySecret", (_evt, { text, clearSeconds = 20 } = {}) => {
    const secret = String(text || "");
    clipboard.writeText(secret);
    lastCopiedSecret = secret;
    if (clipboardClearTimer) clearTimeout(clipboardClearTimer);
    const secs = Number(clearSeconds || 0);
    if (secs > 0 && secret) {
      clipboardClearTimer = setTimeout(() => {
        try {
          if (clipboard.readText() === lastCopiedSecret) {
            clipboard.clear();
          }
        } catch {}
        lastCopiedSecret = "";
      }, secs * 1000);
    }
    return { ok: true, clearSeconds: secs };
  });

  ipcMain.handle("window:openPopout", (_evt, { kind, query } = {}) => {
    return openPopoutWindow(kind, query || {});
  });

  ipcMain.handle("window:closeSelf", (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (win && !win.isDestroyed()) {
      if (win === spotlightWindow) win.hide();
      else win.close();
    }
    return { ok: true };
  });

  ipcMain.handle("native:openExternal", (_evt, { url } = {}) => {
    const target = String(url || "").trim();
    if (/^https?:\/\//i.test(target)) {
      shell.openExternal(target);
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle("window:openLayout", (_evt, { preset = "developer" } = {}) => {
    if (preset === "developer") {
      openPopoutWindow("mini-ai");
      openPopoutWindow("spotlight");
    } else if (preset === "focus") {
      openPopoutWindow("mini-ai");
    }
    return { ok: true, preset };
  });

  ipcMain.handle("embed:sleep", (_evt, { id } = {}) => {
    return { ok: sleepEmbedView(id || activeEmbedId) };
  });

  ipcMain.handle("vault:saveQuickUnlock", (_evt, { password } = {}) => {
    try {
      if (!safeStorage.isEncryptionAvailable()) {
        return { ok: false, reason: "OS keychain encryption unavailable" };
      }
      const enc = safeStorage.encryptString(String(password || ""));
      fs.writeFileSync(getQuickUnlockPath(), enc);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: err?.message || "Failed to save quick unlock" };
    }
  });

  ipcMain.handle("vault:getQuickUnlock", () => {
    try {
      const p = getQuickUnlockPath();
      if (!fs.existsSync(p) || !safeStorage.isEncryptionAvailable()) return { ok: false, available: false };
      const raw = fs.readFileSync(p);
      return { ok: true, available: true, password: safeStorage.decryptString(raw) };
    } catch {
      return { ok: false, available: false };
    }
  });

  ipcMain.handle("vault:hasQuickUnlock", () => {
    try {
      return { available: fs.existsSync(getQuickUnlockPath()) && safeStorage.isEncryptionAvailable() };
    } catch {
      return { available: false };
    }
  });

  ipcMain.handle("vault:clearQuickUnlock", () => {
    try {
      const p = getQuickUnlockPath();
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {}
    return { ok: true };
  });

  ipcMain.handle("embed:show", (_evt, { id, url, bounds, mode = "studio" }) => {
    if (!mainWindow || mainWindow.isDestroyed() || !id) return null;
    const view = getOrCreateEmbedView(id, url);
    view.lastActiveAt = Date.now();
    if (activeEmbedId && activeEmbedId !== id) {
      detachActiveView();
    }
    activeEmbedId = id;
    activeEmbedMode = mode === "live" ? "live" : "studio";

    if (activeEmbedMode === "live") {
      stopSyncLoop();
      attachViewToMain(view, bounds);
    } else {
      attachViewToBg(view);
      startSyncLoop(id);
      pullAndEmitSnapshot(id, true);
    }
    return emitEmbedState(id, view);
  });

  ipcMain.handle("embed:bounds", (_evt, bounds) => {
    if (!activeEmbedId || activeEmbedMode !== "live") return;
    const view = embedViews.get(activeEmbedId);
    if (view && view.hostMode === "main" && bounds) {
      view.setBounds(sanitizeBounds(bounds));
    }
  });

  ipcMain.handle("embed:hide", (_evt, opts = {}) => {
    detachActiveView();
    if (!opts?.keepBackgroundSync) {
      stopSyncLoop();
    }
    return { ok: true };
  });

  ipcMain.handle("embed:sync", async (_evt, opts = {}) => {
    const targetId = opts?.id || activeEmbedId;
    if (!targetId) return null;
    return pullAndEmitSnapshot(targetId, true);
  });

  ipcMain.handle("embed:send", async (_evt, { id, text }) => {
    const targetId = id || activeEmbedId;
    const view = embedViews.get(targetId);
    if (!view || view.webContents.isDestroyed()) {
      return { ok: false, reason: "Background AI session is not ready yet." };
    }
    try {
      const res = await view.webContents.executeJavaScript(providerBridge.getSendPromptScript(text), true);
      if (res?.ok) {
        boostSyncUntil = Date.now() + 12000;
        if (activeEmbedId === targetId && activeEmbedMode === "studio") {
          startSyncLoop(targetId);
        } else {
          scheduleSnapshot(targetId, 450);
        }
      }
      return res || { ok: false, reason: "No response from composer script." };
    } catch (err) {
      logDiag(`embed:send[${targetId}] error: ${err?.message || err}`);
      return { ok: false, reason: err?.message || "Failed to send prompt." };
    }
  });

  ipcMain.handle("embed:stop", async (_evt, opts = {}) => {
    const targetId = opts?.id || activeEmbedId;
    const view = embedViews.get(targetId);
    if (!view || view.webContents.isDestroyed()) return { ok: false };
    try {
      const res = await view.webContents.executeJavaScript(providerBridge.getStopGenerationScript(), true);
      scheduleSnapshot(targetId, 300);
      return res || { ok: false };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle("embed:openChat", async (_evt, { id, url, index, title }) => {
    const targetId = id || activeEmbedId;
    const view = embedViews.get(targetId);
    if (!view || view.webContents.isDestroyed()) return { ok: false };
    try {
      if (url && /^https?:\/\//i.test(url)) {
        await view.webContents.loadURL(url);
        scheduleSnapshot(targetId, 500);
        return { ok: true };
      }
      const res = await view.webContents.executeJavaScript(providerBridge.getClickChatScript(index, title), true);
      scheduleSnapshot(targetId, 500);
      return res || { ok: false };
    } catch (err) {
      logDiag(`embed:openChat[${targetId}] error: ${err?.message || err}`);
      return { ok: false, reason: err?.message || "Failed to open chat." };
    }
  });

  ipcMain.handle("embed:newChat", async (_evt, { id, homeUrl } = {}) => {
    const targetId = id || activeEmbedId;
    const view = embedViews.get(targetId);
    if (!view || view.webContents.isDestroyed()) return { ok: false };
    const nextUrl = providerBridge.getNewChatUrl(targetId, homeUrl || view.homeUrl);
    try {
      await view.webContents.loadURL(nextUrl);
      scheduleSnapshot(targetId, 450);
      return { ok: true, url: nextUrl };
    } catch (err) {
      return { ok: false, reason: err?.message || "Failed to start new chat." };
    }
  });

  ipcMain.handle("embed:nav", async (_evt, { id, action, url, text }) => {
    const targetId = id || activeEmbedId;
    const view = embedViews.get(targetId);
    if (!view || view.webContents.isDestroyed()) return { ok: false };
    const wc = view.webContents;

    switch (action) {
      case "back":
        if (wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack()) {
          wc.navigationHistory ? wc.navigationHistory.goBack() : wc.goBack();
        }
        break;
      case "forward":
        if (wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward()) {
          wc.navigationHistory ? wc.navigationHistory.goForward() : wc.goForward();
        }
        break;
      case "reload":
        wc.reload();
        break;
      case "home":
        if (url || view.homeUrl) wc.loadURL(url || view.homeUrl);
        break;
      case "openExternal":
        shell.openExternal(wc.getURL() || view.homeUrl);
        break;
      case "focus":
        wc.focus();
        break;
      case "copyAndFocus":
        if (typeof text === "string") clipboard.writeText(text);
        wc.focus();
        break;
      case "clearSession": {
        const ses = session.fromPartition(PARTITION);
        await ses.clearStorageData();
        await ses.clearCache();
        lastSnapshotHashes.clear();
        if (view.homeUrl) wc.loadURL(view.homeUrl);
        scheduleSnapshot(targetId, 600);
        break;
      }
      default:
        break;
    }
    return { ok: true, state: emitEmbedState(targetId, view) };
  });
}

function buildFallbackErrorPage(title, detail) {
  const safeTitle = String(title || "Unable to load Acme AI Studio").replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]));
  const safeDetail = String(detail || "").replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]));
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Acme AI Studio</title>
<style>
  body { margin: 0; height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #0d0f14; color: #e6edf7; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  .card { max-width: 520px; background: #141821; border: 1px solid #262c3b; border-radius: 14px;
    padding: 28px 32px; box-shadow: 0 18px 48px rgba(0,0,0,0.45); }
  h1 { margin: 0 0 10px; font-size: 18px; font-weight: 600; }
  p { margin: 0 0 18px; color: #9aa6be; font-size: 13px; line-height: 1.5; word-break: break-word; }
  button { background: #4f6ef7; color: #fff; border: 0; border-radius: 8px; padding: 9px 16px;
    font-size: 13px; font-weight: 600; cursor: pointer; }
  button:hover { background: #3f5ce0; }
</style></head>
<body><div class="card">
  <h1>${safeTitle}</h1>
  <p>${safeDetail}</p>
  <button onclick="window.location.href='${appUrl}'">Retry</button>
</div></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

async function createWindow() {
  if (!app.isPackaged) {
    const defaultUrl = `http://127.0.0.1:${DEFAULT_PORT}`;
    const alreadyUp = await isServerUp(defaultUrl);
    logDiag(`Dev backend check: alreadyUp=${alreadyUp} url=${defaultUrl}`);
    if (alreadyUp) {
      activePort = DEFAULT_PORT;
      appUrl = defaultUrl;
    } else {
      activePort = await findFreePort(DEFAULT_PORT);
      appUrl = `http://127.0.0.1:${activePort}`;
      startBackend(activePort);
      await waitForServer(appUrl);
      logDiag(`Dev backend started and responding on ${appUrl}`);
    }
  } else {
    const reuseExisting = pyProc && !pyProcExited && (await isServerUp(appUrl));
    if (reuseExisting) {
      logDiag(`Reusing running bundled backend on ${appUrl}`);
    } else {
      activePort = await findFreePort(DEFAULT_PORT);
      appUrl = `http://127.0.0.1:${activePort}`;
      startBackend(activePort);
      await waitForServer(appUrl);
      logDiag(`Bundled backend started and responding on ${appUrl}`);
    }
  }

  // Pre-configure clean Chrome UA for the shared AI accounts session
  const aiSession = session.fromPartition(PARTITION);
  aiSession.setUserAgent(buildCleanChromeUserAgent(aiSession.getUserAgent()));

  const iconFile = path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png");
  const windowOpts = {
    width: 1440,
    height: 860,
    minWidth: 1120,
    minHeight: 680,
    backgroundColor: "#0d0f14",
    title: "Acme AI Studio",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: USE_SANDBOX,
    },
  };
  if (fs.existsSync(iconFile)) {
    windowOpts.icon = iconFile;
  }

  mainWindow = new BrowserWindow(windowOpts);
  mainWindow.setMenuBarVisibility(false);

  const wc = mainWindow.webContents;
  wc.on("did-finish-load", () => {
    const loadedUrl = wc.getURL();
    logDiag(`mainWindow did-finish-load: url=${loadedUrl}`);
    if (loadedUrl.startsWith(appUrl)) {
      setTimeout(() => {
        if (wc.isDestroyed()) return;
        wc.executeJavaScript('Boolean(document.getElementById("app") && document.getElementById("app").children.length > 0)')
          .then((hasContent) => logDiag(`mainWindow #app populated=${hasContent}`))
          .catch((err) => logDiag(`mainWindow #app check error: ${err.message}`));
      }, 1500);
    }
  });
  wc.on("did-fail-load", (_evt, errorCode, errorDescription, validatedURL, isMainFrame) => {
    logDiag(`mainWindow did-fail-load: code=${errorCode} desc=${errorDescription} url=${validatedURL} main=${isMainFrame}`);
    if (isMainFrame && errorCode !== -3) {
      wc.loadURL(buildFallbackErrorPage("Acme AI Studio failed to load", `${errorDescription} (${errorCode}) at ${validatedURL}`));
    }
  });
  wc.on("render-process-gone", (_evt, details) => {
    logDiag(`mainWindow render-process-gone: reason=${details?.reason} exitCode=${details?.exitCode}`);
  });
  wc.on("console-message", (_evt, level, message, line, sourceId) => {
    if (level >= 2) {
      logDiag(`console[${level}] ${sourceId}:${line} ${message}`);
    }
  });

  mainWindow.on("focus", () => {
    mainWindowFocused = true;
    if (activeEmbedId && activeEmbedMode === "studio") pullAndEmitSnapshot(activeEmbedId, false);
  });
  mainWindow.on("blur", () => {
    mainWindowFocused = false;
  });

  mainWindow.loadURL(appUrl);

  mainWindow.on("closed", () => {
    stopSyncLoop();
    embedViews.forEach((v) => {
      try {
        if (!v.webContents.isDestroyed()) v.webContents.close();
      } catch {
        // Ignore teardown errors
      }
    });
    embedViews.clear();
    lastSnapshotHashes.clear();
    if (bgHostWindow && !bgHostWindow.isDestroyed()) {
      try {
        bgHostWindow.destroy();
      } catch {
        // Ignore teardown errors
      }
    }
    bgHostWindow = null;
    activeEmbedId = null;
    mainWindow = null;
  });
}

if (gotSingleInstanceLock) {
  registerIpc();
  app.whenReady().then(() => {
    setupMacMenu();
    createWindow()
      .then(() => {
        createSystemTray();
        try {
          globalShortcut.register("CommandOrControl+Shift+Space", () => toggleSpotlightWindow());
        } catch (err) {
          logDiag(`globalShortcut registration warning: ${err?.message || err}`);
        }
      })
      .catch((err) => {
        logDiag(`createWindow fatal: ${err?.stack || err}`);
        try {
          dialog.showErrorBox("Acme AI Studio Startup Error", `${err?.message || err}\n\nLog: ${path.join(app.getPath("userData"), "electron.log")}`);
        } catch {
          // Ignore dialog errors
        }
        app.quit();
      });
  });

  app.on("will-quit", () => {
    try {
      globalShortcut.unregisterAll();
    } catch {}
    if (clipboardClearTimer) clearTimeout(clipboardClearTimer);
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow().catch((err) => {
        logDiag(`activate createWindow fatal: ${err?.stack || err}`);
      });
    }
  });
}

app.on("before-quit", () => {
  isQuitting = true;
  stopSyncLoop();
  popoutWindows.forEach((w) => {
    try {
      if (!w.isDestroyed()) w.destroy();
    } catch {}
  });
  popoutWindows.clear();
  if (bgHostWindow && !bgHostWindow.isDestroyed()) {
    try {
      bgHostWindow.destroy();
    } catch {
      // Ignore teardown errors
    }
    bgHostWindow = null;
  }
  stopBackend();
});

app.on("window-all-closed", () => {
  stopBackend();
  if (process.platform !== "darwin") app.quit();
});
