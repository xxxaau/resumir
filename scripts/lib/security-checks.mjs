/**
 * Comprovacions de seguretat del codi font, pures i testejables.
 */

/**
 * Retorna el text de la crida des de `fetch(` fins al `)` que la tanca, o null
 * si no es tanca dins del text. Compta parèntesis sense entendre cadenes: un `)`
 * dins d'una cadena tanca la crida abans d'hora i pot fer passar un segon `?key=`
 * posterior. Prou per al codi real (revisat a mà i amb el test de la crida de
 * content.js); no és un analitzador de JS.
 */
function callText(text) {
    let depth = 0;
    for (let i = text.indexOf("("); i >= 0 && i < text.length; i++) {
        if (text[i] === "(") depth++;
        else if (text[i] === ")" && --depth === 0) return text.slice(0, i + 1);
    }
    return null;
}

/**
 * Retorna els fetch() que porten una clau a la URL (`?key=` o `&key=`).
 * Mira tota la crida (fins al `)` que la tanca, màxim 4.000 caràcters) o, si no
 * es tanca, una finestra de 500 caràcters: així detecta convocatòries multilínia
 * (no només la línia del fetch). `text` conté la crida sencera.
 * @param {string} src
 * @returns {{line: number, call: string, text: string}[]}
 */
export function findQueryKeyFetches(src) {
    const out = [];
    const re = /\bfetch\s*\(/g;
    let m;
    while ((m = re.exec(src)) !== null) {
        const window = src.slice(m.index, m.index + 4000);
        const chunk = callText(window) || window.slice(0, 500);
        if (/[?&]key=/.test(chunk)) {
            out.push({
                line: src.slice(0, m.index).split("\n").length,
                call: chunk.split("\n")[0].trim(),
                text: chunk,
            });
        }
    }
    return out;
}

// La crida permesa, ancorada: el PRIMER argument del fetch és exactament aquesta
// URL (plantilla amb la clau passada per encodeURIComponent(apiKey)).
const INNERTUBE_FETCH_START =
    /^fetch\s*\(\s*`\/youtubei\/v1\/get_transcript\?key=\$\{encodeURIComponent\(apiKey\)\}`\s*(?=[,)])/;

/**
 * L'única excepció coneguda: la clau pública INNERTUBE de YouTube dins del
 * content script. No és un secret; qualsevol altra coincidència ha de fallar.
 * Ancorada a la crida concreta: la URL ha de ser el primer argument del fetch i
 * no pot haver-hi cap altre `?key=`/`&key=` dins de la mateixa crida (el que
 * hi hagi després, en una altra crida, ja el revisa findQueryKeyFetches).
 * @param {string} file
 * @param {{text: string}} hit
 * @returns {boolean}
 */
export function isAllowedPublicKeyFetch(file, hit) {
    if (!/(^|[\\/])content\.js$/.test(String(file))) return false;
    const call = callText(hit?.text || "");
    if (!call) return false;
    const m = INNERTUBE_FETCH_START.exec(call);
    if (!m) return false;
    return !/[?&]key=/.test(call.slice(m[0].length));
}
