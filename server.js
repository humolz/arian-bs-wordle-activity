require('dotenv').config();
const express = require('express');
const path = require('path');
const { Client, GatewayIntentBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder, REST, Routes, AttachmentBuilder } = require('discord.js');
const db = require('./database');

// ==================== CONFIG ====================
const PORT = process.env.PORT || 3000;
const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map(id => id.trim());
const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;

// ==================== DATABASE INIT ====================
db.init();

// ==================== EXPRESS SERVER ====================
const app = express();
app.use(express.json());

// CORS - allow Discord's Activity proxy to reach our API
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

app.use(express.static(path.join(__dirname, 'public')));

// API: Get today's game info (no word revealed)
app.get('/api/game', (req, res) => {
  const todaysWord = db.getTodaysWord();
  if (!todaysWord) {
    return res.json({ error: 'No word set for today. An admin needs to add words!' });
  }
  res.json({
    date: todaysWord.date,
    wordleNumber: todaysWord.wordle_number,
    wordLength: todaysWord.word.length
  });
});

// API: Submit a guess
app.post('/api/guess', (req, res) => {
  const { guess, userId } = req.body;
  const todaysWord = db.getTodaysWord();

  if (!todaysWord) {
    return res.json({ error: 'No word set for today!' });
  }

  const word = todaysWord.word.toUpperCase();
  const guessUpper = (guess || '').toUpperCase().trim();

  if (guessUpper.length !== 5) {
    return res.json({ error: 'Guess must be 5 letters' });
  }
  if (!/^[A-Z]+$/.test(guessUpper)) {
    return res.json({ error: 'Only letters A-Z allowed' });
  }

  // Evaluate guess
  const result = evaluateGuess(guessUpper, word);
  const correct = guessUpper === word;

  res.json({
    guess: guessUpper,
    result,
    correct,
    wordleNumber: todaysWord.wordle_number
  });
});

// API: Reveal word (only after game over)
app.post('/api/reveal', (req, res) => {
  const todaysWord = db.getTodaysWord();
  if (!todaysWord) return res.json({ error: 'No word today' });
  res.json({ word: todaysWord.word });
});

// API: Save game result
app.post('/api/result', (req, res) => {
  const { userId, username, avatarUrl, guesses, numGuesses, won } = req.body;
  const todaysWord = db.getTodaysWord();
  if (!todaysWord) return res.json({ error: 'No word today' });

  const result = db.saveGameResult(
    userId, username, avatarUrl,
    todaysWord.date, todaysWord.wordle_number,
    guesses, numGuesses, won
  );
  res.json(result);
});

// API: Get user's existing game for today (to restore state)
app.get('/api/my-game/:userId', (req, res) => {
  const today = db.getTodayString();
  const result = db.getGameResult(req.params.userId, today);
  if (result) {
    result.guesses = JSON.parse(result.guesses);
  }
  res.json(result || { notPlayed: true });
});

// API: Get today's leaderboard/stats
app.get('/api/stats/today', (req, res) => {
  const stats = db.getAllTodaysStats();
  res.json(stats);
});

// API: Get player stats
app.get('/api/stats/player/:userId', (req, res) => {
  const stats = db.getPlayerStats(req.params.userId);
  res.json(stats || { noData: true });
});

// API: Get queue (admin only - checked on frontend)
app.get('/api/admin/queue', (req, res) => {
  const queue = db.getQueuedWords();
  res.json(queue);
});

// API: Get config info
app.get('/api/config', (req, res) => {
  res.json({
    logoUrl: process.env.LOGO_URL || null,
    publicUrl: process.env.PUBLIC_URL || PUBLIC_URL,
    clientId: process.env.CLIENT_ID || null,
    adminIds: ADMIN_IDS
  });
});

// API: Discord OAuth2 token exchange (for Activity SDK auth)
app.post('/api/discord-token', async (req, res) => {
  const { code } = req.body;
  if (!code) return res.status(400).json({ error: 'No code provided' });

  try {
    const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.CLIENT_ID,
        client_secret: process.env.CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: code
      })
    });

    const tokenData = await tokenRes.json();
    res.json(tokenData);
  } catch (err) {
    console.error('Token exchange error:', err);
    res.status(500).json({ error: 'Token exchange failed' });
  }
});

// Evaluate a 5-letter guess against the answer
function evaluateGuess(guess, answer) {
  const result = Array(5).fill('absent'); // gray
  const answerArr = answer.split('');
  const guessArr = guess.split('');
  const used = Array(5).fill(false);

  // First pass: correct positions (green)
  for (let i = 0; i < 5; i++) {
    if (guessArr[i] === answerArr[i]) {
      result[i] = 'correct';
      used[i] = true;
      guessArr[i] = null; // mark as handled
    }
  }

  // Second pass: present but wrong position (yellow)
  for (let i = 0; i < 5; i++) {
    if (guessArr[i] === null) continue; // already matched
    for (let j = 0; j < 5; j++) {
      if (!used[j] && guessArr[i] === answerArr[j]) {
        result[i] = 'present';
        used[j] = true;
        break;
      }
    }
  }

  return result;
}

// ==================== HELPER: Build grid text for a player ====================
function buildPlayerGrid(guesses) {
  return guesses.map(g => {
    if (!Array.isArray(g)) return '⬛⬛⬛⬛⬛';
    return g.map(cell => {
      if (cell === 'correct') return '🟩';
      if (cell === 'present') return '🟨';
      return '⬛';
    }).join('');
  }).join('\n');
}

// ==================== DISCORD BOT ====================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

function isAdmin(userId) {
  return ADMIN_IDS.includes(userId);
}

client.on('ready', () => {
  console.log(`Bot logged in as ${client.user.tag}`);
  console.log(`Activity URL: ${PUBLIC_URL}`);

  // Schedule daily word rotation check every hour
  setInterval(() => {
    const word = db.getTodaysWord();
    if (word) {
      console.log(`Today's word is set: Wordle #${word.wordle_number}`);
    } else {
      console.log('Warning: No word set for today and queue is empty!');
    }
  }, 3600000);
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  const { commandName } = interaction;

  // ---- /wordle ----
  if (commandName === 'wordle') {
    const todaysWord = db.getTodaysWord();
    if (!todaysWord) {
      return interaction.reply({
        content: 'No Wordle available today! An admin needs to add words to the queue.',
        ephemeral: true
      });
    }

    const embed = new EmbedBuilder()
      .setTitle("Arian B's Wordle")
      .setDescription(`**Wordle No. ${todaysWord.wordle_number}**\nGet 6 chances to guess a 5-letter word curated by Arian B.`)
      .setColor(0x538D4E)
      .setTimestamp();

    if (process.env.LOGO_URL) {
      embed.setThumbnail(process.env.LOGO_URL);
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('wordle_play')
        .setLabel('Play Now')
        .setStyle(ButtonStyle.Success)
        .setEmoji('🟩'),
      new ButtonBuilder()
        .setCustomId('wordle_stats')
        .setLabel('View Stats')
        .setStyle(ButtonStyle.Secondary)
    );

    await interaction.reply({ embeds: [embed], components: [row] });
  }

  // ---- /setword ----
  if (commandName === 'setword') {
    if (!isAdmin(interaction.user.id)) {
      return interaction.reply({ content: 'You do not have permission to set words.', ephemeral: true });
    }

    const word = interaction.options.getString('word');
    const result = db.setTodaysWord(word, interaction.user.id);

    if (result.error) {
      return interaction.reply({ content: `Error: ${result.error}`, ephemeral: true });
    }

    await interaction.reply({
      content: `Today's word has been set! (Hidden for fairness)`,
      ephemeral: true
    });
  }

  // ---- /addwords ----
  if (commandName === 'addwords') {
    if (!isAdmin(interaction.user.id)) {
      return interaction.reply({ content: 'You do not have permission to add words.', ephemeral: true });
    }

    const wordsInput = interaction.options.getString('words');
    const words = wordsInput.split(/[,\s]+/).filter(w => w.length > 0);

    const results = db.addWordsToQueue(words, interaction.user.id);
    const success = results.filter(r => r.success);
    const errors = results.filter(r => r.error);

    let msg = `Added **${success.length}** word(s) to the queue.`;
    if (errors.length > 0) {
      msg += `\nFailed: ${errors.map(e => `${e.word} (${e.error})`).join(', ')}`;
    }

    const queue = db.getQueuedWords();
    msg += `\n\nQueue now has **${queue.length}** word(s) lined up.`;

    await interaction.reply({ content: msg, ephemeral: true });
  }

  // ---- /queue ----
  if (commandName === 'queue') {
    if (!isAdmin(interaction.user.id)) {
      return interaction.reply({ content: 'You do not have permission to view the queue.', ephemeral: true });
    }

    const queue = db.getQueuedWords();
    if (queue.length === 0) {
      return interaction.reply({ content: 'The word queue is empty! Use `/addwords` to add some.', ephemeral: true });
    }

    const list = queue.map((w, i) => `${i + 1}. ||${w.word}|| (added ${w.added_at})`).join('\n');

    const embed = new EmbedBuilder()
      .setTitle('Word Queue')
      .setDescription(list)
      .setFooter({ text: `${queue.length} words queued | Words are auto-used daily in order` })
      .setColor(0xB59F3B);

    await interaction.reply({ embeds: [embed], ephemeral: true });
  }

  // ---- /clearqueue ----
  if (commandName === 'clearqueue') {
    if (!isAdmin(interaction.user.id)) {
      return interaction.reply({ content: 'You do not have permission.', ephemeral: true });
    }

    db.clearQueue();
    await interaction.reply({ content: 'Word queue has been cleared.', ephemeral: true });
  }

  // ---- /stats ---- (NYT Wordle style)
  if (commandName === 'stats') {
    const todaysResults = db.getAllTodaysStats();
    const todaysWord = db.getTodaysWord();

    if (!todaysWord) {
      return interaction.reply({ content: 'No Wordle active today.', ephemeral: true });
    }

    if (todaysResults.length === 0) {
      return interaction.reply({
        content: `**Wordle No. ${todaysWord.wordle_number}** - No one has played yet today!`,
        ephemeral: false
      });
    }

    // Build NYT-style stats with individual player cards
    const embeds = [];

    // Header embed - like NYT's "X and Y were playing" header
    const playerNames = todaysResults.map(r => r.username);
    const playingText = playerNames.length === 1
      ? `${playerNames[0]} played`
      : playerNames.length === 2
        ? `${playerNames[0]} and ${playerNames[1]} were playing`
        : `${playerNames.slice(0, -1).join(', ')} and ${playerNames[playerNames.length - 1]} were playing`;

    const headerEmbed = new EmbedBuilder()
      .setAuthor({
        name: "Arian B's Wordle",
        iconURL: client.user?.displayAvatarURL() || undefined
      })
      .setDescription(`**${playingText}**`)
      .setColor(0x538D4E);
    embeds.push(headerEmbed);

    // Main results embed with all player grids side by side
    const resultEmbed = new EmbedBuilder()
      .setTitle(`Wordle No. ${todaysWord.wordle_number}`)
      .setColor(0x538D4E)
      .setTimestamp();

    // Add each player as an inline field (side by side like NYT)
    for (const r of todaysResults) {
      const grid = buildPlayerGrid(r.guesses);
      const status = r.won ? `${r.num_guesses}/6` : 'X/6';
      const avatarUrl = r.avatar_url || null;

      resultEmbed.addFields({
        name: `${r.username}  -  ${status}`,
        value: grid,
        inline: true
      });
    }

    // Add summary footer
    const winners = todaysResults.filter(r => r.won);
    const avgGuesses = winners.length > 0
      ? (winners.reduce((sum, r) => sum + r.num_guesses, 0) / winners.length).toFixed(1)
      : 'N/A';
    resultEmbed.setFooter({
      text: `${todaysResults.length} played | ${winners.length} won | Avg guesses: ${avgGuesses}`
    });

    embeds.push(resultEmbed);

    // Activity launch button
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('wordle_play')
        .setLabel('Play now!')
        .setStyle(ButtonStyle.Success)
        .setEmoji('🟩')
    );

    await interaction.reply({ embeds, components: [row] });
  }

  // ---- /launch ----
  if (commandName === 'launch') {
    const todaysWord = db.getTodaysWord();
    const currentUrl = process.env.PUBLIC_URL || PUBLIC_URL;

    const embed = new EmbedBuilder()
      .setTitle("Arian B's Wordle")
      .setDescription(todaysWord
        ? `**Wordle No. ${todaysWord.wordle_number}** is ready!\nGet 6 chances to guess today's 5-letter word.`
        : 'No word set for today yet!')
      .setColor(0x538D4E);

    if (client.user) {
      embed.setThumbnail(client.user.displayAvatarURL());
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('Open in Browser')
        .setStyle(ButtonStyle.Link)
        .setURL(`${currentUrl}${todaysWord ? `?wordle=${todaysWord.wordle_number}` : ''}`)
        .setEmoji('🌐')
    );

    await interaction.reply({
      content: "**Launch Arian B's Wordle from the Activities menu!**\n\nClick the 🚀 rocket icon (or the Activities button) at the bottom of this voice/text channel to find **Arian B's Wordle** and start playing.",
      embeds: [embed],
      components: [row]
    });
  }

  // ---- /mystats ----
  if (commandName === 'mystats') {
    const stats = db.getPlayerStats(interaction.user.id);
    if (!stats) {
      return interaction.reply({ content: "You haven't played any Wordles yet!", ephemeral: true });
    }

    // NYT-style personal stats
    const embed = new EmbedBuilder()
      .setAuthor({
        name: `${interaction.user.displayName}'s Wordle Stats`,
        iconURL: interaction.user.displayAvatarURL()
      })
      .setColor(0x538D4E)
      .setThumbnail(interaction.user.displayAvatarURL({ size: 128 }));

    // Stats row like NYT (Win Ratio, Current Streak, Best Streak)
    embed.addFields(
      { name: 'Played', value: `**${stats.totalGames}**`, inline: true },
      { name: 'Win %', value: `**${stats.winRate}%**`, inline: true },
      { name: '\u200b', value: '\u200b', inline: true },
      { name: 'Current Streak', value: `**${stats.currentStreak}**`, inline: true },
      { name: 'Max Streak', value: `**${stats.maxStreak}**`, inline: true },
      { name: '\u200b', value: '\u200b', inline: true }
    );

    // Guess distribution with bar chart style
    const maxCount = Math.max(...Object.values(stats.distribution), 1);
    const distLines = Object.entries(stats.distribution).map(([num, count]) => {
      const barLen = Math.max(1, Math.round((count / maxCount) * 8));
      const bar = '🟩'.repeat(barLen);
      const isLastGuess = stats.recentGames[0]?.won && stats.recentGames[0]?.num_guesses === parseInt(num);
      return `**${num}** ${bar} ${count}${isLastGuess ? ' ⬅️' : ''}`;
    }).join('\n');

    embed.addFields({ name: 'Guess Distribution', value: distLines || 'No data yet' });

    // Show recent game grids
    const recentWon = stats.recentGames.filter(g => g.won).slice(0, 3);
    if (recentWon.length > 0) {
      const recentText = recentWon.map(g => {
        const guesses = JSON.parse(g.guesses);
        const grid = buildPlayerGrid(guesses);
        return `**#${g.wordle_number}** - ${g.num_guesses}/6\n${grid}`;
      }).join('\n\n');
      embed.addFields({ name: 'Recent Games', value: recentText });
    }

    await interaction.reply({ embeds: [embed], ephemeral: true });
  }
});

// Handle button interactions
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;

  if (interaction.customId === 'wordle_play') {
    const todaysWord = db.getTodaysWord();
    if (!todaysWord) {
      return interaction.reply({ content: 'No word set today!', ephemeral: true });
    }
    const currentUrl = process.env.PUBLIC_URL || PUBLIC_URL;
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('Open in Browser')
        .setStyle(ButtonStyle.Link)
        .setURL(`${currentUrl}?wordle=${todaysWord.wordle_number}`)
        .setEmoji('🌐')
    );
    await interaction.reply({
      content: `**Launch Arian B's Wordle from the Activities menu!**\n\nClick the 🚀 rocket icon (or the Activities button) at the bottom of this voice/text channel to find **Arian B's Wordle** and start playing.`,
      components: [row],
      ephemeral: true
    });
    return;
  }

  if (interaction.customId === 'wordle_stats') {
    const todaysResults = db.getAllTodaysStats();
    const todaysWord = db.getTodaysWord();

    if (!todaysWord || todaysResults.length === 0) {
      return interaction.reply({ content: 'No results yet today!', ephemeral: true });
    }

    const resultEmbed = new EmbedBuilder()
      .setTitle(`Wordle No. ${todaysWord.wordle_number} - Stats`)
      .setColor(0x538D4E);

    for (const r of todaysResults) {
      const grid = buildPlayerGrid(r.guesses);
      const status = r.won ? `${r.num_guesses}/6` : 'X/6';
      resultEmbed.addFields({
        name: `${r.username}  -  ${status}`,
        value: grid,
        inline: true
      });
    }

    await interaction.reply({ embeds: [resultEmbed], ephemeral: true });
  }
});

// ==================== START ====================
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Game available at: ${PUBLIC_URL}`);
});

if (process.env.DISCORD_TOKEN) {
  client.login(process.env.DISCORD_TOKEN).catch(err => {
    console.error('Failed to login to Discord:', err.message);
    console.log('Bot will not be active, but the web game is still available.');
  });
} else {
  console.log('No DISCORD_TOKEN set - bot will not start, but web server is running.');
}
