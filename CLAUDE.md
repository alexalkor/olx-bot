# CLAUDE.md

Guidance for future Claude Code sessions working on this repo. Written in
plain language on purpose — the owner (Alex) is not a developer.

## What this project is

A Telegram bot (`@olxsmartbot`) that is "OLX search inside Telegram":
each person saves searches (category, keywords, location, price / free only,
"real items only" junk filter, excluded words), refreshes them with one tap,
and can subscribe (⚡ instant ~3 min / hourly / every 3h / daily 9:00) to get new listings sent
automatically. Menus in 6 languages (EN, PL, RU, BE, UK, DE); listings are
shown as posted (Polish). Personal use for now — no paid tier.

Until v3 (Nov 2026) it was a single shared "free stuff" list fed by a Chrome
scraper on Alex's PC; that is retired. "Free stuff — Warsaw" is now a
ready-made search.

## Architecture (v3)

```
Telegram <--webhook--> Cloudflare Worker olx-free-stuff-worker --GET--> www.olx.pl/api/v1 (public JSON)
                           | cron every 3 min "*/3 * * * *"
                           v
                       Workers KV (OFFERS_KV): searches, sent ids, language
```

- Everything runs in the Worker. **OLX answers Cloudflare but blocks other
  cloud machines** (including Claude Code cloud sandboxes, 403 from
  CloudFront) — so never move OLX calls into a scheduled task or GitHub
  Actions. To look at raw OLX responses from a session, call the Worker's
  admin-only `GET /admin/olx-get?path=/api/v1/...` (read-only, fixed host
  www.olx.pl; the session's network proxy adds the `X-Secret` header for this
  Worker's host). Facts learned this way are recorded at the top of
  `cloudflare/lib/olx.js`.
- Category menu = OLX's own live category tree (any depth), read from OLX's
  search "facets" per category and cached in KV for a day.
- Source: `cloudflare/olx-free-stuff-worker.js` + `cloudflare/lib/*`, tests in
  `tests/` (`npm test`). Deployed by Cloudflare **Workers Builds on every push
  to `main`** (confirmed 2026-11-06; the dashboard shows the Worker linked to
  `alexalkor/olx-free-stuff-bot`, which is this repo's old name — GitHub
  redirects it, so it is NOT a separate/duplicate repo). Other branches get
  preview copies that share the live KV but never touch the live bot's
  webhook or cron.
- Design: `docs/superpowers/specs/2026-11-15-olx-search-bot-design.md`.
- `legacy/` is the old Python/aiogram bot (Railway, decommissioned) — reference
  only, kept under `legacy/` so Workers Builds doesn't try to pip-install it.

### Scheduled tasks (not in git)

- "OLX Free Stuff Scrape" (`trig_01KefjPocyMk5isGEV6gDGvX`) — the retired
  Chrome scraper. Disabled since 2026-09-18; obsolete with v3.
- "OLX offers freshness watchdog" (`trig_01Uf35WF3PkZr8QzTmRDfYte`) — polled
  `GET /offers`, which v3 removes, so it must be disabled when v3 goes live
  (the Worker's own cron now alerts `ADMIN_CHAT_ID` if OLX stops answering).
  Ask Alex before changing either task.

## Current status (2026-12-04)

- v3 is live since 2026-11-16 (PR #4) and Alex has tested it in Telegram.
  v3.1 added `/admin/olx-get` (PR #5); v3.2 made the category menu follow
  OLX's live tree (PR #6). v3.3 (2026-11-23) added per-category filters
  (rooms, m², model, fuel, condition…) from a bundled snapshot of OLX's filter
  catalog — refresh with `scripts/update-filters.mjs` (instructions inside) —
  and slimmed the search screen to 8 buttons: Category, Keywords, ⚙️ Filters
  (holds 📍 Location + category filters), Price, alerts, "⋯ More" (rare ones).
  v3.4 (2026-12-04) added "⚡ instant" alerts: the cron runs every 3 minutes
  (one trigger), instant searches are checked every tick, hourly/3h/daily
  ones only when due. Free-plan guards in `cloudflare/lib/cron.js`: ≤45
  outside fetches per run, identical searches share one OLX fetch, instant
  searches write KV only when something new is sent. Fine for Alex + a
  handful of friends; at ~20+ active instant users move to Workers Paid ($5).
  v3.4.1 put `lastCron` on /health. v3.5 (2026-12-04): "real items only" reads
  context (`junkReason` in `cloudflare/lib/filter.js`, checked against ~470
  real OLX titles), prices get ~100 zł / 5% slack, and turning alerts on
  sends the 3 latest matches right away.
  `/health` shows the live version.
- The old freshness watchdog and scraper scheduled tasks no longer exist
  (checked 2026-11-25).

## Rules for future sessions

- **This repo is public — never commit secrets** (bot tokens, webhook
  secrets, GitHub PATs, etc.) in any file, commit message, or code comment.
  Secrets belong in Cloudflare's dashboard (Settings → Variables, as
  "Encrypt"/secret) or in this environment's stored credentials
  (`request_credential`) — never typed into a scheduled task's prompt text
  either, which is just as real a leak surface as a committed file, even
  though it's not literally in the public repo.
- **Always confirm with Alex before** (unless he already asked for/agreed to
  that exact change — see the merge rule at the end): redeploying over the
  live Worker, changing the Telegram webhook, enabling/disabling/changing the scraper's
  scheduled task, rotating secrets, or deleting/archiving anything on
  GitHub. These affect a live, user-facing system.
- **Safe without asking**: documentation updates, local git commits on a
  feature branch, reading/exploring, anything reversible.
- **To check what's actually live** (git can lie by omission — code can be
  deployed by hand outside of what's committed): the most reliable check
  for the Telegram side is asking Alex to open
  `https://api.telegram.org/bot<TOKEN>/getWebhookInfo` in his own browser
  and paste back the result — never ask him for the bot token itself. For
  the Worker side, ask him what's in the Cloudflare dashboard's Build/Git
  settings for `olx-free-stuff-worker`, or compare deployed output against
  `cloudflare/olx-free-stuff-worker.js` the way this round did.

## Git: merge automatically (Alex's rule for all repos)
When a change is finished and its checks pass, push it and merge it into
`main` without asking, then tell Alex what was merged — **including changes
that deploy (e.g. Worker code in `cloudflare/`), as long as Alex has already
asked for or agreed to that change in the conversation** (rule confirmed by
Alex 2026-11-16: "pull, push, merge auto if all is confirmed before").
Don't ask a second time for the deploy itself.
Still ask first for things Alex hasn't agreed to yet, and always for:
changing passwords, tokens or secrets, deleting data, or changing scheduled
tasks. In this repo a push to `main` deploys the live Worker automatically
(Cloudflare Workers Builds); after merging, check `/health` shows the new
version.
