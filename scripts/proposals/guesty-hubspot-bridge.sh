#!/usr/bin/env bash
# Guesty <-> HubSpot Bidirectional Message Bridge
# Job: ~022055452217055125472 | Bid: $900 | Duration: Less than 1 month

cd "$(dirname "$0")/../.." || exit 1

node scripts/upwork-submit-proposal.js \
  --job="~022055452217055125472" \
  --bid="900" \
  --duration="Less than 1 month" \
  --cover="I've reviewed the SOW carefully. This is a well-scoped webhook relay — the kind of integration I build regularly. My architecture uses a Node.js Express service with two endpoints (Guesty inbound, HubSpot outbound), a SQLite conversation-ID mapping table to prevent thread duplication, and a retry queue with Slack alerts on failure. It deploys to Railway.

For relevant experience: I built MyCTOBot, a multi-tenant CRM automation platform that processes real-time Jira webhooks, routes them by workspace, and dispatches to Mailgun, Shopify, GitHub, and Atlassian APIs — the same webhook-listener-plus-external-API-relay pattern you need here.

Quote: \$900 fixed, milestones as specified in the SOW (30/35/35). I'd have the one-way flow ready for the Day 4 review a day early." \
  --q1="The service runs as a lightweight Node.js Express app with two webhook endpoints. Inbound: /webhook/guesty verifies the Guesty HMAC signature, parses the message payload, then creates or matches the guest HubSpot contact by email/phone. A SQLite mapping table (guesty_conv_id to hubspot_thread_id) prevents duplicate threads. Outbound: /webhook/hubspot receives HubSpot Conversations events and delivers the agent reply via Guesty's POST /conversations/{id}/messages. A retry queue with exponential backoff fires a Slack alert on final delivery failure, and the whole service deploys to Railway with a single command." \
  --q2="I built MyCTOBot — a multi-tenant CRM and project automation platform that receives real-time Jira webhooks, routes them to workspace-specific pipelines, and dispatches actions via Mailgun, Shopify, GitHub, and Atlassian APIs. The webhook receiver handles HMAC validation, workspace routing by subdomain, and retry logic — structurally identical to what you need here. Happy to share a walkthrough or screenshots on request." \
  --q3="\$900" \
  --q4="Yes, I have read the full SOW. I noted the explicit out-of-scope items (SMS/Airbnb routing, AI auto-reply, ManyChat, Hostaway) and the three-milestone payment structure. The 9 business-day timeline from credential handoff is achievable — I'd target having the one-way flow demo ready on Day 3." \
  "$@"
