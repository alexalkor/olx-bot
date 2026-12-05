// Subscription job, run every 3 minutes: check every subscribed search that is
// due ("instant" = every run, hourly / 3h / daily when their time comes) and
// send what's new.
//
// Free-plan budget (Cloudflare limits, checked 2026-12-04):
//  - 50 outside fetches per run (OLX + Telegram together) -> SUBREQ_BUDGET;
//    identical searches from different people share one OLX fetch per run.
//  - 1,000 KV writes per day -> "instant" searches never save lastRunAt; a
//    run only writes when something new was sent (seen ids) or an
//    hourly/3h/daily search ran.
import { t, I18N } from "./i18n.js";
import * as st from "./store.js";
import { fetchOffers, buildOffersUrl } from "./olx.js";
import { selectNew } from "./filter.js";
import { isDue } from "./schedule.js";
import { send, sendOffer, tg } from "./bot.js";
import { escapeHtml, searchTitle, menuRowKeyboard } from "./format.js";

export const MAX_OLX_PER_RUN = 30;
export const SUBREQ_BUDGET = 45; // free plan allows 50; keep a margin
export const BATCH_MAX = 10;
export const HEARTBEAT_MIN = 30;
export const ALERT_AFTER_FAILS = 10; // ~30 minutes of failing runs
export const COMMANDS_VERSION = "v3.1";

async function ensureCommands(env, deps) {
  const kv = env.OFFERS_KV;
  if (await kv.get(`cmds:${COMMANDS_VERSION}`)) return;
  const list = (lang) => ["start", "searches", "new", "language", "help"].map((c) => ({ command: c, description: t(lang, `cmd_${c}`) }));
  let ok = (await tg(env, "setMyCommands", { commands: list("en") }, deps)).ok;
  for (const lang of Object.keys(I18N)) {
    if (lang === "en") continue;
    const r = await tg(env, "setMyCommands", { commands: list(lang), language_code: lang }, deps);
    ok = ok && r.ok;
  }
  // Blue "Menu" button next to the message box = the command list (/start first).
  ok = ok && (await tg(env, "setChatMenuButton", { menu_button: { type: "commands" } }, deps)).ok;
  if (ok) await kv.put(`cmds:${COMMANDS_VERSION}`, "1");
}

export async function runCron(env, deps0) {
  const kv = env.OFFERS_KV;
  // Count every outside fetch (OLX and Telegram) against the per-run budget.
  let used = 0;
  const deps = { ...deps0, fetchImpl: (...a) => { used++; return deps0.fetchImpl(...a); } };
  const left = () => SUBREQ_BUDGET - used;
  const now = deps.now();
  await ensureCommands(env, deps).catch((e) => console.error("setMyCommands", e));

  const subs = await st.getSubs(kv);
  const byChat = new Map();
  for (const key of subs) {
    const [chatId, searchId] = key.split(":");
    if (!byChat.has(chatId)) byChat.set(chatId, []);
    byChat.get(chatId).push(searchId);
  }

  const cache = new Map(); // OLX URL -> result, shared by identical searches
  let calls = 0, ok = 0, failed = 0, sent = 0, checked = 0, instant = 0, full = false;
  for (const [chatId, ids] of byChat) {
    if (full) break;
    const searches = await st.getSearches(kv, chatId);
    let lang = null;
    let changed = false;
    for (const s of searches) {
      if (!ids.includes(s.id) || !isDue(s, now)) continue;
      const key = buildOffersUrl(s);
      let r = cache.get(key);
      if (!r) {
        // Need room for this fetch plus at least a header and one listing.
        if (calls >= MAX_OLX_PER_RUN || left() < 3) { full = true; break; } // the rest waits for the next run
        calls++;
        r = await fetchOffers(s, { fetchImpl: deps.fetchImpl });
        cache.set(key, r);
        if (r.ok) ok++; else { failed++; console.error("cron OLX fail", r.status, r.error); }
      }
      if (!r.ok) continue;
      checked++;
      if (s.delivery === "instant") instant++;
      const seen = await st.getSeen(kv, chatId, s.id);
      const fresh = selectNew(r.offers, seen, s, { since: s.subscribedAt || s.createdAt });
      if (fresh.length) {
        if (left() < 2) { full = true; break; } // send them next run instead
        if (!lang) lang = (await st.getLang(kv, chatId)) || "en";
        await send(env, chatId, t(lang, "batch", escapeHtml(searchTitle(s, lang)), fresh.length), deps, { reply_markup: menuRowKeyboard() });
        const room = Math.min(BATCH_MAX, left() - (fresh.length > BATCH_MAX ? 1 : 0));
        const batch = fresh.slice(0, Math.max(room, 1));
        for (const o of batch) { await sendOffer(env, chatId, o, lang, deps); sent++; }
        if (batch.length === BATCH_MAX && fresh.length > BATCH_MAX) {
          await send(env, chatId, t(lang, "batch_more", fresh.length - BATCH_MAX), deps, {
            reply_markup: { inline_keyboard: [[{ text: t(lang, "b_show"), callback_data: `s:${s.id}:show` }]] },
          });
          await st.addSeen(kv, chatId, s.id, fresh.map((o) => o.id));
        } else {
          // Out of budget mid-batch: only mark what was sent; the rest comes next run.
          await st.addSeen(kv, chatId, s.id, batch.map((o) => o.id));
        }
      }
      if (s.delivery !== "instant") { s.lastRunAt = now.toISOString(); changed = true; }
    }
    // Save lastRunAt, and drop index entries whose search was deleted.
    const live = new Set(searches.map((s) => s.id));
    if (changed) await st.saveSearches(kv, chatId, searches);
    else if (ids.some((id) => !live.has(id))) await st.saveSearches(kv, chatId, searches);
  }

  // OLX health: alert the admin once after repeated failures, and once on recovery.
  // Writes only when something changes, so a long outage doesn't eat KV writes.
  if (calls > 0) {
    const h = await st.getHealth(kv);
    if (ok > 0) {
      if (h.alerted && env.ADMIN_CHAT_ID) await send(env, env.ADMIN_CHAT_ID, t("en", "recovered"), deps);
      if (h.fails || h.alerted || !h.lastOk || now - Date.parse(h.lastOk) > 6 * 3600e3) {
        await st.setHealth(kv, { fails: 0, lastOk: now.toISOString(), lastFail: h.lastFail, alerted: false });
      }
    } else if (!h.alerted) {
      const fails = (h.fails || 0) + 1;
      let alerted = false;
      if (fails >= ALERT_AFTER_FAILS && env.ADMIN_CHAT_ID) {
        await send(env, env.ADMIN_CHAT_ID, `⚠️ OLX search bot: OLX has refused the last ${fails} checks (since ${h.lastOk || "unknown"}). Subscriptions are paused until it answers again.`, deps);
        alerted = true;
      }
      await st.setHealth(kv, { ...h, fails, lastFail: now.toISOString(), alerted });
    }
  }
  const result = { checked, instant, olxCalls: calls, ok, failed, sent, subrequests: used };
  // Heartbeat for /health, at most every 30 minutes (≤48 KV writes a day).
  const last = await st.getHeartbeat(kv);
  if (!last || now - Date.parse(last.at) >= HEARTBEAT_MIN * 60000) {
    await st.setHeartbeat(kv, { at: now.toISOString(), ...result });
  }
  return result;
}
