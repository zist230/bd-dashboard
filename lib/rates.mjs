// NBP exchange rates and KIBOR (bid / offer), read from the PDFs the two
// banks publish each working day.
//   NBP:   https://www.nbp.com.pk/RateSheetFiles/NBP-RateSheet-DD-MM-YYYY.pdf
//   KIBOR: https://www.sbp.org.pk/assets/document/kibor-rates-D-month-YYYY.pdf
// Only plain PDF downloads are used. Anything that is not a PDF (for example a
// "not found" page) is treated as "not published for that day".

import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const UA = 'Mozilla/5.0 (compatible; bd-dashboard/1.0)';
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const LOOKBACK_DAYS = 10;
const NAMES = { USD: 'US Dollar', EUR: 'Euro', JPY: 'Japanese Yen', GBP: 'British Pound', CHF: 'Swiss Franc', CAD: 'Canadian Dollar',
  AUD: 'Australian Dollar', SEK: 'Swedish Krona', NOK: 'Norwegian Krone', DKK: 'Danish Krone', NZD: 'New Zealand Dollar',
  SGD: 'Singapore Dollar', HKD: 'Hong Kong Dollar', KRW: 'Korean Won', CNY: 'Chinese Yuan', MYR: 'Malaysian Ringgit',
  THB: 'Thai Baht', AED: 'UAE Dirham', SAR: 'Saudi Riyal', QAR: 'Qatari Riyal', KWD: 'Kuwaiti Dinar' };

// Calendar date in Pakistan (UTC+5), `back` days ago.
function pkDate(back = 0) {
  const t = new Date(Date.now() + 5 * 3600e3 - back * 86400e3);
  return { d: t.getUTCDate(), m: t.getUTCMonth() + 1, y: t.getUTCFullYear(), dow: t.getUTCDay() };
}
const pad = n => String(n).padStart(2, '0');

// SBP sometimes answers a real file with its home page, so a non-PDF reply is retried a few times.
async function fetchPdf(url, tries = 2) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/pdf' }, redirect: 'follow', signal: AbortSignal.timeout(25000) });
      if (!r.ok) return null;
      const buf = new Uint8Array(await r.arrayBuffer());
      // %PDF
      if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return buf;
      await new Promise(res => setTimeout(res, 1500 * (i + 1)));
    } catch {
      await new Promise(res => setTimeout(res, 600 * (i + 1)));
    }
  }
  return null;
}

// Text items of page 1 as {x, y, s}.
async function pdfItems(buf) {
  const doc = await pdfjs.getDocument({ data: buf, isEvalSupported: false, verbosity: 0 }).promise;
  const tc = await (await doc.getPage(1)).getTextContent();
  await doc.destroy();
  return tc.items.filter(i => i.str.trim()).map(i => ({ x: i.transform[4], y: i.transform[5], s: i.str.trim() }));
}
const num = s => { const m = String(s).replace(/,/g, '').match(/^[-+]?\d+(?:\.\d+)?$/); return m ? +m[0] : null; };
const near = (items, y, x0, x1, tol = 3) => items.find(i => Math.abs(i.y - y) <= tol && i.x >= x0 && i.x < x1);

// ---------- NBP ----------
function parseNbp(items) {
  const date = items.find(i => /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} \w+ \d{4}$/.test(i.s))?.s || null;
  const sheet = items.find(i => /^\d{1,4}\/\d{4}$/.test(i.s))?.s || null;
  // Ready (TT) rates: symbol column ~x 125-150, name to its left, selling ~150-190, buying ~190-240.
  const ready = [];
  for (const sym of items.filter(i => i.x >= 120 && i.x < 150 && /^[A-Z]{3}$/.test(i.s)).sort((a, b) => b.y - a.y)) {
    const sell = num(near(items, sym.y, 150, 190)?.s), buy = num(near(items, sym.y, 190, 240)?.s);
    if (sell == null || buy == null) continue;
    const name = near(items, sym.y, 0, 120)?.s || sym.s;
    ready.push({ code: sym.s, name: NAMES[sym.s] || name.replace(/\*$/, ''), sell, buy, restricted: name.endsWith('*') });
  }
  // Cash (currency notes): currency ~x 255-280, selling ~300-345, buying ~370-410, below the "Rates for cash" title.
  const cashTitle = items.find(i => /^Rates for cash/i.test(i.s));
  const cash = [];
  if (cashTitle) {
    for (const c of items.filter(i => i.y < cashTitle.y && i.x >= 250 && i.x < 280 && /^[A-Z]{3}$/.test(i.s)).sort((a, b) => b.y - a.y)) {
      const sell = num(near(items, c.y, 300, 345)?.s), buy = num(near(items, c.y, 370, 410)?.s);
      if (sell != null && buy != null) cash.push({ code: c.s, sell, buy });
    }
  }
  // SOFR: "1 Month" / "3 Month" / "6 Month" with the rate to the right.
  const sofr = items.filter(i => /^\d+ Month$/.test(i.s) && i.x > 420).sort((a, b) => b.y - a.y)
    .map(t => ({ tenor: t.s.replace(' Month', 'M'), rate: num(near(items, t.y, t.x + 10, 600)?.s) })).filter(r => r.rate != null);
  return { date, sheet, ready, cash, sofr };
}

export async function fetchNbp() {
  const found = [];
  for (let back = 0; back <= LOOKBACK_DAYS && found.length < 2; back++) {
    const { d, m, y, dow } = pkDate(back);
    if (dow === 0 || dow === 6) continue;
    const url = `https://www.nbp.com.pk/RateSheetFiles/NBP-RateSheet-${pad(d)}-${pad(m)}-${y}.pdf`;
    const buf = await fetchPdf(url);
    if (!buf) continue;
    const p = parseNbp(await pdfItems(buf));
    if (p.ready.length) found.push({ ...p, url, day: `${y}-${pad(m)}-${pad(d)}` });
  }
  if (!found.length) return null;
  const [cur, prev] = found;
  if (prev) for (const r of cur.ready) {
    const o = prev.ready.find(p => p.code === r.code);
    if (o) r.prevSell = o.sell;
  }
  return { ...cur, prevDate: prev?.date || null };
}

// ---------- KIBOR ----------
function parseKibor(items) {
  const rows = {};
  for (const it of items) (rows[Math.round(it.y)] ||= []).push(it);
  const lines = Object.entries(rows).sort((a, b) => b[0] - a[0]).map(([, a]) => a.sort((p, q) => p.x - q.x).map(i => i.s).join(' '));
  const date = lines.map(l => l.match(/\b(\d{1,2}-[A-Za-z]{3}-\d{4})\b/)).find(Boolean)?.[1] || null;
  const tenors = [];
  for (const l of lines) {
    const m = l.match(/^(\d+)\s*-\s*(Week|Month|Year)s?\s+(\d+\.\d+)\s+(\d+\.\d+)/i);
    if (m) tenors.push({ tenor: `${m[1]} ${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}`, bid: +m[3], offer: +m[4] });
  }
  return { date, tenors };
}

export async function fetchKibor() {
  const found = [];
  for (let back = 0; back <= LOOKBACK_DAYS && found.length < 2; back++) {
    const { d, m, y, dow } = pkDate(back);
    if (dow === 0 || dow === 6) continue;
    const names = [...new Set([String(d), pad(d)])];
    for (const dd of names) {
      const url = `https://www.sbp.org.pk/assets/document/kibor-rates-${dd}-${MONTHS[m - 1]}-${y}.pdf`;
      const buf = await fetchPdf(url, 3);
      if (!buf) continue;
      const p = parseKibor(await pdfItems(buf));
      if (p.tenors.length) { found.push({ ...p, url, day: `${y}-${pad(m)}-${pad(d)}` }); break; }
    }
  }
  if (!found.length) return null;
  const [cur, prev] = found;
  if (prev) for (const t of cur.tenors) {
    const o = prev.tenors.find(p => p.tenor === t.tenor);
    if (o) { t.prevBid = o.bid; t.prevOffer = o.offer; }
  }
  return { ...cur, prevDate: prev?.date || null };
}

let cache = null, cacheAt = 0, inflight = null;
// Both sources publish once a day, so a 30-minute cache is plenty.
export async function getRates() {
  if (cache && Date.now() - cacheAt < 30 * 60e3) return cache;
  if (inflight) return inflight;
  inflight = (async () => {
    const [nbp, kibor] = await Promise.all([fetchNbp().catch(() => null), fetchKibor().catch(() => null)]);
    const out = { nbp: nbp || cache?.nbp || null, kibor: kibor || cache?.kibor || null, fetchedAt: new Date().toISOString() };
    cache = out; cacheAt = Date.now();
    return out;
  })().finally(() => { inflight = null; });
  return inflight;
}
