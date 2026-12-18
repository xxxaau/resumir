/* global chrome, window, document, MutationObserver, requestAnimationFrame */
/**
 * scripts/perf-baseline.mjs
 * Línia de base de rendiment en un Chromium REAL amb el build de PRODUCCIÓ carregat:
 * obertura del panell (ready / models carregats) i temps del resum (clic → petició a
 * Gemini → primera paraula → UI acabada → desat) per a un article i un PDF.
 * Gemini i les pàgines estan simulats: mesura l'overhead propi, no la latència del model.
 * Tots els temps es prenen amb el rellotge de la pàgina (performance.now()), mai des de Node.
 *
 * Ús:  npm run perf:baseline [-- --iter=10 --rebuild --dev --real]
 *   --iter=N    iteracions per escenari (per defecte 10, més 1 d'escalfament)
 *   --rebuild   refà el ZIP de Chromium encara que n'hi hagi un d'actual
 *   --dev       mesura també build_chromium_dev/ (no bundlejat), per comparar
 *   --real      Gemini real amb GEMINI_API_KEY (3 iteracions; consumeix quota)
 * Env: CHROMIUM_PATH (executable alternatiu).
 * No forma part de `npm test` (necessita un navegador). Límits: vegeu l'informe final.
 */
import { chromium } from "playwright";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { execFileSync, execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const a = argv.find(x => x.startsWith(`--${n}=`)); return a ? a.split("=")[1] : d; };
const REAL = flag("real");
const ITER = REAL ? 3 : Math.max(1, parseInt(opt("iter", "10"), 10));
const REAL_KEY = process.env.GEMINI_API_KEY || "";
if (REAL && !REAL_KEY) { console.error("--real necessita GEMINI_API_KEY a l'entorn"); process.exit(1); }
const FAKE_KEY = "AIzaPERF_KEY_1234567890123456789012345";
const KEY = REAL ? REAL_KEY : FAKE_KEY;
const MARK = "MARCAPERF";
const URLS = { article: "https://example.com/article", pdf: "https://example.com/doc.pdf" };
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "resumir-perf-"));
// Amb --real no hi ha escalfament: cada clic gasta quota (ITER per escenari, 2 escenaris per tipus).
const WARM = REAL ? 0 : 1;
const PREVIEW_WAIT_MS = 2500; // > cursa de 2 s del preload lleuger (sidebar.js)

// ---------- Neteja garantida (també amb timeout o Ctrl+C): la clau real viu al perfil ----------
const openContexts = new Set();
let cleaned = false;
let cleaning = null;
// A Windows, Chrome/Crashpad poden retenir fitxers del perfil just després de tancar: reintents.
// `cleaned` només es marca si l'esborrat ha anat bé; si no, s'avisa amb la ruta.
function cleanup() {
    if (cleaned) return Promise.resolve();
    if (cleaning) return cleaning;
    cleaning = (async () => {
        for (const c of openContexts) await c.close().catch(() => {});
        openContexts.clear();
        try {
            fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
            cleaned = true;
        } catch (e) {
            console.error(`\n!!! No s'ha pogut esborrar ${WORK} (${e.code || e.message}). Esborra'l a mà: ${REAL ? "CONTÉ LA CLAU REAL." : "conté perfils de prova."}`);
        } finally {
            cleaning = null;
        }
    })();
    return cleaning;
}
const bail = (msg) => { console.error(msg); cleanup().finally(() => process.exit(1)); };
const TIMEOUT_MIN = 5 + Math.ceil(ITER * 0.6) * (flag("dev") ? 2 : 1);
const globalTimer = setTimeout(() => bail(`Timeout global (${TIMEOUT_MIN} min)`), TIMEOUT_MIN * 60 * 1000);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => bail(`Interromput (${sig})`));
process.on("uncaughtException", e => bail(`Error no capturat: ${e.stack || e.message}`));
process.on("unhandledRejection", e => bail(`Promesa rebutjada: ${(e && e.stack) || e}`));

// ---------- Fixtures generades (cap fitxer al repo) ----------
const PARA = "La fusió nuclear imita el procés que alimenta les estrelles. Els investigadors han obtingut resultats prometedors amb el confinament magnètic del plasma a temperatures extremes, i ara estudien com mantenir-lo estable durant més temps.";
const ARTICLE = `<!doctype html><html lang="ca"><head><meta charset="utf-8"><title>Article de prova</title></head><body><header><nav>Inici · Ciència</nav></header><article><h1>Article de prova</h1>${`<p>${PARA}</p>`.repeat(90)}</article><footer>Peu</footer></body></html>`;

function makePdf(pages = 3) {
    const objs = [];
    const add = (s) => { objs.push(s); return objs.length; };
    const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    const pagesId = objs.length + 1 + pages * 2; // reservat: després de pàgines i continguts
    const kids = [];
    for (let p = 0; p < pages; p++) {
        const lines = [];
        for (let i = 0; i < 40; i++) lines.push(`(Pagina ${p + 1} linia ${i + 1}: la fusio nuclear imita les estrelles i el plasma es confina.) Tj T*`);
        const stream = `BT /F1 10 Tf 12 TL 40 780 Td ${lines.join(" ")} ET`;
        const content = add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
        kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
    }
    add(`<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(" ")}] /Count ${pages} >>`);
    const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
    let out = "%PDF-1.4\n";
    const offs = [];
    objs.forEach((o, i) => { offs.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(out);
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, "latin1");
}
const PDF = makePdf();
const sse = () => [`${MARK} La fusió `, "nuclear imita les estrelles.\n\n### Punts clau\n", "- Confinament magnètic del plasma\n- Resultats prometedors"]
    .map((t, i, a) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }], ...(i === a.length - 1 ? { usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 60 } } : {}) })}\n\n`).join("");

// ---------- Build de producció (ZIP reutilitzat si és fresc) ----------
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
// build.mjs posa nom al ZIP amb la versió de manifest.base.json, no la de package.json.
const BASE_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.base.json"), "utf8")).version;
const ZIP = path.join(ROOT, "build", `resumir-contingut-v${BASE_VERSION}-chromium.zip`);
function newestMtime(p) {
    if (!fs.existsSync(p)) return 0;
    const st = fs.statSync(p);
    if (!st.isDirectory()) return st.mtimeMs;
    return Math.max(0, ...fs.readdirSync(p).map(n => newestMtime(path.join(p, n))));
}
const BUILD_INPUTS = ["sidebar", "shared", "vendor", "options", "icons", "ext.js", "background.js", "Readability.js", "theme.js",
    "manifest.base.json", "manifest.chromium.patch.json", "manifest.chromium.prod.patch.json",
    "scripts/build.mjs", "scripts/build-sidebar-bundle.mjs", "scripts/build-chromium-bundle.mjs"];
const PROD_DIR = path.join(WORK, "prod");
function prepareProdBuild() {
    const srcMtime = Math.max(...BUILD_INPUTS.map(p => newestMtime(path.join(ROOT, p))));
    const zipStale = !fs.existsSync(ZIP) || fs.statSync(ZIP).mtimeMs < srcMtime;
    if (flag("rebuild") || zipStale) {
        console.log(`${zipStale ? "ZIP absent o més antic que el codi" : "--rebuild"}: npm run build:chromium (sobreescriu ${path.relative(ROOT, ZIP)})`);
        try { execSync("npm run build:chromium", { cwd: ROOT, stdio: "inherit" }); } catch { throw new Error("Ha fallat `npm run build:chromium` (manifest.base.json en mode DEV? Prova `npm run prod`)."); }
        if (!fs.existsSync(ZIP)) throw new Error(`El build no ha generat ${path.relative(ROOT, ZIP)}`);
    }
    fs.mkdirSync(PROD_DIR);
    // A Windows, el `tar` del PATH pot ser el GNU de Git Bash (no llegeix ZIP): bsdtar explícit.
    const tar = process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
    try { execFileSync(tar, ["-xf", ZIP, "-C", PROD_DIR]); } catch (e) { throw new Error(`No s'ha pogut descomprimir el ZIP amb ${tar}: ${e.message}`, { cause: e }); }
}
const gitDescribe = (() => { try { return execSync("git describe --always --dirty", { cwd: ROOT }).toString().trim(); } catch { return "?"; } })();

// ---------- Navegador ----------
function findChromium() {
    if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
    if (fs.existsSync(chromium.executablePath())) return chromium.executablePath();
    const roots = [path.join(process.env.LOCALAPPDATA || "", "ms-playwright"), path.join(os.homedir(), "Library", "Caches", "ms-playwright"), path.join(os.homedir(), ".cache", "ms-playwright")];
    for (const r of roots) {
        if (!fs.existsSync(r)) continue;
        for (const d of fs.readdirSync(r).filter(n => /^chromium-\d+$/.test(n)).sort((a, b) => b.split("-")[1] - a.split("-")[1])) {
            const mac = (dir) => path.join(r, d, dir, "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing");
            for (const exe of [path.join(r, d, "chrome-win64", "chrome.exe"), mac("chrome-mac-arm64"), mac("chrome-mac-x64"), mac("chrome-mac"), path.join(r, d, "chrome-linux64", "chrome"), path.join(r, d, "chrome-linux", "chrome")]) {
                if (fs.existsSync(exe)) return exe;
            }
        }
    }
    return null;
}
const EXE = findChromium();

let profileN = 0;
async function launch(extDir) {
    const ctx = await chromium.launchPersistentContext(path.join(WORK, `profile-${++profileN}`), {
        headless: false,
        executablePath: EXE,
        args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, "--headless=new"],
    });
    openContexts.add(ctx);
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
    const id = new URL(sw.url()).host;
    const state = { gemini: 0, pdfGets: 0, unrouted: [], intercepted: new WeakSet() };
    await ctx.route("https://generativelanguage.googleapis.com/**", route => {
        state.intercepted.add(route.request());
        if (route.request().url().includes("streamGenerateContent")) state.gemini++;
        if (REAL) return route.continue();
        if (route.request().url().includes("streamGenerateContent")) return route.fulfill({ status: 200, contentType: "text/event-stream", body: sse() });
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ models: [] }) });
    });
    await ctx.route("https://example.com/**", route => {
        const req = route.request();
        state.intercepted.add(req);
        if (new URL(req.url()).pathname.endsWith(".pdf")) {
            if (req.method() === "GET") state.pdfGets++;
            return route.fulfill({ status: 200, contentType: "application/pdf", body: req.method() === "HEAD" ? "" : PDF });
        }
        return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: req.method() === "HEAD" ? "" : ARTICLE });
    });
    const guard = (req) => {
        const u = req.url();
        if (!/^https?:/.test(u) || state.intercepted.has(req)) return;
        if (REAL && u.startsWith("https://generativelanguage.googleapis.com/")) return;
        state.unrouted.push(u);
    };
    ctx.on("requestfinished", guard);
    ctx.on("requestfailed", guard);
    const tab = await ctx.newPage(); // pestanya HTML real: l'executeScript del preload hi injecta
    await tab.goto(URLS.article);
    const tabInfo = await sw.evaluate(async () => (await chrome.tabs.query({ url: "https://example.com/*" }))[0]);
    return { ctx, sw, id, state, tabInfo };
}

async function seed(env, urls) {
    await env.sw.evaluate(async ({ key, urls }) => {
        await chrome.storage.local.set({ apiKey: key });
        const keys = urls.map(u => `summary_cache:${u}:summary`);
        await chrome.storage.local.remove(keys);
        const { summary_cache_index: idx } = await chrome.storage.local.get("summary_cache_index");
        if (Array.isArray(idx)) await chrome.storage.local.set({ summary_cache_index: idx.filter(k => !keys.includes(typeof k === "string" ? k : k && k.key)) });
    }, { key: KEY, urls });
}

// Instrumentació dins de sidebar.html (rellotge de la pàgina). L'URL de l'escenari entra com a
// argument perquè sobrevisqui a cada pàgina nova (no es pot canviar a mitja iteració).
function instrument({ tab, mark }) {
    const q = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (info) => (info && info.active ? [tab] : q(info));
    const P = window.__perf = { fetches: [], longtasks: [], click: null };
    const of = window.fetch.bind(window);
    window.fetch = async (input, init) => {
        const u = typeof input === "string" ? input : input.url;
        const rec = { url: u.split("?")[0], method: (init && init.method) || "GET", start: performance.now(), end: null };
        P.fetches.push(rec);
        try { return await of(input, init); } finally { rec.end = performance.now(); }
    };
    try { new PerformanceObserver(l => l.getEntries().forEach(e => P.longtasks.push({ start: e.startTime, dur: e.duration }))).observe({ type: "longtask", buffered: true }); } catch { /* sense suport */ }
    const vis = (el) => !!el && el.checkVisibility();
    const check = () => {
        const now = performance.now();
        if (P.ready == null && vis(document.getElementById("idle-state"))) { P.ready = -1; requestAnimationFrame(() => { P.ready = performance.now(); }); }
        const sel = document.getElementById("model-select");
        if (P.readyModels == null && sel && [...sel.options].some(o => o.value) && ![...sel.options].some(o => /Carregant/.test(o.textContent))) P.readyModels = now;
        const c = P.click;
        if (!c) return;
        const btn = document.getElementById("summarizeBtn");
        if (btn && btn.classList.contains("stop-btn")) c.sawStop = true;
        else if (c.sawStop && c.uiDone == null) c.uiDone = now;
        const content = document.getElementById("content");
        // Només després que comenci la generació: en un clic repetit, #content encara té el resum anterior.
        if (c.sawStop && c.first == null && content && content.textContent.includes(mark)) c.first = now;
        const prov = document.getElementById("provenance");
        if (prov && prov.classList.contains("hidden")) c.provHidden = true;
        else if (c.provHidden && c.saved == null && vis(prov)) c.saved = now;
    };
    document.addEventListener("DOMContentLoaded", () => {
        new MutationObserver(check).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
        check();
    });
    document.addEventListener("click", (e) => {
        if (e.target.closest && e.target.closest("#summarizeBtn")) P.click = { t0: performance.now(), sawStop: false, provHidden: false };
    }, true);
}

async function openSidebar(env, url) {
    const page = await env.ctx.newPage();
    await page.setViewportSize({ width: 380, height: 780 });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(instrument, { tab: { ...env.tabInfo, url, active: true }, mark: MARK });
    const cdp = await env.ctx.newCDPSession(page);
    await cdp.send("Performance.enable");
    const metric = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
    const before = await metric();
    await page.goto(`chrome-extension://${env.id}/sidebar/sidebar.html`);
    await page.waitForFunction(() => window.__perf.ready > 0 && window.__perf.readyModels != null, null, { timeout: 15000 });
    const after = await metric();
    const nav = await page.evaluate(() => {
        const n = performance.getEntriesByType("navigation")[0];
        const res = performance.getEntriesByType("resource").map(r => ({ name: r.name.replace(/^chrome-extension:\/\/[^/]+\//, ""), dur: r.duration, size: r.decodedBodySize }));
        return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, ready: window.__perf.ready, readyModels: window.__perf.readyModels, longtasks: window.__perf.longtasks.length, longtaskMs: window.__perf.longtasks.reduce((s, l) => s + l.dur, 0), res };
    });
    nav.scriptMs = (after.ScriptDuration - before.ScriptDuration) * 1000;
    nav.taskMs = (after.TaskDuration - before.TaskDuration) * 1000;
    nav.heapMB = after.JSHeapUsedSize / 1048576;
    return { page, nav, errors };
}

async function clickAndWait(env, page, url) {
    await seed(env, [url]);
    const g0 = env.state.gemini;
    await page.click("#summarizeBtn");
    await page.waitForFunction(() => { const c = window.__perf.click; return c && c.saved != null && c.uiDone != null && c.first != null; }, null, { timeout: REAL ? 90000 : 30000 });
    const r = await page.evaluate(() => {
        const P = window.__perf, c = P.click;
        const after = P.fetches.filter(f => f.start >= c.t0);
        const gem = after.find(f => f.url.includes("streamGenerateContent"));
        const pdf = after.find(f => f.url.endsWith(".pdf") && f.method === "GET");
        const head = after.find(f => f.method === "HEAD");
        return { reqMs: gem ? gem.start - c.t0 : null, firstMs: c.first - c.t0, uiDoneMs: c.uiDone - c.t0, savedMs: c.saved - c.t0, pdfHeadersMs: pdf && pdf.end ? pdf.end - pdf.start : null, pdfToReqMs: pdf && gem ? gem.start - pdf.start : null, headMs: head && head.end ? head.end - head.start : null };
    });
    r.valid = env.state.gemini === g0 + 1;
    return r;
}

// ---------- Estadística ----------
const pct = (xs, p) => { const s = xs.filter(x => typeof x === "number").sort((a, b) => a - b); if (!s.length) return null; return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };
const summarize = (rows, keys) => Object.fromEntries(keys.map(k => [k, { med: pct(rows.map(r => r[k]), 0.5), p90: pct(rows.map(r => r[k]), 0.9) }]));
const fmt = (v) => (v == null ? "—" : v < 20 && !Number.isInteger(v) ? v.toFixed(1) : `${Math.round(v)}`);
const OPEN_KEYS = ["dcl", "load", "ready", "readyModels", "scriptMs", "taskMs", "longtaskMs", "heapMB"];
const CLICK_KEYS = ["reqMs", "firstMs", "uiDoneMs", "savedMs", "pdfHeadersMs", "pdfToReqMs", "headMs"];

// Chromium no dona Resource Timing per a chrome-extension://: si surt buit, es llisten els
// <script> de sidebar.html amb la mida al disc (sense durada).
function scriptsOf(extDir, res) {
    const sizeOf = (rel) => { const f = path.join(extDir, rel); return fs.existsSync(f) ? fs.statSync(f).size : 0; };
    if (res.some(r => /\.js$/.test(r.name))) return res.map(r => ({ ...r, size: r.size || sizeOf(r.name) }));
    const html = fs.readFileSync(path.join(extDir, "sidebar", "sidebar.html"), "utf8");
    return [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(m => {
        const rel = path.posix.normalize(path.posix.join("sidebar", m[1]));
        return { name: rel, dur: null, size: sizeOf(rel) };
    });
}

async function measureBuild(label, extDir) {
    const out = { label, firstRun: [], warmOpen: [], scripts: null, click: {}, invalid: [], errors: [] };
    // Primera execució: perfil nou (inclou onInstalled i migracions; no és un "fred" d'usuari).
    for (let i = 0; i < 3; i++) {
        const env = await launch(extDir);
        await seed(env, Object.values(URLS));
        const { page, nav, errors } = await openSidebar(env, URLS.article);
        out.firstRun.push(nav); out.errors.push(...errors);
        await page.close(); await env.ctx.close(); openContexts.delete(env.ctx);
    }
    const env = await launch(extDir);
    await seed(env, Object.values(URLS));
    // Obertura calenta: WARM escalfaments + ITER pàgines noves de sidebar.html
    for (let i = 0; i < ITER + WARM; i++) {
        const { page, nav, errors } = await openSidebar(env, URLS.article);
        if (i >= WARM) out.warmOpen.push(nav);
        out.errors.push(...errors);
        if (i === ITER + WARM - 1) out.scripts = scriptsOf(extDir, nav.res);
        await page.close();
    }
    for (const [kind, url] of Object.entries(URLS)) {
        // Primer clic després d'obrir (amb preload lleuger, si l'URL l'admet)
        const first = [];
        for (let i = 0; i < ITER + WARM; i++) {
            await seed(env, [url]);
            const { page, errors } = await openSidebar(env, url);
            await page.waitForTimeout(PREVIEW_WAIT_MS);
            const r = await clickAndWait(env, page, url);
            if (!r.valid) out.invalid.push(`${kind}/primer-clic #${i}`);
            if (i >= WARM) first.push(r);
            out.errors.push(...errors);
            await page.close();
        }
        // Clic repetit (sense preload; l'article inclou el HEAD)
        const repeat = [];
        const { page, errors } = await openSidebar(env, url);
        await page.waitForTimeout(PREVIEW_WAIT_MS);
        for (let i = 0; i < ITER + WARM; i++) {
            const r = await clickAndWait(env, page, url);
            if (!r.valid) out.invalid.push(`${kind}/repetit #${i}`);
            if (i >= WARM) repeat.push(r);
        }
        out.errors.push(...errors);
        await page.close();
        out.click[kind] = { first, repeat };
    }
    out.unrouted = env.state.unrouted;
    // Cada clic de PDF ha de descarregar el PDF (primer clic + repetit, escalfaments inclosos).
    out.pdfGets = env.state.pdfGets;
    out.pdfGetsExpected = 2 * (ITER + WARM);
    if (out.pdfGets !== out.pdfGetsExpected) out.invalid.push(`PDF descarregat ${out.pdfGets} vegades, s'esperaven ${out.pdfGetsExpected}`);
    out.browserVersion = (await env.sw.evaluate(() => navigator.userAgent)).match(/Chrome\/[\d.]+/)?.[0] || "?";
    await env.ctx.close(); openContexts.delete(env.ctx);
    return out;
}

function report(r) {
    console.log(`\n=== ${r.label} — ${r.browserVersion} ===`);
    const fr = summarize(r.firstRun, OPEN_KEYS), wo = summarize(r.warmOpen, OPEN_KEYS);
    console.log("Obertura del panell (ms; heap en MB)        mediana  p90  | primera execució (mediana de 3)");
    for (const k of OPEN_KEYS) console.log(`  ${k.padEnd(40)} ${fmt(wo[k].med).padStart(6)} ${fmt(wo[k].p90).padStart(5)}  | ${fmt(fr[k].med)}`);
    console.log("Scripts carregats en obrir (KB, ms):");
    for (const s of (r.scripts || []).filter(s => /\.js$/.test(s.name))) console.log(`  ${s.name.padEnd(40)} ${String(Math.round(s.size / 1024)).padStart(6)} KB ${fmt(s.dur).padStart(5)} ms`);
    for (const [kind, { first, repeat }] of Object.entries(r.click)) {
        const a = summarize(first, CLICK_KEYS), b = summarize(repeat, CLICK_KEYS);
        console.log(`Resum ${kind} (ms des del clic)        primer clic med/p90 | repetit med/p90`);
        for (const k of CLICK_KEYS) console.log(`  ${k.padEnd(36)} ${fmt(a[k].med).padStart(6)} ${fmt(a[k].p90).padStart(5)} | ${fmt(b[k].med).padStart(6)} ${fmt(b[k].p90).padStart(5)}`);
    }
    if (r.invalid.length) console.log(`INVÀLID (petició a Gemini o descàrrega de PDF que no s'ha fet; la cache ha servit?): ${r.invalid.join(", ")}`);
    if (r.unrouted.length) console.log(`INVÀLID: peticions no interceptades: ${[...new Set(r.unrouted)].join(", ")}`);
    if (r.errors.length) console.log(`Errors de pàgina (${r.errors.length}): ${[...new Set(r.errors)].slice(0, 5).join(" | ")}`);
}

try {
    if (!EXE) throw new Error("No trobo cap Chromium: defineix CHROMIUM_PATH o fes `npx playwright install chromium`");
    prepareProdBuild();
    const results = [await measureBuild("prod (ZIP)", PROD_DIR)];
    if (flag("dev")) {
        if (!fs.existsSync(path.join(ROOT, "build_chromium_dev"))) console.log("--dev: falta build_chromium_dev (npm run dev:chromium)");
        else results.push(await measureBuild("dev (sense bundle)", path.join(ROOT, "build_chromium_dev")));
    }
    results.forEach(report);
    console.log(`\nLímits: sidebar.html carregat com a pestanya (no inclou crear el side panel); headless amb
renderitzat per programari (pintat orientatiu); ${REAL ? "Gemini REAL (inclou xarxa i model)" : "Gemini simulat: l'SSE arriba d'un cop, firstMs NO és latència de streaming"};
només Chromium. reqMs = clic → surt la petició a Gemini (extracció + preparació).
uiDoneMs = el botó deixa d'estar en «Aturar»; savedMs = surt la línia de procedència (inclou desar cache i estadístiques).
pdfHeadersMs = fetch del PDF fins a les capçaleres; pdfToReqMs = inici del fetch del PDF → petició a Gemini (descàrrega + pdf.js).
scriptMs/taskMs = deltes de CDP Performance.getMetrics del procés de la pàgina (orientatius: el procés de l'extensió és compartit).`);
    const meta = { version: pkg.version, manifestVersion: BASE_VERSION, git: gitDescribe, zip: path.basename(ZIP), zipMtime: new Date(fs.statSync(ZIP).mtimeMs).toISOString(), date: new Date().toISOString(), iter: ITER, real: REAL, exe: EXE };
    const outFile = path.join(os.tmpdir(), `resumir-perf-${Date.now()}.json`);
    fs.writeFileSync(outFile, JSON.stringify({ meta, results }, null, 2));
    console.log(`\nJSON: ${outFile}`);
    const bad = results.some(r => r.invalid.length || r.unrouted.length);
    clearTimeout(globalTimer);
    await cleanup();
    process.exit(bad ? 1 : 0);
} catch (e) {
    bail(`Error: ${e.stack || e.message}`);
}
