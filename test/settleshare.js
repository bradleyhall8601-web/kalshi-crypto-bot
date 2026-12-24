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

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
