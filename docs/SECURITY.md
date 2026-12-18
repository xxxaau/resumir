# Política de Seguretat

## Reportar vulnerabilitats

Si descobreixes una vulnerabilitat de seguretat en aquesta extensió, **no obris una issue pública**. En lloc d'això, envia un email a:

```
sergi@xaudiera.xyz
```

Inclou:
- Descripció de la vulnerabilitat
- Passos per reproduir-la (si és possible)
- Impacte potencial
- Suggeriments de remei (opcional)

Tractaré el report amb confidencialitat i faré un esforç per abordar-lo ràpidament.

## Consideracions de seguretat

### Emmagatzematge de la clau API

- **Ubicació:** `storage.local` (no sincronitzada entre dispositius)
- **Transmissió:** Únicament a través de header `x-goog-api-key` a `generativelanguage.googleapis.com`
- **Visibilitat:** Mascarada als camps de configuració amb CSS (`-webkit-text-security`) sobre un camp de text, no `type="password"`: així el navegador no ofereix desar la clau al seu gestor de contrasenyes
- **NO:** Mai no es registra, no entra en URLs, no es sintetitza a l'IA

### Contingut de la pàgina

- **Origen:** Text extret de la pàgina activa
- **Protecció:** Embolcallat amb `<UNTRUSTED_CONTENT>` quan es passa a Gemini (aïlla-ho de les instruccions del sistema)
- **Renderitzat:** Via DOM API (`createElement`, `textContent`), mai `innerHTML` sobre text de l'IA
- **Enllaços:** Allowlist de schemas (`https://`, `http://`), `rel="noopener noreferrer"` a tots els enllaços

### Connexions de xarxa

- **Úniques connexions que fa l'extensió** (sempre per una acció de l'usuari):
  - `https://generativelanguage.googleapis.com` (Gemini API): generació (`sidebar/api.js`), comprovació de la clau (`shared/api-key.js`) i llista de models (`options/settings-models.js`). La clau va a la capçalera `x-goog-api-key`.
  - Hacker News: en resumir un fil (`/item`) amb enllaç extern, es descarrega l'article enllaçat sense credencials (`sidebar/content.js`; proteccions SSRF a sota).
  - PDF remots HTTPS: GET del PDF de la pestanya sense credencials, i una petició HEAD a la URL https de la pestanya (sense extensió `.pdf`) per llegir-ne el `Content-Type` (GET a `sidebar/content.js`, HEAD a `sidebar/pdf-extract.js`) — vegeu secció PDF.
  - YouTube: subtítols i transcripció. Des del panell, GET de la URL de subtítols que dona el reproductor (host restringit a `youtube.com` / `googleapis.com`); des de la pàgina (`world: "MAIN"`), les mateixes peticions que fa el reproductor a `youtube.com` (timedtext i `/youtubei/v1/get_transcript`) amb la sessió del navegador.
  - Obsidian: no és una connexió de xarxa — s'obre l'URI local `obsidian://`

- **Proteccions SSRF (enllaç d'article de Hacker News):** només `https:` i sense port explícit; es rebutgen les IP literals (IPv4 i IPv6), els hosts sense punt (`localhost`, `metadata`…) i els sufixos de xarxa local (`.localhost`, `.local`, `.internal`, `.lan`, `.localdomain`, `.intranet`, `.home.arpa`). La URL final després de les redireccions es torna a validar amb la mateixa regla.
  - **Risc residual acceptat:** un nom DNS públic que resol a una IP privada (p. ex. `*.nip.io`) no es detecta, perquè el navegador no permet resoldre DNS. El fetch va sense credencials i el resultat no torna a l'origen: només alimenta el resum de l'usuari. Una redirecció pot fer un GET intermedi a un host intern abans de la validació (el cos no es llegeix).
  - Els PDFs de la pestanya no passen per aquest guard: la URL ve de la pestanya que l'usuari ha obert.

### Suport PDF i política CSP

A partir de la v2.3.0, l'extensió pot resumir PDFs amb capa de text mitjançant pdf.js (vendoritzat a `vendor/`).

- **PDFs HTTPS remots:** Es descarreguen directament des del sidebar via `fetch()`. Això requereix `connect-src https:` a la CSP (`extension_pages`), que permet connexions a qualsevol origen HTTPS. **Implicació:** un atacant que aconseguís injecció a un script de l'extensió podria exfiltrar dades a qualsevol host HTTPS. Mitigacions:
  - Cap `eval()`, `Function()`, ni `innerHTML` sobre dades externes (verificat al codi).
  - pdf.js 6 (build legacy) no fa servir `eval()` ni `new Function()`; l'únic `Function("return this")()` (getter de core-js, inabastable) el treu `scripts/patch-vendor-amo.mjs`. Configurat amb `useWasm: false` (la CSP no té `'wasm-unsafe-eval'`: les imatges JBIG2/CCITT i JPX es decodifiquen amb els fitxers JS de `vendor/wasm/`), `disableFontFace: true`, `useSystemFonts: false`. Sense `cMapUrl`/`standardFontDataUrl`: pdf.js no fa cap petició de xarxa.
  - Tot el text extret es passa a Gemini embolcallat amb `<UNTRUSTED_CONTENT>`.
- **PDFs locals (`file://`) i HTTP:** No es descarreguen via `fetch` (la CSP no inclou `file:` ni `http:` per principi de mínim privilegi). L'usuari els selecciona manualment via el botó «Triar un PDF de l'ordinador» (`<input type="file">`) i el contingut es llegeix amb `FileReader`/`ArrayBuffer` sense cap accés de xarxa.
- **PDFs escanejats (sense capa de text):** No suportats (no s'incorpora OCR). Es retorna `[PDF-012]`.
- **pdf.js i el seu worker:** mòduls ES del paquet (`vendor/pdf.min.mjs`, carregat amb `import()` només quan cal un PDF; `vendor/pdf.worker.min.mjs`, worker de tipus mòdul via `runtime.getURL()`). Origen extensió, mai remot. `web-ext lint` en dona 2 avisos `UNSAFE_VAR_ASSIGNMENT` («Unsafe call to import»): són els `import()` interns de pdf.js (worker de reserva i decodificadors d'imatge), amb URLs del paquet.
- **Hashes SHA-256 de binaris vendoritzats:** Verificats al PR i registrats a `scripts/verify-vendor.mjs` (`npm run vendor:verify`).

### Permisos del navegador

- `activeTab` — accés al contingut actiu quan l'usuari fa clic
- `scripting` — injecció de Readability.js i de les funcions de `sidebar/extractors.js` (extreure text net, ressaltar a la pàgina la cita clicada)
- `storage` — preferències a `storage.sync`; clau API, caché/historial i estadístiques a `storage.local`
- `tabs` — metadades de la pestanya (URL, títol) per a cache keys
- `menus` (Firefox) / `contextMenus` (Chromium) — entrades «Resumir aquesta pàgina» i «Resumir la selecció» del menú contextual
- `sidePanel` (Chromium) — panell lateral natiu (a Firefox, `sidebar_action` del manifest)
- `<all_urls>` — permís host requerit (concedit a la instal·lació), per llegir la pàgina quan l'usuari demana un resum sense un avís de permís a cada lloc, i per fetcher articles de tercers (Hacker News) i PDFs remots

## Prova de seguretat

Les contribucions que modifiquen `sidebar/api.js`, `sidebar/content.js`, `sidebar/ui.js`, `shared/defaults.js` o `options/settings*.js` requereixen una revisió de seguretat. Consulta `CONTRIBUTING.md` per a detalls.

## Llicències de tercers

Veure `VENDORS.md` (arrel del repo) per a la llista de dependències
vendoritzades i llicències.

