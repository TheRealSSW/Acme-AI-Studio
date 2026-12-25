#!/usr/bin/env node
/**
 * Cross-platform packager helper for building macOS & Linux packages from Windows
 * (or any non-native host). Strips Windows `resources/backend-bin` so no .exe/.dll
 * binaries ever leak into macOS or Linux archives, while keeping `frontend` and
 * the zero-dependency Python stdlib `backend-src`.
 */

const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const targetPlatform = (process.argv[2] || "").toLowerCase();
const extraArgs = process.argv.slice(3);

if (!["mac", "linux"].includes(targetPlatform)) {
  console.error("Usage: node scripts/build-cross.js <mac|linux> [electron-builder args...]");
  process.exit(1);
}

const electronDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(electronDir, "..");

if (targetPlatform === "mac" && process.platform !== "darwin") {
  const helperPy = path.join(repoRoot, "scripts", "build_macos_cross.py");
  const candidates = process.platform === "win32" ? ["python", "py", "python3"] : ["python3", "python"];
  for (const py of candidates) {
    const probe = spawnSync(py, ["--version"], { stdio: "ignore" });
    if (probe.status === 0) {
      console.log(`Delegating macOS cross-build to ${py} ${helperPy}`);
      const res = spawnSync(py, [helperPy], { cwd: repoRoot, stdio: "inherit" });
      process.exit(res.status ?? 1);
    }
  }
  console.error("Python 3 is required to run scripts/build_macos_cross.py");
  process.exit(1);
}

const pkgJson = JSON.parse(fs.readFileSync(path.join(electronDir, "package.json"), "utf8"));
const baseBuild = JSON.parse(JSON.stringify(pkgJson.build || {}));

// Exclude host backend-bin (e.g. Windows acme-backend.exe) from cross-platform bundles
baseBuild.extraResources = (baseBuild.extraResources || []).filter(
  (item) => !(item && typeof item.to === "string" && item.to === "backend-bin")
);

// Use cross-host-friendly targets when building on Windows unless overridden via CLI args
const hasExplicitTarget = extraArgs.some((a) => !a.startsWith("-"));
if (targetPlatform === "mac" && process.platform !== "darwin") {
  baseBuild.mac = {
    ...(baseBuild.mac || {}),
    target: [{ target: "zip", arch: ["arm64", "x64"] }],
  };
}
if (targetPlatform === "linux" && process.platform !== "linux" && !hasExplicitTarget) {
  baseBuild.linux = {
    ...(baseBuild.linux || {}),
    target: [{ target: "tar.gz", arch: ["x64"] }],
  };
}

const tmpCfgPath = path.join(os.tmpdir(), `acme-eb-${targetPlatform}-${process.pid}.json`);
fs.writeFileSync(tmpCfgPath, JSON.stringify(baseBuild, null, 2), "utf8");

try {
  const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" };
  const ebCli = path.join(electronDir, "node_modules", "electron-builder", "cli.js");
  const args = [ebCli, `--${targetPlatform}`, `--config=${tmpCfgPath}`, ...extraArgs];
  console.log(`Running cross-platform build: node ${args.join(" ")}`);
  const res = spawnSync(process.execPath, args, {
    cwd: electronDir,
    env,
    stdio: "inherit",
  });
  process.exit(res.status ?? 1);
} finally {
  try {
    fs.unlinkSync(tmpCfgPath);
  } catch {
    // Ignore temp cleanup failure
  }
}
