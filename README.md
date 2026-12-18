# ![Icona](icons/icon-48.png) Resumir

**Del contingut al coneixement, en un clic.**

Resumir és una extensió de navegador que converteix qualsevol cosa que llegeixes o mires — articles, vídeos, fils, PDFs — en coneixement estructurat, comprensible i teu. Al teu navegador, amb la teva clau de Google Gemini, sense intermediaris: cap servidor propi, cap telemetria, cap seguiment.

[![Lloc web](https://img.shields.io/badge/Lloc_web-xxxaau.github.io%2Fresumir-4285F4)](https://xxxaau.github.io/resumir/)
[![Disponible a Firefox Add-ons](https://img.shields.io/badge/Firefox-Descarregar-FF7139?logo=firefox-browser)](https://addons.mozilla.org/en-US/firefox/addon/resumir)
[![Baixar de GitHub Releases](https://img.shields.io/badge/Chrome-Descarregar-4285F4?logo=googlechrome)](https://github.com/xxxaau/resumir/releases)
[![Llicència MPL-2.0](https://img.shields.io/badge/Llicència-MPL--2.0-blue)](LICENSE)
[![CI](https://github.com/xxxaau/resumir/actions/workflows/ci.yml/badge.svg)](https://github.com/xxxaau/resumir/actions/workflows/ci.yml)
[![Sponsor](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/xxxaau)

---

## 📥 Captura qualsevol contingut

Si ho pots obrir al navegador, ho pots aprofitar:

- **Articles i pàgines web** — extracció neta del text (Readability)
- **YouTube** — transcripcions, també amb subtítols automàtics (3 vies de fallback per maximitzar compatibilitat)
- **Twitter/X** — fils complets (scrape del DOM amb fallback a meta `og:description`)
- **Hacker News** — article enllaçat + fil de comentaris
- **PDFs** — remots (HTTPS, descàrrega automàtica) i locals (botó «Triar un PDF de l'ordinador»). Cal capa de text; PDFs escanejats no suportats (sense OCR)

## 🎯 Confia, però comprova

- **Cites clicables** — cada punt clau acaba amb un fragment literal del text; en clicar-lo, la pàgina el ressalta en groc i hi desplaça la vista, com un Ctrl+F (no als PDF ni als vídeos de YouTube)
- **Orígens enllaçats** — `(p. N)` als PDF web i `[m:ss]` als vídeos de YouTube, que salten a aquell moment
- **Procedència sota el resum** — quantes paraules s'han enviat, amb quin model i quants tokens, amb l'enllaç «Veure el text enviat»
- **Drecera de teclat** — Alt+Maj+S obre Resumir i resumeix la pàgina

## 🔍 Cinc lents per entendre

No un resum: la comprensió que necessites en cada moment. Amb streaming en temps real i **tots els prompts 100 % personalitzables**:

| Lent | Què et dona |
|---|---|
| **Resum** | L'essencial, estructurat i en segons |
| **Aprofundiment** | El context i els matisos que un resum no dona |
| **Explica-ho fàcil** | Qualsevol tema en llenguatge planer |
| **Validació científica** | Solidesa de les afirmacions, mètode i biaixos, segons el mateix text |
| **Mapa conceptual** | Visualització interactiva (pan, zoom, plegat de branques, export PNG) amb renderitzador SVG propi |

## 📚 Coneixement que perdura

El que entens avui, ho trobes demà:

- **Obsidian** — envia resums a la teva bóveda amb plantilla configurable
- **Markdown** — copia net i reutilitzable
- **Targetes Anki** — preguntes i respostes generades del contingut, exportables a Obsidian amb la sintaxi `obsidian_to_anki`
- **Historial + memòria cau local** — els resums anteriors carreguen a l'instant (30 dies), amb pestanyes per tipus per a cada pàgina
- **Estadístiques d'ús** — resums generats, tokens, temps de resposta i recompte per tipus i per model (a la configuració)
- **Còpia de seguretat** — exporta i importa la configuració (prompts, plantilles, plugins) en un fitxer; la clau d'API només si ho demanes

## 📖 Llegibilitat a la teva mida

- **Lectura biònica** configurable (fixació, tipografia, mida, gruix, interlineat)
- **6 temes**: sistema, Flexoki (automàtic), clar, fosc, Flexoki clar i gris clar
- **Lletra adaptable**: el text del resum creix amb l'amplada de la barra lateral
- **Accessible**: navegable per teclat, focus visible, contrast WCAG

---

## Instal·lació

### Firefox

L'extensió es distribueix **exclusivament** via Mozilla Add-ons:

1. Visita [addons.mozilla.org/en-US/firefox/addon/resumir](https://addons.mozilla.org/en-US/firefox/addon/resumir/)
2. Fes clic a «Afegir a Firefox»

### Chrome / Edge / Brave (142+)

L'extensió **no es publica al Chrome Web Store** (descartat). Per instal·lar-la:

1. Ves a la secció **Releases** del GitHub:
   https://github.com/xxxaau/resumir/releases
2. Baixa el fitxer `resumir-contingut-vX.X.X-chromium.zip` de l'última versió
3. Descomprimeix-lo en una carpeta fixa (p. ex. `Resumir`): la faràs servir també per actualitzar-la
4. Obre `chrome://extensions` i activa el «Mode de desenvolupador»
5. Fes clic a «Carrega extensió desempaquetada» i selecciona la carpeta

> **Per actualitzar-la:** buida la carpeta on la vas descomprimir i descomprimeix-hi el ZIP nou (tria aquesta mateixa carpeta com a destinació, no la carpeta nova que proposa el sistema). Després, a `chrome://extensions`, prem el botó de tornar a carregar (↻) de Resumir. No la suprimeixis ni la carreguis des d'una carpeta nova: el navegador la tractaria com una extensió nova, sense configuració ni historial. «Dades i privadesa → Exportar la configuració» en desa la configuració (prompts, plantilles, plugins), però no l'historial.

## Configuració

1. Obre la barra lateral o vés a **Extensions › Resumir › Opcions**
2. Enganxa la teva **API Key de Google Gemini** (gratuïta a [aistudio.google.com](https://aistudio.google.com/app/apikey), sense targeta de crèdit)
3. Desa els canvis i comença a resumir

---

## Privadesa i seguretat

**Confiança radical**: el teu coneixement és teu. Literalment.

- **Sense seguiment ni telemetria**: la clau API, l'historial i les estadístiques viuen només al teu navegador (`storage.local`); les preferències es desen a `storage.sync` (només se sincronitzen al teu compte del navegador si hi tens la sincronització activada)
- **Sense servidors propis**: el contingut s'envia directament a l'API de Google Gemini (HTTPS), i només quan tu ho demanes (resumir, mapa, targetes…). Per resumir un fil de Hacker News, un PDF remot o un vídeo de YouTube, el navegador també en descarrega l'article, el PDF o els subtítols (aquests, des de YouTube amb la teva sessió, com el reproductor), sense enviar-hi el teu text ni la teva clau. Detall a la [política de privadesa](docs/PRIVACY_POLICY.md)
- **Permís d'accés a pàgines** (`<all_urls>`): es concedeix a la instal·lació perquè puguis resumir qualsevol pàgina sense un avís de permís a cada lloc. L'extensió només llegeix el contingut quan tu ho demanes — mai en segon pla
- **Seguretat**: CSP restrictiva, protecció contra contingut no fiable als prompts, vendors verificats per hash (SHA-256)

Llegeix la [Política de privadesa](docs/PRIVACY_POLICY.md) per a més detalls.

---

## Construït sobre espatlles de gegants 🙏

Resumir existeix gràcies a aquests projectes open source, que mereixen tot el crèdit:

| Projecte | Autor | Llicència | Què hi aporta |
|---|---|---|---|
| [Readability.js](https://github.com/mozilla/readability) | Mozilla (orig. Arc90) | Apache-2.0 | L'extracció d'articles — el mateix motor que el mode lectura del Firefox |
| [pdf.js](https://github.com/mozilla/pdf.js) | Mozilla | Apache-2.0 | La lectura de PDFs al navegador |
| [markmap](https://markmap.js.org/) + [D3](https://d3js.org/) | markmap team / Mike Bostock | MIT / ISC | La inspiració del mapa conceptual (avui substituïts per un renderitzador SVG propi, però en van ser la llavor) |

I en el desenvolupament: [esbuild](https://esbuild.github.io/), [ESLint](https://eslint.org/), [Playwright](https://playwright.dev/), [jsdom](https://github.com/jsdom/jsdom) i [c8](https://github.com/bcoe/c8).

Les versions exactes i els hashes de verificació són a [`VENDORS.md`](VENDORS.md).

---

## Arquitectura

```
manifest.base.json          # Configuració MV3 compartida (Firefox + Chromium)
ext.js                      # Wrapper cross-browser (Firefox ↔ Chromium)
background.js               # Service worker i menú contextual
sidebar/
  sidebar.js                # Orquestrador principal
  summary.js                # Lògica de generació
  api.js                    # Client de streaming Gemini (SSE)
  content.js                # Extracció de text (YouTube amb 3 vies, HN, Readability)
  cache.js                  # Caché local (historial) i estadístiques
  history.js                # Historial de resums
  markmap-native.js         # Renderitzador SVG natiu del mapa conceptual
  conceptmap.js             # Orquestrador del mapa (sidebar + fullscreen)
  conceptmap-filename.js    # Generador del nom de fitxer PNG (funció pura)
options/                    # Pàgina de configuració
shared/                     # Models i valors per defecte compartits
tests/                      # suite de tests unitaris i d'integració (npm test)
```

Consulta [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) per al graf de components, [docs/DEV-CONTEXT.md](docs/DEV-CONTEXT.md) per al context tècnic complet, o [docs/CONCEPTMAP-FEATURES.md](docs/CONCEPTMAP-FEATURES.md) per al disseny del mapa conceptual.

---

## Desenvolupament

```bash
# Executar els tests
npm test

# Lint + tests
npm run check

# Compilar per a tots els navegadors
npm run build

# Carpetes dev (DEV: nom «(DEV)», gecko.id i icones de dev): build_firefox_dev/ i build_chromium_dev/
npm run dev            # totes dues (o dev:firefox / dev:chromium)

# Verificació pre-release (manifests, greps de seguretat, tests, audit, models i ZIPs; el lint és a `npm run check`)
npm run prerelease

# Deixar els fitxers versionats en mode producció (normalment ja ho són)
npm run prod
```

> **Firefox:** `npm run dev` i carrega `build_firefox_dev/manifest.json` des de `about:debugging#/runtime/this-firefox`.
> **Edge/Chrome:** `npm run dev` i carrega la carpeta `build_chromium_dev/` (el `manifest.json` de l'arrel és el de Firefox).

---

## Contribucions

Les contribucions són benvingudes! Consulta:

- [Guia de contribució](docs/CONTRIBUTING.md) — com començar
- [Codi de conducta](docs/CODE_OF_CONDUCT.md) — normes de la comunitat
- [Backlog de millores](docs/BACKLOG.md) — funcionalitats pendents
- [Issues](https://github.com/xxxaau/resumir/issues) — reporta bugs o demana funcionalitats
- [Discussions](https://github.com/xxxaau/resumir/discussions) — preguntes generals

## Reportar bugs

Si trobes un error, obre una [issue](https://github.com/xxxaau/resumir/issues/new/choose)
i inclou: navegador/versió, passos per reproduir, comportament real vs. esperat.

---

## Sponsors

Resumir és programari lliure i gratuït. Si l'extensió et resulta útil,
considera fer una donació per donar suport al seu desenvolupament:

[![Sponsor](https://img.shields.io/badge/GitHub_Sponsors-xxxaau-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/xxxaau)

Consulta [docs/SPONSORS.md](docs/SPONSORS.md) per a més informació.

---

## Llicència

[Mozilla Public License 2.0 (MPL-2.0)](LICENSE)

---

Fet amb ❤️ a Banyoles
