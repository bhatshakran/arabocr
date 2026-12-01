import { spawnSync } from "node:child_process";
import { platform } from "node:os";
import { resolve } from "node:path";

const mode = process.argv[2] === "aab" ? "bundleRelease" : "assembleRelease";
const root = resolve(import.meta.dirname, "..");
const executable = platform() === "win32" ? "gradlew.bat" : "./gradlew";
const result = spawnSync(executable, [mode], {
  cwd: resolve(root, "android"),
  stdio: "inherit",
  shell: platform() === "win32",
});
process.exit(result.status ?? 1);
