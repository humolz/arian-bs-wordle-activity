require('dotenv').config();
const { REST, Routes, SlashCommandBuilder } = require('discord.js');

const commands = [
  new SlashCommandBuilder()
    .setName('wordle')
    .setDescription("Play today's Arian B's Wordle!"),

  new SlashCommandBuilder()
    .setName('setword')
    .setDescription('[Admin] Set today\'s word directly')
    .addStringOption(opt =>
      opt.setName('word')
        .setDescription('The 5-letter word for today')
        .setRequired(true)
        .setMinLength(5)
        .setMaxLength(5)
    ),

  new SlashCommandBuilder()
    .setName('addwords')
    .setDescription('[Admin] Add words to the daily queue')
    .addStringOption(opt =>
      opt.setName('words')
        .setDescription('Words separated by commas or spaces (e.g. "CRANE LIGHT POWER")')
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('queue')
    .setDescription('[Admin] View the word queue'),

  new SlashCommandBuilder()
    .setName('clearqueue')
    .setDescription('[Admin] Clear all queued words'),

  new SlashCommandBuilder()
    .setName('stats')
    .setDescription("View today's Wordle leaderboard"),

  new SlashCommandBuilder()
    .setName('mystats')
    .setDescription('View your personal Wordle stats'),

  new SlashCommandBuilder()
    .setName('launch')
    .setDescription("Launch Arian B's Wordle game"),
].map(cmd => cmd.toJSON());

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

(async () => {
  const GUILD_ID = process.env.GUILD_ID;

  try {
    console.log('Registering slash commands...\n');

    if (GUILD_ID) {
      // Guild commands = instant, no Entry Point conflict
      console.log(`Using GUILD mode (server: ${GUILD_ID}) - commands appear instantly!\n`);

      // First: clear any old GLOBAL commands that cause duplicates
      try {
        const globalCmds = await rest.get(
          Routes.applicationCommands(process.env.CLIENT_ID)
        );

        // Only keep Entry Point commands globally, remove all others
        const entryPoints = globalCmds.filter(
          cmd => cmd.type === 4 || cmd.handler === 2
        );

        if (globalCmds.length > entryPoints.length) {
          console.log(`Cleaning up ${globalCmds.length - entryPoints.length} old global command(s) to remove duplicates...`);
          await rest.put(
            Routes.applicationCommands(process.env.CLIENT_ID),
            { body: entryPoints }
          );
          console.log('Global commands cleaned up!\n');
        }
      } catch (cleanupErr) {
        console.log('Note: Could not clean global commands (non-fatal):', cleanupErr.message);
      }

      // Now register guild commands
      await rest.put(
        Routes.applicationGuildCommands(process.env.CLIENT_ID, GUILD_ID),
        { body: commands }
      );

    } else {
      // Global commands - need to preserve Entry Point
      console.log('Using GLOBAL mode - commands may take up to 1 hour to appear.\n');

      const existingCommands = await rest.get(
        Routes.applicationCommands(process.env.CLIENT_ID)
      );

      const entryPointCommands = existingCommands.filter(
        cmd => cmd.type === 4 || cmd.handler === 2
      );

      if (entryPointCommands.length > 0) {
        console.log(`Found ${entryPointCommands.length} Entry Point command(s) - preserving them.\n`);
      }

      const allCommands = [...commands, ...entryPointCommands];

      await rest.put(
        Routes.applicationCommands(process.env.CLIENT_ID),
        { body: allCommands }
      );
    }

    console.log('Successfully registered commands:');
    commands.forEach(cmd => console.log(`  /${cmd.name} - ${cmd.description}`));

    if (!GUILD_ID) {
      console.log('\nTip: Set GUILD_ID in .env for instant command registration.');
    }

  } catch (error) {
    console.error('Bulk update failed, trying individual registration...\n');

    const route = GUILD_ID
      ? Routes.applicationGuildCommands(process.env.CLIENT_ID, GUILD_ID)
      : Routes.applicationCommands(process.env.CLIENT_ID);

    let successCount = 0;
    for (const cmd of commands) {
      try {
        await rest.post(route, { body: cmd });
        console.log(`  /${cmd.name} - registered`);
        successCount++;
      } catch (err) {
        console.error(`  /${cmd.name} - FAILED: ${err.message}`);
      }
    }

    console.log(`\n${successCount}/${commands.length} commands registered.`);
  }
})();
