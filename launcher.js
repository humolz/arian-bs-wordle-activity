/**
 * launcher.js - Starts Cloudflare Tunnel first, captures the URL,
 * then starts the server with the correct PUBLIC_URL.
 *
 * Supports two modes:
 *   1. NAMED TUNNEL (permanent URL) - Set TUNNEL_NAME in .env
 *      Requires: cloudflared login + tunnel create + DNS setup (one-time)
 *      URL never changes - set it once in Discord Developer Portal
 *
 *   2. QUICK TUNNEL (random URL) - Leave TUNNEL_NAME blank in .env
 *      No setup needed, but URL changes every restart
 *      Launcher auto-captures the new URL each time
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

// Load .env early so we have PORT, TUNNEL_NAME, etc.
require('dotenv').config();

const PORT = process.env.PORT || 3000;
const TUNNEL_NAME = (process.env.TUNNEL_NAME || '').trim();
const TIMEOUT_MS = 30000; // 30 seconds to wait for tunnel

console.log('==============================');
console.log("  Arian B's Wordle - Launcher");
console.log('==============================');
console.log('');

// Ensure data directory exists
if (!fs.existsSync(path.join(__dirname, 'data'))) {
  fs.mkdirSync(path.join(__dirname, 'data'));
  console.log('[OK] Created data/ directory');
}

// ==================== TUNNEL STARTUP ====================

let tunnelReady = false;
let cf;

if (TUNNEL_NAME) {
  // ---- NAMED TUNNEL MODE ----
  // URL is already known and fixed (set in PUBLIC_URL in .env)
  console.log(`[1/3] Starting Named Tunnel: "${TUNNEL_NAME}"`);
  console.log(`      Your permanent URL: ${process.env.PUBLIC_URL}`);
  console.log('');

  cf = spawn('cloudflared', ['tunnel', 'run', TUNNEL_NAME], {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true
  });

  cf.stdout.on('data', (data) => printTunnelOutput(data));
  cf.stderr.on('data', (data) => {
    printTunnelOutput(data);

    // Named tunnels log "Connection registered" when ready
    const text = data.toString();
    if (!tunnelReady && (text.includes('Registered tunnel connection') || text.includes('Connection') && text.includes('registered'))) {
      tunnelReady = true;
      console.log('');
      console.log('  [OK] Named tunnel connected!');
      console.log('');
      startServer();
    }
  });

  // For named tunnels, start server after a short delay even if we
  // don't detect "registered" (the tunnel might already be running)
  setTimeout(() => {
    if (!tunnelReady) {
      tunnelReady = true;
      console.log('');
      console.log('  [OK] Starting server (tunnel should be active)...');
      console.log('');
      startServer();
    }
  }, 8000);

} else {
  // ---- QUICK TUNNEL MODE ----
  // URL is random each time - we need to capture it from output
  console.log('[1/3] Starting Quick Tunnel (random URL)...');
  console.log('      Waiting for tunnel URL (up to 30s)...');
  console.log('');

  cf = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${PORT}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true
  });

  function handleQuickTunnelOutput(data) {
    const text = data.toString();
    printTunnelOutput(data);

    // Look for the tunnel URL in the output
    const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (match && !tunnelReady) {
      const tunnelUrl = match[0];
      tunnelReady = true;

      console.log('');
      console.log('========================================');
      console.log(`  TUNNEL URL: ${tunnelUrl}`);
      console.log('========================================');
      console.log('');

      // Set as environment variable BEFORE server.js loads
      process.env.PUBLIC_URL = tunnelUrl;

      // Also update .env file so it persists
      updateEnvFile(tunnelUrl);

      startServer();
    }
  }

  cf.stdout.on('data', handleQuickTunnelOutput);
  cf.stderr.on('data', handleQuickTunnelOutput);

  // Timeout for quick tunnel
  setTimeout(() => {
    if (!tunnelReady) {
      console.log('');
      console.log('WARNING: Tunnel URL not detected within 30 seconds.');
      console.log('Starting server with existing PUBLIC_URL from .env...');
      console.log('');
      tunnelReady = true;
      startServer();
    }
  }, TIMEOUT_MS);
}

// ==================== SHARED FUNCTIONS ====================

cf.on('error', (err) => {
  console.error('');
  console.error('ERROR: Could not start cloudflared!');
  console.error(`Make sure cloudflared is installed: ${err.message}`);
  console.error('');
  console.error('Install from: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/');
  console.error('');
  console.error('Starting server WITHOUT tunnel (localhost only)...');
  process.env.PUBLIC_URL = `http://localhost:${PORT}`;
  startServer();
});

cf.on('close', (code) => {
  if (code !== null && code !== 0) {
    console.log(`Cloudflare tunnel exited with code ${code}`);
  }
});

function printTunnelOutput(data) {
  const text = data.toString();
  text.split('\n').forEach(line => {
    if (line.trim()) {
      console.log(`  [tunnel] ${line.trim()}`);
    }
  });
}

let serverStarted = false;

function startServer() {
  if (serverStarted) return;
  serverStarted = true;

  console.log('[2/3] Deploying slash commands...');

  const deploy = spawn('node', ['deploy-commands.js'], {
    stdio: 'inherit',
    cwd: __dirname,
    shell: true
  });

  deploy.on('close', (code) => {
    if (code !== 0) {
      console.log('      Warning: Command deployment had issues (non-fatal)');
    }
    console.log('');
    console.log('[3/3] Starting server + bot...');
    console.log('');

    // Now require the server - it will use process.env.PUBLIC_URL
    require('./server.js');
  });

  deploy.on('error', () => {
    console.log('      Warning: Could not run deploy-commands.js');
    console.log('[3/3] Starting server + bot...');
    require('./server.js');
  });
}

function updateEnvFile(url) {
  const envPath = path.join(__dirname, '.env');
  try {
    if (fs.existsSync(envPath)) {
      let content = fs.readFileSync(envPath, 'utf8');
      if (content.match(/^PUBLIC_URL=/m)) {
        content = content.replace(/^PUBLIC_URL=.*/m, `PUBLIC_URL=${url}`);
      } else {
        content += `\nPUBLIC_URL=${url}\n`;
      }
      fs.writeFileSync(envPath, content);
      console.log('  [OK] .env updated with new PUBLIC_URL');
    }
  } catch (err) {
    console.log('  [warn] Could not update .env file:', err.message);
  }
}

// Clean shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  cf.kill();
  process.exit(0);
});

process.on('SIGTERM', () => {
  cf.kill();
  process.exit(0);
});
