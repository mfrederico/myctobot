'use strict';

/**
 * Read full job description from a single Upwork job URL via CDP Chrome.
 * Usage: node scripts/upwork-read-job.js <job-uid-or-url>
 */

const cdp = require('./lib/chrome-cdp');
const SESSION_FILE = 'scripts/upwork-session.json';

const input = process.argv[2];
if (!input) {
  console.error('Usage: node scripts/upwork-read-job.js <job-uid-or-url>');
  process.exit(1);
}

const jobUrl = input.startsWith('http')
  ? input
  : `https://www.upwork.com/jobs/~${input.replace(/^~/, '')}`;

(async () => {
  const { browser, page, port } = await cdp.launch({
    sessionFile: SESSION_FILE,
    port: 9335,
    profileDir: '/tmp/upwork-read-profile',
    visible: true,
  });

  try {
    process.stderr.write(`[upwork-read-job] Navigating to ${jobUrl}\n`);

    // Navigate and wait for network to settle
    try {
      await page.goto(jobUrl, { waitUntil: 'networkidle', timeout: 30000 });
    } catch {
      // networkidle may time out on Cloudflare challenges — just proceed
    }

    // Wait for content to stabilize
    await page.waitForTimeout(4000);

    // Check for redirect to login
    const currentUrl = page.url();
    process.stderr.write(`[upwork-read-job] Current URL: ${currentUrl}\n`);
    if (currentUrl.includes('login') || currentUrl.includes('account-security')) {
      console.error('Session expired — run: node scripts/upwork-scan-jobs.js --login');
      process.exit(1);
    }

    const job = await page.evaluate(() => {
      const getText = (sel) => document.querySelector(sel)?.innerText?.trim() || '';
      const getAll = (sel) => Array.from(document.querySelectorAll(sel)).map(e => e.innerText?.trim()).filter(Boolean);

      // Title
      const title = getText('h1') || getText('[data-test="job-title"]') || getText('.job-title');

      // Description — try multiple selectors
      const descSelectors = [
        '[data-test="description"]',
        '.description p',
        '.job-description',
        '[class*="description"]',
        '.up-card-section p',
        'section p',
      ];
      let description = '';
      for (const sel of descSelectors) {
        const el = document.querySelector(sel);
        if (el && el.innerText?.trim().length > 100) {
          description = el.innerText.trim();
          break;
        }
      }
      if (!description) {
        // Try collecting all paragraphs in the main content
        description = Array.from(document.querySelectorAll('main p'))
          .map(p => p.innerText?.trim())
          .filter(t => t && t.length > 20)
          .join('\n\n');
      }

      // Skills
      const skills = getAll('[data-test="Skill"] span, .skills-list span, [class*="skill"] span, .up-skill-badge');

      // Budget / rate
      const budgetSelectors = [
        '[data-test="budget"]',
        '[data-test="hourly-rate"]',
        '[class*="budget"]',
        '[class*="rate"]',
      ];
      let budget = '';
      for (const sel of budgetSelectors) {
        const el = document.querySelector(sel);
        if (el) { budget = el.innerText?.trim(); break; }
      }

      // Proposals
      const proposals = getText('[data-test="proposals-tier"]') || getText('[class*="proposals"]') || getText('[data-qa="proposals"]');

      // Client info
      const clientSpend = getText('[data-test="client-spendings"]') || getText('[data-qa="client-spendings"]');
      const clientRating = getText('[data-test="client-feedback"]') || getText('[data-qa="client-feedback"]');
      const clientLocation = getText('[data-test="client-location"]') || getText('[data-qa="client-location"]');
      const clientJobs = getText('[data-test="client-jobs-posted"]') || getText('[data-qa="jobs-posted"]');
      const clientHireRate = getText('[data-test="client-hire-rate"]');

      // Page text dump for fallback
      const bodyText = document.body?.innerText?.slice(0, 5000) || '';

      return { title, description, skills, budget, proposals, clientSpend, clientRating, clientLocation, clientJobs, clientHireRate, url: location.href, bodyText };
    });

    console.log(JSON.stringify(job, null, 2));

  } finally {
    await cdp.close(browser, port);
  }
})();
