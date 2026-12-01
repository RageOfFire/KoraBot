require('dotenv').config();

const { REST, Routes } = require('discord.js');
const fs   = require('fs');
const path = require('path');

const commands = [];

function collectCommands(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectCommands(fullPath);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      const cmd = require(fullPath);
      if (cmd?.data) {
        commands.push(cmd.data.toJSON());
        console.log(`[COLLECT] /${cmd.data.name}`);
      }
    }
  }
}

collectCommands(path.join(__dirname, 'slashcommands'));

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

(async () => {
  try {
    console.log(`\nDeploying ${commands.length} slash commands...`);

    await rest.put(
      Routes.applicationCommands(process.env.CLIENT_ID),
      { body: commands }
    );

    console.log('✅ All commands deployed successfully!\n');
  } catch (err) {
    console.error('❌ Deploy failed:', err);
  }
})();
