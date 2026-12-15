# Existing systems preservation archive

**Archive date:** 15 December 2026  
**Repository:** [Ab2612Ab/webdev](https://github.com/Ab2612Ab/webdev)  
**Archive branch:** `archive/city-community-preservation-2026-12-15`

This branch is a reference snapshot of existing systems. It is intentionally separate from `main`.

## Preservation boundary

- No Telegram group or channel settings, messages, memberships or permissions were changed.
- No BotFather settings were changed.
- No Cloudflare Worker was edited, redeployed, paused or deleted.
- No Vercel production project, domain or deployment was changed.
- No existing design was edited or regenerated.
- GitHub `main` was not modified during this archival pass.
- Academic research is deliberately excluded.

## Archive contents

### Telegram
- `city-community/telegram/announcements.json` — saved/imported history for CITY COMMUNITY | ANNOUNCEMENTS (@citycommunityannouncement).
- `city-community/telegram/network-introductions.json` — CITY COMMUNITY | NETWORK & INTRODUCTIONS supergroup.
- `city-community/telegram/network-supergroup.json` and `network-group.json` — other saved network chat records.
- `city-community/telegram/opportunities-supergroup.json` and `opportunities-group.json` — saved opportunities chat records.
- `city-community/botfather/botfather-setup-history.json` — BotFather conversation export with credentials redacted.
- `city-community/botfather/bot-configuration-summary.md` — latest confirmed display name, username and command menu.

Telegram history reflects only the saved/imported messages available to the connected archive. It is not a complete Telegram account export or a live synchronization feed.

### Cloudflare Workers
- `city-community/cloudflare-worker-deployed/worker.js` — current deployed source for `city-community-assistant`, retrieved read-only from Cloudflare.
- `city-community/cloudflare-worker-deployed/worker-state.json` — Worker metadata, settings, bindings/secrets names, schedules, versions and deployment records; secret values are omitted.
- `city-community/cloudflare-worker-deployed/city-community-gemini-probe/worker.js` — current deployed source for `city-community-gemini-probe`.
- `city-community/cloudflare-worker-deployed/city-community-gemini-probe/worker-state.json` — its read-only configuration and version metadata.

The earlier saved 840-line source copy remains under `city-community/telegram-assistant/worker.js` as a separate historical development artifact. It is not silently substituted for the deployed Worker source.

### Vercel
- `vercel/vercel-projects-and-deployments.json` — inventory of 35 Vercel projects plus detailed project and deployment snapshots for `webdevdigital-studio` and `webdev-project-hub`.
- The Vercel production deployment for `webdev-project-hub` remains associated with the pre-archive `main` commit. Git integration automatically created preview deployments for commits on this archive branch; these are not production releases.

### GitHub
- `github/main-branch-reference.json` — reference to the existing `main` branch commit.
- The archive branch was created from the existing `main` commit and holds the reference material separately.

### Existing designs and visual assets
- `designs/existing-design-assets-reference.json` — exact names, Library file IDs and sizes for existing CITY COMMUNITY and Webdev Creative Studio artwork.
- The original visual files remain in the ChatGPT Library. This manifest records them, but the binary image files themselves have **not** yet been committed to this GitHub repository.
- No exact Figma file URL or file key was available in the project records, so no Figma file was guessed or altered.
- `city-community/diagrams/city-community-architecture.mmd` is an editable architecture reference diagram created for this archive, not a replacement for the original artwork.

## Security and completeness notes

- Secret values are never copied to GitHub. Configuration snapshots may list secret binding names only.
- BotFather conversation data has token-like strings redacted.
- Telegram snapshots represent the saved/imported history returned by the connected archive, not every message ever sent.
- The archive records the systems and references that were accessible during this pass. It does not claim to contain hidden platform-side state or credentials.
