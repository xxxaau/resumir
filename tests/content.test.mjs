/**
 * tests/content.test.mjs
 * Tests unitaris per a sidebar/content.js
 * Execució: node --test tests/content.test.mjs
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";

// Configurar DOM global via jsdom (necessari per DOMParser a YouTube path)
const dom = new JSDOM("<!DOCTYPE html><body></body>");
global.document = dom.window.document;
global.DOMParser = dom.window.DOMParser;

// navigator és getter-only a Node 22+: cal defineProperty. Wrapper mutable per poder
// canviar language dins d'un test i restaurar-lo.
const _navState = { language: "en-US" };
Object.defineProperty(global, "navigator", {
    configurable: true,
    get() { return _navState; },
});

const require = createRequire(import.meta.url);

// Registrar els extractors com a globals, igual que fa el bundle al navegador
// (extractors.js es carrega abans que content.js i declara funcions globals).
Object.assign(global, require("../sidebar/extractors.js"));

// ---------------------------------------------------------------------------
// Mock d'ext — redefinit per test via helpers
// ---------------------------------------------------------------------------

function makeExt({ tabs = [], scriptResult = null, scriptError = null, permissionGranted = false } = {}) {
    let callCount = 0;
    return {
        tabs: {
            query: async () => tabs,
            get: async (id) => tabs.find(t => t.id === id) || { id, url: "https://example.com" },
        },
        scripting: {
            executeScript: async () => {
                if (scriptError) {
                    if (callCount++ === 0) throw scriptError;
                }
                if (scriptResult !== null) return [{ result: scriptResult }];
                return [{ result: null }];
            },
        },
        permissions: {
            request: async () => permissionGranted,
            contains: async () => true,
        },
        storage: {
            sync: { get: async () => ({}) },
            local: { get: async () => ({}) },
        },
    };
}

// (navigator configurat al principi del fitxer via defineProperty)

const DEFAULT_TAB = { id: 1, url: "https://example.com/article", title: "Article Title" };

global.ext = makeExt({ tabs: [DEFAULT_TAB], scriptResult: "Some page text" });

// Carregar selectYoutubeTrack com a global — al navegador es carrega via <script>
// des de sidebar.html i és un global. En tests l'exposem igual.
const { selectYoutubeTrack } = require("../sidebar/youtube-track-select.js");
global.selectYoutubeTrack = selectYoutubeTrack;

const { executeScriptSafe, getPageContent, isBlockedArticleHost } = require("../sidebar/content.js");

// ---------------------------------------------------------------------------
// executeScriptSafe
// ---------------------------------------------------------------------------

test("executeScriptSafe - retorna el resultat quan scripting té èxit", async () => {
    global.ext = makeExt({ tabs: [DEFAULT_TAB], scriptResult: "resultat" });
    const res = await executeScriptSafe({ target: { tabId: 1 }, func: () => "resultat" });
    assert.deepEqual(res, [{ result: "resultat" }]);
});

test("executeScriptSafe - retorna null quan el permís és denegat per l'usuari", async () => {
    global.ext = makeExt({
        tabs: [DEFAULT_TAB],
        scriptError: new Error("Missing host permission for tab"),
        permissionGranted: false,
    });
    const res = await executeScriptSafe({ target: { tabId: 1 }, func: () => {} });
    assert.equal(res, null);
});

test("executeScriptSafe - atorga permís i reintenta quan l'usuari accepta", async () => {
    let calls = 0;
    global.ext = {
        tabs: { query: async () => [DEFAULT_TAB], get: async () => DEFAULT_TAB },
        scripting: {
            executeScript: async () => {
                if (calls++ === 0) throw new Error("Missing host permission for tab");
                return [{ result: "retry-ok" }];
            },
        },
        permissions: { request: async () => true },
    };
    const res = await executeScriptSafe({ target: { tabId: 1 }, func: () => {} });
    assert.deepEqual(res, [{ result: "retry-ok" }]);
});

test("executeScriptSafe - reconeix l'error de permís de Chromium/Edge i reintenta", async () => {
    // Chromium/Edge no diu "Missing host permission" sinó "Cannot access
    // contents of the page...". Ha de tractar-se igualment com a error de
    // permís: demanar-lo i reintentar (regressió del bug a pàgines HTTPS).
    let calls = 0;
    global.ext = {
        tabs: { query: async () => [DEFAULT_TAB], get: async () => DEFAULT_TAB },
        scripting: {
            executeScript: async () => {
                if (calls++ === 0) {
                    throw new Error("Cannot access contents of the page. Extension manifest must request permission to access the respective host.");
                }
                return [{ result: "retry-ok" }];
            },
        },
        permissions: { request: async () => true },
    };
    const res = await executeScriptSafe({ target: { tabId: 1 }, func: () => {} });
    assert.deepEqual(res, [{ result: "retry-ok" }]);
});

test("executeScriptSafe - propaga errors que no són de permisos", async () => {
    global.ext = makeExt({
        tabs: [DEFAULT_TAB],
        scriptError: new Error("Unexpected scripting error"),
    });
    await assert.rejects(
        () => executeScriptSafe({ target: { tabId: 1 }, func: () => {} }),
        /Unexpected scripting error/
    );
});

// ---------------------------------------------------------------------------
// getPageContent — cas estàndard
// ---------------------------------------------------------------------------

test("getPageContent - llança [004] quan no hi ha cap pestanya activa", async () => {
    global.ext = makeExt({ tabs: [] });
    await assert.rejects(
        () => getPageContent(),
        /\[004\]/
    );
});

test("getPageContent - retorna title, url i text per a una pàgina estàndard", async () => {
    global.ext = makeExt({ tabs: [DEFAULT_TAB], scriptResult: "Contingut de la pàgina" });
    const result = await getPageContent();
    assert.equal(result.title, "Article Title");
    assert.equal(result.url, "https://example.com/article");
    assert.ok(result.text.length > 0);
});

test("getPageContent - llança [006] quan no s'extreu cap text", async () => {
    global.ext = makeExt({ tabs: [DEFAULT_TAB], scriptResult: null });
    await assert.rejects(
        () => getPageContent(),
        /\[006\]/
    );
});

// ---------------------------------------------------------------------------
// getPageContent — Hacker News (actualitzat)
// ---------------------------------------------------------------------------

test("getPageContent - HN retorna discussió sense article quan articleUrl és null", async () => {
    const hnTab = { id: 2, url: "https://news.ycombinator.com/item?id=12345", title: "HN Thread" };
    global.ext = makeExt({
        tabs: [hnTab],
        scriptResult: { title: "Article Title", articleUrl: null, comments: "- Un comentari interessant" },
    });
    const result = await getPageContent();
    assert.ok(result.text.includes("Top Discussion Comments"), "Ha de retornar discussió HN sense article");
    assert.ok(result.text.includes("Un comentari interessant"), "Ha d'incloure els comentaris");
});

test("getPageContent - HN combina article i discussió quan articleUrl és extern", async () => {
    // El fetch de l'article s'executa al context del sidebar (content.js), no dins
    // la pàgina: els content scripts (isolated/MAIN) estan subjectes a CORS. La
    // funció injectada només retorna articleUrl; el sidebar fa el fetch + Readability.
    const hnTab = { id: 2, url: "https://news.ycombinator.com/item?id=12345", title: "HN Thread" };
    global.fetch = async () => ({
        ok: true,
        url: "https://example.com/article",
        headers: { get: () => "text/html; charset=utf-8" },
        text: async () => "<html><body><article>" + "Text de l'article. ".repeat(20) + "</article></body></html>",
    });
    global.Readability = class { parse() { return { textContent: "Text de l'article. ".repeat(20) }; } };
    global.ext = makeExt({
        tabs: [hnTab],
        scriptResult: {
            title: "Article Title",
            articleUrl: "https://example.com/article",
            comments: "- Comentari sobre l'article"
        },
    });
    const result = await getPageContent();
    assert.ok(result.text.includes("ARTICLE:"), "Ha d'incloure la secció ARTICLE");
    assert.ok(result.text.includes("HACKER NEWS DISCUSSION:"), "Ha d'incloure la secció HN DISCUSSION");
    assert.ok(result.text.includes("Text de l'article"), "Ha d'incloure el text de l'article");
    assert.ok(result.text.includes("Comentari sobre l'article"), "Ha d'incloure la discussió HN");
});

test("getPageContent - HN degrada gracefully quan el fetch de l'article falla", async () => {
    const hnTab = { id: 2, url: "https://news.ycombinator.com/item?id=12345", title: "HN Thread" };
    global.fetch = async () => { throw new Error("Network error"); };
    global.Readability = class { parse() { return null; } };
    global.ext = makeExt({
        tabs: [hnTab],
        scriptResult: { title: "Article Title", articleUrl: "https://example.com/article", comments: "- Comentari de fallback" },
    });
    const result = await getPageContent();
    assert.ok(result.text.includes("Top Discussion Comments"), "Ha de mostrar discussió sola si fetch falla");
    assert.ok(result.text.includes("Comentari de fallback"), "Ha d'incloure els comentaris");
    assert.ok(!result.text.includes("ARTICLE:"), "No ha d'incloure secció ARTICLE si fetch falla");
});

test("getPageContent - HN bloqueja SSRF quan la redirecció acaba en host intern", async () => {
    // El fetch inicial (URL pública) segueix una redirecció i acaba en una IP
    // privada: resp.url reflecteix la destinació final i el guard SSRF l'ha de
    // rebutjar → cap secció ARTICLE, només la discussió.
    const hnTab = { id: 2, url: "https://news.ycombinator.com/item?id=12345", title: "HN Thread" };
    global.fetch = async () => ({
        ok: true,
        url: "https://192.168.1.10/internal",
        headers: { get: () => "text/html" },
        text: async () => "<html><body>" + "contingut intern ".repeat(30) + "</body></html>",
    });
    global.Readability = class { parse() { return { textContent: "contingut intern ".repeat(30) }; } };
    global.ext = makeExt({
        tabs: [hnTab],
        scriptResult: { title: "Article Title", articleUrl: "https://example.com/redirect", comments: "- Comentari SSRF" },
    });
    const result = await getPageContent();
    assert.ok(!result.text.includes("ARTICLE:"), "No ha d'incloure ARTICLE si la URL final és interna");
    assert.ok(!result.text.includes("contingut intern"), "No ha d'exfiltrar contingut intern");
    assert.ok(result.text.includes("Top Discussion Comments"), "Ha de retornar la discussió sola");
});

test("isBlockedArticleHost - rebutja IP literals (v4 i v6), hosts sense punt i sufixos locals", () => {
    // Es passa pel parser d'URL, com al codi real: el hostname IPv6 porta claudàtors
    // i les formes abreujades d'IPv4 ja arriben normalitzades.
    const hostOf = (u) => new URL(u).hostname;
    const blocked = [
        "http://[::1]/", "http://[::]/", "http://[fe80::1]/", "http://[fc00::1]/", "http://[fd12::1]/",
        "http://[ff02::1]/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:169.254.169.254]/",
        "http://[64:ff9b::a9fe:a9fe]/", "http://[::7f00:1]/", "http://[64:ff9b:1::a9fe:a9fe]/",
        "http://[2606:4700:4700::1111]/",                       // IP pública: també fora (un article no n'usa)
        "http://127.0.0.1/", "http://10.0.0.1/", "http://169.254.169.254/", "http://8.8.8.8/",
        "http://2130706433/", "http://127.1/", "http://0x7f.0.0.1/", "http://0177.0.0.1/",
        "http://localhost/", "http://localhost./", "http://foo.localhost/", "http://metadata/",
        "http://metadata.google.internal/", "http://impressora.local/", "http://nas.lan/",
        "http://intranet/", "http://router.home.arpa/",
    ];
    for (const u of blocked) assert.equal(isBlockedArticleHost(hostOf(u)), true, u);
    for (const u of ["https://example.com/", "https://www.nytimes.com/a", "https://blog.exemple.cat/x", "https://xn--bcher-kva.example/"]) {
        assert.equal(isBlockedArticleHost(hostOf(u)), false, u);
    }
});

test("getPageContent - HN no fa fetch d'un article amb URL IPv6 literal (SSRF)", async () => {
    const hnTab = { id: 2, url: "https://news.ycombinator.com/item?id=12345", title: "HN Thread" };
    let fetched = false;
    global.fetch = async () => { fetched = true; return { ok: false }; };
    global.ext = makeExt({
        tabs: [hnTab],
        scriptResult: { title: "Article Title", articleUrl: "https://[::1]/intern", comments: "- Comentari" },
    });
    const result = await getPageContent();
    assert.equal(fetched, false, "No s'ha de fer cap petició a un literal IPv6");
    assert.ok(result.text.includes("Top Discussion Comments"));
});

test("getPageContent - HN degrada gracefully quan l'article retorna error HTTP", async () => {
    const hnTab = { id: 2, url: "https://news.ycombinator.com/item?id=12345", title: "HN Thread" };
    global.fetch = async () => ({ ok: false, status: 404, text: async () => "" });
    global.Readability = class { parse() { return null; } };
    global.ext = makeExt({
        tabs: [hnTab],
        scriptResult: { title: "Article Title", articleUrl: "https://example.com/article", comments: "- Comentari HTTP error" },
    });
    const result = await getPageContent();
    assert.ok(result.text.includes("Top Discussion Comments"), "Ha de mostrar discussió sola si HTTP error");
    assert.ok(!result.text.includes("ARTICLE:"), "No ha d'incloure secció ARTICLE si HTTP error");
});

// ---------------------------------------------------------------------------
// getPageContent — YouTube (fallback descripció)
// ---------------------------------------------------------------------------

// Helper: mock d'ext específic per a tests de YouTube amb la nova arquitectura
// (Step 1 retorna { tracks, activeVssId }, Step 2 retorna { text }).
function makeYoutubeExt(ytTab, step1Result, step2Result, { preferredLangs = [] } = {}) {
    let calls = 0;
    return {
        tabs: { query: async () => [ytTab], get: async () => ytTab },
        scripting: {
            executeScript: async () => {
                calls++;
                if (calls === 1) return [{ result: step1Result }];
                if (calls === 2 && typeof step2Result === 'string') return [{ result: step2Result }];
                return [{ result: step2Result }];
            },
        },
        permissions: { request: async () => false, contains: async () => true },
        storage: {
            sync: { get: async () => ({ youtubePreferredLangs: preferredLangs }) },
            local: { get: async () => ({}) },
        },
    };
}

test("getPageContent - YouTube sense transcripció retorna descripció com a fallback", async () => {
    const ytTab = { id: 3, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "Video Title" };
    global.ext = makeYoutubeExt(
        ytTab,
        { hasTracks: false, tracks: [], activeVssId: null },
        "Title: Video Title\n\nDescription:\nDescripció del vídeo molt interessant amb molt de contingut útil."
    );
    const result = await getPageContent();
    assert.ok(result.text.includes("Descripció"), "Ha de retornar la descripció com a fallback de YouTube");
    assert.strictEqual(result.noTranscript, true, "noTranscript ha de ser true quan s'utilitza el fallback");
});

test("getPageContent - YouTube pista ASR única es marca com '(Auto)'", async () => {
    const ytTab = { id: 4, url: "https://www.youtube.com/watch?v=abc12345678", title: "ASR Video" };
    global.ext = makeYoutubeExt(
        ytTab,
        {
            hasTracks: true,
            tracks: [{ lang: 'en', langName: 'English (auto)', vssId: 'a.en', isAsr: true }],
            activeVssId: 'a.en',
        },
        { text: 'hello world ' + 'lorem ipsum '.repeat(20) }
    );
    const result = await getPageContent();
    assert.ok(result.text.startsWith('[TRANSCRIPT: en (Auto)]'), "Ha d'incloure '(Auto)' per a pista ASR única");
    assert.ok(result.text.includes('hello world'), "Ha de contenir el text de la transcripció");
});

test("getPageContent - YouTube etiqueta el header segons activeVssId quan existeix", async () => {
    // Nota comportamental: quan activeVssId existeix (player inicialitzat), s'usa aquesta
    // pista per etiquetar el header — és la que el panell modern realment mostrarà.
    const ytTab = { id: 5, url: "https://www.youtube.com/watch?v=xyz12345678", title: "Mixed Video" };
    global.ext = makeYoutubeExt(
        ytTab,
        {
            hasTracks: true,
            tracks: [
                { lang: 'en', langName: 'English (auto)', vssId: 'a.en', isAsr: true },
                { lang: 'en', langName: 'English', vssId: '.en', isAsr: false },
            ],
            activeVssId: '.en',  // pista manual activa al player
        },
        { text: 'content from manual captions '.repeat(5) }
    );
    const result = await getPageContent();
    assert.ok(result.text.startsWith('[TRANSCRIPT: en]'), "Ha d'etiquetar 'en' (manual, activa al player)");
    assert.ok(!result.text.includes('(Auto)'), "Capçalera no ha d'incloure '(Auto)' per pista manual");
});

test("getPageContent - YouTube tria per preferència d'usuari quan activeVssId és null", async () => {
    const ytTab = { id: 6, url: "https://www.youtube.com/watch?v=prefCheck01", title: "Preferred Lang" };
    global.ext = makeYoutubeExt(
        ytTab,
        {
            hasTracks: true,
            tracks: [
                { lang: 'de', langName: 'Deutsch', vssId: '.de', isAsr: false },
                { lang: 'en', langName: 'English', vssId: '.en', isAsr: false },
                { lang: 'ca', langName: 'català', vssId: '.ca', isAsr: false },
            ],
            activeVssId: null,  // player no inicialitzat → usar preferences
        },
        { text: 'contingut en català '.repeat(10) },
        { preferredLangs: ['ca', 'es'] }
    );
    const result = await getPageContent();
    assert.ok(result.text.startsWith('[TRANSCRIPT: ca]'), "Ha de triar la pista catalana per preferència d'usuari");
});

test("getPageContent - YouTube tria per navigator.language quan activeVssId i preferences buits", async () => {
    const prevLang = _navState.language;
    _navState.language = "ca-ES";
    try {
        const ytTab = { id: 7, url: "https://www.youtube.com/watch?v=browserLang", title: "Browser Lang" };
        global.ext = makeYoutubeExt(
            ytTab,
            {
                hasTracks: true,
                tracks: [
                    { lang: 'de', langName: 'Deutsch', vssId: '.de', isAsr: false },
                    { lang: 'ca', langName: 'català', vssId: '.ca', isAsr: false },
                    { lang: 'en', langName: 'English', vssId: '.en', isAsr: false },
                ],
                activeVssId: null,
            },
            { text: 'text en català del browser '.repeat(5) }
        );
        const result = await getPageContent();
        assert.ok(result.text.startsWith('[TRANSCRIPT: ca]'), "Ha de triar la pista catalana per navigator.language");
    } finally {
        _navState.language = prevLang;
    }
});

test("getPageContent - YouTube: Step 1 falla però Step 2 llegeix segments (Firefox fallback)", async () => {
    // Cas: world:"MAIN" no disponible / falla → meta buit → cal que Step 2 segueixi
    // intentant llegir segments del DOM. Si n'hi ha, s'etiqueta [TRANSCRIPT] genèric.
    const ytTab = { id: 9, url: "https://www.youtube.com/watch?v=ffFallback", title: "FF Fallback" };
    global.ext = {
        tabs: { query: async () => [ytTab], get: async () => ytTab },
        scripting: {
            executeScript: async (inj) => {
                // Step 1 (MAIN) — simula fallada de Firefox
                if (inj.world === "MAIN") throw new Error("Options.world is not supported");
                // Step 2 — retorna segments com si el panell s'hagués obert
                return [{ result: { text: 'transcription content from DOM '.repeat(5) } }];
            },
        },
        permissions: { request: async () => false, contains: async () => true },
        storage: {
            sync: { get: async () => ({}) },
            local: { get: async () => ({}) },
        },
    };
    const result = await getPageContent();
    assert.ok(result.text.startsWith('[TRANSCRIPT]'), "Ha d'etiquetar amb [TRANSCRIPT] genèric quan Step 1 falla");
    assert.ok(!result.text.includes('(Auto)'), "No ha d'incloure (Auto) sense info del kind");
    assert.ok(result.text.includes('transcription content'), "Ha d'incloure els segments");
    assert.ok(!result.noTranscript, "noTranscript ha de ser falsy quan hem obtingut text real");
});

test("getPageContent - YouTube usa prerenderedText de ytInitialData i salta Step 2", async () => {
    // Cas principal: ytInitialData.engagementPanels ja conté la transcripció renderitzada.
    // El codi ha d'usar-la directament i NO intentar obrir cap panell (Step 2 skipped).
    const ytTab = { id: 11, url: "https://www.youtube.com/watch?v=prerenderOK", title: "Pre-rendered Video" };
    let step2Called = false;
    global.ext = {
        tabs: { query: async () => [ytTab], get: async () => ytTab },
        scripting: {
            executeScript: async (inj) => {
                if (inj.world === "MAIN") {
                    return [{ result: {
                        hasTracks: true,
                        tracks: [{ lang: 'ca', langName: 'català', vssId: '.ca', isAsr: false }],
                        activeVssId: '.ca',
                        prerenderedText: 'contingut pre-renderitzat del panell de transcripció '.repeat(5),
                    } }];
                }
                step2Called = true;
                return [{ result: { text: 'should not be used' } }];
            },
        },
        permissions: { request: async () => false, contains: async () => true },
        storage: {
            sync: { get: async () => ({}) },
            local: { get: async () => ({}) },
        },
    };
    const result = await getPageContent();
    assert.ok(result.text.startsWith('[TRANSCRIPT: ca]'), "Ha d'etiquetar amb la pista resolta");
    assert.ok(result.text.includes('contingut pre-renderitzat'), "Ha d'incloure el text pre-renderitzat");
    assert.ok(!step2Called, "Step 2 (obrir panell) NO s'ha d'executar quan ja tenim prerenderedText");
});

test("getPageContent - YouTube usa prerenderedText quan hasTracks=false", async () => {
    // Cas: alguns vídeos no exposen captionTracks a ytInitialPlayerResponse, però
    // ytInitialData.engagementPanels SÍ que conté el panell amb segments. El codi ha
    // d'usar prerenderedText encara que hasTracks sigui false (no caure a descripció).
    const ytTab = { id: 12, url: "https://www.youtube.com/watch?v=prerNoTracks", title: "PreRender No Tracks" };
    let step2Called = false;
    global.ext = {
        tabs: { query: async () => [ytTab], get: async () => ytTab },
        scripting: {
            executeScript: async (inj) => {
                if (inj.world === "MAIN") {
                    return [{ result: {
                        hasTracks: false,
                        tracks: [],
                        activeVssId: null,
                        prerenderedText: 'transcripció present malgrat manca de tracks API '.repeat(5),
                    } }];
                }
                step2Called = true;
                return [{ result: null }];
            },
        },
        permissions: { request: async () => false, contains: async () => true },
        storage: {
            sync: { get: async () => ({}) },
            local: { get: async () => ({}) },
        },
    };
    const result = await getPageContent();
    assert.ok(result.text.startsWith('[TRANSCRIPT]'), "Ha d'usar [TRANSCRIPT] genèric quan no hi ha tracks");
    assert.ok(result.text.includes('transcripció present'), "Ha d'incloure el text pre-renderitzat");
    assert.ok(!step2Called, "Step 2 NO s'ha d'executar si tenim prerenderedText");
    assert.ok(!result.noTranscript, "noTranscript ha de ser falsy quan hem trobat transcripció");
});

test("getPageContent - YouTube activeVssId té prioritat sobre preferences", async () => {
    // Vídeo alemany activat al player. Usuari ha configurat 'ca' com preferit però el
    // panell modern ignora setOption → el header ha de reflectir el que el panell mostra (de).
    const ytTab = { id: 8, url: "https://www.youtube.com/watch?v=activeWins", title: "Active Wins" };
    global.ext = makeYoutubeExt(
        ytTab,
        {
            hasTracks: true,
            tracks: [
                { lang: 'de', langName: 'Deutsch', vssId: '.de', isAsr: false },
                { lang: 'ca', langName: 'català', vssId: '.ca', isAsr: false },
            ],
            activeVssId: '.de',
        },
        { text: 'Ich habe gedacht '.repeat(10) },
        { preferredLangs: ['ca'] }
    );
    const result = await getPageContent();
    assert.ok(result.text.startsWith('[TRANSCRIPT: de]'), "Ha d'etiquetar 'de' (pista activa), no 'ca' (preferit)");
});

// ---------------------------------------------------------------------------
// Twitter / X
// ---------------------------------------------------------------------------

// Mock que respon segons la funció injectada (simula l'entorn de la pàgina):
// la funció amb 'tweetText' rep el scrape; la funció amb 'og:description' rep
// les meta-tags. Així el test és robust a l'ordre de les crides.
function makeTwitterExt(tab, { scrape = null, og = null } = {}) {
    return {
        tabs: { query: async () => [tab], get: async () => tab },
        scripting: {
            executeScript: async (injection) => {
                const src = injection.func
                    ? injection.func.toString()
                    : (injection.files || []).join(",");
                if (src.includes("tweetText")) return [{ result: scrape }];
                if (src.includes("og:description")) return [{ result: og }];
                return [{ result: null }];
            },
        },
        permissions: { request: async () => false, contains: async () => true },
        storage: { sync: { get: async () => ({}) }, local: { get: async () => ({}) } },
    };
}

test("getPageContent - Twitter/X usa og:description com a fallback quan el scrape no troba tweets", async () => {
    const tab = { id: 20, url: "https://x.com/sama/status/123", title: "Sam Altman a X" };
    global.ext = makeTwitterExt(tab, {
        scrape: null,
        og: "Sam Altman (@sama) a X\n\nwe trained a new model that is good at creative writing",
    });
    const result = await getPageContent();
    assert.ok(
        result.text.includes("creative writing"),
        "Ha de retornar el text d'og:description quan el scrape de tweets falla"
    );
});

test("getPageContent - Twitter/X usa el scrape de tweets com a via primària", async () => {
    const tab = { id: 21, url: "https://twitter.com/u/status/456", title: "Fil a X" };
    global.ext = makeTwitterExt(tab, {
        scrape: "primer tweet del fil\n\n---\n\nsegon tweet del fil",
        og: "NO-S-HA-D-USAR",
    });
    const result = await getPageContent();
    assert.ok(result.text.includes("primer tweet del fil"), "Ha de contenir el primer tweet");
    assert.ok(result.text.includes("segon tweet del fil"), "Ha de contenir el segon tweet (fil)");
    assert.ok(!result.text.includes("NO-S-HA-D-USAR"), "No ha d'usar og:description si el scrape té contingut");
});

test("getPageContent - dominis que només contenen 'x.com' (vox.com, dropbox.com…) usen Readability, no el connector de X", async () => {
    for (const url of ["https://www.vox.com/a/1", "https://www.dropbox.com/blog/x", "https://linux.com/news/y", "https://example.com/?next=x.com"]) {
        const tab = { id: 22, url, title: "Pàgina" };
        const ext = makeTwitterExt(tab, { scrape: null, og: "NOMES-METADESCRIPCIO" });
        // Readability (cap dels dos extractors de X) retorna l'article complet.
        const base = ext.scripting.executeScript;
        ext.scripting.executeScript = async (inj) => {
            const src = inj.func ? inj.func.toString() : "";
            if (src.includes("tweetText") || src.includes("og:description")) return base(inj);
            return inj.func ? [{ result: "ARTICLE COMPLET" }] : [{ result: undefined }];
        };
        global.ext = ext;
        const result = await getPageContent();
        assert.equal(result.text, "ARTICLE COMPLET", `${url} no ha de passar pel connector de X`);
    }
});

test("getPageContent - subdominis de x.com i twitter.com continuen usant el connector de X", async () => {
    for (const url of ["https://mobile.twitter.com/u/status/1", "https://www.x.com/u/status/2"]) {
        const tab = { id: 23, url, title: "Fil" };
        global.ext = makeTwitterExt(tab, { scrape: "tweet scrapejat" });
        const result = await getPageContent();
        assert.ok(result.text.includes("tweet scrapejat"), url);
    }
});

test("getPageContent - YouTube: si timedtext torna buit (sense pot), agafa els subtítols de la petició del reproductor", async () => {
    // Cas real (2026): els subtítols automàtics ja no es descarreguen amb la baseUrl (200 sense cos);
    // el reproductor sí que els demana amb pot. La Via B2 en reutilitza la URL des de la pàgina.
    const ytTab = { id: 21, url: "https://www.youtube.com/watch?v=asrNoPot001", title: "ASR sense pot" };
    const prevFetch = global.fetch;
    global.fetch = async () => ({ ok: true, status: 200, text: async () => "" });   // Via B: buida
    let playerCalls = 0;
    global.ext = {
        tabs: { query: async () => [ytTab], get: async () => ytTab },
        scripting: {
            executeScript: async (inj) => {
                if (inj.world === "MAIN" && inj.func.toString().includes("timedtext")) {
                    playerCalls++;
                    return [{ result: { lang: "es", asr: true, segments: [
                        { startMs: 0, text: "hola a tothom avui parlem de models generalistes" },
                        { startMs: 40000, text: "i de com es comparen amb els models anteriors del laboratori" },
                    ] } }];
                }
                if (inj.world === "MAIN") {
                    return [{ result: { hasTracks: true, tracks: [{ lang: "es", vssId: "a.es", isAsr: true }], activeVssId: "a.es",
                        prerenderedText: "", captionBaseUrl: "https://www.youtube.com/api/timedtext?v=asrNoPot001&lang=es&kind=asr" } }];
                }
                return [{ result: { error: "no ha d'arribar aquí" } }];
            },
        },
        permissions: { request: async () => false, contains: async () => true },
        storage: { sync: { get: async () => ({}) }, local: { get: async () => ({}) } },
    };
    try {
        const result = await getPageContent();
        assert.equal(playerCalls, 1);
        assert.ok(result.text.startsWith("[TRANSCRIPT: es (Auto)]"), `etiqueta d'idioma i (Auto): ${result.text.slice(0, 40)}`);
        assert.ok(result.text.includes("[0:00] hola a tothom"), "porta les marques de temps");
        assert.ok(result.text.includes("[0:40] i de com"));
        assert.ok(!result.noTranscript);
    } finally { global.fetch = prevFetch; }
});

test("getPageContent - YouTube: l'etiqueta de llengua és la de la pista realment descarregada, no la suposada", async () => {
    const ytTab = { id: 22, url: "https://www.youtube.com/watch?v=langMismatch", title: "Llengua" };
    const prevFetch = global.fetch;
    global.fetch = async (url) => ({
        ok: true, status: 200,
        text: async () => url.includes("fmt=json3")
            ? JSON.stringify({ events: [{ tStartMs: 0, segs: [{ utf8: "hola a tothom, avui parlarem d'un tema molt interessant per a tots" }] }] })
            : "",
    });
    global.ext = {
        tabs: { query: async () => [ytTab], get: async () => ytTab },
        scripting: {
            executeScript: async () => [{ result: { hasTracks: true, activeVssId: ".en",
                tracks: [{ lang: "en", vssId: ".en", isAsr: false }, { lang: "ca", vssId: ".ca", isAsr: false }],
                prerenderedText: "", captionBaseUrl: "https://www.youtube.com/api/timedtext?v=langMismatch&lang=ca" } }],
        },
        permissions: { request: async () => false, contains: async () => true },
        storage: { sync: { get: async () => ({}) }, local: { get: async () => ({}) } },
    };
    try {
        const result = await getPageContent();
        assert.ok(result.text.startsWith("[TRANSCRIPT: ca]"), `ha d'etiquetar «ca» (la URL), no «en»: ${result.text.slice(0, 30)}`);
    } finally { global.fetch = prevFetch; }
});

// ---------------------------------------------------------------------------
// getPageContent — mode barat (preload): no fa els camins cars
// ---------------------------------------------------------------------------

test("getPageContent({cheap}) - HN no descarrega l'article extern", async () => {
    const hnTab = { id: 2, url: "https://news.ycombinator.com/item?id=12345", title: "HN Thread" };
    let fetchCalls = 0;
    const prevFetch = global.fetch;
    global.fetch = async () => { fetchCalls++; throw new Error("no hauria de fer fetch"); };
    global.ext = makeExt({ tabs: [hnTab], scriptResult: "Text genèric de la pàgina" });
    try {
        const result = await getPageContent({ cheap: true });
        assert.equal(fetchCalls, 0, "el preload barat no ha de descarregar l'article");
        assert.equal(result.text, "Text genèric de la pàgina");
    } finally {
        global.fetch = prevFetch;
    }
});

test("getPageContent({cheap}) - YouTube no obre el panell de transcripció", async () => {
    const ytTab = { id: 22, url: "https://www.youtube.com/watch?v=abc", title: "Vídeo" };
    let storageCalls = 0;
    global.ext = {
        tabs: { query: async () => [ytTab], get: async () => ytTab },
        scripting: { executeScript: async () => [{ result: "Text genèric de la pàgina" }] },
        permissions: { request: async () => false, contains: async () => true },
        storage: {
            sync: { get: async () => { storageCalls++; return {}; } },
            local: { get: async () => ({}) },
        },
    };
    const result = await getPageContent({ cheap: true });
    assert.equal(storageCalls, 0, "el camí de YouTube (preferències de pista) no s'ha d'executar");
    assert.equal(result.text, "Text genèric de la pàgina");
});

test("getPageContent({cheap}) - un PDF no es descarrega ni es parseja", async () => {
    const pdfTab = { id: 3, url: "https://example.com/paper.pdf", title: "Paper" };
    let fetchCalls = 0;
    const prevFetch = global.fetch;
    const prevIsPdfUrl = global.isPdfUrl;
    const prevExtractPdfText = global.extractPdfText;
    global.isPdfUrl = (u) => /\.pdf($|[?#])/i.test(u);
    global.extractPdfText = async () => ({ text: "PDF text", pageCount: 1 });
    global.fetch = async () => { fetchCalls++; throw new Error("no hauria de fer fetch"); };
    global.ext = makeExt({ tabs: [pdfTab], scriptResult: "Text genèric de la pàgina" });
    try {
        const result = await getPageContent({ cheap: true });
        assert.equal(fetchCalls, 0, "el preload barat no ha de fer HEAD ni descarregar el PDF");
        assert.equal(result.text, "Text genèric de la pàgina");
    } finally {
        global.fetch = prevFetch;
        global.isPdfUrl = prevIsPdfUrl;
        global.extractPdfText = prevExtractPdfText;
    }
});

// ---------------------------------------------------------------------------
// Regressió: el fetch del PDF remot no tenia temps d'espera (un servidor que no
// respon deixava el resum carregant per sempre) i el reintent no mirava la mida.
// ---------------------------------------------------------------------------

async function withPdfTab(fetchImpl, fn) {
    const pdfTab = { id: 3, url: "https://example.com/paper.pdf", title: "Paper" };
    const prev = { fetch: global.fetch, isPdfUrl: global.isPdfUrl, extract: global.extractPdfText, timeout: AbortSignal.timeout };
    global.isPdfUrl = (u) => /\.pdf($|[?#])/i.test(u);
    global.extractPdfText = async () => ({ text: "PDF text", pageCount: 1 });
    global.fetch = fetchImpl;
    // Temps d'espera curt per al test (el real és de minuts).
    AbortSignal.timeout = () => prev.timeout.call(AbortSignal, 20);
    global.ext = makeExt({ tabs: [pdfTab], permissionGranted: true });
    // El temporitzador d'AbortSignal.timeout de Node no manté viu el bucle d'esdeveniments.
    // Un de sol i acotat: sense el fix, el test falla en uns segons en lloc de penjar-se.
    const keepAlive = setTimeout(() => {}, 2500);
    try { await fn(); } finally {
        clearTimeout(keepAlive);
        global.fetch = prev.fetch; global.isPdfUrl = prev.isPdfUrl;
        global.extractPdfText = prev.extract; AbortSignal.timeout = prev.timeout;
    }
}

test("getPageContent - PDF remot que no respon: error de temps esgotat, no espera per sempre", { timeout: 3000 }, async () => {
    let calls = 0;
    const hang = (url, opts) => new Promise((_, reject) => {
        calls++;
        opts?.signal?.addEventListener("abort", () => reject(opts.signal.reason));
    });
    await withPdfTab(hang, async () => {
        await assert.rejects(getPageContent(), /\[PDF-018\]/);
        assert.equal(calls, 1, "en esgotar-se el temps no s'ha de tornar a provar (seria una segona espera)");
    });
});

test("getPageContent - reintent del PDF amb Content-Length massa gran: no es baixa", { timeout: 3000 }, async () => {
    let calls = 0, bodyRead = false;
    const fetchImpl = async () => {
        calls++;
        if (calls === 1) throw new TypeError("NetworkError (CORS)");
        return {
            ok: true,
            headers: { get: (h) => (h.toLowerCase() === "content-length" ? String(200 * 1024 * 1024) : null) },
            arrayBuffer: async () => { bodyRead = true; return new ArrayBuffer(8); },
        };
    };
    await withPdfTab(fetchImpl, async () => {
        await assert.rejects(getPageContent(), /\[PDF-017\]/);
        assert.equal(bodyRead, false, "no s'ha de llegir el cos d'un PDF que ja declara més de 100 MB");
    });
});
