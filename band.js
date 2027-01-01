// v43.46 (owner 1/1 4:39 PM CT: "a 160 hour test, you shall find out the true limits; the floor can change only if you KNOW"): measuring only, no bet changes.
// Every real bet on each site (K = Kalshi, P = Polymarket), split by the price paid: under 97¢ (what a 97¢ floor would skip) and 97¢ and up (what it keeps).
'use strict';
const SINCE = Date.parse('2027-01-01T22:45:00Z'); // 1/1 4:45 PM CT; ends 160 h later, 1/8 8:45 AM CT
const r2 = x => Math.round(x * 100) / 100;
function create({ log = () => {}, since = SINCE } = {}) {
  let B = null;
  const rec = () => ({ n: 0, w: 0, sum: 0 });
  function add(site, px, win, pnl, close) { // pnl per contract
    if (!(px > 0) || !(close >= since) || !Number.isFinite(pnl)) return false;
    B = B || { since }; const g = px < 0.97 - 1e-9 ? 'lo' : 'hi', X = (B[site] = B[site] || {}), R = (X[g] = X[g] || rec());
    R.n += 1; R.w += win ? 1 : 0; R.sum = r2(R.sum + pnl);
    log('BAND', site, px, win ? 'won' : 'LOST', pnl, '|', text()); return true; }
  function text() { const t = (s, g) => { const R = ((B || {})[s] || {})[g]; return R ? `${R.w}W·${R.n - R.w}L ${R.sum.toFixed(2)}` : '0'; };
    return `Kalshi under 97¢ ${t('K', 'lo')} · Kalshi 97¢+ ${t('K', 'hi')} · Poly under 97¢ ${t('P', 'lo')} · Poly 97¢+ ${t('P', 'hi')}`; }
  function merge(x) { if (!x || typeof x !== 'object' || x.since !== since) return false; B = B || { since };
    for (const s of ['K', 'P']) for (const g of ['lo', 'hi']) { const y = (x[s] || {})[g]; if (!y) continue; const R = ((B[s] = B[s] || {})[g] = B[s][g] || rec()); R.n += y.n || 0; R.w += y.w || 0; R.sum = r2(R.sum + (y.sum || 0)); }
    return true; }
  return { add, text, merge, blob: () => B, empty: () => !B };
}
module.exports = { create, SINCE };
