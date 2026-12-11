// Polymarket 15-min crypto Up/Down — PAPER trading with the same rule real Kalshi money follows (Brad 12/11 9:05 AM CT:
// "Let's get PolyMarket going ASWELL just like this kalshi bot… poly market shall be paper until I put funds into the account…
// It should be all using the same strategy"). No keys, no orders: public Gamma (market list) + CLOB (order book) reads only.
// Rule (shared settings with Kalshi): at 12½ minutes into each 15-min window, buy the favorite if its best ask is between
// latemin and latemax (now 90–99¢); 2 contracts at 95¢+, else 1. Paper fills take the real best ask and only what is resting there,
// and pay Polymarket's taker fee (shares × 0.07 × p × (1−p), the highest crypto rate in their fee table). Settles from Polymarket's
// own resolution.
'use strict';

const GAMMA = 'https://gamma-api.polymarket.com', CLOB = 'https://clob.polymarket.com';
const COINS = ['btc', 'eth', 'sol', 'xrp', 'doge', 'hype', 'bnb'];
const WIN = 900, ENTRY_MAX = 155, ENTRY_MIN = 110; // seconds left in the window when the paper buy happens (12½ min in = 150 s left)
const FEE_RATE = 0.07, GIVE_UP_MS = 6 * 3600e3;
const r2 = x => Math.round(x * 100) / 100, r4 = x => Math.round(x * 1e4) / 1e4;
const fee = (n, p) => r4(n * FEE_RATE * p * (1 - p));
const arr = v => { if (Array.isArray(v)) return v; try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
const rec = () => ({ n: 0, w: 0, sum: 0, cost: 0 });
const add = (R, won, pl, cost) => { R.n++; if (won) R.w++; R.sum = r2(R.sum + pl); R.cost = r2(R.cost + cost); };
const slugOf = (coin, start) => `${coin}-updown-15m-${start}`;
const ctDay = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(ms));
const ctTime = ms => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' }).format(new Date(ms));

function book(b) { // best bid/ask from a CLOB book, without trusting the array order
  const lv = a => (Array.isArray(a) ? a : []).map(x => ({ p: Number(x.price), s: Number(x.size) })).filter(x => x.p > 0 && x.s > 0);
  const bids = lv(b && b.bids), asks = lv(b && b.asks);
  const bid = bids.length ? Math.max(...bids.map(x => x.p)) : 0, ask = asks.length ? Math.min(...asks.map(x => x.p)) : 0;
  const askSize = asks.filter(x => x.p === ask).reduce((s, x) => s + x.s, 0);
  return { bid, ask, askSize };
}

function create({ req, log = () => {}, say = async () => {}, sayP = async () => {}, cfg = () => ({}), money = x => '$' + x.toFixed(2), now = () => Date.now() }) {
  const state = { all: rec(), hi: rec(), lo: rec(), day: { k: '', ...rec() }, p: [], done: {}, unres: 0, since: 0, last: null };
  let errAt = 0;
  const err = (what, e) => { state.last = { at: now(), what, msg: String(e && e.message || e).slice(0, 160) }; if (now() - errAt > 3600e3) { errAt = now(); log('POLY failed', what, state.last.msg); } };

  async function market(slug) {
    const ev = await req(`${GAMMA}/events/slug/${slug}`);
    const m = ev && Array.isArray(ev.markets) ? ev.markets[0] : null;
    if (!m) return null;
    return { m, tokens: arr(m.clobTokenIds).map(String), outcomes: arr(m.outcomes).map(String), prices: arr(m.outcomePrices).map(Number) };
  }

  async function enter(coin, start) {
    const slug = slugOf(coin, start), C = cfg(), lo = Number(C.LATE_MIN) || 0.9, hi = Number(C.LATE_MAX) || 0.99, maxN = (C.LATE_MAXN | 0) || 2;
    state.done[slug] = now();
    const M = await market(slug);
    if (!M || M.tokens.length !== 2) return log('POLY skip', slug, 'no market');
    if (M.m.closed === true || M.m.acceptingOrders === false) return log('POLY skip', slug, 'not taking orders');
    const [b0, b1] = await Promise.all(M.tokens.map(t => req(`${CLOB}/book?token_id=${t}`).then(book)));
    const mid = b => (b.bid && b.ask) ? (b.bid + b.ask) / 2 : (b.ask || b.bid);
    const i = mid(b0) >= mid(b1) ? 0 : 1, B = i ? b1 : b0, px = B.ask;
    if (!(px > 0)) return log('POLY skip', slug, 'no ask');
    if (px < lo) return log('POLY skip', slug, px, `leader under ${Math.round(lo * 100)}¢`);
    if (px > hi) return log('POLY skip', slug, px, `over ${Math.round(hi * 100)}¢`);
    let n = px >= 0.95 ? maxN : 1; n = Math.min(n, Math.floor(B.askSize));
    if (n < 1) return log('POLY skip', slug, px, 'nobody selling a full share at the best ask');
    const side = M.outcomes[i] || (i ? 'Down' : 'Up'), f = fee(n, px);
    const pos = { slug, coin, i, side, px, n, fee: f, c: (start + WIN) * 1000, at: now() };
    state.p.push(pos); log('POLY PAPER BUY', slug, side, n, px, 'fee', f);
    return pos;
  }

  function settleOne(pos, winner) {
    const won = winner === pos.i, cost = r2(pos.n * pos.px + pos.fee), pl = r2(won ? pos.n * (1 - pos.px) - pos.fee : -pos.n * pos.px - pos.fee);
    const k = ctDay(pos.c - 60e3); if (state.day.k !== k) state.day = { k, ...rec() };
    for (const R of [state.all, pos.px >= 0.95 ? state.hi : state.lo, state.day]) add(R, won, pl, cost);
    return { ...pos, won, pl };
  }

  async function settle() {
    const due = state.p.filter(x => now() > x.c + 60e3); if (!due.length) return [];
    const out = [];
    for (const pos of due) {
      try {
        const M = await market(pos.slug);
        const w = M && M.m.closed === true ? M.prices.findIndex(p => p >= 0.99) : -1;
        if (w >= 0) { out.push(settleOne(pos, w)); state.p = state.p.filter(x => x !== pos); }
        else if (now() > pos.c + GIVE_UP_MS) { state.p = state.p.filter(x => x !== pos); state.unres++; log('POLY unresolved after 6 h — dropped', pos.slug); }
      } catch (e) { err('settle', e); }
    }
    if (out.length) {
      const line = x => `${x.won ? '✅' : '❌'} ${x.coin.toUpperCase()} ${ctTime(x.c - WIN * 1000)} ${x.side} ${x.n}@${Math.round(x.px * 1000) / 10}¢ ${x.pl >= 0 ? '+' : '−'}${money(Math.abs(x.pl))}`;
      const A = state.all;
      log('POLY RECORD', `n=${A.n} w=${A.w} sum=${A.sum} | 95+ n=${state.hi.n} sum=${state.hi.sum} | 90-94 n=${state.lo.n} sum=${state.lo.sum}`);
      await sayP(`📘 POLYMARKET PAPER\n${out.map(line).join('\n')}\n📊 Paper record ${A.n} · ${A.w}W·${A.n - A.w}L · ${A.sum >= 0 ? '+' : '−'}${money(Math.abs(A.sum))}`);
    }
    return out;
  }

  async function tick() {
    if (Number(cfg().POLY) === 0) return;
    const t = Math.floor(now() / 1000), start = Math.floor(t / WIN) * WIN, left = start + WIN - t;
    if (!state.since) state.since = now();
    if (left <= ENTRY_MAX && left >= ENTRY_MIN) {
      for (const coin of COINS) { const slug = slugOf(coin, start); if (state.done[slug]) continue; try { await enter(coin, start); } catch (e) { err(`entry ${slug}`, e); } }
    }
    for (const [k, at] of Object.entries(state.done)) if (now() - at > 2 * 3600e3) delete state.done[k];
    await settle();
  }

  const pct = R => R.cost ? `${R.sum >= 0 ? '+' : ''}${(R.sum / R.n * 100).toFixed(1)}¢/bet` : '';
  const recLine = (k, R) => `${k}: ${R.n} · ${R.w}W·${R.n - R.w}L · ${R.sum >= 0 ? '+' : '−'}${money(Math.abs(R.sum))}${R.n ? ' (' + pct(R) + ')' : ''}`;
  function lines() {
    const C = cfg();
    if (Number(C.POLY) === 0) return '📘 Polymarket paper: OFF (/set poly 1)';
    const k = ctDay(now()), D = state.day.k === k ? state.day : rec();
    return `📘 POLYMARKET PAPER (same rule as Kalshi: 12½ min, ${Math.round((C.LATE_MIN || 0.9) * 100)}–${Math.round((C.LATE_MAX || 0.99) * 100)}¢, ${COINS.length} coins)\n` +
      `${recLine('All', state.all)}\n${recLine('Today', D)}\n${recLine('95¢+', state.hi)}\n${recLine('under 95¢', state.lo)}\n⏳ ${state.p.length} open` +
      (state.last && now() - state.last.at < 3600e3 ? `\n⚠️ last error: ${state.last.what} — ${state.last.msg}` : '');
  }
  function blob() { return { all: state.all, hi: state.hi, lo: state.lo, day: state.day, p: state.p, unres: state.unres, since: state.since }; }
  function load(b) { if (!b || typeof b !== 'object') return; for (const k of ['all', 'hi', 'lo']) if (b[k] && typeof b[k].n === 'number') state[k] = { ...rec(), ...b[k] }; if (b.day && b.day.k) state.day = { ...rec(), ...b.day }; if (Array.isArray(b.p)) state.p = b.p.filter(x => x && x.slug); state.unres = b.unres | 0; state.since = b.since || state.since; for (const x of state.p) state.done[x.slug] = x.at || now(); }
  return { state, tick, settle, enter, lines, blob, load };
}

module.exports = { create, book, fee, slugOf, COINS };
