# Backlog de millores

Llista de millores **pendents**, no prioritzades. Cada entrada inclou context
i criteris d'acceptació mínims.

> **Convenció (des de 2026-08-09):** quan una entrada es completa, es treu
> d'aquest fitxer — no s'hi arxiva marcada com a `✅`. El registre de "què
> s'ha fet" ja existeix i és `docs/CHANGELOG.md` (canvis d'usuari) +
> `docs/LEARNINGS.md` (lliçons tècniques de la sessió) + l'historial de git.
> Mantenir-ho aquí també és feina duplicada que es desactualitza igual de
> ràpid (vegeu la neteja feta avui: 6 de 10 seccions ja estaven 100% fetes,
> el 63% del fitxer).

---

## Propera versió (2.7.4) — pendents de la revisió de la 2.7.3

Origen: revisió independent d'Opus abans de la 2.7.3 (cap bloquejava la release). Dificultat:
**Baixa** (< 1 h, un fitxer), **Mitjana** (diversos fitxers o cal provar en un navegador),
**Alta** (decisió de disseny o risc de regressió). Ordre = prioritat suggerida.

- **Provar amb resums reals els models nous** — **Baixa.** Els IDs ja es van verificar amb l'API real
  (`VALIDACIO-2.7.3.md`); falta un resum de debò amb Gemma 4 (qualitat, límit gratuït) i amb
  `gemini-4-carbon/neon` i `3.8/3.6-flash`, i ajustar `rpd` i `contextWindow` de `shared/models.js`
  amb els valors reals.


## Pendents de l'auditoria del 2026-12-17

Origen: auditoria sencera (seguretat, docs, build/CI); el que ja s'ha fet és al CHANGELOG i a
l'historial de git. Queda:

- **Storage ple** — **Mitjana.** Sense `unlimitedStorage`, Chromium limita `storage.local` a ~10 MB;
  500 resums (mapes, Anki…) s'hi poden acostar. Opcions: pressupost en bytes amb `getBytesInUse` o el
  permís (toca privadesa/AMO). Avisar l'usuari quan un desat falla per quota.
- **Enllaços del resum amb destí visible** — **Mitjana** (decisió de disseny). Un text de la pàgina pot
  fer que Gemini escrigui `[text innocent](https://lloc-maliciós)`; mostrar el domini al costat o
  enllaçar només URLs que surten al text original.
- **Mapa a pantalla completa al món aïllat** — **Mitjana.** `conceptmap.js` l'injecta amb
  `world: "MAIN"`, on la pàgina pot alterar els prototips; només toca el DOM, n'hi hauria prou amb
  l'aïllat. Provar-ho en viu a tots dos navegadors.
- **Firefox: `permissions.request` després de dos `await`** (`content.js` `executeScriptSafe`) — **Baixa.**
  Pot perdre el gest d'usuari si l'usuari ha retirat l'accés al lloc. Provar en viu amb l'accés retirat.
- **Subtítols de YouTube des del panell amb `credentials: "omit"`** (`content.js`) i allowlist de hosts
  més estreta — **Baixa.** Provar abans a Firefox que no canvia quins subtítols s'obtenen.
- **Codi mort de `pendingCacheLoad`** (`background.js`, `sidebar.js` i els seus tests) — **Baixa.**
  Res no l'escriu; treure'l o fer que Configuració obri la barra directament.
- **Visor PDF: zoom o redimensionat ràpid** — **Baixa.** `renderPage` (`pdf-viewer.js`) no té cap
  comptador de generació: dos renders solapats (doble clic al zoom, ràfega de `resize`) poden deixar
  dues capes de text (la selecció copia el text dues vegades) i pdf.js avisa «same canvas during
  multiple render()». Ja passava amb la 3.11. Comptador comprovat després de cada `await`, cancel·lar
  el `RenderTask` anterior i *debounce* del `resize`.
- **Temps d'espera del PDF combinat amb «Aturar»** — **Baixa.** `getPageContent()` no rep el `signal`
  de l'usuari (`summary.js`); passar-l'hi amb `AbortSignal.any` sense que surti com a error de PDF.

---

## Interfície d'usuari multidioma (i18n)

**Context (2026-05-27):** Actualment tota la interfície d'usuari està en català dur — ~200+ cadenes repartides entre ~18 fitxers (3 HTML + 15 JS). No existeix cap infraestructura d'internacionalització: ni `_locales/`, ni `default_locale` als manifests, ni `chrome.i18n`, ni `__MSG__` als HTML.

L'objectiu és habilitar contribucions externes d'idiomes i preparar l'extensió per a un públic internacional.

**Comportament esperat:**
- L'extensió detecta l'idioma del navegador i mostra la UI en l'idioma corresponent.
- Si l'idioma del navegador no està disponible, es mostra el català (idioma per defecte).
- Totes les cadenes visibles a la UI són traduïbles: sidebar, settings, visor PDF, botons, etiquetes, missatges d'error, menús contextuals, nom/descripció del manifest.
- Els system prompts de l'IA (`shared/defaults.js`) es mantenen en català (instrueixen la IA en català independentment de l'idioma UI) o es tradueixen segons decisió de disseny.

**Abast:**
- `_locales/ca/messages.json` — traducció catalana (completa)
- `_locales/en/messages.json` — traducció anglesa (completa)
- `_locales/es/messages.json` — traducció castellana (opcional, fase 2)

**Evolució tècnica (proposta):**
1. Crear `_locales/{ca,en}/messages.json` amb totes les claus de traducció.
2. Afegir `"default_locale": "ca"` a tots els manifests (`manifest.base.json`, `manifest.chromium.json`, patches).
3. Substituir cadenes en HTML per `__MSG_*__` (sidebar/sidebar.html, options/settings.html, sidebar/pdf-viewer.html).
4. Afegir `ext.i18n.getMessage(key, ...args)` a `ext.js` com a wrapper cross-browser de `chrome.i18n.getMessage`.
5. Substituir cadenes hardcoded als JS per crides a `ext.i18n.getMessage()`.
6. Decidir el tractament dels system prompts de l'IA (mantenir en català o traduir-los).
7. Actualitzar build pipeline per validar que totes les claus `__MSG__` existeixin als messages.json.

**Criteris d'acceptació:**
- [ ] `_locales/` creat amb `ca` i `en` (mínim).
- [ ] `default_locale` present a tots els manifests.
- [ ] Totes les cadenes UI són substituïdes per claus i18n.
- [ ] L'extensió funciona correctament en navegador configurat en català i en anglès.
- [ ] No hi ha regressió visual ni funcional.
- [ ] Les cadenes noves es poden afegir sense tocar codi (només afegir clau als messages.json).
- [ ] Els tests existents continuen passant (`npm test` — vegeu el compte actual a `package.json`/sortida de `npm test`, no el fixis aquí).

**Fitxers probables a modificar:**
- `_locales/ca/messages.json` (nou)
- `_locales/en/messages.json` (nou)
- `ext.js` (wrapper `ext.i18n.getMessage`)
- `sidebar/sidebar.html`, `options/settings.html`, `sidebar/pdf-viewer.html`
- `sidebar/ui.js`, `sidebar/summary.js`, `sidebar/sidebar.js`, `sidebar/history.js`, `sidebar/content.js`, `sidebar/api.js`, `sidebar/pdf-viewer.js`, `sidebar/cache.js`, `background.js`
- `options/settings-options.js`, `options/settings-cache.js`, `options/settings-models.js`
- `shared/content-types.js`
- `manifest.base.json` (+ patches)
- `scripts/pre-release-check.mjs` (validació de claus i18n)

---

## Múltiples proveïdors de models (més enllà de Google Gemini)

**Context (2026-06-19):** Sorgit del testing amb usuaris. Avui l'extensió només
funciona amb Google Gemini i el codi hi està **fortament acoblat, sense cap capa
d'abstracció de proveïdor**:

- `sidebar/api.js` (`callGeminiStream`) té l'endpoint
  (`generativelanguage.googleapis.com/.../streamGenerateContent?alt=sse`) i el
  format del body hardcoded, amb una branca especial per a Gemma vs Gemini.
- El parsing de la resposta assumeix l'SSE de Gemini i `usageMetadata`
  (`promptTokenCount`, etc.) per al comptatge real de tokens.
- `shared/models.js` (`CURATED_MODELS`) assumeix l'estructura i el pricing de Gemini.
- El fallback automàtic de models (`sidebar/summary.js`) assumeix que tots els
  models són de Gemini.

L'objectiu és donar opció de proveïdors **gratuïts i de pagament** (redueix la
fricció de l'API key de Google, que motiva també la guia d'API key de l'usuari).

**Comportament esperat:**
- L'usuari pot triar el proveïdor a Settings i introduir-hi la seva API key.
- Suport per a proveïdors **compatibles amb l'API d'OpenAI** (cobreix molts d'un
  sol cop: OpenRouter, Groq, Together, locals via Ollama/LM Studio, OpenAI…) a
  més de Gemini.
- El comptatge de tokens i el fallback funcionen per proveïdor.

**Abast tècnic estimat:**
- **Crear una abstracció de proveïdor** (interfície comuna: construir petició,
  fer streaming, parsejar resposta i usage) — `sidebar/api.js`.
- Implementacions: Gemini (existent, refactoritzada) + un adaptador
  "OpenAI-compatible".
- `shared/models.js` — model de dades de models per proveïdor (pricing, context,
  límits) i selecció de proveïdor + model.
- `options/settings-models.js` + `settings.html` — selector de proveïdor i gestió
  de múltiples API keys (a `storage.local`, mai a `storage.sync`: vegeu PRIVACY_POLICY.md).
- `sidebar/summary.js` — fallback conscient del proveïdor.
- Tests — mockejar les respostes streaming de cada format.

**Cost:** ALT. El **primer** proveïdor nou és el car (dissenyar l'abstracció);
afegir-ne més després és incremental.

**Nota (2026-08-09):** ja hi ha un pla d'implementació detallat en dues fases
(refactor de la costura a `sidebar/api.js` sense canvi de comportament, després
adaptador OpenRouter) discutit i aparcat en una sessió anterior — a retrobar
si es reprèn aquesta idea.

**Criteris d'acceptació mínims:**
- [ ] Es pot resumir amb un proveïdor compatible amb OpenAI (a triar) i amb Gemini.
- [ ] El comptatge de tokens i el cost es mostren correctament per al proveïdor actiu.
- [ ] El fallback de models no creua proveïdors de forma incorrecta.
- [ ] No hi ha regressió amb Gemini com a proveïdor per defecte.

---

## Procés i publicació (idees de la revisió d'Opus, 2026-10-14)

Pendent, per prioritat:

- **Provar el ZIP real descomprimit** amb `smoke-e2e.mjs` (ara prova `build_chromium_dev`, sense minificar) i fer que `findChromium` funcioni fora de macOS.
- **Prova de fum de Firefox real** (`scripts/smoke-firefox.mjs`): converteix en script el mètode de BiDi de `LEARNINGS.md` (sidebar, cites, YouTube/HN amb Gemini simulat).
- **Nota de `MARKETS-COPY.md` §5 generada** de la secció `## [X.Y.Z]` del CHANGELOG (la GitHub Release i `npm run release:notes` ja ho fan).
- **Pujada a AMO automatitzada** (`web-ext sign --channel=listed` amb secrets JWT): AMO exigeix el codi font a cada pujada (`npm run release:source`); verificar si l'API permet adjuntar-lo i les notes per al revisor.
- **Seguretat de la cadena:** `npm audit` també de devDeps (esbuild genera el codi publicat); provar a CI també la versió mínima de Node (la d'`engines.node`, que demana pdf.js 6). glob i minimatch (devDeps via `c8` → `test-exclude`) tenen avisos sense arreglar: decidit el 2026-12-18 esperar una versió nova de `c8`/`test-exclude` en lloc de forçar `overrides`.
- **`scripts/backup-extension-data.mjs` és llegat:** només copia el manifest versionat (`manifest.json` o `manifest.chromium.json`) a `.backups/` (no cap dada del navegador). Decidir si s'esborra; si es fa, cal treure'l també de `scripts/release.mjs` (i el seu `--no-backup`), `BUILD.md`, `DEV-CONTEXT.md` i `STORAGE_ISOLATION.md`.
- **Build determinista comprovat:** construir dues vegades a CI i comparar SHA-256 (BUILD.md diu «byte-identical»).
- **Captures de botiga automàtiques** a partir del smoke e2e (les 5 de `MARKETS-COPY.md` §6, 1280×800).

