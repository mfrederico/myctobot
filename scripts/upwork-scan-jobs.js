#!/usr/bin/env node
/**
 * Upwork Job Scanner
 *
 * Searches Upwork across multiple keyword queries, scrapes job listings,
 * and scores each job for feasibility based on our capability stack.
 *
 * Usage:
 *   node upwork-scan-jobs.js [options]
 *
 * Options:
 *   --session=PATH       Path to session JSON (default: ./upwork-session.json)
 *   --login              Open browser to log in, save session, then scan
 *   --queries=a,b,c      Comma-separated search terms (default: see QUERIES below)
 *   --min-score=N        Only show jobs with score >= N (default: 2)
 *   --max-proposals=N    Skip jobs with more than N proposals (default: 20)
 *   --min-hourly=N       Skip hourly jobs paying less than $N/hr (default: 25)
 *   --min-fixed=N        Skip fixed price jobs under $N (default: 500)
 *   --output=PATH        Write JSON results to file (default: stdout)
 *   --headless=false     Show browser window
 *   --verbose            Log progress to stderr
 *   --pretty             Print a human-readable summary instead of JSON
 *
 * Typical workflow:
 *   node upwork-scan-jobs.js --login --verbose --pretty
 *     → opens browser, you log in, then it scans and prints results
 *
 *   node upwork-scan-jobs.js --verbose --pretty
 *     → reuses saved session, scans, prints results
 */

'use strict';

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

// ── Queries ────────────────────────────────────────────────────────────────────

const DEFAULT_QUERIES = [
  // PHP / backend
  'PHP developer',
  'Laravel developer',
  'PHP API development',
  'custom web application PHP',

  // Node / JS backend
  'Node.js API developer',
  'Express.js backend',
  'REST API developer',

  // AI / LLM
  'Claude API developer',
  'ChatGPT API integration',
  'LLM developer',
  'AI agent developer',
  'OpenAI integration',
  'AI automation developer',
  'AI chatbot development',

  // Automation / integrations
  'workflow automation developer',
  'Zapier Make automation',
  'API integration developer',
  'Stripe integration developer',
  'webhook automation',

  // CRM / business apps
  'custom CRM development',
  'sales automation developer',
  'lead management system',
  'business process automation',

  // Scraping / data
  'web scraping Python',
  'data extraction automation',

  // Shopify
  'Shopify app developer',
  'Shopify API integration',

  // Full stack / SaaS
  'SaaS backend developer',
  'full stack web application',
];

// ── Signal scoring (same stack as Guru scanner) ────────────────────────────────

const POSITIVE_SIGNALS = [
  { pattern: /\bphp\b/i, label: 'PHP', weight: 3 },
  { pattern: /\blaravel\b/i, label: 'Laravel', weight: 3 },
  { pattern: /\bnode\.?js\b/i, label: 'Node.js', weight: 3 },
  { pattern: /\brest\s*api\b/i, label: 'REST API', weight: 2 },
  { pattern: /\bwebhook/i, label: 'Webhook', weight: 2 },
  { pattern: /\bapi\s+integrat/i, label: 'API integration', weight: 2 },
  { pattern: /\bautomati/i, label: 'Automation', weight: 2 },
  { pattern: /\bai\s+agent\b/i, label: 'AI agent', weight: 3 },
  { pattern: /\bclaude\b/i, label: 'Claude', weight: 4 },
  { pattern: /\banthropic\b/i, label: 'Anthropic', weight: 4 },
  { pattern: /\bopenai\b|\bgpt[\s-]?[34]/i, label: 'OpenAI/GPT', weight: 2 },
  { pattern: /\bllm\b/i, label: 'LLM', weight: 2 },
  { pattern: /\bcrm\b/i, label: 'CRM', weight: 2 },
  { pattern: /\bpipeline\b/i, label: 'Pipeline', weight: 1 },
  { pattern: /\bscraping\b|\bscraper\b|\bcrawl/i, label: 'Scraping', weight: 2 },
  { pattern: /\bmysql\b|\bpostgres\b|\bsqlite\b/i, label: 'SQL DB', weight: 1 },
  { pattern: /\bpython\b/i, label: 'Python', weight: 2 },
  { pattern: /\bslack\b|\bjira\b|\bgithub\b/i, label: 'SaaS integration', weight: 1 },
  { pattern: /\bshopify\b/i, label: 'Shopify', weight: 2 },
  { pattern: /\bwordpress\b|\bwoocommerce\b/i, label: 'WordPress', weight: 1 },
  { pattern: /\bbackend\b/i, label: 'Backend', weight: 1 },
  { pattern: /\bfull[\s-]?stack\b/i, label: 'Full-stack', weight: 1 },
  { pattern: /\bchat\s*bot\b/i, label: 'Chatbot', weight: 2 },
  { pattern: /\bscheduling\b|\bcron\b/i, label: 'Scheduling', weight: 1 },
  { pattern: /\bn8n\b|\bmake\.com\b|\bzapier\b/i, label: 'No-code automation', weight: 1 },
  { pattern: /\bdashboard\b/i, label: 'Dashboard', weight: 1 },
  { pattern: /\bstripe\b/i, label: 'Stripe', weight: 1 },
  { pattern: /\bsaas\b/i, label: 'SaaS', weight: 1 },
];

const NEGATIVE_SIGNALS = [
  { pattern: /\bavatar\b/i, label: 'AI avatar', weight: -4 },
  { pattern: /\bstable\s*diffusion\b|\bdall[\s-]?e\b|\bmidjourney\b/i, label: 'Image gen AI', weight: -4 },
  { pattern: /\bimage\s+generat/i, label: 'Image generation', weight: -3 },
  { pattern: /\banimation\b|\b2d\b|\b3d\b/i, label: 'Animation/3D', weight: -3 },
  { pattern: /\bembedded\b|\bfirmware\b|\barduino\b/i, label: 'Embedded', weight: -4 },
  { pattern: /\bc\+\+\b/i, label: 'C++', weight: -4 },
  { pattern: /\bc#\b|\bdotnet\b|\.net\b/i, label: 'C#/.NET', weight: -3 },
  { pattern: /\bminecraft\b|\bunity\b|\bunreal\b/i, label: 'Game dev', weight: -4 },
  { pattern: /\bandroid\b|\bios\b|\bswift\b|\bkotlin\b|\bflutter\b|\breact\s*native\b/i, label: 'Mobile native', weight: -3 },
  { pattern: /\bdesign\b|\bui\/ux\b|\bfigma\b|\bphotoshop\b|\blogo\b/i, label: 'Design', weight: -2 },
  { pattern: /\bseo\b/i, label: 'SEO', weight: -2 },
  { pattern: /\bvideo\s+edit\b|\bafter\s+effects\b/i, label: 'Video editing', weight: -4 },
  { pattern: /\bsolidity\b|\bblockchain\b|\bnft\b|\bweb3\b/i, label: 'Blockchain', weight: -3 },
  { pattern: /\btrading\b|\bmt4\b|\bmt5\b|\bmetatrader\b/i, label: 'Trading platform', weight: -4 },
  { pattern: /\bdata\s+entry\b/i, label: 'Data entry', weight: -2 },
  { pattern: /\bvoice\s+over\b|\bdubbing\b/i, label: 'Voice/audio', weight: -3 },
];

// ── Arg parsing ────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = {};
  for (const arg of argv) {
    const m = arg.match(/^--([^=]+)(?:=(.*))?$/);
    if (m) args[m[1]] = m[2] ?? true;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const SESSION_FILE = path.resolve(args.session || path.join(__dirname, 'upwork-session.json'));
const HEADLESS = args.headless !== 'false';
const VERBOSE = args.verbose === true || args.verbose === 'true';
const PRETTY = args.pretty === true || args.pretty === 'true';
const MIN_SCORE = parseInt(args['min-score'] ?? '2', 10);
const MAX_PROPOSALS = parseInt(args['max-proposals'] ?? '20', 10);
const MIN_HOURLY = parseInt(args['min-hourly'] ?? '25', 10);
const MIN_FIXED = parseInt(args['min-fixed'] ?? '500', 10);
const OUTPUT_FILE = args.output ? path.resolve(args.output) : null;
const QUERIES = args.queries ? args.queries.split(',').map(q => q.trim()) : DEFAULT_QUERIES;

function log(...msgs) {
  if (VERBOSE) process.stderr.write('[upwork-scan] ' + msgs.join(' ') + '\n');
}

function stderr(msg) {
  process.stderr.write(msg + '\n');
}

function fail(msg) {
  process.stderr.write(`ERROR: ${msg}\n`);
  process.exit(1);
}

// ── Budget parsing ─────────────────────────────────────────────────────────────

function parseBudget(budgetStr) {
  if (!budgetStr) return { type: 'unknown', value: 0 };
  const lower = budgetStr.toLowerCase();
  const isHourly = /hourly|\/hr|per hour/i.test(lower);
  const isFixed = /fixed|budget/i.test(lower);

  const amounts = [];
  for (const m of budgetStr.matchAll(/\$\s*([\d,]+(?:\.\d+)?)\s*([kKmM]?)/g)) {
    let val = parseFloat(m[1].replace(/,/g, ''));
    if (m[2].toLowerCase() === 'k') val *= 1000;
    if (m[2].toLowerCase() === 'm') val *= 1000000;
    amounts.push(val);
  }

  if (amounts.length === 0) return { type: 'unknown', value: 0 };
  const minAmount = Math.min(...amounts);

  if (isHourly) return { type: 'hourly', value: minAmount };
  if (isFixed)  return { type: 'fixed',  value: minAmount };
  return { type: 'unknown', value: minAmount };
}

// ── Scoring ────────────────────────────────────────────────────────────────────

function scoreJob(title, description, skills = []) {
  const text = `${title} ${description} ${skills.join(' ')}`;
  const matched = [];
  let score = 0;

  for (const sig of POSITIVE_SIGNALS) {
    if (sig.pattern.test(text)) {
      score += sig.weight;
      matched.push({ label: sig.label, weight: sig.weight });
    }
  }
  for (const sig of NEGATIVE_SIGNALS) {
    if (sig.pattern.test(text)) {
      score += sig.weight;
      matched.push({ label: sig.label, weight: sig.weight });
    }
  }

  return { score, signals: matched };
}

// ── Login + save session ───────────────────────────────────────────────────────

const cdp = require('./lib/chrome-cdp');

async function loginAndSave() {
  await cdp.loginAndSave({
    sessionFile: SESSION_FILE,
    loginUrl: 'https://www.upwork.com/ab/account-security/login',
    port: 9333,
    profileDir: '/tmp/upwork-login-profile',
    prompt: 'Log in to Upwork (Google, email, 2FA etc.), reach the dashboard, then press Enter.',
  });
}

// ── Scrape one search page ─────────────────────────────────────────────────────

async function scrapeSearchPage(page, query) {
  log(`Searching: "${query}"`);

  const url = `https://www.upwork.com/nx/search/jobs/?q=${encodeURIComponent(query)}&sort=recency`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

  // Wait for job cards to appear
  try {
    await page.waitForFunction(
      () => document.querySelectorAll('[data-test="job-tile-list"] section, .job-tile, [class*="JobTile"], article[data-ev-job-uid]').length > 0,
      { timeout: 15000 }
    );
  } catch {
    // Check if we're on a login/captcha page
    const currentUrl = page.url();
    if (currentUrl.includes('login') || currentUrl.includes('captcha')) {
      log(`  Session expired or captcha for "${query}"`);
      return { jobs: [], sessionExpired: true };
    }
    log(`  No results loaded for "${query}"`);
    return { jobs: [], sessionExpired: false };
  }

  const jobs = await page.evaluate(() => {
    const results = [];

    // Upwork job tiles — try multiple selectors across UI versions
    const tiles = document.querySelectorAll(
      'article[data-ev-job-uid], [data-test="job-tile"], .job-tile, section[data-test="job-tile"]'
    );

    tiles.forEach(tile => {
      // Job ID from data attribute or link
      const jobLink = tile.querySelector('a[href*="/jobs/"], a[href*="~"]');
      if (!jobLink) return;

      const href = jobLink.href || '';
      const idMatch = href.match(/~([0-9a-f]+)/) || href.match(/\/jobs\/([^/?]+)/);
      const jobId = idMatch?.[1] || '';
      if (!jobId) return;

      const title = tile.querySelector('h2, h3, [data-test="job-title"], .job-title')?.innerText?.trim() || jobLink.innerText?.trim() || '';
      if (!title) return;

      // Description
      const description = tile.querySelector('[data-test="job-description-text"], .job-description, p')?.innerText?.trim() || '';

      // Budget / rate
      const budgetEl = tile.querySelector('[data-test="budget"], [data-test="job-type-label"], .budget, [class*="budget"], [class*="Budget"]');
      const budget = budgetEl?.innerText?.trim() || '';

      // Proposals count
      const proposalsEl = tile.querySelector('[data-test="proposals-tier"], [class*="proposals"], [class*="Proposals"]');
      const proposalsText = proposalsEl?.innerText?.trim() || '';
      const proposalsMatch = proposalsText.match(/(\d+)/);
      const proposals = proposalsMatch ? parseInt(proposalsMatch[1]) : 0;

      // Skills
      const skills = Array.from(tile.querySelectorAll('[data-test="token"], .skill-badge, [class*="Skill"] span, [class*="skill"] span'))
        .map(s => s.innerText?.trim())
        .filter(Boolean);

      // Posted date
      const postedEl = tile.querySelector('[data-test="posted-on"], time, [class*="posted"], [class*="Posted"]');
      const posted = postedEl?.innerText?.trim() || postedEl?.getAttribute('datetime') || '';

      // Location requirement — appears in "Preferred qualifications" section of tile
      const tileText = tile.innerText || '';
      const locationMatch = tileText.match(/Location[:\s]+([^\n]+)/i);
      const locationReq = locationMatch ? locationMatch[1].trim() : '';

      results.push({
        id: jobId,
        title,
        description: description.substring(0, 500),
        budget,
        proposals,
        skills,
        posted,
        locationReq,
        url: `https://www.upwork.com/jobs/~${jobId}`,
      });
    });

    return results;
  });

  log(`  Found ${jobs.length} job cards for "${query}"`);
  return { jobs, sessionExpired: false };
}

// ── Pretty print ───────────────────────────────────────────────────────────────

function prettyPrint(jobs) {
  if (jobs.length === 0) {
    stderr('\nNo jobs found matching criteria.\n');
    return;
  }

  stderr(`\n${'═'.repeat(80)}`);
  stderr(`  UPWORK JOB SCAN RESULTS  (${jobs.length} jobs, score ≥ ${MIN_SCORE})`);
  stderr(`${'═'.repeat(80)}\n`);

  for (const job of jobs) {
    const positives = job.signals.filter(s => s.weight > 0).map(s => s.label).join(', ');
    const negatives = job.signals.filter(s => s.weight < 0).map(s => s.label).join(', ');

    stderr(`[Score: ${job.score > 0 ? '+' : ''}${job.score}] ${job.title}`);
    stderr(`  URL:       ${job.url}`);
    if (job.budget)      stderr(`  Budget:    ${job.budget}`);
    if (job.posted)      stderr(`  Posted:    ${job.posted}`);
    if (job.proposals)   stderr(`  Proposals: ${job.proposals}`);
    if (job.locationReq) stderr(`  Location:  ${job.locationReq}`);
    if (positives)      stderr(`  ✓ Fits:    ${positives}`);
    if (negatives)      stderr(`  ✗ Gaps:    ${negatives}`);
    if (job.skills?.length) stderr(`  Skills:    ${job.skills.join(', ')}`);
    if (job.description) stderr(`  Desc:      ${job.description.substring(0, 200).replace(/\n/g, ' ')}`);
    stderr('');
  }

  stderr(`${'─'.repeat(80)}`);
  stderr(`Apply: visit each URL and submit a proposal manually (Upwork requires Connects)`);
  stderr(`${'─'.repeat(80)}\n`);
}

// ── Main ───────────────────────────────────────────────────────────────────────

(async () => {
  if (args.login) {
    await loginAndSave();
  } else if (!fs.existsSync(SESSION_FILE)) {
    stderr('[upwork-scan] No session file found. Opening browser for login...');
    await loginAndSave();
  }

  const { browser, page, debugPort } = await launchScanBrowser();

  // Verify session is valid
  await page.goto('https://www.upwork.com/nx/find-work/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2000);
  const currentUrl = page.url();
  if (currentUrl.includes('login') || currentUrl.includes('account-security')) {
    await cdp.close(browser, debugPort);
    stderr('[upwork-scan] Session expired. Re-run with --login to re-authenticate.');
    process.exit(1);
  }

  log('Session verified — logged in to Upwork');
  await runScan(page, browser);
  await cdp.close(browser, debugPort);
})();

async function launchScanBrowser() {
  const { browser, page, port } = await cdp.launch({
    sessionFile: SESSION_FILE,
    port: 9334,
    profileDir: '/tmp/upwork-scan-profile',
  });
  return { browser, page, debugPort: port };
}

async function runScan(page, browser) {
  const allJobs = new Map();

  try {
    for (const query of QUERIES) {
      const { jobs, sessionExpired } = await scrapeSearchPage(page, query);
      if (sessionExpired) {
        stderr('[upwork-scan] Session expired mid-scan. Re-run with --login.');
        break;
      }
      for (const job of jobs) {
        if (!allJobs.has(job.id)) {
          allJobs.set(job.id, { ...job, foundBy: [query] });
        } else {
          allJobs.get(job.id).foundBy.push(query);
        }
      }
      await page.waitForTimeout(800); // be polite
    }
  } finally {
    await browser.close();
  }

  // Locations we'll accept (case-insensitive substring match)
  const ALLOWED_LOCATIONS = [
    'worldwide', 'united states', 'usa', 'u.s.', 'canada', 'united kingdom',
    'uk', 'europe', 'australia', 'new zealand', 'north america', 'global',
  ];

  function locationBlocked(locationReq) {
    if (!locationReq) return false;
    const lower = locationReq.toLowerCase();
    return !ALLOWED_LOCATIONS.some(allowed => lower.includes(allowed));
  }

  // Score and filter
  const scored = [];
  for (const job of allJobs.values()) {
    if (job.proposals > MAX_PROPOSALS) {
      log(`  Skipping ${job.id} (${job.proposals} proposals > max ${MAX_PROPOSALS})`);
      continue;
    }

    if (locationBlocked(job.locationReq)) {
      log(`  Skipping ${job.id} (location restricted to: ${job.locationReq})`);
      continue;
    }

    const budget = parseBudget(job.budget);
    if (budget.type === 'hourly' && budget.value > 0 && budget.value < MIN_HOURLY) {
      log(`  Skipping ${job.id} (hourly $${budget.value}/hr < min $${MIN_HOURLY})`);
      continue;
    }
    if (budget.type === 'fixed' && budget.value > 0 && budget.value < MIN_FIXED) {
      log(`  Skipping ${job.id} (fixed $${budget.value} < min $${MIN_FIXED})`);
      continue;
    }

    const { score, signals } = scoreJob(job.title, job.description, job.skills);
    if (score < MIN_SCORE) continue;

    scored.push({ ...job, score, signals, budgetParsed: budget });
  }

  scored.sort((a, b) => b.score - a.score);

  log(`\nTotal unique jobs scanned: ${allJobs.size}`);
  log(`Jobs passing filters: ${scored.length}`);

  if (PRETTY) {
    prettyPrint(scored);
    if (OUTPUT_FILE) {
      fs.writeFileSync(OUTPUT_FILE, JSON.stringify(scored, null, 2));
      stderr(`JSON also written to ${OUTPUT_FILE}`);
    }
  } else {
    const output = JSON.stringify(scored, null, 2);
    if (OUTPUT_FILE) {
      fs.writeFileSync(OUTPUT_FILE, output);
      stderr(`Results written to ${OUTPUT_FILE}`);
    } else {
      process.stdout.write(output + '\n');
    }
  }
}
