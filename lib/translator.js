// Traducción de changelogs con Azure Translator, con caché en disco: cada texto se traduce una sola vez a cada idioma.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Idioma del juego -> idioma de Azure. El original (español) no se traduce.
const LANGUAGES = {
  cs_cz: 'cs', de_de: 'de', en_us: 'en', fr_fr: 'fr', it_it: 'it', ja_jp: 'ja',
  ko_kr: 'ko', pl_pl: 'pl', pt_br: 'pt', ru_ru: 'ru', uk_ua: 'uk', zh_cn: 'zh-Hans',
};

// No se traducen: esta lista y todo lo que lleve números o guion bajo (CH-47F, BTR-82A, WB_Vehicles...).
const KEEP_WORDS = ['WARBORN', 'MAIN', 'HQ', 'RAAS', 'Conflict', 'Discord', 'Bohemia', 'Reforger', 'Workshop', 'RHS', 'WCS', 'ACE', 'FORTEX', 'FPV', 'Chinook'];
const KEEP = new RegExp(`(?<![\\p{L}\\d_-])(?:${KEEP_WORDS.join('|')}|(?=[\\w-]*[\\d_])[A-Z][\\w-]*\\w)(?![\\p{L}\\d_-])`, 'gu');

// Se cambian solo en lo que se manda a traducir, porque tal cual se traducen mal ("PLATA" como dinero,
// "aparecer" como "appear" en vez de "respawn"). Si se habla de un menú o una lista, "aparecer" es correcto.
const CLEARER = [
  [/(?<!\p{L})(BRONCE|PLATA|ORO)(?!\p{L})/gu, (word) => word[0] + word.slice(1).toLowerCase()],
  [/(?<!\p{L})aparición/gu, 'reaparición'],
  [/(?<!\p{L})aparec(?=(?:er|e|en|erá|erán)(?!\p{L})(?! en (?:el|la|los|las|tu|su) (?:<b>)?(?:menú|lista|inventario|pantalla|mapa|panel|rueda)))/gu, 'reaparec'],
];

const MAX_TEXTS = 100; // por petición

function encode(line) {
  return line.replace(/&/g, '&amp;').replace(KEEP, '<span class="notranslate">$&</span>');
}

function decode(line) {
  return line.replace(/<\/?span[^>]*>/g, '').replace(/&lt;|&gt;/g, '').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&');
}

function clarify(text) {
  return CLEARER.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

function hash(text) {
  return crypto.createHash('sha1').update(text).digest('hex');
}

class Translator {
  constructor({ key, region }, cacheFile, fetchFn = fetch) {
    this.key = key;
    this.region = region;
    this.cacheFile = cacheFile;
    this.fetch = fetchFn;
    this.cache = {};
    try {
      this.cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    } catch { /* aún no hay caché */ }
  }

  async request(texts, target) {
    const query = new URLSearchParams({ 'api-version': '3.0', from: 'es', to: target, textType: 'html' });
    const headers = { 'Ocp-Apim-Subscription-Key': this.key, 'Content-Type': 'application/json' };
    if (this.region) headers['Ocp-Apim-Subscription-Region'] = this.region;

    const response = await this.fetch(`https://api.cognitive.microsofttranslator.com/translate?${query}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(texts.map((Text) => ({ Text }))),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`Azure respondió ${response.status}`);

    const results = await response.json();
    if (results?.length !== texts.length) throw new Error('Azure devolvió una respuesta incompleta');
    return results.map((result) => decode(result.translations[0].text));
  }

  // Línea a línea, para conservar la lista.
  async translate(original, language) {
    const text = clarify(original);
    const id = hash(text);
    const cached = this.cache[id]?.[language];
    if (cached) return cached;

    const lines = text.split('\n').map((line) => {
      const [, bullet, body] = line.match(/^(\s*(?:- )?)(.*)$/);
      return { bullet, body };
    });
    const pending = lines.filter((line) => /\p{L}/u.test(line.body));
    for (let i = 0; i < pending.length; i += MAX_TEXTS) {
      const batch = pending.slice(i, i + MAX_TEXTS);
      const translated = await this.request(batch.map((line) => encode(line.body)), LANGUAGES[language]);
      batch.forEach((line, j) => { line.body = translated[j]; });
    }

    const result = lines.map((line) => line.bullet + line.body).join('\n');
    this.cache[id] = { ...this.cache[id], [language]: result };
    return result;
  }

  // Guarda la caché solo con los textos que siguen en uso.
  save(texts) {
    const ids = new Set(texts.map((text) => hash(clarify(text))));
    this.cache = Object.fromEntries(Object.entries(this.cache).filter(([id]) => ids.has(id)));
    fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
    fs.writeFileSync(this.cacheFile, JSON.stringify(this.cache));
  }
}

module.exports = { Translator, LANGUAGES, clarify };
