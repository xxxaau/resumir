# Solució: Protecció de Dades en Canvi Dev/Prod

## El Problema

Si la versió de **producció** (PROD) i la de **desenvolupament** (DEV) compartissin el mateix ID al
navegador, en instal·lar-ne una sobre l'altra es perdria:
- l'historial de resums
- les estadístiques d'ús
- la configuració personalitzada

perquè compartirien el mateix espai de storage.

## La Solució

S'ha implementat un sistema que **aïlla el storage per navegador i mode**:

### Firefox
- **DEV**: `extension_id = sergi.dev@xaudiera.xyz`  
- **PROD**: `extension_id = sergi@xaudiera.xyz`

Cada versió té un storage **completament aïllat**.

### Chromium
- Els patches de Chromium **no porten cap `key`**: l'ID d'una extensió desempaquetada depèn de la carpeta carregada.
- **DEV**: `build_chromium_dev/` (`npm run dev:chromium`) → ID propi
- **PROD**: el ZIP de GitHub Releases descomprimit en una altra carpeta → un altre ID

Cada carpeta té el seu storage; si tornes a carregar des d'una carpeta diferent, l'ID (i el storage) canvien.

## Com Usar

### 1️⃣ DEV i PROD són instal·lacions separades

No cal «canviar de mode»: `npm run dev` genera les carpetes DEV (`build_firefox_dev/`,
`build_chromium_dev/`) i el PROD és el ZIP de release. Cada carpeta/ID té el seu storage.
Abans de desinstal·lar o de carregar des d'una altra carpeta, exporta la configuració des de
**Configuració → Dades i privadesa → «Exportar la configuració»** (prompts, plantilles, plugins i
ordre; la clau d'API només si ho demanes). L'historial de resums i les estadístiques **no**
s'exporten: es perden si s'esborra el storage d'aquella instal·lació.

Per actualitzar una instal·lació de Chromium sense perdre res, buida la mateixa carpeta, descomprimeix-hi
el ZIP nou (la mateixa carpeta com a destinació) i prem el botó de tornar a carregar (↻) a `chrome://extensions`; no la suprimeixis ni la carreguis d'una altra carpeta.

### 2️⃣ `scripts/backup-extension-data.mjs` (llegat)

Només copia el manifest versionat (`manifest.json` o `manifest.chromium.json`) a `.backups/` (i `restore` el torna a escriure a l'arrel); no
llegeix el storage del navegador. És de quan el mode DEV reescrivia els fitxers versionats i ja no protegeix
cap dada. `npm run release` encara el crida (`scripts/release.mjs`). No facis servir `restore`: sobreescriu
un manifest generat (si cal, `npm run manifests:gen`). Vegeu `docs/BACKLOG.md` per decidir si s'esborra.

## Estructura de Storage

**Firefox:**
- **DEV**: `Resumir (DEV)` + ID `sergi.dev@xaudiera.xyz` → Storage aïllat
- **PROD**: `Resumir` + ID `sergi@xaudiera.xyz` → Storage aïllat

**Chromium:**
- **DEV**: carpeta `build_chromium_dev/` → Storage aïllat
- **PROD**: carpeta del ZIP de release → Storage aïllat

## Recomanacions

✅ **DO:**
1. Usa Firefox/Chromium **separats** per DEV i PROD (ex: Firefox per DEV, Chrome per PROD)
2. Exporta la configuració abans de desinstal·lar o de canviar de carpeta
3. Posa't etiquetes als navegadors perquè no et confonguis

❌ **DON'T:**
1. No instal·lis DEV i PROD al mateix navegador (estan aïllats, però és confús)

## Resum Tècnic

- **manifest.firefox.patch.json** / **manifest.firefox.prod.patch.json** - Extension ID prod: `sergi@xaudiera.xyz` (versionats, sempre PROD)
- **scripts/dev-firefox.mjs** (`npm run dev:firefox`) - Genera `build_firefox_dev/` amb l'ID dev `sergi.dev@xaudiera.xyz` i el nom «(DEV)»; no toca els fitxers versionats
- **manifest.chromium.patch.json** / **manifest.chromium.prod.patch.json** - Sense `key`; l'aïllament ve de la carpeta carregada
- **npm run prod** (`scripts/set-mode.mjs`) - Retorna els fitxers versionats a PROD si cal
- **scripts/backup-extension-data.mjs** - Còpia del `manifest.json` versionat (llegat; no copia dades d'usuari)

---

**Aprovat**: 2026-04-01
