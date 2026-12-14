// Polymarket US 5-minute crypto Up/Down — PAPER test, then real money once a rule is proven
// (Brad 12/13 7:24 PM CT: "Run paper mode for poly market 5min markets as well until you find a proven and then apply it as well").
// No keys, no orders here: it reads the public books (the live feed first, REST only outside the real 15-min buying seconds), records what
// each rule WOULD have bought — 1 contract of the favorite at the price really offered, taker fee included — and grades it on the
// market's own settlement. A rule is PROVEN when it has 200+ graded trades, earns +1¢ or more per contract after fees, and its lower
// bound (average − 2 standard errors) is still above zero, i.e. it beats luck. `rule()` then hands that rule to the real 5-min trader
// (polyus.js with win 300), which keeps every real-money limit (latemin/latemax band, sizes, 60% open cap, 50% day stop, IOC).
// If the proven rule later falls back under the bar, `rule()` returns null again and real 5-min buys stop.
'use strict';
const polyus = require('./polyus');

const W = 300, GW = polyus.GW;
const TIMES = [90, 60, 30]; // seconds left in the 5-min window when the rule buys
const RULES = []; for (const e of TIMES) for (const lo of [0.90, 0.95]) RULES.push({ id: `${e}s-${Math.round(lo * 100)}`, e, lo, hi: 0.99 });
const PROOF = { n: 200, avg: 0.01 };
const r4 = x => Math.round(x * 1e4) / 1e4;
const rec = () => ({ n: 0, w: 0, sum: 0, sq: 0 });
const ctTime = ms => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' }).format(new Date(ms));

function stats(R) { // lb = profit per contract if the true win rate were at the low end of its range (Wilson, 2 SE) — favorites win
  // most of the time and lose big rarely, so the win rate's range is the honest test of luck, not the spread of the dollar results
  if (!R || !R.n) return { n: 0, avg: 0, lb: -1, wr: 0 };
  const n = R.n, wr = R.w / n, avg = R.sum / n, z2 = 4;
  const wl = (wr + z2 / (2 * n) - 2 * Math.sqrt(wr * (1 - wr) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { n, avg, lb: avg - (wr - wl), wr };
}
const passes = s => s.n >= PROOF.n && s.avg >= PROOF.avg && s.lb > 0;

function create({ req, log = () => {}, say = async () => {}, now = () => Date.now(), money = x => '$' + x.toFixed(2), feed = { book: polyus.feedBook, raw: polyus.feedRaw } }) {
  const P = polyus.create({ req, log, win: W, match: /up or down 5m/i, tag: '[5m paper]', rule: () => null, env: { BOT_TEST: process.env.BOT_TEST }, cfg: () => ({}), now });
  const state = { r: {}, p: [], done: {}, mk: {}, seen: null, proven: '', back: 0 };
  for (const R of RULES) state.r[R.id] = rec();

  async function list(start, close) {
    if (state.mk[start]) return state.mk[start];
    const L = await P.markets(close); state.mk[start] = L;
    const was = state.seen; state.seen = { n: L.length, at: now(), q: L[0] ? String(L[0].question).slice(0, 60) : '' };
    if (!was || (!!was.n !== !!L.length)) log('POLY5 markets', L.length ? `${L.length} found closing ${new Date(close * 1000).toISOString()} e.g. ${state.seen.q} (${L[0].slug})` : `none found closing ${new Date(close * 1000).toISOString()}`);
    return L;
  }

  async function bookFor(slug) {
    const raw = feed.raw(slug);
    if (raw && (!raw.state || raw.state === 'MARKET_STATE_OPEN') && ((raw.bid >= 0.98 && !(raw.ask > 0)) || (raw.ask > 0 && raw.ask <= 0.02 && !(raw.bid > 0)))) return { over99: true };
    // v43.23: paper reads the live feed only — never the gateway's REST book. Live 12/14 11:19 AM–11:45 AM Polymarket added DOGE, HYPE, ZEC
    // and BNB; those books weren't on the feed, the paper test fell back to REST every 30 s and the 429s spilled onto real entries and
    // settlements (owner ZEC 11:42, Viri DOGE 11:27 and 11:43 missed). No feed book = no paper snapshot for that coin.
    return feed.book(slug) || null;
  }

  async function snap(start, close, E) {
    let L = []; try { L = await list(start, close); } catch (e) { return log('POLY5 markets failed', String(e.message).slice(0, 120)); }
    for (const m of L) {
      let B; try { B = await bookFor(m.slug); } catch (e) { log('POLY5 book failed', m.slug, String(e.message).replace(/https?:\/\/\S+/g, '').slice(0, 140)); continue; }
      if (!B || B.over99) continue;
      if (B.state && B.state !== 'MARKET_STATE_OPEN') continue;
      const mid = (B.bid && B.ask) ? (B.bid + B.ask) / 2 : (B.ask || B.bid); if (!mid) continue;
      const up = mid >= 0.5, px = up ? B.ask : r4(1 - B.bid), size = up ? B.askSize : B.bidSize;
      if (!(px > 0) || !(size >= 1)) continue;
      const coin = String(m.question).split(' ')[0].toUpperCase();
      for (const R of RULES) if (R.e === E && px >= R.lo && px <= R.hi) state.p.push({ rid: R.id, slug: m.slug, coin, up, px, c: close * 1000 });
    }
  }

  function rule() { const R = RULES.find(x => x.id === state.proven); return R ? { emax: R.e, emin: Math.max(8, R.e - 20), lo: R.lo, hi: R.hi, id: R.id } : null; }

  async function judge() { // after new results: is a rule proven (or no longer)?
    let best = null; for (const R of RULES) { const s = stats(state.r[R.id]); if (passes(s) && (!best || s.lb > best.s.lb)) best = { R, s }; }
    const cur = state.proven;
    if (cur) { const s = stats(state.r[cur]); if (!passes(s)) { state.proven = ''; log('POLY5 rule no longer proven', cur); await say(`⏸ POLYMARKET 5-MIN real buys STOPPED\nThe 5-min rule ${cur} fell back under the bar (${s.n} paper trades, ${(s.avg * 100).toFixed(1)}¢ per contract, not clear of luck). Paper test continues; real money comes back on its own if a rule proves out again.`); } }
    if (!state.proven && best) { state.proven = best.R.id; const s = best.s; log('POLY5 RULE PROVEN', best.R.id, JSON.stringify(s));
      await say(`✅ POLYMARKET 5-MIN RULE PROVEN — real money ON (your call 12/13 7:24 PM: "until you find a proven and then apply it")\n🧪 Rule: buy the favorite with ${best.R.e} s left at ${Math.round(best.R.lo * 100)}–99¢\n📊 Paper: ${s.n} trades · ${(s.wr * 100).toFixed(1)}% won · +${(s.avg * 100).toFixed(1)}¢ per contract after fees · still positive at the unlucky end (+${(s.lb * 100).toFixed(1)}¢)\n🛡 Same limits as the 15-min: your price band, 2 contracts at 95¢+ else 1, open bets ≤ 60% of the money, 50% day stop.`); }
  }

  async function settle() {
    // v43.21: live 12/13 8:35–9:05 PM the paper settlement reads drew 429s that also hit real 15-min settlement reads (Viri 9:01–9:04 PM).
    // Paper results are only read 5–10 min into each 15-min window (the real 15-min bets have settled by then), and pause 3 min after a 429.
    // v43.26: live 12/14 2:18–3:50 PM real 15-min settles still drew 429s at :20/:35/:50 — Polymarket publishes a result ~5 min after the
    // close, so real settlement reads run 1–7 min into the window, exactly when paper read (5–10 min). Paper now reads 8–11 min in (after
    // the real settles, before the 12½-min buys) through the shared settlement read (one read per market, 20 s pause after any 429, no retries).
    const l15 = 900 - Math.floor(now() / 1000) % 900; if (l15 > 420 || l15 < 230 || state.back > now()) return;
    const due = state.p.filter(x => now() > x.c + 30e3); if (!due.length) return;
    const slugs = [...new Set(due.map(x => x.slug))].filter(s => !(state.done[`s:${s}`] > now())).slice(0, 6);
    let got = 0;
    for (const slug of slugs) {
      state.done[`s:${slug}`] = now() + 45e3;
      try { const v = await polyus.settlementOf(slug, req, now);
        if (v === null) { const c = (state.p.find(y => y.slug === slug) || {}).c || 0; if (now() > c + 6 * 3600e3) { state.p = state.p.filter(y => y.slug !== slug); log('POLY5 no settlement after 6 h — dropped', slug); } }
        else if (v === 1 || v === 0) { for (const x of state.p.filter(y => y.slug === slug)) { const won = x.up === (v === 1), pl = r4((won ? 1 - x.px : -x.px) - polyus.fee(1, x.px)), R = state.r[x.rid] || (state.r[x.rid] = rec()); R.n++; if (won) R.w++; R.sum = r4(R.sum + pl); R.sq = r4(R.sq + pl * pl); got++; } state.p = state.p.filter(y => y.slug !== slug); } }
      catch (e) { if (/-> 404/.test(e.message)) { const c = (state.p.find(y => y.slug === slug) || {}).c || 0; if (now() > c + 6 * 3600e3) { state.p = state.p.filter(y => y.slug !== slug); log('POLY5 no settlement after 6 h — dropped', slug); } } else { if (/-> 429/.test(e.message)) { state.back = now() + 180e3; log('POLY5 settle rate-limited — paper results wait 3 min'); break; } log('POLY5 settle failed', slug, String(e.message).replace(/https?:\/\/\S+/g, '').slice(0, 140)); } }
    }
    if (got) { log('POLY5 RECORD', RULES.map(R => { const s = stats(state.r[R.id]); return `${R.id} n=${s.n} avg=${(s.avg * 100).toFixed(1)}¢ lb=${(s.lb * 100).toFixed(1)}¢`; }).join(' | ')); await judge(); }
  }

  async function tick() {
    const t = Math.floor(now() / 1000), start = Math.floor(t / W) * W, close = start + W, left = close - t;
    if (left <= 150 && !state.done[`f${start}`]) { state.done[`f${start}`] = now() + 3600e3; try { polyus.feedWant((await list(start, close)).map(m => m.slug)); } catch (e) { log('POLY5 markets failed', String(e.message).slice(0, 120)); } }
    for (const E of TIMES) if (left <= E && left >= E - 20 && !state.done[`${start}:${E}`]) { state.done[`${start}:${E}`] = now() + 3600e3; await snap(start, close, E); }
    for (const k of Object.keys(state.mk)) if (Number(k) < start - 600) delete state.mk[k];
    for (const [k, at] of Object.entries(state.done)) if (at < now() - 3600e3) delete state.done[k];
    if (state.p.length > 2000) state.p = state.p.slice(-2000);
    await settle();
  }

  function lines() {
    const f = s => `${s.n} · ${(s.wr * 100).toFixed(0)}% · ${s.avg >= 0 ? '+' : ''}${(s.avg * 100).toFixed(1)}¢/ct`;
    const rows = RULES.map(R => { const s = stats(state.r[R.id]); return `${state.proven === R.id ? '✅' : passes(s) ? '✔️' : '🧪'} ${R.e}s left, ${Math.round(R.lo * 100)}–99¢: ${f(s)}`; });
    const mk = state.seen ? (state.seen.n ? `${state.seen.n} markets a window` : 'no 5-min markets found yet') : 'starting';
    return `🧪 POLYMARKET 5-MIN PAPER (${mk}; proven = ${PROOF.n}+ trades, +${PROOF.avg * 100}¢/ct after fees, clear of luck)\n${rows.join('\n')}\n${state.proven ? `💵 Real 5-min ON with rule ${state.proven}` : '💤 Real 5-min OFF until a rule is proven'} · ${state.p.length} open paper`;
  }
  function blob() { return { r: state.r, p: state.p.slice(-400), proven: state.proven }; }
  function load(b) { if (!b || typeof b !== 'object') return; if (b.r && typeof b.r === 'object') for (const [k, v] of Object.entries(b.r)) if (v && typeof v.n === 'number') state.r[k] = { ...rec(), ...v }; if (Array.isArray(b.p)) state.p = b.p.filter(x => x && x.slug && x.rid); if (typeof b.proven === 'string' && RULES.some(R => R.id === b.proven)) state.proven = b.proven; }
  return { state, tick, settle, snap, rule, lines, blob, load, judge, stats: id => stats(state.r[id]) };
}

module.exports = { create, RULES, PROOF, stats, passes };
