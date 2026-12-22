import test from "node:test";
import assert from "node:assert/strict";
import { fakeKV } from "./helpers/fake-kv.mjs";
import { fakeNet, msg, cb, textOf, cards, screen, answer } from "./helpers/fake-net.mjs";
import { handleUpdate } from "../cloudflare/lib/bot.js";
import { parsePrice, parseQuick } from "../cloudflare/lib/parse.js";
import * as st from "../cloudflare/lib/store.js";
import { categoryFilters } from "../cloudflare/lib/filters.js";

const NOW = new Date("2026-11-16T01:00:00Z");
function setup(opts) {
  const kv = fakeKV({ "lang:42": "en" });
  const net = fakeNet(opts);
  const env = { OFFERS_KV: kv, BOT_TOKEN: "x" };
  const deps = { fetchImpl: net.fetchImpl, now: () => NOW };
  return { kv, net, env, deps, run: (u) => handleUpdate(u, env, deps) };
}
const texts = (net) => net.tg.filter((c) => !/answerCallbackQuery|deleteMessage/.test(c.method)).map(textOf);

test("parsePrice", () => {
  assert.deepEqual(parsePrice("500"), { from: 500, to: null });
  assert.deepEqual(parsePrice("100-500"), { from: 100, to: 500 });
  assert.deepEqual(parsePrice("-1500"), { from: null, to: 1500 });
  assert.deepEqual(parsePrice("1 500 zł"), { from: 1500, to: null });
  assert.deepEqual(parsePrice("500 - 1 500"), { from: 500, to: 1500 });
  assert.deepEqual(parsePrice("900-100"), { from: 100, to: 900 });
  assert.deepEqual(parsePrice("-"), { from: null, to: null });
  assert.equal(parsePrice("abc"), null);
});

test("first /start asks for language; later /start shows menu", async () => {
  const { run, net, kv } = setup();
  await kv.delete("lang:42");
  await run(msg("/start"));
  assert.match(texts(net).at(-1), /Choose your language/);
  await run(cb("l:pl"));
  assert.equal(await kv.get("lang:42"), "pl");
  await run(msg("/start"));
  assert.ok(texts(net).some((x) => /Wyszukiwanie OLX/.test(x)));
});

test("/new creates a search; keywords prompt then answer sets the query", async () => {
  const { run, net, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  assert.ok(s);
  assert.match(texts(net).at(-1), /New search/);
  await run(cb(`s:${s.id}:kw`));
  assert.match(texts(net).at(-1), /Send the keywords/);
  await run(msg("thinkpad t480"));
  assert.equal((await st.getSearch(kv, 42, s.id)).query, "thinkpad t480");
  assert.equal(await st.getDraft(kv, 42), null);
  assert.match(texts(net).at(-1), /thinkpad t480/);
});

test("bad price keeps waiting; good price saves", async () => {
  const { run, net, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  await run(cb(`s:${s.id}:price`));
  await run(msg("cheap"));
  assert.match(texts(net).at(-1), /didn't get that/);
  await run(msg("-1500"));
  assert.equal((await st.getSearch(kv, 42, s.id)).priceTo, 1500);
});

test("typing anything searches: price is understood, search is temporary until kept", async () => {
  const { run, net, kv } = setup();
  await run(msg("laptop do 1500"));
  assert.equal(net.tg[0].method, "sendMessageDraft"); // animated "Searching…"
  assert.match(net.olx.at(-1), /query=laptop&.*filter_float_price%3Ato=1600/);
  let [s] = await st.getSearches(kv, 42);
  assert.deepEqual([s.query, s.priceTo, s.temp], ["laptop", 1500, true]);
  assert.match(screen(net).body.rich_message.html, /<h3>/);
  await run(msg("rower")); // the next one replaces it
  assert.equal((await st.getSearches(kv, 42)).length, 1);
  [s] = await st.getSearches(kv, 42);
  await run(msg("/searches"));
  assert.match(texts(net).at(-1), /no saved searches/);
  await run(cb(`s:${s.id}:save:0`));
  assert.match(answer(net).text, /Saved/);
  assert.equal((await st.getSearch(kv, 42, s.id)).temp, undefined);
});

test("parseQuick: words, price, free; models and sizes stay words", () => {
  const q = (x) => { const r = parseQuick(x); return [r.query, r.priceFrom, r.priceTo, r.freeOnly]; };
  assert.deepEqual(q("thinkpad t480 do 1500 zł"), ["thinkpad t480", null, 1500, false]);
  assert.deepEqual(q("ps5 od 1 500 do 2 500"), ["ps5", 1500, 2500, false]);
  assert.deepEqual(q("ps5 1500-2500"), ["ps5", 1500, 2500, false]);
  assert.deepEqual(q("велосипед до 2k"), ["велосипед", null, 2000, false]);
  assert.deepEqual(q("sofa za darmo"), ["sofa", null, null, true]);
  assert.deepEqual(q("etui do iphone 13"), ["etui do iphone 13", null, null, false]);
  assert.deepEqual(q("iphone 12-13"), ["iphone 12-13", null, null, false]);
  assert.deepEqual(q("opony do 16"), ["opony do 16", null, null, false]);
  assert.deepEqual(q("iphone 15 pro max 256"), ["iphone 15 pro max 256", null, null, false]);
  assert.deepEqual(q("iphone 13 128-256"), ["iphone 13 128-256", null, null, false]);
  assert.deepEqual(q("iphone 13 900-1 500"), ["iphone 13", 900, 1500, false]);
  assert.deepEqual(parsePrice("max 1500"), { from: null, to: 1500 });
  assert.deepEqual(parsePrice("do 1500"), { from: null, to: 1500 });
  assert.equal(parsePrice("rower do 1500"), null);
});

test("group chats: ordinary messages are ignored, commands work", async () => {
  const { run, net } = setup();
  const g = (text) => ({ message: { chat: { id: 42, type: "group" }, text } });
  await run(g("hello everyone"));
  assert.equal(net.tg.length, 0);
  await run(g("/start@olxsmartbot"));
  assert.equal(net.tg.length, 1);
});

test("a new person gets their Telegram language without being asked", async () => {
  const { run, net, kv } = setup();
  await kv.delete("lang:42");
  const m = msg("/start"); m.message.from = { language_code: "uk" };
  await run(m);
  assert.equal(await kv.get("lang:42"), "uk");
  assert.equal(net.tg.length, 1); // just the menu, no stray 👌
});

test("show now: one message, ◀️ ▶️ browse it, list view opens any", async () => {
  const { run, net, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  await st.updateSearch(kv, 42, s.id, (x) => ({ ...x, realItemsOnly: false }));
  net.tg.length = 0;
  await run(cb(`s:${s.id}:show`));
  assert.deepEqual(net.tg.map((c) => c.method), ["editMessageText", "answerCallbackQuery"]);
  assert.match(textOf(screen(net)), /Regał z lustrem/); // newest created
  const nav = kbOf(net).filter((b) => /:res:/.test(b.callback_data || ""));
  const calls = net.olx.length;
  await run(cb(nav.at(-1).callback_data));
  assert.doesNotMatch(textOf(screen(net)), /<h3>Regał/);
  await run(cb(`s:${s.id}:lst`));
  assert.match(textOf(screen(net)), /Found \d/);
  assert.equal(net.olx.length, calls); // browsing doesn't ask OLX again
});

test("show now with OLX refusing: one friendly pop-up, the menu stays", async () => {
  const { run, net, kv } = setup({ olxStatus: 403, olxBody: "<html>" });
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  net.tg.length = 0;
  await run(cb(`s:${s.id}:show`));
  assert.equal(net.tg.length, 1);
  assert.match(answer(net).text, /OLX didn't answer/);
});

test("rich look refused: every screen still arrives in the plain look, and it is noted", async () => {
  const { run, net, kv } = setup({ richFails: true });
  await run(msg("/start"));
  assert.match(screen(net).body.text, /OLX search/);
  await run(msg("laptop"));
  assert.match(screen(net).body.text, /💰/);
  assert.ok(screen(net).body.link_preview_options.url || screen(net).body.reply_markup);
  assert.match((await kv.get("ui:error", "json")).description, /can't parse/);
});

test("simple look: no rich messages at all, and it can be switched back", async () => {
  const { run, net } = setup();
  await run(cb("m:look"));
  await run(msg("laptop"));
  assert.ok(!net.tg.some((c) => c.body.rich_message));
  await run(cb("m:look"));
  assert.ok(screen(net).body.rich_message);
});

test("ready-made free search, delivery subscribe sets subs index", async () => {
  const { run, kv } = setup();
  await run(cb("m:free"));
  const [s] = await st.getSearches(kv, 42);
  assert.equal(s.freeOnly, true);
  assert.equal(s.categoryId, 1151);
  await run(cb(`s:${s.id}:dv:1h`));
  const after = await st.getSearch(kv, 42, s.id);
  assert.equal(after.delivery, "1h");
  assert.equal(after.subscribedAt, NOW.toISOString());
  assert.deepEqual(await st.getSubs(kv), [`42:${s.id}`]);
});

test("instant delivery can be picked from the menu", async () => {
  const { run, kv, net } = setup();
  await run(cb("m:free"));
  const [s] = await st.getSearches(kv, 42);
  await run(cb(`s:${s.id}:deliv`));
  const kb = JSON.stringify(screen(net).body.reply_markup);
  assert.match(kb, /dv:instant/);
  await run(cb(`s:${s.id}:dv:instant`));
  assert.equal((await st.getSearch(kv, 42, s.id)).delivery, "instant");
  assert.ok(net.tg.some((c) => /Done — new listings: ⚡ instantly/.test(textOf(c))));
});

test("districts toggle and city lookup", async () => {
  const { run, net, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  await run(cb(`s:${s.id}:di:353`));
  assert.deepEqual((await st.getSearch(kv, 42, s.id)).location.districtNames, ["Mokotów"]);
  await run(cb(`s:${s.id}:city`));
  await run(msg("Nowhere"));
  assert.match(texts(net).at(-1), /couldn't find/);
  await run(msg("Piaseczno")); // two towns with that name: ask
  assert.match(texts(net).at(-1), /Which one/);
  await run(cb(`s:${s.id}:ct:1`));
  assert.equal((await st.getSearch(kv, 42, s.id)).location.cityId, 2);
  await run(cb(`s:${s.id}:city`));
  await run(msg("Kraków"));
  const loc = (await st.getSearch(kv, 42, s.id)).location;
  assert.equal(loc.cityId, 8959);
  assert.deepEqual(loc.districtIds, []);
});

test("category picker walks OLX's tree to any depth", async () => {
  const { run, net, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  await run(cb(`s:${s.id}:cat`));
  let kb = screen(net).body.reply_markup.inline_keyboard.flat().map((b) => b.text);
  assert.ok(kb.some((x) => x.startsWith("Elektronika")) && kb.some((x) => x.startsWith("Dom i Ogród")));
  assert.ok(!kb.some((x) => x.startsWith("Komputery")));
  await run(cb(`s:${s.id}:cp:99`));
  await run(cb(`s:${s.id}:cp:443`));
  kb = screen(net).body.reply_markup.inline_keyboard.flat();
  assert.ok(kb.some((b) => b.text.startsWith("Laptopy")));
  assert.match(screen(net).body.text, /Elektronika › Komputery/);
  const back = kb.find((b) => /Back/.test(b.text));
  assert.equal(back.callback_data, `s:${s.id}:cp:99`);
  await run(cb(`s:${s.id}:cp:1199`));
  await run(cb(`s:${s.id}:cp:3108`)); // leaf: picked straight away
  const after = await st.getSearch(kv, 42, s.id);
  assert.equal(after.categoryId, 3108);
  assert.equal(after.categoryName, "Elektronika › Komputery › Laptopy › Lenovo");
  await run(cb(`s:${s.id}:cs:443`));
  assert.equal((await st.getSearch(kv, 42, s.id)).categoryName, "Elektronika › Komputery");
});

test("delete asks, then removes", async () => {
  const { run, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  await run(cb(`s:${s.id}:del`));
  assert.equal((await st.getSearches(kv, 42)).length, 1);
  await run(cb(`s:${s.id}:delok`));
  assert.equal((await st.getSearches(kv, 42)).length, 0);
});

test("old bot buttons still answer", async () => {
  const { run, net } = setup();
  await run(cb("menu:offers"));
  assert.match(texts(net).at(-1), /OLX search/);
});

const kbOf = (net) => screen(net).body.reply_markup.inline_keyboard.flat();
const idxOf = (cat, key) => categoryFilters(cat).findIndex((x) => x.key === key);

test("search screen has 9 buttons; More holds real/excluded/rename/delete", async () => {
  const { run, net, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  const main = kbOf(net).map((b) => b.callback_data);
  assert.equal(main.length, 9);
  assert.ok(main.includes(`s:${s.id}:flt`) && main.includes(`s:${s.id}:loc`));
  assert.equal((await st.getSearch(kv, 42, s.id)).location.label, "Warszawa"); // default
  await run(cb(`s:${s.id}:flt`)); // no category yet: hint + the way to pick one
  assert.match(screen(net).body.text, /Pick a category/);
  assert.ok(kbOf(net).some((b) => b.callback_data === `s:${s.id}:cat`));
  await run(cb(`s:${s.id}:xtra`));
  const data = kbOf(net).map((b) => b.callback_data);
  for (const a of ["real", "excl", "ren", "del", "open"]) assert.ok(data.includes(`s:${s.id}:${a}`), a);
  await run(cb(`s:${s.id}:pr:free`));
  assert.equal((await st.getSearch(kv, 42, s.id)).freeOnly, true);
  const labels = kbOf(net).map((b) => b.text); // values are on the buttons
  assert.ok(labels.includes("💰 free only") && labels.includes("📍 Warszawa") && labels.includes("🔤 Keywords"));
  assert.doesNotMatch(textOf(screen(net)), /Warszawa/); // and not repeated above them
});

test("category tap on a leaf shows siblings + filters/up/clear, not the same screen", async () => {
  const { run, net, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  await run(cb(`s:${s.id}:cs:3108`));
  await run(cb(`s:${s.id}:cat`));
  const kb = kbOf(net);
  assert.ok(kb.some((b) => b.text.startsWith("✅ Lenovo")));
  assert.ok(!kb.some((b) => b.callback_data === `s:${s.id}:flt`)); // filters are their own button now
  for (const a of ["up", "cx"]) assert.ok(kb.some((b) => b.callback_data === `s:${s.id}:${a}`), a);
  assert.match(screen(net).body.text, /Laptopy › Lenovo/);
  await run(cb(`s:${s.id}:up`));
  assert.equal((await st.getSearch(kv, 42, s.id)).categoryId, 1199);
  await run(cb(`s:${s.id}:cx`));
  assert.equal((await st.getSearch(kv, 42, s.id)).categoryId, null);
  assert.ok(kbOf(net).some((b) => b.text.startsWith("Elektronika"))); // back to the top level
});

test("enum filter: tick a value, it is saved, shown and sent to OLX", async () => {
  const { run, net, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  await run(cb(`s:${s.id}:cs:1199`));
  await run(cb(`s:${s.id}:flt`));
  const i = idxOf(1199, "filter_enum_state");
  assert.ok(kbOf(net).some((b) => b.callback_data === `s:${s.id}:fk:${i}` && /Condition: any/.test(b.text)));
  await run(cb(`s:${s.id}:fk:${i}`));
  const v = categoryFilters(1199)[i].values.findIndex(([x]) => x === "new");
  await run(cb(`s:${s.id}:fv:${i}.${v}`));
  assert.deepEqual((await st.getSearch(kv, 42, s.id)).filters, { filter_enum_state: ["new"] });
  assert.ok(kbOf(net).some((b) => b.text === "✅ New"));
  await run(cb(`s:${s.id}:fv:${i}.${v}`)); // untick
  assert.deepEqual((await st.getSearch(kv, 42, s.id)).filters, {});
  await run(cb(`s:${s.id}:fv:${i}.${v}`));
  await run(cb(`s:${s.id}:open`));
  assert.match(textOf(screen(net)), /Condition<\/td><td><b>New/);
  await run(cb(`s:${s.id}:show`));
  assert.match(decodeURIComponent(net.olx.at(-1)), /filter_enum_state\[0\]=new/);
});

test("range filter: bad text re-asks, 40-70 saves, - clears; switching category prunes", async () => {
  const { run, net, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  await st.updateSearch(kv, 42, s.id, (x) => ({ ...x, categoryId: 15, categoryName: "Wynajem", filters: { filter_enum_rooms: ["two"] } }));
  const i = idxOf(15, "filter_float_m");
  await run(cb(`s:${s.id}:fk:${i}`));
  assert.match(texts(net).at(-1), /Area: send a range in m²/);
  await run(msg("big"));
  assert.match(texts(net).at(-1), /didn't get that/);
  await run(msg("40-70"));
  assert.deepEqual((await st.getSearch(kv, 42, s.id)).filters.filter_float_m, { from: 40, to: 70 });
  await run(cb(`s:${s.id}:fk:${i}`));
  await run(msg("-"));
  assert.equal((await st.getSearch(kv, 42, s.id)).filters.filter_float_m, undefined);
  await run(cb(`s:${s.id}:cs:1199`));
  assert.deepEqual((await st.getSearch(kv, 42, s.id)).filters, {});
});

test("long value lists page by 20 and callback data fits 64 bytes", async () => {
  const { run, net, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  await st.updateSearch(kv, 42, s.id, (x) => ({ ...x, categoryId: 183, categoryName: "BMW" }));
  const i = idxOf(183, "filter_enum_model");
  await run(cb(`s:${s.id}:fk:${i}`));
  let kb = kbOf(net);
  assert.ok(kb.some((b) => b.text === "▶️"));
  assert.equal(kb.filter((b) => /:fv:/.test(b.callback_data)).length, 20);
  await run(cb(`s:${s.id}:fk:${i}:2`));
  kb = kbOf(net);
  assert.ok(kb.some((b) => b.text === "◀️"));
  await run(cb(`s:${s.id}:flt`));
  for (const b of kbOf(net)) assert.ok(Buffer.byteLength(b.callback_data) <= 64, b.callback_data);
});

test("a listing names its place once; tapping it opens the map", async () => {
  const { offerView } = await import("../cloudflare/lib/format.js");
  const o = { title: "Rower", url: "https://x", city: "Warszawa", district: "Wola", priceLabel: "5 zł", createdAt: "2026-11-15T10:00:00Z" };
  const withMap = offerView({ ...o, map: { lat: 52, lon: 21, zoom: 13 } }, "en", NOW).rich;
  assert.match(withMap, /<summary>📍 Warszawa, Wola<\/summary><tg-map /);
  for (const html of [withMap, offerView(o, "en", NOW).rich]) assert.equal(html.match(/Warszawa/g).length, 1);
});

test("turning alerts on: one confirmation with the latest 3 matches, once", async () => {
  const { run, kv, net } = setup();
  await run(cb("m:new"));
  const [s] = await st.getSearches(kv, 42);
  await st.updateSearch(kv, 42, s.id, (x) => ({ ...x, realItemsOnly: false }));
  net.tg.length = 0;
  await run(cb(`s:${s.id}:dv:instant`));
  const sends = () => net.tg.filter((c) => /^send/.test(c.method));
  assert.equal(sends().length, 1);
  assert.match(textOf(sends()[0]), /3 latest matching/);
  assert.equal(textOf(sends()[0]).match(/<details/g).length, 3);
  assert.ok(sends()[0].body.message_effect_id);
  // choosing the same frequency again doesn't repeat it
  net.tg.length = 0;
  await run(cb(`s:${s.id}:dv:instant`));
  assert.equal(sends().length, 0);
  await run(cb(`s:${s.id}:dv:off`));
  assert.match(answer(net).text, /are off/);
});

test("changing what an active alert looks for restarts it from now", async () => {
  const { run, kv } = setup();
  await st.addSearch(kv, 42, st.newSearch({ id: "old00001", delivery: "instant", subscribedAt: "2026-10-01T00:00:00Z" }));
  await run(cb("s:old00001:ren")); await run(msg("My name"));
  assert.equal((await st.getSearch(kv, 42, "old00001")).subscribedAt, "2026-10-01T00:00:00Z");
  await run(cb("s:old00001:pr:-500"));
  const s = await st.getSearch(kv, 42, "old00001");
  assert.equal(s.priceTo, 500);
  assert.equal(s.subscribedAt, NOW.toISOString());
});

test("typed answers: asked and answered inside the menu message, the answer is tidied away", async () => {
  const { run, net, kv } = setup();
  await run(msg("/new"));
  const [s] = await st.getSearches(kv, 42);
  net.tg.length = 0;
  await run(cb(`s:${s.id}:kw`));
  await run(msg("rower"));
  assert.ok(!net.tg.some((c) => /^send/.test(c.method)));
  assert.equal(net.tg.at(-1).method, "deleteMessage");
  // asked, but then pressed something else: the next text is a new search
  await run(cb(`s:${s.id}:ren`));
  await run(cb("m:list"));
  await run(msg("sofa"));
  assert.equal((await st.getSearch(kv, 42, s.id)).name, "");
});

test("ready-made search isn't added twice; blank new searches don't pile up", async () => {
  const { run, kv } = setup();
  await run(cb("m:free")); await run(cb("m:free"));
  await run(cb("m:new")); await run(cb("m:new"));
  const list = await st.getSearches(kv, 42);
  assert.equal(st.savedOnly(list).length, 1);
  assert.equal(list.length, 2);
});

test("a category with over 100 entries is split into pages Telegram accepts", async () => {
  const { categoryKeyboard, currentCategoryKeyboard } = await import("../cloudflare/lib/format.js");
  const children = Array.from({ length: 108 }, (_, i) => ({ id: 1000 + i, name: `Make ${i}`, count: 1 }));
  const level = { id: 84, name: "Cars", path: "Cars", parentId: 5, children };
  const s = st.newSearch({ categoryId: 1100 });
  for (const kb of [categoryKeyboard(s, level, 0, "en"), categoryKeyboard(s, level, 2, "en"), currentCategoryKeyboard(s, level, undefined, "en")])
    assert.ok(kb.inline_keyboard.flat().length <= 60);
  assert.ok(currentCategoryKeyboard(s, level, undefined, "en").inline_keyboard.flat().some((b) => b.text.startsWith("✅ Make 100")));
});

test("something breaks: the button still gets an answer", async () => {
  const { run, net, kv } = setup();
  kv.put = async () => { throw new Error("KV down"); };
  await run(cb("m:new"));
  assert.match(answer(net).text, /went wrong/);
});

test("list has a 🗑 per search and 'clear all' (after confirming) removes everything", async () => {
  const { run, net, kv } = setup();
  await st.addSearch(kv, 42, st.newSearch()); await st.addSearch(kv, 42, st.newSearch());
  const list = await st.getSearches(kv, 42);
  await st.addSeen(kv, 42, list[0].id, [1]);
  await run(msg("/searches"));
  const kb = screen(net).body.reply_markup.inline_keyboard;
  assert.ok(kb[0].some((b) => b.callback_data === `s:${list[0].id}:del`));
  assert.ok(kb.flat().some((b) => b.callback_data === "m:clear"));
  await run(cb("m:clear"));
  assert.match(texts(net).at(-1), /Delete ALL/);
  assert.equal((await st.getSearches(kv, 42)).length, 2); // not yet
  await run(cb("m:clearok"));
  assert.equal((await st.getSearches(kv, 42)).length, 0);
  assert.equal((await st.getSeen(kv, 42, list[0].id)).length, 0);
  assert.deepEqual(await st.getSubs(kv), []);
});

test("listings stay plain; the ☰ Menu text button opens the menu and removes the old keyboard", async () => {
  const f = await import("../cloudflare/lib/format.js");
  assert.equal(f.offerKeyboard({ url: "https://x" }, "en").inline_keyboard[0].length, 1);
  const { run, net } = setup();
  await run(msg("☰ Menu"));
  assert.match(texts(net)[0], /OLX search/);
  const kb = screen(net).body.reply_markup;
  assert.equal(kb.remove_keyboard, true);
});
