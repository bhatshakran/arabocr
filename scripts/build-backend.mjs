import { spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { arch, platform } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const backend = resolve(root, "backend");
const binaries = resolve(root, "src-tauri/binaries");
const isWindows = platform() === "win32";
const python = process.env.PYTHON || (isWindows ? "python" : "python3");

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", shell: isWindows });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(python, ["-m", "pip", "install", "-r", "requirements.txt", "pyinstaller>=6,<7"], backend);
run(python, ["-m", "PyInstaller", "--noconfirm", "--clean", "mutalaah_backend.spec"], backend);

const targetMap = {
  "win32:x64": "x86_64-pc-windows-msvc",
  "win32:arm64": "aarch64-pc-windows-msvc",
  "darwin:x64": "x86_64-apple-darwin",
  "darwin:arm64": "aarch64-apple-darwin",
  "linux:x64": "x86_64-unknown-linux-gnu",
  "linux:arm64": "aarch64-unknown-linux-gnu",
};
const target = targetMap[`${platform()}:${arch()}`];
if (!target) throw new Error(`Unsupported host ${platform()} ${arch()}`);

await mkdir(binaries, { recursive: true });
const source = resolve(backend, "dist", isWindows ? "mutalaah-backend.exe" : "mutalaah-backend");
await stat(source);
const destination = resolve(binaries, `mutalaah-backend-${target}${isWindows ? ".exe" : ""}`);
await rm(destination, { force: true });
await copyFile(source, destination);
if (!isWindows) await chmod(destination, 0o755);
console.log(`Prepared Tauri sidecar: ${destination}`);
