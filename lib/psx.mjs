// Live PSX prices for Mari Energies and its sectors.
// Reads the public company quote pages on dps.psx.com.pk, server-side only
// (PSX does not let browsers on other sites read its pages).

const PSX = 'https://dps.psx.com.pk';

export const GROUPS = [
  { id: 'ep', name: 'Oil & gas exploration', note: "Mari's own PSX sector", symbols: ['MARI', 'OGDC', 'PPL', 'POL'] },
  { id: 'mkt', name: 'Gas & fuel marketing', note: "Includes Mari's gas buyers SNGPL and SSGC", symbols: ['SNGP', 'SSGC', 'PSO', 'APL'] },
  { id: 'ref', name: 'Refineries', note: 'Crude buyers', symbols: ['ATRL', 'NRL', 'PRL'] },
];
const SHORT = {
  MARI: 'Mari Energies', OGDC: 'OGDCL', PPL: 'PPL', POL: 'Pakistan Oilfields',
  SNGP: 'SNGPL', SSGC: 'SSGC', PSO: 'PSO', APL: 'Attock Petroleum',
  ATRL: 'Attock Refinery', NRL: 'National Refinery', PRL: 'Pakistan Refinery',
};
const INDICES = ['KSE100', 'ALLSHR', 'OGTI'];
const CACHE_MS = 60_000;

const num = (s) => {
  if (s == null) return null;
  const m = String(s).replace(/,/g, '').match(/[-+]?\d+(?:\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
};
const clean = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const stat = (html, label) => {
  const m = html.match(new RegExp(`stats_label">\\s*${label}[^<]*</div>\\s*<div class="stats_value">([^<]*)`));
  return m ? m[1].trim() : null;
};
const range = (html, label) => {
  const m = html.match(new RegExp(`stats_label">\\s*${label}[\\s\\S]{0,200}?data-low="([\\d.]+)" data-high="([\\d.]+)"`));
  return m ? { low: +m[1], high: +m[2] } : null;
};

export function parseQuote(html, symbol) {
  const pick = (re) => { const m = html.match(re); return m ? m[1] : null; };
  const price = num(pick(/class="quote__close">([^<]*)</));
  if (price == null) throw new Error('price not found');
  const ldcp = num(stat(html, 'LDCP'));
  const change = num(pick(/class="change__value">([^<]*)</));
  const changePct = num(pick(/class="change__percent">([^<]*)</));
  return {
    symbol,
    name: clean(pick(/class="quote__name">([^<]*)/) || symbol), // first text only, drops badges like "XD"
    short: SHORT[symbol] || symbol,
    sector: clean(pick(/class="quote__sector">([\s\S]*?)<\/div>/) || ''),
    price,
    ldcp, // last day closing price
    change: change ?? (ldcp != null ? +(price - ldcp).toFixed(2) : null),
    changePct: changePct ?? (ldcp ? +(((price - ldcp) / ldcp) * 100).toFixed(2) : null),
    open: num(stat(html, 'Open')),
    volume: num(stat(html, 'Volume')),
    day: range(html, 'DAY RANGE'),
    week52: range(html, '52-WEEK RANGE'),
    asOf: (pick(/class="quote__date">\^?\s*As of ([^<]*)</) || '').trim() || null,
    // PSX "Equity Profile": market cap is given in thousands of rupees
    marketCap: (v => v == null ? null : v * 1000)(num(pick(/Market Cap \(000[\s\S]{0,80}?class="stats_value">([^<]*)</))),
    shares: num(pick(/stats_label">Shares<\/div><div class="stats_value">([^<]*)</)),
    notices: parseNotices(html),
  };
}

// Company announcements from the same quote page: the Financial Results, Board Meetings and Others tabs.
// Each notice links to its PDF on PSX, or to PSX's image of it when there is no PDF.
export function parseNotices(html, symbol, max = 8) {
  const start = html.indexOf('id="announcementsTab"');
  if (start < 0) return [];
  const part = html.slice(start);
  const out = [];
  const panelRe = /<div class="tabs__panel" data-name="([^"]+)">([\s\S]*?)<\/table>/g;
  let pm;
  while ((pm = panelRe.exec(part))) {
    const cat = clean(pm[1]);
    for (const row of pm[2].split('<tr>').slice(1)) {
      const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => c[1]);
      if (cells.length < 2) continue;
      const date = clean(cells[0]), title = clean(cells[1]);
      const t = Date.parse(date + ' 12:00 GMT+0500');
      if (!title || isNaN(t)) continue;
      const pdf = row.match(/href="(\/download\/document\/[^"]+\.pdf)"/);
      const img = row.match(/data-images="([^"]+)"/);
      out.push({ date, t, title, cat, url: pdf ? 'https://dps.psx.com.pk' + pdf[1] : img ? 'https://dps.psx.com.pk/download/image/' + img[1].split(',')[0].trim() : null, kind: pdf ? 'PDF' : img ? 'Image' : null });
    }
  }
  return out.sort((a, b) => b.t - a.t).slice(0, max);
}

export function parseIndices(html) {
  const out = [];
  const re = /topIndices__item__name">([^<]+)<\/div>\s*<div class="topIndices__item__val">([^<]+)<\/div>[\s\S]*?topIndices__item__change">([\s\S]*?)<\/div>\s*<div class="topIndices__item__changep">([^<]*)</g;
  let m;
  while ((m = re.exec(html))) {
    const name = m[1].trim();
    if (INDICES.includes(name) && !out.some((x) => x.name === name))
      out.push({ name, value: num(m[2]), change: num(clean(m[3])), changePct: num(m[4]) });
  }
  return INDICES.map((n) => out.find((x) => x.name === n)).filter(Boolean);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPage(symbol, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`${PSX}/company/${symbol}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (dashboard)', Accept: 'text/html' },
        signal: AbortSignal.timeout(15_000),
      });
      if (r.ok) return await r.text();
      last = new Error(`HTTP ${r.status}`);
    } catch (e) { last = e; }
    await wait(700 * (i + 1)); // PSX drops some requests; back off and retry
  }
  throw last || new Error('request failed');
}

let cache = { at: 0, data: null };
let inflight = null;

async function refresh() {
  const symbols = GROUPS.flatMap((g) => g.symbols);
  const quotes = {}, errors = [];
  let indices = [];
  // Two requests at a time: PSX drops bursts.
  for (let i = 0; i < symbols.length; i += 2) {
    await Promise.all(symbols.slice(i, i + 2).map(async (s) => {
      try {
        const html = await fetchPage(s);
        quotes[s] = parseQuote(html, s);
        if (!indices.length) indices = parseIndices(html);
      } catch (e) {
        errors.push(s);
        if (cache.data?.quotes?.[s]) quotes[s] = { ...cache.data.quotes[s], stale: true }; // keep last good price
      }
    }));
    await wait(250);
  }
  const data = {
    groups: GROUPS,
    quotes,
    indices: indices.length ? indices : cache.data?.indices || [],
    errors,
    asOf: quotes.MARI?.asOf || null,
    fetchedAt: new Date().toISOString(),
    source: PSX,
  };
  if (quotes.MARI) cache = { at: Date.now(), data };
  return data;
}

export async function getPrices() {
  if (cache.data && Date.now() - cache.at < CACHE_MS) return cache.data;
  inflight ??= refresh().finally(() => { inflight = null; });
  return inflight;
}
