// node test/modules.test.js
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadModules, startModules, findCommandModule } = require('../modules');
const { cleanText, buildChangelog, buildHistory, readMessages, translateHistory } = require('../modules/changelog');
const { Translator, clarify } = require('../lib/translator');

(async () => {
  assert.strictEqual(
    cleanText('## 🚁 Nuevo\n* **CH-47F** <:wb:123> en WB_Vehicles\n- _cursiva_ y *otra* <@&55> [web](https://a.b/c)\nhttps://x.y'),
    '<b>Nuevo</b>\n- <b>CH-47F</b> en WB_Vehicles\n- cursiva y otra web',
  );
  assert.strictEqual(cleanText('** Fix **\n- x'), '<b>Fix</b>\n- x');
  assert.strictEqual(cleanText('a < b <script>'), 'a b script');

  const long = buildChangelog({ timestamp: '2026-12-25T23:30:00Z', content: 'línea ñ\n'.repeat(900) });
  assert.ok(long.startsWith('Changelog - 26/12/2026\n') && long.endsWith('\n...') && Buffer.byteLength(long) < 6000);

  const client = (messages) => ({ rest: { get: async () => messages } });
  assert.strictEqual((await readMessages(client([{ type: 6, content: '' }, { type: 0, content: 'hola' }]), '1'))[0].content, 'hola');
  await assert.rejects(readMessages(client([{ type: 0, content: '' }]), '1'), /Message Content/);

  const post = (content) => ({ timestamp: '2026-12-25T10:00:00Z', content });
  assert.strictEqual(buildHistory([post('b\n====='), post('🚁'), post('a')]).join('\n=====\n'), 'Changelog - 25/12/2026\nb\n=====\nChangelog - 25/12/2026\na');
  assert.strictEqual(buildHistory(Array(30).fill(post('x'))).length, 10);
  assert.ok(Buffer.byteLength(buildHistory(Array(9).fill(post('ñ'.repeat(2000)))).join('\n=====\n')) <= 20000);

  // Traducciones: un Azure de mentira que pasa a mayúsculas lo que no está protegido.
  const sent = [];
  const azure = async (url, options) => {
    const body = JSON.parse(options.body);
    sent.push(body);
    if (url.includes('to=fr')) return { ok: false, status: 403 };
    const up = (text) => text.replace(/<span.*?<\/span>|<[^>]+>|&\w+;|[^<&]+/g, (part) => (/^[<&]/.test(part) ? part : part.toUpperCase()));
    return { ok: true, json: async () => body.map(({ Text }) => ({ translations: [{ text: up(Text) }] })) };
  };
  const cacheFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bot-')), 'data', 'cache.json');
  const translator = new Translator({ key: 'clave' }, cacheFile, azure);
  const source = '<b>Nuevo & mejor</b>\n- el CH-47F de WB_Vehicles, cerca de MAIN\n\n- principal';
  const english = '<b>NUEVO & MEJOR</b>\n- EL CH-47F DE WB_Vehicles, CERCA DE MAIN\n\n- PRINCIPAL';
  assert.strictEqual(await translator.translate(source, 'en_us'), english);
  assert.strictEqual(sent[0][1].Text.replace(/ class="notranslate"/g, ''), 'el <span>CH-47F</span> de <span>WB_Vehicles</span>, cerca de <span>MAIN</span>');

  const files = await translateHistory([`Changelog - 1\n${source}`], translator);
  assert.strictEqual(files.en_us, `Changelog - 1 (auto)\n${english}`);
  assert.strictEqual(files.fr_fr, `Changelog - 1\n${source}`); // falla: original
  assert.strictEqual(Object.keys(files).length, 12);
  const count = sent.length;
  assert.strictEqual(await new Translator({ key: 'clave' }, cacheFile, azure).translate(source, 'en_us'), english);
  assert.strictEqual(sent.length, count); // de la caché, sin gastar

  assert.strictEqual(clarify('PLATA: podrán aparecer en la base; menú de aparición'), 'Plata: podrán reaparecer en la base; menú de reaparición');
  assert.strictEqual(clarify('desaparece; aparece en el menú; reaparecer'), 'desaparece; aparece en el menú; reaparecer');

  // Un módulo que falla al cargar o al arrancar no para a los demás.
  const started = [];
  const list = loadModules(['roto', 'falla', 'bueno'], (name) => {
    if (name === 'roto') throw new Error('no carga');
    return { name, start: () => { if (name === 'falla') throw new Error('no arranca'); started.push(name); } };
  });
  startModules(null, list);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepStrictEqual(started, ['bueno']);

  for (const command of ['add', 'remove', 'update', 'list']) assert.strictEqual(findCommandModule(command).name, 'server-status');
  console.log('OK');
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
