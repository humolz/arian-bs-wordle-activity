const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = path.join(__dirname, 'data', 'wordle.db');
let db;

function init() {
  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    -- Word queue: admin adds words, they get used in order
    CREATE TABLE IF NOT EXISTS word_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      word TEXT NOT NULL,
      added_by TEXT NOT NULL,
      added_at TEXT NOT NULL DEFAULT (datetime('now')),
      used_on TEXT DEFAULT NULL,
      position INTEGER NOT NULL
    );

    -- Daily word: the active word for a given date
    CREATE TABLE IF NOT EXISTS daily_words (
      date TEXT PRIMARY KEY,
      word TEXT NOT NULL,
      wordle_number INTEGER NOT NULL,
      set_by TEXT NOT NULL
    );

    -- Player game results
    CREATE TABLE IF NOT EXISTS game_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      avatar_url TEXT DEFAULT NULL,
      date TEXT NOT NULL,
      wordle_number INTEGER NOT NULL,
      guesses TEXT NOT NULL,
      num_guesses INTEGER NOT NULL,
      won INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, date)
    );

    -- Wordle counter
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Initialize wordle counter if not exists
  const counter = db.prepare('SELECT value FROM meta WHERE key = ?').get('wordle_count');
  if (!counter) {
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('wordle_count', '0');
  }

  return db;
}

// ==================== WORD QUEUE MANAGEMENT ====================

function addWordsToQueue(words, addedBy) {
  const maxPos = db.prepare('SELECT MAX(position) as max FROM word_queue WHERE used_on IS NULL').get();
  let pos = (maxPos?.max || 0) + 1;

  const insert = db.prepare('INSERT INTO word_queue (word, added_by, position) VALUES (?, ?, ?)');
  const results = [];

  const transaction = db.transaction((wordList) => {
    for (const word of wordList) {
      const clean = word.toUpperCase().trim();
      if (clean.length !== 5 || !/^[A-Z]+$/.test(clean)) {
        results.push({ word: clean, error: 'Must be exactly 5 letters (A-Z only)' });
        continue;
      }
      insert.run(clean, addedBy, pos++);
      results.push({ word: clean, position: pos - 1, success: true });
    }
  });

  transaction(words);
  return results;
}

function getQueuedWords() {
  return db.prepare('SELECT * FROM word_queue WHERE used_on IS NULL ORDER BY position ASC').all();
}

function removeFromQueue(wordId) {
  return db.prepare('DELETE FROM word_queue WHERE id = ? AND used_on IS NULL').run(wordId);
}

function clearQueue() {
  return db.prepare('DELETE FROM word_queue WHERE used_on IS NULL').run();
}

function reorderQueue(wordId, newPosition) {
  const word = db.prepare('SELECT * FROM word_queue WHERE id = ? AND used_on IS NULL').get(wordId);
  if (!word) return null;

  db.prepare('UPDATE word_queue SET position = ? WHERE id = ?').run(newPosition, wordId);
  return true;
}

// ==================== DAILY WORD MANAGEMENT ====================

function getTodayString() {
  const now = new Date();
  return now.toISOString().split('T')[0]; // YYYY-MM-DD
}

function getTodaysWord() {
  const today = getTodayString();
  let dailyWord = db.prepare('SELECT * FROM daily_words WHERE date = ?').get(today);

  if (!dailyWord) {
    // Try to pull from queue
    const nextWord = db.prepare('SELECT * FROM word_queue WHERE used_on IS NULL ORDER BY position ASC LIMIT 1').get();
    if (!nextWord) return null;

    // Increment wordle count
    const count = parseInt(db.prepare('SELECT value FROM meta WHERE key = ?').get('wordle_count').value) + 1;
    db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(count.toString(), 'wordle_count');

    // Set as today's word
    db.prepare('INSERT INTO daily_words (date, word, wordle_number, set_by) VALUES (?, ?, ?, ?)')
      .run(today, nextWord.word, count, nextWord.added_by);

    // Mark queue item as used
    db.prepare('UPDATE word_queue SET used_on = ? WHERE id = ?').run(today, nextWord.id);

    dailyWord = db.prepare('SELECT * FROM daily_words WHERE date = ?').get(today);
  }

  return dailyWord;
}

function setTodaysWord(word, setBy) {
  const today = getTodayString();
  const clean = word.toUpperCase().trim();

  if (clean.length !== 5 || !/^[A-Z]+$/.test(clean)) {
    return { error: 'Word must be exactly 5 letters (A-Z only)' };
  }

  const existing = db.prepare('SELECT * FROM daily_words WHERE date = ?').get(today);

  if (existing) {
    // Update today's word
    db.prepare('UPDATE daily_words SET word = ?, set_by = ? WHERE date = ?').run(clean, setBy, today);
  } else {
    const count = parseInt(db.prepare('SELECT value FROM meta WHERE key = ?').get('wordle_count').value) + 1;
    db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(count.toString(), 'wordle_count');
    db.prepare('INSERT INTO daily_words (date, word, wordle_number, set_by) VALUES (?, ?, ?, ?)')
      .run(today, clean, count, setBy);
  }

  return { success: true, word: clean, date: today };
}

function getWordleNumber() {
  const today = getTodayString();
  const daily = db.prepare('SELECT wordle_number FROM daily_words WHERE date = ?').get(today);
  if (daily) return daily.wordle_number;

  const count = parseInt(db.prepare('SELECT value FROM meta WHERE key = ?').get('wordle_count').value);
  return count + 1;
}

// ==================== GAME RESULTS ====================

function saveGameResult(userId, username, avatarUrl, date, wordleNumber, guesses, numGuesses, won) {
  try {
    db.prepare(`
      INSERT OR REPLACE INTO game_results (user_id, username, avatar_url, date, wordle_number, guesses, num_guesses, won)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(userId, username, avatarUrl, date, wordleNumber, JSON.stringify(guesses), numGuesses, won ? 1 : 0);
    return { success: true };
  } catch (err) {
    return { error: err.message };
  }
}

function getGameResult(userId, date) {
  return db.prepare('SELECT * FROM game_results WHERE user_id = ? AND date = ?').get(userId, date);
}

function getTodaysResults() {
  const today = getTodayString();
  return db.prepare('SELECT * FROM game_results WHERE date = ? ORDER BY won DESC, num_guesses ASC').all(today);
}

function getPlayerStats(userId) {
  const games = db.prepare('SELECT * FROM game_results WHERE user_id = ? ORDER BY date DESC').all(userId);

  if (games.length === 0) return null;

  const totalGames = games.length;
  const wins = games.filter(g => g.won).length;
  const winRate = Math.round((wins / totalGames) * 100);

  // Calculate streaks
  let currentStreak = 0;
  let maxStreak = 0;
  let tempStreak = 0;

  for (const game of games) {
    if (game.won) {
      tempStreak++;
      maxStreak = Math.max(maxStreak, tempStreak);
    } else {
      tempStreak = 0;
    }
  }

  // Current streak (from most recent)
  for (const game of games) {
    if (game.won) currentStreak++;
    else break;
  }

  // Guess distribution
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (const game of games) {
    if (game.won && distribution[game.num_guesses] !== undefined) {
      distribution[game.num_guesses]++;
    }
  }

  return {
    totalGames,
    wins,
    winRate,
    currentStreak,
    maxStreak,
    distribution,
    recentGames: games.slice(0, 10)
  };
}

function getAllTodaysStats() {
  const today = getTodayString();
  const results = db.prepare(`
    SELECT * FROM game_results WHERE date = ? ORDER BY won DESC, num_guesses ASC
  `).all(today);

  return results.map(r => ({
    ...r,
    guesses: JSON.parse(r.guesses)
  }));
}

module.exports = {
  init,
  addWordsToQueue,
  getQueuedWords,
  removeFromQueue,
  clearQueue,
  reorderQueue,
  getTodaysWord,
  setTodaysWord,
  getWordleNumber,
  getTodayString,
  saveGameResult,
  getGameResult,
  getTodaysResults,
  getPlayerStats,
  getAllTodaysStats
};
