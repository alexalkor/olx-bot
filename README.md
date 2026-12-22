# OLX Search Bot (Telegram)

OLX search inside Telegram. Each person saves their own searches —
category, keywords, location (city / districts / whole Poland), price or
"free only", a **"real items only"** switch that hides parts, broken items and
repair services, and their own excluded words. The quickest way in is to just
type: "thinkpad t480 do 1500" searches right away. Each search can be refreshed
with one tap (**📬 Show what's listed now**) or subscribed to it (⚡ instantly — checked every
~2 minutes — or every hour, every 3 hours, or daily at 9:00) and gets new listings delivered as they appear.
The category menu is OLX's own live category tree, to any depth
(Elektronika › Komputery › Laptopy › Lenovo), with listing counts.
A ready-made **"Free stuff — Warsaw"** search keeps the bot's original purpose.

Bot: `@olxsmartbot` (was `@olxfreestuffbot` until Nov 2026; display name can be changed in BotFather).
Menus in English, Polish, Russian, Belarusian, Ukrainian and German; listings
are shown as posted on OLX (Polish).

## How it works

```
Telegram  <--webhook-->  Cloudflare Worker (olx-free-stuff-worker)  --GET-->  OLX public JSON feed
                               |   ^ cron every 2 minutes                    (www.olx.pl/api/v1)
                               v
                          Workers KV: saved searches, ids already sent, language
```

- The Worker asks OLX's own JSON feed directly. OLX answers requests from
  Cloudflare (checked 2026-11-15) but blocks most other cloud machines, so
  all OLX calls happen inside the Worker. No scraper, no PC, no browser.
- Nothing heavy is stored: per chat, the saved searches (max 10) and, per
  search, the newest 200 OLX listing ids already sent (so nothing is sent
  twice). Photos are loaded by Telegram straight from OLX's image servers.
- "New" means posted after you subscribed. OLX's own "newest" order is really
  "most recently refreshed" with paid ads on top, so the bot sorts by the
  real posting time itself.
- Free-plan budget per 2-minute run: at most 45 outside fetches (OLX +
  Telegram; the limit is 50), identical searches share one OLX fetch, and
  "instant" searches write to KV only when something new was sent (the free
  plan allows 1,000 writes a day).
- Two looks. **Rich** (default) uses Telegram's rich messages (Bot API 10.1+):
  photo slideshows, tables, fold-out descriptions, maps, "5 minutes ago" that
  updates itself, coloured buttons. **Simple** is plain text and photos, for
  older apps (🎨 button in the main menu). If Telegram refuses a rich message
  the plain one is sent instead, and `/health` shows why (`lastUiError`).
- "Show what's listed now" is one message you page through with ◀️ ▶️ (results
  kept for an hour, so paging doesn't ask OLX again). Up to 3 new listings
  arrive as separate cards, 4 or more as one message.
- If OLX refuses 10 checks in a row (~20 min), `ADMIN_CHAT_ID` gets one
  Telegram alert, and another when it recovers.

Code: [`cloudflare/olx-free-stuff-worker.js`](cloudflare/olx-free-stuff-worker.js)
(entry) and [`cloudflare/lib/`](cloudflare/lib/) (one file per job — see the
header comment of the entry file).

## Deploying

Workers Builds deploys `main` automatically on every push (preview copies are
built for other branches). Merging to `main` therefore updates the live bot.
Rollback: Cloudflare dashboard → `olx-free-stuff-worker` → Deployments →
Rollback.

Cloudflare settings this Worker needs:
- KV binding `OFFERS_KV` (in `wrangler.toml`)
- Secrets `BOT_TOKEN`, `WEBHOOK_SECRET`
- Variable/secret `ADMIN_CHAT_ID` (alerts)
- Cron trigger `*/2 * * * *` (in `wrangler.toml`)

## Endpoints

| Path | Auth | What it does |
|---|---|---|
| `GET /health` | — | liveness + version |
| `POST /webhook` | Telegram secret token | Telegram updates |
| `GET /admin/set-webhook` | `X-Secret` header | register the webhook with Telegram (with the secret token) |
| `GET /admin/webhook-info` | same | Telegram `getWebhookInfo` |
| `POST /admin/alert` | same | send `{ "message": "…" }` to `ADMIN_CHAT_ID` |
| `GET/POST /admin/run-cron` | same | run the subscription check now |
| `GET /admin/olx-get?path=/…` | same | read-only GET of a public www.olx.pl page/API (for debugging; OLX blocks most other cloud machines) |

Security: Telegram signs every update with `WEBHOOK_SECRET` and `/webhook`
refuses unsigned ones. The admin key is accepted only in the `X-Secret`
header, never in the address. Secrets live only in Cloudflare, never in this
repo.

## Tests

```bash
npm test
```

Node 20+, no dependencies. Tests use a saved real OLX response
(`tests/fixtures/olx-offers.json`) and fake Telegram/KV.

## Repository layout

- `cloudflare/` — the live Worker
- `tests/` — `node:test` tests
- `scripts/update-filters.mjs` — refreshes the bundled OLX filter catalog

## License

[MIT](LICENSE)
