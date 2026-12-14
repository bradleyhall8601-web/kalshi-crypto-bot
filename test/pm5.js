// Polymarket 5-min paper test + real switch-on only once proven (Brad 12/13 7:24 PM CT). Fake exchange; no network. Run: node test/pm5.js
'use strict';
process.env.BOT_TEST = '1';
const crypto = require('crypto');
const polyus = require('../polyus');
const pm5 = require('../pm5');
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };

(async () => {
  const iso = s => new Date(s * 1000).toISOString();
  // a 5-min window whose last 90 s are NOT inside the real 15-min buying seconds (15-min left = 300..390 s here)
  let START = 1797003900 + 300, CLOSE = START + 300; let T = (CLOSE - 85) * 1000;
  const mk = (slug, q, w) => ({ slug, question: q, endDate: iso(CLOSE + 1800), assetPriceTerms: { windowStart: iso(START), windowEnd: iso(START + w) } });
  const M = [mk('cpc-btc-updown-5m-a', 'BTC Up or Down 5m', 300), mk('cpceth-eth-updown-5m-a', 'ETH Up or Down 5m', 300), mk('cpcsol-sol-updown-5m-a', 'SOL Up or Down 5m', 300), mk('cpcxrp-xrp-updown-5m-a', 'XRP Up or Down 5m', 300),
    mk('cpc-btc-updown-15m-a', 'BTC Up or Down 15m', 300)];
  const lv = (p, q) => ({ px: { value: String(p), currency: 'USD' }, qty: String(q) });
  const books = {
    'cpc-btc-updown-5m-a': { bids: [lv(0.96, 30)], offers: [lv(0.97, 30)] }, // Up 97¢
    'cpceth-eth-updown-5m-a': { bids: [lv(0.07, 30)], offers: [lv(0.09, 30)] }, // Down 93¢
    'cpcsol-sol-updown-5m-a': { bids: [lv(0.70, 30)], offers: [lv(0.72, 30)] }, // 72¢ → no rule
    'cpcxrp-xrp-updown-5m-a': { bids: [lv(0.995, 30)], offers: [lv(0.996, 30)] }, // over 99¢ → no rule
    'cpc-btc-updown-15m-a': { bids: [lv(0.96, 30)], offers: [lv(0.97, 30)] },
  };
  const settle = {}, orders = [], said = [], logs = []; let cash = 35, reads = 0, sreads = 0;
  const req = async (url, o = {}) => {
    if (url.includes('/v1/markets?')) return { markets: M };
    let m = url.match(/\/v1\/markets\/([^/]+)\/book$/); if (m) { reads++; return { marketData: { marketSlug: m[1], state: 'MARKET_STATE_OPEN', ...(books[m[1]] || {}) } }; }
    m = url.match(/\/v1\/markets\/([^/]+)\/settlement$/); if (m) { sreads++; if (!(m[1] in settle)) throw new Error('GET -> 404: not settled'); return { settlement: settle[m[1]] }; }
    if (url.endsWith('/v1/account/balances')) return { balances: [{ currentBalance: cash, buyingPower: cash }] };
    if (url.endsWith('/v2/orders')) { orders.push(o.body); const q = Number(o.body.quantity), bk = books[o.body.marketSlug], best = o.body.side === 'BID' ? Number(bk.offers[0].px.value) : Number(bk.bids[0].px.value);
      return { id: 'o' + orders.length, executions: [{ lastShares: String(q), order: { cumQuantity: String(q), avgPx: { value: String(best) }, state: 'ORDER_STATE_FILLED' } }] }; }
    throw new Error('unexpected ' + url); };

  console.log('\n1. Paper snapshot with 90 s left');
  const fbook = slug => books[slug] ? polyus.bookOf({ marketData: { marketSlug: slug, state: 'MARKET_STATE_OPEN', ...books[slug] } }) : null;
  const feed = { book: fbook, raw: slug => { const B = fbook(slug); return B ? { bid: B.bid, ask: B.ask, state: 'MARKET_STATE_OPEN' } : null; } };
  const P = pm5.create({ req, feed, now: () => T, say: async t => said.push(t), log: (...a) => logs.push(a.join(' ')) });
  await P.tick();
  const by = id => P.state.p.filter(x => x.rid === id).map(x => x.coin).sort().join();
  ok(by('90s-90') === 'BTC,ETH' && by('90s-95') === 'BTC', 'BTC Up 97¢ → both 90s rules; ETH Down 93¢ → 90–99 rule only', JSON.stringify(P.state.p));
  ok(!P.state.p.some(x => /15m/.test(x.slug) || x.coin === 'SOL' || x.coin === 'XRP'), '15-min market, 72¢ and over-99¢ coins not recorded');
  ok(!P.state.p.some(x => /^(60|30)s/.test(x.rid)), 'the 60 s and 30 s rules wait for their own moment');
  ok(logs.some(l => /POLY5 markets 4 found/.test(l)), 'logs what 5-min markets it found', logs.join('\n'));
  const n0 = P.state.p.length; await P.tick(); ok(P.state.p.length === n0, 'one snapshot per rule time per window');
  T = (CLOSE - 55) * 1000; await P.tick(); ok(by('60s-90') === 'BTC,ETH', '60 s rule recorded at 55 s left');
  ok(orders.length === 0 && reads === 0, 'paper never places an order and never reads a REST book');

  console.log('\n2. Grading on the settlement');
  settle['cpc-btc-updown-5m-a'] = 1; settle['cpceth-eth-updown-5m-a'] = 1; // BTC Up won; ETH Down lost
  { const n1 = P.state.p.length, s0 = sreads; for (const off of [120, 480, 700, 1260]) { T = (CLOSE + off) * 1000; await P.tick(); } ok(n1 > 0 && P.state.p.length === n1 && sreads === s0, 'no paper settlement reads 1–7 min into a 15-min window (real settles) or near the 12½-min buys'); }
  T = (CLOSE + 800) * 1000; await P.tick();
  const s90 = P.stats('90s-90'), s95 = P.stats('90s-95'), f97 = polyus.fee(1, 0.97), f93 = polyus.fee(1, 0.93);
  ok(s90.n === 2 && s90.wr === 0.5 && Math.abs(s90.avg * 2 - ((0.03 - f97) + (-0.93 - f93))) < 1e-3, '90s 90–99: 1 win (+3¢ − fee) and 1 loss (−93¢ − fee)', JSON.stringify(s90));
  ok(s95.n === 1 && s95.wr === 1, '90s 95–99: one win');
  ok(P.state.p.length === 0, 'settled bets leave the open list');
  { const Q = pm5.create({ req: async u => { if (/settlement/.test(u)) throw new Error('GET x -> 429: <!doctype html>'); return req(u); }, now: () => T, log: (...a) => logs.push(a.join(' ')) });
    Q.state.p.push({ rid: '90s-90', slug: 'x-5m', coin: 'BTC', up: true, px: 0.95, c: T - 120e3 }, { rid: '90s-90', slug: 'y-5m', coin: 'ETH', up: true, px: 0.95, c: T - 120e3 });
    await Q.settle(); ok(Q.state.back > T && logs.some(l => /POLY5 settle rate-limited/.test(l)), 'a 429 pauses paper settlement reads for 3 min'); ok(Q.state.p.length === 2, 'a 429 loses no paper bet'); polyus._resetSettle(); }
  ok(P.rule() === null && !said.length, 'nothing proven from a handful of trades');

  console.log('\n3. Proof gate');
  const R = P.state.r['30s-95']; const add = (k, win) => { for (let i = 0; i < k; i++) { const pl = (win ? 0.04 : -0.96) - polyus.fee(1, 0.96); R.n++; if (win) R.w++; R.sum += pl; R.sq += pl * pl; } };
  add(199, true); await P.judge(); ok(P.rule() === null, '199 trades is not enough, even all wins');
  R.n = R.w = R.sum = R.sq = 0; add(195, true); add(5, false); await P.judge();
  ok(P.rule() === null && P.stats('30s-95').avg >= 0.01 && P.stats('30s-95').lb < 0, '200 trades, +1¢ average, but 5 losses → not clear of luck', JSON.stringify(P.stats('30s-95')));
  add(600, true); await P.judge(); const rr = P.rule();
  ok(rr && rr.id === '30s-95' && rr.emax === 30 && rr.emin === 10 && rr.lo === 0.95 && rr.hi === 0.99, 'proven: 800 trades, +3¢, still positive at the unlucky end', JSON.stringify(P.stats('30s-95')));
  ok(said.length === 1 && /5-MIN RULE PROVEN/.test(said[0]) && /30 s left/.test(said[0]), 'Telegram told when it goes real', said[0]);
  const b = JSON.parse(JSON.stringify(P.blob())); const P2 = pm5.create({ req, now: () => T }); P2.load(b);
  ok(P2.rule() && P2.rule().id === '30s-95' && P2.stats('30s-95').n === 800, 'record and proven rule survive a restart');

  console.log('\n4. Real 5-min trader: off until proven, then the proven rule inside the real limits');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(16);
  const env = { BOT_TEST: '1', POLY_US_KEY_ID: 'key-1', POLY_US_SECRET: Buffer.concat([seed, publicKey.export({ format: 'der', type: 'spki' }).subarray(12)]).toString('base64') };
  const C = { LATE_MIN: 0.9, LATE_MAX: 0.99, LATE_MAXN: 2 }; let proven = null;
  for (const m of M) { m.slug = m.slug.replace(/-a$/, '-b'); books[m.slug] = books[m.slug.replace(/-b$/, '-a')]; }
  T = (CLOSE - 55) * 1000;
  const real = [];
  const U = polyus.create({ req, env, cfg: () => C, now: () => T, win: 300, match: /up or down 5m/i, tag: '[5m]', name: '5-min, proven paper rule', rule: () => proven, say: async t => real.push(t), log: (...a) => logs.push(a.join(' ')) });
  ok(!U.live(), 'no proven rule → real 5-min OFF');
  await U.tick(); ok(orders.length === 0, 'and no orders');
  proven = { emax: 60, emin: 40, lo: 0.95, hi: 0.99 };
  ok(U.live(), 'proven rule → real 5-min ON');
  await U.tick();
  ok(orders.length === 1 && orders[0].marketSlug === 'cpc-btc-updown-5m-b' && orders[0].side === 'BID' && orders[0].quantity === '2', 'buys only BTC 97¢ (ETH 93¢ is under the rule\'s 95¢; 15-min market untouched)', JSON.stringify(orders));
  ok(real.length === 1 && /REAL BUY \(5-min, proven paper rule\)/.test(real[0]) && /BTC 5-min/.test(real[0]), 'reported as a 5-min real buy', real[0]);
  { const T0 = T; T = (CLOSE - 120) * 1000; const o = orders.length; const U2 = polyus.create({ req, env, cfg: () => C, now: () => T, win: 300, match: /up or down 5m/i, rule: () => proven, log: () => {} }); await U2.tick(); ok(orders.length === o, 'outside the rule\'s seconds (120 s left) → no buy'); T = T0; }
  { const C2 = { ...C, LATE_MIN: 0.98 }; const o = orders.length; for (const m of M) { m.slug = m.slug.replace(/-b$/, '-c'); books[m.slug] = books[m.slug.replace(/-c$/, '-a')]; }
    const U3 = polyus.create({ req, env, cfg: () => C2, now: () => T, win: 300, match: /up or down 5m/i, rule: () => proven, log: () => {} }); await U3.tick(); ok(orders.length === o, 'your latemin still applies (98¢ floor blocks the 97¢ buy)'); }
  { const o = orders.length; const U4 = polyus.create({ req, env, cfg: () => C, now: () => T, win: 300, match: /up or down 5m/i, rule: () => proven, extraOpen: () => 60, log: (...a) => logs.push(a.join(' ')) });
    for (const m of M) { m.slug = m.slug.replace(/-c$/, '-d'); books[m.slug] = books[m.slug.replace(/-d$/, '-a')]; } await U4.tick(); ok(orders.length === o, 'open 15-min bets count toward the shared 60% open cap'); }
  proven = null; settle['cpc-btc-updown-5m-b'] = 1; T = (CLOSE + 70) * 1000; await U.tick();
  ok(U.state.p.length === 0 && U.state.all.n === 1 && U.state.all.w === 1, 'a rule that stops being proven still settles its open real bets', JSON.stringify(U.state.all));

  console.log('\n5. Not proven any more → real stops');
  const said0 = said.length; add(40, false);
  await P.judge(); ok(P.rule() === null && said.length === said0 + 1 && /STOPPED/.test(said[said.length - 1]), 'rule falls under the bar → real 5-min off + Telegram', said[said.length - 1]);
  ok(/5-MIN PAPER/.test(P.lines()) && /OFF until a rule is proven/.test(P.lines()), '/poly shows the 5-min paper table', P.lines());

  console.log('\n6. Never spends the rate limit during real 15-min buying');
  { const s = 1797003900; const Tq = (s + 900 - 150) * 1000; // 15-min left = 150 s; 5-min left = 150 s too … use 5-min left 85 with 15-min left 185
    const S2 = s + 600, C3 = S2 + 300; let T2 = (C3 - 90) * 1000; void Tq;
    for (const m of M) { m.slug = m.slug.replace(/-d$/, '-e'); m.assetPriceTerms = { windowStart: iso(S2), windowEnd: iso(S2 + 300) }; books[m.slug] = books[m.slug.replace(/-e$/, '-a')]; }
    const r0 = reads; const P3 = pm5.create({ req, now: () => T2, log: () => {} }); await P3.tick();
    ok(reads === r0 && P3.state.p.length === 0, 'paper never reads REST books — no live-feed book, no paper snapshot', `reads ${reads - r0}`); }

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
