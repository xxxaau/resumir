import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createStorageMock } from "./helpers/storage-mock.mjs";

const require = createRequire(import.meta.url);

// Storage com el real: get() retorna còpies i cada operació és asíncrona de veritat.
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
const { saveSummaryCache, deleteSummaryCache, getCacheKey, saveUsageStats } = require("../sidebar/cache.js");

test("cache: dos desats simultanis no es trepitgen l'índex", async () => {
    inner._clear();
    const urls = ["https://a.com", "https://b.com", "https://c.com"];
    await Promise.all(urls.map(u => saveSummaryCache(u, "T", "R", "m", 1, 1)));
    const index = inner._dump()["summary_cache_index"] || inner._dump()[Object.keys(inner._dump()).find(k => /index/i.test(k))];
    for (const u of urls) assert.ok(index.includes(getCacheKey(u, "summary")), `l'índex ha de tenir ${u}`);
});

test("saveUsageStats: dos desats simultanis no es trepitgen", async () => {
    inner._clear();
    await Promise.all([
        saveUsageStats(10, 5, "summary", "m", 100, "A", "https://a.com"),
        saveUsageStats(20, 7, "deepdive", "m", 100, "B", "https://b.com"),
    ]);
    const dump = inner._dump();
    assert.equal(dump.stats.articles, 2, "les dues generacions compten");
    assert.equal(dump.stats.tokens, 42, "10+5+20+7");
    assert.equal(dump.usageHistory.length, 2, "les dues entrades hi són");
});

test("cache: un desat i un esborrat simultanis deixen l'índex coherent", async () => {
    inner._clear();
    await saveSummaryCache("https://old.com", "T", "R", "m", 1, 1);
    await Promise.all([
        saveSummaryCache("https://new.com", "T", "R", "m", 1, 1),
        deleteSummaryCache("https://old.com", "summary"),
    ]);
    const dump = inner._dump();
    const index = dump[Object.keys(dump).find(k => /index/i.test(k))];
    assert.ok(index.includes(getCacheKey("https://new.com", "summary")));
    assert.ok(!index.includes(getCacheKey("https://old.com", "summary")));
});

test("cache: tornar a desar un resum el passa al final de l'índex (no s'esborra el primer)", async () => {
    inner._clear();
    await saveSummaryCache("https://a.com", "T", "R", "m", 1, 1);
    await saveSummaryCache("https://b.com", "T", "R", "m", 1, 1);
    await saveSummaryCache("https://a.com", "T", "R2", "m", 1, 1);
    const index = inner._dump()["summary_cache_index"];
    assert.deepEqual(index, [getCacheKey("https://b.com", "summary"), getCacheKey("https://a.com", "summary")]);
});

test("cache: en arribar al límit, el resum regenerat sobreviu i s'esborra el més antic", async () => {
    inner._clear();
    const keys = Array.from({ length: 500 }, (_, i) => getCacheKey(`https://s${i}.com`, "summary"));
    await inner.set({ summary_cache_index: [...keys] });
    await saveSummaryCache("https://s0.com", "T", "R", "m", 1, 1);   // regenera el més antic
    await saveSummaryCache("https://nou.com", "T", "R", "m", 1, 1);  // la 501a: n'ha de sortir una
    const index = inner._dump()["summary_cache_index"];
    assert.equal(index.length, 500);
    assert.ok(index.includes(keys[0]), "el resum acabat de regenerar no s'ha d'esborrar");
    assert.ok(!index.includes(keys[1]), "s'ha d'esborrar el més antic de debò");
});
