// Polymarket paper (Brad 12/11 9:05 AM CT): same rule as real Kalshi money, paper only. Run: node test/poly.js
'use strict';
const poly = require('../poly');
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };

(async () => {
  const START = 1797000300; // a 15-min boundary (multiple of 900)
  let T = (START + 900 - 150) * 1000; // 12½ min in
  const ev = {}, books = {}, seen = [], logs = [], said = [];
  const req = async url => { seen.push(url);
    let m = url.match(/events\/slug\/(.+)$/); if (m) { if (!ev[m[1]]) throw new Error('GET -> 404'); return ev[m[1]]; }
    m = url.match(/book\?token_id=(.+)$/); if (m) return books[m[1]] || { bids: [], asks: [] };
    throw new Error('unexpected ' + url); };
  const mkEv = (slug, a, extra = {}) => { ev[slug] = { markets: [{ clobTokenIds: JSON.stringify([slug + '-up', slug + '-down']), outcomes: '["Up","Down"]', outcomePrices: '["0.5","0.5"]', closed: false, acceptingOrders: true, ...extra }] }; Object.assign(books, a); };
  const lv = (p, s) => ({ price: String(p), size: String(s) });
  const C = { LATE_MIN: 0.9, LATE_MAX: 0.99, LATE_MAXN: 2 };
  const P = poly.create({ req, log: (...a) => logs.push(a.join(' ')), sayP: async t => said.push(t), cfg: () => C, now: () => T });

  console.log('\n1. Pieces');
  const b = poly.book({ bids: [lv(0.01, 100), lv(0.95, 10)], asks: [lv(0.99, 5), lv(0.97, 3), lv(0.97, 2)] });
  ok(b.bid === 0.95 && b.ask === 0.97 && b.askSize === 5, 'best bid/ask found without trusting array order; size at the best ask summed', JSON.stringify(b));
  ok(Math.abs(poly.fee(2, 0.96) - 2 * 0.07 * 0.96 * 0.04) < 1e-4, 'taker fee = shares × 0.07 × p × (1−p)');
  ok(poly.slugOf('btc', START) === `btc-updown-15m-${START}`, 'slug = coin-updown-15m-<window start>');

  console.log('\n2. Entry at 12½ min — same rule as Kalshi');
  const s = c => poly.slugOf(c, START);
  mkEv(s('btc'), { [s('btc') + '-up']: { bids: [lv(0.96, 50)], asks: [lv(0.97, 40)] }, [s('btc') + '-down']: { bids: [lv(0.02, 50)], asks: [lv(0.04, 40)] } }); // Up 97¢ → 2 shares
  mkEv(s('eth'), { [s('eth') + '-up']: { bids: [lv(0.05, 50)], asks: [lv(0.07, 40)] }, [s('eth') + '-down']: { bids: [lv(0.91, 50)], asks: [lv(0.92, 40)] } }); // Down 92¢ → 1 share
  mkEv(s('sol'), { [s('sol') + '-up']: { bids: [lv(0.7, 50)], asks: [lv(0.72, 40)] }, [s('sol') + '-down']: { bids: [lv(0.27, 50)], asks: [lv(0.29, 40)] } }); // 72¢ → under 90¢ skip
  mkEv(s('xrp'), { [s('xrp') + '-up']: { bids: [lv(0.99, 50)], asks: [lv(0.995, 40)] }, [s('xrp') + '-down']: { bids: [lv(0.004, 50)], asks: [lv(0.01, 40)] } }); // over 99¢ skip
  mkEv(s('doge'), { [s('doge') + '-up']: { bids: [lv(0.95, 50)], asks: [lv(0.96, 0.4)] }, [s('doge') + '-down']: { bids: [lv(0.03, 50)], asks: [lv(0.05, 40)] } }); // no full share for sale
  // hype, bnb: no market (404)
  await P.tick();
  const pos = Object.fromEntries(P.state.p.map(x => [x.coin, x]));
  ok(pos.btc && pos.btc.side === 'Up' && pos.btc.n === 2 && pos.btc.px === 0.97, 'BTC Up at 97¢ → 2 shares (95¢+)', JSON.stringify(pos.btc));
  ok(pos.eth && pos.eth.side === 'Down' && pos.eth.n === 1 && pos.eth.px === 0.92 && pos.eth.i === 1, 'ETH Down at 92¢ → 1 share', JSON.stringify(pos.eth));
  ok(!pos.sol && logs.some(l => /POLY skip sol.*leader under 90¢/.test(l)), 'SOL leader 72¢ skipped (under the 90¢ floor)');
  ok(!pos.xrp && logs.some(l => /POLY skip xrp.*over 99¢/.test(l)), 'XRP 99.5¢ skipped (over 99¢)');
  ok(!pos.doge && logs.some(l => /POLY skip doge.*nobody selling/.test(l)), 'DOGE skipped: less than one share resting at the best ask');
  ok(!pos.hype && !pos.bnb && P.state.p.length === 2, 'no market for HYPE/BNB → nothing bought, no crash');
  const n0 = seen.length; await P.tick();
  ok(seen.length === n0 && P.state.p.length === 2, 'one attempt per coin per window (a second tick buys nothing more)');
  T = (START + 900 - 300) * 1000; const P2 = poly.create({ req, cfg: () => C, now: () => T }); await P2.tick();
  ok(P2.state.p.length === 0, 'nothing bought outside the 12½-min moment (5 min left)');
  C.LATE_MIN = 0.55; T = (START + 900 - 150) * 1000; const P3 = poly.create({ req, cfg: () => C, now: () => T }); await P3.tick();
  ok(P3.state.p.some(x => x.coin === 'sol' && x.px === 0.72 && x.n === 1), 'shares Kalshi\'s settings: /set latemin 0.55 lets the 72¢ SOL favorite in'); C.LATE_MIN = 0.9;

  console.log('\n3. Settlement from Polymarket\'s own result');
  T = (START + 900 + 30) * 1000; await P.tick();
  ok(P.state.p.length === 2 && P.state.all.n === 0, 'not settled until a minute after the close');
  T = (START + 900 + 120) * 1000; await P.tick();
  ok(P.state.p.length === 2, 'still open while Polymarket has not resolved it');
  ev[s('btc')].markets[0] = { ...ev[s('btc')].markets[0], closed: true, outcomePrices: '["1","0"]' }; // Up won
  ev[s('eth')].markets[0] = { ...ev[s('eth')].markets[0], closed: true, outcomePrices: '["1","0"]' }; // Up won → ETH Down lost
  await P.tick();
  const btcPl = Math.round((2 * 0.03 - poly.fee(2, 0.97)) * 100) / 100, ethPl = Math.round((-0.92 - poly.fee(1, 0.92)) * 100) / 100;
  ok(P.state.p.length === 0 && P.state.all.n === 2 && P.state.all.w === 1 && Math.abs(P.state.all.sum - (btcPl + ethPl)) < 0.011, 'BTC won, ETH lost; P&L after fees', JSON.stringify(P.state.all));
  ok(P.state.hi.n === 1 && P.state.hi.w === 1 && P.state.lo.n === 1 && P.state.lo.w === 0, 'split by band: 95¢+ vs under 95¢');
  ok(said.length === 1 && /POLYMARKET PAPER/.test(said[0]) && /✅ BTC/.test(said[0]) && /❌ ETH/.test(said[0]) && logs.some(l => /POLY RECORD n=2/.test(l)), 'results reported and logged', said[0]);

  console.log('\n4. Restart: record and open bets survive');
  const Q = poly.create({ req, cfg: () => C, now: () => T }); Q.load(JSON.parse(JSON.stringify({ ...P.blob(), p: [{ slug: 'x', coin: 'btc', i: 0, side: 'Up', px: 0.96, n: 2, fee: 0.01, c: 1, at: 1 }] })));
  ok(Q.state.all.n === 2 && Q.state.hi.n === 1 && Q.state.p.length === 1 && Q.state.done.x, 'record and open paper bets restored; restored bets are not bought twice');
  ok(/POLYMARKET PAPER/.test(P.lines()) && /All: 2/.test(P.lines()), '/poly text', P.lines());

  console.log('\n5. Errors never stop it');
  const E = poly.create({ req: async () => { throw new Error('GET -> 403: blocked'); }, log: (...a) => logs.push(a.join(' ')), cfg: () => C, now: () => (START + 900 - 150) * 1000 });
  await E.tick();
  ok(E.state.p.length === 0 && E.state.last && /403/.test(E.state.last.msg) && /last error/.test(E.lines()), 'a blocked or failed read is logged and shown, nothing bought, no crash');

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
