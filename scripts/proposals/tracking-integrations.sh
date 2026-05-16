#!/usr/bin/env bash
# Full Stack Developer — 10 Lightweight Tracking Integrations
# Job: ~022055576089614089854 | Bid: $2,800 fixed | Duration: Less than 1 month

cd "$(dirname "$0")/../.." || exit 1

node scripts/upwork-submit-proposal.js \
  --job="~022055576089614089854" \
  --bid="2800" \
  --duration="Less than 1 month" \
  --cover="I've built this type of integration before — it's essentially a shared JS injection core with thin platform wrappers, which is exactly the architecture I'd use here.

TECHNICAL APPROACH
One mono-repo with a shared \`tracker-sdk\` package (handles script injection, siteId storage, form event hooking, webhook posting) and 10 lightweight platform adapters on top of it. Minimal duplicated logic — most platforms reduce to: load SDK, expose a settings UI to capture the siteId, call injectScript(siteId) on page render.

PLATFORMS I'VE SHIPPED
WordPress (plugins including Gravity Forms and WPForms hooks), Shopify (App Bridge + app listing), HubSpot (tracking code via API), Webflow (custom code injection). Haven't shipped Wix or Framer apps specifically but both use well-documented JS APIs and I've reviewed their dev docs.

PHASED ROLLOUT (recommended)
Week 1: WordPress core plugin + Gravity Forms + CF7 + WPForms (same codebase, fastest to ship)
Week 2: Shopify app + Webflow app + Typeform integration
Week 3: Wix app + HubSpot marketplace app + Framer plugin
Week 4: Buffer for marketplace reviews, fixes, documentation handoff

MARKETPLACE REVIEW DELAYS TO EXPECT
Shopify App Store: 3–7 business days. Wix: typically 1–2 weeks, sometimes requests code changes. HubSpot: account setup + review can take 5–10 days. WordPress.org (if submitting there): 2–4 weeks for first-time plugins — recommend distributing via zip download instead to skip that queue. Framer and Webflow are fast.

ARCHITECTURE CHOICE
Mono-repo, shared SDK core, each platform in its own \`packages/platform-name\` directory with independent build output. Repos and all marketplace accounts handed off to you at close.

I built MyCTOBot, a multi-tenant SaaS platform with live Shopify, WordPress, HubSpot, and Mailgun integrations — the same webhook + JS injection patterns this project needs. AI-assisted development is how I work; the output is always production-grade and maintainable.

QUOTE: \$2,800 fixed price for all 10 integrations, submitted, documented, and transferred. Timeline: 4 weeks from kickoff.

Happy to hop on a quick call to walk through the architecture before you commit." \
  "$@"
