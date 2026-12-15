# CITY COMMUNITY preservation archive

This is a preservation-only branch created on 15 December 2026. It does not change the existing `main` branch or any live Telegram bot, channel, group, Cloudflare Worker, or Vercel deployment.

## Preserved source
- `telegram-assistant/worker.js` — the 840-line CITY COMMUNITY Telegram assistant / Cloudflare Worker source retrieved from the user's saved project file dated 11 December 2026.
- The source reads credentials from runtime environment bindings (for example Telegram bot token, Gemini API key, Gmail Apps Script token/URL). No hard-coded Telegram bot token, Gemini API key, or private-key block was detected during the pre-commit scan. Do not commit actual secrets or `.env` files.

## CITY COMMUNITY assets and components recorded
- CITY COMMUNITY Global Network: three established Telegram spaces — ANNOUNCEMENTS, NETWORK, OPPORTUNITIES.
- City Community Management / Admin Desk: existing design reference is recorded in `diagrams/REFERENCE-ASSETS.md`; source application files were not present in the retrieved library materials.
- City Global Bots: existing Telegram assistant source is in `telegram-assistant/worker.js`. The bot username in the project is `@CityCommunityGlobalBot`.
- City Community System: architecture and component relationships are documented in `diagrams/city-community-architecture.mmd`. This diagram is a new documentation artifact, not a replacement for any existing system.

## Diagram
See `diagrams/city-community-architecture.mmd` for an editable Mermaid architecture diagram.

## Business and application project inventory
See `../business-applications/PROJECT-INVENTORY.md` for named project references and their known source/deployment status. TaskFlow and LUMINAE-Labs were previously described as portfolio/case-study and Figma UI/UX concept work; no implementation source or deployment was located in the connected GitHub/Vercel inventories during this preservation pass.

## Preservation rules
- Never overwrite or modify existing production source as part of this archive.
- Treat this branch as an archive copy, not an active deployment.
- Any later implementation should happen in a separate branch or repository after its original source has been located.
