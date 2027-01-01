// Polymarket US real money (Brad 12/11 10:01 AM CT): same rule as Kalshi. Fake exchange; no network. Run: node test/polyus.js
'use strict';
const crypto = require('crypto');
const polyus = require('../polyus');
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };

(async () => {
  // a real Ed25519 key in the format the developer portal gives (base64 secret; the first 32 bytes are the seed)
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(16);
  const env = { POLY_US_KEY_ID: 'key-123', POLY_US_SECRET: Buffer.concat([seed, publicKey.export({ format: 'der', type: 'spki' }).subarray(12)]).toString('base64') };

  console.log('\n1. Signing');
  const h = polyus.signer(env.POLY_US_KEY_ID, env.POLY_US_SECRET)('POST', '/v2/orders');
  ok(h['X-PM-Access-Key'] === 'key-123' && /^\d{13}$/.test(h['X-PM-Timestamp']) && crypto.verify(null, Buffer.from(h['X-PM-Timestamp'] + 'POST/v2/orders'), publicKey, Buffer.from(h['X-PM-Signature'], 'base64')), 'Ed25519 signature over timestamp+method+path verifies with the public key');
  ok(polyus.signer('', '') === null && polyus.create({ req: async () => ({}), env: {} }).hasKeys() === false, 'no keys → no signer, real trading off');
  ok(polyus.signer(' key-123 \n', env.POLY_US_SECRET.slice(0, 20) + '\n ' + env.POLY_US_SECRET.slice(20) + ' ') !== null, 'stray spaces and line breaks from copy-paste are ignored');
  { const hh = polyus.signer('00000000-0000-4000-8000-0\n00000000001', env.POLY_US_SECRET)('GET', '/x'); ok(hh['X-PM-Access-Key'] === '00000000-0000-4000-8000-000000000001', 'a Key ID saved with a line break inside it still works'); }
  ok(/POLY_US_KEY_ID is missing/.test(polyus.keyProblem('', 'abc')) && /decodes to \d+ bytes/.test(polyus.keyProblem('k', 'abcd')) && !polyus.keyProblem('k', env.POLY_US_SECRET), 'says exactly which key part is wrong, without the value');
  ok(Math.abs(polyus.fee(2, 0.97) - 0.0695 * 2 * 0.97 * 0.03) < 1e-4, 'fee = 0.0695 × contracts × p × (1−p) (API traders)');

  console.log('\n2. A window at 12½ min');
  const START = 1797003900, CLOSE = START + 900; let T = (CLOSE - 150) * 1000;
  const iso = s => new Date(s * 1000).toISOString();
  const M = [
    { slug: 'cpc-btc-updown-15m-x', question: 'BTC Up or Down 15m', endDate: iso(CLOSE + 1800), assetPriceTerms: { windowStart: iso(START), windowEnd: iso(CLOSE) } },
    { slug: 'cpceth-eth-updown-15m-x', question: 'ETH Up or Down 15m', endDate: iso(CLOSE + 1800), assetPriceTerms: { windowStart: iso(START), windowEnd: iso(CLOSE) } },
    { slug: 'cpcsol-sol-updown-15m-x', question: 'SOL Up or Down 15m', endDate: iso(CLOSE + 1800), assetPriceTerms: { windowStart: iso(START), windowEnd: iso(CLOSE) } },
    { slug: 'cpcxrp-xrp-updown-15m-x', question: 'XRP Up or Down 15m', endDate: iso(CLOSE + 1800), assetPriceTerms: { windowStart: iso(START), windowEnd: iso(CLOSE) } },
    { slug: 'cpausp-gold-updown-15m-x', question: 'Gold Up or Down 15m', endDate: iso(CLOSE + 1800), assetPriceTerms: { windowStart: iso(START), windowEnd: iso(CLOSE) } },
    { slug: 'cpc-btc-updown-5m-x', question: 'BTC Up or Down 5m', endDate: iso(CLOSE + 1800), assetPriceTerms: { windowStart: iso(START), windowEnd: iso(CLOSE) } },
  ];
  const lv = (p, q) => ({ px: { value: String(p), currency: 'USD' }, qty: String(q) });
  const books = {
    'cpc-btc-updown-15m-x': { bids: [lv(0.96, 30)], offers: [lv(0.97, 30)] }, // Up 97¢ → BID 2
    'cpceth-eth-updown-15m-x': { bids: [lv(0.07, 30)], offers: [lv(0.09, 30)] }, // Down: NO costs 1−0.07 = 93¢ → ASK 1 at 0.07
    'cpcsol-sol-updown-15m-x': { bids: [lv(0.70, 30)], offers: [lv(0.72, 30)] }, // 72¢ → skip under 90¢
    'cpcxrp-xrp-updown-15m-x': { bids: [lv(0.995, 30)], offers: [lv(0.996, 30)] }, // over 99¢ → skip
  };
  const orders = [], settle = {}, said = [], logs = [];
  let cash = 35, shortOk = true, dry = 0, book429 = 0, bbo429 = 0, all429 = 0; const bbo = {};
  const req = async (url, o = {}) => {
    if (url.includes('/v1/markets?')) return { markets: M };
    { const mb = url.match(/\/v1\/markets\/([^/]+)\/bbo$/); if (mb) { if (bbo429 > 0) { bbo429--; throw new Error(`GET ${url} -> 429: <!doctype html>`); } const bk = bbo[mb[1].replace(/-w\w+$/, '')] || books[mb[1].replace(/-w\w+$/, '')] || {}; const px = a => (a || []).map(x => Number(x.px.value)); return { marketData: { marketSlug: mb[1], bestBid: { value: String(px(bk.bids).length ? Math.max(...px(bk.bids)) : 0) }, bestAsk: { value: String(px(bk.offers).length ? Math.min(...px(bk.offers)) : 0) } } }; } }
    let m = url.match(/\/v1\/markets\/([^/]+)\/book$/); if (m && o.fresh && book429 > 0) { book429--; throw new Error(`GET ${url} -> 429: <!doctype html>`); } if (m && all429 > 0) { all429--; throw new Error(`GET ${url} -> 429: <!doctype html>`); } if (m) return { marketData: { marketSlug: m[1], state: 'MARKET_STATE_OPEN', ...books[m[1].replace(/-w\w+$/, '')] } };
    m = url.match(/\/v1\/markets\/([^/]+)\/settlement$/); if (m) { if (!(m[1] in settle)) throw new Error('GET -> 404: not settled'); return { slug: m[1], settlement: settle[m[1]] }; }
    if (url.endsWith('/v1/account/balances')) { ok.authSeen = o.headers && o.headers['X-PM-Signature']; return { balances: [{ currentBalance: cash, buyingPower: cash, currency: 'USD' }] }; }
    if (url.endsWith('/v2/orders')) { orders.push(o.body); if (o.body.side === 'ASK' && !shortOk) throw new Error('POST -> 400: insufficient position');
      const q = Number(o.body.quantity), lim = Number(o.body.price.value), bk = books[o.body.marketSlug.replace(/-w\w+$/, '')] || {}, best = o.body.side === 'BID' ? Math.min(...(bk.offers || []).map(x => Number(x.px.value))) : Math.max(...(bk.bids || []).map(x => Number(x.px.value)));
      if (dry > 0) { dry--; return { id: 'x' + orders.length, executions: [{ type: 'EXECUTION_TYPE_EXPIRED', lastShares: '0', order: { quantity: String(q), cumQuantity: '0', avgPx: { value: '0.0000', currency: 'USD' }, state: 'ORDER_STATE_EXPIRED' } }] }; }
      if (o.body.side === 'BID' ? best > lim : best < lim) return { id: 'x', executions: [{ order: { cumQuantity: '0', state: 'ORDER_STATE_EXPIRED' } }] };
      const px = String(best); cash -= q * (o.body.side === 'BID' ? best : 1 - best);
      return { id: 'o' + orders.length, executions: [{ type: 'EXECUTION_TYPE_FILL', lastShares: String(q), order: { quantity: String(q), cumQuantity: String(q), avgPx: { value: px, currency: 'USD' }, state: 'ORDER_STATE_FILLED' } }] }; }
    throw new Error('unexpected ' + url); };
  const C = { LATE_MIN: 0.9, LATE_MAX: 0.99, LATE_MAXN: 2 };
  const win = w => { for (const m of M) { m.slug = m.slug.replace(/-w\w+$/, '') + '-w' + w; m.endDate = iso(w + 900 + 1800); m.assetPriceTerms = { windowStart: iso(w), windowEnd: iso(w + 900) }; } };
  { const F = polyus.create({ req, env, cfg: () => C, now: () => T, log: () => {} }); ok(F.state.noShort === '' && F.state.day.k === '', 'fresh start: no day yet'); const o0 = orders.length; await F.tick(); ok(orders.slice(o0).some(o => o.side === 'ASK'), 'fresh start still tries Down favorites (live 12/11 11:27: an empty day was read as "Down refused today")'); orders.length = o0; cash = 35; }
  const U = polyus.create({ req, env, cfg: () => C, now: () => T, say: async t => said.push(t), log: (...a) => logs.push(a.join(' ')) });
  await U.tick();
  const byCoin = Object.fromEntries(U.state.p.map(x => [x.coin, x]));
  ok(orders.length === 2, 'two real orders: BTC and ETH only', JSON.stringify(orders));
  ok(byCoin.BTC && byCoin.BTC.up && byCoin.BTC.n === 2 && byCoin.BTC.px === 0.97 && orders[0].side === 'BID' && orders[0].price.value === '0.980' && orders[0].quantity === '2' && orders[0].time_in_force === 'TIME_IN_FORCE_IMMEDIATE_OR_CANCEL', 'BTC Up at 97¢ → BID 2, limit 98¢ (1¢ grace), immediate-or-cancel, filled at 97¢', JSON.stringify(orders[0]));
  ok(byCoin.ETH && !byCoin.ETH.up && byCoin.ETH.n === 1 && byCoin.ETH.px === 0.93 && orders[1].side === 'ASK' && orders[1].price.value === '0.060', 'ETH Down favorite (NO 93¢) → ASK 1 YES, limit 0.060 (1¢ grace), filled at 0.07', JSON.stringify(orders[1]));
  ok(!byCoin.SOL && logs.some(l => /POLYUS skip cpcsol.*leader under 90¢/.test(l)) && !byCoin.XRP && logs.some(l => /over 99¢/.test(l)), 'SOL 72¢ and XRP 99.6¢ skipped by the same rule');
  ok(!orders.some(o => /gold|-5m-/.test(o.marketSlug)), 'gold and 5-min markets never traded');
  ok(said.length === 1 && /POLYMARKET REAL BUY/.test(said[0]) && /BTC/.test(said[0]) && /ETH/.test(said[0]), 'buy reported to Telegram', said[0]);
  ok(!!ok.authSeen, 'account calls are signed');
  const n0 = orders.length; await U.tick(); ok(orders.length === n0, 'one try per window');

  { // missed fill → one re-quote and retry (live 12/11 11:57: 3 of 3 expired at the exact quote)
    const R2 = polyus.create({ req, env, cfg: () => C, now: () => T, say: async () => {}, log: (...a) => logs.push(a.join(' ')) }); const o0 = orders.length; dry = 1; const sv = M.map(m => m.slug);
    for (const m of M) m.slug = m.slug.replace(/-w\w+$/, '') + '-wr'; books['cpc-btc-updown-15m-x'] = { bids: [lv(0.96, 30)], offers: [lv(0.97, 30)] }; delete books['cpceth-eth-updown-15m-x'];
    await R2.tick(); const btc = orders.slice(o0).filter(o => /btc/.test(o.marketSlug));
    ok(btc.length === 2 && R2.state.p.some(x => x.coin === 'BTC' && x.n === 2 && x.px === 0.97), 'first try expired → re-quoted and retried → filled', JSON.stringify(btc));
    M.forEach((m, i) => { m.slug = sv[i]; }); books['cpceth-eth-updown-15m-x'] = { bids: [lv(0.07, 30)], offers: [lv(0.09, 30)] }; orders.length = o0; cash = 35 - 2 * 0.97 - 0.93; }
  console.log('\n3. Settlement');
  T = (CLOSE + 90) * 1000; await U.tick(); ok(U.state.p.length === 2, 'still open until Polymarket posts the settlement');
  settle['cpc-btc-updown-15m-x'] = 1; settle['cpceth-eth-updown-15m-x'] = 1; // Up won both → BTC Up won, ETH Down lost
  T += 20e3; await U.tick(); ok(U.state.p.length === 2, 'asks again at most every 45 s per bet (gateway rate limit)');
  T += 30e3; await U.tick();
  const exp = Math.round((2 * 0.03 - polyus.fee(2, 0.97)) * 100) / 100 + Math.round((-0.93 - polyus.fee(1, 0.93)) * 100) / 100;
  ok(U.state.p.length === 0 && U.state.all.n === 2 && U.state.all.w === 1 && Math.abs(U.state.all.sum - exp) < 0.011 && U.state.hi.n === 1 && U.state.lo.n === 1, 'BTC won, ETH lost, after fees; split by band', JSON.stringify(U.state.all));
  ok(/POLYMARKET RESULTS \(real\)/.test(said[said.length - 1]) && /✅ BTC/.test(said[said.length - 1]) && /❌ ETH/.test(said[said.length - 1]), 'results reported', said[said.length - 1]);

  console.log('\n4. Limits');
  const W2 = START + 900; T = (W2 + 900 - 150) * 1000; cash = 3; for (const k of Object.keys(books)) delete books[k]; books['cpc-btc-updown-15m-x'] = { bids: [lv(0.96, 30)], offers: [lv(0.97, 30)] };
  win(W2); const o1 = orders.length; await U.tick();
  ok(orders.length === o1 + 1 && orders[orders.length - 1].quantity === '1', 'only $3 → the 60% open-money limit trims the 2-contract bet to 1', JSON.stringify(orders[orders.length - 1]));
  shortOk = false; cash = 35; const W3 = W2 + 900; T = (W3 + 900 - 150) * 1000; win(W3);
  books['cpceth-eth-updown-15m-x'] = { bids: [lv(0.05, 30)], offers: [lv(0.06, 30)] }; await U.tick();
  ok(U.state.noShort === U.state.day.k && logs.some(l => /short refused/.test(l)), 'if Polymarket refuses selling YES (Down bet), Down favorites stop for the day — Up favorites continue');
  const W4 = W3 + 900; T = (W4 + 900 - 150) * 1000; win(W4); const o2 = orders.length; await U.tick();
  ok(!orders.slice(o2).some(o => o.side === 'ASK') && orders.slice(o2).some(o => o.side === 'BID'), 'next window: no ASK tried, BID still placed');
  { // live 12/12: the book lagged — retry from the fresh best bid/offer (up to 3¢ above the quote), not the same stale price
    const S2 = polyus.create({ req, env, cfg: () => C, now: () => T, log: (...a) => logs.push(a.join(' ')) }); shortOk = true; cash = 35; dry = 1;
    const W4s = W4 + 1800; T = (W4s + 900 - 150) * 1000; win(W4s); for (const k of Object.keys(books)) delete books[k];
    books['cpc-btc-updown-15m-x'] = { bids: [lv(0.92, 30)], offers: [lv(0.93, 30)] }; bbo['cpc-btc-updown-15m-x'] = { bids: [lv(0.94, 30)], offers: [lv(0.95, 30)] };
    const o5 = orders.length; await S2.tick(); const b5 = orders.slice(o5).filter(o => /btc/.test(o.marketSlug));
    ok(b5.length === 2 && b5[1].price.value === '0.960', 'expired at the stale 93¢ quote → retried from the fresh 95¢ best offer (limit 96¢)', JSON.stringify(b5.map(o => o.price.value)));
    { bbo['cpc-btc-updown-15m-x'] = { bids: [lv(0.93, 30)], offers: [lv(0.94, 30)] }; dry = 1; const W4d = W4s + 900 * 10; T = (W4d + 900 - 150) * 1000; win(W4d); const od = orders.length; await S2.tick(); const bd = orders.slice(od).filter(o => /btc/.test(o.marketSlug));
      ok(bd.length === 2 && bd[1].price.value === '0.960', 'the retry bids up to the approved ceiling (quote 93¢ + 3¢ = 96¢), filling at the best price resting', JSON.stringify(bd.map(o => o.price.value))); }
    bbo['cpc-btc-updown-15m-x'] = { bids: [lv(0.97, 30)], offers: [lv(0.98, 30)] }; dry = 1; const W4t = W4s + 900; T = (W4t + 900 - 150) * 1000; win(W4t); const o6 = orders.length; await S2.tick();
    ok(orders.slice(o6).filter(o => /btc/.test(o.marketSlug)).length === 1 && logs.some(l => /no retry/.test(l)), 'no retry when the fresh price is more than 3¢ above the quote (98¢ vs 93¢)');
    dry = 1; bbo429 = 9; bbo['cpc-btc-updown-15m-x'] = null; const W4u = W4t + 900; T = (W4u + 900 - 150) * 1000; win(W4u); const o7 = orders.length; await S2.tick();
    ok(orders.slice(o7).filter(o => /btc/.test(o.marketSlug)).length === 2, 'if the best bid/offer read fails, the book is read instead and the retry still goes out'); bbo429 = 0; dry = 0; delete bbo['cpc-btc-updown-15m-x']; }
  { // 12/27 KREF: what Kalshi asked for the same side, kept per result; measuring only
    const K = {}, lg = [], hits = [], Z = polyus.create({ req, env, cfg: () => C, now: () => T, log: (...a) => lg.push(a.join(' ')), feed: null, kref: (c, t, up) => K[`${c}|${t}|${up}`], onResult: (q, w, pl) => hits.push([q.px, w, pl]) });
    const WK = W4 + 900 * 500; win(WK); shortOk = true; dry = 0; cash = 100; for (const k of Object.keys(books)) delete books[k]; books['cpc-btc-updown-15m-x'] = { bids: [lv(0.96, 30)], offers: [lv(0.97, 30)] };
    T = (WK + 750) * 1000; const ok0 = orders.length; await Z.tick(); const p = Z.state.p[0]; ok(orders.length === ok0 + 1 && p, 'a Kalshi price reader never blocks or changes a bet');
    K[`BTC|${p.c}|true`] = 0.79; polyus._resetSettle(); settle[p.slug] = 0; T = p.c + 120e3; await Z.settle(); delete settle[p.slug]; polyus._resetSettle(); ok(Z.state.kx && Z.state.kx.lo.n === 1 && Z.state.kx.lo.w === 0 && lg.some(l => /KREF .*LOST paid 0.97 Kalshi 0.79/.test(l)), 'a loss Kalshi had at 79¢ is filed under "Kalshi under 95¢"', lg.slice(-3).join(' | '));
    ok(hits.length === 1 && hits[0][0] === 0.97 && hits[0][1] === false && hits[0][2] < -0.9, 'v43.46: each settled real bet is passed on for the 160-hour price test', JSON.stringify(hits));
    const Z2 = polyus.create({ req, env, cfg: () => C, now: () => T, log: () => {}, feed: null }); Z2.load(JSON.parse(JSON.stringify(Z.blob()))); ok(Z2.state.kx.lo.n === 1, 'the comparison record survives a restart'); }
  { // v43.38: under the floor on Kalshi at the same moment = no buy; no answer or an error = buy as before
    const WQ = W4 + 900 * 700, lg = []; let K = 0.93, asked = []; shortOk = true; dry = 0; cash = 100; for (const k of Object.keys(books)) delete books[k];
    const mk = (cf, st) => polyus.create({ req, env, cfg: () => cf, now: () => T, log: (...a) => lg.push(a.join(' ')), feed: st, know: async (c, t, up) => { asked.push([c, t, up]); if (K === 'err') throw new Error('x'); return K; } });
    const go = async (i, k, up = true) => { K = k; const w = WQ + 900 * i; win(w); books['cpc-btc-updown-15m-x'] = up ? { bids: [lv(0.96, 30)], offers: [lv(0.97, 30)] } : { bids: [lv(0.03, 30)], offers: [lv(0.04, 30)] }; T = (w + 750) * 1000; const n = orders.length, z = mk({ ...C, LATE_MIN: 0.95 }, null); await z.tick(); return orders.length - n; };
    ok(await go(0, 0.93) === 0 && lg.some(l => /97¢ here, 93¢ on Kalshi/.test(l)), 'Kalshi 93¢, here 97¢ → no buy', lg.slice(-2).join(' | '));
    ok(asked[0][0] === 'BTC' && asked[0][1] === (WQ + 900) * 1000 && asked[0][2] === true, 'asks for the same coin, window and side', JSON.stringify(asked[0]));
    ok(await go(1, 0.95) === 1, 'Kalshi exactly at the floor → buys'); ok(await go(2, null) === 1, 'no Kalshi price → buys as before'); ok(await go(3, 'err') === 1, 'a failed Kalshi read → buys as before'); ok(await go(4, 0.9, false) === 0 && asked[asked.length - 1][2] === false, 'the Down side is checked too');
    ok(await go(5, 0.995) === 0 && lg.some(l => /97¢ here, 99.5¢ on Kalshi: over 99¢/.test(l)), 'v43.45: Kalshi over 99¢ (the Kalshi bot skips it) → no buy here', lg.slice(-2).join(' | '));
    ok(await go(6, 0.99) === 1, 'Kalshi exactly 99¢ → buys'); ok(await go(7, 0.995, false) === 0, 'over 99¢ on the Down side → no buy'); }
  { // v43.42: restarted while the database was down, bet, then the saved history arrives
    const mk = () => polyus.create({ req, env, cfg: () => C, now: () => T, log: () => {}, feed: null }), rk = (n, w, sum) => ({ n, w, sum, cost: n }), k0 = '2026-12-31';
    const A = mk(); A.load({ all: rk(2893, 2797, -37), hi: rk(2803, 2720, -25), lo: rk(90, 77, -12), kx: { hi: rk(251, 243, -2.74) }, day: { k: k0, ...rk(80, 78, -0.5), start: 20, stopped: false }, p: [{ slug: 'a', coin: 'BTC', up: true, px: 0.97, n: 1, fee: 0, cost: 0.97, c: T + 9e5, at: T }] });
    const N = mk(); N.load({ all: rk(3, 2, -0.9), hi: rk(3, 2, -0.9), lo: rk(0, 0, 0), kx: { hi: rk(2, 1, -0.95), lo: rk(1, 1, 0.05) }, day: { k: k0, ...rk(3, 2, -0.9), start: 19, stopped: false }, p: [{ slug: 'b', coin: 'ETH', up: true, px: 0.96, n: 1, fee: 0, cost: 0.96, c: T + 9e5, at: T }, { slug: 'a', coin: 'BTC', up: true, px: 0.97, n: 1, fee: 0, cost: 0.97, c: T + 9e5, at: T }] });
    N.merge(JSON.parse(JSON.stringify(A.blob()))); const s = N.state;
    ok(s.all.n === 2896 && s.all.w === 2799 && Math.abs(s.all.sum + 37.9) < 1e-9 && s.hi.n === 2806 && s.lo.n === 90 && s.kx.hi.n === 253 && s.kx.lo.n === 1, 'old and new Polymarket records are joined, nothing lost', JSON.stringify([s.all, s.kx]));
    ok(s.day.n === 83 && s.day.start === 20 && !s.day.stopped, 'the same day keeps counting from its real start', JSON.stringify(s.day)); ok(s.p.map(x => x.slug).join() === 'a,b' && s.done.a && s.done.b, 'open bets from both, each once', s.p.map(x => x.slug).join()); }
  { // v43.41: the owner's Polymarket buys obey Kalshi's pauses, per coin, and their own pause button
    const WH = W4 + 900 * 800; shortOk = true; dry = 0; cash = 100; for (const k of Object.keys(books)) delete books[k];
    books['cpc-btc-updown-15m-x'] = { bids: [lv(0.96, 30)], offers: [lv(0.97, 30)] }; books['cpceth-eth-updown-15m-x'] = { bids: [lv(0.96, 30)], offers: [lv(0.97, 30)] };
    let H = {}, B = null; const lg = [], X = polyus.create({ req, env, cfg: () => C, now: () => T, log: (...a) => lg.push(a.join(' ')), feed: null, hold: c => H[c] || null, blocked: () => B });
    const go = async i => { win(WH + 900 * i); T = (WH + 900 * i + 750) * 1000; const n = orders.length; await X.tick(); return orders.slice(n).map(o => (o.marketSlug.match(/-(btc|eth)-/) || [])[1]).join(','); };
    let r = await go(0); ok(r === 'btc,eth', 'no pause → both bought, as before', r);
    H = { BTC: 'BTC sudden drop' }; r = await go(1); ok(r === 'eth' && lg.some(l => /paused like Kalshi: BTC sudden drop/.test(l)), 'BTC paused on Kalshi → only BTC sits out here', r);
    H = { BTC: 'news', ETH: 'news' }; r = await go(2); ok(r === '', 'a news pause stops every coin', r);
    H = {}; B = 'paused by you'; r = await go(3); ok(r === '', 'the Polymarket pause button stops all buys', r); B = null; r = await go(4); ok(r === 'btc,eth', 'and they start again after it', r);
    const open = X.state.p.length; H = { BTC: 'news', ETH: 'news' }; B = 'paused by you'; for (const p of X.state.p) settle[p.slug] = 1; polyus._resetSettle(); T = (WH + 900 * 5 + 200) * 1000; for (let i = 0; i < 12 && X.state.p.length; i++) { await X.settle(); T += 50e3; } ok(open === 5 && X.state.p.length === 0, 'open bets still settle while paused', `${open} → ${X.state.p.length}`); for (const k of Object.keys(settle)) delete settle[k]; polyus._resetSettle(); }
  { // 12/26: "get in at N%" — buys from the live feed as soon as the leading side reaches the number
    const fb = {}; const FK = { book: x => { const k = x.replace(/-w\w+$/, ''); return fb[k] ? { ...fb[k] } : null; }, healthy: () => true, want: () => {} };
    const CE = { ...C, LATE_MIN: 0.7, LATE_AT: 70, LATE_MAXN: 3 }, sd = [], E = polyus.create({ req, env, cfg: () => CE, now: () => T, say: async t => sd.push(t), log: (...a) => logs.push(a.join(' ')), feed: FK }), N = polyus.create({ req, env, cfg: () => C, now: () => T, log: () => {}, feed: FK });
    const WE = W4 + 900 * 300; win(WE); shortOk = true; dry = 0; cash = 100; for (const k of Object.keys(books)) delete books[k]; for (const k of Object.keys(bbo)) delete bbo[k];
    const set = (b, a) => { fb['cpc-btc-updown-15m-x'] = { bid: b, ask: a, bidSize: 30, askSize: 30, state: 'MARKET_STATE_OPEN' }; books['cpc-btc-updown-15m-x'] = { bids: [lv(b, 30)], offers: [lv(a, 30)] }; };
    T = (WE + 10) * 1000; set(0.75, 0.76); const oe = orders.length; await E.tick(); ok(orders.length === oe, 'not in the first 30 seconds');
    T = (WE + 60) * 1000; set(0.60, 0.61); await E.tick(); ok(orders.length === oe, '61% is under their 70%');
    T += 10e3; set(0.71, 0.72); await N.tick(); ok(orders.length === oe, 'an account on normal does nothing early'); await E.tick();
    ok(orders.length === oe + 1 && orders[oe].quantity === '3' && E.state.p.length === 1 && /your 70% setting/.test(sd[0]), '72% → buys right away at the size they picked', JSON.stringify(orders.slice(oe)));
    T += 10e3; set(0.80, 0.81); await E.tick(); T = (WE + 750) * 1000; set(0.96, 0.97); await E.tick(); ok(orders.length === oe + 1, 'one buy per market, also at 12½ minutes');
    const E2 = polyus.create({ req, env, cfg: () => CE, now: () => T, log: () => {}, feed: FK }); E2.load(E.blob()); await E2.tick(); ok(orders.length === oe + 1, 'a restart does not buy it twice');
    polyus.create({ req, env, cfg: () => C, now: () => T, log: () => {}, feed: null }); }
  { // v43.13 live WebSocket feed: used when the REST book is rate-limited, and to price the retry
    const fb = {}, wanted = []; const FK = { book: x => { const k = x.replace(/-w\w+$/, ''); return fb[k] ? { ...fb[k] } : null; }, healthy: () => true, want: x => wanted.push(...x) };
    const H = polyus.create({ req, env, cfg: () => C, now: () => T, log: (...a) => logs.push(a.join(' ')), feed: FK }); shortOk = true; cash = 35;
    const W5 = W4 + 900 * 20; win(W5); for (const k of Object.keys(books)) delete books[k]; for (const k of Object.keys(bbo)) delete bbo[k];
    books['cpc-btc-updown-15m-x'] = { bids: [lv(0.96, 30)], offers: [lv(0.97, 30)] };
    T = (W5 + 900 - 200) * 1000; await H.tick(); ok(wanted.some(x => /btc/.test(x)), 'subscribes to the window\'s markets a minute before buying');
    books['cpc-btc-updown-15m-x'] = { bids: [lv(0.93, 30)], offers: [lv(0.94, 30)] }; fb['cpc-btc-updown-15m-x'] = { bid: 0.96, ask: 0.97, bidSize: 30, askSize: 30, state: 'MARKET_STATE_OPEN' };
    all429 = 99; T = (W5 + 900 - 150) * 1000; const o8 = orders.length; await H.tick(); all429 = 0;
    const b8 = orders.slice(o8).filter(o => /btc/.test(o.marketSlug));
    ok(b8.length === 1 && b8[0].price.value === '0.980' && b8[0].quantity === '2', 'the live feed is the primary book (feed 97¢ while REST lags at 94¢ and is even rate-limited) → BID 2 at 98¢', JSON.stringify(b8.map(o => [o.price.value, o.quantity])));
    const W6 = W5 + 900; win(W6); dry = 1; fb['cpc-btc-updown-15m-x'] = { bid: 0.93, ask: 0.94, bidSize: 30, askSize: 30 }; T = (W6 + 900 - 150) * 1000; const o9 = orders.length;
    const realBook = FK.book; FK.book = x => { const r = realBook(x); if (r && orders.length > o9) { r.bid = 0.97; r.ask = 0.98; } return r; }; await H.tick(); FK.book = realBook;
    ok(orders.slice(o9).filter(o => /btc/.test(o.marketSlug)).length === 1 && logs.some(l => /retry priced from live feed/.test(l)) && logs.some(l => /no retry/.test(l)), 'after an expiry the live feed prices the retry (98¢ now > 94¢ + 3¢ → no retry)');
    const W7 = W6 + 900; win(W7); dry = 0; books['cpc-btc-updown-15m-x'] = { bids: [lv(0.96, 30)], offers: [lv(0.97, 30)] }; fb['cpc-btc-updown-15m-x'] = { bid: 0.99, ask: 0.5, bidSize: 30, askSize: 30 }; T = (W7 + 900 - 150) * 1000; const o10 = orders.length; await H.tick();
    const b10 = orders.slice(o10).filter(o => /btc/.test(o.marketSlug));
    ok(b10.length === 1 && b10[0].price.value === '0.980' && logs.some(l => /POLYUS ORDER rest cpc-btc/.test(l)), 'a nonsense feed book (bid above ask) is ignored; the REST book is used', JSON.stringify(b10.map(o => o.price.value)));
    const W8 = W7 + 900; win(W8); delete fb['cpc-btc-updown-15m-x']; T = (W8 + 900 - 150) * 1000; const o11 = orders.length; await H.tick();
    ok(orders.slice(o11).filter(o => /btc/.test(o.marketSlug)).length === 1, 'a market the feed has no book for is bought from the REST book');
    { const W9 = W8 + 900; win(W9); books['cpc-btc-updown-15m-x'] = { bids: [lv(0.98, 30)], offers: [lv(0.99, 30)] }; fb['cpc-btc-updown-15m-x'] = { bid: 0.99, ask: 0, bidSize: 30, askSize: 0, state: 'MARKET_STATE_OPEN' };
      T = (W9 + 900 - 150) * 1000; const o12 = orders.length; await H.tick();
      ok(orders.slice(o12).filter(o => /btc/.test(o.marketSlug)).length === 0 && logs.some(l => /favorite over 99¢/.test(l)), 'live 12/13 12:27 AM: feed "bid 99¢, ask none" (favorite over 99¢) → skip; the stale REST 99¢ ask is not used');
      const W10 = W9 + 900; win(W10); books['cpceth-eth-updown-15m-x'] = { bids: [lv(0.01, 30)], offers: [lv(0.02, 30)] }; fb['cpceth-eth-updown-15m-x'] = { bid: 0, ask: 0.01, bidSize: 0, askSize: 30, state: 'MARKET_STATE_OPEN' };
      T = (W10 + 900 - 150) * 1000; const o13 = orders.length; await H.tick();
      ok(orders.slice(o13).filter(o => /eth/.test(o.marketSlug)).length === 0, 'same for a Down favorite over 99¢ (feed: YES ask 1¢, no YES bids) → skip');
      delete books['cpceth-eth-updown-15m-x']; delete fb['cpc-btc-updown-15m-x']; delete fb['cpceth-eth-updown-15m-x']; }
    { const B = 'cpc-btc-updown-15m-x', isB = o => /btc/.test(o.marketSlug); let W11 = W8 + 900 * 5; // live 12/24 4:12 AM: HYPE UP bought at 32¢
      const go = async (bk, f) => { win(W11); books[B] = bk; if (f) fb[B] = { bidSize: 30, askSize: 30, state: 'MARKET_STATE_OPEN', ...f }; else delete fb[B]; T = (W11 + 900 - 150) * 1000; const o = orders.length; await H.tick(); W11 += 900; return orders.slice(o).filter(isB); };
      const upB = { bids: [lv(0.95, 30)], offers: [lv(0.96, 30)] }, dnB = { bids: [lv(0.04, 30)], offers: [lv(0.05, 30)] };
      ok((await go(upB, { bid: 0.12, ask: 0.28 })).length === 0 && logs.some(l => /live feed says 0.28/.test(l)), 'live 12/24 4:12 AM: feed 12/28¢, lagging REST book says Up 96¢ → no buy (it filled at 32¢ on the losing side)');
      ok((await go(dnB, { bid: 0.7, ask: 0.85 })).length === 0, 'same the other way: REST says Down 96¢, feed says Up is winning → no buy');
      ok((await go(upB, { bid: 0.8, ask: 0.97 })).length === 1, 'a wide feed book that agrees (Up ask 97¢) does not block the buy');
      ok((await go(upB, { bid: 0.99, ask: 0.5 })).length === 1, 'a crossed feed book still proves nothing');
      delete books[B]; delete fb[B]; }
    dry = 0; delete bbo['cpc-btc-updown-15m-x']; polyus.create({ req, env, feed: null }); }
  { const G = polyus.create({ req, env, cfg: () => C, now: () => T, log: (...a) => logs.push(a.join(' ')) }); shortOk = true; dry = 1; book429 = 9; bbo429 = 9;
    const W4b = W4 + 900; T = (W4b + 900 - 150) * 1000; win(W4b); for (const k of Object.keys(books)) delete books[k]; books['cpceth-eth-updown-15m-x'] = { bids: [lv(0.05, 30)], offers: [lv(0.06, 30)] }; await G.tick();
    ok(G.state.noShort === '', 'a 429 on the re-quote after an expired Down order does NOT switch Down favorites off for the day (live 12/12 1:57 AM CT: one 429 → Down skipped all day)'); dry = 0; book429 = 0; bbo429 = 0; }
  const B = polyus.create({ req, env, cfg: () => C, now: () => T, blocked: () => 'a newer copy of the bot is running', log: (...a) => logs.push(a.join(' ')) });
  const W5 = W4 + 900; T = (W5 + 900 - 150) * 1000; win(W5); const o3 = orders.length; await B.tick();
  ok(orders.length === o3 && logs.some(l => /newer copy/.test(l)), 'no orders while another copy of the bot is running');

  console.log('\n5. Day stop at −50%');
  const D = polyus.create({ req, env, cfg: () => C, now: () => T, say: async t => said.push(t) }); D.state.day = { k: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(T)), n: 0, w: 0, sum: -17, cost: 0, start: 35, stopped: false };
  D.state.p.push({ slug: 's', coin: 'BTC', up: true, px: 0.97, n: 2, fee: 0.01, cost: 1.95, c: T - 120e3, at: T }); settle.s = 0;
  { const left = 900 - Math.floor(T / 1000) % 900; ok(left <= 160 && (await D.settle()).length === 0 && D.state.p.length === 1, 'no settlement reads during the buying seconds'); T += 300e3; }
  await D.settle();
  ok(D.state.day.stopped && said.some(t => /POLYMARKET day stop/.test(t)), 'losing half the day\'s starting money stops real Polymarket buys until midnight');

  console.log('\n6. Restart');
  const R = polyus.create({ req, env, cfg: () => C, now: () => T }); R.load(JSON.parse(JSON.stringify(U.blob())));
  ok(R.state.all.n === U.state.all.n && R.state.noShort === U.state.noShort, 'record restored after a restart');
  { const L = polyus.create({ req, env, cfg: () => C, now: () => T, log: () => {} }); L.load({ noShort: U.state.day.k }); ok(L.state.noShort === '', 'an old Down-off flag saved without a reason (the 429 defect) is cleared at load'); }
  ok(/POLYMARKET REAL/.test(U.lines()) && /waiting for API keys/.test(polyus.create({ req, env: {} }).lines()), '/poly text (with and without keys)');

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
