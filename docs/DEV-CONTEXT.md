# Context de desenvolupament (Resumir)

Resum tècnic del projecte com a context per a assistents de codi (Claude Code i
similars). No són instruccions de projecte — vegeu el `CLAUDE.md` de l'arrel per a
les regles vinculants.

## Project Overview

Browser extension (Firefox + Chromium, MV3) that summarizes web pages using Google's Gemini AI API. Written in Catalan. Supports streaming SSE responses, bionic reading, Obsidian export, plugin system, and usage statistics.

## Commands

```bash
# Development
npm run dev          # Generate build_firefox_dev/ + build_chromium_dev/ (unpacked DEV folders, git-ignored; tracked files stay PROD)
npm run dev:firefox  # Only build_firefox_dev/ (load its manifest.json from about:debugging)
npm run dev:chromium # Only build_chromium_dev/ (unpacked DEV folder for Edge/Chrome)
npm run prod         # Put tracked files back in production mode (only needed if one was left in DEV)
npm run icons:gen    # Regenerate icon PNGs (icons/prod/, icons/dev/) from icons/src/icon-{prod,dev}.svg

# Build
npm run build        # Full multi-target build (Firefox + Chromium ZIPs); requires PROD mode
npm run release      # prod mode + build + restore previous mode (first copies the tracked manifests to .backups/ — no browser data)
npm run build:firefox
npm run build:chromium
npm run manifests:gen   # Regenerate manifest.json + manifest.chromium.json from base + patches
npm run version:sync    # Sync version across all manifests

# Quality
npm test             # Run all unit tests (Node.js built-in test runner)
npm run smoke:e2e    # Prova de fum en un Chromium real (cal npm run dev:chromium abans; CHROMIUM_PATH opcional)
npm run perf:baseline # Línia de base de rendiment (build de PRODUCCIÓ, Gemini simulat); -- --dev compara amb el build dev, -- --real usa GEMINI_API_KEY
npm run lint         # ESLint (0 warnings (`--max-warnings 0`))
npm run prerelease   # Full automated pre-release audit (needs the version's ZIPs: run npm run build first)
npm run check        # lint + tests
npm run coverage     # tests with c8 (text + lcov)
npm run vendor:verify # SHA-256 of the vendored files (scripts/verify-vendor.mjs)
npm run smoke:connectors # live check of external connectors (informative)
npm run models:check / models:sync # Gemini catalogue vs shared/models.js
npm run release:source / release:notes # AMO source ZIP / release notes from the CHANGELOG
npm run web:captures / web:hero # regenerate the web screenshots / hero animation

# Run a single test file
node --test tests/utils.test.mjs
```

## Architecture

### Cross-Browser Abstraction
`ext.js` is the single cross-browser wrapper. It detects Firefox vs. Chromium at runtime and normalizes APIs:
- `ext.menus` → `browser.menus` (Firefox) or `chrome.contextMenus` (Chromium)
- `ext.sidebar.*` → `sidebarAction` (Firefox) or `sidePanel` (Chromium)
- All other APIs (`storage`, `runtime`, `tabs`) pass through transparently.

### Manifest Strategy
Never edit `manifest.json` or `manifest.chromium.json` directly — they are generated:
- `manifest.base.json` — shared fields
- `manifest.firefox.patch.json` — adds `sidebar_action`, `browser_specific_settings.gecko`
- `manifest.chromium.patch.json` — adds `side_panel`, `sidePanel`, `contextMenus`
- Run `npm run manifests:gen` after editing any of the above

### Sidebar Module Flow
The sidebar is the main UI. Module responsibilities:
- `sidebar.js` — event orchestrator, initializes everything
- `summary.js` — validates API key, triggers generation, handles errors
- `api.js` — Gemini streaming client (SSE); handles auth and error responses
- `content.js` — extracts page text (YouTube/HN/LinkedIn/X/PDF paths, else Readability.js); `extractors.js` — functions injected with `executeScript`
- `ui.js` — all DOM rendering and plugin visibility
- `cache.js` — read/write cache to `storage.local`; the cache index and the stats are read-modify-write under `navigator.locks` (serialized across sidebars in several windows)
- `pdf-extract.js` / `pdf-viewer.js` — PDF text and own viewer; pdf.js 6 (`vendor/pdf.min.mjs`, ES module) is loaded on demand with `import()`, worker `vendor/pdf.worker.min.mjs`, `useWasm: false` + `vendor/wasm/` decoders
- `history.js` — saved-summaries panel; `conceptmap.js` / `markmap-native.js` — concept map; `anki.js` — Anki cards plugin
- `utils.js` — Obsidian path/content templating, token estimation, Markdown helpers

For **production builds** (Firefox and Chromium), `sidebar/*.js` is bundled into `sidebar.bundle.js` by esbuild (`scripts/build-sidebar-bundle.mjs`), and `sidebar.html` is patched to reference the bundle.

### Shared State
- `storage.sync` — user preferences, theme, plugins config, prompts, selected model, model favorites (`favoriteModels`)
- `storage.local` — API key (never synced; migrated out of `sync`), summary cache/history, usage stats (`stats`, `usageHistory`)
- `shared/models.js` — `CURATED_MODELS` array is the single source of truth for available Gemini models

### Background Service Worker
`background.js` registers context menus and handles toolbar/menu triggers to open the sidebar. For Chromium, it is bundled to `background.bundle.js`: Chromium's MV3 service worker takes a single script, so `scripts/build-chromium-bundle.mjs` concatenates `ext.js` + `background.js` and validates/minifies the result with esbuild (Firefox loads both files as `background.scripts`).

### Options Page
`options/settings.js` orchestrates the `options/settings-*.js` sub-modules (models, plugins, order, stats, cache, backup, etc.) and `options/plugin-registry.js`. Tabs: General, Resum, Plugins, Dades i privadesa, Sobre l'extensió; unsaved edits show a pending-changes bar. Changes propagate to the sidebar via `storage.onChanged` listener.

## Testing

Tests use Node.js built-in `node:test` — no external framework. Test files are in `tests/*.test.mjs` and import source modules directly using ESM. Browser extension APIs (`browser.*`, `chrome.*`) are mocked inline per test file.

## Build Pipeline

`node scripts/build.mjs all` (via `npm run build`), in Node.js — not PowerShell — orchestrates the full build:
1. Aborts if the manifests are in DEV mode (run `npm run prod` first)
2. Runs esbuild bundling (background + sidebar)
3. Runs `scripts/make-zip.mjs` to create AMO-compliant ZIPs with `/` path separators
4. Outputs `build/resumir-contingut-vX.Y.Z-firefox.zip` and `build/resumir-contingut-vX.Y.Z-chromium.zip`

`npm run prerelease` runs `scripts/pre-release-check.mjs` which audits version consistency, manifest validity, and other release criteria before tagging.
