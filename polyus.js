// Polymarket US — REAL MONEY with the same rule as real Kalshi money (Brad 12/11 10:01 AM CT: "35$ is now in poly market !! Go COO GO
// MAKE IT ALL WORK"). Polymarket US (api.polymarket.us, CFTC-regulated) is the exchange a Texas account uses; its 15-min crypto Up/Down
// markets settle on CF Benchmarks' real-time index like Kalshi's. Keys: POLY_US_KEY_ID + POLY_US_SECRET in Render env only (never logged).
// Rule (shared settings): at 12½ min, buy the favorite if latemin ≤ price ≤ latemax (now 90–99¢); 2 contracts at 95¢+, else 1; IOC limit
// at the best price, never more than what rests there; open bets ≤ 60% of the money; stops for the day after losing 50% of the day's start.
// Up favorite = BID (buy YES) at the YES ask; Down favorite = ASK (sell YES, i.e. buy NO) at the YES bid — the NO price is 1 − YES bid.
'use strict';
const crypto = require('crypto');
const pmws = require('./pmws');

const API = 'https://api.polymarket.us', GW = 'https://gateway.polymarket.us';
const WIN = 900, ENTRY_MAX = 155, ENTRY_MIN = 105, THETA = 0.0695; // API traders' taker coefficient (docs fee table)
const r2 = x => Math.round(x * 100) / 100, r4 = x => Math.round(x * 1e4) / 1e4;
const num = v => v && typeof v === 'object' ? Number(v.value) : Number(v);
const fee = (n, p) => r4(THETA * n * p * (1 - p));
const ctDay = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(ms));
const ctTime = ms => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
const rec = () => ({ n: 0, w: 0, sum: 0, cost: 0 });

function keyProblem(keyId, secretB64) { // why the keys can't be used — never includes a key value
  const id = String(keyId || '').replace(/\s+/g, ''), sec = String(secretB64 || '').replace(/\s+/g, '');
  if (!id && !sec) return 'neither POLY_US_KEY_ID nor POLY_US_SECRET is set';
  if (!id) return 'POLY_US_KEY_ID is missing or empty';
  if (!sec) return 'POLY_US_SECRET is missing or empty';
  const n = Buffer.from(sec.replace(/-/g, '+').replace(/_/g, '/'), 'base64').length;
  if (n < 32) return `POLY_US_SECRET decodes to ${n} bytes (needs 32+) — it may be cut off; ${sec.length} characters were saved`;
  return null;
}
function signer(keyId, secretB64) {
  if (keyProblem(keyId, secretB64)) return null;
  keyId = String(keyId).replace(/\s+/g, '');
  const seed = Buffer.from(String(secretB64).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').subarray(0, 32);
  const key = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  return (method, path) => { const ts = String(Date.now()); return { 'X-PM-Access-Key': keyId, 'X-PM-Timestamp': ts, 'X-PM-Signature': crypto.sign(null, Buffer.from(ts + method + path), key).toString('base64') }; };
}

function bookOf(b) { // YES book: best bid/ask and the shares resting there
  const d = (b && (b.marketData || b)) || {};
  const lv = a => (Array.isArray(a) ? a : []).map(x => ({ p: num(x.px), s: Number(x.qty) })).filter(x => x.p > 0 && x.s > 0);
  const bids = lv(d.bids), asks = lv(d.offers || d.asks);
  const bid = bids.length ? Math.max(...bids.map(x => x.p)) : 0, ask = asks.length ? Math.min(...asks.map(x => x.p)) : 0;
  return { bid, ask, bidSize: bids.filter(x => x.p === bid).reduce((s, x) => s + x.s, 0), askSize: asks.filter(x => x.p === ask).reduce((s, x) => s + x.s, 0), state: d.state };
}

let FEED = null; // live WebSocket books (pmws.js), started by the owner's instance, read by every instance
const sane = b => b && b.bid > 0 && b.ask > 0 && b.bid < b.ask && b.ask - b.bid <= 0.1 && (!b.state || b.state === 'MARKET_STATE_OPEN') ? b : null;
const GCACHE = new Map(); // shared by every Polymarket instance (the owner's and each user's): public gateway reads are answered once for all
const GTTL = u => /\/book$/.test(u) ? 5e3 : /\/settlement$/.test(u) ? 30e3 : /\/v1\/markets\?/.test(u) ? 20e3 : 0;
// v43.25: one settlement read per market for the owner AND every user (they hold the same markets). Live 12/14 the owner's and Viri's copies
// each polled every bet's settlement every 45 s across 8 coins; the 429s delayed results and spilled onto real entries (owner HYPE 12:27,
// DOGE 12:42). A settled result is final and shared; "not yet" is shared for 40 s; after a 429 settlement reads pause 20 s (buys don't).
const SETL = new Map(); let GW_COOL = 0;
async function settlementOf(slug, req, now) {
  const c = SETL.get(slug), t = now();
  if (c && (c.v === 0 || c.v === 1)) return c.v;
  if ((c && t - c.at < 40e3) || t < GW_COOL) return null;
  SETL.set(slug, { v: null, at: t }); if (SETL.size > 3000) for (const k of [...SETL.keys()].slice(0, 1000)) SETL.delete(k);
  try { const s = await req(`${GW}/v1/markets/${slug}/settlement`, { noRetry: true }), // no 1.5/3/4.5 s retries on a 429: they only add to the overload
       v = Number(s && s.settlement), ok = v === 0 || v === 1; SETL.set(slug, { v: ok ? v : null, at: t }); return ok ? v : null; }
  catch (e) { if (/-> 404/.test(e.message)) return null; if (/-> 429/.test(e.message)) { GW_COOL = t + 20e3; SETL.set(slug, { v: null, at: t, lim: t }); } throw e; }
}
// v43.43: all finished bets are asked about in ONE request (the market list, by slug) instead of one request per market. Live 12/31: one window's results took up to 5 minutes
// because 429s kept landing on the one-by-one reads. Checked live 12/31 7:09 PM CT: a list row with status RESOLVED ("final, won't change" in their docs) carries the same answer as /settlement.
// Anything the list does not answer clearly (missing, odd prices, still open 10 min after the close) goes to the old single read, so a change on their side cannot lose a result.
let LIST_OFF = 0; const LIST_MAX = 20;
function resultOf(m) { // 1 = Up won, 0 = Down won, null = not final yet, undefined = the list does not say
  const st = String((m && m.status) || ''); if (!st || /UNSPECIFIED$/.test(st)) return undefined; if (!/(^|_)RESOLVED$/.test(st)) return null;
  const sides = Array.isArray(m.marketSides) ? m.marketSides : [], price = l => { const x = sides.filter(q => q && q.long === l); return x.length === 1 && x[0].price !== null && x[0].price !== undefined && x[0].price !== '' ? Number(x[0].price) : NaN; };
  const up = price(true), dn = price(false); return (up === 1 && dn === 0) ? 1 : (up === 0 && dn === 1) ? 0 : undefined;
}
async function settleList(bets, req, now, log = () => {}) { // bets: [{ slug, c }]; fills SETL for everyone, returns how many became final
  const t = now(); if (t < GW_COOL || t < LIST_OFF) return 0;
  const need = [...new Map(bets.map(b => [b.slug, b])).values()].filter(b => { const c = SETL.get(b.slug); return !(c && (c.v === 0 || c.v === 1 || t - c.at < 40e3)); }).slice(0, LIST_MAX);
  if (!need.length) return 0;
  const before = new Map(need.map(b => [b.slug, SETL.get(b.slug)])), undo = slug => { if (before.get(slug)) SETL.set(slug, before.get(slug)); else SETL.delete(slug); };
  for (const b of need) SETL.set(b.slug, { ...(before.get(b.slug) || {}), v: null, at: t });
  let list; try { const r = await req(`${GW}/v1/markets?limit=${LIST_MAX}&${need.map(b => 'slug=' + encodeURIComponent(b.slug)).join('&')}`, { noRetry: true, fresh: true }); list = Array.isArray(r) ? r : r && r.markets; if (!Array.isArray(list)) throw new Error('no market list in the answer'); }
  catch (e) { if (/-> 429/.test(e.message)) { GW_COOL = t + 20e3; throw e; } LIST_OFF = t + 5 * 60e3; need.forEach(b => undo(b.slug)); log('POLYUS results list not usable, asking one by one for 5 min:', String(e.message).slice(0, 80)); return 0; }
  const by = new Map(list.map(m => [m && m.slug, m])); let done = 0;
  for (const b of need) { const v = resultOf(by.get(b.slug)); if (v === 0 || v === 1) { SETL.set(b.slug, { v, at: t }); done++; } else if (v === undefined || t > b.c + 600e3) undo(b.slug); }
  if (done) log('POLYUS results in one request:', done, 'of', need.length);
  return done;
}
function create({ req: req0, log: log0 = () => {}, win = WIN, match = /up or down 15m/i, tag = '', name = '12½-minute, same rule as Kalshi', rule = null, extraOpen = () => 0, say = async () => {}, cfg = () => ({}), money = x => '$' + x.toFixed(2), env = process.env, now = () => Date.now(), blocked = () => null, hold = () => null, startFeed = false, feed = undefined, kref = null, know = null, onResult = null }) {
  const sign = signer(env.POLY_US_KEY_ID, env.POLY_US_SECRET);
  // v43.20: the same code also runs the 5-min markets (win 300) once a 5-min paper rule is proven — `rule()` then gives its entry seconds and
  // price band (inside the shared latemin/latemax), and returns null while nothing is proven (no real 5-min buys at all)
  const log = tag ? (...a) => log0(tag, ...a) : log0, W = win, R = () => (rule ? rule() : null), mins = Math.round(W / 60);
  const EMAX = () => (rule ? (R() || { emax: 0 }).emax : ENTRY_MAX), EMIN = () => (rule ? (R() || { emin: 0 }).emin : ENTRY_MIN);
  if (feed !== undefined) FEED = feed; else if (startFeed && sign && env.BOT_TEST !== '1' && !FEED) { FEED = pmws.createFeed({ sign, log }); FEED.start(); }
  const fbook = slug => FEED ? sane(FEED.book(slug)) : null;
  const pause = ms => (env.BOT_TEST === '1' || ms <= 0) ? Promise.resolve() : new Promise(r => setTimeout(r, ms));
  const req1 = async (url, o, tries = 0) => { try { return await req0(url, o); } catch (e) { if (/-> 429/.test(e.message) && tries < 3 && !(o && (o.method === 'POST' || o.noRetry))) { await pause(1500 * (tries + 1)); return req1(url, o, tries + 1); } throw e; } }; // live 12/11 2–3 PM: 700 ms steps still lost one coin a window to 429
  const req = (url, o) => { const ttl = !(o && o.method && o.method !== 'GET') && !(o && o.fresh) && url.startsWith(GW) && env.BOT_TEST !== '1' ? GTTL(url) : 0; if (!ttl) return req1(url, o);
    const c = GCACHE.get(url); if (c && Date.now() - c.at < ttl) return c.p;
    const p = req1(url, o); GCACHE.set(url, { at: Date.now(), p }); p.catch(() => { if (GCACHE.get(url) && GCACHE.get(url).p === p) GCACHE.delete(url); });
    if (GCACHE.size > 300) for (const [k, v] of GCACHE) if (Date.now() - v.at > 60e3) GCACHE.delete(k); return p; }; // live 12/11 11:42: the gateway answered 429 to back-to-back book reads
  const state = { all: rec(), hi: rec(), lo: rec(), day: { k: '', ...rec(), start: 0, stopped: false }, p: [], done: {}, noShort: '', cash: null, last: null };
  let errAt = 0;
  const err = (what, e) => { state.last = { at: now(), what, msg: String(e && e.message || e).replace(/X-PM-[A-Za-z-]+:[^,}]*/g, '').replace(/Headers\.append:.*$/s, 'a request header was invalid (value hidden)').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{4,}/gi, '[key id]').slice(0, 160) }; if (now() - errAt > 60e3) { errAt = now(); log('POLYUS failed', what, state.last.msg); } };
  const auth = async (method, path, body) => req(API + path, { method, body, headers: { ...sign(method, path.split('?')[0]), 'Idempotency-Key': crypto.randomUUID() } });
  const on = () => !!sign && Number(cfg().POLY_LIVE) !== 0 && (!rule || !!R());

  async function balance() { const r = await auth('GET', '/v1/account/balances'); const b = (r.balances || [])[0] || {}; state.cash = { cur: Number(b.currentBalance), bp: Number(b.buyingPower), at: now() }; return state.cash; }

  function rollDay(cash) { const k = ctDay(now()); if (state.day.k !== k) state.day = { k, ...rec(), start: cash, stopped: false }; if (!state.day.start && cash) state.day.start = cash; }

  async function markets(close) { // the 15-min crypto Up/Down markets that close at `close` (s)
    // live 12/11: endDate is 30 min after the window closes; the window itself is assetPriceTerms.windowStart/windowEnd (gameStartTime = start)
    const q = `active=true&closed=false&limit=100&endDateMin=${new Date((close - 60) * 1000).toISOString()}&endDateMax=${new Date((close + 40 * 60) * 1000).toISOString()}`;
    const r = await req(`${GW}/v1/markets?${q}`); const list = Array.isArray(r) ? r : (r.markets || r.data || []);
    const closeOf = m => { const t = m.assetPriceTerms || {}; const we = Date.parse(t.windowEnd); if (we) return we / 1000; const gs = Date.parse(m.gameStartTime); if (gs) return gs / 1000 + W; return Date.parse(m.endDate) / 1000 - 1800; };
    return list.filter(m => match.test(m.question || '') && /^cpc/i.test(m.slug || '') && Math.abs(closeOf(m) - close) <= 60);
  }

  async function enter(m, close) {
    const C = cfg(), RR = R(), lo = Math.max(Number(C.LATE_MIN) || 0.9, RR ? RR.lo : 0), hi = Math.min(Number(C.LATE_MAX) || 0.99, RR ? RR.hi : 1), maxN = (C.LATE_MAXN | 0) || 2, slug = m.slug, coin = String(m.question).split(' ')[0].toUpperCase();
    if (state.p.some(x => x.slug === slug)) return; // already in this market (an early buy survives a restart, state.done doesn't)
    state.done[slug] = now();
    { const h = hold(coin); if (h) return log('POLYUS skip', slug, 'paused like Kalshi:', h); } // v43.41 (Brad 12/29 1:22 PM CT: "triggered as the same as kalshi is"): news and price-shock pauses stop these buys too
    // v43.14: live 12/12 4:27 PM the REST book (and its 20 s shared cache) showed SOL 93/94¢ while the live feed showed 96/98¢ — the IOC at
    // the REST price expired and the feed's price was right. So the live feed is the primary book; REST only when the feed has nothing.
    let B = fbook(slug), src = 'feed';
    if (!B) { src = 'rest'; // v43.16 diagnostic: live 12/12 10:27–10:57 PM three REST-priced 99¢ orders expired while the feed was connected — log why the feed book was passed over
      const raw = FEED && FEED.healthy() ? FEED.book(slug) : null;
      // v43.17: live 12/13 12:27 AM the log proved it — the feed showed "bid 0.99, ask 0" (every Up offer gone = favorite over 99¢) while
      // REST still showed a stale 99¢ ask; REST-priced orders at 99¢ expired (and the extra REST reads drew a 429). A one-sided feed book at
      // the extreme is the truth: nothing to buy at ≤99¢, so skip like any "no price" market instead of asking the lagging REST book.
      if (raw && (!raw.state || raw.state === 'MARKET_STATE_OPEN') && ((raw.bid >= 0.98 && !(raw.ask > 0)) || (raw.ask > 0 && raw.ask <= 0.02 && !(raw.bid > 0)))) return log('POLYUS skip', slug, 'no price', `(live feed: favorite over 99¢, bid ${raw.bid} ask ${raw.ask})`);
      log('POLYUS feed book unused', slug, raw ? `rejected bid ${raw.bid} ask ${raw.ask} ${raw.state || ''}` : FEED ? (FEED.healthy() ? 'no book for slug' : 'feed not healthy') : 'no feed');
      B = bookOf(await req(`${GW}/v1/markets/${slug}/book`)); }
    if (B.state && B.state !== 'MARKET_STATE_OPEN') return log('POLYUS skip', slug, B.state);
    const midY = (B.bid && B.ask) ? (B.bid + B.ask) / 2 : (B.ask || B.bid); if (!midY) return log('POLYUS skip', slug, 'empty book');
    const up = midY >= 0.5;
    if (!up && state.noShort && state.noShort === ctDay(now())) return log('POLYUS skip', slug, 'Down favorite — selling YES was refused today');
    const px = up ? B.ask : r4(1 - B.bid), size = up ? B.askSize : B.bidSize, yesPx = up ? B.ask : B.bid; // px = what one contract of the favorite costs
    if (!(px > 0) || !(yesPx > 0)) return log('POLYUS skip', slug, 'no price');
    if (px < lo) return log('POLYUS skip', slug, px, `leader under ${Math.round(lo * 100)}¢`);
    if (px > hi) return log('POLYUS skip', slug, px, `over ${Math.round(hi * 100)}¢`);
    // v43.31: live 12/24 4:12 AM the feed showed HYPE UP 12/28¢ (gap too wide for sane()), the lagging REST book still said UP 95¢+, and the bot bought
    // UP, the losing side, at 32¢. The feed is not good enough to price that buy, but it is good enough to veto it: when it offers this side
    // under latemin, the order would fill under the approved floor, so skip. A crossed (bad) feed book proves nothing and is ignored.
    const veto = () => { const f = FEED && FEED.healthy() ? FEED.book(slug) : null; if (!f || (f.bid > 0 && f.ask > 0 && f.bid >= f.ask) || (f.state && f.state !== 'MARKET_STATE_OPEN')) return 0; const c = up ? f.ask : (f.bid > 0 ? r4(1 - f.bid) : 0); return c > 0 && c < lo ? c : 0; };
    if (src === 'rest' && veto()) return log('POLYUS skip', slug, up ? 'Up' : 'Down', `REST says ${px}, live feed says ${veto()}: under ${Math.round(lo * 100)}¢`);
    let n = px >= 0.95 || Number(C.LATE_AT) > 0 ? maxN : 1; n = Math.min(n, Math.floor(size)); if (n < 1) return log('POLYUS skip', slug, px, 'nobody offering a full contract');
    const cash = state.cash && now() - state.cash.at < 120e3 ? state.cash : await balance(); rollDay(cash.cur);
    const open = state.p.reduce((s, x) => s + x.cost, 0) + (Number(extraOpen()) || 0), money0 = cash.bp + open;
    while (n > 0 && open + n * px + fee(n, px) > 0.6 * money0) n--;
    if (n < 1 || n * px + fee(n, px) > cash.bp - 0.5) return log('POLYUS skip', slug, 'room', r2(cash.bp), 'open', r2(open));
    const why = blocked() || hold(coin); if (why) return log('POLYUS skip', slug, why);
    // v43.38: the 12/27 rule, set before the data came in: "once 30 of these bets have settled, skip them if the group is losing". At 30 (12/28 12:01 PM CT): 28W·2L, down $0.76.
    // So the normal-look buy asks Kalshi's live book for the same side first; under the floor there = no buy here. No answer in time changes nothing (the bet goes out as before).
    if (know && !(Number(C.LATE_AT) > 0)) { let k = null; try { k = await know(coin, close * 1000, up); } catch (e) { /* no answer */ } if (k > 0 && k < Math.min(lo, 0.95)) return log('POLYUS skip', slug, up ? 'Up' : 'Down', `${Math.round(px * 1000) / 10}¢ here, ${Math.round(k * 1000) / 10}¢ on Kalshi`);
      // v43.45 (owner 1/1 4:03 PM CT: "You make all the calls"): Kalshi's own buyer never pays over latemax, so a side Kalshi prices above it is a bet the Kalshi bot skips.
      // Here it fills at 99¢ (whole cents) to win 1¢. 12/28–1/1: 80 of these won ~+$0.77, 2 lost −$1.98 (HYPE 12/28 11:15 AM, 1/1 9:30 AM). Same band as Kalshi now.
      if (k > hi + 1e-9) return log('POLYUS skip', slug, up ? 'Up' : 'Down', `${Math.round(px * 1000) / 10}¢ here, ${Math.round(k * 1000) / 10}¢ on Kalshi: over ${Math.round(hi * 100)}¢, Kalshi skips it`); }
    // live 12/11 11:57: IOC at exactly the quoted price expired unfilled 3 of 3 — like Kalshi, allow 1¢ of grace, then one re-quote and retry up to 3¢ above the quote (never past latemax)
    const place = async (yp, q) => { const lim = r4(up ? Math.min(hi, yp + 0.01) : Math.max(1 - hi, yp - 0.01));
      const body = { marketSlug: slug, side: up ? 'BID' : 'ASK', price: { value: lim.toFixed(3), currency: 'USD' }, quantity: String(q), time_in_force: 'TIME_IN_FORCE_IMMEDIATE_OR_CANCEL' };
      const r = await auth('POST', '/v2/orders', body); const ex = (r.executions || []).filter(x => x.order); const o = ex.length ? ex[ex.length - 1].order : {};
      const filled = Number(o.cumQuantity) || (r.executions || []).reduce((s2, x) => s2 + (Number(x.lastShares) || 0), 0);
      log('POLYUS ORDER', src, slug, body.side, q, 'limit', lim, '->', JSON.stringify({ id: r.id, filled, avg: num(o.avgPx), state: o.state, pending: r.pending }));
      return { r, o, filled, lim }; };
    let res;
    try { res = await place(yesPx, n);
      if (!(res.filled > 0)) {
        // live 12/12: ~half of real orders expired, and the instant re-read returned the same (stale) price, so the retry expired too
        // (e.g. 11:00 AM ETH Down quoted 97¢ while Kalshi traded the same move at 99¢). Wait for the gateway to refresh, read the light
        // best-bid/offer endpoint (a separate read from the book), and fall back to the book only if that read fails.
        const F2 = (await pause(FEED && FEED.healthy() ? 700 : 1500), fbook(slug));
        let B2; if (F2) { B2 = F2; log('POLYUS retry priced from live feed', slug, F2.bid, F2.ask); } else try { const q = await req(`${GW}/v1/markets/${slug}/bbo`, { fresh: true }), d2 = (q && (q.marketData || q)) || {}; B2 = { bid: num(d2.bestBid) || 0, ask: num(d2.bestAsk) || 0 }; if (!(B2.bid > 0 || B2.ask > 0)) throw new Error('empty bbo'); }
        catch (e2) { B2 = bookOf(await req(`${GW}/v1/markets/${slug}/book`, { fresh: true })); }
        const y2 = up ? B2.ask : B2.bid, p2 = up ? y2 : r4(1 - y2), m2 = (B2.bid && B2.ask) ? (B2.bid + B2.ask) / 2 : (up ? 1 : 0);
        if (!F2 && veto()) log('POLYUS no retry', slug, up ? 'Up' : 'Down', 'live feed now', veto());
        else if (y2 > 0 && (m2 >= 0.5) === up && p2 <= Math.min(hi, px + 0.03) && p2 >= lo && open + n * Math.min(hi, r4(px + 0.03)) + fee(n, p2) <= 0.6 * money0) { const capP = Math.min(hi, r4(px + 0.03)); res = await place(up ? r4(capP - 0.01) : r4(1 - capP + 0.01), n); } // retry limit = the approved ceiling (quote +3¢, never past latemax); the fill is still at the best price resting (live 12/12 11:42: Down 92¢ re-priced 1¢ up, still expired)
        else log('POLYUS no retry', slug, up ? 'Up' : 'Down', 'now', p2);
      } }
    catch (e) { if (!up && /^POST\b/.test(e.message) && /-> 4(?!29)\d\d/.test(e.message)) { /* only the order itself being refused — live 12/12: a 429 on the re-quote's book read switched Down off all day */ state.noShort = ctDay(now()); state.noShortWhy = String(e.message).slice(0, 80); log('POLYUS short refused — Up favorites only for today', slug); } return err(`order ${slug}`, e); }
    const { r, o, filled } = res;
    if (!(filled > 0)) return log('POLYUS not filled', slug, up ? 'Up' : 'Down', px);
    const avgY = num(o.avgPx) || yesPx, fpx = r4(up ? avgY : 1 - avgY), f = fee(filled, fpx);
    const pos = { slug, coin, up, px: fpx, n: filled, fee: f, cost: r2(filled * fpx + f), c: close * 1000, at: now(), id: r.id };
    state.p.push(pos); state.cash = null;
    return pos;
  }

  function book(pos, upWon) {
    const won = pos.up === upWon, pl = r2(won ? pos.n * (1 - pos.px) - pos.fee : -pos.n * pos.px - pos.fee);
    for (const R of [state.all, pos.px >= 0.95 ? state.hi : state.lo, state.day]) { R.n++; if (won) R.w++; R.sum = r2(R.sum + pl); R.cost = r2(R.cost + pos.cost); }
    if (kref) { // 12/27, measuring only (no bet changes): what Kalshi asked for the same side at the same look. Live 9:12 AM CT: ZEC Down was 98¢ here, 79¢ on Kalshi, and lost.
      let k = null; try { k = kref(pos.coin, pos.c, pos.up); } catch (e) { /* counted as unknown */ }
      const g = !(k > 0) ? 'un' : k >= 0.95 ? 'hi' : 'lo', R = (state.kx = state.kx || {})[g] = state.kx[g] || rec(); R.n++; if (won) R.w++; R.sum = r2(R.sum + pl); R.cost = r2(R.cost + pos.cost);
      log('KREF', pos.slug, won ? 'won' : 'LOST', 'paid', pos.px, 'Kalshi', k > 0 ? k : '?', '|', ['hi', 'lo', 'un'].filter(x => state.kx[x]).map(x => `${x === 'hi' ? 'Kalshi 95¢+' : x === 'lo' ? 'Kalshi under 95¢' : 'unknown'} ${state.kx[x].w}W·${state.kx[x].n - state.kx[x].w}L ${state.kx[x].sum}`).join(' · ')); }
    if (onResult) try { onResult(pos, won, pl); } catch (e) { /* measuring only: never blocks a result */ }
    if (!state.day.stopped && state.day.start > 0 && -state.day.sum >= 0.5 * state.day.start) { state.day.stopped = true; say(`🛑 POLYMARKET day stop: down ${money(-state.day.sum)} today (50% of ${money(state.day.start)}). Real Polymarket buys resume at midnight CT.`); }
    return { ...pos, won, pl };
  }

  async function settle() {
    const left = W - Math.floor(now() / 1000) % W; if (left <= EMAX() + 5 && left >= EMIN() - 5) return []; // keep the gateway's rate limit for the buys
    const due = state.p.filter(x => now() > x.c + 60e3 && !(x.nx > now())); if (!due.length) return [];
    for (const x of due) x.nx = now() + 45e3; // ask again at most every 45 s per bet (live 12/11: polling every 10 s drew 429s)
    // v43.30: a market that just drew a 429 goes to the back of the line. Live 12/23 6:25–9:48 PM the first bet's 429 started the 20 s pause every round,
    // so the same market was asked again and again while finished results behind it waited (up to 15 min). Same number of reads, only the order changes.
    const lim = x => { const c = SETL.get(x.slug); return (c && c.lim) || 0; }; due.sort((a, b) => lim(a) - lim(b));
    try { await settleList(due, req, now, log); } catch (e) { err('results list', e); } // v43.43: one request for all; the loop below reads its answers
    const out = [];
    for (const pos of due) {
      try {
        const v = await settlementOf(pos.slug, req, now);
        if (v === 1 || v === 0) { out.push(book(pos, v === 1)); state.p = state.p.filter(x => x !== pos); }
        else if (now() > pos.c + 6 * 3600e3) { state.p = state.p.filter(x => x !== pos); log('POLYUS no settlement after 6 h — dropped from the tally', pos.slug); }
      } catch (e) { err(`settle ${pos.slug}`, e); }
    }
    if (out.length) {
      const A = state.all, D = state.day;
      log('POLYUS RECORD', `n=${A.n} w=${A.w} sum=${A.sum} | 95+ n=${state.hi.n} sum=${state.hi.sum} | 90-94 n=${state.lo.n} sum=${state.lo.sum}`);
      await say(`🟣 POLYMARKET RESULTS (real${tag ? ' ' + mins + '-min' : ''})\n${out.map(x => `${x.won ? '✅' : '❌'} ${x.coin} ${ctTime(x.c - W * 1000)} ${x.up ? 'UP' : 'DOWN'} ${x.n} @ ${Math.round(x.px * 1000) / 10}¢ ${x.pl >= 0 ? '+' : '−'}${money(Math.abs(x.pl))}`).join('\n')}\n📊 Today ${D.w}W·${D.n - D.w}L ${D.sum >= 0 ? '+' : '−'}${money(Math.abs(D.sum))} · all ${A.n} bets ${A.sum >= 0 ? '+' : '−'}${money(Math.abs(A.sum))}`);
    }
    return out;
  }

  async function tick() {
    if (!on()) { if (rule && state.p.length) await settle(); return; } // a 5-min rule that stops being proven still settles its open bets
    const t = Math.floor(now() / 1000), start = Math.floor(t / W) * W, close = start + W, left = close - t, EX = EMAX(), EN = EMIN();
    if (FEED && left <= EX + 60 && left > EN && !state.done[`f${start}`]) { state.done[`f${start}`] = now(); try { FEED.want((await markets(close)).map(m => m.slug)); } catch (e) { err('feed markets', e); } } // subscribe a minute before buying
    // "get in at N%" (12/26): from 30 s into the window until the normal look, buy the leading side as soon as the live feed prices it at N% or more. Feed only, no REST price reads.
    const at = rule ? 0 : Number(cfg().LATE_AT) || 0;
    if (at && FEED && FEED.healthy() && left <= W - 30 && left > EX && !(state.day.stopped && state.day.k === ctDay(now()))) {
      const E = state.el && state.el.start === start ? state.el : (state.el = { start, list: [], at: 0, tr: {} });
      if (!E.list.length && now() - E.at > 30e3) { E.at = now(); try { E.list = await markets(close); FEED.want(E.list.map(m => m.slug)); } catch (e) { err('early markets', e); } }
      const got = [];
      for (const m of E.list) { if (blocked() || hold(String(m.question).split(' ')[0].toUpperCase())) continue; /* a pause must not use up the 3 tries */ if (state.done[m.slug] || state.p.some(x => x.slug === m.slug) || (E.tr[m.slug] || 0) >= 3) continue;
        const B = fbook(m.slug); if (!B) continue; const mid = (B.bid + B.ask) / 2, px = mid >= 0.53 ? B.ask : mid <= 0.47 ? r4(1 - B.bid) : 0; if (!(px >= at / 100) || px > (Number(cfg().LATE_MAX) || 0.99)) continue;
        E.tr[m.slug] = (E.tr[m.slug] || 0) + 1;
        try { const p = await enter(m, close); if (p && p.slug) got.push(p); } catch (e) { err(`early entry ${m.slug}`, e); }
        if (!state.p.some(x => x.slug === m.slug)) delete state.done[m.slug]; } // not filled: later scans and the 12½-minute look may still buy it
      if (got.length) await say(`🟣 POLYMARKET REAL BUY (your ${at}% setting)\n${got.map(x => `${x.up ? '⬆️' : '⬇️'} ${x.coin} ${mins}-min · ${ctTime(x.c - W * 1000)} · ${x.n} ${x.up ? 'UP' : 'DOWN'} @ ${Math.round(x.px * 1000) / 10}¢ = ${money(x.cost)}`).join('\n')}`);
    }
    if (left <= EX && left >= EN && !state.done[`w${start}`]) {
      state.done[`w${start}`] = now();
      if (state.day.stopped && state.day.k === ctDay(now())) log('POLYUS skip window — day stop');
      else {
        let list = []; try { list = await markets(close); } catch (e) { err('markets', e); }
        if (!list.length) log('POLYUS no ' + mins + '-min crypto markets found closing', new Date(close * 1000).toISOString());
        const bought = [];
        const again = [];
        for (const m of list) { if (state.done[m.slug]) continue; await pause(800); try { const p = await enter(m, close); if (p && p.slug) bought.push(p); } catch (e) { err(`entry ${m.slug}`, e); if (/-> 429/.test(e.message)) again.push(m); } }
        for (const m of again) { // live 12/11 6–8 PM: the gateway's rate limit still cost ~1 coin a window — one more try a few seconds later, inside the buying seconds
          await pause(5000); const left2 = close - Math.floor(now() / 1000); if (left2 < EN) break;
          delete state.done[m.slug]; try { const p = await enter(m, close); if (p && p.slug) bought.push(p); log('POLYUS retried after rate limit', m.slug, p && p.slug ? 'bought' : 'no buy'); } catch (e) { err(`entry retry ${m.slug}`, e); } }
        if (bought.length) await say(`🟣 POLYMARKET REAL BUY (${name})\n${bought.map(x => `${x.up ? '⬆️' : '⬇️'} ${x.coin} ${mins}-min · ${ctTime(x.c - W * 1000)} · ${x.n} ${x.up ? 'UP' : 'DOWN'} @ ${Math.round(x.px * 1000) / 10}¢ = ${money(x.cost)}`).join('\n')}`);
      }
    }
    for (const [k, at] of Object.entries(state.done)) if (now() - at > 2 * 3600e3) delete state.done[k];
    await settle();
  }

  async function selfCheck() {
    if (!sign) { const names = Object.keys(env).filter(k => /poly/i.test(k)); log('POLYUS keys not usable:', keyProblem(env.POLY_US_KEY_ID, env.POLY_US_SECRET), '| env names containing "poly":', names.join(', ') || 'none', '— real Polymarket trading off; paper continues'); return null; }
    try { const c = await balance(); log('POLYUS SELFCHECK balance', c.cur, 'buying power', c.bp); return c; } catch (e) { err('selfcheck', e); if (/-> 401/.test(e.message)) log('POLYUS key check:', secretShape(env.POLY_US_SECRET), '| key id', String(env.POLY_US_KEY_ID || '').replace(/\s+/g, '').length, 'chars'); return null; }
  }

  function lines() {
    if (!sign) return '🟣 Polymarket REAL: waiting for API keys (POLY_US_KEY_ID / POLY_US_SECRET in Render)';
    const A = state.all, D = state.day.k === ctDay(now()) ? state.day : rec(), f = v => `${v >= 0 ? '+' : '−'}${money(Math.abs(v))}`;
    return `🟣 POLYMARKET REAL (${on() ? 'ON' : 'OFF — /set polylive 1'}; same rule as Kalshi)\n💰 Cash ${state.cash ? money(state.cash.cur) : '…'}\n📅 Today ${D.n} · ${D.w}W·${D.n - D.w}L · ${f(D.sum)}${state.day.stopped ? ' · 🛑 day stop' : ''}\n📊 All ${A.n} · ${A.w}W·${A.n - A.w}L · ${f(A.sum)} (95¢+ ${state.hi.n}: ${f(state.hi.sum)} · under 95¢ ${state.lo.n}: ${f(state.lo.sum)})\n⏳ ${state.p.length} open` + (state.last && now() - state.last.at < 3600e3 ? `\n⚠️ ${state.last.what}: ${state.last.msg}` : '');
  }
  function blob() { return { all: state.all, hi: state.hi, lo: state.lo, day: state.day, p: state.p, ...(state.kx ? { kx: state.kx } : {}), noShort: state.noShort, noShortWhy: state.noShortWhy || '' }; }
  // v43.42: started without its history (database down), traded, and now the saved history arrives: old + new, nothing lost, no bet twice
  function merge(b) { if (!b || typeof b !== 'object') return; const c = JSON.parse(JSON.stringify(blob())), add = (x, y) => ({ ...rec(), n: (x.n || 0) + (y.n || 0), w: (x.w || 0) + (y.w || 0), sum: r2((x.sum || 0) + (y.sum || 0)), cost: r2((x.cost || 0) + (y.cost || 0)) }), R = x => x || rec();
    load(b); for (const k of ['all', 'hi', 'lo']) state[k] = add(state[k], R(c[k]));
    state.day = b.day && c.day && b.day.k === c.day.k ? { ...state.day, ...add(state.day, c.day), stopped: !!(b.day.stopped || c.day.stopped) } : { ...rec(), start: 0, stopped: false, ...c.day };
    if (c.kx) for (const g of Object.keys(c.kx)) (state.kx = state.kx || {})[g] = add(R(state.kx[g]), c.kx[g]);
    state.p = state.p.concat(c.p.filter(x => !state.p.some(y => y.slug === x.slug))); if (c.noShort) { state.noShort = c.noShort; state.noShortWhy = c.noShortWhy; } for (const x of state.p) state.done[x.slug] = x.at || now(); }
  function load(b) { if (!b || typeof b !== 'object') return; for (const k of ['all', 'hi', 'lo']) if (b[k] && typeof b[k].n === 'number') state[k] = { ...rec(), ...b[k] }; if (b.day && b.day.k) state.day = { ...rec(), start: 0, stopped: false, ...b.day }; if (b.kx && typeof b.kx === 'object') state.kx = b.kx; if (Array.isArray(b.p)) state.p = b.p.filter(x => x && x.slug); state.noShort = b.noShortWhy ? (b.noShort || '') : ''; state.noShortWhy = b.noShortWhy || ''; /* v43.10: a flag saved without its reason came from the 429 defect — cleared */ for (const x of state.p) state.done[x.slug] = x.at || now(); }
  return { state, tick, settle, enter, markets, balance, selfCheck, lines, blob, load, merge, live: on, hasKeys: () => !!sign };
}

function secretShape(secretB64) { // length facts + whether a 64-byte secret's second half matches the public key of its first half; never any key material
  const sec = String(secretB64 || '').replace(/\s+/g, ''), raw = Buffer.from(sec.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  let pubOk = 'n/a';
  if (raw.length >= 64) { try { const k = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), raw.subarray(0, 32)]), format: 'der', type: 'pkcs8' }); pubOk = crypto.createPublicKey(k).export({ format: 'der', type: 'spki' }).subarray(12).equals(raw.subarray(32, 64)) ? 'yes' : 'NO — the secret was changed or mis-copied'; } catch (e) { pubOk = 'error'; } }
  return `secret ${sec.length} chars → ${raw.length} bytes; halves match: ${pubOk}`;
}
const feedBook = slug => FEED ? sane(FEED.book(slug)) : null, feedRaw = slug => FEED && FEED.healthy() ? FEED.book(slug) : null, feedWant = slugs => { if (FEED && slugs.length) FEED.want(slugs); };
module.exports = { settlementOf, settleList, resultOf, _resetSettle: () => { SETL.clear(); GW_COOL = 0; LIST_OFF = 0; }, create, signer, keyProblem, secretShape, bookOf, fee, feedBook, feedRaw, feedWant, GW, feedState: () => FEED && FEED.state };
