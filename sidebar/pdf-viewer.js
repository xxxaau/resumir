(function () {
    "use strict";

    const container = document.getElementById("canvas-container");
    const pageWrapper = document.getElementById("page-wrapper");
    const canvas = document.getElementById("pdf-canvas");
    const textLayerDiv = document.getElementById("text-layer");
    const ctx = canvas.getContext("2d");
    const pageInput = document.getElementById("pageInput");
    const totalPagesEl = document.getElementById("totalPages");
    const prevBtn = document.getElementById("prevBtn");
    const nextBtn = document.getElementById("nextBtn");
    const zoomOutBtn = document.getElementById("zoomOutBtn");
    const zoomInBtn = document.getElementById("zoomInBtn");
    const zoomLabel = document.getElementById("zoomLabel");
    const closeBtn = document.getElementById("closeBtn");
    const errorDiv = document.getElementById("error");
    const loadingDiv = document.getElementById("loading");
    const footerDiv = document.getElementById("footer");

    let pdfDoc = null;
    let pageNum = 1;
    // Zoom de l'usuari: 1 = pàgina sencera visible (ajust a pàgina).
    let zoom = 1.0;
    let sessionKey = null;
    let currentTextTask = null;
    let pdfjs = null;

    // pdf.js 6 és un mòdul ES: es carrega amb import() (també el deixa a globalThis.pdfjsLib).
    // Especificador literal relatiu a sidebar/ (AMO avisa dels import() que no són literals).
    async function loadPdfjs() {
        if (globalThis.pdfjsLib) return globalThis.pdfjsLib;
        try {
            return await import("../vendor/pdf.min.mjs");
        } catch (e) {
            console.error("[pdf-viewer] no s'ha pogut carregar pdf.js:", e);
            return null;
        }
    }

    function showError(msg) {
        loadingDiv.style.display = "none";
        container.style.display = "none";
        footerDiv.style.display = "none";
        errorDiv.style.display = "flex";
        errorDiv.textContent = msg;
    }

    function base64ToUint8Array(b64) {
        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    }

    function updateZoomLabel() {
        zoomLabel.textContent = Math.round(zoom * 100) + "%";
    }

    async function renderPage(num) {
        if (!pdfDoc) return;
        // Cancel·la la capa de text en vol del render anterior (zoom/navegació/resize
        // criden renderPage repetidament; sense cancel·lar s'acumularien spans obsolets).
        if (currentTextTask) {
            try { currentTextTask.cancel(); } catch { /* ignore */ }
            currentTextTask = null;
        }
        try {
            const page = await pdfDoc.getPage(num);
            const baseViewport = page.getViewport({ scale: 1 });

            const containerRect = container.getBoundingClientRect();
            const finalScale = computePdfScale(
                baseViewport.width, baseViewport.height,
                containerRect.width - 32, containerRect.height - 32,
                zoom
            );

            const finalViewport = page.getViewport({ scale: finalScale });
            const dpr = window.devicePixelRatio || 1;
            canvas.width = finalViewport.width * dpr;
            canvas.height = finalViewport.height * dpr;
            canvas.style.width = finalViewport.width + "px";
            canvas.style.height = finalViewport.height + "px";

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            const renderCtx = {
                canvasContext: ctx,
                viewport: finalViewport,
            };
            await page.render(renderCtx).promise;

            // Capa de text seleccionable sobre el canvas. Usa SEMPRE la mida CSS
            // (finalViewport, sense dpr): pdf.js posiciona els spans amb --scale-factor.
            pageWrapper.style.width = finalViewport.width + "px";
            pageWrapper.style.height = finalViewport.height + "px";
            textLayerDiv.replaceChildren();
            // pdf.js 6 dimensiona la capa i els spans amb --total-scale-factor (= --scale-factor ×
            // --user-unit, al CSS): sense --user-unit, les pàgines amb UserUnit ≠ 1 es desalineen.
            pageWrapper.style.setProperty("--scale-factor", finalViewport.scale);
            pageWrapper.style.setProperty("--user-unit", finalViewport.userUnit || 1);
            try {
                const textContentSource = await page.getTextContent();
                currentTextTask = new pdfjs.TextLayer({
                    textContentSource,
                    container: textLayerDiv,
                    viewport: finalViewport,
                });
                await currentTextTask.render();
            } catch (textErr) {
                // AbortException de cancel() és esperat en re-renders ràpids; la resta es loga.
                if (textErr?.name !== "AbortException") {
                    console.error("[pdf-viewer] text layer error:", textErr);
                }
            }

            pageNum = num;
            pageInput.value = num;
            prevBtn.disabled = num <= 1;
            nextBtn.disabled = num >= pdfDoc.numPages;
        } catch (e) {
            console.error("[pdf-viewer] render error:", e);
        }
    }

    async function init() {
        const params = new URLSearchParams(window.location.search);
        sessionKey = params.get("key");
        // Nom del fitxer: al títol de la pàgina i de la capçalera (no un «PDF» genèric)
        const fileName = params.get("name");
        if (fileName) {
            document.getElementById("doc-title").textContent = fileName;
            document.title = fileName + " — Visor PDF";
        }
        if (!sessionKey) {
            showError("Falta el paràmetre 'key' a la URL.");
            return;
        }

        try {
            const storage = ext && ext.storage && ext.storage.session
                ? ext.storage.session
                : (chrome && chrome.storage && chrome.storage.session ? chrome.storage.session : null);
            if (!storage) {
                showError("storage.session no disponible en aquest navegador.");
                return;
            }

            const data = await storage.get(sessionKey);
            const base64 = data && data[sessionKey];
            if (!base64) {
                showError("No s'ha trobat el PDF a la sessió. Potser ha expirat o el visor s'ha obert incorrectament.");
                return;
            }

            const buffer = base64ToUint8Array(base64);

            const runtime = (typeof ext !== "undefined" && ext && ext.runtime) || chrome.runtime;
            pdfjs = await loadPdfjs();
            if (!pdfjs) {
                showError("pdf.js no carregat.");
                return;
            }
            if (runtime && runtime.getURL) {
                pdfjs.GlobalWorkerOptions.workerSrc = runtime.getURL("vendor/pdf.worker.min.mjs");
            }

            const loadingTask = pdfjs.getDocument({
                data: buffer,
                disableFontFace: true,
                // Sense WebAssembly (la CSP no té 'wasm-unsafe-eval'): les imatges JBIG2/CCITT i
                // JPX es decodifiquen amb els fitxers JS de vendor/wasm/ (la barra final cal).
                useWasm: false,
                wasmUrl: runtime && runtime.getURL ? runtime.getURL("vendor/wasm/") : undefined,
                useSystemFonts: false,
                verbosity: 0,
            });

            pdfDoc = await loadingTask.promise;
            totalPagesEl.textContent = pdfDoc.numPages;

            loadingDiv.style.display = "none";
            container.style.display = "flex";
            footerDiv.style.display = "flex";

            await renderPage(1);
            // El focus entra al títol del document (no queda a <body>)
            const docTitle = document.getElementById("doc-title");
            if (docTitle && typeof docTitle.focus === "function") docTitle.focus();
        } catch (e) {
            console.error("[pdf-viewer] init error:", e);
            const msg = e?.name === "PasswordException"
                ? "PDF protegit amb contrasenya."
                : "Error carregant el PDF: " + (e?.message || e);
            showError(msg);
        }
    }

    function cleanup() {
        if (currentTextTask) {
            try { currentTextTask.cancel(); } catch { /* ignore */ }
            currentTextTask = null;
        }
        if (sessionKey) {
            try {
                const storage = (ext && ext.storage && ext.storage.session)
                    ? ext.storage.session
                    : (chrome && chrome.storage && chrome.storage.session ? chrome.storage.session : null);
                if (storage) storage.remove(sessionKey).catch(() => {});
            } catch { /* ignore */ }
            sessionKey = null;
        }
        if (pdfDoc) {
            try { pdfDoc.destroy(); } catch { /* ignore */ }
            pdfDoc = null;
        }
    }

    pageInput.addEventListener("change", () => {
        const num = parseInt(pageInput.value, 10);
        if (num >= 1 && num <= pdfDoc.numPages) renderPage(num);
        else pageInput.value = pageNum;
    });

    prevBtn.addEventListener("click", () => {
        if (pageNum > 1) renderPage(pageNum - 1);
    });

    nextBtn.addEventListener("click", () => {
        if (pageNum < pdfDoc.numPages) renderPage(pageNum + 1);
    });

    zoomOutBtn.addEventListener("click", () => {
        zoom = Math.max(0.25, zoom - 0.25);
        updateZoomLabel();
        renderPage(pageNum);
    });

    zoomInBtn.addEventListener("click", () => {
        zoom = Math.min(4.0, zoom + 0.25);
        updateZoomLabel();
        renderPage(pageNum);
    });

    closeBtn.addEventListener("click", () => {
        cleanup();
        window.close();
    });

    // Només es neteja en tancar amb el botó: recarregar la pestanya necessita el PDF encara.
    // (storage.session s'esborra sol en tancar el navegador.)
    window.addEventListener("beforeunload", () => {
        if (currentTextTask) { try { currentTextTask.cancel(); } catch { /* ignore */ } }
    });

    window.addEventListener("resize", () => {
        if (pdfDoc) renderPage(pageNum);
    });

    document.addEventListener("keydown", (e) => {
        // Esc no tanca la pestanya: només ho fa el botó «Tancar» (una pulsació accidental
        // perdia el document). Les fletxes dins el camp de pàgina mouen el cursor.
        if (e.target === pageInput) return;
        if (!pdfDoc) return;  // PDF encara no carregat (o ha fallat): no hi ha pàgines on navegar
        if (e.key === "ArrowLeft" && pageNum > 1) renderPage(pageNum - 1);
        if (e.key === "ArrowRight" && pageNum < pdfDoc.numPages) renderPage(pageNum + 1);
    });

    init();
})();
