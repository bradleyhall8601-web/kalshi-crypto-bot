// v43.25: the owner's and every user's Polymarket copies share one settlement read per market; a 429 pauses settlement reads. Run: node test/settleshare.js
'use strict';
process.env.BOT_TEST = '1';
const crypto = require('crypto');
const polyus = require('../polyus');
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };

(async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(16);
  const env = { BOT_TEST: '1', POLY_US_KEY_ID: 'key-1', POLY_US_SECRET: Buffer.concat([seed, publicKey.export({ format: 'der', type: 'spki' }).subarray(12)]).toString('base64') };
  let T = Date.parse('2026-12-14T19:05:00Z'), reads = 0, mode = 'pending';
  const req = async url => {
    if (/\/settlement$/.test(url)) { reads++; if (mode === '429') throw new Error('GET x -> 429: <!doctype html>'); if (mode === 'pending') throw new Error('GET x -> 404: not settled'); return { settlement: 1 }; }
    if (/\/v1\/account\/balances/.test(url)) return { balances: [{ currentBalance: 50, buyingPower: 50 }] };
    if (/\/v1\/markets\?/.test(url)) return { markets: [] };
    throw new Error('unexpected ' + url);
  };
  polyus._resetSettle();
  const mk = () => polyus.create({ req, env, cfg: () => ({ LATE_MIN: 0.95, LATE_MAX: 0.99, LATE_MAXN: 5 }), now: () => T, log: () => {}, say: async () => {} });
  const A = mk(), B = mk(); // the owner's copy and a user's copy
  const pos = () => ({ slug: 'cpc-btc-updown-15m-x', coin: 'BTC', up: true, px: 0.97, n: 2, fee: 0.01, cost: 1.95, c: T - 120e3, at: T });
  A.state.p.push(pos()); B.state.p.push(pos());

  console.log('\nShared settlement reads');
  await A.settle(); await B.settle(); ok(reads === 1, 'not settled yet: the user\'s copy reuses the owner\'s answer (1 read, not 2)', reads);
  T += 50e3; mode = 'settled'; await A.settle(); await B.settle();
  ok(reads === 2 && A.state.p.length === 0 && B.state.p.length === 0 && A.state.all.w === 1 && B.state.all.w === 1, 'settled: one read books the win for both', `reads ${reads}`);

  console.log('\nA 429 pauses settlement reads');
  polyus._resetSettle(); reads = 0; mode = '429'; const C = mk(), D = mk();
  C.state.p.push({ ...pos(), slug: 'cpc-eth-updown-15m-y' }); D.state.p.push({ ...pos(), slug: 'cpc-sol-updown-15m-y' });
  await C.settle(); await D.settle(); ok(reads === 1, 'after a 429 the next settlement read (another market, another account) waits', reads);
  T += 25e3; mode = 'settled'; D.state.p.forEach(x => { x.nx = 0; }); await D.settle(); ok(reads === 2 && D.state.p.length === 0, 'reads resume after 20 s');

  console.log('\nA market that keeps drawing 429s does not hold up the others (live 12/23 evening)');
  polyus._resetSettle(); T = Date.parse('2026-12-14T19:05:00Z'); const asked = [], req2 = async (url, o) => { if (/\/settlement$/.test(url)) { asked.push(url.split('/')[5]); if (/stuck/.test(url)) throw new Error('GET x -> 429: <!doctype html>'); return { settlement: 1 }; } return req(url, o); };
  const E = polyus.create({ req: req2, env, cfg: () => ({ LATE_MIN: 0.95, LATE_MAX: 0.99, LATE_MAXN: 5 }), now: () => T, log: () => {}, say: async () => {} });
  E.state.p.push({ ...pos(), slug: 'stuck' }, { ...pos(), slug: 'second' }, { ...pos(), slug: 'third' });
  await E.settle(); ok(asked.join() === 'stuck' && E.state.p.length === 3, 'the first 429 still pauses that round', asked.join());
  T += 50e3; await E.settle(); ok(asked.join() === 'stuck,second,third,stuck' && E.state.p.map(x => x.slug).join() === 'stuck', 'next round the others go first and are booked', asked.join());

  console.log('\nAll finished bets in one request (v43.43)');
  { const row = (slug, up, dn, status = 'MARKET_STATUS_RESOLVED') => ({ slug, status, closed: true, outcomePrices: `["${up}","${dn}"]`, marketSides: [{ description: 'Yes', price: up, long: true }, { description: 'No', price: dn, long: false }] }); // shape copied from the live answer 12/31 7:09 PM CT (XRP Down won, BTC Up won)
    ok(polyus.resultOf(row('a', '1', '0')) === 1 && polyus.resultOf(row('a', '0', '1')) === 0, 'final: Up won / Down won');
    ok(polyus.resultOf(row('a', '0.99', '0.01', 'MARKET_STATUS_OPEN')) === null && polyus.resultOf(row('a', '1', '0', 'MARKET_STATUS_RESOLVING')) === null && polyus.resultOf(row('a', '1', '0', 'MARKET_STATUS_CLOSED')) === null, 'open, closed or resolving is never booked, whatever the price says');
    ok([undefined, {}, row('a', '1', '1'), row('a', '0', '0'), row('a', '0.5', '0.5'), row('a', null, '1'), row('a', '', '1'), { slug: 'a', status: 'MARKET_STATUS_RESOLVED' }, row('a', '1', '0', 'MARKET_STATUS_UNSPECIFIED')].every(m => polyus.resultOf(m) === undefined), 'missing, half or contradictory answers are never guessed');
    const world = o => { polyus._resetSettle(); const w = { lists: [], singles: [], rows: [], one: {}, listErr: null, ...o }; w.req = async url => { if (/\/v1\/markets\?/.test(url)) { w.lists.push(url); if (w.listErr) throw new Error(w.listErr); const q = new URL(url).searchParams.getAll('slug'); return { markets: w.rows.filter(r => q.includes(r.slug)) }; } const m = url.match(/markets\/([^/]+)\/settlement$/); if (m) { w.singles.push(m[1]); if (!(m[1] in w.one)) throw new Error('GET x -> 404: not settled'); return { settlement: w.one[m[1]] }; } return req(url); };
      w.mk = () => polyus.create({ req: w.req, env, cfg: () => ({ LATE_MIN: 0.95, LATE_MAX: 0.99, LATE_MAXN: 5 }), now: () => T, log: () => {}, say: async () => {} }); return w; };
    const bet = (slug, up) => ({ ...pos(), slug, up, c: T - 120e3 }), coins = ['btc', 'eth', 'sol', 'xrp', 'doge', 'bnb', 'zec', 'hype'];
    let w = world({ rows: coins.map((c, i) => row(c, i % 2 ? '0' : '1', i % 2 ? '1' : '0')) }); const P = w.mk(), Q = w.mk(); coins.forEach((c, i) => { P.state.p.push(bet(c, !(i % 2))); Q.state.p.push(bet(c, i !== 0 && !(i % 2))); });
    await P.settle(); await Q.settle();
    ok(w.lists.length === 1 && w.singles.length === 0, '8 bets on two accounts: 1 request in total (was 8)', `${w.lists.length} lists, ${w.singles.length} singles`);
    ok(P.state.all.n === 8 && P.state.all.w === 8 && Q.state.all.n === 8 && Q.state.all.w === 7 && !P.state.p.length && !Q.state.p.length, 'every bet booked once with the right winner, a loss stays a loss', JSON.stringify([P.state.all, Q.state.all]));
    w = world({ rows: [row('a', '1', '0'), row('b', '0.5', '0.5', 'MARKET_STATUS_RESOLVING')] }); const R1 = w.mk(); R1.state.p.push(bet('a', true), bet('b', true)); await R1.settle(); ok(R1.state.p.map(x => x.slug).join() === 'b' && w.singles.length === 0, 'one still pending waits, without extra requests');
    T += 50e3; w.rows[1] = row('b', '0', '1'); await R1.settle(); ok(!R1.state.p.length && R1.state.all.w === 1 && R1.state.all.n === 2, 'and is booked on the next round');
    w = world({ rows: [row('a', '1', '0')], one: { lost: 0 } }); const R2 = w.mk(); R2.state.p.push(bet('a', true), bet('lost', true)); await R2.settle(); ok(!R2.state.p.length && w.singles.join() === 'lost', 'a market the list leaves out is asked the old way');
    w = world({ rows: [row('late', '0.5', '0.5', 'MARKET_STATUS_RESOLVING')], one: { late: 1 } }); const R3 = w.mk(); R3.state.p.push({ ...bet('late', true), c: T - 700e3 }); await R3.settle(); ok(!R3.state.p.length && w.singles.join() === 'late', 'still pending 10 min after the close: the old way is asked too');
    w = world({ listErr: 'GET x -> 500: oops', one: { a: 1, b: 0 } }); const R4 = w.mk(); R4.state.p.push(bet('a', true), bet('b', true)); await R4.settle(); ok(!R4.state.p.length && R4.state.all.w === 1 && w.singles.length === 2, 'the list is broken: everything still settles one by one'); R4.state.p.push(bet('c', true)); await R4.settle(); ok(w.lists.length === 1, 'and the broken list is left alone for 5 minutes');
    w = world({ listErr: 'GET x -> 429: <!doctype html>', one: { a: 1, b: 1 } }); const R5 = w.mk(); R5.state.p.push(bet('a', true), bet('b', true)); await R5.settle(); ok(w.lists.length === 1 && w.singles.length === 0 && R5.state.p.length === 2, 'a 429 on the list: nothing else is asked for 20 s, nothing lost'); T += 50e3; w.listErr = null; w.rows = [row('a', '1', '0'), row('b', '1', '0')]; await R5.settle(); ok(!R5.state.p.length && R5.state.all.w === 2, 'then both are booked');
    w = world({ rows: Array.from({ length: 30 }, (_, i) => row('m' + i, '1', '0')) }); const R6 = w.mk(); for (let i = 0; i < 30; i++) R6.state.p.push(bet('m' + i, true)); await R6.settle(); ok(new URL(w.lists[0]).searchParams.getAll('slug').length === 20, 'never more than 20 markets in one request'); }

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
