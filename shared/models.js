/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// shared/models.js
// Font única de veritat per a la llista de models curats.
// Carregat via <script> en sidebar.html i options/settings.html.
// Importat via require() en els tests Node.

/** Taxa de conversió USD → EUR. Font: referència editorial, actualitzar cada trimestre.
 * Last updated: November 20, 2026 (Q4 2026 rate from ECB, EUR/USD ≈ 1.0990)
 */
const EUR_RATE = 0.91; // 2026-Q4

// Pricing/context window verificats el 2026-11-23 i revisats (preus i estat) el 2026-12-10 contra
// https://aistudio.google.com/docs/pricing, /docs/models i /docs/deprecations
// (abans ai.google.dev/gemini-api/docs/*). Gemma i gemini-3-flash-preview no surten a la
// pàgina de preus: es mantenen els valors anteriors. gemini-3.1-flash-lite es retira el
// 7/5/2027 (substitut: 3.5 Flash-Lite). Els RPD del free tier no surten
// en aquestes pàgines (cal consultar AI Studio per compte); es mantenen valors
// anteriors o estimacions conservadores quan no hi ha font nova.
// Els Gemini 2.5 Flash i Pro es retiren l'1/12/2026 i Google redirigeix
// 2.5 Flash a 3.5 Flash-Lite i 2.5 Pro a 3.8 Flash; 2.5 Flash-Lite se substitueix
// pel 3.5 Flash-Lite (recomanat per Google per a projectes nous).
const CURATED_MODELS = [
    // Flash Lite — prioritat màxima (ràpids, econòmics)
    { id: "gemini-3.5-flash-lite",     label: "Gemini 3.5 Flash Lite",    priceIn: 0.30,   priceOut: 2.50,   rpd: 1000,   contextWindow: 1_000_000, fallback: true  },
    { id: "gemini-3.1-flash-lite",     label: "Gemini 3.1 Flash Lite",    priceIn: 0.25,   priceOut: 1.50,   rpd: 2000,   contextWindow: 1_000_000, fallback: true  },

    // Flash — equilibri velocitat/cost. Preus vigents des de l'1/1/2027 ($1,50/$7,50; fins al 31/12/2026
    // Google cobra $0,75/$3,75): l'estimació no ha de quedar curta.
    { id: "gemini-3.8-flash",          label: "Gemini 3.8 Flash",         priceIn: 1.50,   priceOut: 7.50,   rpd: 1500,   contextWindow: 1_000_000, fallback: true  },
    { id: "gemini-3.6-flash",          label: "Gemini 3.6 Flash",         priceIn: 1.50,   priceOut: 7.50,   rpd: 1500,   contextWindow: 1_000_000, fallback: true  },

    // Gemma — open source, gratis, bon valor per resumir
    { id: "gemma-4-31b-it",            label: "Gemma 4 (31B)",            priceIn: 0.00,   priceOut: 0.00,   rpd: 2000,   contextWindow: 262_144,   fallback: true  },
    { id: "gemma-4-26b-a4b-it",        label: "Gemma 4 (26B A4B)",        priceIn: 0.00,   priceOut: 0.00,   rpd: 2000,   contextWindow: 262_144,   fallback: true  },

    // Flash Preview — per sobre de Pro (preu Flash, qualitat propera a Pro)
    { id: "gemini-3-flash-preview",    label: "Gemini 3 Flash",           priceIn: 0.50,   priceOut: 3.00,   rpd: 1000,   contextWindow: 1_048_576, fallback: true  },

    // Gemini 4 — models frontier; Hydrogen té free tier, la resta només de pagament (Carbon: preu vigent des de l'1/12/2026).
    // Argon es retira el 15/12/2026 i Google el redirigeix a Carbon: ja no es suggereix.
    { id: "gemini-4-hydrogen",         label: "Gemini 4 Hydrogen",        priceIn: 1.50,   priceOut: 7.50,   rpd: 500,    contextWindow: 1_000_000, fallback: true  },
    { id: "gemini-4-carbon",           label: "Gemini 4 Carbon",          priceIn: 4.00,   priceOut: 20.00,  rpd: 0,      contextWindow: 1_000_000, fallback: false },
    { id: "gemini-4-neon",             label: "Gemini 4 Neon",            priceIn: 3.00,   priceOut: 15.00,  rpd: 0,      contextWindow: 1_000_000, fallback: false },

    // Pro Preview — última generació Pro
    { id: "gemini-3.1-pro-preview",    label: "Gemini 3.1 Pro",           priceIn: 2.00,   priceOut: 12.00,  rpd: 100,    contextWindow: 1_048_576, fallback: false },
];

/**
 * Model usat per defecte si l'usuari no n'ha triat cap.
 * PRIORITAT: Lite models per a millor UX en primera càrrega (ràpid + econòmic)
 * Gemini 3.5 Flash Lite és el Lite estable més nou i el recomanat per Google
 * per a projectes nous.
 */
const DEFAULT_MODEL_ID = "gemini-3.5-flash-lite";

/**
 * Pricing/quota fallback when a model is not in CURATED_MODELS.
 * Conservative defaults aligned with Gemini Flash tier.
 * Prices are in USD per 1M tokens; multiply by EUR_RATE for EUR.
 */
const DEFAULT_MODEL_INFO = {
    priceIn: 0.10,
    priceOut: 0.40,
    rpd: 1500,
    contextWindow: 1_000_000,
};

/**
 * Ordena un array de models per prioritat:
 *   0. DEFAULT_MODEL_ID (sempre primer, tingui la versió que tingui)
 *   1. Flash Lite (no preview)
 *   2. Flash (no preview)
 *   3. Gemma
 *   4. Flash Preview (flash + preview — sobre Pro)
 *   5. Pro (no preview; inclou la família Gemini 4)
 *   6. Pro Preview (pro + preview)
 *   7. Altres (image, specialized, etc.)
 * Dins cada grup, versions més recents primer.
 * @param {Array<{id:string}>|string[]} models
 * @returns {Array} nova array ordenada
 */
function sortModelsByPriority(models) {
    function key(m) {
        const obj = typeof m === "string" ? null : m;
        const id = (obj ? obj.id : m) || "";
        // El model per defecte sempre va primer: "newest first" per versió i
        // "default first" per UX poden discrepar (el default es tria per preu/
        // fiabilitat, no per ser el més nou).
        if (id === DEFAULT_MODEL_ID) return "0";
        const lower = id.toLowerCase();
        const isPreview = lower.includes("preview");
        let group;
        if (!isPreview) {
            if (lower.includes("flash-lite")) group = 1;
            else if (lower.includes("flash")) group = 2;
            else if (lower.includes("gemma")) group = 3;
            else if (lower.includes("pro") || lower.startsWith("gemini-4")) group = 5;
            else group = 7;
        } else {
            if (lower.includes("flash")) group = 4;
            else if (lower.includes("pro")) group = 6;
            else group = 7;
        }
        const v = lower.match(/(\d+)[._]?(\d+)?/) || [];
        const major = parseInt(v[1]) || 0;
        const minor = parseInt(v[2]) || 0;
        const revMajor = String(999 - major).padStart(3, "0");
        const revMinor = String(999 - minor).padStart(3, "0");
        return `${group}:${revMajor}:${revMinor}`;
    }
    return [...models].sort((a, b) => {
        const ka = key(a);
        const kb = key(b);
        return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
}

/**
 * Nom llegible i nivell d'un model, per mostrar-los a la configuració en lloc
 * de l'ID cru. El nivell es dedueix de l'ID (també per als models que només
 * arriben per l'API i no són a CURATED_MODELS).
 * @param {string} id
 * @returns {{name:string, tier:"fast"|"balanced"|"max"|null, tierLabel:string, recommended:boolean}}
 */
function describeModel(id) {
    const lower = String(id || "").toLowerCase();
    const curated = CURATED_MODELS.find(m => m.id === id);
    let tier = null;
    if (lower.includes("flash-lite") || lower.includes("gemma")) tier = "fast";
    else if (lower.includes("flash")) tier = "balanced";
    else if (lower.includes("pro") || lower.startsWith("gemini-4")) tier = "max";
    const labels = { fast: "Ràpid i econòmic", balanced: "Equilibrat", max: "Màxima qualitat" };
    return {
        name: curated ? curated.label : String(id || ""),
        tier,
        tierLabel: tier ? labels[tier] : "",
        recommended: id === DEFAULT_MODEL_ID,
    };
}

/**
 * Assegura que favoriteModels existeix a storage.sync.
 * Si no existeix (primer ús), l'inicialitza amb el model per defecte.
 * Si ja existeix (encara que l'usuari n'hagi tret el model per defecte
 * explícitament), es respecta tal qual — no es torna a forçar la seva inclusió.
 * Retorna l'array de IDs favorits.
 */
async function ensureFavoriteModels() {
    const data = await ext.storage.sync.get({ favoriteModels: null });
    let favorites = data.favoriteModels;

    // Primer ús: inicialitzar amb el model per defecte
    if (!favorites) {
        favorites = [DEFAULT_MODEL_ID];
        await ext.storage.sync.set({ favoriteModels: favorites });
    }

    return favorites;
}

// Export per a entorn Node.js (tests unitaris). Ignorat al navegador.
if (typeof module !== "undefined" && module.exports) {
    module.exports = { CURATED_MODELS, DEFAULT_MODEL_ID, DEFAULT_MODEL_INFO, EUR_RATE, sortModelsByPriority, describeModel, ensureFavoriteModels };
}
