/**
 * tests/background.test.mjs
 * Tests unitaris per a background.js
 * Execució: node --test tests/background.test.mjs
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createStorageMock } from "./helpers/storage-mock.mjs";

const require = createRequire(import.meta.url);

// ---------------------------------------------------------------------------
// Mock d'ext que captura els listeners registrats
// ---------------------------------------------------------------------------

const storageMock = createStorageMock();

const listeners = {
    actionClicked:    null,
    onInstalled:      null,
    menusClicked:     null,
    storageChanged:   null,
    command:          null,
};

const sidebarCalls = { toggle: [], open: [], setPanelBehavior: [] };
const menusCalls   = { removeAll: 0, create: [] };
const messageSent  = [];

global.ext = {
    action: {
        onClicked: { addListener: (fn) => { listeners.actionClicked = fn; } },
    },
    sidebar: {
        toggle:           async (wId) => { sidebarCalls.toggle.push(wId); },
        open:             async (wId) => { sidebarCalls.open.push(wId); return Promise.resolve(); },
        setPanelBehavior: async (opts) => { sidebarCalls.setPanelBehavior.push(opts); },
    },
    runtime: {
        onInstalled: { addListener: (fn) => { listeners.onInstalled = fn; } },
        sendMessage:  async (msg) => { messageSent.push(msg); },
        getBrowserInfo: null, // Firefox-only — null simula Chromium
    },
    commands: {
        onCommand: { addListener: (fn) => { listeners.command = fn; } },
    },
    menus: {
        onClicked:  { addListener: (fn) => { listeners.menusClicked = fn; } },
        removeAll:  async () => { menusCalls.removeAll++; },
        create:     (opts) => { menusCalls.create.push(opts); },
    },
    permissions: {
        request: async () => true,
    },
    storage: {
        local:     storageMock,
        onChanged: { addListener: (fn) => { listeners.storageChanged = fn; } },
    },
};

// (Re)carrega background.js simulant un navegador concret via ext.isFirefox
// (la detecció unificada que exposa ext.js).
function loadBackground({ firefox } = { firefox: false }) {
    listeners.actionClicked  = null;
    listeners.onInstalled    = null;
    listeners.menusClicked   = null;
    listeners.storageChanged = null;
    listeners.command = null;
    global.ext.isFirefox = firefox;
    delete require.cache[require.resolve("../background.js")];
    require("../background.js");
}

// Càrrega per defecte: Chromium
loadBackground({ firefox: false });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function resetCalls() {
    sidebarCalls.toggle.length = 0;
    sidebarCalls.open.length   = 0;
    sidebarCalls.setPanelBehavior.length = 0;
    menusCalls.removeAll = 0;
    menusCalls.create.length = 0;
    messageSent.length = 0;
    storageMock._clear();
}

// ---------------------------------------------------------------------------
// action.onClicked: Chromium obre natiu (sense listener); Firefox amb listener
// ---------------------------------------------------------------------------

test("background: a Chromium NO registra action.onClicked (l'obre el navegador)", () => {
    loadBackground({ firefox: false });
    assert.equal(listeners.actionClicked, null,
        "A Chromium el listener és mútuament excloent amb el toggle natiu — no s'ha de registrar");
});

test("background: a Chromium activa openPanelOnActionClick en carregar", () => {
    resetCalls();
    loadBackground({ firefox: false });
    assert.ok(sidebarCalls.setPanelBehavior.length >= 1,
        "setPanelBehavior s'ha de cridar en carregar");
    assert.deepEqual(sidebarCalls.setPanelBehavior.at(-1), { openPanelOnActionClick: true },
        "openPanelOnActionClick ha de ser true perquè el navegador obri el panell amb el clic");
});

test("background: a Firefox action.onClicked crida ext.sidebar.toggle", async () => {
    loadBackground({ firefox: true });
    resetCalls();
    assert.ok(listeners.actionClicked, "A Firefox el listener s'ha de registrar");
    await listeners.actionClicked({ windowId: 42 });
    assert.equal(sidebarCalls.toggle.length, 1, "sidebar.toggle ha de ser cridat una vegada");
    assert.equal(sidebarCalls.toggle[0], 42, "Ha de passar el windowId correcte");
    loadBackground({ firefox: false }); // restaura l'estat per defecte
});

// ---------------------------------------------------------------------------
// onInstalled (reason: install) → setPanelBehavior + removeAll + create menus
// ---------------------------------------------------------------------------

test("background: onInstalled (install) → setPanelBehavior + menus creats", async () => {
    resetCalls();
    assert.ok(listeners.onInstalled, "El listener onInstalled ha d'estar registrat");
    await listeners.onInstalled({ reason: "install" });

    assert.equal(sidebarCalls.setPanelBehavior.length, 1,
        "setPanelBehavior ha de ser cridat a onInstalled");
    assert.ok(menusCalls.removeAll >= 1, "removeAll ha de ser cridat");
    const ids = menusCalls.create.map(m => m.id);
    assert.ok(ids.includes("summarize-selection"), "Ha de crear el menú summarize-selection");
    assert.ok(ids.includes("summarize-page"),      "Ha de crear el menú summarize-page");
});

test("background: onInstalled (update) → menus recreats sense petició de permisos", async () => {
    resetCalls();
    await listeners.onInstalled({ reason: "update" });
    const ids = menusCalls.create.map(m => m.id);
    assert.ok(ids.includes("summarize-selection"), "Ha de recrear el menú summarize-selection");
    assert.ok(ids.includes("summarize-page"),      "Ha de recrear el menú summarize-page");
});

// ---------------------------------------------------------------------------
// menus.onClicked → summarize-selection
// ---------------------------------------------------------------------------

test("background: menú summarize-selection → desa pendingSummary i envia missatge", async () => {
    resetCalls();
    assert.ok(listeners.menusClicked, "El listener menusClicked ha d'estar registrat");

    await listeners.menusClicked(
        { menuItemId: "summarize-selection", selectionText: "Text seleccionat" },
        { windowId: 1, url: "https://example.com" }
    );

    // Ha d'haver obert la sidebar
    assert.equal(sidebarCalls.open.length, 1, "sidebar.open ha de ser cridat");

    // Ha de desar el pendingSummary
    const stored = await storageMock.get("pendingSummary");
    assert.equal(stored.pendingSummary.type, "selection");
    assert.equal(stored.pendingSummary.content, "Text seleccionat");
    assert.equal(stored.pendingSummary.windowId, 1, "ha de portar la finestra d'origen");
    assert.equal(typeof stored.pendingSummary.ts, "number", "ha de portar l'instant del trigger");

    // Ha d'haver enviat el missatge
    assert.equal(messageSent.length, 1, "sendMessage ha de ser cridat");
    assert.equal(messageSent[0].action, "trigger_summary");
    assert.equal(messageSent[0].data.type, "selection");
    assert.equal(messageSent[0].data.content, "Text seleccionat");
});

test("background: menú summarize-selection sense text obre sidebar però no desa ni envia", async () => {
    resetCalls();
    await listeners.menusClicked(
        { menuItemId: "summarize-selection", selectionText: "" },
        { windowId: 1 }
    );
    // La sidebar s'obre igualment (preservar user gesture token) però no es desa res
    const stored = await storageMock.get("pendingSummary");
    assert.equal(stored.pendingSummary, undefined, "pendingSummary NO s'ha de desar sense text");
    assert.equal(messageSent.length, 0, "sendMessage NO s'ha d'enviar sense text");
});

// ---------------------------------------------------------------------------
// Regressió: si ext.sidebar.open() falla i no hi ha text seleccionat, el
// handler fa `return` abans d'arribar mai a l'`await openPromise` de sota —
// sense un .catch() adjuntat a la creació, això deixava un rebuig de
// promesa no gestionat.
// ---------------------------------------------------------------------------

test("background: summarize-selection sense text no deixa cap rebuig no gestionat si sidebar.open falla", async () => {
    resetCalls();
    let unhandled = null;
    const onUnhandled = (reason) => { unhandled = reason; };
    process.on("unhandledRejection", onUnhandled);

    const originalOpen = global.ext.sidebar.open;
    global.ext.sidebar.open = async () => { throw new Error("open failed"); };
    try {
        await listeners.menusClicked(
            { menuItemId: "summarize-selection", selectionText: "" },
            { windowId: 1 }
        );
        // Un tick perquè un rebuig no gestionat es dispari si n'hi hagués.
        await new Promise(r => setTimeout(r, 0));
        assert.equal(unhandled, null,
            `No hi hauria d'haver cap rebuig de promesa no gestionat, hi ha: ${unhandled}`);
    } finally {
        global.ext.sidebar.open = originalOpen;
        process.off("unhandledRejection", onUnhandled);
    }
});

// ---------------------------------------------------------------------------
// menus.onClicked → summarize-page
// ---------------------------------------------------------------------------

test("background: menú summarize-page → desa pendingSummary i envia missatge", async () => {
    resetCalls();
    await listeners.menusClicked(
        { menuItemId: "summarize-page" },
        { windowId: 2, url: "https://example.com/page" }
    );

    assert.equal(sidebarCalls.open.length, 1, "sidebar.open ha de ser cridat");

    const stored = await storageMock.get("pendingSummary");
    assert.equal(stored.pendingSummary.type, "page");
    assert.equal(stored.pendingSummary.url, "https://example.com/page");
    assert.equal(stored.pendingSummary.windowId, 2, "ha de portar la finestra d'origen");
    assert.equal(typeof stored.pendingSummary.ts, "number", "ha de portar l'instant del trigger");

    assert.equal(messageSent[0].data.type, "page");
    assert.equal(messageSent[0].data.url,  "https://example.com/page");
});

// ---------------------------------------------------------------------------
// storage.onChanged → obre sidebar quan arriba pendingCacheLoad
// ---------------------------------------------------------------------------

test("background: storage.onChanged obre sidebar quan pendingCacheLoad canvia", async () => {
    resetCalls();
    assert.ok(listeners.storageChanged, "El listener storageChanged ha d'estar registrat");

    listeners.storageChanged(
        { pendingCacheLoad: { newValue: "https://example.com/cached" } },
        "local"
    );
    // open() és async; donem un tick perquè s'executi
    await new Promise(r => setTimeout(r, 10));

    assert.equal(sidebarCalls.open.length, 1, "sidebar.open ha de ser cridat amb pendingCacheLoad");
});

test("background: storage.onChanged ignora canvis que no són pendingCacheLoad", async () => {
    resetCalls();
    listeners.storageChanged(
        { apiKey: { newValue: "nova-clau" } },
        "local"
    );
    await new Promise(r => setTimeout(r, 10));
    assert.equal(sidebarCalls.open.length, 0, "sidebar.open NO s'ha de cridar");
});

test("background: storage.onChanged ignora area sync", async () => {
    resetCalls();
    listeners.storageChanged(
        { pendingCacheLoad: { newValue: "val" } },
        "sync"
    );
    await new Promise(r => setTimeout(r, 10));
    assert.equal(sidebarCalls.open.length, 0, "sidebar.open NO s'ha de cridar per area sync");
});

// ---------------------------------------------------------------------------
// commands.onCommand: la drecera obre la sidebar i demana resumir la pàgina
// ---------------------------------------------------------------------------

test("background: la drecera summarize-page obre la sidebar i demana el resum", async () => {
    loadBackground({ firefox: false });
    resetCalls();
    assert.ok(listeners.command, "ha de registrar commands.onCommand");
    await listeners.command("summarize-page", { windowId: 7, url: "https://example.com/a" });
    assert.deepEqual(sidebarCalls.open, [7]);
    const sent = messageSent.at(-1);
    assert.equal(sent.action, "trigger_summary");
    assert.equal(sent.data.type, "page");
    assert.equal(sent.data.url, "https://example.com/a");
    assert.equal(sent.data.windowId, 7);
    const stored = await storageMock.get("pendingSummary");
    assert.equal(stored.pendingSummary.url, "https://example.com/a");
    assert.equal(stored.pendingSummary.windowId, 7);
});

test("background: una altra drecera no fa res", async () => {
    loadBackground({ firefox: false });
    resetCalls();
    await listeners.command("altra", { windowId: 7, url: "https://example.com/a" });
    assert.equal(sidebarCalls.open.length, 0);
});

test("background: menú contextual - títols clars i la pàgina no es duplica amb la selecció ni surt sobre enllaços/imatges", async () => {
    resetCalls();
    await listeners.onInstalled({ reason: "install" });
    const page = menusCalls.create.find(m => m.id === "summarize-page");
    const sel = menusCalls.create.find(m => m.id === "summarize-selection");
    assert.equal(page.title, "Resumir aquesta pàgina");
    assert.equal(sel.title, "Resumir la selecció");
    assert.ok(!page.contexts.includes("all"), "«all» el feia sortir sobre qualsevol element");
    assert.deepEqual([...page.contexts].sort(), ["frame", "page"]);
});

// ---------------------------------------------------------------------------
// Migració de privadesa: l'historial d'ús d'abans de la 2.7.3 conserva title/url
// ---------------------------------------------------------------------------

const OLD_HISTORY = [
    { date: "2026-11-01T10:00:00.000Z", model: "m1", inputTokens: 10, outputTokens: 5, type: "summary", latency: 100,
      title: "Article privat", url: "https://exemple.cat/secret?token=1" },
    { date: "2026-11-02T10:00:00.000Z", model: "m2", inputTokens: 20, outputTokens: 7, type: "deepdive", latency: 200,
      title: "Un altre", url: "https://exemple.cat/b" },
    { date: "2026-11-30T10:00:00.000Z", model: "m1", inputTokens: 1, outputTokens: 1, type: "summary", latency: 50 },
];

test("background: en actualitzar, treu title/url de l'usageHistory i esborra dailyStats", async () => {
    resetCalls();
    await storageMock.set({
        usageHistory: structuredClone(OLD_HISTORY),
        stats: { articles: 3, tokens: 44 },
        dailyStats: { "2026-11-01": { articles: 1 } },
    });
    await listeners.onInstalled({ reason: "update" });
    const s = storageMock._dump();
    assert.equal(s.usageHistory.length, 3, "no es perd cap entrada");
    for (const e of s.usageHistory) {
        assert.ok(!("title" in e) && !("url" in e), "cap entrada conserva títol ni URL");
    }
    assert.deepEqual(s.usageHistory[0], {
        date: "2026-11-01T10:00:00.000Z", model: "m1", inputTokens: 10, outputTokens: 5, type: "summary", latency: 100,
    }, "la resta de camps (les estadístiques) queden iguals");
    assert.deepEqual(s.stats, { articles: 3, tokens: 44 });
    assert.ok(!("dailyStats" in s), "dailyStats orfe esborrat");
    assert.equal(s.usageHistoryScrubbed, true);
});

test("background: la migració només s'executa una vegada (senyal usageHistoryScrubbed)", async () => {
    resetCalls();
    await storageMock.set({ usageHistoryScrubbed: true, usageHistory: structuredClone(OLD_HISTORY) });
    await listeners.onInstalled({ reason: "update" });
    assert.equal(storageMock._dump().usageHistory[0].title, "Article privat",
        "amb el senyal posat no es torna a recórrer l'historial");
});

test("background: la migració no s'executa en una instal·lació nova ni trenca els menús si falla", async () => {
    resetCalls();
    await storageMock.set({ usageHistory: structuredClone(OLD_HISTORY) });
    await listeners.onInstalled({ reason: "install" });
    assert.equal(storageMock._dump().usageHistory[0].title, "Article privat");

    resetCalls();
    const realGet = storageMock.get;
    storageMock.get = async () => { throw new Error("storage KO"); };
    try {
        await listeners.onInstalled({ reason: "update" });
    } finally {
        storageMock.get = realGet;
    }
    assert.ok(menusCalls.create.length >= 2, "els menús es creen encara que la migració falli");
});

test("background: el nom del lock de la migració és el mateix que el de saveUsageStats", () => {
    const fs = require("node:fs");
    const bgName = fs.readFileSync(require.resolve("../background.js"), "utf8").match(/USAGE_STATS_LOCK\s*=\s*"([^"]+)"/)?.[1];
    const cacheName = fs.readFileSync(require.resolve("../sidebar/cache.js"), "utf8").match(/STATS_LOCK_NAME\s*=\s*"([^"]+)"/)?.[1];
    assert.ok(bgName, "background.js ha de declarar el nom del lock");
    assert.equal(bgName, cacheName, "si difereixen, la migració i saveUsageStats ja no s'exclouen mútuament");
});

test("background: la migració esborra dailyStats abans de desar el senyal (un tall no el deixa orfe)", async () => {
    resetCalls();
    await storageMock.set({ usageHistory: structuredClone(OLD_HISTORY), dailyStats: { x: 1 } });
    const order = [];
    const realSet = storageMock.set, realRemove = storageMock.remove;
    storageMock.set = async (o) => { order.push("set:" + Object.keys(o).join(",")); return realSet(o); };
    storageMock.remove = async (k) => { order.push("remove:" + k); return realRemove(k); };
    try { await listeners.onInstalled({ reason: "update" }); } finally { storageMock.set = realSet; storageMock.remove = realRemove; }
    assert.ok(order.indexOf("remove:dailyStats") < order.findIndex(x => x.includes("usageHistoryScrubbed")), order.join(" | "));
});

// ---------------------------------------------------------------------------
// Regressió: amb storage.local ple, set() llança. Abans el handler petava
// abans del sendMessage i el resum no arrencava ni amb la barra ja oberta.
// ---------------------------------------------------------------------------

async function withFullStorage(fn) {
    const origSet = storageMock.set;
    storageMock.set = async () => { throw new Error("QUOTA_BYTES quota exceeded"); };
    const origError = console.error;
    console.error = () => {};
    try { await fn(); } finally { storageMock.set = origSet; console.error = origError; }
}

test("background: amb l'emmagatzematge ple, el menú de selecció envia igualment el missatge", async () => {
    resetCalls();
    await withFullStorage(() => listeners.menusClicked(
        { menuItemId: "summarize-selection", selectionText: "Text" },
        { windowId: 1, url: "https://example.com" }
    ));
    assert.equal(messageSent.length, 1);
    assert.equal(messageSent[0].action, "trigger_summary");
    assert.equal(messageSent[0].data.content, "Text");
});

test("background: amb l'emmagatzematge ple, el menú de pàgina i la drecera envien el missatge", async () => {
    resetCalls();
    await withFullStorage(async () => {
        await listeners.menusClicked({ menuItemId: "summarize-page" }, { windowId: 1, url: "https://example.com/a" });
        await listeners.command("summarize-page", { windowId: 1, url: "https://example.com/b" });
    });
    assert.deepEqual(messageSent.map(m => m.data.url), ["https://example.com/a", "https://example.com/b"]);
});
