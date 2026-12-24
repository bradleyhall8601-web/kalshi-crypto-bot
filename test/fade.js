// Underdog paper test (fade.js). No network. Run: node test/fade.js
'use strict';
const fs = require('fs'), path = require('path'), F = require('../fade');
let pass = 0, fail = 0; const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };
(async () => {
  let T = Date.parse('2026-12-24T00:01:20Z'); const C = Date.parse('2026-12-24T00:15:00Z'), iso = t => new Date(t).toISOString(), res = {}, said = [];
  const mk = () => F.create({ now: () => T, say: async t => said.push(t), result: async t => res[t] || '' });
  const X = mk(), m = (t, c = C) => ({ ticker: t, event_ticker: 'E' + t, close_time: iso(c) });
  X.entry(m('A'), 13.6, 'm15', { yb: 0.60, ya: 0.62, na: 0.40 }); // leader YES → buy NO at its own ask 40¢
  X.entry(m('B'), 13.6, 'm15', { yb: 0.30, ya: 0.33, na: 0.70 }); // leader NO → buy YES at 33¢
  X.entry(m('D'), 13.6, 'm15', { yb: 0.49, ya: 0.51, na: 0.51 }); // no leader
  X.entry(m('A'), 13.5, 'm15', { yb: 0.80, ya: 0.82, na: 0.20 }); // same window again
  X.entry(m('G'), 13.6, 'h1', { yb: 0.80, ya: 0.82, na: 0.20 }); // wrong kind
  X.entry(m('H'), 13.6, 'm15', { yb: 0.60, ya: 0.62, na: NaN }); // no seller
  ok(X.state.p.map(o => o.t + o.s + o.px).join() === 'An0.4,By0.33', 'buys the underdog at its own ask, once per window', JSON.stringify(X.state.p));
  ok(Math.abs(X.state.p[0].sp - 0.02) < 1e-9, 'records the spread');
  T = C + 4 * 60e3; res.A = 'no'; await X.grade(); ok(X.state.p.length === 2 && !X.state.r.u1, 'a window waits until every coin has a result');
  res.B = 'no'; await X.grade(); const R = X.state.r.u1, want = (1 - 0.4 - F.fee(0.4)) + (-0.33 - F.fee(0.33));
  ok(R.n === 2 && R.w === 1 && R.nw === 1 && Math.abs(R.sum - want) < 1e-4, 'grades with fees, one window', JSON.stringify(R));
  const Y = mk(); Y.load(JSON.parse(JSON.stringify(X.blob()))); ok(JSON.stringify(Y.state.r) === JSON.stringify(X.state.r), 'survives a restart');
  // clustered error: 9 coins that always win or lose together must count as one observation, not nine
  const sim = (wins, coins, days, px = 0.4) => { const r = { n: 0, w: 0, sum: 0, nw: 0, t2: 0, tc: 0, c2: 0, px: 0, sp: 0, t0: 1, t1: 1 + days * 86400e3 }; for (const w of wins) { const t = coins * (w - px - F.fee(px)); r.n += coins; r.w += w * coins; r.sum += t; r.nw++; r.t2 += t * t; r.tc += t * coins; r.c2 += coins * coins; } return r; };
  const seq = (n, wr) => Array.from({ length: n }, (_, i) => (i * wr) % 1 < wr ? 1 : 0);
  const a = F.stats(sim(seq(1000, 0.45), 1, 20)), b = F.stats(sim(seq(1000, 0.45), 9, 20));
  ok(Math.abs(a.se - b.se) < 1e-9 && Math.abs(a.se - Math.sqrt(0.45 * 0.55 / 1000)) < 5e-4, 'coins that move together do not shrink the error', `${a.se} ${b.se}`);
  ok(F.passes(F.stats(sim(seq(1500, 0.5), 9, 20)), 'm15'), 'a real edge passes');
  ok(!F.passes(F.stats(sim(seq(1500, 0.5), 9, 5)), 'm15'), 'not before 14 days');
  ok(!F.passes(F.stats(sim(seq(900, 0.5), 9, 20)), 'm15'), 'not before 1,000 windows');
  ok(!F.passes(F.stats(sim(seq(1500, 0.43), 9, 20)), 'm15'), 'a small lucky-looking edge does not pass');
  const src = fs.readFileSync(path.join(__dirname, '../fade.js'), 'utf8'), srv = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  ok(!/orders|lateLive|'POST'/.test(src.replace(/\/\/.*$/gm, '')) && !/FADE\.(rule|stats)\(/.test(srv), 'paper only: no path to an order');
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
