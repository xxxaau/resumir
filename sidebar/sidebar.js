/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// storage.session té ~10 MB a Chrome i el base64 n'infla el contingut un 33 %:
// per sobre d'aquesta mida el visor no hi cap i no val la pena ni codificar-lo.
const MAX_PDF_VIEWER_BYTES = 7 * 1024 * 1024;

function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    // Per blocs: String.fromCharCode amb tots els bytes de cop desborda la pila,
    // i concatenar d'un en un fa còpies de tot el text acumulat.
    const CHUNK = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i += CHUNK) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
}

document.addEventListener("DOMContentLoaded", () => {
    const contentDiv = document.getElementById("content");
    const errorDiv = document.getElementById("error");
    const summarizeBtn = document.getElementById("summarizeBtn");
    const copyBtn = document.getElementById("copyBtn");
    const settingsBtn = document.getElementById("settingsBtn");
    const obsidianBtn = document.getElementById("obsidianBtn");
    const bionicBtn = document.getElementById("bionicBtn");
    const deepDiveBtn = document.getElementById("deepDiveBtn");
    const scienceBtn = document.getElementById("scienceBtn");
    const explainSimpleBtn = document.getElementById("explainSimpleBtn");
    const historyBtn = document.getElementById("historyBtn");
    const sourceTextBtn = document.getElementById("sourceTextBtn");
    const selectPdfBtn = document.getElementById("selectPdfBtn");
    const pdfFileInput = document.getElementById("pdfFileInput");
    const modelSelect = document.getElementById("model-select");

    let isGenerating = false;
    let abortController = null;
    let currentMetadata = { title: "", url: "", summary: "", fromCache: false, type: "summary" };
    let currentSourceText = "";
    // Text font carregat sota demanda (resums servits de memòria cau): no es
    // re-extrau la pàgina fins que l'usuari prem «Veure el text enviat».
    let lazySourceLoader = null;
    let lazySourcePromise = null;
    let contentPreload = null;
    let isBionicEnabled = false;
    let globalConfigCache = {};
    // Models que acaben de donar 429 (es salten de primeres durant uns minuts)
    const exhaustedModels = new Map();
    const modelNotice = document.getElementById("model-notice");
    function showModelNotice(message) {
        if (!modelNotice) return;
        modelNotice.textContent = message || "";
        modelNotice.classList.toggle("hidden", !message);
    }

    function showPageTitleStrip(title, url) {
        const strip = document.getElementById("page-title-strip");
        const link  = document.getElementById("page-title-link");
        if (!strip || !link) return;
        link.textContent = title || url;
        // Sense URL http(s) real (PDF local, selecció antiga): text pla, no
        // un href="#" que obria una còpia de la barra lateral en una pestanya.
        const href = getSourceHttpUrl(url);
        if (href) link.href = href; else link.removeAttribute("href");
        strip.classList.remove("hidden");
    }

    function updateSourceBtn() {
        if (sourceTextBtn) sourceTextBtn.disabled = !(currentSourceText || lazySourceLoader);
    }

    function setSourceText(text) {
        currentSourceText = text || "";
        lazySourceLoader = null;
        lazySourcePromise = null;
        updateSourceBtn();
    }

    function setLazySourceText(loader) {
        currentSourceText = "";
        lazySourceLoader = typeof loader === "function" ? loader : null;
        lazySourcePromise = null;
        updateSourceBtn();
    }

    // Resol el text font, extraient-lo només si cal (i un sol cop encara que
    // l'usuari cliqui diverses vegades mentre carrega).
    function ensureSourceText() {
        if (currentSourceText) return Promise.resolve(currentSourceText);
        if (!lazySourcePromise && lazySourceLoader) {
            const loader = lazySourceLoader;
            lazySourceLoader = null;
            lazySourcePromise = Promise.resolve()
                .then(loader)
                .then(t => { currentSourceText = t || ""; return currentSourceText; })
                .catch(() => "")
                .finally(() => { lazySourcePromise = null; updateSourceBtn(); });
        }
        return lazySourcePromise || Promise.resolve("");
    }

    // L'Historial (history.js) mostra entrades de memòria cau directament al
    // #content. Han de passar a ser el «resum actual» perquè Copiar, Obsidian i
    // Biònica exportin/re-renderitzin EL QUE ES VEU, no el resum anterior.
    window.onHistoryEntryLoaded = (entry) => {
        currentMetadata.title = entry.title || "";
        currentMetadata.url = entry.url || "";
        currentMetadata.summary = entry.summary;
        currentMetadata.fromCache = true;
        currentMetadata.type = entry.type;
        setGeneratingState(false, true);
        updateTypeTabs(currentMetadata.url);
        updateStaleBanner();
        updateRegenerateHints();
    };

    // El mode historial amaga la barra d'eines i ancora la barra de tornar a dalt;
    // el títol de la pàgina s'ancora just a sota amb l'alçada real d'ambdues.
    const backBarEl = document.getElementById("history-back-bar");
    if (backBarEl && typeof ResizeObserver !== "undefined") {
        new ResizeObserver(() => {
            document.documentElement.style.setProperty("--backbar-height", backBarEl.offsetHeight + "px");
        }).observe(backBarEl);
    }

    // La barra d'eines és fixa i pot baixar de línia: el títol de la pàgina,
    // també fix, s'ancora just a sota amb la seva alçada real.
    const toolbarEl = document.querySelector(".toolbar");
    if (toolbarEl && typeof ResizeObserver !== "undefined") {
        new ResizeObserver(() => {
            document.documentElement.style.setProperty("--toolbar-height", toolbarEl.offsetHeight + "px");
        }).observe(toolbarEl);
    }

    // --- Context object for summary.js ---
    const ctx = {
        contentDiv,
        errorDiv,
        modelSelect,
        currentMetadata,
        exhaustedModels,
        showModelNotice,
        getSourceText: () => currentSourceText,
        setSourceText,
        setLazySourceText,
        getContentPreload: () => contentPreload,
        // Preload d'un sol ús (contingut de pàgina en carregar el sidebar, o
        // un PDF local seleccionat): un cop consumit a startSummary s'ha de
        // netejar, si no un PDF local queda "enganxat" i contamina qualsevol
        // resum posterior d'una altra pestanya.
        clearContentPreload: () => { contentPreload = null; },
        isBionicEnabled: () => isBionicEnabled,
        getGlobalConfig: () => globalConfigCache,
        onPageIdentified: (title, url) => showPageTitleStrip(title, url),
        // Cridat per startSummary síncronament, abans del primer await, just
        // després de crear l'AbortController — perquè "atura" funcioni durant
        // tota l'streaming i no només un cop ja ha acabat (startSummary no
        // resol la seva promesa fins al final de la generació).
        setAbortController: (ctrl) => { abortController = ctrl; }
    };

    // Bound summary starter (partially applied with ctx)
    // genSeq: cada generació té el seu número; un .then/.finally d'una generació ja
    // aturada (que resol tard, p. ex. esperant getPageContent) no pot trepitjar l'estat
    // de la nova (abortController, isGenerating).
    let genSeq = 0;
    function abortCurrentGeneration() {
        if (abortController) abortController.abort();
        abortController = null;
        isGenerating = false;
        genSeq++;
        setGeneratingState(false, !!currentMetadata.summary);
    }
    const doSummary = (overrideText, isDeepDive, isScience, isUserInitiated, isConceptMap, isSimple, isAnki) => {
        if (isGenerating && abortController) {
            abortCurrentGeneration();
            return;
        }
        const gen = ++genSeq;
        isGenerating = true;
        startSummary(ctx, overrideText, isDeepDive, isScience, isUserInitiated, isConceptMap, isSimple, isAnki).then(ctrl => {
            if (gen === genSeq) abortController = ctrl;
        }).finally(() => {
            if (gen !== genSeq) return;
            isGenerating = false;
            abortController = null;
            if (currentMetadata.url) updateTypeTabs(currentMetadata.url);
            updateStaleBanner();
            updateRegenerateHints();
        });
    };

    // --- Configuration Initialization & Migration ---

    const CONFIG_KEYS = ["enableMarkdown", "enableObsidian", "enableBionic", "enableDeepdive", "enableScience", "enableResum", "enableConceptMap", "enableSimple", "enablePdf", "enableAnki", "ankiVault", "ankiPath", "ankiPrompt", "ankiPacket", "ankiLang", "extensionOrder", "markdownTemplate", "obsidianVault", "obsidianPath", "obsidianTemplate", "bionicFont", "bionicWeight", "bionicFontSize", "bionicLineHeight", "bionicFixation"];

    ext.storage.sync
      .get(CONFIG_KEYS)
      .then(config => {
          globalConfigCache = config;
          applyExtensionVisibility(config);
          applyExtensionOrder(config.extensionOrder || DEFAULT_EXTENSION_ORDER);
          resetUI(false, config);
      })
      .catch(e => console.error("Error loading initial visibility config:", e));

    ext.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.apiKey && changes.apiKey.newValue !== changes.apiKey.oldValue) {
            window.location.reload();
        }
        if (area === 'sync') {
            if (changes.modelName) {
                const newModel = changes.modelName.newValue;
                if (globalConfigCache) {
                    globalConfigCache.modelName = newModel;
                }
                if (modelSelect && newModel && modelSelect.value !== newModel) {
                    if (Array.from(modelSelect.options).some(o => o.value === newModel)) {
                        modelSelect.value = newModel;
                    } else {
                        loadModels(null, newModel);
                    }
                }
            }
            // Recarregar el select si els favorits canvien des de settings
            if (changes.favoriteModels) {
                const currentVal = modelSelect.value;
                loadModels(null, currentVal);
            }
            const configChanged = CONFIG_KEYS.some(key => changes[key]);
            if (configChanged) {
                ext.storage.sync.get(CONFIG_KEYS).then(config => {
                    globalConfigCache = config;
                    applyExtensionVisibility(config);
                    if (config.extensionOrder) {
                        applyExtensionOrder(config.extensionOrder);
                    }
                    if (changes.bionicFont || changes.bionicWeight || changes.bionicFontSize || changes.bionicLineHeight || changes.bionicFixation) {
                        // Només reaplica si l'usuari ja té la biònica activa: tocar
                        // els paràmetres a Configuració no l'ha d'activar ni
                        // reescriure el contingut en pantalla.
                        if (isBionicEnabled) applyBionicToContent(config);
                    }
                });
            }
        }
    });

    // --- Button Event Listeners ---

    summarizeBtn.addEventListener("click", () => {
        checkPromptUpdate("resum", "systemPromptUpdateAvailable", () => {
            doSummary(null, false, false, true);
        });
    });

    // --- Selector de PDF local ---
    // Flux: l'usuari selecciona un PDF, l'extreim amb pdf.js, l'obrim en una
    // pestanya nova (blob URL) i disparem el resum. contentPreload conte el
    // text ja extret, indexat per la URL blob de la nova pestanya, de manera
    // que el pipeline normal el consumeix sense haver de re-fetch-ar.
    if (selectPdfBtn && pdfFileInput) {
        // Pulsa el bot\u00f3 quan apareix l'error PDF-016 a l'errorDiv per fer-lo descobrible.
        if (errorDiv && typeof MutationObserver !== "undefined") {
            const obs = new MutationObserver(() => {
                if (errorDiv.textContent && errorDiv.textContent.includes("PDF-016")) {
                    selectPdfBtn.classList.add("pulse");
                    setTimeout(() => selectPdfBtn.classList.remove("pulse"), 4000);
                }
            });
            obs.observe(errorDiv, { childList: true, characterData: true, subtree: true });
        }
        selectPdfBtn.addEventListener("click", () => {
            if (isGenerating) return;
            pdfFileInput.click();
        });
        pdfFileInput.addEventListener("change", async (e) => {
            const file = e.target.files && e.target.files[0];
            // Reset perqu\u00e8 re-seleccionar el mateix fitxer torni a disparar change.
            e.target.value = "";
            if (!file) return;
            if (isGenerating) return;
            // L'extracció pot trigar segons: es mostra l'estat de càrrega i es
            // bloquegen els botons (abans semblava penjat i es podia triar un altre
            // fitxer mentrestant; el títol ja canviava abans d'haver llegit res).
            const pdfBusyIds = ["summarizeBtn", "deepDiveBtn", "scienceBtn", "conceptMapBtn", "explainSimpleBtn", "selectPdfBtn", "ankiBtn"];
            const wasDisabled = new Map();
            const setPdfReading = (reading) => {
                const loading = document.getElementById("loading");
                if (reading) {
                    for (const id of pdfBusyIds) {
                        const b = document.getElementById(id);
                        if (b) { wasDisabled.set(id, b.disabled); b.disabled = true; }
                    }
                    if (loading) loading.classList.remove("hidden");
                    setLoadingStage("Llegint el PDF…");
                    announceStatus("Llegint el PDF…");
                } else {
                    for (const [id, was] of wasDisabled) {
                        const b = document.getElementById(id);
                        if (b) b.disabled = was;
                    }
                    wasDisabled.clear();
                    if (loading) loading.classList.add("hidden");
                    setLoadingStage("");
                }
            };
            setPdfReading(true);
            try {
                const buffer = await file.arrayBuffer();
                // Clonar el buffer abans de passar-lo a extractPdfText: pdf.js el pot
                // transferir al worker (via postMessage) i detachar l'original.
                const viewerFits = file.size <= MAX_PDF_VIEWER_BYTES;
                const viewerBuffer = viewerFits ? buffer.slice(0) : null;
                if (typeof extractPdfText !== "function") {
                    throw new Error("pdf-extract no carregat (vendor/pdf.min.js)");
                }
                const pdfResult = await extractPdfText(buffer);
                // Només ara (extracció feta) canvia el títol: abans mostrava el
                // fitxer nou sobre el resum antic, i si fallava s'hi quedava.
                // Clau amb mida i data: dos «document.pdf» diferents no es trepitgen.
                const tabUrl = `pdf-local:${file.name}:${file.size}:${file.lastModified}`;
                showPageTitleStrip(file.name, tabUrl);
                // Obre el PDF en una pestanya per consultar-lo via visor personalitzat.
                // Usem storage.session (compartit entre pàgines d'extensió) per passar
                // el buffer, ja que blob: URLs no funcionen al visor nadiu de Firefox.
                let viewerKey = viewerFits ? `pdfViewer:${Date.now()}` : null;
                if (viewerKey) {
                    try {
                        const b64 = arrayBufferToBase64(viewerBuffer);
                        // El visor ja no neteja en tancar-se per Ctrl+W/la X (recarregar ha de poder
                        // reobrir-lo): els PDF de visors anteriors s'esborren aquí perquè no
                        // s'acumulin i esgotin la quota de storage.session (~10 MB a Chrome).
                        try {
                            const all = await ext.storage.session.get(null);
                            const stale = Object.keys(all || {}).filter(k => k.startsWith("pdfViewer:"));
                            if (stale.length) await ext.storage.session.remove(stale);
                        } catch { /* sense neteja: es desa igualment */ }
                        await ext.storage.session.set({ [viewerKey]: b64 });
                    } catch (sessionErr) {
                        console.warn("[PDF picker] storage.session.set failed, skipping viewer:", sessionErr);
                        // Si storage.session no pot desar-lo (límit de mida), simplement no
                        // obrim el visor. El resum es genera igualment.
                        viewerKey = null;
                    }
                }
                if (viewerKey) {
                    ext.tabs.create({
                        url: ext.runtime.getURL(`sidebar/pdf-viewer.html?key=${encodeURIComponent(viewerKey)}&name=${encodeURIComponent(file.name)}`),
                        active: false // no robar el focus de la barra lateral abans que acabi el resum
                    });
                }
                const pageData = {
                    title: pdfResult.title || file.name,
                    text: pdfResult.text,
                    url: tabUrl,
                    truncated: pdfResult.metadata?.truncated === true,
                };
                // Injecta el contingut al pipeline normal de resum.
                // summary.js comprovara si el URL comenca per "pdf-local:" i usara
                // el preload directament (sense necessitat que coincideixi amb la pestanya activa).
                contentPreload = Promise.resolve(pageData);
                setPdfReading(false);
                doSummary(null, false, false, true);
            } catch (err) {
                setPdfReading(false);
                console.error("[PDF picker] error:", err);
                const msg = pdfErrorMessage(err, "Error obrint PDF");
                if (errorDiv) setErrorMessage(errorDiv, msg);
            }
        });
    }

    // Open links in content area in a new browser tab (extension sidebar context)
    contentDiv.addEventListener("click", (e) => {
        const anchor = e.target.closest("a[href]");
        // Les marques [m:ss] les gestiona el seu propi handler (mou el vídeo d'aquesta pestanya)
        if (anchor && !anchor.hasAttribute("data-yt-time")) {
            e.preventDefault();
            try {
                const parsed = new URL(anchor.href);
                if (["http:", "https:"].includes(parsed.protocol)) ext.tabs.create({ url: anchor.href });
            } catch { /* invalid URL — ignore */ }
        }
    });

    // Copiar i Obsidian exporten EL QUE ES LLEGEIX: les targetes d'Anki van com a «Pregunta::Resposta»,
    // no com el JSON cru que desa el resum.
    function exportableMetadata() {
        if (currentMetadata.type !== "anki") return currentMetadata;
        let text = currentMetadata.summary;
        try { text = buildAnkiExport(parseAnkiCards(currentMetadata.summary)) || text; } catch { /* JSON malformat: es deixa tal qual */ }
        return { ...currentMetadata, summary: text };
    }

    copyBtn.addEventListener("click", async () => {
        if (!currentMetadata.summary) return;
        try {
            const template = globalConfigCache.markdownTemplate || DEFAULT_MARKDOWN_TEMPLATE;
            const markdown = formatMarkdownContent(template, exportableMetadata());
            await navigator.clipboard.writeText(markdown);
            
            const originalChild = copyBtn.firstElementChild.cloneNode(true);
            copyBtn.replaceChildren(getIcon(CHECK_ICON_STR));
            setTimeout(() => { copyBtn.replaceChildren(originalChild); }, 1500);
        } catch (err) {
            console.error("Error copiant:", err);
            errorDiv.textContent = "Error copiant al porta-retalls.";
            errorDiv.classList.remove("hidden");
        }
    });

    obsidianBtn.addEventListener("click", async () => {
        if (!currentMetadata.summary) return;
        try {
            const vault = globalConfigCache.obsidianVault || "Obsidian";
            const pathTemplate = globalConfigCache.obsidianPath || DEFAULT_OBSIDIAN_PATH;
            const contentTemplate = globalConfigCache.obsidianTemplate || "- [{{title}}]({{url}})\n\t- {{summary_executive}}";

            const filePath = parseObsidianPath(pathTemplate);
            const content = formatObsidianContent(contentTemplate, exportableMetadata());
            const uri = `obsidian://new?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(filePath)}&content=${encodeURIComponent(content.trim())}&append=true`;

            try {
                const tab = await ext.tabs.create({ url: uri, active: false });
                setTimeout(() => ext.tabs.remove(tab.id).catch(() => {}), 5000);
                // Feedback d'èxit (✓) NOMÉS si la pestanya s'ha obert bé. Abans es
                // mostrava sempre, també quan el protocol fallava (✓ enganyós).
                const originalChild = obsidianBtn.firstElementChild.cloneNode(true);
                obsidianBtn.replaceChildren(getIcon(CHECK_ICON_STR));
                setTimeout(() => obsidianBtn.replaceChildren(originalChild), 1500);
            } catch (err) {
                console.error("Obsidian protocol failed:", err);
                errorDiv.textContent = "Error obrint Obsidian: " + err.message;
                errorDiv.classList.remove("hidden");
            }

        } catch (e) {
            console.error("Error Obsidian:", e);
            errorDiv.textContent = "Error: " + e.message;
            errorDiv.classList.remove("hidden");
        }
    });

    // En tornar a pintar el resum (biònica activada/desactivada) es perden els enllaços: es refan.
    function relinkContent() {
        if (!currentMetadata.summary || !isProseType(currentMetadata.type)) return;
        if (typeof linkQuotes === "function") linkQuotes(contentDiv, currentMetadata.url);
        if (typeof linkYoutubeTimes === "function") linkYoutubeTimes(contentDiv, currentMetadata.url);
        if (typeof linkPdfPages === "function") linkPdfPages(contentDiv, currentMetadata.url);
    }

    function applyBionicToContent(config) {
        const cfg = config || globalConfigCache;
        // applyBionicStyles (summary.js) és l'únic punt que estila #content en
        // mode biònic — hi ancora la mida en px sobre --content-base-size.
        applyBionicStyles(contentDiv, true, cfg);
        const fixation = (cfg.bionicFixation || DEFAULT_BIONIC.fixation) / 100;
        if (currentMetadata.summary && isProseType(currentMetadata.type)) {
            contentDiv.replaceChildren(formatTextToFragment(currentMetadata.summary, true, fixation));
            relinkContent();
        }
    }

    // Estat del botó: l'etiqueta accessible és fixa (aria-pressed diu si és activat); el títol
    // (el que surt en passar-hi el ratolí) diu en clar l'estat i què passarà en prémer-lo.
    function setBionicButton(on) {
        bionicBtn.classList.toggle("active", on);
        bionicBtn.setAttribute("aria-pressed", on ? "true" : "false");
        bionicBtn.title = on ? "Lectura biònica: activada (clica per desactivar-la)" : "Lectura biònica: desactivada (clica per activar-la)";
    }

    bionicBtn.addEventListener("click", async () => {
        isBionicEnabled = !isBionicEnabled;
        ext.storage.local.set({ isBionicActive: isBionicEnabled });
        if (isBionicEnabled) {
            setBionicButton(true);
            applyBionicToContent();
        } else {
            setBionicButton(false);
            applyBionicStyles(contentDiv, false);
            if (currentMetadata.summary && isProseType(currentMetadata.type)) {
               contentDiv.replaceChildren(formatTextToFragment(currentMetadata.summary, false));
               relinkContent();
            }
        }
    });

    // --- Prompt Update Notification ---
    const promptUpdateBanner = document.getElementById("prompt-update-notification");
    const promptUpdateText = document.getElementById("prompt-update-text");
    const promptUpdateLink = document.getElementById("prompt-update-link");
    const promptUpdateDismiss = document.getElementById("prompt-update-dismiss");

    // Flag d'avís de prompt → pestanya de configuració d'aquell prompt
    const PROMPT_UPDATE_TABS = {
        systemPromptUpdateAvailable: "resum",
        ankiPromptUpdateAvailable: "anki",
        deepDivePromptUpdateAvailable: "deepdive",
        sciencePromptUpdateAvailable: "science",
        conceptMapPromptUpdateAvailable: "conceptmap",
        simplePromptUpdateAvailable: "simple",
    };

    let _currentUpdateKey = null;
    let _currentCallback = null;

    function showPromptUpdateBanner(type, updateKey, callback) {
        if (!promptUpdateBanner || !promptUpdateText || !promptUpdateLink) return;
        _currentUpdateKey = updateKey;
        _currentCallback = callback;
        // «de» s'apostrofa davant de vocal: «d'aprofundiment», «d'explicació»
        const preposition = /^[aeiouàèéíòóúh]/i.test(type) ? `d'${type}` : `de ${type}`;
        promptUpdateText.textContent = `Nova versió del prompt ${preposition} disponible. `;
        promptUpdateLink.onclick = (e) => {
            e.preventDefault();
            // NO esborrem el flag ni amaguem l'avís aquí: Configuració només
            // mostra el seu avís (mantenir o restaurar) si el flag és true, i
            // l'avís d'aquí és el que permet tornar i continuar (×).
            // Obre directament la pestanya del prompt afectat.
            openSettings({ tab: PROMPT_UPDATE_TABS[updateKey] });
        };
        promptUpdateBanner.classList.remove("hidden");
    }

    function dismissAndContinue() {
        if (!promptUpdateBanner) { if (_currentCallback) _currentCallback(); return; }
        promptUpdateBanner.classList.add("hidden");
        if (_currentUpdateKey) {
            ext.storage.sync.set({ [_currentUpdateKey]: false }).catch(() => {});
        }
        const cb = _currentCallback;
        _currentUpdateKey = null;
        _currentCallback = null;
        if (cb) cb();
    }

    function checkPromptUpdate(type, updateKey, callback) {
        if (!promptUpdateBanner) { callback(); return; }
        ext.storage.sync.get(updateKey).then(result => {
            if (result[updateKey]) {
                showPromptUpdateBanner(type, updateKey, callback);
            } else {
                callback();
            }
        }).catch(() => callback());
    }

    if (promptUpdateDismiss) {
        promptUpdateDismiss.addEventListener("click", dismissAndContinue);
    }
    // El × sol no deixava clar que és el que continua l'acció: botó amb text
    const promptUpdateContinue = document.getElementById("prompt-update-continue");
    if (promptUpdateContinue) promptUpdateContinue.addEventListener("click", dismissAndContinue);

    deepDiveBtn.addEventListener("click", () => {
        checkPromptUpdate("aprofundiment", "deepDivePromptUpdateAvailable", () => {
            doSummary(null, true, false, true);
        });
    });

    scienceBtn.addEventListener("click", () => {
        checkPromptUpdate("validació científica", "sciencePromptUpdateAvailable", () => {
            doSummary(null, false, true, true);
        });
    });

    const conceptMapBtn = document.getElementById("conceptMapBtn");
    if (conceptMapBtn) {
        conceptMapBtn.addEventListener("click", () => {
            checkPromptUpdate("mapa conceptual", "conceptMapPromptUpdateAvailable", () => {
                doSummary(null, false, false, true, true);
            });
        });
    }

    if (explainSimpleBtn) {
        explainSimpleBtn.addEventListener("click", () => {
            checkPromptUpdate("explicació planera", "simplePromptUpdateAvailable", () => {
                doSummary(null, false, false, true, false, true);
            });
        });
    }

    // Listener del botó Anki — inicia la generació de targetes
    const ankiBtn = document.getElementById("ankiBtn");
    if (ankiBtn) {
        ankiBtn.addEventListener("click", () => {
            checkPromptUpdate("targetes Anki", "ankiPromptUpdateAvailable", () => {
                doSummary(null, false, false, true, false, false, true);
            });
        });
    }

    if (historyBtn) historyBtn.addEventListener("click", () => {
        const historyPanel = document.getElementById("history-panel");
        if (historyPanel && !historyPanel.classList.contains("hidden")) {
            // Panel obert → tancar-lo
            closeHistoryPanel();
        } else {
            // Panel tancat → obrir-lo
            openHistoryPanel();
        }
    });
    if (sourceTextBtn) sourceTextBtn.addEventListener("click", async () => {
        const text = await ensureSourceText();
        if (!text) return;
        const sourcePanel = document.getElementById("source-panel");
        if (sourcePanel && !sourcePanel.classList.contains("hidden")) {
            // Panel obert → tancar-lo
            closeSourcePanel();
        } else {
            // Panel tancat → obrir-lo
            openSourcePanel(text);
        }
    });
    const historyBackBtn = document.getElementById("historyBackBtn");
    if (historyBackBtn) historyBackBtn.addEventListener("click", openHistoryPanel);

    // Pestanyes per tipus: els resums desats d'aquesta pàgina, sota el títol.
    // La pestanya activa és la que es veu ara; clicar-ne una altra la carrega.
    let typeTabsTimer = null;
    let typeTabsSeq = 0;
    function updateTypeTabs(url) {
        clearTimeout(typeTabsTimer);
        typeTabsTimer = setTimeout(async () => {
            const bar = document.getElementById("type-tabs");
            if (!bar) return;
            const seq = ++typeTabsSeq;
            const types = (!url || url.startsWith("seleccio:")) ? [] : await getAvailableTypes(url);
            if (seq !== typeTabsSeq) return;   // una consulta més nova ja ha pintat (o pintarà)
            bar.replaceChildren();
            bar.classList.toggle("hidden", types.length === 0);
            if (types.length === 0) return;
            const active = currentMetadata.url === url && currentMetadata.summary ? currentMetadata.type : null;
            const shown = CONTENT_TYPES.filter(ct => types.includes(ct.id));
            for (const ct of shown) {
                const tab = document.createElement("button");
                tab.type = "button";
                tab.className = "type-tab";
                tab.dataset.type = ct.id;
                // Grup de botons amb estat premut (no un tablist a mitges: no hi ha tabpanel)
                tab.setAttribute("aria-pressed", String(ct.id === active));
                if (typeof typeIconSvg === "function") tab.appendChild(typeIconSvg(ct.id));
                tab.append(ct.label);
                tab.addEventListener("click", async () => {
                    // Carregar una entrada trepitjaria currentMetadata mentre la
                    // generació en curs hi va afegint text (es desaria barrejat).
                    if (isGenerating) return;
                    const entry = await getSummaryCache(url, ct.id);
                    if (entry) await loadHistoryEntry(entry, { historyMode: false });
                    updateTypeTabs(url);
                });
                bar.appendChild(tab);
            }
        }, 150);
    }

    // Cites clicables: es busquen a la pàgina de la pestanya activa, es ressalten en groc i
    // s'hi desplaça la vista. Només si el resum és d'aquesta pàgina.
    contentDiv.addEventListener("click", async (e) => {
        const link = e.target.closest && e.target.closest("a.quote-jump");
        if (!link) return;
        e.preventDefault();
        try {
            const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
            if (!tab || !currentMetadata || tab.url !== currentMetadata.url) {
                showModelNotice("Aquest resum és d'una altra pàgina: obre-la per veure'n les cites.");
                return;
            }
            const res = await ext.scripting.executeScript({
                target: { tabId: tab.id },
                func: highlightQuoteInPage,
                args: [link.dataset.quote],
            });
            if (res && res[0] && res[0].result && res[0].result.found) { showModelNotice(""); return; }
            // Hacker News: el resum barreja l'article enllaçat i els comentaris. Si la cita no és als
            // comentaris (la pàgina), és de l'article: s'obre l'article amb un fragment de text
            // (#:~:text=…) i el navegador la ressalta i hi va tot sol.
            if (/^https?:\/\/news\.ycombinator\.com\/item/i.test(tab.url)) {
                const art = await ext.scripting.executeScript({
                    target: { tabId: tab.id },
                    func: () => { const a = document.querySelector(".titleline a"); return a ? a.href : null; },
                });
                const articleUrl = art && art[0] && art[0].result;
                // L'href ve de la pàgina: només s'obre si és http(s), com els enllaços del resum.
                if (articleUrl && /^https?:\/\//i.test(articleUrl) && !/ycombinator\.com/i.test(articleUrl)) {
                    await ext.tabs.create({ url: textFragmentUrl(articleUrl, link.dataset.quote) });
                    showModelNotice("Aquesta cita és de l'article enllaçat: s'ha obert en una pestanya nova.");
                    return;
                }
            }
            showModelNotice("No s'ha trobat aquesta cita a la pàgina (pot haver canviat o ser en una part que no és visible).");
        } catch (err) {
            console.warn("[cites] highlight failed:", err);
            showModelNotice("No s'ha pogut ressaltar la cita en aquesta pàgina.");
        }
    });

    // Marques de temps d'un resum de vídeo: porten el vídeo d'aquesta pestanya a
    // l'instant (sense recarregar-lo); si la pestanya activa és una altra, obren el vídeo.
    contentDiv.addEventListener("click", async (e) => {
        const link = e.target.closest && e.target.closest("a[data-yt-time]");
        if (!link) return;
        e.preventDefault();
        try {
            const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
            const same = tab && youtubeVideoId(tab.url) && youtubeVideoId(tab.url) === youtubeVideoId(link.href);
            if (same) {
                await ext.scripting.executeScript({
                    target: { tabId: tab.id },
                    world: "MAIN",
                    func: (secs) => { const v = document.querySelector("video"); if (v) { v.currentTime = secs; v.play && v.play(); } },
                    args: [Number(link.dataset.ytTime)],
                });
            } else {
                await ext.tabs.create({ url: link.href });
            }
        } catch (err) {
            console.warn("[YouTube] seek failed:", err);
            // Sense permís sobre la pàgina (Firefox) no es pot moure el vídeo: s'obre en una pestanya nova, i es diu
            showModelNotice("No s'ha pogut moure el vídeo d'aquesta pestanya; s'ha obert en una de nova.");
            ext.tabs.create({ url: link.href }).catch(() => {});
        }
    });

    // 0.6: sense clau d'API els generadors són «no disponibles» (aria-disabled, no
    // disabled: altres camins n'activen/desactiven l'estat) i el clic porta al camp
    // de la clau de l'onboarding en lloc de fallar amb un error.
    const GENERATOR_BUTTONS = ["summarizeBtn", "deepDiveBtn", "scienceBtn", "conceptMapBtn", "explainSimpleBtn", "ankiBtn", "selectPdfBtn"];
    let keyGateActive = false;
    function applyKeyGate(noKey) {
        keyGateActive = noKey;
        for (const id of GENERATOR_BUTTONS) {
            const b = document.getElementById(id);
            if (!b) continue;
            if (!b.dataset.keyGateLabel) b.dataset.keyGateLabel = b.getAttribute("title") || "";
            if (noKey) {
                b.setAttribute("aria-disabled", "true");
                b.title = `${b.dataset.keyGateLabel} — falta la clau d'API`;
            } else {
                b.removeAttribute("aria-disabled");
                b.title = b.dataset.keyGateLabel;
            }
        }
    }
    document.querySelector(".toolbar").addEventListener("click", (e) => {
        const b = e.target.closest && e.target.closest("button");
        if (!keyGateActive || !b || !GENERATOR_BUTTONS.includes(b.id)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const input = document.getElementById("apiKeyInput");
        if (input) input.focus();
    }, true);

    // El selector de model queda truncat al peu estret: el nom complet, a l'indicador.
    function syncModelTitle() {
        const o = modelSelect.selectedOptions && modelSelect.selectedOptions[0];
        modelSelect.title = o ? o.textContent : "";
    }
    modelSelect.addEventListener("change", syncModelTitle);
    if (typeof MutationObserver !== "undefined") {
        new MutationObserver(syncModelTitle).observe(modelSelect, { childList: true });
    }
    syncModelTitle();

    // 0.14: amb la còpia desada a la vista, tornar a clicar el mateix botó regenera.
    // Ho diu el títol del botó d'aquell tipus (la resta recuperen el seu).
    const TYPE_BUTTON = { summary: "summarizeBtn", deepdive: "deepDiveBtn", science: "scienceBtn",
        conceptmap: "conceptMapBtn", simple: "explainSimpleBtn", anki: "ankiBtn" };
    function updateRegenerateHints() {
        for (const [type, id] of Object.entries(TYPE_BUTTON)) {
            const b = document.getElementById(id);
            if (!b) continue;
            if (!b.dataset.defaultLabel) b.dataset.defaultLabel = b.getAttribute("title") || b.getAttribute("aria-label") || "";
            const regen = !!currentMetadata.summary && currentMetadata.fromCache && currentMetadata.type === type;
            const label = regen ? `Regenerar (ara es mostra la còpia desada) — ${b.dataset.defaultLabel}` : b.dataset.defaultLabel;
            b.title = label;
            b.setAttribute("aria-label", label);
        }
    }

    // La barra lateral és global per finestra: en canviar de pestanya el resum
    // visible pot ser d'una altra pàgina. Ho diem i oferim resumir l'actual.
    let lastActiveTab = null;
    function updateStaleBanner(tab) {
        if (tab) lastActiveTab = tab;
        const banner = document.getElementById("stale-banner");
        if (!banner) return;
        const shownUrl = (currentMetadata.url || "").replace(/^seleccio:/, "");
        const viewingHistory = !document.getElementById("history-back-bar")?.classList.contains("hidden");
        const stale = !!currentMetadata.summary && !viewingHistory && !shownUrl.startsWith("pdf-local:")
            && lastActiveTab && /^https?:/i.test(lastActiveTab.url || "") && lastActiveTab.url !== shownUrl;
        banner.classList.toggle("hidden", !stale);
        if (stale) {
            const txt = `Aquest resum és de «${currentMetadata.title || shownUrl}».`;
            const el = document.getElementById("stale-banner-text");
            if (el.textContent !== txt) el.textContent = txt;   // un text igual no es reanuncia al lector de pantalla
        }
    }
    const staleBtn = document.getElementById("stale-banner-btn");
    if (staleBtn) staleBtn.addEventListener("click", () => {
        document.getElementById("stale-banner").classList.add("hidden");
        summarizeBtn.click();
    });

    // Només Firefox: el contingut de la barra és una peça arrodonida sobre la targeta del navegador, i
    // les cantonades han de mostrar el color d'aquesta targeta (el del tema). No cal cap permís.
    async function syncFirefoxCard() {
        const api = typeof browser !== "undefined" ? browser : null;
        if (!api || !api.theme || !api.theme.getCurrent) return;
        if (document.documentElement.getAttribute("data-os") !== "mac") return;  // l'arrodoniment només és de macOS
        try {
            const win = await api.windows.getCurrent();
            const theme = await api.theme.getCurrent(win.id);
            const dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
            const color = firefoxCardColor((theme && theme.colors) || {}, dark);
            if (color) document.documentElement.style.setProperty("--ff-card", color);
            else document.documentElement.style.removeProperty("--ff-card");
        } catch {}
    }
    syncFirefoxCard();
    try {
        if (typeof browser !== "undefined" && browser.theme && browser.theme.onUpdated) browser.theme.onUpdated.addListener(syncFirefoxCard);
        if (window.matchMedia) window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncFirefoxCard);
    } catch {}

    // Estat en repòs: títol de la pestanya activa, botó de resumir i els resums
    // ja desats d'aquesta URL. La visibilitat real (només si el panell és buit)
    // la decideix el CSS; aquí només s'omple.
    async function updateIdleState(tab) {
        const idle = document.getElementById("idle-state");
        if (!idle) return;
        const url = tab && tab.url;
        const unsupported = document.getElementById("idle-unsupported");
        if (!url || !/^https?:/i.test(url)) {
            idle.hidden = true;
            if (unsupported) {
                unsupported.hidden = false;
                // La drecera es llegeix del navegador: l'usuari la pot haver canviat
                const hint = document.getElementById("idle-shortcut");
                try {
                    const cmds = ext.commands && ext.commands.getAll ? await ext.commands.getAll() : [];
                    const key = (cmds.find(c => c.name === "summarize-page") || {}).shortcut;
                    hint.textContent = key ? `Drecera: ${key}` : "";
                } catch { hint.textContent = ""; }
            }
            return;
        }
        if (unsupported) unsupported.hidden = true;
        document.getElementById("idle-title").textContent = tab.title || url;
        const savedBox = document.getElementById("idle-saved");
        savedBox.replaceChildren();
        let types = [];
        try { types = await getAvailableTypes(url); } catch {}
        if (types.length > 0) {
            const label = document.createElement("p");
            label.className = "idle-saved-label";
            label.textContent = "Ja tens aquí:";
            savedBox.appendChild(label);
            for (const ct of CONTENT_TYPES.filter(c => types.includes(c.id))) {
                const b = document.createElement("button");
                b.type = "button";
                b.className = "idle-saved-btn";
                b.textContent = ct.label;
                b.addEventListener("click", async () => {
                    const entry = await getSummaryCache(url, ct.id);
                    if (entry) loadHistoryEntry(entry, { historyMode: false });
                });
                savedBox.appendChild(b);
            }
        }
        idle.hidden = false;
    }
    const idleSummarize = document.getElementById("idle-summarize");
    if (idleSummarize) idleSummarize.addEventListener("click", () => summarizeBtn.click());

    ext.tabs.onActivated.addListener(async (activeInfo) => {
        try {
            const tab = await ext.tabs.get(activeInfo.tabId);
            updateTypeTabs(tab.url);
            updateIdleState(tab);
            updateStaleBanner(tab);
        } catch (e) {}
    });

    ext.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
        if ((changeInfo.url || changeInfo.title) && tab.active) {
            if (changeInfo.url) updateTypeTabs(tab.url);
            updateIdleState(tab);
            updateStaleBanner(tab);
        }
    });

    settingsBtn.addEventListener("click", () => {
        ext.runtime.openOptionsPage();
    });

    modelSelect.addEventListener("change", async (e) => {
        if (e.target.value === "__open_settings__") {
            // Revertir al model anterior i obrir configuració
            const saved = await ext.storage.sync.get({ modelName: DEFAULT_MODEL_ID });
            modelSelect.value = saved.modelName;
            openSettings({ tab: "general", focus: "checkModels" });
            return;
        }
        await ext.storage.sync.set({ modelName: e.target.value });
    });

    // --- Context Menu / Message Handling ---

    // Per tipus: un trigger de pàgina i un de selecció seguits són accions
    // diferents i no s'han de menjar l'un a l'altre.
    const lastTriggerTimes = new Map();

    // Els missatges i els canvis de storage arriben a totes les barres obertes.
    // Cada trigger porta la finestra d'origen i l'instant: descartem els d'una
    // altra finestra i els que ja han caducat (si open() va fallar).
    const TRIGGER_MAX_AGE_MS = 10000;
    let sidebarWindowIdPromise = null;
    const getSidebarWindowId = () => {
        if (!sidebarWindowIdPromise) {
            sidebarWindowIdPromise = (ext.windows && ext.windows.getCurrent)
                ? ext.windows.getCurrent().then(w => w && typeof w.id === "number" ? w.id : null).catch(() => null)
                : Promise.resolve(null);
        }
        return sidebarWindowIdPromise;
    };
    const acceptsTrigger = async (data) => {
        if (!data) return true;
        if (typeof data.ts === "number" && Date.now() - data.ts > TRIGGER_MAX_AGE_MS) return false;
        if (typeof data.windowId === "number") {
            const myId = await getSidebarWindowId();
            if (myId !== null && myId !== data.windowId) return false;
        }
        return true;
    };
    
    // Un trigger només es consumeix (s'esborra de l'storage) si és per a aquesta finestra o ja ha
    // caducat: si és d'una altra finestra, la seva barra (potser tancada ara i oberta més tard) l'ha de
    // poder recollir encara.
    const consumeTrigger = async (data) => {
        const ok = await acceptsTrigger(data);
        const stale = !!data && typeof data.ts === "number" && Date.now() - data.ts > TRIGGER_MAX_AGE_MS;
        if (ok || stale) await ext.storage.local.remove("pendingSummary");
        return ok;
    };

    const boundTrigger = (data) => {
        // Deduplicate triggers (prevent double summary if both message and storage events fire)
        const triggerType = data && data.type === "selection" ? "selection" : "page";
        const now = Date.now();
        if (now - (lastTriggerTimes.get(triggerType) || 0) < 500) return;
        lastTriggerTimes.set(triggerType, now);

        // La drecera i el menú contextual NO alternen (a diferència del botó, que atura):
        // una pulsació repetida de la drecera no ha d'aturar la generació en curs, i
        // la pàgina que ja es veu no es torna a generar (gastaria tokens per al mateix).
        if (data && data.type === "page") {
            if (isGenerating) return;
            const shown = currentMetadata.summary && currentMetadata.type === "summary"
                && lastActiveTab && currentMetadata.url === lastActiveTab.url;
            if (shown) return;
        } else if (isGenerating) {
            // Una selecció nova substitueix la generació en curs en lloc d'aturar-la i perdre's.
            abortCurrentGeneration();
        }

        handleTrigger((text, dd, sc, ui) => doSummary(text, dd, sc, ui), data);
    };

    ext.runtime.onMessage.addListener((message, sender) => {
        if (sender.id !== ext.runtime.id) return;
        if (message.action === "trigger_summary") {
            acceptsTrigger(message.data).then(ok => { if (ok) boundTrigger(message.data); });
        }
    });

    // Check for pending summary on load (context menu while sidebar was closed)
    ext.storage.local.get("pendingSummary").then(async data => {
        if (data.pendingSummary) {
            if (await consumeTrigger(data.pendingSummary)) boundTrigger(data.pendingSummary);
        }
    });

    function _handlePendingCacheLoad(value) {
        ext.storage.local.remove("pendingCacheLoad");
        let url = value;
        let type = "summary";
        if (typeof value === "string" && value.startsWith("{")) {
            try {
                const parsed = JSON.parse(value);
                if (parsed.url) { url = parsed.url; type = parsed.type || "summary"; }
            } catch {}
        }
        getSummaryCache(url, type).then(entry => {
            if (entry) loadHistoryEntry(entry);
        });
    }

    // Check for pending cache load on init (settings page wrote key while sidebar was closed)
    ext.storage.local.get("pendingCacheLoad").then(data => {
        if (data.pendingCacheLoad) {
            _handlePendingCacheLoad(data.pendingCacheLoad);
        }
    });

    // Watch for pendingSummary and pendingCacheLoad (reliable fallback for Chrome sidePanel timing)
    ext.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.pendingSummary && changes.pendingSummary.newValue) {
            consumeTrigger(changes.pendingSummary.newValue).then(ok => {
                if (ok) boundTrigger(changes.pendingSummary.newValue);
            });
        }
        if (area === "local" && changes.pendingCacheLoad?.newValue) {
            _handlePendingCacheLoad(changes.pendingCacheLoad.newValue);
        }
    });

    window.addEventListener('beforeunload', () => {
        if (abortController) abortController.abort();
        stopGenerationTimer();
    });

    // --- On Load Init ---
    (async () => {
        // 1. Migració de clau API: copy sync→local (només si cal)
        try {
            const local = await ext.storage.local.get(["apiKey", "apiKeyMigrated"]);
            if (!local.apiKeyMigrated) {
                const sync = await ext.storage.sync.get(["apiKey"]);
                if (sync.apiKey && !local.apiKey) {
                    await ext.storage.local.set({ apiKey: sync.apiKey, apiKeyMigrated: true });
                    // Esborrem de sync només si l'hem copiada (no si ja era a local)
                    await ext.storage.sync.remove("apiKey");
                } else {
                    // No hi ha clau per migrar o ja és a local — marquem com a fet
                    await ext.storage.local.set({ apiKeyMigrated: true });
                }
            }
        } catch (e) {
            console.warn("API key migration failed:", e);
        }

        // 2. Migració de prompts (versionat PER-PROMPT). La lògica és una funció
        //    pura a shared/defaults.js (computePromptMigration), testejada a
        //    tests/prompt-migration.test.mjs: només avisa els prompts que han
        //    canviat de versió I que l'usuari ha personalitzat.
        try {
            const promptDefs = [
                // Resum i Anki: només s'hi adopta el default nou en silenci (no tenen avís propi);
                // si l'usuari els ha editat, es respecten tal qual.
                { key: "systemPrompt", defaultVal: DEFAULT_SYSTEM_PROMPT, customizedKey: "systemPromptCustomized", updateKey: "systemPromptUpdateAvailable" },
                { key: "ankiPrompt", defaultVal: DEFAULT_ANKI_PROMPT, customizedKey: "ankiPromptCustomized", updateKey: "ankiPromptUpdateAvailable" },
                { key: "sciencePrompt", defaultVal: DEFAULT_SCIENCE_PROMPT, customizedKey: "sciencePromptCustomized", updateKey: "sciencePromptUpdateAvailable" },
                { key: "deepDivePrompt", defaultVal: DEFAULT_DEEP_DIVE_PROMPT, customizedKey: "deepDivePromptCustomized", updateKey: "deepDivePromptUpdateAvailable" },
                { key: "conceptMapPrompt", defaultVal: DEFAULT_CONCEPTMAP_PROMPT, customizedKey: "conceptMapPromptCustomized", updateKey: "conceptMapPromptUpdateAvailable" },
                { key: "simplePrompt", defaultVal: DEFAULT_SIMPLE_PROMPT, customizedKey: "simplePromptCustomized", updateKey: "simplePromptUpdateAvailable" },
            ];
            const promptKeys = [
                ...promptDefs.map(d => d.key),
                ...promptDefs.map(d => d.customizedKey),
                ...promptDefs.map(d => d.updateKey),
                "promptVersions", "promptDefaultsVersion",
            ];
            const promptConfig = await ext.storage.sync.get(promptKeys);
            const { toSet, toRemove } = computePromptMigration(promptConfig, promptDefs, PROMPT_VERSIONS);

            if (toRemove.length) await ext.storage.sync.remove(toRemove);
            if (Object.keys(toSet).length) await ext.storage.sync.set(toSet);
        } catch (e) {
            console.warn("Prompt migration failed:", e);
        }

        // Purgar caché expirada en segon pla (no bloquejant)
        purgeStaleCacheEntries().catch(err => { console.warn("Purge cache failed:", err); });
        // Inicialitzar badge de caché per a la URL del tab actiu
        ext.tabs.query({ active: true, currentWindow: true }).then(tabs => {
            if (tabs[0]?.url) updateTypeTabs(tabs[0].url);
            lastActiveTab = tabs[0] || null;
            updateIdleState(tabs[0]);
        }).catch(() => {});
        try {
            const [syncData, localData] = await Promise.all([
                ext.storage.sync.get(["modelName"]),
                ext.storage.local.get(["apiKey", "blockedUntil", "isBionicActive"])
            ]);

            const apiKey = localData.apiKey;
            let modelName = syncData.modelName || DEFAULT_MODEL_ID;
            
            // Assegurar que el modelName es guarda si era per defecte (per a futures carregues)
            if (!syncData.modelName) {
                await ext.storage.sync.set({ modelName: DEFAULT_MODEL_ID });
            }
            
            if (localData.isBionicActive === true) {
                isBionicEnabled = true;
                if (bionicBtn) setBionicButton(true);
            }
            
            // Show footer immediately (model select always visible)
            const footer = document.getElementById("footer-status");
            if (footer) footer.classList.remove("hidden");
            
            contentPreload = Promise.race([
                getPageContent({ cheap: true }).then(d => ({ ...d, cheap: true })),
                new Promise((_, reject) => setTimeout(() => reject(new Error("Preload timeout")), 2000))
            ]).catch(() => null);

            // Neteja de la clau heretada `blockedUntil` (feature de bloqueig
            // temporal per quota, abandonada a favor del fallback de models).
            if (localData.blockedUntil) await ext.storage.local.remove("blockedUntil");

            applyKeyGate(!apiKey);

            if (apiKey) {
                await loadModels(apiKey, modelName);
                await ext.storage.local.remove("currentSession");
            } else {
                renderApiKeyWarning(contentDiv);
            }

        } catch (e) {
            console.error("Error initializing sidebar:", e);
        }
    })();
});
