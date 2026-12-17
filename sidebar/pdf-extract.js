/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// sidebar/pdf-extract.js
// Extracció de text de fitxers PDF (locals i remots) usant pdf.js (vendor/pdf.min.mjs, es carrega
// només quan cal amb import()).
//
// API agnòstica: accepta una URL (string) o un ArrayBuffer/Uint8Array.
// Disseny pensat per ser reutilitzable en un futur plugin Zotero sense canvis.
//
// Errors codificats (e.code):
//   FETCH_FAILED  → No s'ha pogut descarregar el PDF
//   PASSWORD      → PDF protegit amb contrasenya
//   INVALID       → PDF corrupt o no és un PDF
//   SCANNED       → PDF sense capa de text (escanejat)
//   TOO_LARGE     → Supera MAX_PAGES
//   TOO_BIG_FILE  → El fitxer supera MAX_BYTES (mida, no pàgines)
//   TIMEOUT       → El parsing ha excedit timeoutMs

// Límit de memòria del fitxer sencer: 100 MB. Per sobre, el navegador pot
// quedar-se sense memòria abans d'arribar al límit de pàgines.
const MAX_PDF_BYTES = 100 * 1024 * 1024;

function _tooBigError(bytes, maxBytes = MAX_PDF_BYTES) {
    return Object.assign(
        new Error(`PDF massa gran (${Math.round(bytes / 1024 / 1024)} MB, màxim ${maxBytes / 1024 / 1024} MB)`),
        { code: "TOO_BIG_FILE", bytes, maxBytes }
    );
}

function _extUrl(path) {
    if (typeof ext !== "undefined" && ext.runtime && ext.runtime.getURL) return ext.runtime.getURL(path);
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL) return chrome.runtime.getURL(path);
    return null;
}

// pdf.js (~540 KB) es carrega la primera vegada que cal, no en obrir la barra. És un mòdul ES:
// l'import() en retorna l'API (i també la deixa a globalThis.pdfjsLib). Si ja hi és (tests), es fa
// servir aquest. Una càrrega fallida no es guarda: el PDF següent ho torna a provar.
let _pdfjsPromise = null;
// Especificador literal i relatiu a aquest fitxer (sidebar/ i el bundle de sidebar/): AMO no avisa
// d'un import() de literal. Els tests el substitueixen per simular una càrrega fallida.
let _importPdfjs = () => import("../vendor/pdf.min.mjs");

function _loadPdfjs() {
    if (!_pdfjsPromise) {
        _pdfjsPromise = (async () => {
            let lib = globalThis.pdfjsLib;
            if (!lib) lib = await _importPdfjs();
            if (!lib || typeof lib.getDocument !== "function") throw new Error("API de pdf.js absent");
            // El worker és un mòdul (pdf.js el crea amb type: "module").
            const workerSrc = _extUrl("vendor/pdf.worker.min.mjs");
            if (workerSrc) lib.GlobalWorkerOptions.workerSrc = workerSrc;
            return lib;
        })().catch((err) => {
            _pdfjsPromise = null;
            throw Object.assign(new Error("pdf.js no carregat (vendor/pdf.min.mjs): " + (err?.message || err)), { code: "NO_LIB", cause: err });
        });
    }
    return _pdfjsPromise;
}

/**
 * Detecta si una URL apunta a un PDF basant-se en l'extensió.
 * Heurística ràpida: no fa cap petició de xarxa. Si el contingut real no és
 * un PDF, getDocument() llançarà un error INVALID que es propagarà a l'UI.
 *
 * @param {string} url
 * @returns {boolean}
 */
function isPdfUrl(url) {
    if (!url || typeof url !== "string") return false;
    try {
        const u = new URL(url);
        // Coincidim amb .pdf al path o als query params (p.ex. ?file=foo.pdf)
        return /\.pdf(?:$|[?#])/i.test(u.pathname) ||
               /\.pdf(?:$|&|=)/i.test(u.search);
    } catch {
        // URL invàlida (p.ex. about:blank) — no és un PDF
        return false;
    }
}

/**
 * Fa una petició HEAD per detectar si una URL HTTPS retorna un PDF.
 *
 * Útil per URLs sense extensió `.pdf` (p. ex. https://arxiv.org/pdf/2401.12345,
 * doi.org/... amb redirect, links amb Content-Disposition: inline).
 *
 * Mai llança: qualsevol error (xarxa, CORS, timeout, no-HTTPS) retorna `false`.
 * Només dispara per a URLs HTTPS perquè HTTP/file estan bloquejats per CSP.
 *
 * @param {string} url
 * @param {Object} [options]
 * @param {number} [options.timeoutMs=5000]
 * @returns {Promise<boolean>}
 */
async function looksLikePdfByHead(url, { timeoutMs = 5000 } = {}) {
    if (!url || typeof url !== "string") return false;
    if (!url.startsWith("https://")) return false;
    let controller;
    let timeoutId;
    try {
        controller = new AbortController();
        timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        const resp = await fetch(url, {
            method: "HEAD",
            credentials: "omit",
            signal: controller.signal,
            redirect: "follow",
        });
        if (!resp.ok) return false;
        const ct = (resp.headers.get("content-type") || "").toLowerCase();
        return ct.startsWith("application/pdf");
    } catch {
        return false;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}

/**
 * Extreu text d'un PDF.
 *
 * @param {string|ArrayBuffer|Uint8Array} urlOrBuffer
 *   URL del PDF (http/https/file) o el binari directament.
 * @param {Object} [options]
 * @param {number} [options.maxPages=500]   Límit dur de pàgines (protecció OOM).
 * @param {number} [options.maxChars=2000000]  Límit dur de caràcters (truncació suau).
 * @param {number} [options.timeoutMs=60000]  Timeout global del parsing.
 * @param {number} [options.fetchTimeoutMs=15000]  Timeout específic del fetch inicial.
 *
 * @returns {Promise<{title:string, text:string, pageCount:number, metadata:object}>}
 * @throws {Error} amb propietat `code` (vegeu capçalera del fitxer).
 */
async function extractPdfText(urlOrBuffer, options = {}) {
    const pdfjs = await _loadPdfjs();

    const MAX_PAGES = options.maxPages || 500;
    const MAX_CHARS = options.maxChars || 2_000_000;
    const MAX_BYTES = options.maxBytes || MAX_PDF_BYTES;
    const TIMEOUT_MS = options.timeoutMs || 60_000;
    const FETCH_TIMEOUT_MS = options.fetchTimeoutMs || 15_000;

    // ---- Pas 1: obtenir el buffer ----
    let data;
    if (urlOrBuffer instanceof ArrayBuffer) {
        data = new Uint8Array(urlOrBuffer);
    } else if (ArrayBuffer.isView(urlOrBuffer)) {
        // Uint8Array u altres typed arrays
        data = urlOrBuffer;
    } else if (typeof urlOrBuffer === "string") {
        try {
            const resp = await fetch(urlOrBuffer, {
                credentials: "omit",
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            // Nota: no validem content-type — alguns servidors retornen tipus
            // genèrics per a PDFs i el header binari serà l'única validació real.
            const declared = Number(resp.headers?.get?.("content-length"));
            if (Number.isFinite(declared) && declared > MAX_BYTES) {
                throw _tooBigError(declared, MAX_BYTES);
            }
            const arr = await resp.arrayBuffer();
            if (arr.byteLength > MAX_BYTES) throw _tooBigError(arr.byteLength, MAX_BYTES);
            data = new Uint8Array(arr);
        } catch (e) {
            if (e?.code === "TOO_BIG_FILE") throw e;
            throw Object.assign(
                new Error("No s'ha pogut descarregar el PDF: " + (e.message || e)),
                { code: "FETCH_FAILED", cause: e }
            );
        }
    } else {
        throw Object.assign(
            new Error("Argument invàlid: cal una URL o un ArrayBuffer/Uint8Array"),
            { code: "INVALID_ARG" }
        );
    }

    if (data.byteLength > MAX_BYTES) throw _tooBigError(data.byteLength, MAX_BYTES);

    // ---- Pas 2: parsing amb timeout global ----
    let loadingTask = null;
    let pdfDoc;
    try {
        loadingTask = pdfjs.getDocument({
            data,
            disableFontFace: true,    // Evita carregar fonts (només extraiem text)
            // Sense WebAssembly (la CSP no té 'wasm-unsafe-eval'): els decodificadors JS d'imatges
            // de vendor/wasm/. El text no els necessita, però pdf.js els pot demanar.
            useWasm: false,
            wasmUrl: _extUrl("vendor/wasm/") || undefined,
            useSystemFonts: false,
            verbosity: 0,             // Silencia logs de pdf.js
        });
        let timeoutHandle;
        const timeoutPromise = new Promise((_, reject) => {
            timeoutHandle = setTimeout(
                () => reject(Object.assign(new Error("Timeout"), { code: "TIMEOUT" })),
                TIMEOUT_MS
            );
        });
        try {
            pdfDoc = await Promise.race([loadingTask.promise, timeoutPromise]);
        } finally {
            clearTimeout(timeoutHandle);
        }
    } catch (e) {
        try { await loadingTask?.destroy(); } catch { /* ignore */ }
        if (e?.code === "TIMEOUT") throw e;
        if (e?.name === "PasswordException") {
            throw Object.assign(new Error("PDF protegit amb contrasenya"), { code: "PASSWORD" });
        }
        throw Object.assign(
            new Error("PDF corrupt o invàlid: " + (e.message || e)),
            { code: "INVALID", cause: e }
        );
    }

    // ---- Pas 3: límit dur de pàgines ----
    const totalPages = pdfDoc.numPages;
    if (totalPages > MAX_PAGES) {
        try { pdfDoc.destroy(); } catch { /* ignore */ }
        throw Object.assign(
            new Error(`PDF massa gran (${totalPages} pàgines, màxim ${MAX_PAGES})`),
            { code: "TOO_LARGE", pageCount: totalPages }
        );
    }

    // ---- Pas 4: metadades (best effort) ----
    let title = "";
    try {
        const md = await pdfDoc.getMetadata();
        const t = md?.info?.Title;
        if (typeof t === "string") title = t.trim();
    } catch { /* sense metadades — no és fatal */ }

    // ---- Pas 5: extracció pàgina a pàgina ----
    // El timeout de dalt només cobreix l'obertura; una pàgina pesada podia
    // deixar el bucle penjat. Comprovem el termini a cada iteració.
    const deadline = Date.now() + TIMEOUT_MS;
    const pageTexts = [];
    let totalChars = 0;
    let truncated = false;
    try {
        for (let i = 1; i <= totalPages; i++) {
            if (Date.now() > deadline) {
                throw Object.assign(new Error("Timeout"), { code: "TIMEOUT" });
            }
            const page = await pdfDoc.getPage(i);
            const content = await page.getTextContent();
            const pageText = content.items
                .map(it => (it && typeof it.str === "string") ? it.str : "")
                .join(" ")
                .replace(/\s+/g, " ")
                .trim();
            pageTexts.push(pageText);
            totalChars += pageText.length;
            try { page.cleanup(); } catch { /* ignore */ }
            if (totalChars > MAX_CHARS) {
                truncated = true;
                break;
            }
        }
    } finally {
        try { pdfDoc.destroy(); } catch { /* ignore */ }
    }

    const rawText = pageTexts.join("\n\n");

    // ---- Pas 6: detecció de PDF escanejat ----
    // Heurística: <10 caràcters per pàgina en mitjana, amb un mínim absolut de 100.
    const minExpected = Math.max(100, totalPages * 10);
    if (rawText.length < minExpected) {
        throw Object.assign(
            new Error("PDF sembla escanejat (sense capa de text). OCR no suportat encara."),
            { code: "SCANNED", pageCount: totalPages, extractedChars: rawText.length }
        );
    }

    // Marques de pàgina: permeten que el resum citi «(p. N)» i enllaçar-hi.
    let text = pageTexts.map((t, i) => `[Pàgina ${i + 1}]\n${t}`).join("\n\n");
    if (truncated) {
        text += `\n\n[... Text truncated: només s'han extret les primeres ${pageTexts.length} de ${totalPages} pàgines ...]`;
    }

    return {
        title,
        text,
        pageCount: totalPages,
        metadata: {
            extractedPages: pageTexts.length,
            totalChars,
            truncated,
        }
    };
}

// Export Node (tests unitaris). Ignorat al navegador.
if (typeof module !== "undefined" && module.exports) {
    module.exports = { isPdfUrl, looksLikePdfByHead, extractPdfText, _resetWorkerInit: () => { _pdfjsPromise = null; },
        _setPdfjsImporter: (fn) => { _importPdfjs = fn; } };
}
