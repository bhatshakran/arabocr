import { readdir, readFile, writeFile, stat } from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import { createHash } from "node:crypto";
const dist = process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dirname, "../dist");
const mustExist = ["index.html", "sw.js", "manifest.webmanifest", "vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs", "vendor/pdfjs/cmaps", "vendor/pdfjs/standard_fonts", "vendor/pdfjs/wasm", "vendor/fonts/fonts.css", "vendor/tesseract/worker.min.js"];
for (const name of mustExist) await stat(resolve(dist, name)).catch(() => { throw new Error(`Incomplete production build: ${name} missing.`); });
async function filesIn(dir) {
  const out = [];
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, item.name);
    if (item.isDirectory()) out.push(...await filesIn(path));
    else if (item.isFile()) out.push(path);
  }
  return out;
}
const entries = (await filesIn(dist)).map((path) => relative(dist, path).split(sep).join("/")).filter((name) => !name.startsWith("library/") && !name.endsWith(".map") && !["sw.js", "precache-manifest.js"].includes(name)).sort();
const hash = createHash("sha256");
for (const name of ["sw.js", ...entries]) hash.update(name).update(await readFile(resolve(dist, name)));
const version = hash.digest("hex").slice(0, 20);
await writeFile(resolve(dist, "precache-manifest.js"), `self.MUTALAAH_BUILD = ${JSON.stringify(version)};\nself.MUTALAAH_PRECACHE = ${JSON.stringify(entries)};\n`);
console.log(`Offline build validated: ${entries.length} assets, release ${version}`);
