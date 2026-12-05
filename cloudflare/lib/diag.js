// /diag (admin chat only): shows, for each of your searches, what OLX returns
// right now and why each of the newest listings would or would not be sent.
// Use it when an alert is late or missing.
import * as st from "./store.js";
import { fetchOffers } from "./olx.js";
import { matchesSearch, junkReason } from "./filter.js";
import { searchTitle, escapeHtml } from "./format.js";

const mins = (iso, now) => (iso ? Math.round((now - Date.parse(iso)) / 60000) : null);
const ago = (m) => (m == null ? "?" : m < 120 ? `${m}m` : `${Math.round(m / 60)}h`);

export async function diagReport(env, chatId, deps) {
  const kv = env.OFFERS_KV;
  const now = deps.now().getTime();
  const searches = await st.getSearches(kv, chatId);
  if (!searches.length) return ["No searches."];
  const out = [];
  for (const s of searches) {
    const r = await fetchOffers(s, { fetchImpl: deps.fetchImpl });
    const head = `🔎 <b>${escapeHtml(searchTitle(s, "en"))}</b> · ${s.delivery} · subscribed ${s.subscribedAt || "-"}`;
    if (!r.ok) { out.push(`${head}\nOLX error ${r.status} ${escapeHtml(r.error || "")}`); continue; }
    const seen = new Set((await st.getSeen(kv, chatId, s.id)).map(Number));
    const sinceMs = Date.parse(s.subscribedAt || s.createdAt);
    let wouldSend = 0;
    const lines = [];
    for (const o of r.offers) {
      let why;
      if (seen.has(o.id)) why = "already sent";
      else if (Date.parse(o.createdAt) < sinceMs) why = "posted before subscribing";
      else if (!matchesSearch(o, s)) why = `filtered (${junkReason(o) || "price/words"})`;
      else { why = "NEW → will send"; wouldSend++; }
      if (lines.length < 8) {
        lines.push(`• ${escapeHtml(o.title.slice(0, 40))} — posted ${ago(mins(o.createdAt, now))} ago, refreshed ${ago(mins(o.refreshedAt, now))} ago${o.promoted ? ", promoted" : ""} — ${why}`);
      } else if (why.startsWith("NEW")) wouldSend += 0;
    }
    out.push(`${head}\nOLX returned ${r.offers.length}; would send now: ${wouldSend}; ids remembered: ${seen.size}\n${lines.join("\n")}`);
  }
  return out;
}
