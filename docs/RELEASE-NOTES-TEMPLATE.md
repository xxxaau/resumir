# Release Notes Template

Aquest fitxer conté el text que s'ha d'incloure a cada GitHub Release.
Copia i enganxa al cos de la release, actualitzant la versió i els canvis.

> Nota: `.github/workflows/release.yml` ja crea la release amb la secció
> «Instal·lació» i les «Novetats de la versió» generades de `docs/CHANGELOG.md`
> (`scripts/release-notes.mjs`). Aquesta plantilla només cal si s'ha de retocar
> el cos de la release a mà.

---

## Instal·lació

### Firefox
L'extensió es distribueix via Mozilla Add-ons:
[addons.mozilla.org/en-US/firefox/addon/resumir](https://addons.mozilla.org/en-US/firefox/addon/resumir/)

### Chrome / Edge / Brave
1. Baixa `resumir-contingut-vX.X.X-chromium.zip` dels fitxers adjunts
2. Descomprimeix-lo en una carpeta
3. Obre `chrome://extensions`, activa el «Mode de desenvolupador»
4. Fes clic a «Carrega extensió desempaquetada» i selecciona la carpeta

---

## Novetats de la versió

<!-- Llista de canvis — actualitza per a cada versió -->

### vX.X.X — Data

#### 🆕 Noves funcionalitats
- ...

#### 🔧 Millores
- ...

#### 🐛 Correccions
- ...

#### 🛠 Intern
- ...

---

## Fitxers adjunts

- `resumir-contingut-vX.X.X-firefox.zip` — per pujar a AMO
- `resumir-contingut-vX.X.X-chromium.zip` — per instal·lació manual a Chrome/Edge/Brave
