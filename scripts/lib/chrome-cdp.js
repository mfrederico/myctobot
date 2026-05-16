'use strict';

/**
 * Reusable real-Chrome CDP launcher.
 *
 * Upwork and other Cloudflare-protected sites block Playwright's bundled
 * Chromium. This module launches the system Chrome via remote debugging,
 * connects Playwright to it over CDP, and optionally injects saved session
 * cookies — giving you a fully-authenticated, bot-detection-resistant browser.
 *
 * Usage:
 *   const { launch, close, loginAndSave } = require('./lib/chrome-cdp');
 *
 *   // Login flow (opens visible Chrome, waits for user, saves session)
 *   await loginAndSave({ sessionFile: 'scripts/upwork-session.json', url: 'https://upwork.com/login' });
 *
 *   // Scan flow (launches Chrome, injects cookies, returns { browser, page })
 *   const { browser, page } = await launch({ sessionFile: 'scripts/upwork-session.json' });
 *   await page.goto('https://upwork.com/nx/search/jobs/...');
 *   // ... do work ...
 *   await close(browser, PORT); // cleans up Chrome process
 */

const { chromium } = require('playwright');
const { execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const CHROME_BIN = process.env.CHROME_BIN || '/usr/bin/google-chrome';
const DEFAULT_PORT = 9340;

/**
 * Kill any process using the given TCP port.
 */
function freePort(port) {
  try { execSync(`fuser -k ${port}/tcp 2>/dev/null`); } catch {}
}

/**
 * Wait for Chrome's remote debugging endpoint to become available.
 */
async function waitForCDP(port, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const http = require('http');
      await new Promise((resolve, reject) => {
        const req = http.get(`http://localhost:${port}/json/version`, res => {
          res.resume();
          resolve();
        });
        req.on('error', reject);
        req.setTimeout(500, () => { req.destroy(); reject(new Error('timeout')); });
      });
      return; // success
    } catch {
      await new Promise(r => setTimeout(r, 300));
    }
  }
  throw new Error(`Chrome CDP not available on port ${port} after ${timeoutMs}ms`);
}

/**
 * Launch system Chrome with remote debugging, connect via CDP,
 * inject saved session cookies, and return { browser, page, port }.
 *
 * @param {object} opts
 * @param {string}  opts.sessionFile  Path to saved storageState JSON
 * @param {number}  [opts.port]       CDP port (default: 9340)
 * @param {string}  [opts.profileDir] Chrome user data dir (default: /tmp/cdp-profile-{port})
 * @param {string}  [opts.startUrl]   Initial URL (default: about:blank)
 * @param {boolean} [opts.visible]    Show Chrome window (default: true)
 */
async function launch({ sessionFile, port = DEFAULT_PORT, profileDir, startUrl = 'about:blank', visible = true } = {}) {
  freePort(port);

  const profile = profileDir || `/tmp/cdp-profile-${port}`;

  const flags = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--disable-blink-features=AutomationControlled',
    startUrl,
  ];

  if (!visible) {
    flags.unshift('--headless=new', '--window-size=1280,800');
  } else {
    flags.unshift('--window-size=1280,800');
  }

  const chrome = spawn(CHROME_BIN, flags, { detached: true, stdio: 'ignore' });
  chrome.unref();

  await waitForCDP(port);

  const browser = await chromium.connectOverCDP(`http://localhost:${port}`);
  const context = browser.contexts()[0];

  // Inject saved cookies if session file provided
  if (sessionFile && fs.existsSync(sessionFile)) {
    const state = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    if (state.cookies?.length) {
      await context.addCookies(state.cookies);
    }
  }

  const page = await context.newPage();
  return { browser, context, page, port };
}

/**
 * Close the Playwright browser connection and kill the Chrome process.
 */
async function close(browser, port = DEFAULT_PORT) {
  try { await browser.close(); } catch {}
  freePort(port);
}

/**
 * Interactive login flow: open Chrome to loginUrl, wait for user to log in,
 * save the resulting session to sessionFile.
 *
 * @param {object} opts
 * @param {string} opts.sessionFile  Where to save the session JSON
 * @param {string} opts.loginUrl     URL to open for login
 * @param {number} [opts.port]       CDP port (default: 9341)
 * @param {string} [opts.profileDir] Chrome user data dir
 * @param {string} [opts.prompt]     Custom prompt shown to user
 */
async function loginAndSave({ sessionFile, loginUrl, port = 9341, profileDir, prompt } = {}) {
  freePort(port);

  const profile = profileDir || `/tmp/cdp-login-profile-${port}`;

  process.stderr.write(`[chrome-cdp] Opening Chrome for login...\n`);

  const chrome = spawn(CHROME_BIN, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    loginUrl,
  ], { detached: true, stdio: 'ignore' });
  chrome.unref();

  await waitForCDP(port);
  const browser = await chromium.connectOverCDP(`http://localhost:${port}`);

  const msg = prompt || `Log in to ${loginUrl} in the Chrome window, then press Enter here to save the session.`;
  process.stderr.write(`[chrome-cdp] ${msg}\n`);

  await new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    rl.once('line', () => { rl.close(); resolve(); });
  });

  const context = browser.contexts()[0];
  const state = await context.storageState();

  const dir = path.dirname(sessionFile);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(sessionFile, JSON.stringify(state, null, 2));

  process.stderr.write(`[chrome-cdp] Session saved to ${sessionFile}\n`);

  try { await browser.close(); } catch {}
  freePort(port);
}

module.exports = { launch, close, loginAndSave, freePort, waitForCDP };
