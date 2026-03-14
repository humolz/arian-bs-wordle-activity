# Arian B's Wordle - Custom Discord Wordle Bot

A custom Wordle game for your Discord server where an admin curates the daily words.

## Features

- **Admin-controlled words** - Only designated admins can set words or queue them up
- **Word queue** - Queue up multiple words and they auto-rotate daily
- **Full Wordle game** - 6x5 board, on-screen keyboard, AND physical keyboard support
- **Dark/Light mode** - Toggle in the top-right corner
- **Branded splash screen** - Custom logo, "Arian B's Wordle" branding
- **Player stats** - Track win rate, streaks, guess distribution
- **Leaderboard** - See everyone's results with profile pics and mini-grids
- **Share results** - Copy your emoji grid to clipboard

## Quick Setup

### 1. Create a Discord Application

1. Go to [Discord Developer Portal](https://discord.com/developers/applications)
2. Click **New Application**, name it "Arian B's Wordle"
3. Go to **Bot** tab → Click **Add Bot**
4. Copy the **Bot Token**
5. Under **Privileged Gateway Intents**, enable **Message Content Intent**
6. Go to **General Information** → Copy the **Application ID**

### 2. Invite the Bot

Use this URL (replace `YOUR_CLIENT_ID`):
```
https://discord.com/api/oauth2/authorize?client_id=YOUR_CLIENT_ID&permissions=2147483648&scope=bot%20applications.commands
```

### 3. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` with your values:
- `DISCORD_TOKEN` - Your bot token
- `CLIENT_ID` - Your application ID
- `ADMIN_IDS` - Comma-separated Discord user IDs of admins (right-click user → Copy User ID)
- `PUBLIC_URL` - Where the web game is hosted
- `LOGO_URL` - (Optional) URL to your custom logo image

### 4. Install & Run

```bash
npm install
npm run deploy-commands   # Register slash commands
npm start                 # Start bot + web server
```

### 5. Finding Your Discord User ID

1. Open Discord Settings → Advanced → Enable **Developer Mode**
2. Right-click on the user who should be admin → **Copy User ID**
3. Paste it into `ADMIN_IDS` in your `.env` file

## Bot Commands

| Command | Who | Description |
|---------|-----|-------------|
| `/wordle` | Everyone | Shows today's Wordle with a Play button |
| `/stats` | Everyone | Shows today's leaderboard |
| `/mystats` | Everyone | Shows your personal stats |
| `/setword` | Admin | Set today's word directly |
| `/addwords` | Admin | Add words to the queue (comma/space separated) |
| `/queue` | Admin | View all queued words |
| `/clearqueue` | Admin | Clear the word queue |

## How the Word Queue Works

1. Admin uses `/addwords CRANE LIGHT POWER GHOST FLAME`
2. Words are queued in order
3. Each day, the next word in the queue becomes the daily word automatically
4. Admin can also use `/setword` to override today's word at any time
5. Use `/queue` to see what's coming up

## Hosting Options

The web game needs to be accessible via a public URL. Options:

- **Railway** - `railway up` (easiest)
- **Render** - Connect your GitHub repo
- **VPS** - Run with `pm2 start server.js`
- **Replit** - Import the project and run

Set your `PUBLIC_URL` in `.env` to match wherever you host it.

## Project Structure

```
arian-b-wordle/
├── server.js          # Express server + Discord bot
├── database.js        # SQLite database layer
├── deploy-commands.js # Register slash commands
├── package.json
├── .env.example
├── data/              # SQLite database stored here
└── public/
    └── index.html     # Full game (splash, board, keyboard, stats)
```

## Customization

- **Logo**: Set `LOGO_URL` in `.env` to any image URL
- **Colors**: Edit CSS variables in `public/index.html`
- **Branding**: Search and replace "Arian B" in the code
