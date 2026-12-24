# CLAUDE.md

Guidance for future Claude Code sessions working on this repo. Written in
plain language on purpose: the owner (Alex) is not a developer.

## What this project is

A Telegram bot (`@olxsmartbot`) that is "OLX search inside Telegram":
each person saves searches (category, keywords, location, price / free only,
"real items only" junk filter, excluded words), refreshes them with one tap,
and can subscribe (⚡ instant ~2 min / hourly / every 3h / daily 9:00) to get
new listings sent automatically. Menus in 6 languages (EN, PL, RU, BE, UK,
DE); listings are shown as posted (Polish). Personal use for now, no paid
tier. "Free stuff — Warsaw" is a ready-made search.

## Architecture

```
Telegram <--webhook--> Cloudflare Worker olx-free-stuff-worker --GET--> www.olx.pl/api/v1 (public JSON)
                           | cron every 2 min "*/2 * * * *"
                           v
                       Workers KV (OFFERS_KV): searches, sent ids, language
```

- Everything runs in the Worker. **OLX answers Cloudflare but blocks most other
  cloud machines** (a Claude Code cloud session got 403 in November 2026 and
  real answers on 22 Dec 2026, so don't count on it), so never move OLX calls into a scheduled task or GitHub
  Actions. To look at raw OLX responses from a session, call the Worker's
  admin-only `GET /admin/olx-get?path=/api/v1/...` (read-only, fixed host
  www.olx.pl; the cloud environment's network proxy adds the `X-Secret`
  header). Facts learned this way are recorded at the top of
  `cloudflare/lib/olx.js`.
- Category menu = OLX's own live category tree (any depth), read from OLX's
  search "facets" per category and cached in KV for a day. Per-category
  filters come from a bundled snapshot of OLX's filter catalog; refresh it
  with `scripts/update-filters.mjs` (instructions inside).
- Source: `cloudflare/olx-free-stuff-worker.js` + `cloudflare/lib/*`, tests in
  `tests/` (`npm test`). Deployed by Cloudflare **Workers Builds on every push
  to `main`** of this repo. Other branches only get a test build (empty
  `[previews]` in `wrangler.toml`): no live KV, webhook or cron.
- Every screen is a "view" `{ text, rich, photo }` (top of
  `cloudflare/lib/format.js`): `rich` is Telegram rich-message HTML, `text` the
  plain version used for the simple look and whenever Telegram refuses the rich
  one. Always fill in both, and show screens through `show()` in `bot.js`.
  Telegram can't be reached from cloud sessions: after a deploy, look at
  `lastUiError` on `/health` to see whether a rich message was refused.
- Plain text typed to the bot is a search (`cloudflare/lib/parse.js`). It is
  stored as the chat's one `temp` search until changed, saved or subscribed.
- Free-plan guards in `cloudflare/lib/cron.js`: ≤45 outside fetches per run,
  identical searches share one OLX fetch, instant searches write KV only when
  something new is sent. At ~20+ active instant users, move to Workers Paid.
- `/health` shows the live version and the last cron run.

## Security

- Telegram signs every update with `WEBHOOK_SECRET`; `/webhook` refuses
  unsigned ones. `/admin/set-webhook` registers the webhook with that secret.
- Admin endpoints accept the key only in the `X-Secret` header (never
  `?secret=` in the address, which ends up in logs).
- `/diag` in Telegram only answers in the `ADMIN_CHAT_ID` chat.

## Rules for future sessions

- **This repo is public: never commit** secrets (bot tokens, webhook
  secrets, GitHub tokens), the Worker's address, scheduled-task IDs, email
  addresses, phone numbers or anyone's personal data, in any file, commit
  message or code comment. Secrets belong in Cloudflare (Settings →
  Variables and Secrets, as secrets) or in the environment's stored
  credentials, never in a scheduled task's prompt text either.
- Commits use Alex's GitHub noreply address, never a personal email.
- **Always confirm with Alex before** (unless he already asked for or agreed
  to that exact change, see the merge rule below): redeploying over the live
  Worker, changing the Telegram webhook, changing scheduled tasks, rotating
  secrets, or deleting/archiving anything on GitHub.
- **Safe without asking**: documentation updates, local commits on a feature
  branch, reading/exploring, anything reversible.
- **To check what's live**: `/health` for the Worker version. For Telegram's
  side, ask Alex to open `https://api.telegram.org/bot<TOKEN>/getWebhookInfo`
  in his own browser and paste back the result. Never ask for the bot token
  itself.

## Git: merge automatically (Alex's rule for all repos)
When a change is finished and its checks pass, push it and merge it into
`main` without asking, then tell Alex what was merged, **including changes
that deploy (e.g. Worker code in `cloudflare/`), as long as Alex has already
asked for or agreed to that change in the conversation**. Don't ask a second
time for the deploy itself. Still ask first for things Alex hasn't agreed to
yet, and always for: changing passwords, tokens or secrets, deleting data, or
changing scheduled tasks. In this repo a push to `main` deploys the live
Worker automatically (Cloudflare Workers Builds); after merging, check
`/health` shows the new version.

## Checks and safety
- Run `sh scripts/check.sh` before every push (CI runs the same file). Fix the cause of a failure; never skip a check or retry it into green, because a green that means nothing hides real breakage.
- Once per clone: `git config core.hooksPath .githooks`, so a failing check stops the push. It switches off `.git/hooks`, so copy any hooks found there into `.githooks` first.
- To try the change as a user would, follow `.claude/skills/verify/SKILL.md`.
- Principles: `docs/PRODUCT.md`, `docs/DESIGN.md`, `docs/SECURITY.md`; review rules: `REVIEW.md`.
