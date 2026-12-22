// Matching rules applied after OLX returns results. OLX itself can't exclude
// words, so "real items only" and the user's excluded words live here.
// Add words to these lists freely: they are matched as lowercase,
// accent-free substrings ("uszkodz" catches uszkodzony/uszkodzona/...).

// "Real items only" reads context, not single words: "PS5 + ładowarka" or
// "laptop, bateria trzyma 5h" are real items; "Ładowarka do laptopa",
// "Kupię PS5" or "Naprawa konsol" are not. All words are lowercase and
// accent-free ("uszkodz" catches uszkodzony/uszkodzona/...). Add freely.

// The listing IS a part when its title starts with one of these.
export const PART_START = [
  "matryc", "plyta glowna", "plyty glowne", "zawias", "tasma", "obudow",
  "czesci", "czesc", "korpus", "dekiel", "klapa", "naped do", "dysk do", "ekran do",
  "wyswietlacz do", "glosnik do", "port ladowania", "gniazdo ladowania",
];
// Accessories: the listing is one when the title starts with these AND says
// what it's for ("... do X" / "dla X" / "pod X") or names a device (iPhone,
// laptop, PS5...) before any "+" or ",". "Zasilacz Corsair 650W" or
// "Klawiatura Logitech" stay (they're items themselves), and so does
// "Bateria 100% iPhone 13" (a battery health number = a phone for sale).
export const ACCESSORY_START = [
  "bateri", "akumulator", "ladowark", "zasilacz", "klawiatur", "wentylator",
  "chlodzeni", "kabel", "przewod", "etui", "pokrowiec", "case", "szklo", "szkielko",
  "folia", "uchwyt", "stojak", "nakladk", "gumki", "grip", "skin", "naklejk", "stacja ladujaca",
  "wyswietlacz", "ekran", "szybka", "panel dotykowy", "digitizer", "zestaw ochronny", "plecki",
];
// Cases and screen protectors anywhere in the main part of the title.
export const ACCESSORY_ANYWHERE = ["etui", "pokrowiec", "szklo hartowane", "folia ochronna", "case do", "case na"];
// Devices: an accessory title naming one of these is "for" that device.
export const DEVICES = [
  "iphone", "ipad", "macbook", "apple", "samsung", "galaxy", "xiaomi", "redmi", "huawei", "motorola",
  "pixel", "oppo", "realme", "laptop", "notebook", "dell", "lenovo", "thinkpad", "asus", "acer", "hp",
  "elitebook", "probook", "toshiba", "msi", "ps3", "ps4", "ps5", "playstation", "xbox", "nintendo",
  "switch", "dualsense", "dualshock", "pad", "pada", "telefon", "smartfon", "tablet",
];
// "wymiana" is a repair service only when followed by what gets replaced
// ("Wymiana ekranu"), not "możliwa wymiana" (trade possible).
export const REPAIR_AFTER_WYMIANA = [
  "ekran", "bateri", "matryc", "pasty", "ciekl", "plyty", "gniazd", "szybk", "wyswietlacz",
  "obudow", "termopad", "napedu", "portu", "hdmi",
];
// Services and buy/trade requests: title starts with these...
export const SERVICE_START = [
  "naprawa", "naprawy", "naprawiam", "serwis", "wymiana", "wymienie", "usluga",
  "uslugi", "skup", "skupuje", "kupie", "kupimy", "odkupie", "zamienie", "zamiana",
  "szukam", "poszukuje", "wynajme", "wynajem", "wypozycz", "przerobka", "modyfikacja",
];
// ...or has one of these as a whole word anywhere in the title. "skup" is only
// checked at the start: "Xbox Series S ... Skup/Sprzedaż" is a real sale.
export const SERVICE_WORDS = [
  "kupie", "odkupie", "skupuje", "naprawa", "naprawy", "serwis", "usluga", "uslugi", "szukam",
];
// Broken items, in the title. Ignored when negated ("bez uszkodzeń",
// "nieuszkodzony", "nie pęknięty").
export const BROKEN_TITLE = [
  "na czesci", "uszkodz", "zepsut", "nie dziala", "niedzialaj", "do naprawy",
  "pekniet", "zbit", "nie wlacza", "nie laduje", "zablokowan", "blokada icloud", "icloud lock",
];
// Clear "this item is broken" phrases in the description (only strong ones:
// "pudełko lekko uszkodzone" shouldn't drop a working console).
export const BROKEN_DESC = [
  "na czesci", "do naprawy", "nie wlacza sie", "nie uruchamia sie", "nie dziala", "zablokowany na icloud", "blokada icloud",
];
// The old free-stuff scraper's exclusions (pets, baby items, food). Used by
// the ready-made "Free stuff - Warsaw" search as its excluded words.
export const FREE_STUFF_EXCLUDES = [
  "zwierz", "pies", "psa", "kot", "kotek", "szczenia", "klatk", "akwari", "karma",
  "niemowl", "ubranka", "lozeczk", "kojec", "przewijak", "fotelik", "wozek",
  "krzeselko do karmienia", "rowerek", "dla dziecka", "dzieciec",
  "jedzeni", "zywnosc", "spozywcz",
];

export function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ");
}

// Does any stem start a word in the text? "kot" catches kot/kotek/kotka but not
// "szkoty"; "uszkodzony" doesn't catch "nieuszkodzony".
function hasAny(text, stems) {
  const plain = (x) => ` ${norm(x).replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `; // any alphabet
  const t = plain(text);
  return stems.some((s) => { const w = plain(s).trim(); return w && t.includes(" " + w); });
}

// OLX's own "Zwierzęta" section. Excluding "zwierz…" skips it whole: adoption
// ads rarely say "pies" or "kot" ("Lira szuka domu", "młody kocurek").
const ANIMALS_ROOT = 103;
const excludesAnimals = (list) => list.some((w) => norm(w).trim().startsWith("zwierz"));

// Title as plain words: letters/digits only, single spaces.
function words(text) {
  return " " + norm(text).replace(/[^a-z0-9+,/|]+/g, " ").replace(/\s+/g, " ").trim() + " ";
}
const LEAD = /^(?:(?:dolna|gorna|dolny|gorny|tylna|tylny|przednia|przedni|nowy|nowa|nowe|nowka|oryginalny|oryginalna|oryginalne|oryginal|org|orginalna|orginalny|zamiennik|zamienna|zamienny|uniwersalny|uniwersalna|szybka|szybki|mocny|mocna|sprawny|sprawna|sprawne|dobra|dobry|tania|tani|super|okazja|sprzedam|oddam|sprzedaz)\s+)+/;
function stripLead(t) {
  return t.trim().replace(/^[+,/|\s]+/, "").replace(LEAD, "");
}
// Is there a non-negated occurrence of stem in t?
function hasPositive(t, stem) {
  let i = t.indexOf(stem);
  while (i >= 0) {
    // Whole-word start only: "błyskawicznie uruchamia się" is not "nie uruchamia się".
    if (i > 0 && t[i - 1] !== " ") { i = t.indexOf(stem, i + 1); continue; }
    const before = t.slice(Math.max(0, i - 6), i);
    if (!/(?:bez |brak |nie ?|zadnych |zadnego )$/.test(before)) return true;
    i = t.indexOf(stem, i + 1);
  }
  return false;
}

// Why a listing isn't a "real item" (for tests/debugging), or null if it is.
export function junkReason(offer) {
  const title = words(offer.title || "");
  const head = stripLead(title);
  // The main item = title up to the first "+", ",", "/", "|", " z " / " i " / " oraz ".
  const main = head.split(/[+,/|]| z | i | oraz | w zestawie | plus /)[0].trim() + " ";
  for (const s of PART_START) if (head.startsWith(s)) return `part:${s}`;
  for (const s of ACCESSORY_START) {
    if (!head.startsWith(s)) continue;
    const rest = main.slice(s.length).replace(/^[a-z]* /, " ");
    if (/^ \d+ ?%?/.test(rest)) continue; // "Bateria 100% iPhone 13"
    if (/ (do|dla|pod|na) /.test(main) || DEVICES.some((d) => main.includes(` ${d} `))) return `accessory:${s}`;
  }
  for (const s of ACCESSORY_ANYWHERE) if (` ${main}`.includes(` ${s}`)) return `accessory:${s}`;
  for (const s of REPAIR_AFTER_WYMIANA) if (title.includes(` wymiana ${s}`)) return `service:wymiana ${s}`;
  for (const s of SERVICE_START) if (head.startsWith(s + " ") || head === s) return `service:${s}`;
  for (const s of SERVICE_WORDS) if (title.includes(` ${s} `)) return `service:${s}`;
  for (const s of BROKEN_TITLE) if (hasPositive(title, s)) return `broken:${s}`;
  // "rozebrany na części pierwsze" = taken apart for cleaning, not "for parts".
  const desc = words(offer.description || "").replace(/ na czesci pierwsz\w*/g, " ");
  for (const s of BROKEN_DESC) if (hasPositive(desc, s)) return `broken-desc:${s}`;
  return null;
}

// Price slack: listings a little outside the chosen range still count: 10% up
// to 1000 zł, then 100 zł, then 5% when that's more (from 2000 zł).
export function priceSlack(v) {
  const n = Math.abs(v);
  return Math.round(Math.max(Math.min(100, n * 0.1), n * 0.05));
}
export function priceBounds(search) {
  return {
    from: search.priceFrom != null ? Math.max(0, search.priceFrom - priceSlack(search.priceFrom)) : null,
    to: search.priceTo != null ? search.priceTo + priceSlack(search.priceTo) : null,
  };
}

export function matchesSearch(offer, search) {
  const dIds = (search.location && search.location.districtIds) || [];
  if (dIds.length > 1 && offer.districtId != null && !dIds.includes(offer.districtId)) return false;
  const title = offer.title || "";
  const both = title + " " + (offer.description || "");
  if (search.realItemsOnly && junkReason(offer)) return false;
  if (search.excludeWords && search.excludeWords.length) {
    if (hasAny(both, search.excludeWords)) return false;
    if (offer.rootCategoryId === ANIMALS_ROOT && excludesAnimals(search.excludeWords)) return false;
  }
  if (search.freeOnly) {
    if (offer.isFree === false && offer.priceValue) return false;
  } else if (offer.priceValue != null) {
    const b = priceBounds(search);
    if (b.from != null && offer.priceValue < b.from) return false;
    if (b.to != null && offer.priceValue > b.to) return false;
  }
  return true;
}

export function selectNew(offers, seenIds, search, { since } = {}) {
  const seen = new Set((seenIds || []).map(Number));
  const sinceMs = since ? Date.parse(since) : null;
  const out = [];
  const ids = new Set();
  for (const o of offers) {
    if (seen.has(Number(o.id)) || ids.has(o.id)) continue;
    if (sinceMs && Date.parse(o.createdAt) < sinceMs) continue;
    if (!matchesSearch(o, search)) continue;
    ids.add(o.id);
    out.push(o);
  }
  out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  // The same ad posted several times by one seller: keep the newest, remember the others' ids
  // (`dupes`) so they are marked as sent together with it.
  const byAd = new Map();
  for (const o of out) {
    const key = o.sellerId ? `${o.sellerId}|${norm(o.title).trim()}|${o.priceLabel}` : `id:${o.id}`;
    const first = byAd.get(key);
    if (first) (first.dupes ||= []).push(o.id); else byAd.set(key, o);
  }
  return [...byAd.values()];
}

// Listing ids to remember as sent, repeated ads included.
export const sentIds = (offers) => offers.flatMap((o) => [o.id, ...(o.dupes || [])]);
