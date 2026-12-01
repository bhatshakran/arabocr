import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { platform } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const python = process.env.PYTHON || (platform() === "win32" ? "python" : "python3");
const jsFiles = [
  "web/app.js", "web/platform.js", "web/cloud-auth.js", "web/vocabulary.js", "web/quran.js",
  "web/library.js", "web/srt.js", "web/review.js", "web/book-pack.js", "web/book-catalogue.js", "web/home-dashboard.js", "vite.config.js",
  "scripts/prepare-web.mjs", "scripts/build-backend.mjs", "scripts/build-android.mjs",
  "scripts/finalize-web.mjs", "scripts/serve-web.mjs", "web/public/sw.js",
];

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", shell: platform() === "win32" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

for (const file of jsFiles) run(process.execPath, ["--check", file]);
run(python, ["-m", "py_compile", "backend/server.py", "backend/page_ocr.py", "backend/cloud_server.py", "tools/book_publisher.py", "tools/migrate_ocr_cache.py"]);

const html = readFileSync(resolve(root, "web/index.html"), "utf8");
const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]);
const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
if (duplicates.length) throw new Error(`Duplicate HTML IDs: ${duplicates.join(", ")}`);
const config = JSON.parse(readFileSync(resolve(root, "src-tauri/tauri.conf.json"), "utf8"));
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
if (config.productName !== "Mutalaah" || config.version !== pkg.version) throw new Error("Desktop branding or version mismatch.");
const app = readFileSync(resolve(root, "web/app.js"), "utf8");
if (app.includes("PDFJS_REMOTE_SOURCES") || /https:\/\/[^\s"']*pdf\.min\.mjs/.test(app)) throw new Error("Remote PDF.js fallback remains.");
console.log(`Verification passed: ${ids.length} unique HTML IDs; desktop version and local PDF loader checked.`);
