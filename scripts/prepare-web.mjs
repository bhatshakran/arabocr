import { mkdir, copyFile, access, cp, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const vendor = resolve(root, "web/public/vendor");
const modules = resolve(root, "node_modules");
const exists = async (path) => access(path).then(() => true, () => false);
async function required(path) {
  if (!await exists(path)) throw new Error(`Required build asset missing: ${path}. Run npm install before building.`);
  return path;
}
async function copyTree(source, destination) {
  await required(source);
  await cp(source, destination, { recursive: true, filter: (path) => !path.endsWith(".map") });
}
async function copyFirst(paths, destination) {
  for (const path of paths) {
    if (await exists(path)) { await copyFile(path, destination); return; }
  }
  throw new Error(`Required asset missing: ${paths.join(", ")}`);
}

// Vite's public directory is copied verbatim to dist; do not put runtime imports in web/vendor.
// PDF.js's compatibility build and worker must be from the same exact package version.
const pdfPackage = resolve(modules, "pdfjs-dist");
const pdfBuild = resolve(pdfPackage, "legacy/build");
await rm(resolve(vendor, "pdfjs"), { recursive: true, force: true });
await mkdir(resolve(vendor, "pdfjs"), { recursive: true });
const pdfTarget = resolve(vendor, "pdfjs");
await copyTree(pdfBuild, pdfTarget);
await copyFirst([resolve(pdfBuild, "pdf.min.mjs"), resolve(pdfBuild, "pdf.mjs")], resolve(pdfTarget, "pdf.min.mjs"));
await copyFirst([resolve(pdfBuild, "pdf.worker.min.mjs"), resolve(pdfBuild, "pdf.worker.mjs")], resolve(pdfTarget, "pdf.worker.min.mjs"));
for (const name of ["cmaps", "standard_fonts", "wasm", "iccs", "image_decoders"]) {
  if (await exists(resolve(pdfPackage, name))) await copyTree(resolve(pdfPackage, name), resolve(pdfTarget, name));
}
for (const name of ["cmaps", "standard_fonts", "wasm"]) await required(resolve(pdfTarget, name));
for (const name of ["LICENSE", "LICENSE.md"]) {
  if (await exists(resolve(pdfPackage, name))) await copyFile(resolve(pdfPackage, name), resolve(pdfTarget, name));
}

// Preserve the existing browser OCR option. Language packs may still need a network/cache.
const tess = resolve(vendor, "tesseract");
await rm(tess, { recursive: true, force: true });
await mkdir(tess, { recursive: true });
const tessPackage = resolve(modules, "tesseract.js");
await copyFile(await required(resolve(tessPackage, "dist/tesseract.min.js")), resolve(tess, "tesseract.min.js"));
await copyFile(await required(resolve(tessPackage, "dist/worker.min.js")), resolve(tess, "worker.min.js"));
let tessCore = resolve(modules, "tesseract.js-core");
if (!await exists(tessCore)) tessCore = resolve(tessPackage, "node_modules/tesseract.js-core");
await copyTree(tessCore, resolve(tess, "core"));
if (await exists(resolve(tessPackage, "LICENSE.md"))) await copyFile(resolve(tessPackage, "LICENSE.md"), resolve(tess, "LICENSE.md"));

// Package Arabic/Urdu/Latin UI fonts at build time instead of fetching external stylesheets.
const fontsTarget = resolve(vendor, "fonts");
await rm(fontsTarget, { recursive: true, force: true });
await mkdir(fontsTarget, { recursive: true });
const fonts = ["amiri", "aref-ruqaa", "cairo", "katibeh", "marhey", "noto-kufi-arabic", "noto-naskh-arabic", "noto-nastaliq-urdu", "rakkas", "reem-kufi", "scheherazade-new", "tajawal", "inter"];
const imports = [];
for (const family of fonts) {
  const source = resolve(modules, "@fontsource", family);
  await required(source);
  const target = resolve(fontsTarget, family);
  await mkdir(target, { recursive: true });
  await copyTree(resolve(source, "files"), resolve(target, "files"));
  for (const weight of ["400", "500", "600", "700"]) {
    const filename = `${weight}.css`;
    if (await exists(resolve(source, filename))) {
      await copyFile(resolve(source, filename), resolve(target, filename));
      imports.push(`@import url("./${family}/${filename}");`);
    }
  }
  for (const name of ["LICENSE", "LICENSE.md", "OFL.txt"]) {
    if (await exists(resolve(source, name))) await copyFile(resolve(source, name), resolve(target, name));
  }
}
await writeFile(resolve(fontsTarget, "fonts.css"), imports.join("\n") + "\n");
console.log("Prepared local PDF.js module, matched worker, PDF resources, OCR runtime and UI fonts in web/public/vendor.");
