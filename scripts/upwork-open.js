'use strict';

/**
 * Open a URL in Chrome with the saved Upwork session, then wait
 * until you press Enter before closing Chrome.
 *
 * Usage: node scripts/upwork-open.js <url>
 */

const cdp = require('./lib/chrome-cdp');
const readline = require('readline');
const SESSION_FILE = 'scripts/upwork-session.json';

const url = process.argv[2];
if (!url) {
  console.error('Usage: node scripts/upwork-open.js <url>');
  process.exit(1);
}

(async () => {
  const { browser, page, port } = await cdp.launch({
    sessionFile: SESSION_FILE,
    port: 9336,
    profileDir: '/tmp/upwork-open-profile',
    startUrl: url,
    visible: true,
  });

  // Give the page time to load
  await page.waitForTimeout(3000);

  const currentUrl = page.url();
  process.stderr.write(`[upwork-open] Loaded: ${currentUrl}\n`);

  process.stderr.write('\nPress Enter to close Chrome and exit...\n');

  await new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    rl.once('line', () => { rl.close(); resolve(); });
  });

  await cdp.close(browser, port);
  process.stderr.write('[upwork-open] Done.\n');
})();
