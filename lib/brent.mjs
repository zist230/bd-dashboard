// Brent crude (ICE Brent front-month futures, BZ=F), from Yahoo Finance's public chart feed.
// Futures quotes there run about 10 minutes behind the exchange.
const URL_ = 'https://query1.finance.yahoo.com/v8/finance/chart/BZ%3DF?range=1mo&interval=1d';

export async function fetchBrent() {
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(URL_, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; bd-dashboard/1.0)', Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const res = (await r.json())?.chart?.result?.[0];
      const m = res?.meta;
      if (!m || typeof m.regularMarketPrice !== 'number') throw new Error('no price');
      const ts = res.timestamp || [], closes = res.indicators?.quote?.[0]?.close || [];
      const days = ts.map((t, k) => ({ t: t * 1000, close: closes[k] })).filter(d => typeof d.close === 'number');
      // If the last daily bar is the session now trading, the previous close is the bar before it.
      const sessionStart = (m.currentTradingPeriod?.regular?.start || 0) * 1000;
      const last = days[days.length - 1];
      const prevClose = last && last.t >= sessionStart - 3 * 3600e3 ? days[days.length - 2]?.close : last?.close;
      const price = m.regularMarketPrice;
      const change = prevClose ? price - prevClose : null;
      return {
        name: 'Brent crude', symbol: 'BZ=F', currency: m.currency || 'USD',
        price, prevClose: prevClose != null ? +prevClose.toFixed(2) : null, change, changePct: change != null ? change / prevClose * 100 : null,
        dayHigh: m.regularMarketDayHigh ?? null, dayLow: m.regularMarketDayLow ?? null,
        week52: m.fiftyTwoWeekLow != null ? { low: m.fiftyTwoWeekLow, high: m.fiftyTwoWeekHigh } : null,
        month: days.map(d => ({ t: d.t, close: +d.close.toFixed(2) })),
        asOf: new Date((m.regularMarketTime || 0) * 1000).toISOString(),
        fetchedAt: new Date().toISOString(),
      };
    } catch (e) { lastErr = e; await new Promise(res => setTimeout(res, 800 * (i + 1))); }
  }
  throw lastErr;
}

let cache = null, cacheAt = 0;
export async function getBrent() {
  if (cache && Date.now() - cacheAt < 60e3) return cache;
  try { cache = await fetchBrent(); cacheAt = Date.now(); }
  catch (e) { if (!cache) throw e; cache = { ...cache, stale: true }; }
  return cache;
}
