import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createStorageMock } from "./helpers/storage-mock.mjs";

const require = createRequire(import.meta.url);

// Dues barres laterals (dues finestres) són dues pàgines: cadascuna carrega la
// seva còpia de cache.js, però comparteixen storage.local i navigator.locks.
const inner = createStorageMock();
const tick = () => new Promise(r => setTimeout(r, 1));
global.ext = {
    storage: {
        local: {
            async get(k) { await tick(); return structuredClone(await inner.get(k)); },
            async set(o) { await tick(); return inner.set(structuredClone(o)); },
            async remove(k) { await tick(); return inner.remove(k); },
        },
    },
};
global.CONTENT_TYPES = [{ id: "summary" }, { id: "deepdive" }];

// Web Locks mínim: FIFO per nom, compartit entre les dues "pàgines".
const lockQueues = new Map();
const locks = {
    request(name, task) {
        const prev = lockQueues.get(name) || Promise.resolve();
        const run = prev.then(() => task({ name }), () => task({ name }));
        lockQueues.set(name, run.catch(() => {}));
        return run;
    },
};
// navigator és getter-only a Node 22+: cal defineProperty.
Object.defineProperty(global, "navigator", { configurable: true, get() { return { locks }; } });

function loadCachePage() {
    const path = require.resolve("../sidebar/cache.js");
    delete require.cache[path];
    return require(path);
}

test("cache: dues finestres desant alhora no perden cap entrada de l'índex", async () => {
    inner._clear();
    const pageA = loadCachePage();
    const pageB = loadCachePage();
    assert.notEqual(pageA.saveSummaryCache, pageB.saveSummaryCache, "han de ser dues instàncies del mòdul");
    await Promise.all([
        pageA.saveSummaryCache("https://a.com", "T", "R", "m", 1, 1),
        pageB.saveSummaryCache("https://b.com", "T", "R", "m", 1, 1),
    ]);
    const index = inner._dump()["summary_cache_index"];
    assert.ok(index.includes(pageA.getCacheKey("https://a.com", "summary")), "falta l'entrada de la finestra A");
    assert.ok(index.includes(pageA.getCacheKey("https://b.com", "summary")), "falta l'entrada de la finestra B");
});
