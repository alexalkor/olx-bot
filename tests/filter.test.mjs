import test from "node:test";
import assert from "node:assert/strict";
import { matchesSearch, selectNew, junkReason, FREE_STUFF_EXCLUDES } from "../cloudflare/lib/filter.js";

const o = (id, title, extra = {}) => ({ id, title, description: "", createdAt: "2026-11-15T10:00:00Z", priceValue: 1000, isFree: false, ...extra });

test("real-items-only drops parts, keeps them when off", () => {
  const off = o(1, "Matryca do laptopa Lenovo");
  assert.equal(matchesSearch(off, { realItemsOnly: true }), false);
  assert.equal(matchesSearch(off, { realItemsOnly: false }), true);
  assert.equal(matchesSearch(o(2, "Laptop Lenovo ThinkPad T480"), { realItemsOnly: true }), true);
});
test("accent-free stems match accented text", () => {
  assert.equal(matchesSearch(o(1, "Laptop na części"), { realItemsOnly: true }), false);
  assert.equal(matchesSearch(o(1, "Laptop", { description: "Uszkodzona matryca, nie działa" }), { realItemsOnly: true }), false);
  assert.equal(matchesSearch(o(1, "Laptop", { description: "bateria trzyma 5h" }), { realItemsOnly: true }), true);
});
test("excluded words are case-insensitive, title or description", () => {
  const s = { excludeWords: ["dell"] };
  assert.equal(matchesSearch(o(1, "Laptop DELL Latitude"), s), false);
  assert.equal(matchesSearch(o(1, "Laptop", { description: "jak dell" }), s), false);
  assert.equal(matchesSearch(o(1, "Laptop HP"), s), true);
});
test("price bounds with ~10% slack; unknown price passes", () => {
  const s = { priceFrom: 500, priceTo: 1500 };
  assert.equal(matchesSearch(o(1, "a", { priceValue: 449 }), s), false);
  assert.equal(matchesSearch(o(1, "a", { priceValue: 1601 }), s), false);
  assert.equal(matchesSearch(o(1, "a", { priceValue: 460 }), s), true);
  assert.equal(matchesSearch(o(1, "a", { priceValue: 1590 }), s), true);
  assert.equal(matchesSearch(o(1, "a", { priceValue: 900 }), s), true);
  assert.equal(matchesSearch(o(1, "a", { priceValue: 111 }), { priceTo: 100 }), false);
  // big limits get 5%: 3500 -> up to 3675
  assert.equal(matchesSearch(o(1, "a", { priceValue: 3650 }), { priceTo: 3500 }), true);
  assert.equal(matchesSearch(o(1, "a", { priceValue: null }), s), true);
});
test("free-stuff excludes catch pets and baby items", () => {
  const s = { excludeWords: FREE_STUFF_EXCLUDES };
  assert.equal(matchesSearch(o(1, "Oddam kotka"), s), false);
  assert.equal(matchesSearch(o(1, "Łóżeczko dziecięce"), s), false);
  assert.equal(matchesSearch(o(1, "Oddam szafę"), s), true);
});
test("selectNew drops seen and old, sorts newest first, dedupes", () => {
  const list = [
    o(1, "a", { createdAt: "2026-11-15T08:00:00Z" }),
    o(2, "b", { createdAt: "2026-11-15T12:00:00Z" }),
    o(3, "c", { createdAt: "2026-11-01T12:00:00Z" }),
    o(2, "b", { createdAt: "2026-11-15T12:00:00Z" }),
    o(4, "d", { createdAt: "2026-11-15T09:00:00Z" }),
  ];
  const r = selectNew(list, [4], {}, { since: "2026-11-10T00:00:00Z" });
  assert.deepEqual(r.map((x) => x.id), [2, 1]);
});

test("real items only reads context, not single words", () => {
  const real = (title, description = "") => matchesSearch(o(1, title, { description }), { realItemsOnly: true });
  // real items that mention accessory / trade words
  for (const t of [
    "Konsola PS5 + pad + ładowarka do padów",
    "PlayStation 5 Slim z napędem, ładowarka, 2 pady",
    "Laptop Dell, bateria trzyma 5h",
    "Zasilacz ATX Corsair 650W",
    "Klawiatura mechaniczna Logitech G Pro",
    "PS5 możliwa wymiana na Xbox",
    "Sony PlayStation 5 po serwisie, czyszczona",
    "iPhone 13 bez uszkodzeń, bateria 89%",
    "Konsola nieuszkodzona, stan idealny",
    "PS5 kupiona w Media Expert, gwarancja",
    "Drone DJI Mini 4 Pro + 3 baterie",
    // real OLX titles, 2026-12-04
    "PS5 PRO 2TB + ładowarka do pada (REZERWACJA)",
    "Playstation 4 Pro + dwa pady i ładowarka",
    "Bateria 100% iPhone 13 Pro 128gb Gold Idealny",
    "iPhone 13 128 GB (PRODUCT  RED) Bateria 76%  Pudełko+Kabel+Etui magsafe",
    "Dell Latitude E7440 i5-4300U | 4 GB RAM | HDD 1 TB | 2 baterie + Zasilacz",
    "Godfall - PS 5 - Możliwa Wymiana - Sklep - Wolumen",
  ]) assert.equal(real(t), true, t);
  // "błyskawicznie uruchamia się" / "w dobrym stanie działa" are not "nie ..."
  assert.equal(real("Macbook Air", "laptop działa błyskawicznie, uruchamia się w kilka sekund"), true);
  assert.equal(real("GTA 5 PS4", "gra w bardzo dobrym stanie działa"), true);
  assert.equal(real("PS5", "Sprzedam bo kupiłem nowszą. Przy zakupie dostałem pad."), true);
  assert.equal(real("PS5 Slim", "Pudełko lekko uszkodzone, konsola sprawna"), true);
  // parts, accessories for something, services, buy requests, broken
  for (const t of [
    "Ładowarka do laptopa Dell 65W",
    "Bateria do iPhone 13",
    "Oryginalna obudowa PS5 biała",
    "Etui do iPhone 15 Pro",
    "Matryca 15,6 do laptopa",
    "Płyta główna PS5 CFI-1216",
    "Kupię PS5 za gotówkę",
    "Skup konsol PS4 PS5",
    "Naprawa konsol PS5 HDMI",
    "Wymiana pasty termicznej PS5",
    "PS5 na części",
    "PlayStation 5 uszkodzona",
    "iPhone 12 zbity ekran",
    "PS5 nie działa HDMI",
    // real OLX titles, 2026-12-04
    "Bateria iPhone 13 Pro Max Oryginalna",
    "Etui Guess 4g Triangle Logo Cardslot na iPhone 13 - niebieskie",
    "Spigen Liquid Cristal Apple iPhone 13 case etui Tamka 22/24 Sklep",
    "Zasilacz HP laptop 45W 60W 90W 120W oryginalny 7,4mm 4,5mm",
    "Dolna obudowa do Acer Nitro 5 AN515-55 gen.10",
    "PS5/ Xbox - Wymiana ciekłego metalu na PTM7950",
    "Ładowarka sieciowa APPLE MGTU4ZM-A 40W USB-C",
    "Szukam laptopa gamingowego do 500 zł",
  ]) assert.equal(real(t), false, t);
  assert.equal(real("Konsola PS5", "Konsola nie włącza się, do naprawy"), false);
});

test("real sales mentioning skup or 'części pierwsze' stay; buy requests and shops starting with skup go", () => {
  assert.equal(junkReason({ title: "Xbox Series S 512GB, Skup/Sprzedaż", description: "" }), null);
  assert.equal(junkReason({ title: "Pad Xbox Series X - Skup Sprzedaż", description: "" }), null);
  assert.equal(junkReason({ title: "Kontroler DualSense po serwisie", description: "Rozebrany na części pierwsze, wyczyszczony, w pełni sprawny" }), null);
  assert.ok(junkReason({ title: "Skup konsol PS5 Xbox", description: "" }));
  assert.ok(junkReason({ title: "Kupię PS5", description: "" }));
  assert.ok(junkReason({ title: "Szukam Xbox Series S", description: "" }));
  assert.ok(junkReason({ title: "Xbox One do naprawy", description: "" }));
});

import { listView, listKeyboard } from "../cloudflare/lib/format.js";
test("searches list shows bell icon and details; delete button stays a bare emoji", () => {
  const s = [{ id: "a", query: "ps5", categoryId: 1, categoryName: "Konsole", priceTo: 1500, delivery: "instant", location: { label: "Warszawa, Mazowieckie" } }, { id: "b", query: "xbox", delivery: "off" }];
  s[0].location.cityId = 1;
  const txt = listView(s, "en").text;
  assert.match(txt, /🔔 <b>ps5<\/b>\s+Konsole · .*1500.* · Warszawa/);
  assert.match(txt, /🔕 <b>xbox/);
  assert.equal(listKeyboard(s, "en").inline_keyboard[0][1].text, "🗑");
});

test("list bottom: New search + Clear all side by side, Menu alone last", () => {
  const two = [{ id: "a", query: "x" }, { id: "b", query: "y" }];
  const rows = listKeyboard(two, "en").inline_keyboard;
  assert.equal(rows.at(-2).length, 2);
  assert.equal(rows.at(-2)[1].callback_data, "m:clear");
  assert.deepEqual(rows.at(-1).map((b) => b.callback_data), ["m:menu"]);
  const one = listKeyboard([two[0]], "en").inline_keyboard;
  assert.equal(one.at(-2).length, 1);
});

test("excluded words match from the start of a word; excluding animals skips OLX's animal section", async () => {
  const { matchesSearch, FREE_STUFF_EXCLUDES } = await import("../cloudflare/lib/filter.js");
  const s = { freeOnly: true, excludeWords: FREE_STUFF_EXCLUDES };
  const ok = (title, rootCategoryId = 628) => matchesSearch({ title, description: "", isFree: true, priceValue: 0, rootCategoryId }, s);
  assert.equal(ok("Ławka do szkoty"), true); // "kot" inside a word
  assert.equal(ok("Kotek szuka domu"), false);
  assert.equal(ok("Lira szuka domu", 103), false); // no animal word, but an animal ad
  assert.equal(matchesSearch({ title: "Laptop nieuszkodzony", description: "" }, { excludeWords: ["uszkodzony"] }), true);
  assert.equal(matchesSearch({ title: "Продам собаку", description: "" }, { excludeWords: ["собак"] }), false);
  assert.equal(matchesSearch({ title: "Dell/HP zestaw", description: "" }, { excludeWords: ["hp"] }), false);
});
