#!/usr/bin/env node
/**
 * Guru.com Quote Submitter
 *
 * Deterministic, headless quote submission for Guru.com job listings.
 * Handles the full multi-step form including the dual-editor quirk,
 * calendar date picker, and auto-accept toggle.
 *
 * Usage:
 *   node guru-submit-quote.js [options]
 *
 * Options:
 *   --jobUrl=URL           Guru job URL (required, or use --jobId=)
 *   --jobId=ID             Job ID shorthand (e.g. 2117948)
 *   --pitch="TEXT"         Scope of Work text (required)
 *   --milestone="TEXT"     Milestone description (required for fixed price)
 *   --amount=249           Milestone amount in USD (required for fixed price)
 *   --dueDate=YYYY-MM-DD   Milestone due date (required for fixed price)
 *   --paymentType=TYPE     fixed_price|hrly|recurring_price|task_based (default: fixed_price)
 *   --session=PATH         Path to session JSON (default: ./guru-session.json)
 *   --login                Interactive login mode: opens browser, saves session, then exits
 *   --headless=false       Show browser window (default: headless)
 *   --dry-run              Fill form but don't click Submit
 *
 * Session management:
 *   First time: node guru-submit-quote.js --login
 *   This opens a Chromium window for you to log into Guru.com manually.
 *   After login, the session is saved and future runs are fully headless.
 *
 *   Sessions expire (~24h). Re-run --login when you get auth errors.
 *
 * Output: JSON to stdout
 *   { success: true, jobId: "2117948", message: "Quote sent on May 13, 2026" }
 *   { success: false, error: "..." }
 */

'use strict';

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

// ── Argument parsing ──────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = {};
  for (const arg of argv) {
    const m = arg.match(/^--([^=]+)(?:=(.*))?$/);
    if (m) args[m[1]] = m[2] ?? true;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const SESSION_FILE = path.resolve(args.session || path.join(__dirname, 'guru-session.json'));
const HEADLESS = args.headless !== 'false';
const DRY_RUN = args['dry-run'] === true || args['dry-run'] === 'true';

function fail(msg) {
  process.stdout.write(JSON.stringify({ success: false, error: msg }) + '\n');
  process.exit(1);
}

// ── Login mode ────────────────────────────────────────────────────────────────

async function loginAndSave() {
  console.error('[guru-submit-quote] Opening browser for manual login...');
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('https://www.guru.com/accounts/login/');
  console.error('[guru-submit-quote] Log in to Guru.com in the browser window, then press Enter here.');
  await new Promise(resolve => process.stdin.once('data', resolve));
  const state = await context.storageState();
  fs.writeFileSync(SESSION_FILE, JSON.stringify(state, null, 2));
  console.error(`[guru-submit-quote] Session saved to ${SESSION_FILE}`);
  await browser.close();
  process.exit(0);
}

// ── Calendar helpers ──────────────────────────────────────────────────────────

// Returns { month (1-12), year } currently shown in the vuejs3-datepicker
async function calendarGetShown(page) {
  return page.evaluate(() => {
    const header = document.querySelector('.vuejs3-datepicker .day__month_btn, .day__month_btn');
    if (header) {
      const text = header.innerText.trim(); // e.g. "May 2026"
      const [mon, yr] = text.split(' ');
      const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
      return { month: months.indexOf(mon) + 1, year: parseInt(yr) };
    }
    // Fallback: read from the header span
    const hdr = document.querySelector('.vuejs3-datepicker .vdp-datepicker__calendar header span:first-child');
    return hdr ? { raw: hdr.innerText } : null;
  });
}

async function calendarNavigateTo(page, targetYear, targetMonth) {
  for (let attempts = 0; attempts < 24; attempts++) {
    const shown = await calendarGetShown(page);
    if (!shown) break;
    if (shown.month === targetMonth && shown.year === targetYear) break;
    // Decide direction
    const shownTotal = shown.year * 12 + shown.month;
    const targetTotal = targetYear * 12 + targetMonth;
    const btnClass = shownTotal < targetTotal ? '.next' : '.prev';
    await page.evaluate((cls) => {
      const nexts = document.querySelectorAll(cls);
      for (const n of nexts) {
        if (n.closest('.vuejs3-datepicker') || n.closest('[class*="datepicker"]')) {
          n.click(); return;
        }
      }
      nexts[0]?.click();
    }, btnClass);
    await page.waitForTimeout(150);
  }
}

async function calendarSelectDay(page, day) {
  return page.evaluate((d) => {
    const days = document.querySelectorAll('.day');
    for (const el of days) {
      if (el.innerText.trim() === String(d) && !el.classList.contains('disabled')) {
        el.click();
        return true;
      }
    }
    return false;
  }, day);
}

// ── Form helpers ──────────────────────────────────────────────────────────────

async function selectFixedPrice(page) {
  await page.evaluate(() => {
    const fp = document.querySelector('input[value="fixed_price"]');
    if (fp) {
      fp.click();
      fp.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await page.waitForTimeout(300);
}

async function selectPaymentType(page, type) {
  await page.evaluate((t) => {
    const radio = document.querySelector(`input[value="${t}"]`);
    if (radio) {
      radio.click();
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, type);
  await page.waitForTimeout(300);
}

async function fillMilestone(page, { description, amount, dueDate }) {
  // Description
  const descInput = page.locator('input[placeholder="Milestone"]');
  await descInput.click();
  await descInput.pressSequentially(description, { delay: 20 });

  // Amount
  const amtInput = page.locator('input[placeholder="25 min."]');
  await amtInput.click();
  await amtInput.pressSequentially(String(amount), { delay: 20 });

  // Due date - open calendar
  await page.locator('input[placeholder="Due Date"]').click();
  await page.waitForTimeout(300);

  const d = new Date(dueDate + 'T12:00:00');
  await calendarNavigateTo(page, d.getFullYear(), d.getMonth() + 1);
  await calendarSelectDay(page, d.getDate());
  await page.waitForTimeout(200);
}

async function fillScopeOfWork(page, pitch) {
  // Wait for editors to appear
  await page.waitForSelector('[contenteditable="true"]', { timeout: 8000 });
  await page.waitForTimeout(300);

  // Guru has TWO contenteditable elements:
  // [0] = Job Q&A editor (visible in quote form)
  // [1] = Scope of Work editor (the one that actually submits)
  // Must write to [0] first, then copy innerHTML to [1].
  await page.evaluate((text) => {
    const editables = document.querySelectorAll('[contenteditable="true"]');
    const html = text.replace(/\n/g, '<br>');
    const el = editables[0];
    el.focus();
    el.innerHTML = html;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, pitch);

  await page.waitForTimeout(200);

  // Copy to the actual SoW editor
  await page.evaluate(() => {
    const editables = document.querySelectorAll('[contenteditable="true"]');
    if (editables.length >= 2) {
      editables[1].innerHTML = editables[0].innerHTML;
      editables[1].dispatchEvent(new Event('input', { bubbles: true }));
      editables[1].dispatchEvent(new Event('change', { bubbles: true }));
      editables[1].focus();
    }
  });

  await page.waitForTimeout(200);
}

async function clickContinue(page) {
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'Continue');
    btn?.click();
  });
  await page.waitForTimeout(500);
}

async function disableAutoAccept(page) {
  await page.evaluate(() => {
    const cb = document.getElementById('manualAccept');
    if (cb?.checked) {
      cb.nextElementSibling?.click();
    }
  });
  await page.waitForTimeout(200);
}

async function clickSubmit(page) {
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'Submit Quote');
    btn?.click();
  });
  await page.waitForTimeout(1500);
}

// ── Main flow ─────────────────────────────────────────────────────────────────

async function submitQuote({
  jobUrl,
  pitch,
  milestone,
  amount,
  dueDate,
  paymentType = 'fixed_price',
}) {
  if (!fs.existsSync(SESSION_FILE)) {
    fail(`Session file not found: ${SESSION_FILE}\nRun with --login to authenticate first.`);
  }

  const storageState = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({ storageState });
  const page = await context.newPage();

  try {
    // Navigate to job page
    await page.goto(jobUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Check already logged in
    const isLoggedIn = await page.evaluate(() =>
      document.cookie.includes('IsLoggedIn=yes') || !!document.querySelector('[data-username]')
    );
    if (!isLoggedIn) {
      await browser.close();
      fail('Session expired. Run with --login to re-authenticate.');
    }

    // Check if quote already sent
    const alreadyQuoted = await page.evaluate(() =>
      !!document.querySelector('button[title="Edit Quote"], a[title="Edit Quote"]') ||
      document.body.innerText.includes('Quote sent on') ||
      document.body.innerText.includes('Edit Quote')
    );
    if (alreadyQuoted) {
      const msg = await page.evaluate(() => {
        const el = Array.from(document.querySelectorAll('*')).find(e =>
          e.childElementCount === 0 && e.innerText?.includes('Quote sent on')
        );
        return el?.innerText?.trim() || 'Already quoted';
      });
      await browser.close();
      return { success: true, skipped: true, message: msg };
    }

    // Click "Send a Quote"
    await page.evaluate(() => {
      const btns = document.querySelectorAll('button[title="Send a Quote"]');
      btns[0]?.click();
    });
    await page.waitForTimeout(1000);

    // Wait for quote form to appear — either URL changes OR form fields appear
    await Promise.race([
      page.waitForURL('*?apply=true', { timeout: 8000 }).catch(() => null),
      page.waitForSelector('input[type="radio"]', { timeout: 8000 }).catch(() => null),
    ]);

    // If neither happened, check if we got redirected to login
    const afterClickUrl = page.url();
    if (afterClickUrl.includes('/login') || afterClickUrl.includes('/accounts')) {
      await browser.close();
      fail('Session expired — run with --login to re-authenticate');
    }

    // Double-check we actually have the form (some jobs show modal without URL change)
    const hasForm = await page.$('input[type="radio"]');
    if (!hasForm && !afterClickUrl.includes('?apply=true')) {
      const nowQuoted = await page.evaluate(() => document.body.innerText.includes('Quote sent on'));
      if (nowQuoted) {
        await browser.close();
        return { success: true, skipped: true, message: 'Already quoted' };
      }
      await browser.close();
      fail('Quote form did not open — job may be closed or session may be limited');
    }

    // ── Step 1: Payment Terms ──────────────────────────────────────────────
    await page.waitForSelector('input[type="radio"]', { timeout: 8000 });
    await selectPaymentType(page, paymentType);

    if (paymentType === 'fixed_price') {
      await fillMilestone(page, { description: milestone, amount, dueDate });
    }

    await clickContinue(page);

    // ── Step 2: Scope of Work ──────────────────────────────────────────────
    await page.waitForSelector('[contenteditable="true"]', { timeout: 8000 });
    await fillScopeOfWork(page, pitch);
    await clickContinue(page);

    // ── Step 3: Final Review ───────────────────────────────────────────────
    await page.waitForSelector('button', { timeout: 8000 });
    await disableAutoAccept(page);

    if (DRY_RUN) {
      const summary = await page.evaluate(() => ({
        paymentTerms: document.querySelector('.sendQuoteControl__step--completed')?.innerText,
        hasSubmitBtn: !!Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'Submit Quote'),
      }));
      await browser.close();
      return { success: true, dryRun: true, summary };
    }

    await clickSubmit(page);

    // ── Verify success (URL drops ?apply=true) ─────────────────────────────
    const finalUrl = page.url();
    if (finalUrl.includes('?apply=true')) {
      // Check for visible error
      const errMsg = await page.evaluate(() => {
        const alerts = document.querySelectorAll('.alert, .error, [class*="error"]');
        return Array.from(alerts).map(a => a.innerText.trim()).filter(Boolean).join(' | ');
      });
      await browser.close();
      fail(`Submission failed. URL still has ?apply=true. Errors: ${errMsg || 'none visible'}`);
    }

    // Get confirmation text
    const confirmation = await page.evaluate(() => {
      const el = Array.from(document.querySelectorAll('*')).find(e =>
        e.childElementCount === 0 && e.innerText?.includes('Quote sent on')
      );
      return el?.innerText?.trim() || 'Quote submitted';
    });

    await browser.close();
    return { success: true, message: confirmation, url: finalUrl };

  } catch (err) {
    await browser.close();
    fail(err.message);
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────

(async () => {
  if (args.login) {
    await loginAndSave();
    return;
  }

  // Resolve job URL
  let jobUrl = args.jobUrl;
  if (!jobUrl && args.jobId) {
    jobUrl = `https://www.guru.com/work/detail/${args.jobId}`;
  }
  if (!jobUrl) fail('--jobUrl or --jobId is required');

  const paymentType = args.paymentType || 'fixed_price';

  // --pitchFile=path reads pitch from a file (preferred for multi-line pitches)
  if (args.pitchFile) {
    if (!fs.existsSync(path.resolve(args.pitchFile))) fail(`pitchFile not found: ${args.pitchFile}`);
    args.pitch = fs.readFileSync(path.resolve(args.pitchFile), 'utf8').trim();
  }

  if (paymentType === 'fixed_price') {
    if (!args.pitch) fail('--pitch or --pitchFile is required');
    if (!args.milestone) fail('--milestone is required');
    if (!args.amount) fail('--amount is required');
    if (!args.dueDate) fail('--dueDate is required (YYYY-MM-DD)');
  }

  const result = await submitQuote({
    jobUrl,
    pitch: args.pitch || '',
    milestone: args.milestone || '',
    amount: parseInt(args.amount || '0'),
    dueDate: args.dueDate || '',
    paymentType,
  });

  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
})();
