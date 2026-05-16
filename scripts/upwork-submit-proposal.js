'use strict';

/**
 * Upwork proposal submitter using real Chrome CDP.
 *
 * Usage:
 *   node scripts/upwork-submit-proposal.js --job=~022055452217055125472 \
 *     --bid=900 --duration="Less than 1 month" \
 *     --cover="path/to/cover.txt" \
 *     [--dry-run]
 *
 * Or pass answers inline:
 *   node scripts/upwork-submit-proposal.js --job=~022055452217055125472 \
 *     --bid=900 --duration="Less than 1 month" \
 *     --cover="Cover letter text here" \
 *     --q1="Architecture answer" --q2="Integration example" \
 *     --q3="$900" --q4="Yes, I read the SOW" \
 *     [--dry-run]
 */

const cdp = require('./lib/chrome-cdp');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const SESSION_FILE = 'scripts/upwork-session.json';
const PORT = 9337;
const PROFILE = '/tmp/upwork-submit-profile';

// Duration options accepted by Upwork's dropdown
const VALID_DURATIONS = [
  'Less than 1 month',
  '1 to 3 months',
  '3 to 6 months',
  'More than 6 months',
];

function parseArgs() {
  const args = {};
  for (const arg of process.argv.slice(2)) {
    if (arg === '--dry-run') { args.dryRun = true; continue; }
    if (arg === '--login') { args.login = true; continue; }
    const m = arg.match(/^--([^=]+)=(.*)$/s);
    if (m) args[m[1]] = m[2];
  }
  return args;
}

function readText(val) {
  if (!val) return null;
  if (val.endsWith('.txt') && fs.existsSync(val)) {
    return fs.readFileSync(val, 'utf8').trim();
  }
  return val;
}

/**
 * Set a React-controlled textarea value.
 *
 * Uses page.keyboard.insertText() which calls Chrome's Input.insertText CDP
 * command — the only approach that reliably triggers React's synthetic events
 * on all textarea variants, including ones that ignore execCommand.
 */
async function setTextarea(page, index, value) {
  // Click the textarea to focus it (force bypasses visibility/overlap checks)
  await page.evaluate((idx) => {
    const ta = document.querySelectorAll('textarea')[idx];
    if (ta) ta.focus();
  }, index);

  // Select any existing placeholder text then replace via CDP insertText
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(value);

  // Blur to trigger React's onBlur validation
  await page.evaluate((idx) => {
    const ta = document.querySelectorAll('textarea')[idx];
    if (ta) {
      ta.dispatchEvent(new Event('change', { bubbles: true }));
      ta.dispatchEvent(new Event('blur', { bubbles: true }));
    }
  }, index);

  await page.waitForTimeout(150);
}

/**
 * Set a React-controlled input value using keyboard.insertText().
 */
async function setInput(page, selector, value) {
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el) el.focus();
  }, selector);
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(value);
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el) {
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('blur', { bubbles: true }));
    }
  }, selector);
  await page.waitForTimeout(150);
}

/**
 * Select "By project" payment type.
 */
async function selectByProject(page) {
  await page.evaluate(() => {
    const labels = document.querySelectorAll('label');
    for (const lbl of labels) {
      if (lbl.innerText?.includes('By project')) { lbl.click(); return; }
    }
  });
  await page.waitForTimeout(1000);
}

/**
 * Select a duration from the dropdown by clicking the label text.
 */
async function selectDuration(page, duration) {
  // Open the dropdown
  await page.evaluate(() => {
    const allEls = [...document.querySelectorAll('*')];
    const dur = allEls.find(el =>
      el.children.length === 0 &&
      el.innerText?.trim() === 'Select a duration'
    );
    if (dur) dur.click();
  });
  await page.waitForTimeout(600);

  // Click the option
  const found = await page.evaluate((dur) => {
    const allEls = [...document.querySelectorAll('*')];
    const opt = allEls.find(el =>
      el.children.length === 0 &&
      el.innerText?.trim() === dur
    );
    if (opt) { opt.click(); return true; }
    return false;
  }, duration);

  await page.waitForTimeout(500);
  return found;
}

/**
 * Map textarea positions to their question labels.
 * Returns an object: { coverLetterIdx, questionIdxMap }
 * questionIdxMap: { 0..N } -> label
 */
async function mapTextareas(page) {
  return await page.evaluate(() => {
    const tas = document.querySelectorAll('textarea');
    const result = [];
    for (let i = 0; i < tas.length; i++) {
      let el = tas[i];
      let label = '(unknown)';
      for (let up = 0; up < 6; up++) {
        el = el.parentElement;
        if (!el) break;
        const lbl = el.querySelector('label, legend, [class*="label"] strong, p strong, h3, h4');
        if (lbl && lbl.innerText?.trim()) {
          label = lbl.innerText.trim().slice(0, 80);
          break;
        }
        // Try the parent's own text
        const directText = [...el.childNodes]
          .filter(n => n.nodeType === 3)
          .map(n => n.textContent?.trim())
          .find(t => t && t.length > 5);
        if (directText) { label = directText.slice(0, 80); break; }
      }
      result.push(label);
    }
    return result;
  });
}

async function takeScreenshot(page, filename) {
  try {
    const cdpSession = await page.context().newCDPSession(page);
    const { data } = await cdpSession.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(filename, Buffer.from(data, 'base64'));
    process.stderr.write(`[submit] Screenshot: ${filename}\n`);
  } catch {
    // Non-fatal
  }
}

async function promptUser(msg) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    process.stderr.write(msg + '\n');
    rl.once('line', (line) => { rl.close(); resolve(line.trim()); });
  });
}

(async () => {
  const args = parseArgs();

  if (!args.job) {
    process.stderr.write(`Usage: node scripts/upwork-submit-proposal.js --job=~JOBID --bid=900 [options]\n`);
    process.stderr.write(`Options:\n`);
    process.stderr.write(`  --bid=900             Fixed-price bid in USD (or hourly rate if no --rate given)\n`);
    process.stderr.write(`  --rate=75             Hourly rate in USD (for hourly jobs)\n`);
    process.stderr.write(`  --duration="Less than 1 month"  (fixed-price jobs only)\n`);
    process.stderr.write(`  --cover="text or file.txt"    Cover letter\n`);
    process.stderr.write(`  --q1="..." --q2="..." etc.    Answers to custom questions\n`);
    process.stderr.write(`  --dry-run             Fill form but don't submit\n`);
    process.exit(1);
  }

  const jobId = args.job.replace(/^~/, '');
  const applyUrl = `https://www.upwork.com/nx/proposals/job/~${jobId}/apply/`;
  const duration = args.duration || 'Less than 1 month';

  if (!VALID_DURATIONS.includes(duration)) {
    process.stderr.write(`Invalid duration: "${duration}". Must be one of:\n  ${VALID_DURATIONS.join('\n  ')}\n`);
    process.exit(1);
  }

  process.stderr.write(`[submit] Opening proposal form for job ~${jobId}\n`);

  const { browser, page, port } = await cdp.launch({
    sessionFile: SESSION_FILE,
    port: PORT,
    profileDir: PROFILE,
    visible: true,
  });

  try {
    // Navigate to apply page
    try {
      await page.goto(applyUrl, { waitUntil: 'networkidle', timeout: 20000 });
    } catch {
      // May time out on network idle — just proceed
    }
    await page.waitForTimeout(3000);

    const currentUrl = page.url();
    if (currentUrl.includes('login') || currentUrl.includes('account-security')) {
      process.stderr.write('[submit] Session expired — run: node scripts/upwork-scan-jobs.js --login\n');
      process.exit(1);
    }

    process.stderr.write(`[submit] Loaded: ${currentUrl}\n`);

    // Detect job type: fixed-price or hourly
    const isHourly = await page.evaluate(() => {
      const body = document.body.innerText;
      return body.includes('Hourly rate') || body.includes('hourly rate') ||
             !!document.querySelector('input[id*="hourly"], input[placeholder*="/hr"], [data-test*="hourly"]');
    });
    process.stderr.write(`[submit] Job type: ${isHourly ? 'hourly' : 'fixed-price'}\n`);

    if (isHourly) {
      // Hourly job: set the rate input
      if (args.rate) {
        await setInput(page, 'input[id*="hourly"], input[placeholder*="/hr"], input[placeholder*="hour"]', args.rate);
        process.stderr.write(`[submit] Hourly rate: $${args.rate}/hr\n`);
      } else if (args.bid) {
        await setInput(page, 'input[id*="hourly"], input[placeholder*="/hr"], input[placeholder*="hour"]', args.bid);
        process.stderr.write(`[submit] Hourly rate (from --bid): $${args.bid}/hr\n`);
      }

      // Select "Never" for the rate increase schedule dropdown
      await page.waitForTimeout(500);
      const rateIncreaseSet = await page.evaluate(() => {
        const allEls = [...document.querySelectorAll('*')];
        // First try to open the dropdown
        const trigger = allEls.find(el =>
          el.children.length < 3 &&
          (el.innerText?.toLowerCase().includes('rate increase') ||
           el.innerText?.toLowerCase().includes('increase schedule'))
        );
        if (trigger) trigger.click();

        // Then find and click "Never"
        const neverEl = allEls.find(el =>
          el.children.length === 0 &&
          el.innerText?.trim().toLowerCase() === 'never'
        );
        if (neverEl) { neverEl.click(); return true; }
        return false;
      });

      if (!rateIncreaseSet) {
        // Try clicking the label containing "Never" directly
        await page.evaluate(() => {
          const labels = [...document.querySelectorAll('label')];
          const neverLabel = labels.find(l => l.innerText?.trim().toLowerCase() === 'never');
          if (neverLabel) neverLabel.click();
        });
      }
      process.stderr.write(`[submit] Rate increase: Never\n`);

    } else {
      // Fixed-price job: select "By project" and set bid
      await selectByProject(page);
      process.stderr.write('[submit] Selected: By project\n');

      if (args.bid) {
        await setInput(page, '#project-amount, input[placeholder="$0.00"], input[id*="amount"]', args.bid);
        process.stderr.write(`[submit] Bid: $${args.bid}\n`);
      }
    }

    // Select duration (fixed-price only — hourly jobs don't have this)
    if (!isHourly) {
      const durSet = await selectDuration(page, duration);
      process.stderr.write(`[submit] Duration "${duration}": ${durSet ? 'set' : 'FAILED - set it manually'}\n`);
    }

    // Map textarea positions
    const labels = await mapTextareas(page);
    process.stderr.write(`[submit] Form textareas:\n`);
    labels.forEach((l, i) => process.stderr.write(`  [${i}] ${l}\n`));

    // Build answer array
    const answers = [
      readText(args.cover), // index 0: Cover Letter
    ];
    // Remaining textareas are custom questions — fill q1, q2, q3, q4 etc.
    for (let i = 1; i <= 10; i++) {
      const val = readText(args[`q${i}`]);
      if (val !== null) answers.push(val);
    }

    // Fill textareas
    for (let i = 0; i < answers.length && i < labels.length; i++) {
      if (answers[i]) {
        await setTextarea(page, i, answers[i]);
        process.stderr.write(`[submit] Filled textarea [${i}] (${answers[i].slice(0, 40)}...)\n`);
        await page.waitForTimeout(200);
      }
    }

    // Screenshot before submit
    await takeScreenshot(page, '/tmp/upwork-preflight.png');

    if (args.dryRun) {
      process.stderr.write('\n[submit] DRY RUN — form filled but not submitted.\n');
      process.stderr.write('Review the Chrome window, then press Enter to close.\n');
      await promptUser('');
    } else {
      // Ask for final confirmation
      const confirm = await promptUser('\n[submit] Ready to submit? Review Chrome window, then type "yes" to submit (or anything else to cancel): ');
      if (confirm.toLowerCase() !== 'yes') {
        process.stderr.write('[submit] Cancelled.\n');
      } else {
        // Click Submit
        const submitted = await page.evaluate(() => {
          const btns = [...document.querySelectorAll('button')];
          const submitBtn = btns.find(b =>
            b.innerText?.toLowerCase().includes('submit proposal') ||
            b.innerText?.toLowerCase().includes('submit')
          );
          if (submitBtn) { submitBtn.click(); return true; }
          return false;
        });
        if (submitted) {
          process.stderr.write('[submit] Submit clicked — waiting for confirmation...\n');
          await page.waitForTimeout(4000);
          await takeScreenshot(page, '/tmp/upwork-submitted.png');
          process.stderr.write('[submit] Done! Check /tmp/upwork-submitted.png\n');
        } else {
          process.stderr.write('[submit] Could not find Submit button — click it manually.\n');
          await promptUser('Press Enter when done: ');
        }
      }
    }

  } finally {
    await cdp.close(browser, port);
  }
})();
