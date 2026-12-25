const { spawnSync } = require("child_process");
const path = require("path");

const targetArg = process.argv[2];
if (!targetArg) {
  console.error("Usage: node scripts/run-py.js <script.py> [args...]");
  process.exit(1);
}

const scriptPath = path.resolve(process.cwd(), targetArg);
const extraArgs = process.argv.slice(3);

const candidates = process.platform === "win32" ? ["python", "py", "python3"] : ["python3", "python"];

for (const cmd of candidates) {
  const probe = spawnSync(cmd, ["--version"], { stdio: "ignore" });
  if (probe.status === 0) {
    const res = spawnSync(cmd, [scriptPath, ...extraArgs], { stdio: "inherit" });
    if (res.error) {
      console.error(res.error);
      process.exit(1);
    }
    process.exit(res.status ?? 0);
  }
}

console.error("Python 3.9+ was not found on PATH. Please install Python 3 to build the standalone backend.");
process.exit(1);
