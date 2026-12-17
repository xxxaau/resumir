# Vendor Libraries

> **A partir de la v2.2.9**, les llibreries de tercers per al mapa conceptual
> (`d3.min.js`, `markmap-lib.js`, `markmap-view.js`, ~627 KB) **han estat
> eliminades** i substituïdes per un renderitzador SVG natiu propi
> (`sidebar/markmap-native.js`).

## Vendors actius

Els fitxers vendoritzats al repositori són:

| Fitxer                       | Origen                                                    | Mida     | Llicència  |
|------------------------------|-----------------------------------------------------------|----------|------------|
| `Readability.js`             | [mozilla/readability](https://github.com/mozilla/readability) | ~100 KB  | Apache-2.0 |
| `vendor/pdf.min.mjs`         | [mozilla/pdf.js](https://github.com/mozilla/pdf.js) 6.5.438 (`pdfjs-dist`, build legacy) | ~540 KB | Apache-2.0 (`vendor/LICENSE_PDFJS`) |
| `vendor/pdf.worker.min.mjs`  | [mozilla/pdf.js](https://github.com/mozilla/pdf.js) 6.5.438 (`pdfjs-dist`, build legacy) | ~1.3 MB | Apache-2.0 |
| `vendor/wasm/jbig2_nowasm_fallback.js`   | `pdfjs-dist` 6.5.438 (`wasm/`) | ~130 KB | PDFium (BSD-3) + Apache-2.0 (`vendor/wasm/LICENSE_*JBIG2`) |
| `vendor/wasm/openjpeg_nowasm_fallback.js` | `pdfjs-dist` 6.5.438 (`wasm/`) | ~340 KB | OpenJPEG (BSD-2) + BSD (`vendor/wasm/LICENSE_*OPENJPEG`) |

Els hashes SHA-256 d'aquests fitxers estan registrats a
[`scripts/verify-vendor.mjs`](scripts/verify-vendor.mjs) i es verifiquen amb:

```bash
npm run vendor:verify
```

### pdf.js: d'on surt i com s'actualitza

Origen: `https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz`
(integritat npm `sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==`).
Es fa servir la build **legacy**: la moderna demana funcions que Chrome/Firefox 142 potser no tenen
(`Map.prototype.getOrInsertComputed`, `Math.sumPrecise`…); la legacy les porta amb polyfills de core-js.

| Fitxer del paquet | Copiat a | SHA-256 original (abans del pedaç) |
|---|---|---|
| `legacy/build/pdf.min.mjs` | `vendor/pdf.min.mjs` | `522ad2c83bc8a0010e7f0cc60d0892b77c8d2bf2c9702dc12288311d94270f42` |
| `legacy/build/pdf.worker.min.mjs` | `vendor/pdf.worker.min.mjs` | `b4c8353ded0d88d2e2009574a29eb4e0c3ff7e942ecdf51ef5f71566a9667f31` |
| `wasm/jbig2_nowasm_fallback.js` | `vendor/wasm/` | `70150223396487e1ccfef7eac61fc780074ad7fcc9e843b702a8a3bc23107494` (sense pedaç) |
| `wasm/openjpeg_nowasm_fallback.js` | `vendor/wasm/` | `2855f1590e7fd7abbbf204cd13a5c09d30c92fe2c9313fb72b64aa763fe8b4f3` (sense pedaç) |
| `LICENSE`, `wasm/LICENSE_{JBIG2,OPENJPEG,PDFJS_JBIG2,PDFJS_OPENJPEG}` | `vendor/LICENSE_PDFJS`, `vendor/wasm/` | — |

Pedaç AMO (`node scripts/patch-vendor-amo.mjs`): treu l'únic `Function("return this")()` de cada
fitxer `.mjs` (getter del global de core-js, darrere de `globalThis`, inabastable). Els hashes de
`scripts/verify-vendor.mjs` són els dels fitxers ja pedaçats.

Per què els decodificadors de `vendor/wasm/`: pdf.js 5+ decodifica les imatges JBIG2, CCITT i JPX amb
WebAssembly i, si no pot, importa aquests fitxers JS. La CSP de l'extensió no permet WebAssembly
(`'wasm-unsafe-eval'`), així que es passa `useWasm: false` + `wasmUrl`; sense els fitxers, aquestes
imatges no es dibuixen al visor (el text no en depèn).

Per actualitzar: baixa el `.tgz` de la versió nova (de fa més de dues setmanes), comprova'n la
integritat amb `npm view pdfjs-dist@X dist.integrity`, copia els fitxers de la taula, executa el
pedaç, actualitza `EXPECTED` a `scripts/verify-vendor.mjs` i aquesta secció, i prova en viu el resum
d'un PDF i el visor (text alineat i imatges JPX/JBIG2/CCITT) a Chromium i Firefox.

## Vendors històricament eliminats

| Versió eliminada | Fitxer            | Mida    | Motiu                                                 |
|------------------|-------------------|---------|-------------------------------------------------------|
| v2.2.9           | `d3.min.js`       | ~273 KB | Substituït per `markmap-native.js`                    |
| v2.2.9           | `markmap-lib.js`  | ~304 KB | Substituït per `markmap-native.js`                    |
| v2.2.9           | `markmap-view.js` | ~50 KB  | Substituït per `markmap-native.js`                    |
| Sense publicar   | `defuddle.js`     | ~571 KB | Twitter/X passa a scrape de tweets + `og:description` |

**Benefici de la substitució**:

- Reducció del paquet final de ~640 KB a ~150 KB (~76% menys).
- Zero warnings d'AMO (les llibreries originals contenien `eval()`/`Function()`
  i `innerHTML` dinàmic que disparaven 6 warnings de revisió).
- Auditabilitat completa: tot el codi de visualització és nostre i revisable.
