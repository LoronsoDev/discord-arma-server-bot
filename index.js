require('dotenv').config();
const { Client, GatewayIntentBits, PermissionFlagsBits } = require('discord.js');
const { startModules, findCommandModule } = require('./modules');

// Solo Guilds a propósito: pedir aquí un intent privilegiado (p. ej. MessageContent) que no esté activado
// en el portal de Discord impide conectarse al bot entero.
const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  try {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return await interaction.reply({ content: 'Solo administradores pueden usar este comando.', ephemeral: true });
    }

    const mod = findCommandModule(interaction.commandName);
    if (mod) await mod.onCommand(interaction, client);
  } catch (err) {
    console.error(`Error en /${interaction.commandName}:`, err.message);
  }
});

client.once('ready', () => {
  console.log(`Bot conectado como ${client.user.tag}`);
  startModules(client);
});

client.on('error', (err) => console.error('Client error:', err.message));

client.login(process.env.DISCORD_TOKEN).catch((err) => {
  console.error('Fatal startup error:', err.message);
  process.exit(1);
});
