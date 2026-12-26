// Lista de módulos del bot. Cada uno trabaja por su cuenta: si uno falla al cargar o al arrancar, los demás siguen.
// Para añadir otro: crear modules/<nombre>.js con { name, start(client) } y, si tiene comandos,
// { commands: [...], onCommand(interaction, client) }; luego ponerlo en esta lista (y en deploy-commands.js).
const MODULES = ['server-status', 'changelog'];

function loadModules(names, load = (name) => require(`./${name}`)) {
  const loaded = [];
  for (const name of names) {
    try {
      loaded.push(load(name));
    } catch (err) {
      console.error(`[${name}] No se pudo cargar: ${err.message}`);
    }
  }
  return loaded;
}

const modules = loadModules(MODULES);

function startModules(client, list = modules) {
  for (const mod of list) {
    Promise.resolve()
      .then(() => mod.start(client))
      .catch((err) => console.error(`[${mod.name}] No se pudo arrancar: ${err.message}`));
  }
}

function findCommandModule(commandName) {
  return modules.find((mod) => mod.commands?.includes(commandName));
}

module.exports = { loadModules, startModules, findCommandModule };
