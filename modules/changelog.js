// Módulo "changelog": copia los últimos mensajes del canal de changelog a un Gist, de donde lo lee
// el servidor de Arma para el menú de pausa (mod WB_ServerUI).
// Formato del archivo: changelogs separados por una línea "=====", el más nuevo primero. En cada uno,
// primera línea = título y resto = texto con <b> como único formato.
//
// El original va en changelog.txt y cada traducción en changelog_<idioma>.txt.
//
// .env: CHANGELOG_CHANNEL_ID, GIST_ID y GITHUB_TOKEN (solo permiso para gists). Si falta alguno, no se activa.
// AZURE_TRANSLATOR_KEY es opcional (y AZURE_TRANSLATOR_REGION si el recurso no es global): sin ella no hay traducciones. Lo que no se pueda traducir sale en el idioma original.
// Necesita "Message Content Intent" activado en el portal de Discord; si no, los mensajes llegan vacíos.
const path = require('node:path');
const { Routes } = require('discord.js');
const { Translator, LANGUAGES } = require('../lib/translator');

const CHECK_INTERVAL = 5 * 60_000;
const CACHE_FILE = path.join(__dirname, '..', 'data', 'translations.json');
const SEPARATOR = '\n=====\n';
const MAX_ENTRIES = 10;
const MAX_BYTES = 5500; // por changelog
const MAX_HISTORY_BYTES = 20_000; // el mod rechaza más de 24000
const NORMAL_TYPES = [0, 19]; // mensaje normal y respuesta

function cleanText(content) {
  return content
    .replace(/\r/g, '')
    .replace(/```\w*\n?/g, '')
    .replace(/<a?:\w+:\d+>|<(?:@[!&]?|#)\d+>|<t:[^>]*>|<\/[^>]*>|@(?:everyone|here)/g, '')
    .replace(/\[([^\]]+)\]\(<?https?:[^)]*\)/g, '$1')
    .replace(/<?https?:\/\/\S+/g, '')
    .replace(/[<>]/g, '')
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}]/gu, '')
    .replace(/^\s*(?:#{1,3}|-#)\s+(.+)$/gm, (_, title) => `<b>${title.replace(/\*\*/g, '').trim()}</b>`)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/^<b>\s+/gm, '<b>')
    .replace(/\s+<\/b>$/gm, '</b>')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]+)\*/g, '$1$2')
    .replace(/(^|\W)_(?=\S)([^_\n]+)_(?!\w)/gm, '$1$2')
    .replace(/~~|\|\||`/g, '')
    .replace(/^(\s*)[*•]\s+/gm, '$1- ')
    .replace(/(\S)[^\S\n]{2,}/g, '$1 ')
    .replace(/[^\S\n]+$/gm, '')
    .replace(/^=+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function buildChangelog(message) {
  let text = cleanText(message.content);
  if (!text) return null;

  if (Buffer.byteLength(text) > MAX_BYTES) {
    const lines = text.split('\n');
    while (lines.length > 1 && Buffer.byteLength(lines.join('\n')) > MAX_BYTES) lines.pop();
    text = `${lines.join('\n')}\n...`;
  }

  const date = new Date(message.timestamp).toLocaleDateString('es-ES', {
    day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Madrid',
  });
  return `Changelog - ${date}\n${text}`;
}

// Los últimos changelogs, el más nuevo primero.
function buildHistory(messages) {
  const history = [];
  let bytes = 0;
  for (const message of messages) {
    const changelog = buildChangelog(message);
    if (!changelog) continue;

    bytes += Buffer.byteLength(changelog + SEPARATOR);
    if (history.length === MAX_ENTRIES || bytes > MAX_HISTORY_BYTES) break;
    history.push(changelog);
  }
  return history;
}

// { idioma: texto del archivo }. Un fallo del traductor corta el intento: lo que falte sale sin traducir y se
// reintenta en la siguiente comprobación.
async function translateHistory(history, translator) {
  const files = {};
  let failure = null;
  for (const language of Object.keys(LANGUAGES)) {
    const entries = [];
    for (const changelog of history) {
      const [title, ...lines] = changelog.split('\n');
      let entry = changelog;
      if (!failure) {
        try {
          entry = `${title} (auto)\n${await translator.translate(lines.join('\n'), language)}`;
        } catch (err) {
          failure = err;
        }
      }
      entries.push(entry);
    }
    files[language] = entries.join(SEPARATOR);
  }
  translator.save(history.map((changelog) => changelog.split('\n').slice(1).join('\n')));
  if (failure) console.error(`[changelog] Traducción incompleta: ${failure.message}`);
  return files;
}

async function readMessages(client, channelId) {
  const messages = await client.rest.get(Routes.channelMessages(channelId), {
    query: new URLSearchParams({ limit: '50' }),
  });
  const normal = messages.filter((message) => NORMAL_TYPES.includes(message.type));
  const withText = normal.filter((message) => message.content);
  if (withText.length === 0 && normal.length > 0) {
    throw new Error('los mensajes llegan vacíos: activa "Message Content Intent" en el portal de Discord');
  }
  return withText;
}

async function saveGist(gistId, token, files) {
  const response = await fetch(`https://api.github.com/gists/${gistId}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'discord-arma-bot',
    },
    body: JSON.stringify({ files }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`GitHub respondió ${response.status}`);
}

async function start(client) {
  const { CHANGELOG_CHANNEL_ID: channelId, GIST_ID: gistId, GITHUB_TOKEN: token } = process.env;
  if (!channelId || !gistId || !token) {
    console.log('[changelog] Desactivado: faltan CHANGELOG_CHANNEL_ID, GIST_ID o GITHUB_TOKEN en .env');
    return;
  }

  const { AZURE_TRANSLATOR_KEY: key, AZURE_TRANSLATOR_REGION: region } = process.env;
  const translator = key ? new Translator({ key, region }, CACHE_FILE) : null;
  if (!translator) console.log('[changelog] Sin traducciones: falta AZURE_TRANSLATOR_KEY en .env');

  const saved = {};
  const saveChanged = async (contents) => {
    const changed = Object.entries(contents).filter(([file, content]) => saved[file] !== content);
    if (changed.length === 0) return;

    await saveGist(gistId, token, Object.fromEntries(changed.map(([file, content]) => [file, { content }])));
    Object.assign(saved, Object.fromEntries(changed));
    console.log(`[changelog] Actualizado: ${changed.map(([file]) => file).join(', ')}`);
  };

  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      const history = buildHistory(await readMessages(client, channelId));
      if (history.length === 0) return;

      // Primero el original, para que no dependa de las traducciones.
      await saveChanged({ 'changelog.txt': history.join(SEPARATOR) });
      if (!translator) return;

      const files = await translateHistory(history, translator);
      await saveChanged(Object.fromEntries(Object.entries(files).map(([language, text]) => [`changelog_${language}.txt`, text])));
    } catch (err) {
      console.error(`[changelog] ${err.message}`);
    } finally {
      busy = false;
    }
  };

  await check();
  setInterval(check, CHECK_INTERVAL);
}

module.exports = { name: 'changelog', start, cleanText, buildChangelog, buildHistory, readMessages, translateHistory };
