// Message text and inline keyboards.
// Callback data scheme (Telegram limit: 64 bytes):
//   m:<action>                      main-menu actions (list, new, free, lang, menu)
//   l:<code>                        language picked
//   s:<searchId>:<action>[:<arg>]   actions on one saved search
import { t, LANG_NAMES } from "./i18n.js";
import { filterName, filterValueText, filtersSummary, activeCount, attrRows } from "./filters.js";

export const VALUES_PAGE = 20;
export const CATS_PAGE = 40; // Telegram refuses keyboards over 100 buttons; cars alone have 108 makes

export function escapeHtml(s) {
  return String(s ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

// style: "primary" (blue), "success" (green), "danger" (red). Apps that don't
// know button colours just show a normal button.
const btn = (text, data, style) => ({ text, callback_data: data, ...(style ? { style } : {}) });

// ---------------------------------------------------------------------------
// A screen ("view") is { text, rich, photo }:
//   rich  Telegram "rich message" HTML (Bot API 10.1+): headings, tables, photo
//         slideshows, fold-out sections, maps
//   text  the same thing in plain message HTML: used for the simple look and
//         whenever Telegram refuses the rich one
//   photo shown above the plain text
// ---------------------------------------------------------------------------
const br = (html) => html.trim().replace(/\n/g, "<br>");
const table = (rows) => (rows.length ? `<table compact>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>` : "");
const fold = (title, body) => `<details><summary>${title}</summary>${body}</details>`;

// Plain screen text -> rich: the first paragraph becomes the heading.
export function textView(text) {
  const [head, ...rest] = text.split("\n\n");
  return { text, rich: `<h3>${br(head).replace(/<\/?b>/g, "")}</h3>${rest.map((p) => `<p>${br(p)}</p>`).join("")}` };
}

export function searchTitle(s, lang) {
  return s.name || s.query || s.categoryName || t(lang, "untitled");
}

export function deliveryLabel(d, lang) {
  return t(lang, { instant: "d_instant", "1h": "d_1h", "3h": "d_3h", daily: "d_daily" }[d] || "d_off");
}

export function priceLabel(s, lang) {
  if (s.freeOnly) return t(lang, "l_free_only");
  if (s.priceFrom == null && s.priceTo == null) return t(lang, "l_any_price");
  if (s.priceFrom != null && s.priceTo != null) return `${s.priceFrom}–${s.priceTo} zł`;
  if (s.priceTo != null) return `≤ ${s.priceTo} zł`;
  return `≥ ${s.priceFrom} zł`;
}

export function locationLabel(s) {
  const loc = s.location || {};
  if (!loc.cityId && !loc.regionId) return "Polska";
  const names = loc.districtNames || [];
  return names.length ? `${loc.label} (${names.join(", ")})` : loc.label;
}

export function categoryLabel(s, lang) {
  return s.categoryId ? s.categoryName || String(s.categoryId) : t(lang, "l_any_cat");
}

const lastPart = (name) => String(name || "").split(/\s*[>/›]\s*/).pop();

// The search menu shows its settings on the buttons, so its text only adds what
// they can't hold: the filters picked and the excluded words.
// ask = a question instead (how often? delete?): those screens have other
// buttons, so there one line says which search it is about.
export function searchView(s, lang, { note = "", ask = "" } = {}) {
  const words = s.excludeWords || [];
  const excluded = words.slice(0, 8).join(", ") + (words.length > 8 ? ", …" : "");
  const title = escapeHtml(searchTitle(s, lang));
  const rows = ask ? [] : [
    ...filtersSummary(s, lang),
    ...(excluded ? [[`🚫 ${t(lang, "l_excluded")}`, excluded]] : []),
  ].map((r) => r.map(escapeHtml));
  const end = ask ? [escapeHtml(searchDetail(s, lang)), ask] : note ? [note] : [];
  return {
    text: [`🔎 <b>${title}</b>`, rows.map(([k, v]) => `${k}: ${v}`).join("\n"), ...end].filter(Boolean).join("\n\n"),
    rich: `<h3>🔎 ${title}</h3>${table(rows.map(([k, v]) => [k, `<b>${v}</b>`]))}${end.map((x) => `<p>${br(x)}</p>`).join("")}`,
  };
}

// Each setting's button shows its current value ("📍 Warszawa"), or its name
// when it isn't set ("💰 Price").
export function searchKeyboard(s, lang) {
  const p = `s:${s.id}:`;
  const on = s.delivery && s.delivery !== "off";
  const setting = (key, value, data) => {
    const name = t(lang, key);
    return btn(value ? cut(`${name.split(" ")[0]} ${value}`, 40) : name, p + data);
  };
  const districts = (s.location && s.location.districtNames) || [];
  const place = districts.length > 1 ? `${districts[0]} +${districts.length - 1}` : districts[0] || locationLabel(s);
  const priced = s.freeOnly || s.priceFrom != null || s.priceTo != null;
  return {
    inline_keyboard: [
      [btn(t(lang, "b_show"), p + "show", "primary")],
      [setting("b_kw", s.query, "kw"), setting("b_cat", s.categoryId && lastPart(categoryLabel(s, lang)), "cat")],
      [setting("b_loc", place, "loc"), setting("b_price", priced && priceLabel(s, lang), "price")],
      [btn(t(lang, "b_filters", activeCount(s)), p + "flt"), btn(t(lang, "b_xtra"), p + "xtra")],
      [btn(`${t(lang, "b_deliv")}: ${deliveryLabel(s.delivery, lang)}`, p + "deliv", on ? "success" : undefined)],
      [btn(t(lang, "b_back"), "m:list")],
    ],
  };
}

// "⋯ More": the rarely used settings.
export function extraKeyboard(s, lang) {
  const p = `s:${s.id}:`;
  const onoff = (v) => (v ? "✅" : "⬜");
  return {
    inline_keyboard: [
      [btn(`${onoff(s.realItemsOnly)} ${t(lang, "b_real")}`, p + "real")],
      [btn(t(lang, "b_excl"), p + "excl")],
      [btn(t(lang, "b_rename"), p + "ren"), btn(t(lang, "b_delete"), p + "del", "danger")],
      [btn(t(lang, "b_back"), p + "open")],
    ],
  };
}

export function mainView(searches, lang) {
  const n = searches.filter((s) => s.delivery && s.delivery !== "off").length;
  return textView(t(lang, "main") + (n ? `\n\n${t(lang, "home", n)}` : ""));
}

export function mainMenu(lang, count = 0, plain = false) {
  return {
    inline_keyboard: [
      [btn(t(lang, "btn_list") + (count ? ` · ${count}` : ""), "m:list", count ? "primary" : undefined), btn(t(lang, "btn_new"), "m:new")],
      [btn(t(lang, "btn_ready_free"), "m:free")],
      [btn(t(lang, "btn_lang"), "m:lang"), btn(t(lang, plain ? "b_look_plain" : "b_look_rich"), "m:look")],
    ],
  };
}

const active = (s) => s.delivery && s.delivery !== "off";
const bell = (s) => (active(s) ? "🔔" : "🔕");

// What a search looks for, in a few words: category (last part), price, place.
export function searchDetail(s, lang) {
  const parts = [];
  const title = searchTitle(s, lang);
  if (s.query && s.query !== title) parts.push(s.query);
  if (s.categoryId && s.categoryName && s.categoryName !== title) parts.push(lastPart(s.categoryName));
  if (s.freeOnly || s.priceFrom != null || s.priceTo != null) parts.push(priceLabel(s, lang));
  parts.push(locationLabel(s));
  return parts.join(" · ");
}

export function listView(searches, lang) {
  const title = t(lang, "list_title");
  if (!searches.length) return textView(`${title}\n\n${t(lang, "list_empty")}\n\n${t(lang, "tip")}`);
  const rows = searches.map((s) => [bell(s), escapeHtml(searchTitle(s, lang)), escapeHtml(searchDetail(s, lang))]);
  return {
    text: `${title}\n\n${rows.map(([b, n, d]) => `${b} <b>${n}</b>\n      ${d}`).join("\n")}`,
    rich: `<h3>${title.replace(/<\/?b>/g, "")}</h3>${table(rows.map(([b, n, d]) => [b, `<b>${n}</b>`, d]))}`,
  };
}

export function listKeyboard(searches, lang) {
  // One row per search: open it (green = alerts on), or 🗑 delete it (asks first).
  const rows = searches.map((s) => [
    btn(`${bell(s)} ${searchTitle(s, lang)}`.slice(0, 50), `s:${s.id}:open`, active(s) ? "success" : undefined),
    btn("🗑", `s:${s.id}:del`),
  ]);
  const actions = [btn(t(lang, "btn_new"), "m:new", searches.length ? undefined : "primary")];
  if (searches.length > 1) actions.push(btn(t(lang, "b_clear_all"), "m:clear", "danger"));
  rows.push(actions);
  rows.push([btn(t(lang, "b_menu"), "m:menu")]);
  return { inline_keyboard: rows };
}

export function langKeyboard(lang) {
  const codes = Object.keys(LANG_NAMES);
  const rows = [];
  for (let i = 0; i < codes.length; i += 2) rows.push(codes.slice(i, i + 2).map((c) => btn(`${c === lang ? "✅ " : ""}${LANG_NAMES[c]}`, `l:${c}`)));
  if (lang) rows.push([btn(t(lang, "b_back"), "m:menu")]);
  return { inline_keyboard: rows };
}

export function deliveryKeyboard(s, lang) {
  const p = `s:${s.id}:dv:`;
  const opt = (v, key, style) => btn(`${s.delivery === v ? "✅ " : ""}${t(lang, key)}`, p + v, s.delivery === v && v !== "off" ? "success" : style);
  return {
    inline_keyboard: [
      [opt("instant", "d_instant", "primary")],
      [opt("1h", "d_1h"), opt("3h", "d_3h")],
      [opt("daily", "d_daily"), opt("off", "d_off")],
      [btn(t(lang, "b_back"), `s:${s.id}:open`)],
    ],
  };
}

function rows2(buttons) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return rows;
}

function compact(n) {
  if (!n) return "";
  if (n >= 1e6) return ` · ${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1e3) return ` · ${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "")}k`;
  return ` · ${n}`;
}

// One page of a long list, plus the ◀️ ▶️ row when there is more than one.
function pageOf(list, page, size, to) {
  const last = Math.max(0, Math.ceil(list.length / size) - 1);
  const p = Math.min(Math.max(0, page || 0), last);
  const nav = [];
  if (p > 0) nav.push(btn("◀️", to(p - 1)));
  if (p < last) nav.push(btn("▶️", to(p + 1)));
  return { start: p * size, items: list.slice(p * size, (p + 1) * size), nav: nav.length ? [nav] : [] };
}

// One level of OLX's category tree: level = {id, name, path, parentId, children}
export function categoryKeyboard(s, level, page, lang) {
  const p = `s:${s.id}:`;
  const pg = pageOf(level.children, page, CATS_PAGE, (n) => `${p}cp:${level.id}.${n}`);
  const rows = rows2(pg.items.map((c) => btn(`${c.name}${compact(c.count)}`, `${p}cp:${c.id}`)));
  if (level.id) rows.unshift([btn(`✅ ${t(lang, "b_all_of", level.name)}`, `${p}cs:${level.id}`, "primary")]);
  else rows.unshift([btn(t(lang, "b_any_cat"), `${p}cs:0`)]);
  rows.push(...pg.nav, [btn(t(lang, "b_back"), level.id ? `${p}cp:${level.parentId}` : `${p}open`)]);
  return { inline_keyboard: rows };
}

// The chosen category: go deeper (children) or switch (siblings, current ✅),
// up a level, clear. level = the level whose children are listed. Without a
// page number it opens on the page that holds the current category.
export function currentCategoryKeyboard(s, level, page, lang) {
  const p = `s:${s.id}:`;
  const at = page ?? Math.floor(Math.max(0, level.children.findIndex((c) => c.id === s.categoryId)) / CATS_PAGE);
  const pg = pageOf(level.children, at, CATS_PAGE, (n) => `${p}cat:${n}`);
  const rows = rows2(pg.items.map((c) => btn(`${c.id === s.categoryId ? "✅ " : ""}${c.name}${compact(c.count)}`, `${p}cp:${c.id}`)));
  rows.push(...pg.nav, [btn(t(lang, "b_up"), `${p}up`), btn(t(lang, "b_clear_cat"), `${p}cx`)]);
  rows.push([btn(t(lang, "b_back"), `${p}open`)]);
  return { inline_keyboard: rows };
}

// list = categoryFilters(s.categoryId)
export function filtersKeyboard(s, list, lang) {
  const p = `s:${s.id}:`;
  const set = s.filters || {};
  const rows = list.map((f, i) => {
    if (f.kind === "bool") return [btn(`${set[f.key] === true ? "✅" : "⬜"} ${filterName(f, lang)}`, `${p}fb:${i}`)];
    const v = filterValueText(f, set[f.key], lang);
    return [btn(`${filterName(f, lang)}: ${v || t(lang, "l_any")}`.slice(0, 64), `${p}fk:${i}`)];
  });
  if (!s.categoryId) rows.push([btn(t(lang, "b_cat"), `${p}cat`, "primary")]);
  if (Object.keys(set).length) rows.push([btn(t(lang, "b_clear_filters"), `${p}fc`)]);
  rows.push([btn(t(lang, "b_back"), `${p}open`)]);
  return { inline_keyboard: rows };
}

// Tick list for one enum filter, VALUES_PAGE per page.
export function filterValuesKeyboard(s, i, f, page, lang) {
  const p = `s:${s.id}:`;
  const sel = new Set((s.filters || {})[f.key] || []);
  const pg = pageOf(f.values, page, VALUES_PAGE, (n) => `${p}fk:${i}:${n}`);
  const rows = rows2(pg.items.map(([v, label], j) =>
    btn(`${sel.has(v) ? "✅ " : ""}${filterValueText(f, [v], lang) || label}`, `${p}fv:${i}.${pg.start + j}`)));
  rows.push(...pg.nav);
  rows.push([btn(`${sel.size ? "" : "✅ "}${t(lang, "b_any")}`, `${p}fa:${i}`), btn(t(lang, "b_back"), `${p}flt`)]);
  return { inline_keyboard: rows };
}

// districts = [{id, name}] for the search's current city (may be empty)
export function locationKeyboard(s, districts, lang) {
  const p = `s:${s.id}:`;
  const loc = s.location || {};
  const chosen = new Set(loc.districtIds || []);
  const rows = rows2(districts.map((d) => btn(`${chosen.has(d.id) ? "✅ " : ""}${d.name}`, `${p}di:${d.id}`)));
  if (loc.cityId) rows.unshift([btn(`${!chosen.size ? "✅ " : ""}${t(lang, "b_all_districts", loc.label)}`, `${p}da`)]);
  rows.push([btn(t(lang, "b_other_city"), `${p}city`), btn(`${!loc.cityId && !loc.regionId ? "✅ " : ""}${t(lang, "b_poland")}`, `${p}pl`)]);
  if (loc.cityId !== 17871) rows.push([btn("📍 Warszawa", `${p}waw`)]);
  rows.push([btn(t(lang, "b_back"), `${p}open`)]);
  return { inline_keyboard: rows };
}

export function placesKeyboard(s, places, lang) {
  const rows = places.map((x, i) => [btn(`${x.label} · ${x.detail}`.slice(0, 64), `s:${s.id}:ct:${i}`)]);
  return { inline_keyboard: [...rows, [btn(t(lang, "b_cancel"), `s:${s.id}:loc`)]] };
}

// Under "send me the ..." questions. Price gets ready answers to tap.
export function promptKeyboard(s, what, lang) {
  const p = `s:${s.id}:`;
  const rows = [];
  if (what === "price") {
    const upTo = (n) => btn(`≤ ${n} zł`, `${p}pr:-${n}`);
    rows.push([100, 300, 500].map(upTo), [1000, 2000, 5000].map(upTo));
    rows.push([btn(t(lang, "b_free"), `${p}pr:free`), btn(`💰 ${t(lang, "l_any_price")}`, `${p}pr:-`)]);
  }
  rows.push([btn(t(lang, "b_cancel"), `${p}${what === "city" ? "loc" : what === "rng" ? "flt" : "open"}`)]);
  return { inline_keyboard: rows };
}

export function confirmDeleteKeyboard(s, lang) {
  return { inline_keyboard: [[btn(t(lang, "b_yes_delete"), `s:${s.id}:delok`, "danger"), btn(t(lang, "b_back"), `s:${s.id}:open`)]] };
}

// ---------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------

function warsawTime(d, withDate) {
  return new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", ...(withDate ? { day: "2-digit", month: "2-digit" } : {}),
  }).format(d);
}

export function agoLabel(createdMs, now, lang) {
  const m = Math.max(0, Math.round((now.getTime() - createdMs) / 60000));
  if (m < 60) return t(lang, "ago_m", m);
  const h = Math.floor(m / 60);
  if (h < 48) return t(lang, "ago_h", h);
  return t(lang, "ago_d", Math.floor(h / 24));
}

export function offerPrice(o, lang) {
  if (o.isFree) return t(lang, "p_free");
  if (o.priceKind === "exchange") return t(lang, "p_exchange");
  if (!o.priceLabel) return "—";
  return o.priceLabel + (o.negotiable ? ` (${t(lang, "p_neg")})` : "");
}

const offerPlace = (o) => [o.city, o.district].filter(Boolean).join(", ");
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

// "5 minutes ago" that keeps itself up to date, in the reader's own language.
function liveAgo(o, now, lang) {
  const ms = Date.parse(o.createdAt);
  if (Number.isNaN(ms)) return "";
  return `<tg-time unix="${Math.floor(ms / 1000)}" format="r">${agoLabel(ms, now, lang)}</tg-time>`;
}

function richPrice(o, lang) {
  const old = o.oldPriceLabel && !o.isFree ? ` <s>${escapeHtml(o.oldPriceLabel)}</s>` : "";
  return `${o.isFree ? "🎁" : "💰"} <b>${escapeHtml(offerPrice(o, lang))}</b>${old}`;
}

const photoBlock = (urls) => {
  const imgs = (urls || []).map((u) => `<img src="${escapeHtml(u)}"/>`).join("");
  return urls && urls.length > 1 ? `<tg-slideshow>${imgs}</tg-slideshow>` : imgs;
};

export function offerCaption(o, lang, now) {
  const created = Date.parse(o.createdAt);
  const parts = [`<b>${escapeHtml((o.title || "").slice(0, 200))}</b>`, "", `💰 ${escapeHtml(offerPrice(o, lang))}`];
  if (offerPlace(o)) parts.push(`📍 ${escapeHtml(offerPlace(o))}`);
  if (!Number.isNaN(created)) parts.push(t(lang, "posted", warsawTime(new Date(created), now - created > 20 * 3600e3), agoLabel(created, now, lang)));
  return parts.join("\n");
}

// One listing. kicker = line above it ("New for «ThinkPad»").
export function offerView(o, lang, now, kicker = "") {
  const place = `📍 ${escapeHtml(offerPlace(o) || o.map && t(lang, "b_loc").split(" ").slice(1).join(" ") || "")}`.trim();
  const time = liveAgo(o, now, lang);
  const attrs = attrRows(o.attrs, lang).map(([k, v]) => [escapeHtml(k), `<b>${escapeHtml(v)}</b>`]);
  return {
    text: (kicker ? `${kicker}\n\n` : "") + offerCaption(o, lang, now),
    rich: [
      kicker && `<p>${kicker}</p>`,
      photoBlock(o.photos),
      `<h3>${escapeHtml((o.title || "").slice(0, 200))}</h3>`,
      `<p>${[richPrice(o, lang), time && `🕐 ${time}`].filter(Boolean).join("<br>")}</p>`,
      // The place is written once: tapping it opens the map.
      o.map ? fold(place, `<tg-map lat="${o.map.lat}" long="${o.map.lon}" zoom="${o.map.zoom}"/>`) : place !== "📍" && `<p>${place}</p>`,
      table(attrs),
      o.description && fold(t(lang, "l_desc"), `<p>${escapeHtml(o.description)}${o.description.length >= 500 ? "…" : ""}</p>`),
    ].filter(Boolean).join(""),
    photo: o.photo,
  };
}

export function offerKeyboard(o, lang) {
  return { inline_keyboard: [[{ text: t(lang, "b_open"), url: o.url, style: "primary" }]] };
}

// Browsing "what's listed now": one message, ◀️ ▶️ change the listing in it.
export function resultKeyboard(s, o, i, n, lang) {
  const p = `s:${s.id}:`;
  const on = s.delivery && s.delivery !== "off";
  const rows = [...offerKeyboard(o, lang).inline_keyboard];
  if (n > 1) rows.push([btn("◀️", `${p}res:${(i + n - 1) % n}`), btn(`📋 ${i + 1} / ${n}`, `${p}lst`), btn("▶️", `${p}res:${(i + 1) % n}`)]);
  if (!on) rows.push([btn(t(lang, "b_alert_me"), `${p}deliv`, "success")]);
  rows.push([btn(t(lang, "b_edit"), `${p}open`), s.temp ? btn(t(lang, "b_save"), `${p}save:${i}`) : btn(t(lang, "b_back"), "m:list")]);
  return { inline_keyboard: rows };
}

const lineTitle = (o) => `<a href="${escapeHtml(o.url)}">${escapeHtml(cut(o.title || "", 80))}</a>`;

const textLines = (offers, lang, now) => offers.map((o, i) => {
  const ms = Date.parse(o.createdAt);
  const info = [offerPrice(o, lang), o.district || o.city, Number.isNaN(ms) ? "" : agoLabel(ms, now, lang)];
  return `${i + 1}. ${lineTitle(o)}\n     ${info.filter(Boolean).map(escapeHtml).join(" · ")}`;
}).join("\n");

// All found listings as one table; the numbers below open them.
export function resultsListView(s, offers, lang, now) {
  const head = t(lang, "found", offers.length);
  const what = escapeHtml([searchTitle(s, lang), searchDetail(s, lang)].join(" · "));
  return {
    text: `<b>${head}</b>\n${what}\n\n` + textLines(offers, lang, now),
    rich: `<h3>${head}</h3><p>${what}</p><table compact striped>${offers.map((o, i) =>
      `<tr><td>${i + 1}</td><td><b>${escapeHtml(offerPrice({ ...o, negotiable: false }, lang))}</b></td><td>${lineTitle(o)} · ${escapeHtml(o.district || o.city || "")} · ${liveAgo(o, now, lang)}</td></tr>`).join("")}</table>`,
  };
}

function numberRows(n, make) {
  const rows = [];
  for (let i = 0; i < n; i += 5) rows.push(Array.from({ length: Math.min(5, n - i) }, (_, j) => make(i + j)));
  return rows;
}

export function resultsListKeyboard(s, n, lang) {
  const p = `s:${s.id}:`;
  return { inline_keyboard: [...numberRows(n, (i) => btn(String(i + 1), `${p}res:${i}`)), [btn(t(lang, "b_edit"), `${p}open`)]] };
}

// Several new listings in one message, each one folding out to its photo.
export function digestView(offers, kicker, lang, now, footer = "") {
  const rest = kicker.split("\n").slice(1).join("\n");
  return {
    text: `${kicker}\n\n` + textLines(offers, lang, now) + (footer ? `\n\n${footer}` : ""),
    rich: `<h3>${kicker.split("\n")[0]}</h3>${rest ? `<p>${br(rest)}</p>` : ""}` + offers.map((o, i) =>
      `<details${i ? "" : " open"}><summary>${i + 1}. <b>${escapeHtml(offerPrice(o, lang))}</b> · ${escapeHtml(cut(o.title || "", 80))}</summary>` +
      photoBlock(o.photo ? [o.photo] : []) +
      `<p>${[offerPlace(o) && `📍 ${escapeHtml(offerPlace(o))}`, `🕐 ${liveAgo(o, now, lang)}`].filter(Boolean).join("<br>")}</p>` +
      (o.description ? `<p>${escapeHtml(cut(o.description, 220))}</p>` : "") + "</details>").join("") + (footer ? `<p>${footer}</p>` : ""),
  };
}

export function digestKeyboard(s, offers, more, lang) {
  const rows = numberRows(offers.length, (i) => ({ text: `↗️ ${i + 1}`, url: offers[i].url }));
  if (more) rows.push([btn(t(lang, "b_show"), `s:${s.id}:show:new`, "primary")]);
  return { inline_keyboard: rows };
}

// Removes the old "☰ Menu" keyboard under the message box, so Telegram's own
// blue Menu button (the bot's command list) shows again.
export function menuRowKeyboard() {
  return { remove_keyboard: true };
}

export function confirmClearKeyboard(lang) {
  return { inline_keyboard: [[btn(t(lang, "b_yes_clear"), "m:clearok", "danger"), btn(t(lang, "b_back"), "m:list")]] };
}
