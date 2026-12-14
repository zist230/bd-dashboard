import { readFile, writeFile } from 'node:fs/promises';
import { getPrices } from './lib/psx.mjs';
import { getRates } from './lib/rates.mjs';
import { getBrent } from './lib/brent.mjs';
const [d, rates, brent] = await Promise.all([getPrices(), getRates(), getBrent().catch(() => null)]);
if (!d.quotes.MARI) { console.error('No Mari price from PSX; index.html not changed'); process.exit(1); }
// Keep the newest sheet seen so far, in case a source hiccups on this run.
const keepFile = new URL('rates-last.json', import.meta.url);
const last = await readFile(keepFile, 'utf8').then(JSON.parse).catch(() => ({}));
for (const k of ['nbp', 'kibor']) if (last[k] && (!rates[k] || last[k].day > rates[k].day)) rates[k] = last[k];
await writeFile(keepFile, JSON.stringify({ ...rates, brent: brent || last.brent || null }));
const j = v => JSON.stringify(v).replace(/</g, '\\u003c');
const tpl = await readFile(new URL('index.template.html', import.meta.url), 'utf8');
await writeFile(new URL('index.html', import.meta.url), tpl.replace('__SNAPSHOT__', j(d)).replace('__RATES__', j(rates)).replace('__BRENT__', j(brent || last.brent || null)));
console.log(`MARI ${d.quotes.MARI.price} (${d.quotes.MARI.changePct}%) PSX ${d.asOf} · missing: ${d.errors.join(',') || 'none'}`);
console.log(`NBP ${rates.nbp?.day || 'n/a'} USD ${rates.nbp?.ready.find(r => r.code === 'USD')?.sell ?? '-'} · KIBOR ${rates.kibor?.day || 'n/a'} 6M ${rates.kibor?.tenors.find(t => t.tenor === '6 Month')?.offer ?? '-'}`);
console.log(`Brent ${brent ? `$${brent.price} (${brent.changePct?.toFixed(2)}%)` : 'n/a (kept last)'}`);
