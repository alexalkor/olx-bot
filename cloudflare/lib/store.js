// Everything the bot remembers, as small JSON values in Workers KV.
//   searches:<chatId>            -> Search[]  (max 10 saved, plus one `temp`: the
//                                   latest typed / not yet filled-in search)
//   seen:<chatId>:<searchId>     -> number[]  (newest 200 OLX ids already sent)
//   res:<chatId>:<searchId>      -> Offer[]   what "show now" found (1-hour TTL)
//   draft:<chatId>               -> { searchId, awaiting, msgId }  (1-hour TTL)
//   plain:<chatId>               -> "1" when the chat picked the simple look
//   ui:error                     -> last rich message Telegram refused (for /health)
//   subs                         -> ["<chatId>:<searchId>", ...] with delivery != off
//   health                       -> { fails, lastOk, lastFail, alerted }
//   cron:last                    -> last cron run summary (for /health)
//   lang:<chatId>                -> "en" | "pl" | ...  (unchanged from v2)

export const MAX_SEARCHES = 10;
export const SEEN_KEEP = 200;
export const WARSAW = { cityId: 17871, regionId: 2, label: "Warszawa" };

function rid() {
  const a = "abcdefghijkmnpqrstuvwxyz23456789";
  let s = "";
  for (let i = 0; i < 8; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

// KV takes one write per second per key: fast tapping on tick lists goes over
// that, so wait and try once more instead of losing the tap.
async function put(kv, key, val) {
  try { await kv.put(key, val); } catch {
    await new Promise((r) => setTimeout(r, 1100));
    await kv.put(key, val);
  }
}

export function newSearch(partial = {}, now = new Date()) {
  return {
    id: rid(),
    name: "",
    categoryId: null,
    categoryName: "",
    query: "",
    location: { ...WARSAW },
    priceFrom: null,
    priceTo: null,
    freeOnly: false,
    realItemsOnly: true,
    excludeWords: [],
    filters: {},
    delivery: "off",
    lastRunAt: null,
    createdAt: now.toISOString(),
    ...partial,
  };
}

export async function getSearches(kv, chatId) {
  return (await kv.get(`searches:${chatId}`, { type: "json" })) || [];
}

// The searches a person actually keeps (without the temporary one).
export const savedOnly = (list) => list.filter((s) => !s.temp);

export async function getSubs(kv) {
  return (await kv.get("subs", { type: "json" })) || [];
}

export async function saveSearches(kv, chatId, list) {
  if (savedOnly(list).length > MAX_SEARCHES) throw new Error("limit");
  await put(kv, `searches:${chatId}`, JSON.stringify(list));
  const subs = await getSubs(kv);
  const mine = new Set(list.filter((s) => s.delivery && s.delivery !== "off").map((s) => `${chatId}:${s.id}`));
  const next = subs.filter((k) => !k.startsWith(`${chatId}:`) || mine.has(k));
  for (const k of mine) if (!next.includes(k)) next.push(k);
  if (next.length !== subs.length || next.some((k, i) => k !== subs[i])) {
    await kv.put("subs", JSON.stringify(next));
  }
}

export async function getSearch(kv, chatId, searchId) {
  return (await getSearches(kv, chatId)).find((s) => s.id === searchId) || null;
}

const CRITERIA = ["categoryId", "query", "location", "priceFrom", "priceTo", "freeOnly", "realItemsOnly", "excludeWords", "filters"];
const criteria = (s) => JSON.stringify(CRITERIA.map((k) => s[k] ?? null));

// Apply fn(search) to one saved search and persist. Returns the updated search.
// Changing a temporary search keeps it (if there is room). Changing what an
// active alert looks for restarts it from now; otherwise everything posted
// since the original subscription would arrive as "new".
export async function updateSearch(kv, chatId, searchId, fn, now = new Date()) {
  const list = await getSearches(kv, chatId);
  const i = list.findIndex((s) => s.id === searchId);
  if (i < 0) return null;
  const updated = fn({ ...list[i] }) || list[i];
  if (updated.temp && savedOnly(list).length < MAX_SEARCHES) delete updated.temp;
  if (updated.delivery !== "off" && list[i].delivery !== "off" && criteria(updated) !== criteria(list[i])) {
    updated.subscribedAt = now.toISOString();
  }
  list[i] = updated;
  await saveSearches(kv, chatId, list);
  return updated;
}

export async function addSearch(kv, chatId, search) {
  const list = await getSearches(kv, chatId);
  list.push(search);
  await saveSearches(kv, chatId, list); // throws "limit"
  return search;
}

// Keep one temporary search per chat; a new one replaces it.
export async function putTemp(kv, chatId, search) {
  const s = { ...search, temp: true };
  await saveSearches(kv, chatId, [...savedOnly(await getSearches(kv, chatId)), s]);
  return s;
}

// Cron only: note when searches ran. Reads the list again first, so an edit
// made while the run was sending is not overwritten.
export async function markRun(kv, chatId, ids, at) {
  const list = await getSearches(kv, chatId);
  for (const s of list) if (ids.includes(s.id)) s.lastRunAt = at;
  await saveSearches(kv, chatId, list);
}

// The person blocked the bot: stop checking for them. Their searches stay, and
// /start puts the alerts back (reindex).
export async function dropSubs(kv, chatId) {
  const subs = await getSubs(kv);
  const next = subs.filter((k) => !k.startsWith(`${chatId}:`));
  if (next.length !== subs.length) await kv.put("subs", JSON.stringify(next));
}
export async function reindex(kv, chatId) {
  const active = (await getSearches(kv, chatId)).filter((s) => s.delivery !== "off");
  const subs = await getSubs(kv);
  const missing = active.map((s) => `${chatId}:${s.id}`).filter((k) => !subs.includes(k));
  if (missing.length) await kv.put("subs", JSON.stringify([...subs, ...missing]));
}

export async function getResults(kv, chatId, searchId) {
  return kv.get(`res:${chatId}:${searchId}`, { type: "json" });
}
export async function setResults(kv, chatId, searchId, offers) {
  await kv.put(`res:${chatId}:${searchId}`, JSON.stringify(offers), { expirationTtl: 3600 });
}

export async function getPlain(kv, chatId) {
  return (await kv.get(`plain:${chatId}`)) === "1";
}
export async function setPlain(kv, chatId, on) {
  if (on) await kv.put(`plain:${chatId}`, "1"); else await kv.delete(`plain:${chatId}`);
}

// Written only when the message changes, so a repeating refusal costs one write.
export async function noteUiError(kv, description, at) {
  const last = await kv.get("ui:error", { type: "json" });
  if (last && last.description === description) return;
  await kv.put("ui:error", JSON.stringify({ at, description }));
}

export async function deleteSearch(kv, chatId, searchId) {
  const list = (await getSearches(kv, chatId)).filter((s) => s.id !== searchId);
  await saveSearches(kv, chatId, list);
  await kv.delete(`seen:${chatId}:${searchId}`);
}

export async function deleteAllSearches(kv, chatId) {
  const list = await getSearches(kv, chatId);
  await saveSearches(kv, chatId, []);
  for (const s of list) await kv.delete(`seen:${chatId}:${s.id}`);
}

export async function getSeen(kv, chatId, searchId) {
  return (await kv.get(`seen:${chatId}:${searchId}`, { type: "json" })) || [];
}

export async function addSeen(kv, chatId, searchId, ids) {
  if (!ids.length) return;
  const prev = await getSeen(kv, chatId, searchId);
  const merged = [];
  const s = new Set();
  for (const id of [...ids.map(Number), ...prev]) if (!s.has(id)) { s.add(id); merged.push(id); }
  await kv.put(`seen:${chatId}:${searchId}`, JSON.stringify(merged.slice(0, SEEN_KEEP)));
}

export async function getDraft(kv, chatId) {
  return kv.get(`draft:${chatId}`, { type: "json" });
}
export async function setDraft(kv, chatId, draft) {
  await kv.put(`draft:${chatId}`, JSON.stringify(draft), { expirationTtl: 3600 });
}
export async function clearDraft(kv, chatId) {
  if (await kv.get(`draft:${chatId}`)) await kv.delete(`draft:${chatId}`);
}

export async function getHealth(kv) {
  return (await kv.get("health", { type: "json" })) || { fails: 0, lastOk: null, lastFail: null, alerted: false };
}
export async function setHealth(kv, h) {
  await kv.put("health", JSON.stringify(h));
}

// Last cron run summary, shown on /health (written at most every 30 min).
export async function getHeartbeat(kv) {
  return kv.get("cron:last", { type: "json" });
}
export async function setHeartbeat(kv, h) {
  await kv.put("cron:last", JSON.stringify(h));
}

export async function getLang(kv, chatId) {
  return (await kv.get(`lang:${chatId}`)) || null;
}
