// Telegram update handling: commands, menu buttons, text answers, "show now".
import { t, I18N, LANG_NAMES } from "./i18n.js";
import * as st from "./store.js";
import * as f from "./format.js";
import * as fl from "./filters.js";
import { fetchOffers, lookupCities } from "./olx.js";
import { selectNew, FREE_STUFF_EXCLUDES } from "./filter.js";
import { getCategoryLevel, getDistricts, FREE_CATEGORY_ID } from "./catalog.js";
import { diagReport } from "./diag.js";
import { categoryFilters, pruneFilters, filterName } from "./filters.js";
import { parsePrice, parseQuick } from "./parse.js";

export const SHOW_MAX = 20;
const SHOW_MAX_AGE_DAYS = 30;

const defaultDeps = () => ({ fetchImpl: (...a) => fetch(...a), now: () => new Date() });

export async function tg(env, method, body, deps) {
  try {
    const r = await deps.fetchImpl(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return await r.json();
  } catch (e) {
    return { ok: false, description: String(e) };
  }
}

export function send(env, chatId, text, deps, extra = {}) {
  return tg(env, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra }, deps);
}

// 🎉 played over the message (private chats only).
export const PARTY = "5046509860389126442";

// Telegram's answer can't be improved by sending the same thing differently.
export const isFinal = (r) => !!r && (r.ok || /not modified/i.test(r.description || "") || r.error_code === 429 || r.error_code === 403);
const cantEdit = (r) => /to edit|be edited|message_id_invalid/i.test((r && r.description) || "");

// Telegram counts 4096 visible characters. Drop whole lines: cutting HTML
// anywhere else could split a tag and get the message refused.
function fit(html) {
  const lines = html.split("\n");
  while (lines.length > 1 && lines.join("\n").replace(/<[^>]+>/g, "").length > 4096) lines.pop();
  return lines.join("\n");
}

// Show a screen (see "view" in format.js): change message `msgId` when
// possible, otherwise send a new one. Rich look first; if Telegram refuses it,
// the plain version of the same screen, so nobody is left without an answer.
export async function show(env, chatId, msgId, view, keyboard, deps, { effect } = {}) {
  const v = typeof view === "string" ? { text: view } : view;
  const base = { chat_id: chatId, ...(keyboard ? { reply_markup: keyboard } : {}) };
  const plain = {
    text: fit(v.text), parse_mode: "HTML",
    link_preview_options: v.photo ? { url: v.photo, prefer_large_media: true, show_above_text: true } : { is_disabled: true },
  };
  const rich = v.rich && !deps.plain ? { rich_message: { html: v.rich, skip_entity_detection: true } } : null;
  let target = msgId;
  let r;
  for (const body of rich ? [rich, plain] : [plain]) {
    if (target) {
      r = await tg(env, "editMessageText", { ...base, message_id: target, ...body }, deps);
      if (isFinal(r)) return r;
      if (cantEdit(r)) target = null;
    }
    if (!target) {
      const fx = effect && Number(chatId) > 0 ? { message_effect_id: effect } : {};
      const method = body === rich ? "sendRichMessage" : "sendMessage";
      r = await tg(env, method, { ...base, ...body, ...fx }, deps);
      if (!r.ok && effect && /effect/i.test(r.description || "")) r = await tg(env, method, { ...base, ...body }, deps);
      if (isFinal(r)) return r;
    }
    if (body === rich) {
      console.error("rich message refused:", r && r.description);
      await st.noteUiError(env.OFFERS_KV, String((r && r.description) || "no answer").slice(0, 200), deps.now().toISOString());
    }
  }
  return target ? tg(env, "sendMessage", { ...base, ...plain }, deps) : r;
}

// Animated "Searching OLX…" bubble; it turns into the answer when that is sent.
async function thinking(env, chatId, text, deps) {
  if (Number(chatId) > 0) await tg(env, "sendMessageDraft", { chat_id: chatId, draft_id: 1 + Math.floor(Math.random() * 2 ** 30), text }, deps);
}

// A new listing on its own (alerts). At most 3 calls: rich, photo, text.
export async function sendOffer(env, chatId, offer, lang, deps, kicker = "") {
  const view = f.offerView(offer, lang, deps.now(), kicker);
  const reply_markup = f.offerKeyboard(offer, lang);
  if (!deps.plain) {
    const r = await tg(env, "sendRichMessage", { chat_id: chatId, rich_message: { html: view.rich, skip_entity_detection: true }, reply_markup }, deps);
    if (isFinal(r)) return r;
    await st.noteUiError(env.OFFERS_KV, String(r.description || "no answer").slice(0, 200), deps.now().toISOString());
  }
  if (offer.photo) {
    const r = await tg(env, "sendPhoto", { chat_id: chatId, photo: offer.photo, caption: view.text, parse_mode: "HTML", reply_markup }, deps);
    if (isFinal(r)) return r;
  }
  return send(env, chatId, view.text, deps, { reply_markup });
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

async function showMain(env, chatId, lang, deps, msgId) {
  const list = st.savedOnly(await st.getSearches(env.OFFERS_KV, chatId));
  return show(env, chatId, msgId, f.mainView(list, lang), f.mainMenu(lang, list.length, deps.plain), deps);
}

async function showList(env, chatId, lang, deps, msgId) {
  const list = st.savedOnly(await st.getSearches(env.OFFERS_KV, chatId));
  return show(env, chatId, msgId, f.listView(list, lang), f.listKeyboard(list, lang), deps);
}

async function showSearch(env, chatId, search, lang, deps, msgId) {
  return show(env, chatId, msgId, f.searchView(search, lang, { note: isBlank(search) ? t(lang, "tip") : "" }), f.searchKeyboard(search, lang), deps);
}
const isBlank = (s) => s.temp && !s.query && !s.categoryId && !s.freeOnly && s.priceFrom == null && s.priceTo == null;

async function showLocation(env, chatId, search, lang, deps, msgId) {
  const loc = search.location || {};
  const districts = loc.cityId ? await getDistricts(env.OFFERS_KV, loc.cityId, deps.fetchImpl) : [];
  return show(env, chatId, msgId, t(lang, "pick_dist", f.escapeHtml(loc.label || "Polska")), f.locationKeyboard(search, districts, lang), deps);
}

// The chosen category: its children (go deeper) or, for a leaf, its siblings.
async function showCategory(env, chatId, s, lang, deps, msgId, page) {
  const kv = env.OFFERS_KV;
  if (!s.categoryId) return handleSearchAction(env, chatId, msgId, s.id, "cp", "0", lang, deps);
  const level = await getCategoryLevel(kv, s.categoryId, deps.fetchImpl);
  if (!level) return olxDown(env, chatId, lang, deps);
  const list = level.children.length ? level : (await getCategoryLevel(kv, level.parentId, deps.fetchImpl)) || { ...level, children: [] };
  const lines = [`📂 <b>${f.escapeHtml(level.path || s.categoryName)}</b>`];
  for (const [k, v] of fl.filtersSummary(s, lang)) lines.push(`   ${f.escapeHtml(`${k}: ${v}`)}`);
  lines.push("", t(lang, "cat_hint"));
  return show(env, chatId, msgId, lines.join("\n"), f.currentCategoryKeyboard(s, list, page, lang), deps);
}

async function showFilters(env, chatId, s, lang, deps, msgId) {
  const list = categoryFilters(s.categoryId);
  const head = `⚙️ <b>${f.escapeHtml(s.categoryName || t(lang, "l_any_cat"))}</b>\n\n`;
  const hint = list.length ? "pick_filter" : s.categoryId ? "no_filters" : "need_cat";
  return show(env, chatId, msgId, head + t(lang, hint), f.filtersKeyboard(s, list, lang), deps);
}

// A button press gets a pop-up; a typed search gets a message.
async function olxDown(env, chatId, lang, deps) {
  if (!deps.answer) return send(env, chatId, t(lang, "olx_down"), deps);
  deps.answer.text = t(lang, "olx_down");
  deps.answer.show_alert = true;
  return null;
}

async function createSearch(env, chatId, lang, deps, partial, msgId) {
  const kv = env.OFFERS_KV;
  const list = st.savedOnly(await st.getSearches(kv, chatId));
  if (list.length >= st.MAX_SEARCHES) {
    return show(env, chatId, msgId, t(lang, "limit"), f.listKeyboard(list, lang), deps);
  }
  // An empty new search is temporary until something is set in it, so opening
  // "New search" and leaving doesn't fill the list with blanks.
  const s = st.newSearch(partial, deps.now());
  if (Object.keys(partial).length) await st.addSearch(kv, chatId, s); else await st.putTemp(kv, chatId, s);
  return showSearch(env, chatId, s, lang, deps, msgId);
}

// The ready-made search: open the one they already have rather than add a copy.
async function openFree(env, chatId, lang, deps, msgId) {
  const has = (await st.getSearches(env.OFFERS_KV, chatId)).find((s) => s.categoryId === FREE_CATEGORY_ID && s.freeOnly);
  return has ? showSearch(env, chatId, has, lang, deps, msgId) : createSearch(env, chatId, lang, deps, readyFree(lang), msgId);
}

function readyFree(lang) {
  return {
    name: t(lang, "free_name"),
    categoryId: FREE_CATEGORY_ID,
    categoryName: "Oddam za darmo",
    freeOnly: true,
    realItemsOnly: true,
    excludeWords: [...FREE_STUFF_EXCLUDES],
  };
}

// What OLX lists right now for a search: -> [offers] newest first, or null when OLX refuses.
async function findNow(search, deps, max) {
  const r = await fetchOffers(search, { fetchImpl: deps.fetchImpl });
  if (!r.ok) { console.error("OLX fetch failed", r.status, r.error); return null; }
  const since = new Date(deps.now().getTime() - SHOW_MAX_AGE_DAYS * 86400000).toISOString();
  return selectNew(r.offers, [], search, { since }).slice(0, max);
}

// Alerts were just turned on: confirm, with the latest few matches as an example.
export const PREVIEW_N = 3;
async function confirmAlerts(env, chatId, search, lang, deps, preview) {
  const done = t(lang, "subscribed", f.deliveryLabel(search.delivery, lang));
  const list = preview ? await findNow(search, deps, PREVIEW_N) : null;
  if (!list || !list.length) {
    return show(env, chatId, null, list ? `${done}\n\n${t(lang, "preview_none")}` : done, null, deps, { effect: PARTY });
  }
  return show(env, chatId, null, f.digestView(list, `${done}\n${t(lang, "preview", list.length)}`, lang, deps.now()), f.digestKeyboard(search, list, 0, lang), deps, { effect: PARTY });
}

// "Show what's listed now": search OLX, keep the results for an hour, open the first.
export async function runShowNow(env, chatId, search, lang, deps, msgId) {
  const list = await findNow(search, deps, SHOW_MAX);
  if (!list) return olxDown(env, chatId, lang, deps);
  await st.setResults(env.OFFERS_KV, chatId, search.id, list);
  return showResult(env, chatId, search, list, 0, lang, deps, msgId);
}

async function showResult(env, chatId, search, list, i, lang, deps, msgId) {
  if (!list.length) return show(env, chatId, msgId, f.searchView(search, lang, { note: t(lang, "nothing") }), f.searchKeyboard(search, lang), deps);
  const at = Math.min(Math.max(0, i), list.length - 1);
  return show(env, chatId, msgId, f.offerView(list[at], lang, deps.now()), f.resultKeyboard(search, list[at], at, list.length, lang), deps);
}

// Anything typed without a pending question is a search.
async function quickSearch(env, chatId, text, lang, deps) {
  const q = parseQuick(text);
  if (!q.query && !q.freeOnly && q.priceFrom == null && q.priceTo == null) return showMain(env, chatId, lang, deps);
  const [s] = await Promise.all([
    st.putTemp(env.OFFERS_KV, chatId, st.newSearch(q, deps.now())),
    thinking(env, chatId, t(lang, "searching"), deps),
  ]);
  return runShowNow(env, chatId, s, lang, deps);
}

// ---------------------------------------------------------------------------
// Text answers to a prompt ("send the keywords", "send the price", ...)
// ---------------------------------------------------------------------------

async function handleInput(env, chatId, draft, text, lang, deps) {
  const kv = env.OFFERS_KV;
  const search = await st.getSearch(kv, chatId, draft.searchId);
  if (!search) { await st.clearDraft(kv, chatId); return showMain(env, chatId, lang, deps); }
  const clear = text.trim() === "-";
  const msgId = draft.msgId;
  const save = (fn) => st.updateSearch(kv, chatId, search.id, fn, deps.now());
  // Not understood: say so in the question itself and keep waiting.
  const retry = (key) => show(env, chatId, msgId, `${t(lang, key)}\n\n${promptText(search, draft, lang)}`, f.promptKeyboard(search, draft.awaiting, lang), deps);
  let patch = null;

  if (draft.awaiting === "kw") patch = { query: clear ? "" : text.trim().slice(0, 100) };
  else if (draft.awaiting === "ren") patch = { name: clear ? "" : text.trim().slice(0, 60) };
  else if (draft.awaiting === "excl") {
    patch = { excludeWords: clear ? [] : text.split(/[,;\n]/).map((w) => w.trim()).filter(Boolean).slice(0, 40).map((w) => w.slice(0, 40)) };
  } else if (draft.awaiting === "price") {
    const p = parsePrice(text);
    if (!p) return retry("bad_price");
    patch = { priceFrom: p.from, priceTo: p.to, freeOnly: false };
  } else if (draft.awaiting === "rng") {
    const flt = categoryFilters(search.categoryId)[draft.fi];
    if (!flt) { await st.clearDraft(kv, chatId); return showSearch(env, chatId, search, lang, deps, msgId); }
    const p = parsePrice(text);
    if (!p) return retry("bad_range");
    const updated = await save((s) => {
      const filters = { ...(s.filters || {}) };
      if (p.from == null && p.to == null) delete filters[flt.key];
      else filters[flt.key] = p;
      return { ...s, filters };
    });
    await st.clearDraft(kv, chatId);
    return showFilters(env, chatId, updated, lang, deps, msgId);
  } else if (draft.awaiting === "city") {
    const places = await lookupCities(text.trim().slice(0, 60), deps.fetchImpl);
    if (!places) return retry("olx_down");
    if (!places.length) return retry("city_nf");
    if (places.length > 1) {
      await st.setDraft(kv, chatId, { ...draft, awaiting: "city", places });
      return show(env, chatId, msgId, t(lang, "pick_place"), f.placesKeyboard(search, places, lang), deps);
    }
    const updated = await save(atPlace(places[0]));
    await st.clearDraft(kv, chatId);
    return showLocation(env, chatId, updated, lang, deps, msgId);
  }
  if (!patch) { await st.clearDraft(kv, chatId); return showMain(env, chatId, lang, deps); }
  const updated = await save((s) => ({ ...s, ...patch }));
  await st.clearDraft(kv, chatId);
  return showSearch(env, chatId, updated, lang, deps, msgId);
}

const atPlace = ({ cityId, regionId, label }) => (s) => ({ ...s, location: { cityId, regionId, label, districtIds: [], districtNames: [] } });

const PROMPTS = { kw: "ask_kw", price: "ask_price", excl: "ask_excl", ren: "ask_rename", city: "ask_city" };

function promptText(s, draft, lang) {
  if (draft.awaiting !== "rng") return t(lang, PROMPTS[draft.awaiting]);
  const flt = categoryFilters(s.categoryId)[draft.fi];
  return t(lang, "ask_range", f.escapeHtml(filterName(flt, lang)), flt.unit || "");
}

// Ask for a typed answer in the menu message itself; the answer then turns it
// back into the menu, so the chat doesn't fill up with questions.
async function ask(env, chatId, msgId, s, draft, lang, deps) {
  await st.setDraft(env.OFFERS_KV, chatId, { searchId: s.id, msgId, ...draft });
  deps.answer.asked = true;
  return show(env, chatId, msgId, promptText(s, draft, lang), f.promptKeyboard(s, draft.awaiting, lang), deps);
}

// ---------------------------------------------------------------------------
// Buttons on a saved search: s:<searchId>:<action>[:<arg>]
// ---------------------------------------------------------------------------

async function handleSearchAction(env, chatId, msgId, searchId, action, arg, lang, deps) {
  const kv = env.OFFERS_KV;
  let s = await st.getSearch(kv, chatId, searchId);
  if (!s) return showList(env, chatId, lang, deps, msgId);
  const upd = async (fn) => (s = (await st.updateSearch(kv, chatId, s.id, fn, deps.now())) || s);
  const results = async () => (await st.getResults(kv, chatId, s.id)) || (await findNow(s, deps, SHOW_MAX));

  switch (action) {
    case "open":
      return showSearch(env, chatId, s, lang, deps, msgId);
    case "show": // from an alert (show:new) the alert stays and the results come below it
      return runShowNow(env, chatId, s, lang, deps, arg === "new" ? null : msgId);
    case "res": case "more": {
      const list = await results();
      return list ? showResult(env, chatId, s, list, Number(arg) || 0, lang, deps, msgId) : olxDown(env, chatId, lang, deps);
    }
    case "lst": {
      const list = await results();
      if (!list) return olxDown(env, chatId, lang, deps);
      if (!list.length) return showResult(env, chatId, s, list, 0, lang, deps, msgId);
      return show(env, chatId, msgId, f.resultsListView(s, list, lang, deps.now()), f.resultsListKeyboard(s, list.length, lang), deps);
    }
    case "save": {
      await upd((x) => x);
      deps.answer.text = t(lang, s.temp ? "limit" : "saved");
      const list = await results();
      return s.temp || !list ? null : showResult(env, chatId, s, list, Number(arg) || 0, lang, deps, msgId);
    }
    case "cat":
      return showCategory(env, chatId, s, lang, deps, msgId, arg == null ? undefined : Number(arg) || 0);
    case "cp": {
      const [catId, page] = String(arg || "0").split(".").map(Number);
      const level = await getCategoryLevel(kv, catId || 0, deps.fetchImpl);
      if (!level) {
        if (catId) return handleSearchAction(env, chatId, msgId, searchId, "cp", "0", lang, deps);
        return olxDown(env, chatId, lang, deps);
      }
      // A leaf category (no subcategories): pick it straight away.
      if (level.id && !level.children.length) {
        return handleSearchAction(env, chatId, msgId, searchId, "cs", String(level.id), lang, deps);
      }
      const head = level.path ? `\n📂 <b>${f.escapeHtml(level.path)}</b>` : "";
      return show(env, chatId, msgId, t(lang, "pick_cat") + head, f.categoryKeyboard(s, level, page, lang), deps);
    }
    case "cs": {
      const id = Number(arg) || null;
      let name = "";
      if (id) {
        const level = await getCategoryLevel(kv, id, deps.fetchImpl);
        name = (level && level.path) || "";
      }
      await upd((x) => ({ ...x, categoryId: id, categoryName: name, filters: pruneFilters(x.filters, id) }));
      return id ? showCategory(env, chatId, s, lang, deps, msgId) : showSearch(env, chatId, s, lang, deps, msgId);
    }
    case "cx":
      await upd((x) => ({ ...x, categoryId: null, categoryName: "", filters: {} }));
      return handleSearchAction(env, chatId, msgId, searchId, "cp", "0", lang, deps);
    case "up": {
      const level = s.categoryId ? await getCategoryLevel(kv, s.categoryId, deps.fetchImpl) : null;
      if (!level || !level.parentId) return handleSearchAction(env, chatId, msgId, searchId, "cx", "", lang, deps);
      return handleSearchAction(env, chatId, msgId, searchId, "cs", String(level.parentId), lang, deps);
    }
    case "flt":
      return showFilters(env, chatId, s, lang, deps, msgId);
    case "fk": case "fv": case "fa": case "fb": {
      const [i, page] = String(arg || "").split(/[:.]/).map(Number);
      const flt = categoryFilters(s.categoryId)[i];
      if (!flt) return showFilters(env, chatId, s, lang, deps, msgId);
      const setKey = (fn) => upd((x) => {
        const filters = { ...(x.filters || {}) };
        const v = fn(filters[flt.key]);
        if (v == null || (Array.isArray(v) && !v.length)) delete filters[flt.key]; else filters[flt.key] = v;
        return { ...x, filters };
      });
      if (action === "fb") { await setKey((v) => (v === true ? null : true)); return showFilters(env, chatId, s, lang, deps, msgId); }
      if (action === "fa") { await setKey(() => null); return showFilters(env, chatId, s, lang, deps, msgId); }
      if (flt.kind === "range") {
        return ask(env, chatId, msgId, s, { awaiting: "rng", fi: i }, lang, deps);
      }
      let pg = Number.isInteger(page) && page >= 0 ? page : 0;
      if (action === "fv") {
        const val = (flt.values[page] || [])[0];
        if (val != null) await setKey((cur) => {
          const set = new Set(Array.isArray(cur) ? cur : []);
          if (set.has(val)) set.delete(val); else set.add(val);
          return [...set];
        });
        pg = Math.floor((page || 0) / f.VALUES_PAGE);
      }
      const text = `<b>${f.escapeHtml(filterName(flt, lang))}</b>\n${t(lang, "pick_values")}`;
      return show(env, chatId, msgId, text, f.filterValuesKeyboard(s, i, flt, pg, lang), deps);
    }
    case "fc":
      await upd((x) => ({ ...x, filters: {} }));
      return showFilters(env, chatId, s, lang, deps, msgId);
    case "xtra":
      return show(env, chatId, msgId, f.searchView(s, lang, { ask: t(lang, "xtra_title") }), f.extraKeyboard(s, lang), deps);
    case "loc":
      return showLocation(env, chatId, s, lang, deps, msgId);
    case "di": {
      const id = Number(arg);
      const districts = await getDistricts(kv, s.location.cityId, deps.fetchImpl);
      await upd((x) => {
        const cur = new Set(x.location.districtIds || []);
        if (cur.has(id)) cur.delete(id); else cur.add(id);
        const ids = [...cur];
        const names = ids.map((d) => (districts.find((z) => z.id === d) || {}).name).filter(Boolean);
        return { ...x, location: { ...x.location, districtIds: ids, districtNames: names } };
      });
      return showLocation(env, chatId, s, lang, deps, msgId);
    }
    case "da":
      await upd((x) => ({ ...x, location: { ...x.location, districtIds: [], districtNames: [] } }));
      return showLocation(env, chatId, s, lang, deps, msgId);
    case "pl":
      await upd((x) => ({ ...x, location: { label: "Polska", districtIds: [], districtNames: [] } }));
      return showLocation(env, chatId, s, lang, deps, msgId);
    case "waw":
      await upd(atPlace(st.WARSAW));
      return showLocation(env, chatId, s, lang, deps, msgId);
    case "ct": { // one of several places with the same name
      const place = deps.draft && deps.draft.places && deps.draft.places[Number(arg)];
      if (place) await upd(atPlace(place));
      return showLocation(env, chatId, s, lang, deps, msgId);
    }
    case "pr": { // a ready price
      const p = arg === "free" ? { from: null, to: null } : parsePrice(arg);
      if (p) await upd((x) => ({ ...x, priceFrom: p.from, priceTo: p.to, freeOnly: arg === "free" }));
      return showSearch(env, chatId, s, lang, deps, msgId);
    }
    case "free":
      await upd((x) => ({ ...x, freeOnly: !x.freeOnly }));
      return handleSearchAction(env, chatId, msgId, searchId, "xtra", "", lang, deps);
    case "real":
      await upd((x) => ({ ...x, realItemsOnly: !x.realItemsOnly }));
      return handleSearchAction(env, chatId, msgId, searchId, "xtra", "", lang, deps);
    case "deliv":
      return show(env, chatId, msgId, f.searchView(s, lang, { ask: t(lang, "pick_deliv") }), f.deliveryKeyboard(s, lang), deps);
    case "dv": {
      const v = ["off", "instant", "1h", "3h", "daily"].includes(arg) ? arg : "off";
      const nowIso = deps.now().toISOString();
      const before = s.delivery;
      if (s.temp && v !== "off" && st.savedOnly(await st.getSearches(kv, chatId)).length >= st.MAX_SEARCHES) {
        Object.assign(deps.answer, { text: t(lang, "limit"), show_alert: true });
        return showList(env, chatId, lang, deps, msgId);
      }
      await upd((x) => ({
        ...x,
        delivery: v,
        // Only listings posted after subscribing count as "new".
        subscribedAt: v !== "off" && (x.delivery === "off" || !x.subscribedAt) ? nowIso : x.subscribedAt,
      }));
      await showSearch(env, chatId, s, lang, deps, msgId);
      if (v === "off") { if (before !== "off") deps.answer.text = t(lang, "alerts_off"); return null; }
      // The examples are skipped when the person was just looking at the results.
      if (v !== before) return confirmAlerts(env, chatId, s, lang, deps, !(await st.getResults(kv, chatId, s.id)));
      return null;
    }
    case "kw": case "price": case "excl": case "ren": case "city":
      return ask(env, chatId, msgId, s, { awaiting: action }, lang, deps);
    case "del":
      return show(env, chatId, msgId, f.searchView(s, lang, { ask: `<b>${t(lang, "confirm_del")}</b>` }), f.confirmDeleteKeyboard(s, lang), deps);
    case "delok":
      await st.deleteSearch(kv, chatId, s.id);
      deps.answer.text = t(lang, "deleted");
      return showList(env, chatId, lang, deps, msgId);
    default:
      return showSearch(env, chatId, s, lang, deps, msgId);
  }
}

// ---------------------------------------------------------------------------
// Entry point for one Telegram update
// ---------------------------------------------------------------------------

export async function handleUpdate(update, env, deps = defaultDeps()) {
  if (update.message) return handleMessage(update.message, env, deps);
  if (update.callback_query) return handleButton(update.callback_query, env, deps);
}

async function handleMessage(message, env, deps0) {
  const kv = env.OFFERS_KV;
  const { chat, text } = message;
  if (!chat || typeof text !== "string") return;
  const chatId = chat.id;
  let saved = await st.getLang(kv, chatId);
  const cmd = text.startsWith("/") ? text.split(/\s/)[0].split("@")[0] : null;
  const draft = cmd ? null : await st.getDraft(kv, chatId);
  // In a group, only commands and answers to a question are meant for the bot.
  if (!cmd && !(draft && draft.awaiting) && chat.type && chat.type !== "private") return;
  const deps = { ...deps0, plain: await st.getPlain(kv, chatId) };

  // New person: take the language their Telegram is in; ask only if we don't have it.
  if (!saved) {
    const code = String((message.from && message.from.language_code) || "").split("-")[0];
    if (LANG_NAMES[code]) { saved = code; await kv.put(`lang:${chatId}`, code); }
  }
  const lang = saved || "en";

  if (cmd) await st.clearDraft(kv, chatId);
  if (cmd === "/start") {
    if (!saved) return send(env, chatId, t("en", "choose_lang"), deps, { reply_markup: f.langKeyboard() });
    await st.reindex(kv, chatId); // back after blocking the bot: alerts run again
    return showMain(env, chatId, lang, deps);
  }
  // The old "☰ Menu" keyboard button (v3.7) sends its label as text.
  if (!cmd && Object.values(I18N).some((d) => d.b_menu === text)) {
    await showMain(env, chatId, lang, deps);
    // Tapping the old button always removes it, whatever was sent before.
    return send(env, chatId, "👌", deps, { reply_markup: f.menuRowKeyboard(), disable_notification: true });
  }
  if (cmd === "/language") return send(env, chatId, "🌐", deps, { reply_markup: f.langKeyboard(lang) });
  if (cmd === "/help") {
    return show(env, chatId, null, `${t(lang, "help")}\n\n${t(lang, "tip")}`, f.mainMenu(lang, 0, deps.plain), deps);
  }
  if (cmd === "/diag" && env.ADMIN_CHAT_ID && String(chatId) === String(env.ADMIN_CHAT_ID)) {
    for (const part of await diagReport(env, chatId, deps)) await send(env, chatId, part.slice(0, 3900), deps);
    return;
  }
  if (cmd === "/searches") return showList(env, chatId, lang, deps);
  if (cmd === "/new") return createSearch(env, chatId, lang, deps, {});
  if (cmd) return showMain(env, chatId, lang, deps);

  if (draft && draft.awaiting) {
    const r = await handleInput(env, chatId, draft, text, lang, deps);
    // The answer is in the menu now; tidy it away (works in private chats).
    if (draft.msgId && message.message_id) await tg(env, "deleteMessage", { chat_id: chatId, message_id: message.message_id }, deps);
    return r;
  }
  return quickSearch(env, chatId, text, lang, deps);
}

// Telegram animates the pressed button until it gets an answer, so answer last:
// deps.answer collects an optional pop-up text on the way.
async function handleButton(cb, env, deps0) {
  const answer = {};
  let lang = "en";
  try {
    if (!cb.message) return;
    const chatId = cb.message.chat.id;
    lang = (await st.getLang(env.OFFERS_KV, chatId)) || "en";
    const draft = await st.getDraft(env.OFFERS_KV, chatId);
    const deps = { ...deps0, answer, draft, plain: await st.getPlain(env.OFFERS_KV, chatId) };
    await pressed(env, chatId, cb.message.message_id, cb.data || "", lang, deps);
    // Moved on without answering a question: stop waiting for it, or the next
    // thing they type would be taken as the answer.
    if (draft && !answer.asked) await st.clearDraft(env.OFFERS_KV, chatId);
  } catch (e) {
    console.error("button", cb.data, (e && e.stack) || e);
    answer.text = t(lang, "oops");
  } finally {
    const { text, show_alert } = answer;
    await tg(env, "answerCallbackQuery", { callback_query_id: cb.id, ...(text ? { text: text.slice(0, 200), show_alert } : {}) }, deps0);
  }
}

async function pressed(env, chatId, msgId, data, lang, deps) {
  const kv = env.OFFERS_KV;
  // l:<code> (new) and lang:<code> (buttons left over from the old bot)
  const lm = data.match(/^(?:l|lang):(\w+)$/);
  if (lm && LANG_NAMES[lm[1]]) {
    lang = lm[1];
    await kv.put(`lang:${chatId}`, lang);
    deps.answer.text = t(lang, "lang_set", LANG_NAMES[lang]);
    return showMain(env, chatId, lang, deps, msgId);
  }
  if (data === "m:list") return showList(env, chatId, lang, deps, msgId);
  if (data === "m:clear") {
    if (!st.savedOnly(await st.getSearches(kv, chatId)).length) return showList(env, chatId, lang, deps, msgId);
    return show(env, chatId, msgId, t(lang, "confirm_clear"), f.confirmClearKeyboard(lang), deps);
  }
  if (data === "m:clearok") {
    await st.deleteAllSearches(kv, chatId);
    deps.answer.text = t(lang, "cleared");
    return showList(env, chatId, lang, deps, msgId);
  }
  if (data === "m:new") return createSearch(env, chatId, lang, deps, {}, msgId);
  if (data === "m:free") return openFree(env, chatId, lang, deps, msgId);
  if (data === "m:lang" || data === "menu:lang") return show(env, chatId, msgId, "🌐", f.langKeyboard(lang), deps);
  if (data === "m:look") {
    deps.plain = !deps.plain;
    await st.setPlain(kv, chatId, deps.plain);
    deps.answer.text = t(lang, deps.plain ? "look_plain" : "look_rich");
    return showMain(env, chatId, lang, deps, msgId);
  }
  const sm = data.match(/^s:([a-z0-9]+):([a-z]+)(?::(.*))?$/);
  if (sm) return handleSearchAction(env, chatId, msgId, sm[1], sm[2], sm[3], lang, deps);
  // m:menu, and anything from the old bot's menu (menu:offers, menu:stop)
  return showMain(env, chatId, lang, deps, msgId);
}
