// Understanding what people type: price ranges, and whole searches such as
// "thinkpad t480 do 1500" (in any of the bot's languages).

const num = (s, k) => Math.round(Number(s.replace(/[\s .]/g, "").replace(",", ".")) * (k ? 1000 : 1));
const N = "(\\d{1,3}(?:[\\s .]\\d{3})+|\\d+)\\s*(k|tys\\.?|тыс\\.?|тис\\.?)?\\s*(?:zł|zl|pln|зл|злотых)?\\.?";
// No "max"/"min" here: "iphone 15 pro max 256" is a phone. The price question takes them.
const TO = "(?:do|up to|under|below|до|да|bis|unter|<=?|≤)";
const FROM = "(?:od|from|above|over|от|від|ад|ab|über|>=?|≥)";
const START = "(?:^|\\s)";
const RE_BOTH = new RegExp(`${START}${FROM}\\s*${N}\\s*${TO}\\s*${N}$`, "iu");
const RE_TO = new RegExp(`${START}${TO}\\s*${N}$`, "iu");
const RE_FROM = new RegExp(`${START}${FROM}\\s*${N}$`, "iu");
const RE_RANGE = new RegExp(`${START}(\\d+)()\\s*[-–—]\\s*${N}$`, "iu");
const RE_FREE = /(?:^|\s)(?:za darmo|for free|free|gratis|kostenlos|umsonst|бесплатно|безкоштовно|бясплатна)$/iu;

const order = (from, to) => (from != null && to != null && from > to ? { from: to, to: from } : { from, to });

// "500" from 500 · "100-500" · "-1500" up to · "do 1500" · "-" clears · null = not understood
export function parsePrice(text) {
  const raw = String(text || "").trim();
  if (raw === "-" || raw === "–") return { from: null, to: null };
  const s = raw.toLowerCase().replace(/z[łl]/g, "").replace(/(\d)[\s .](?=\d{3}\b)/g, "$1").trim();
  let m = s.match(/^(\d+)$/);
  if (m) return { from: Number(m[1]), to: null };
  m = s.match(/^(\d+)?\s*[-–—]\s*(\d+)?$/);
  if (m && (m[1] != null || m[2] != null)) return order(m[1] != null ? Number(m[1]) : null, m[2] != null ? Number(m[2]) : null);
  const q = parseQuick(raw.replace(/^(?:max|maks)\.?\s*(?=\d)/i, "do ").replace(/^min\.?\s*(?=\d)/i, "od "));
  return !q.query && (q.priceFrom != null || q.priceTo != null) ? { from: q.priceFrom, to: q.priceTo } : null;
}

// "thinkpad t480 do 1500" -> { query, priceFrom, priceTo, freeOnly }.
// The price is read only at the very end, and only from 20 zł up, so
// "etui do iphone 13" and "opony do 16" stay plain words.
export function parseQuick(text) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  const out = (query, from = null, to = null, freeOnly = false) => {
    const p = order(from, to);
    return { query: query.trim().slice(0, 100), priceFrom: p.from, priceTo: p.to, freeOnly };
  };
  let m = s.match(RE_FREE);
  if (m) return out(s.slice(0, m.index), null, null, true);
  m = s.match(RE_BOTH);
  if (m) return out(s.slice(0, m.index), num(m[1], m[2]), num(m[3], m[4]));
  m = s.match(RE_RANGE);
  // "iphone 12-13" is a model and "128-256" a memory size; "ps5 1500-2500" a price.
  if (m && num(m[1]) >= 20 && num(m[3], m[4]) >= 100 && ![128, 256, 512].includes(num(m[3], m[4]))) return out(s.slice(0, m.index), num(m[1], m[2]), num(m[3], m[4]));
  m = s.match(RE_TO);
  if (m && num(m[1], m[2]) >= 20) return out(s.slice(0, m.index), null, num(m[1], m[2]));
  m = s.match(RE_FROM);
  if (m && num(m[1], m[2]) >= 20) return out(s.slice(0, m.index), num(m[1], m[2]));
  return out(s);
}
