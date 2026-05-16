#!/usr/bin/env node
/**
 * Guru.com Job Scanner
 *
 * Searches Guru.com across multiple keyword queries, scrapes job listings,
 * and scores each job for feasibility based on our capability stack.
 *
 * Usage:
 *   node guru-scan-jobs.js [options]
 *
 * Options:
 *   --session=PATH       Path to session JSON (default: ./guru-session.json)
 *   --login              Open browser to log in, save session, then scan
 *   --queries=a,b,c      Comma-separated search terms (default: see QUERIES below)
 *   --min-score=N        Only show jobs with score >= N (default: 1)
 *   --max-quotes=N       Skip jobs with more than N quotes already (default: 50)
 *   --min-hourly=N       Skip hourly jobs paying less than $N/hr (default: 20)
 *   --min-fixed=N        Skip fixed price jobs under $N (default: 250)
 *   --output=PATH        Write JSON results to file (default: stdout)
 *   --headless=false     Show browser window
 *   --verbose            Log progress to stderr
 *   --pretty             Print a human-readable summary table instead of JSON
 *
 * Typical workflow:
 *   node guru-scan-jobs.js --login --verbose --pretty
 *     → opens browser, you log in, then it scans and prints results
 *
 *   node guru-scan-jobs.js --verbose --pretty
 *     → reuses saved session, scans, prints results
 *
 * Output: JSON array of job objects, sorted by score desc
 *   [{ id, title, description, budget, deadline, quotes, employerSpend,
 *      score, signals, url }]
 */

'use strict';

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

// ── Config ─────────────────────────────────────────────────────────────────────

const DEFAULT_QUERIES = [
  // PHP / backend
  'PHP developer',
  'Laravel developer',
  'backend developer',
  'web application PHP',
  'custom web application',
  'PHP API development',

  // Node / JS backend
  'Node.js API',
  'Node.js developer',
  'Express.js backend',
  'REST API backend',

  // AI / LLM
  'AI integration',
  'Claude API',
  'ChatGPT API',
  'LLM developer',
  'AI agent developer',
  'OpenAI integration',
  'AI SaaS developer',
  'AI automation developer',
  'AI chatbot development',

  // Automation / integrations
  'automation webhook',
  'workflow automation',
  'Zapier integration',
  'Make.com automation',
  'API integration developer',
  'Stripe integration',
  'third party API integration',

  // CRM / business apps
  'CRM development',
  'custom CRM',
  'business automation',
  'lead management system',
  'sales automation',

  // Scraping / data
  'web scraping',
  'data extraction',
  'Python scraping',

  // Shopify / ecommerce
  'Shopify developer',
  'Shopify API',
  'ecommerce backend',

  // Full stack
  'full stack developer',
  'SaaS developer',
  'web app development',
];

// Keywords that raise the score (our strengths)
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
  { pattern: /\bjavascript\b|\bjs\b/i, label: 'JavaScript', weight: 1 },
  { pattern: /\bpython\b/i, label: 'Python', weight: 2 },
  { pattern: /\bslack\b|\bjira\b|\bgithub\b/i, label: 'SaaS integration', weight: 1 },
  { pattern: /\bshopify\b/i, label: 'Shopify', weight: 2 },
  { pattern: /\bwordpress\b|\bwoocommerce\b/i, label: 'WordPress', weight: 1 },
  { pattern: /\bbackend\b/i, label: 'Backend', weight: 1 },
  { pattern: /\bfull[\s-]?stack\b/i, label: 'Full-stack', weight: 1 },
  { pattern: /\bchat\s*bot\b/i, label: 'Chatbot', weight: 2 },
  { pattern: /\bemail\b/i, label: 'Email', weight: 1 },
  { pattern: /\bscheduling\b|\bcron\b/i, label: 'Scheduling', weight: 1 },
  { pattern: /\bn8n\b|\bmake\.com\b|\bzapier\b/i, label: 'No-code automation', weight: 1 },
  { pattern: /\bdashboard\b/i, label: 'Dashboard', weight: 1 },
];

// Keywords that lower the score (outside our stack)
const NEGATIVE_SIGNALS = [
  { pattern: /\bavatar\b/i, label: 'AI avatar', weight: -4 },
  { pattern: /\bstable\s*diffusion\b|\bdall[\s-]?e\b|\bmidjourney\b/i, label: 'Image gen AI', weight: -4 },
  { pattern: /\bimage\s+generat/i, label: 'Image generation', weight: -3 },
  { pattern: /\banimation\b|\b2d\b|\b3d\b/i, label: 'Animation/3D', weight: -3 },
  { pattern: /\bembedded\b|\bfirmware\b|\barduino\b|\braspberry\s*pi\b/i, label: 'Embedded', weight: -4 },
  { pattern: /\bc\+\+\b/i, label: 'C++', weight: -4 },
  { pattern: /\bc#\b|\bdotnet\b|\.net\b/i, label: 'C#/.NET', weight: -3 },
  { pattern: /\bminecraft\b|\bunity\b|\bunreal\b/i, label: 'Game dev', weight: -4 },
  { pattern: /\bandroid\b|\bios\b|\bswift\b|\bkotlin\b|\bflutter\b|\breact\s*native\b/i, label: 'Mobile native', weight: -3 },
  { pattern: /\bdesign\b|\bui\/ux\b|\bfigma\b|\bphotoshop\b|\blogo\b/i, label: 'Design', weight: -2 },
  { pattern: /\bseo\b/i, label: 'SEO', weight: -2 },
  { pattern: /\bvideo\s+edit\b|\bafter\s+effects\b|\bpremiere\b/i, label: 'Video editing', weight: -4 },
  { pattern: /\bsolidity\b|\bblockchain\b|\bnft\b|\bweb3\b/i, label: 'Blockchain', weight: -3 },
  { pattern: /\btrading\b|\bmt4\b|\bmt5\b|\bmetatrader\b|\bninja\s*trader\b/i, label: 'Trading platform', weight: -4 },
  { pattern: /\bsalesforce\b/i, label: 'Salesforce', weight: -2 },
  { pattern: /\bvoice\s+over\b|\bdubbing\b|\btranscri/i, label: 'Voice/audio', weight: -3 },
  { pattern: /\bdata\s+entry\b/i, label: 'Data entry', weight: -2 },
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
const SESSION_FILE = path.resolve(args.session || path.join(__dirname, 'guru-session.json'));
const HEADLESS = args.headless !== 'false';
const VERBOSE = args.verbose === true || args.verbose === 'true';
const PRETTY = args.pretty === true || args.pretty === 'true';
const MIN_SCORE = parseInt(args['min-score'] ?? '1', 10);
const MAX_QUOTES = parseInt(args['max-quotes'] ?? '50', 10);
const MIN_HOURLY = parseInt(args['min-hourly'] ?? '20', 10);   // min $/hr for hourly jobs
const MIN_FIXED = parseInt(args['min-fixed'] ?? '250', 10);    // min $ for fixed price jobs
const OUTPUT_FILE = args.output ? path.resolve(args.output) : null;
const QUERIES = args.queries ? args.queries.split(',').map(q => q.trim()) : DEFAULT_QUERIES;

function log(...msgs) {
  if (VERBOSE) process.stderr.write('[guru-scan] ' + msgs.join(' ') + '\n');
}

function stderr(msg) {
  process.stderr.write(msg + '\n');
}

function fail(msg) {
  process.stdout.write(JSON.stringify({ success: false, error: msg }) + '\n');
  process.exit(1);
}

// ── Login + save session ───────────────────────────────────────────────────────

async function loginAndSave() {
  stderr('[guru-scan] Opening browser for manual login...');
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('https://www.guru.com/accounts/login/');
  stderr('[guru-scan] Log in to Guru.com in the browser window, then press Enter here to continue.');
  await new Promise(resolve => process.stdin.once('data', resolve));
  const state = await context.storageState();
  fs.writeFileSync(SESSION_FILE, JSON.stringify(state, null, 2));
  stderr(`[guru-scan] Session saved to ${SESSION_FILE}`);
  await browser.close();
}

// ── Budget parsing ─────────────────────────────────────────────────────────────

// Returns { type: 'hourly'|'fixed'|'unknown', value: number }
// value is the lower-bound hourly rate, or fixed price amount
function parseBudget(budgetStr) {
  if (!budgetStr) return { type: 'unknown', value: 0 };

  const lower = budgetStr.toLowerCase();
  const isHourly = /hourly/i.test(lower);
  const isFixed = /fixed/i.test(lower);

  // Extract all dollar amounts: $3, $250, $1,500, $2.5k etc.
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

// ── Scrape one search page ─────────────────────────────────────────────────────

async function scrapeSearchPage(page, query) {
  log(`Searching: "${query}"`);

  // Navigate to jobs page (or reuse if already there)
  const currentUrl = page.url();
  if (!currentUrl.includes('guru.com/work')) {
    await page.goto('https://www.guru.com/work/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  }

  // Use the search box — this is what triggers Vue's search API correctly
  try {
    await page.waitForSelector('input[placeholder="Search freelance jobs"]', { timeout: 10000 });
  } catch {
    log(`  Search box not found for "${query}"`);
    return [];
  }

  await page.fill('input[placeholder="Search freelance jobs"]', query);
  await page.press('input[placeholder="Search freelance jobs"]', 'Enter');

  // Wait for Vue to load results (skeleton loaders disappear, links appear)
  try {
    await page.waitForFunction(
      () => document.querySelectorAll('a[href*="/work/detail/"]').length > 0,
      { timeout: 15000 }
    );
  } catch {
    // Check if genuinely 0 results vs timeout
    const text = await page.evaluate(() => document.body.innerText);
    if (text.includes('0 Results') || text.includes('0 freelance jobs')) {
      log(`  0 results for "${query}"`);
    } else {
      log(`  Timed out waiting for results for "${query}"`);
    }
    return [];
  }

  const jobs = await page.evaluate(() => {
    const results = [];

    document.querySelectorAll('.record.jobRecord').forEach(card => {
      const linkEl = card.querySelector('a[href*="/work/detail/"]');
      if (!linkEl) return;

      const idMatch = linkEl.href.match(/\/work\/detail\/(\d+)/);
      if (!idMatch) return;

      const title = card.querySelector('.jobRecord__title a')?.innerText?.trim()
        || linkEl.innerText?.trim() || '';
      if (!title) return;

      // Description: p.jobRecord__desc → first span (truncated preview)
      const descEl = card.querySelector('p.jobRecord__desc');
      const description = descEl
        ? Array.from(descEl.querySelectorAll('span'))
            .map(s => s.innerText?.trim())
            .filter(t => t && t !== '…')
            .join(' ')
            .trim()
        : '';

      // Budget: .jobRecord__budget
      const budget = card.querySelector('.jobRecord__budget')?.innerText?.trim() || '';

      // Deadline: first p.copy.small.grey inside action div
      const deadline = card.querySelector('.jobDetails__recordActions p.copy')
        ?.innerText?.replace('Send before:', '').trim() || '';

      // Quotes: from .jobRecord__meta text
      const metaText = card.querySelector('.jobRecord__meta')?.innerText || '';
      const quotesMatch = metaText.match(/(\d+)\s+Quote/i);
      const quotes = quotesMatch ? parseInt(quotesMatch[1]) : 0;

      // Employer spend: .freelancerAvatar__meta
      const spendText = card.querySelector('.freelancerAvatar__meta')?.innerText || '';
      const spendMatch = spendText.match(/([\d,]+(?:\.\d+)?[KkMm]?)\s+Spent/i);
      const employerSpend = spendMatch?.[1] || '0';

      // Skills: actual skill tags (not category labels)
      const skills = Array.from(card.querySelectorAll('.skillsList__skill--hasHover'))
        .map(s => s.innerText?.trim()).filter(Boolean);

      results.push({
        id: idMatch[1],
        title,
        description,
        budget,
        deadline,
        quotes,
        employerSpend,
        skills,
        url: `https://www.guru.com/work/detail/${idMatch[1]}`,
      });
    });

    return results;
  });

  log(`  Found ${jobs.length} job cards for "${query}"`);
  return jobs;
}

// ── Pretty print ───────────────────────────────────────────────────────────────

function prettyPrint(jobs) {
  if (jobs.length === 0) {
    stderr('\nNo jobs found matching criteria.\n');
    return;
  }

  stderr(`\n${'═'.repeat(80)}`);
  stderr(`  GURU.COM JOB SCAN RESULTS  (${jobs.length} jobs, score ≥ ${MIN_SCORE})`);
  stderr(`${'═'.repeat(80)}\n`);

  for (const job of jobs) {
    const positives = job.signals.filter(s => s.weight > 0).map(s => s.label).join(', ');
    const negatives = job.signals.filter(s => s.weight < 0).map(s => s.label).join(', ');

    stderr(`[Score: ${job.score > 0 ? '+' : ''}${job.score}] ${job.title}`);
    stderr(`  URL:      ${job.url}`);
    if (job.budget)   stderr(`  Budget:   ${job.budget}`);
    if (job.deadline) stderr(`  Deadline: ${job.deadline}`);
    if (job.quotes)   stderr(`  Quotes:   ${job.quotes} received`);
    if (job.employerSpend && job.employerSpend !== '0')
      stderr(`  Employer: $${job.employerSpend} spent on Guru`);
    if (positives)    stderr(`  ✓ Fits:   ${positives}`);
    if (negatives)    stderr(`  ✗ Gaps:   ${negatives}`);
    if (job.skills?.length) stderr(`  Skills:   ${job.skills.join(', ')}`);
    if (job.description) stderr(`  Desc:     ${job.description.substring(0, 200).replace(/\n/g, ' ')}`);
    stderr('');
  }

  stderr(`${'─'.repeat(80)}`);
  stderr(`Submit a quote: node scripts/guru-submit-quote.js --jobId=ID --pitch="..." --milestone="..." --amount=XXX --dueDate=YYYY-MM-DD`);
  stderr(`${'─'.repeat(80)}\n`);
}

// ── Main ───────────────────────────────────────────────────────────────────────

(async () => {
  // Step 1: Login if requested or session missing
  if (args.login) {
    await loginAndSave();
  } else if (!fs.existsSync(SESSION_FILE)) {
    stderr('[guru-scan] No session file found. Opening browser for login...');
    await loginAndSave();
  }

  const storageState = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({ storageState });
  const page = await context.newPage();

  // Step 2: Verify session is still valid
  await page.goto('https://www.guru.com/pro/', { waitUntil: 'domcontentloaded', timeout: 20000 });
  const isLoggedIn = await page.evaluate(() =>
    document.cookie.includes('IsLoggedIn=yes') || !!document.querySelector('[data-username]')
  );
  if (!isLoggedIn) {
    await browser.close();
    stderr('[guru-scan] Session expired. Re-opening browser for login...');
    await loginAndSave();
    // Reload session and retry
    const freshState = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
    const browser2 = await chromium.launch({ headless: HEADLESS });
    const context2 = await browser2.newContext({ storageState: freshState });
    const page2 = await context2.newPage();
    await runScan(page2, browser2);
    return;
  }

  await runScan(page, browser);
})();

async function runScan(page, browser) {
  const allJobs = new Map(); // id → job

  try {
    for (const query of QUERIES) {
      const jobs = await scrapeSearchPage(page, query);
      for (const job of jobs) {
        if (!allJobs.has(job.id)) {
          allJobs.set(job.id, { ...job, foundBy: [query] });
        } else {
          allJobs.get(job.id).foundBy.push(query);
        }
      }
      await page.waitForTimeout(500);
    }
  } finally {
    await browser.close();
  }

  // Score and filter
  const scored = [];
  for (const job of allJobs.values()) {
    if (job.quotes > MAX_QUOTES) continue;

    const budget = parseBudget(job.budget);
    if (budget.type === 'hourly' && budget.value < MIN_HOURLY) {
      log(`  Skipping ${job.id} (hourly $${budget.value}/hr < min $${MIN_HOURLY})`);
      continue;
    }
    if (budget.type === 'fixed' && budget.value < MIN_FIXED) {
      log(`  Skipping ${job.id} (fixed $${budget.value} < min $${MIN_FIXED})`);
      continue;
    }

    const { score, signals } = scoreJob(job.title, job.description, job.skills);
    if (score < MIN_SCORE) continue;

    scored.push({ ...job, score, signals, budgetParsed: budget });
  }

  // Sort by score desc
  scored.sort((a, b) => b.score - a.score);

  log(`\nTotal unique jobs scanned: ${allJobs.size}`);
  log(`Jobs passing score >= ${MIN_SCORE}: ${scored.length}`);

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
      process.stderr.write(`Results written to ${OUTPUT_FILE}\n`);
    } else {
      process.stdout.write(output + '\n');
    }
  }
}
