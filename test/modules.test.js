// node test/modules.test.js
const assert = require('node:assert');
const { loadModules, startModules, findCommandModule } = require('../modules');
const { cleanText, buildChangelog, buildHistory, readMessages } = require('../modules/changelog');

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
  assert.strictEqual(buildHistory([post('b\n====='), post('🚁'), post('a')]), 'Changelog - 25/12/2026\nb\n=====\nChangelog - 25/12/2026\na');
  assert.strictEqual(buildHistory(Array(30).fill(post('x'))).split('=====').length, 10);
  assert.ok(Buffer.byteLength(buildHistory(Array(9).fill(post('ñ'.repeat(2000))))) <= 20000);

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
