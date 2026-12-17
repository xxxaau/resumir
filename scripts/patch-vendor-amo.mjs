#!/usr/bin/env node
/**
 * scripts/patch-vendor-amo.mjs
 * Treu del pdf.js vendoritzat l'única construcció que AMO (addons.mozilla.org)
 * marca com a eval: el constructor Function.
 *
 * pdf.js 6.5.438 (build legacy) ja no fa servir eval() ni new Function(). Només
 * hi queda, un cop per fitxer, el getter del global de core-js:
 *   "object"==typeof globalThis&&globalThis || … || Function("return this")()
 * La branca de Function no s'executa mai (globalThis existeix sempre a Firefox i
 * Chromium 142+): es substitueix per `globalThis`.
 *
 * S'aplica sobre els fitxers ORIGINALS de pdfjs-dist (legacy/build/*.min.mjs) un
 * cop copiats a vendor/. Si el patró no hi és exactament una vegada, s'atura.
 * Després: actualitza EXPECTED a scripts/verify-vendor.mjs i VENDORS.md.
 *
 * Usage:
 *   node scripts/patch-vendor-amo.mjs
 */

import { readFileSync, writeFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

const PATTERN = 'Function("return this")()';
const FILES = ["vendor/pdf.min.mjs", "vendor/pdf.worker.min.mjs"];

for (const rel of FILES) {
    const fullPath = resolve(root, rel);
    const content = readFileSync(fullPath, "utf8");
    const count = content.split(PATTERN).length - 1;
    if (count !== 1) {
        console.error(`✗ ${rel}: s'esperava 1 aparició de ${PATTERN} i n'hi ha ${count}. ` +
            "El vendor ha canviat (o ja està pedaçat) — revisa VENDORS.md.");
        process.exit(1);
    }
    writeFileSync(fullPath, content.replace(PATTERN, "globalThis"), "utf8");
    console.log(`  ✓ ${rel}: Function("return this")() → globalThis`);
}
console.log("\n✅ Pedaç AMO aplicat.");
