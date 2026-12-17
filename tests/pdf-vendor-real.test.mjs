/**
 * Extracció real amb el pdf.js vendoritzat (vendor/pdf.min.mjs + worker, ja pedaçats per AMO).
 *
 * Prova que els fitxers de vendor/ es carreguen i extreuen text amb el codi de
 * sidebar/pdf-extract.js. A Node, pdf.js fa servir el «fake worker» (importa el
 * worker al mateix fil): NO prova el camí del Worker del navegador, que es
 * prova en viu (vegeu VENDORS.md).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// PDF mínim d'una pàgina amb Helvetica + WinAnsiEncoding (accents com a bytes octals).
function buildPdf(lines) {
    const esc = (t) => [...t].map(ch => {
        const c = ch.charCodeAt(0);
        if (ch === "(" || ch === ")" || ch === "\\") return "\\" + ch;
        return c > 126 ? "\\" + c.toString(8).padStart(3, "0") : ch;
    }).join("");
    const stream = "BT /F1 12 Tf 72 720 Td 14 TL " + lines.map(l => `(${esc(l)}) Tj T*`).join(" ") + " ET";
    const objs = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ];
    let out = "%PDF-1.4\n";
    const offsets = [];
    objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, "latin1")); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(out, "latin1");
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
        offsets.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("") +
        `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new Uint8Array(Buffer.from(out, "latin1"));
}

test("pdf.js vendoritzat: extreu el text (amb accents) d'un PDF real", { timeout: 30000 }, async () => {
    const prevWarn = console.warn, prevLog = console.log;
    console.warn = () => {}; console.log = () => {}; // avisos de canvas/DOMMatrix absents a Node
    try {
        // Sense global.pdfjsLib: pdf-extract.js fa servir el seu import("../vendor/pdf.min.mjs"),
        // de manera que també es prova que l'especificador relatiu arriba al fitxer.
        delete globalThis.pdfjsLib;
        // Com runtime.getURL: conserva la barra final (wasmUrl la necessita)
        global.ext = { runtime: { getURL: (p) => pathToFileURL(resolve(ROOT, p)).href + (p.endsWith("/") ? "/" : "") } };
        const mod = require("../sidebar/pdf-extract.js");
        mod._resetWorkerInit();
        const lines = [
            "Resum de prova: la vaga de l'escola començarà dilluns.",
            "Accents i ce trencada: àèéíïòóúüç, À È Ò Ç, «cometes».",
            "Text suficient per no semblar un PDF escanejat sense capa de text.",
        ];
        const res = await mod.extractPdfText(buildPdf(lines));
        assert.equal(res.pageCount, 1);
        assert.match(res.text, /començarà dilluns/);
        assert.match(res.text, /àèéíïòóúüç/);
        assert.match(res.text, /«cometes»/);
    } finally {
        console.warn = prevWarn; console.log = prevLog;
        delete global.pdfjsLib; delete global.ext;
    }
});
