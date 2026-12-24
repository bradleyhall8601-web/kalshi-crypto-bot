// Underdog test (12/23, Brad 5:45 PM CT "Find the proven edge"). PAPER ONLY: nothing here can place an order.
// Why: over 2,643 practice trades the leader bought at minute 1 of a 15-min window won 4.8 points less often than its ask said (minute 2: 3.3 over 3,003;
// hourly at 10 minutes: 3.0 over 2,038). If that is real, the other side is cheap, but only if its own ask (the spread) leaves room. Those trades came from a few days
// and coins move together, so this measures it forward: the underdog at its real ask, after fees, judged per WINDOW (all coins of one close = one observation).
// The three rules and the bar are fixed in advance; passing only sends a message. Real money needs Brad's OK.
'use strict';
const RULES = [{ id: 'u1', kind: 'm15', lo: 13.25, hi: 14, name: '15-min, minute 1' }, { id: 'u2', kind: 'm15', lo: 12.25, hi: 13, name: '15-min, minute 2' }, { id: 'h10', kind: 'h1', lo: 48, hi: 50, name: 'hourly, minute 10' }];
const PROOF = { windows: { m15: 1000, h1: 300 }, days: 14, z: 2.6 }; // z 2.6 instead of 2: three rules are tried at once
const rec = () => ({ n: 0, w: 0, sum: 0, nw: 0, t2: 0, tc: 0, c2: 0, px: 0, sp: 0, t0: 0, t1: 0 });
const fee = p => 0.07 * p * (1 - p);
const r5 = x => Math.round(x * 1e5) / 1e5;
function stats(R) { // ratio estimate with window-clustered error
  if (!R || !R.n) return { n: 0, nw: 0, avg: 0, lb: -1, wr: 0, days: 0, px: 0, sp: 0 };
  const a = R.sum / R.n, v = Math.max(0, R.t2 - 2 * a * R.tc + a * a * R.c2), se = R.nw > 1 ? Math.sqrt(v * R.nw / (R.nw - 1)) / R.n : 1;
  return { n: R.n, nw: R.nw, avg: a, se, lb: a - PROOF.z * se, wr: R.w / R.n, days: (R.t1 - R.t0) / 86400e3, px: R.px / R.n, sp: R.sp / R.n };
}
const passes = (s, kind) => s.nw >= PROOF.windows[kind] && s.days >= PROOF.days && s.lb > 0;
function create({ now = Date.now, log = () => {}, say = async () => {}, result }) {
  const state = { r: {}, p: [], told: {} };
  function entry(m, mins, kind, q) { // q: {yb, ya, na} from the live market
    const { yb, ya, na } = q; if (!(ya > 0 && ya < 1 && na > 0 && na < 1 && yb >= 0)) return;
    const c = Date.parse(m.close_time); if (!(c > 0)) return;
    for (const R of RULES) { if (R.kind !== kind || mins < R.lo || mins > R.hi || state.p.some(o => o.r === R.id && o.ev === m.event_ticker)) continue;
      const mid = (yb + ya) / 2; if (mid > 0.47 && mid < 0.53) { continue; } // no clear leader yet: the same test the leader records used
      const side = mid >= 0.53 ? 'no' : 'yes', px = side === 'yes' ? ya : na;
      state.p.push({ r: R.id, t: m.ticker, ev: m.event_ticker, s: side[0], px, sp: r5(ya + na - 1), c }); log('FADE', R.id, m.ticker, side, px, `spread ${((ya + na - 1) * 100).toFixed(1)}¢`); }
  }
  async function grade() { // a window is booked once, when every coin in it has a result (or after 6 h with what there is)
    const g = {}; for (const o of state.p) if (now() > o.c + 3 * 60e3) (g[o.r + '|' + o.c] = g[o.r + '|' + o.c] || []).push(o);
    const res = {}; let booked = 0;
    for (const [key, xs] of Object.entries(g)) { const id = key.split('|')[0], late = now() > xs[0].c + 6 * 3600e3;
      for (const o of xs) if (res[o.t] === undefined) { try { res[o.t] = await result(o.t); } catch (e) { res[o.t] = ''; } }
      const ok = xs.filter(o => res[o.t] === 'yes' || res[o.t] === 'no'); if (ok.length < xs.length && !late) continue;
      state.p = state.p.filter(o => !xs.includes(o)); if (!ok.length) continue;
      const R = state.r[id] = state.r[id] || rec(); let T = 0;
      for (const o of ok) { const win = res[o.t][0] === o.s ? 1 : 0, pl = win - o.px - fee(o.px); T += pl; R.n++; R.w += win; R.px = r5(R.px + o.px); R.sp = r5(R.sp + o.sp); }
      R.sum = r5(R.sum + T); R.nw++; R.t2 = r5(R.t2 + T * T); R.tc = r5(R.tc + T * ok.length); R.c2 += ok.length ** 2; R.t0 = R.t0 ? Math.min(R.t0, xs[0].c) : xs[0].c; R.t1 = Math.max(R.t1, xs[0].c); booked++;
    }
    if (!booked) return; log('FADE RECORD', RULES.map(R => { const s = stats(state.r[R.id]); return `${R.id} n=${s.n} windows=${s.nw} won=${(s.wr * 100).toFixed(1)}% px=${(s.px * 100).toFixed(1)}¢ spread=${(s.sp * 100).toFixed(1)}¢ avg=${(s.avg * 100).toFixed(2)}¢ lb=${(s.lb * 100).toFixed(2)}¢`; }).join(' | '));
    for (const R of RULES) { const s = stats(state.r[R.id]); if (passes(s, R.kind) && !state.told[R.id]) { state.told[R.id] = now(); await say(`🧪 UNDERDOG PAPER TEST PASSED · ${R.name}\n📊 ${s.n} paper trades over ${s.nw} windows: +${(s.avg * 100).toFixed(1)}¢ per contract after fees, still +${(s.lb * 100).toFixed(1)}¢ at the unlucky end\n📄 Still paper only. Real money needs Brad's OK.`); } }
  }
  const lines = () => `🐶 Underdog test (paper only, real asks, after fees): ${RULES.map(R => { const s = stats(state.r[R.id]); return `${R.name} ${s.n ? `${s.n} · ${s.avg >= 0 ? '+' : ''}${(s.avg * 100).toFixed(1)}¢ · ${s.nw}/${PROOF.windows[R.kind]} windows` : '—'}`; }).join(' | ')}`;
  const blob = () => ({ r: state.r, p: state.p.slice(-200), told: state.told });
  function load(b) { if (!b || typeof b !== 'object') return; for (const [k, v] of Object.entries(b.r || {})) if (RULES.some(R => R.id === k) && v && typeof v.n === 'number') state.r[k] = { ...rec(), ...v }; if (Array.isArray(b.p)) state.p = b.p.filter(o => o && o.t && o.c && o.r); if (b.told && typeof b.told === 'object') state.told = b.told; }
  return { state, entry, grade, lines, blob, load, stats: id => stats(state.r[id]) };
}
module.exports = { create, stats, passes, RULES, PROOF, fee };
