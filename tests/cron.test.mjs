import test from "node:test";
import assert from "node:assert/strict";
import { fakeKV } from "./helpers/fake-kv.mjs";
import { fakeNet, textOf, cards } from "./helpers/fake-net.mjs";
import { runCron, MAX_OLX_PER_RUN, ALERT_AFTER_FAILS, SUBREQ_BUDGET } from "../cloudflare/lib/cron.js";
import * as st from "../cloudflare/lib/store.js";

function setup(opts) {
  const kv = fakeKV({ "lang:42": "en", "cmds:v3.0": "1" });
  const net = fakeNet(opts);
  let now = new Date("2026-11-16T01:07:00Z");
  const env = { OFFERS_KV: kv, BOT_TOKEN: "x", ADMIN_CHAT_ID: "999" };
  const deps = { fetchImpl: net.fetchImpl, now: () => now };
  return { kv, net, env, deps, advance: (min) => { now = new Date(now.getTime() + min * 60000); }, run: () => runCron(env, deps) };
}
const offersSent = cards;
const digests = (net) => net.tg.filter((c) => /<details/.test(textOf(c)));

test("due hourly search sends header + new listings once", async () => {
  const { kv, net, run, advance } = setup();
  // subscribed before the three newest fixture items were posted
  await st.addSearch(kv, 42, st.newSearch({ id: "aaaa1111", realItemsOnly: false, delivery: "1h", subscribedAt: "2026-11-14T00:00:00Z", lastRunAt: null }));
  const r = await run();
  assert.equal(r.checked, 1);
  assert.match(textOf(offersSent(net)[0]), /New for «New search»: 3/);
  assert.equal(offersSent(net).length, 3);
  assert.equal((await st.getSeen(kv, 42, "aaaa1111")).length, 3);
  net.tg.length = 0;
  advance(60);
  await run();
  assert.equal(offersSent(net).length, 0);
});

test("not due yet: no OLX call", async () => {
  const { kv, net, run } = setup();
  await st.addSearch(kv, 42, st.newSearch({ delivery: "1h", lastRunAt: "2026-11-16T00:40:00Z" }));
  await run();
  assert.equal(net.olx.length, 0);
});

test("repeated failing runs alert the admin once; success sends recovery once", async () => {
  const { kv, net, run, advance } = setup({ olxStatus: 403, olxBody: "<html>" });
  await st.addSearch(kv, 42, st.newSearch({ delivery: "1h" }));
  const adminMsgs = () => net.tg.filter((c) => c.body.chat_id === "999").map((c) => c.body.text);
  for (let i = 0; i < ALERT_AFTER_FAILS + 3; i++) { await run(); advance(60); }
  assert.equal(adminMsgs().length, 1);
  assert.match(adminMsgs()[0], new RegExp(`refused the last ${ALERT_AFTER_FAILS}`));
  net.olxStatus = 200;
  net.olxBody = (await import("./helpers/fake-net.mjs")).fixture;
  await run(); advance(60); await run();
  assert.equal(adminMsgs().length, 2);
  assert.match(adminMsgs()[1], /answers again/);
});

test("caps OLX calls per run", async () => {
  const { kv, net, run } = setup();
  for (let c = 0; c < 5; c++)
    for (let i = 0; i < 10; i++) await st.addSearch(kv, 100 + c, st.newSearch({ delivery: "1h", query: `q${c}-${i}` }));
  const r = await run();
  assert.equal(r.olxCalls, MAX_OLX_PER_RUN);
  assert.equal(net.olx.length, MAX_OLX_PER_RUN);
});

test("4 or more new listings come as one message; over 10 adds a 'more' button", async () => {
  const { fixture } = await import("./helpers/fake-net.mjs");
  const many = { data: Array.from({ length: 14 }, (_, i) => ({ ...fixture.data[3], id: 5000 + i, title: `Regał ${i}`, created_time: `2026-11-15T1${i % 10}:00:00+01:00` })) };
  const { kv, net, run } = setup({ olxBody: many });
  await st.addSearch(kv, 42, st.newSearch({ id: "many0001", delivery: "1h", realItemsOnly: false, subscribedAt: "2026-11-14T00:00:00Z" }));
  const r = await run();
  assert.equal(digests(net).length, 1);
  assert.equal(offersSent(net).length, 0);
  assert.equal(textOf(digests(net)[0]).match(/<details/g).length, 10);
  assert.match(textOf(digests(net)[0]), /and 4 more/);
  assert.match(JSON.stringify(digests(net)[0].body.reply_markup), /show:new/);
  assert.equal(r.sent, 10);
  assert.equal((await st.getSeen(kv, 42, "many0001")).length, 14);
});

test("the same ad posted twice is sent once", async () => {
  const { fixture } = await import("./helpers/fake-net.mjs");
  const two = { data: [1, 2].map((i) => ({ ...fixture.data[3], id: 5000 + i, user: { id: 9 }, created_time: `2026-11-15T1${i}:00:00+01:00` })) };
  two.data.push({ ...two.data[0], id: 5003, user: { id: 10 } }); // same words, another person
  const { kv, net, run } = setup({ olxBody: two });
  await st.addSearch(kv, 42, st.newSearch({ delivery: "instant", realItemsOnly: false, subscribedAt: "2026-11-14T00:00:00Z" }));
  await run(); await run();
  assert.equal(offersSent(net).length, 2);
});

test("person blocked the bot: checking stops, searches stay, /start brings alerts back", async () => {
  const { kv, net, run, env, deps } = setup({ blocked: true });
  await st.addSearch(kv, 42, st.newSearch({ delivery: "instant", realItemsOnly: false, subscribedAt: "2026-11-14T00:00:00Z" }));
  await run();
  assert.equal(net.tg.filter((c) => /^send/.test(c.method)).length, 1);
  assert.deepEqual(await st.getSubs(kv), []);
  const { handleUpdate } = await import("../cloudflare/lib/bot.js");
  await handleUpdate({ message: { chat: { id: 42 }, text: "/start" } }, env, deps);
  assert.equal((await st.getSubs(kv)).length, 1);
});

test("Telegram says slow down: nothing is marked as sent, a daily search stays due", async () => {
  const { kv, net, run, deps } = setup();
  await st.addSearch(kv, 42, st.newSearch({ id: "slow0001", delivery: "daily", realItemsOnly: false, subscribedAt: "2026-11-14T00:00:00Z", lastRunAt: null }));
  const real = deps.fetchImpl;
  deps.fetchImpl = async (u, i) => (/send(Rich)?Message|sendPhoto/.test(u) ? Response.json({ ok: false, error_code: 429, description: "Too Many Requests" }) : real(u, i));
  deps.now = () => new Date("2026-11-16T10:00:00Z");
  await run();
  assert.deepEqual(await st.getSeen(kv, 42, "slow0001"), []);
  assert.equal((await st.getSearch(kv, 42, "slow0001")).lastRunAt, null);
  deps.fetchImpl = real;
  await run();
  assert.equal(offersSent(net).length, 3);
  assert.ok((await st.getSearch(kv, 42, "slow0001")).lastRunAt);
});

test("an edit made while alerts are being sent is not overwritten", async () => {
  const { kv, run, deps } = setup();
  await st.addSearch(kv, 42, st.newSearch({ id: "race0001", delivery: "1h", realItemsOnly: false, subscribedAt: "2026-11-14T00:00:00Z" }));
  const real = deps.fetchImpl;
  let edited = false;
  deps.fetchImpl = async (u, i) => {
    if (/sendRichMessage/.test(u) && !edited) { edited = true; await st.updateSearch(kv, 42, "race0001", (s) => ({ ...s, name: "Edited" })); }
    return real(u, i);
  };
  await run();
  const s = await st.getSearch(kv, 42, "race0001");
  assert.equal(s.name, "Edited");
  assert.ok(s.lastRunAt);
});

test("a fresh subscription is checked at the very next hourly run", async () => {
  const { kv, run } = setup();
  await st.addSearch(kv, 42, st.newSearch({ delivery: "1h", subscribedAt: "2026-11-16T00:50:00Z", lastRunAt: null }));
  const r = await run(); // now = 01:07Z, 17 min after subscribing
  assert.equal(r.checked, 1);
});

test("instant search runs every tick without saving lastRunAt", async () => {
  const { kv, net, run, advance } = setup();
  await st.addSearch(kv, 42, st.newSearch({ id: "inst0001", realItemsOnly: false, delivery: "instant", subscribedAt: "2026-11-14T00:00:00Z" }));
  const before = kv.puts;
  await run();
  assert.equal(offersSent(net).length, 3);
  const afterFirst = kv.puts;
  assert.equal(afterFirst - before, 4); // seen ids + first OLX health note + heartbeat + commands version (once)
  for (let i = 0; i < 5; i++) { advance(3); await run(); }
  assert.equal(net.olx.length, 6); // checked on every tick
  assert.equal(offersSent(net).length, 3); // nothing sent twice
  assert.equal(kv.puts, afterFirst); // quiet ticks write nothing
  assert.equal((await st.getSearch(kv, 42, "inst0001")).lastRunAt, null);
});

test("identical searches from different people share one OLX fetch", async () => {
  const { kv, net, run } = setup();
  for (const chat of [42, 43, 44])
    await st.addSearch(kv, chat, st.newSearch({ realItemsOnly: false, delivery: "instant", subscribedAt: "2026-11-14T00:00:00Z" }));
  const r = await run();
  assert.equal(net.olx.length, 1);
  assert.equal(r.checked, 3);
  assert.equal(offersSent(net).length, 9); // each person still gets their 3
});

test("stays within the per-run fetch budget and sends the rest next run", async () => {
  const { fixture } = await import("./helpers/fake-net.mjs");
  const many = { data: Array.from({ length: 10 }, (_, i) => ({ ...fixture.data[3], id: 7000 + i, title: `Regał ${i}`, created_time: `2026-11-15T1${i}:00:00+01:00` })) };
  const { kv, net, run, advance } = setup({ olxBody: many });
  for (let c = 0; c < 8; c++)
    await st.addSearch(kv, 200 + c, st.newSearch({ realItemsOnly: false, delivery: "instant", query: `x${c}`, subscribedAt: "2026-11-14T00:00:00Z" }));
  const r1 = await run();
  assert.ok(r1.subrequests <= SUBREQ_BUDGET, `used ${r1.subrequests}`);
  for (let i = 0; i < 4; i++) { advance(3); const r = await run(); assert.ok(r.subrequests <= SUBREQ_BUDGET); }
  assert.equal(digests(net).length, 8); // all 8 people got their 10 in one message, once
});
