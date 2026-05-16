#!/usr/bin/env bash
# Shopify + Printful Integration (Frontend + Backend / API)
# Job: ~022055548784467059357 | Bid: $1,200 fixed | Duration: Less than 1 month

cd "$(dirname "$0")/../.." || exit 1

node scripts/upwork-submit-proposal.js \
  --job="~022055548784467059357" \
  --bid="1200" \
  --duration="Less than 1 month" \
  --cover="100% confident — Shopify webhooks, Custom Apps, Printful, and frontend JS integrations are all work I've shipped before.

PART 1 — SHOPIFY FRONTEND INTEGRATION
I'll implement this as a Shopify Theme App Extension (or inline JS depending on your theme setup) that calls your existing APIs from the storefront. The pattern for long-running AI generation tasks: fire the request, return a job ID, poll a status endpoint with exponential backoff, swap in the preview image when ready. Handles mobile responsiveness and CDN image loading cleanly. Your existing backend API contract drives everything — I just wire the front end to it.

PART 2 — SHOPIFY ↔ PRINTFUL BRIDGE
I'll handle the Shopify side: Custom App setup, orders/paid webhook with HMAC signature validation, Admin API calls for product/variant mapping, and Printful order creation + webhook handling for fulfillment/tracking updates back into Shopify. I'll coordinate with your Go team on the API contract between the bridge and your internal backend, and design the retry/error-handling flow so delivery failures are surfaced cleanly.

RELEVANT EXPERIENCE
MyCTOBot is a multi-tenant SaaS platform I built with a live Shopify integration — it handles OAuth app installation, real-time webhooks, Admin API calls (products, orders, fulfillment), and Printful-style third-party fulfillment patterns. I know exactly where the sharp edges are with Shopify's Custom App setup and Printful's webhook reliability.

NOTE ON BUDGET
The \$150 posted doesn't reflect the scope of both parts, so I'm bidding \$1,200 for the full engagement. Happy to phase it (Part 1 first, then Part 2) if that works better for your cash flow.

Available to start immediately." \
  "$@"
