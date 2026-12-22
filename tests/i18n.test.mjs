import test from "node:test";
import assert from "node:assert/strict";
import { I18N } from "../cloudflare/lib/i18n.js";
import { offerCaption, searchKeyboard, deliveryKeyboard } from "../cloudflare/lib/format.js";
import * as f from "../cloudflare/lib/format.js";
import { normalizeOffer } from "../cloudflare/lib/olx.js";
import { newSearch } from "../cloudflare/lib/store.js";

test("every key exists in all languages with same type", () => {
  for (const [lang, table] of Object.entries(I18N)) {
    for (const [k, v] of Object.entries(I18N.en)) {
      assert.ok(k in table, `${lang} missing ${k}`);
      assert.equal(typeof table[k], typeof v, `${lang}.${k} type`);
    }
  }
});
test("caption escapes HTML and stays under 1024", () => {
  const o = { title: "<b>x</b>" + "a".repeat(300), createdAt: "2026-11-15T10:00:00Z", priceLabel: "1 500 zł", city: "Warszawa" };
  const c = offerCaption(o, "en", new Date("2026-11-15T11:00:00Z"));
  assert.ok(!c.includes("<b>x</b>"));
  assert.ok(c.length <= 1024);
  assert.match(c, /11:00 · 60 min ago|1 h ago/);
});
test("callback data fits 64 bytes", () => {
  const s = newSearch({ delivery: "daily" });
  for (const kb of [searchKeyboard(s, "be"), deliveryKeyboard(s, "de")])
    for (const row of kb.inline_keyboard) for (const b of row)
      if (b.callback_data) assert.ok(Buffer.byteLength(b.callback_data) <= 64, b.callback_data);
});

test("rich HTML is balanced and escaped in every language and look", () => {
  const VOID = /^(br|img|tg-map)$/;
  const check = (html, where) => {
    const stack = [];
    for (const [, close, tag] of html.matchAll(/<(\/?)([a-z0-9-]+)[^>]*>/g)) {
      if (VOID.test(tag)) continue;
      if (close) assert.equal(stack.pop(), tag, `${where}: </${tag}>`); else stack.push(tag);
    }
    assert.deepEqual(stack, [], where);
    assert.ok(!html.includes("undefined") && !html.includes("[object"), where);
  };
  const o = normalizeOffer({ id: 1, url: "https://www.olx.pl/d/oferta/x-CID99-ID1.html?a=1&b=2", title: 'TV 50" <b>LG</b> & co', created_time: "2026-11-15T10:00:00Z", description: "a &quot;b&quot; <br> c",
    params: [{ key: "price", value: { value: 5, type: "price", label: "5 zł", previous_label: "9 zł" } }, { key: "state", name: "Stan", type: "select", value: { label: "Używane" } }],
    photos: [{ link: "https://x/a;s={width}x{height}" }, { link: "https://x/b;s={width}x{height}" }], map: { lat: 52.1, lon: 21, zoom: 13 }, location: { city: { name: "Warszawa" } } });
  const now = new Date("2026-11-15T11:00:00Z");
  const s = newSearch({ query: "<x> & y", delivery: "daily", excludeWords: ["a", "<b"], categoryId: 15, filters: { filter_enum_rooms: ["two"] } });
  for (const lang of Object.keys(I18N)) {
    const views = { search: f.searchView(s, lang), ask: f.searchView(s, lang, { ask: I18N[lang].pick_deliv }), main: f.mainView([s], lang), empty: f.listView([], lang), list: f.listView([s], lang),
      offer: f.offerView(o, lang, now, "k"), results: f.resultsListView(s, [o, o], lang, now), digest: f.digestView([o, o], "a\nb", lang, now, "more") };
    for (const [name, v] of Object.entries(views)) { check(v.rich, `${lang} ${name} rich`); check(v.text, `${lang} ${name} text`); assert.ok(!v.rich.includes("<x>") && !v.rich.includes("<b>LG")); }
  }
});
