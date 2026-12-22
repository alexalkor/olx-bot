// Subscription job, run every 2 minutes: check every subscribed search that is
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
import { selectNew, sentIds } from "./filter.js";
import { isDue } from "./schedule.js";
import { send, sendOffer, show, tg } from "./bot.js";
import { escapeHtml, searchTitle, digestView, digestKeyboard } from "./format.js";

export const MAX_OLX_PER_RUN = 30;
export const SUBREQ_BUDGET = 45; // free plan allows 50; keep a margin
export const BATCH_MAX = 10;
export const DIGEST_FROM = 4; // this many new listings come as one message, fewer as separate cards
const PER_MESSAGE = 3; // most calls one message can take (rich look, then simpler ones)
export const HEARTBEAT_MIN = 30;
export const ALERT_AFTER_FAILS = 10; // ~20 minutes of failing runs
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

  // Start with a different person each run, so when a run hits its limits it
  // isn't always the same people at the end of the line who wait.
  const chats = [...byChat];
  const turn = chats.length ? Math.floor(now.getTime() / 120000) % chats.length : 0;

  const cache = new Map(); // OLX URL -> result, shared by identical searches
  let calls = 0, ok = 0, failed = 0, sent = 0, checked = 0, instant = 0, full = false;
  for (const [chatId, ids] of [...chats.slice(turn), ...chats.slice(0, turn)]) {
    if (full) break;
    const searches = await st.getSearches(kv, chatId);
    let lang = null;
    let gone = false; // blocked the bot, or Telegram asks to slow down: skip the rest
    const ran = [];
    for (const s of searches) {
      if (gone) break;
      if (!ids.includes(s.id) || !isDue(s, now)) continue;
      const key = buildOffersUrl(s);
      let r = cache.get(key);
      if (!r) {
        // Need room for this fetch plus at least one listing.
        if (calls >= MAX_OLX_PER_RUN || left() < 1 + PER_MESSAGE) { full = true; break; } // the rest waits for the next run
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
      let done = true;
      if (fresh.length) {
        if (left() < PER_MESSAGE) { full = true; break; } // send them next run instead
        if (!lang) {
          lang = (await st.getLang(kv, chatId)) || "en";
          deps.plain = await st.getPlain(kv, chatId);
        }
        const kicker = t(lang, "batch", escapeHtml(searchTitle(s, lang)), fresh.length);
        const told = []; // listings the person has been told about
        // Telegram took it, or never will: either way don't try this listing again.
        const settled = (res) => {
          if (res.ok) return true;
          gone = res.error_code === 403 || res.error_code === 429 || res.error_code == null || res.error_code >= 500;
          return !gone;
        };
        let res;
        if (fresh.length >= DIGEST_FROM) {
          const batch = fresh.slice(0, BATCH_MAX);
          const more = fresh.length - batch.length;
          res = await show(env, chatId, null,
            digestView(batch, kicker, lang, now, more ? t(lang, "batch_more", more) : ""), digestKeyboard(s, batch, more, lang), deps);
          if (settled(res)) { told.push(...fresh); if (res.ok) sent += batch.length; }
        } else {
          for (const o of fresh) {
            if (left() < PER_MESSAGE) { full = true; break; }
            res = await sendOffer(env, chatId, o, lang, deps, kicker);
            if (!settled(res)) break;
            told.push(o);
            if (res.ok) sent++;
          }
        }
        if (told.length) await st.addSeen(kv, chatId, s.id, sentIds(told));
        if (res && res.error_code === 403) await st.dropSubs(kv, chatId);
        done = told.length === fresh.length;
      }
      // Something left over: stay due, so it comes next run and not tomorrow.
      if (done && s.delivery !== "instant") ran.push(s.id);
    }
    // Save when searches ran, and drop index entries whose search was deleted.
    const live = new Set(searches.map((s) => s.id));
    if (ran.length || ids.some((id) => !live.has(id))) await st.markRun(kv, chatId, ran, now.toISOString());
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
