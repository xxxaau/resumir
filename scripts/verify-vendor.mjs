#!/usr/bin/env node
/**
 * verify-vendor.mjs
 * Verifica els hashes SHA-256 dels fitxers vendor + AMO-patched.
 * Els hashes esperats corresponen als fitxers ja pedaçats per
 * scripts/patch-vendor-amo.mjs.
 *
 * Usage:
 *   node scripts/verify-vendor.mjs
 *   npm run vendor:verify
 */

import { createHash } from "crypto";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

// Hashes SHA-256 esperats (dels fitxers JA pedaçats per patch-vendor-amo.mjs).
// Actualitza després d'actualitzar manualment un vendor i executar
// node scripts/patch-vendor-amo.mjs. Consulta VENDORS.md per a versions i fonts.
const EXPECTED = {
    "Readability.js": "ea5ea61230d96011b5902414973e50511aa93edfc5ec982464c656f9e7326e7e",
    // pdf.js 6.5.438 (pdfjs-dist, build legacy), pedaçats per patch-vendor-amo.mjs
    "vendor/pdf.min.mjs":        "465465519d130a06e48209afa49fbc968ef0789c77cdc7fefc3a25ee66fd5431",
    "vendor/pdf.worker.min.mjs": "92203ef30e5aa5f3a2057b976703e27880f65fb1b24d7076c98045d4989d09a0",
    // Decodificadors JS d'imatges JBIG2/CCITT i JPX (pdfjs-dist/wasm), sense pedaç
    "vendor/wasm/jbig2_nowasm_fallback.js":   "70150223396487e1ccfef7eac61fc780074ad7fcc9e843b702a8a3bc23107494",
    "vendor/wasm/openjpeg_nowasm_fallback.js": "2855f1590e7fd7abbbf204cd13a5c09d30c92fe2c9313fb72b64aa763fe8b4f3",
};

let allOk = true;

for (const [filename, expectedHash] of Object.entries(EXPECTED)) {
    const filePath = resolve(root, filename);
    let actualHash;
    try {
        const content = readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
        actualHash = createHash("sha256").update(content, "utf8").digest("hex");
    } catch {
        console.error(`✗ ${filename}: no trobat a ${filePath}`);
        allOk = false;
        continue;
    }

    if (actualHash === expectedHash) {
        console.log(`✓ ${filename}: hash OK`);
    } else {
        console.error(`✗ ${filename}: hash no coincideix`);
        console.error(`  esperat: ${expectedHash}`);
        console.error(`  obtingut: ${actualHash}`);
        console.error(`  Si has actualitzat un vendor: node scripts/patch-vendor-amo.mjs (només pdf.js), actualitza EXPECTED en aquest fitxer i VENDORS.md, i torna a córrer npm run vendor:verify.`);
        allOk = false;
    }
}

if (!allOk) process.exit(1);
