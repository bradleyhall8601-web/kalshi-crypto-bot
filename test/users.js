// Users (Brad 12/11 2:06 PM CT): others use the bot with their own Telegram + Kalshi/Polymarket accounts; Brad stays the only admin.
// Fake exchanges, fake Telegram, fake database; no network. Run: node test/users.js
'use strict';
const crypto = require('crypto');
const { EventEmitter } = require('events');
const users = require('../users');
const polyus = require('../polyus');
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };

(async () => {
  const kp = crypto.generateKeyPairSync('ed25519'), PEM = kp.privateKey.export({ format: 'pem', type: 'pkcs8' });
  const pk = crypto.generateKeyPairSync('ed25519'), seed = pk.privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(16);
  const PSEC = Buffer.concat([seed, pk.publicKey.export({ format: 'der', type: 'spki' }).subarray(12)]).toString('base64');
  let T = Date.parse('2026-12-11T20:00:00Z');
  const X = { cash: 2000, orders: [], result: {}, fill: true, refuse: false, transfers: [], idx: {} }; // cash in cents
  const req = async (url, o = {}) => {
    const h = o.headers || {}, m = o.method || 'GET';
    if (url.startsWith('https://k.test')) {
      const path = url.slice('https://k.test/trade-api/v2'.length);
      if (h['KALSHI-ACCESS-KEY'] !== 'good-key') throw new Error(`${m} ${url} -> 401: unauthorized`);
      const ts = h['KALSHI-ACCESS-TIMESTAMP'], ok2 = crypto.verify(null, Buffer.from(ts + m + '/trade-api/v2' + path.split('?')[0]), kp.publicKey, Buffer.from(h['KALSHI-ACCESS-SIGNATURE'], 'base64'));
      if (!ok2) throw new Error(`${m} ${url} -> 401: bad signature`);
      if (path.startsWith('/portfolio/balance?exchange_index=')) { const ix = Number(path.split('=')[1]); return { balance: X.sh ? (X.sh[ix] || 0) : (ix === 0 ? X.cash : 0) }; }
      if (path === '/portfolio/balance') return { balance: X.cash, balance_breakdown: X.sh ? Object.entries(X.sh).map(([k, v]) => ({ exchange_index: Number(k), balance: (v / 100).toFixed(4) })) : [{ exchange_index: 0, balance: (X.cash / 100).toFixed(4) }] };
      if (path === '/portfolio/intra_exchange_instance_transfer' && m === 'POST') { X.transfers.push(o.body); const c = Math.round(o.body.amount / 100); X.sh[o.body.source_exchange_shard] -= c; X.sh[o.body.destination_exchange_shard] = (X.sh[o.body.destination_exchange_shard] || 0) + c; return {}; }
      if (path.startsWith('/portfolio/settlements')) { X.setReads = (X.setReads || 0) + 1; return { settlements: X.settle || [], cursor: '' }; }
      if (/^\/markets\/[^/]+\/orderbook/.test(path)) { const tk = path.split('/')[2], b = X.book && X.book[tk]; return b === undefined ? {} : { orderbook_fp: b === null ? {} : { yes_dollars: [[(1 - b).toFixed(4), '50.00']], no_dollars: [[(1 - b).toFixed(4), '50.00']] } }; }
      if (path.startsWith('/markets/')) { const tk = path.split('/')[2]; return { market: { ticker: tk, exchange_index: X.idx[tk] || 0, result: X.result[tk] || '', ...(X.ask && X.ask[tk] != null ? { yes_ask: X.ask[tk], no_ask: X.ask[tk] } : {}) } }; }
      if (path === '/portfolio/events/orders' && m === 'POST') { if (X.refuse) throw new Error('POST -> 400: refused'); if (X.sh && !((X.sh[o.body.exchange_index] || 0) >= Number(o.body.count) * 100)) throw new Error('POST -> 400: insufficient_balance'); X.orders.push(o.body); if (!X.fill) return { fill_count: '0.00' }; X.cash -= Math.round(Number(o.body.count) * (o.body.side === 'bid' ? Number(o.body.price) : 1 - Number(o.body.price)) * 100 + 1); return { fill_count: o.body.count, average_fill_price: o.body.price, average_fee_paid: '0.0050' }; }
      throw new Error('unexpected ' + path);
    }
    if (url.startsWith('https://api.polymarket.us/v1/account/balances')) { if (h['X-PM-Access-Key'] !== 'poly-key') throw new Error('GET -> 401: Invalid API key'); return { balances: [{ currentBalance: 31.5, buyingPower: 31.5 }] }; }
    if (url.startsWith('https://gateway.polymarket.us')) return { markets: [] };
    throw new Error('unexpected url ' + url);
  };
  const sent = [], owner = [], ownerX = [], DB = new Map();
  const tg = async (method, p) => { if (method === 'sendMessage') { if (p.chat_id === '9991234') return { ok: false, error: '403 blocked' }; sent.push(p); } if (method === 'getMe') return { ok: true, result: { username: 'testbot' } }; return { ok: true }; };
  let BLOCK = null;
  const CFG = { LATE_MIN: 0.9, LATE_MAX: 0.99, LATE_GRACE: 0.01, LATE_PER: 15, LATE_MAXN: 2, MAX_OPEN_PCT: 0.6, POLY_LIVE: 1 };
  const money = x => (x < 0 ? '−$' : '$') + Math.abs(x).toFixed(2), cents = x => (Math.round(x * 1000) / 10) + '¢';
  const d = (o, k) => { const v = Number(o[k]); return Number.isInteger(v) ? v / 100 : v; };
  const cnt = (o, k = 'count') => Number(o[k]) || 0;
  const mk = () => users.create({ req, tg, say: async (t, x) => { owner.push(t); ownerX.push(x); }, cfg: () => CFG, money, cents, feeTotal: (c, p) => Math.ceil(0.07 * c * p * (1 - p) * 100 - 1e-9) / 100, d, cnt,
    dbGet: async k => DB.has(k) ? JSON.parse(DB.get(k)) : null, dbPut: async (k, v) => { DB.set(k, JSON.stringify(v)); }, blocked: () => BLOCK, secret: PEM, publicUrl: 'https://bot.test', polyus, base: 'https://k.test', now: () => T, test: true });
  let US = mk(); await US.load();
  const msg = (id, text, from = { first_name: 'Ann', username: 'ann' }) => ({ chat: { id: Number(id), type: 'private' }, from, text });
  const last = id => [...sent].reverse().find(x => String(x.chat_id) === String(id));
  const web = async (url, method = 'GET', form = null) => { const rq = new EventEmitter(); rq.url = url; rq.method = method; rq.destroy = () => {}; const out = {}; const rs = { writeHead: (c, h) => { out.code = c; out.h = h; }, end: b => { out.body = String(b || ''); } };
    const p = US.web(rq, rs); if (form) { setImmediate(() => { rq.emit('data', new URLSearchParams(form).toString()); rq.emit('end'); }); } else setImmediate(() => rq.emit('end')); out.handled = await p; return out; };

  console.log('\n1. Strangers and access requests');
  await US.onMessage(msg('5551234', '/start'));
  ok(/private bot/i.test(last('5551234').text) && /Access request: Ann @ann \(id 5551234\)/.test(owner[owner.length - 1]) && /\/adduser 5551234 Ann/.test(owner[owner.length - 1]), 'a stranger is told it is private; the owner gets an access request with the /adduser command');
  const n0 = owner.length; await US.onMessage(msg('5551234', '/set latemin 0.5')); ok(owner.length === n0, 'repeat requests do not spam the owner');
  ok(US.U['5551234'] === undefined, 'a stranger never becomes a user by themselves');
  await US.onMessage({ chat: { id: -100, type: 'group' }, text: '/status' }); ok(!sent.some(x => String(x.chat_id) === '-100'), 'group chats are ignored');

  console.log('\n2. Owner adds a user → private one-time link');
  ok(US.admin('/set latemin 0.5', '/set latemin 0.5') instanceof Promise && (await US.admin('/set latemin 0.5', '/set latemin 0.5')) === null, 'non-user owner commands pass through untouched');
  const r1 = await US.admin('/adduser 5551234 ann', '/adduser 5551234 Ann');
  ok(/added — signup link sent/.test(r1) && US.U['5551234'].status === 'pending', 'owner /adduser creates a pending user and messages them');
  const link = (last('5551234').text.match(/https:\/\/bot\.test\/join\/([A-Za-z0-9_-]+)/) || [])[1];
  ok(!!link && /never paste keys into Telegram/i.test(last('5551234').text), 'the user gets a private link and a warning never to paste keys in Telegram');
  ok(/must open the bot and press Start/.test(await US.admin('/adduser 9991234 Bob', '/adduser 9991234 Bob')), 'a person who never opened the bot: owner is told to have them press Start');
  ok(/Use: \/adduser/.test(await US.admin('/adduser abc', '/adduser abc')), 'a bad id is refused');

  console.log('\n3. The signup page');
  const g = await web('/join/' + link); ok(g.code === 200 && /Kalshi private key/.test(g.body) && /not proven profitable/.test(g.body) && g.h['Cache-Control'] === 'no-store' && /default-src 'none'/.test(g.h['Content-Security-Policy']), 'GET shows the form, the real-money warning, no caching, strict content policy');
  ok((await web('/join/' + 'x'.repeat(32))).code === 404, 'an unknown link is refused');
  ok(g.h['X-Content-Type-Options'] === 'nosniff' && /max-age/.test(g.h['Strict-Transport-Security'] || '') && /frame-ancestors 'none'/.test(g.h['Content-Security-Policy']), 'signup page sends security headers (v43.18)');
  { const big = await web('/join/' + link, 'POST', { kid: 'k'.repeat(25000), pem: 'x' }); ok(big.code === 413, 'an oversized form is answered 413, not left hanging (v43.18)'); }
  ok((await web('/other')).handled === false, 'other paths are not handled by the signup page');
  const bad = await web('/join/' + link, 'POST', { kid: 'wrong-key', pem: PEM });
  ok(bad.code === 400 && /did not accept/.test(bad.body) && US.U['5551234'].status === 'pending', 'a wrong Kalshi key is refused and nothing is linked');
  ok((await web('/join/' + link, 'POST', { kid: 'good-key', pem: 'not a key' })).code === 400, 'an unreadable private key is refused');
  ok((await web('/join/' + link, 'POST', { pid: 'poly-key' })).code === 400, 'half a Polymarket key is refused');
  const good = await web('/join/' + link, 'POST', { kid: 'good-key', pem: PEM.replace(/\n/g, ' '), pid: 'poly-key', psec: PSEC });
  ok(good.code === 200 && /Linked/.test(good.body) && US.U['5551234'].status === 'active' && US.U['5551234'].has.k && US.U['5551234'].has.p, 'good keys (pasted on one line) → checked with both exchanges → active');
  ok(!good.body.includes('good-key') && !good.body.includes('poly-key'), 'the page never echoes a key back');
  ok(/Linked: Kalshi \(cash \$20\.00\), Polymarket \(cash \$31\.50\)/.test(last('5551234').text) && /Ann linked Kalshi \+ Polymarket/.test(owner[owner.length - 1]), 'user and owner are told what was linked');
  ok((await web('/join/' + link)).code === 404, 'the link works only once');
  const stored = DB.get('users'); ok(stored && !stored.includes('good-key') && !stored.includes('BEGIN') && !stored.includes(PSEC) && !stored.includes('poly-key'), 'the database never holds a key in plain text');
  ok(JSON.stringify(US.dec(US.U['5551234'].enc)).includes('good-key'), 'keys decrypt only with the secret from Render env');
  { const other = users.create({ req, tg, dbGet: async () => null, dbPut: async () => {}, secret: 'a different secret', polyus, base: 'https://k.test', money, test: true }); let threw = false; try { other.dec(US.U['5551234'].enc); } catch (e) { threw = true; } ok(threw, 'a different secret cannot read them'); }

  console.log('\n4. Same 15-min signal, the user\'s own account and limits');
  const close = T + 150e3;
  await US.signal({ ticker: 'KXBTC15M-A', ev: 'KXBTC15M-A', side: 'yes', px: 0.96, c: close }); await US.idle();
  ok(X.orders.length === 1 && X.orders[0].count === '1.00' && X.orders[0].price === '0.9700' && X.orders[0].time_in_force === 'immediate_or_cancel' && /^kusr-/.test(X.orders[0].client_order_id), '$20 account, 96¢ favorite → 1 contract until they pick more, limit 97¢, immediate-or-cancel');
  X.cash = 5000; await US.onMessage(msg('5551234', '/contracts 2')); ok(US.U['5551234'].size === undefined && /Go from 1 to 2 contracts/.test(last('5551234').text), 'a user typing /contracts 2 is asked first, nothing changes yet');
  await US.userTap({ id: 'q', from: { id: 5551234 }, data: 'us|y|2|1', message: { message_id: 1, chat: { id: 5551234, type: 'private' } } });
  await US.signal({ ticker: 'KXETH15M-A', ev: 'KXETH15M-A', side: 'no', px: 0.97, c: close }); await US.idle();
  ok(X.orders.length === 2 && X.orders[1].count === '2.00' && X.orders[1].side === 'ask' && X.orders[1].price === '0.0200', '$50 account, 97¢ NO favorite → the 2 contracts they picked, sold YES at 2¢ = NO at 98¢');
  await US.signal({ ticker: 'KXSOL15M-A', ev: 'KXSOL15M-A', side: 'yes', px: 0.92, c: close }); await US.idle();
  ok(X.orders.length === 3 && X.orders[2].count === '1.00', 'under 95¢ → 1 contract');
  await US.signal({ ticker: 'KXXRP15M-A', ev: 'KXXRP15M-A', side: 'yes', px: 0.85, c: close }); await US.idle();
  ok(X.orders.length === 3, 'under the 90¢ floor → no order');
  await US.signal({ ticker: 'KXSOL15M-A', ev: 'KXSOL15M-A', side: 'yes', px: 0.93, c: close }); await US.idle();
  ok(X.orders.length === 3, 'never buys the same market twice');
  X.sh = { 0: X.cash }; X.idx['KXBNB15M-S'] = 1; const nt = X.orders.length;
  await US.signal({ ticker: 'KXBNB15M-S', ev: 'KXBNB15M-S', side: 'yes', px: 0.96, c: close }); await US.idle();
  ok(X.transfers.length === 1 && X.transfers[0].destination_exchange_shard === 1 && X.orders.length === nt + 1 && X.orders[nt].exchange_index === 1, 'cash all on one exchange section, market on another → moves cash there first, then buys (live 12/11 4:42 PM fix)');
  delete X.sh;
  T += 10e3; await US.flush(); ok(/BOUGHT/.test(last('5551234').text) && (last('5551234').text.match(/\n/g) || []).length === 4, 'one buy message per window listing all buys');
  ok(!sent.some(x => String(x.chat_id) !== '5551234' && /BOUGHT/.test(x.text)), 'buys go only to that user');

  console.log('\n5. Results and the day stop');
  const solPos = US.U['5551234'].K.pos.find(x => x.t === 'KXSOL15M-A');
  X.settle = [{ ticker: 'KXBTC15M-A', market_result: 'yes', revenue: 200, yes_total_cost: 190, no_total_cost: 0, fee_cost: 2 }, { ticker: 'KXETH15M-A', market_result: 'yes', revenue: 0, yes_total_cost: 0, no_total_cost: 95, fee_cost: 1 }];
  X.result = { 'KXBTC15M-A': 'yes', 'KXETH15M-A': 'yes', 'KXSOL15M-A': 'yes' }; T = close + 120e3; await US.tick();
  const res = sent.filter(x => String(x.chat_id) === '5551234' && /^🧾 RESULTS/.test(x.text)).slice(-1)[0].text;
  { const want = Math.round((0.08 - 0.96 + (solPos.n - solPos.cost)) * 100) / 100, m = res.match(/all-time ([+−])\$(\d+\.\d\d) \(your Kalshi account since/);
    ok(m && (m[1] === '−' ? -1 : 1) * Number(m[2]) === want && /📊 Account today/.test(res), 'results end with the TRUE all-time from their Kalshi settlements (+ a bet Kalshi has not listed yet), like the owner\'s', res.split('\n').slice(-1)[0] + ' want ' + want); }
  ok(sent.some(x => String(x.chat_id) === '5551234' && /YOUR ACCOUNT ALL-TIME/.test(x.text)), 'one-time all-time notice sent to the user');
  ok(sent.filter(x => /YOUR ACCOUNT ALL-TIME/.test(x.text) && String(x.chat_id) === '5551234').length === 1, 'the notice goes out only once'); ok(/RESULTS/.test(res) && /✅.*\n❌.*\n✅|✅[\s\S]*❌[\s\S]*✅/.test(res) && US.U['5551234'].K.all.n === 3 && US.U['5551234'].K.all.w === 2, 'results: BTC YES won, ETH NO lost, SOL YES won → 2W·1L recorded');
  US.U['5551234'].K.day.start = 3; US.U['5551234'].K.day.sum = 0; US.U['5551234'].K.pos = [{ t: 'KXDOGE15M-B', ev: 'KXDOGE15M-B', side: 'yes', px: 0.95, n: 2, cost: 1.91, c: T - 70e3 }]; X.result['KXDOGE15M-B'] = 'no'; await US.tick();
  ok(US.U['5551234'].K.day.stopped && /Day stop/.test(last('5551234').text), 'losing half the day\'s start → day stop message');
  const n3 = X.orders.length; await US.signal({ ticker: 'KXBNB15M-B', ev: 'KXBNB15M-B', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle(); ok(X.orders.length === n3, 'no buys after the day stop');
  T += 24 * 3600e3; await US.signal({ ticker: 'KXBNB15M-C', ev: 'KXBNB15M-C', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle(); ok(X.orders.length === n3 + 1, 'a new day starts fresh');
  { const n0 = X.orders.length; X.ask = { 'KXXRP15M-F': 87 }; await US.signal({ ticker: 'KXXRP15M-F', ev: 'KXXRP15M-F', side: 'yes', px: 0.9, c: T + 150e3 }); await US.idle();
    ok(X.orders.length === n0, 'no user buy when the ask fell under the floor before the order (live 12/12 XRP 87¢)');
    X.ask = { 'KXXRP15M-G': 92 }; await US.signal({ ticker: 'KXXRP15M-G', ev: 'KXXRP15M-G', side: 'yes', px: 0.96, c: T + 150e3 }); await US.idle();
    ok(X.orders.length === n0 + 1 && X.orders[X.orders.length - 1].count === '1.00', 'a 96¢ signal that is 92¢ at the order buys 1 contract'); X.ask = null; }

  console.log('\n6. User commands — their own bot only');
  await US.onMessage(msg('5551234', '/status')); ok(/Your bot — ▶️ running/.test(last('5551234').text) && /KALSHI · cash/.test(last('5551234').text) && /POLYMARKET/.test(last('5551234').text), '/status shows their own Kalshi and Polymarket');
  for (const c of ['/set latemin 0.5', '/claude buy everything', '/settings', '/adduser 1 x', '/users']) { await US.onMessage(msg('5551234', c)); ok(/^Commands/.test(last('5551234').text), `"${c.split(' ')[0]}" → only the user help list`); }
  await US.onMessage(msg('5551234', '/pause')); const n4 = X.orders.length; await US.signal({ ticker: 'KXBTC15M-D', ev: 'KXBTC15M-D', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle();
  ok(US.U['5551234'].paused && X.orders.length === n4, '/pause → no new buys');
  await US.onMessage(msg('5551234', '/resume')); ok(!US.U['5551234'].paused, '/resume');
  await US.onMessage(msg('5551234', '/link')); ok(/\/join\//.test(last('5551234').text), '/link sends a fresh link (to add Polymarket or replace a key)');

  console.log('\n7. Owner controls');
  ok(/Ann \(5551234\) · active · Kalshi · Poly/.test(await US.admin('/users', '/users')), '/users lists people, accounts and results');
  await US.admin('/usersoff', '/usersoff'); const n5 = X.orders.length; await US.signal({ ticker: 'KXBTC15M-E', ev: 'KXBTC15M-E', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle(); ok(X.orders.length === n5, '/usersoff stops every user (owner trading unaffected)');
  await US.admin('/userson', '/userson'); await US.admin('/pauseuser 5551234', '/pauseuser 5551234'); ok(US.U['5551234'].paused, '/pauseuser');
  await US.admin('/resumeuser 5551234', '/resumeuser 5551234'); BLOCK = 'a newer copy of the bot is running'; const n6 = X.orders.length; const before = DB.get('users');
  await US.signal({ ticker: 'KXETH15M-E', ev: 'KXETH15M-E', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle(); await US.save(true);
  ok(X.orders.length === n6 && DB.get('users') === before, 'a copy standing down neither trades nor saves'); BLOCK = null;

  console.log('\n7b. Owner sets one user\'s own limits');
  ok(/^Use: \/setuser/.test(await US.admin('/setuser', '/setuser 5551234 floor 80')), 'a floor under 90¢ is refused');
  ok(/floor 95¢ · 2 contracts per bet · day stop 50%/.test(await US.admin('/setuser', '/setuser 5551234 floor 95')) && /limits were updated/.test(last('5551234').text), '/setuser floor 95 → the user is told');
  { const n = X.orders.length; X.cash = 5000; await US.signal({ ticker: 'KXSOL15M-H', ev: 'KXSOL15M-H', side: 'yes', px: 0.93, c: T + 150e3 }); await US.idle(); ok(X.orders.length === n, 'their floor 95¢ → a 93¢ favorite is skipped for them'); }
  await US.admin('/setuser', '/setuser 5551234 max 1');
  { const n = X.orders.length; await US.signal({ ticker: 'KXETH15M-H', ev: 'KXETH15M-H', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle(); ok(X.orders.length === n + 1 && X.orders[n].count === '1.00', 'max 1 → 1 contract even at 97¢ with $50'); }
  ok(/day stop 25%/.test(await US.admin('/setuser', '/setuser 5551234 stop 25')), 'stop 25 → a day stop at a quarter of the day\'s start');
  ok(/floor 95¢ · 1 contract per bet · day stop 25%/.test(await US.admin('/users', '/users')), '/users shows each person\'s limits');
  await US.onMessage(msg('5551234', '/status')); ok(/⚙️ floor 95¢ · 1 contract per bet · day stop 25%/.test(last('5551234').text), 'the user sees their limits in /status (read only)');
  await US.onMessage(msg('5551234', '/setuser 5551234 floor 90')); ok(/^Commands/.test(last('5551234').text) && US.U['5551234'].cfg.min === 0.95, 'a user cannot change their own limits');
  ok(/floor 90¢ · 2 contracts per bet · day stop 50%/.test(await US.admin('/setuser', '/setuser 5551234 reset')), 'reset → back to the owner\'s rule');
  { const K = US.U['5551234'].K; K.day.stopped = true; K.day.sum = -2; K.day.start = 4;
    ok(/day stop lifted/.test(await US.admin('/resetstop', '/resetstop 5551234')) && !K.day.stopped && K.day.off === -2 && /lifted your day stop/.test(last('5551234').text), '/resetstop lifts a user\'s day stop and tells them');
    const n = X.orders.length; await US.signal({ ticker: 'KXBTC15M-R', ev: 'KXBTC15M-R', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle(); ok(X.orders.length === n + 1, 'buys resume right after');
    K.pos = [{ t: 'KXDOGE15M-R', ev: 'KXDOGE15M-R', side: 'yes', px: 0.95, n: 1, cost: 0.96, c: T - 70e3 }]; X.result['KXDOGE15M-R'] = 'yes'; await US.tick(); ok(!K.day.stopped, 'the old loss does not trip the stop again'); }

  console.log('\n8. Restart: users come back from the hand-over');
  const hand = US.handBlob(); US = mk(); await US.load(hand);
  ok(US.U['5551234'] && US.U['5551234'].status === 'active' && US.U['5551234'].K.all.n >= 4, 'the new copy has the user, their keys and record');
  const n7 = X.orders.length; await US.signal({ ticker: 'KXSOL15M-F', ev: 'KXSOL15M-F', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle(); ok(X.orders.length === n7 + 1, 'and trades for them right away');
  ok(/removed; their keys were deleted/.test(await US.admin('/removeuser 5551234', '/removeuser 5551234')) && !US.U['5551234'].enc && !DB.get('users').includes('"enc"'), '/removeuser deletes their keys');
  const n8 = X.orders.length; await US.signal({ ticker: 'KXBTC15M-G', ev: 'KXBTC15M-G', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle(); ok(X.orders.length === n8, 'a removed user is never traded for');
  await US.onMessage(msg('5551234', '/status')); ok(/private bot/i.test(last('5551234').text), 'a removed user is a stranger again');

  console.log('\n9. The owner runs everything with buttons (12/26)');
  const btn = kb => (kb || []).flat(), has = (kb, d) => btn(kb).some(b => b.callback_data === d);
  T += 2 * 3600e3; await US.onMessage(msg('7770001', '/start', { first_name: 'Pat', last_name: 'Doe' }));
  const ax = ownerX[ownerX.length - 1]; ok(/Access request: Pat Doe/.test(owner[owner.length - 1]) && has(ax.reply_markup.inline_keyboard, 'u|add|7770001') && has(ax.reply_markup.inline_keyboard, 'u|no|7770001'), 'an access request comes with Approve and Decline buttons');
  ok(/WAITING FOR YOU\n• Pat Doe \(7770001\)/.test(await US.admin('/users', '/users')) && has(US.keyboard('/users'), 'u|add|7770001'), '/users shows who is waiting, with an Approve button');
  ok(await US.admin('users', 'users') !== null && await US.admin('users are cool', 'users are cool') === null, 'plain "users" opens the panel, a sentence does not');
  US = mk(); await US.load(); ok(/WAITING FOR YOU\n• Pat Doe/.test(await US.admin('/users', '/users')), 'a waiting person survives a restart');
  ok(US.U['7770001'] === undefined, 'nobody is let in without a tap');
  let c = await US.callback('u|add|7770001'); ok(US.U['7770001'].status === 'pending' && US.U['7770001'].name === 'Pat' && /\/join\//.test(last('7770001').text) && /signup link sent/.test(c.text) && !/Pat Doe/.test(await US.admin('/users', '/users')), 'Approve → added by name, gets the private link, leaves the waiting list');
  ok(!/\/join\//.test(c.text), 'the private link itself is never shown to the owner');
  US.U['7770001'].status = 'active'; c = await US.callback('u|m|7770001'); ok(/Pat/.test(c.text) && has(c.kb, 'u|pau|7770001') && has(c.kb, 'u|lim|7770001') && has(c.kb, 'u|rmq|7770001'), 'a person\'s screen: pause, limits, remove');
  await US.callback('u|pau|7770001'); const p1 = US.U['7770001'].paused; c = await US.callback('u|res|7770001'); ok(p1 && !US.U['7770001'].paused && has(c.kb, 'u|pau|7770001'), 'pause and resume by button');
  c = await US.callback('u|set|7770001|floor|97'); ok(US.U['7770001'].cfg.min === 0.97 && /floor 97¢/.test(c.text), 'limits by button');
  c = await US.callback('u|rmq|7770001'); ok(US.U['7770001'].status === 'active' && has(c.kb, 'u|rm|7770001'), 'Remove asks first');
  await US.callback('u|rm|7770001'); ok(US.U['7770001'].status === 'removed', 'and removes only after "Yes"');
  c = await US.callback('u|inv'); ok(/https:\/\/t\.me\/testbot/.test(c.text), 'Invite gives the link to send');
  await US.onMessage(msg('7770002', '/start', { first_name: 'Spam' })); await US.callback('u|no|7770002'); T += 5 * 3600e3; const n9 = owner.length; await US.onMessage(msg('7770002', 'hi', { first_name: 'Spam' })); ok(owner.length === n9 && !/Spam/.test(await US.admin('/users', '/users')), 'a declined person never rings again');
  c = await US.callback('u|add|123456789'); ok(US.U['123456789'] === undefined, 'a button for someone who never asked adds nobody');
  BLOCK = 'a newer copy is running'; await US.callback('u|off'); ok(US.S.off === false, 'a copy that is standing down refuses taps instead of losing them'); BLOCK = null;
  ok(btn(US.keyboard('/users')).every(b => Buffer.byteLength(b.callback_data) <= 64), 'button data fits Telegram\'s 64 bytes');

  console.log('\n10. Contract size from Telegram, each account on its own (12/26)');
  { const add = async (id, name, cash) => { await US.admin('/adduser', `/adduser ${id} ${name}`); const l = (last(id).text.match(/\/join\/([A-Za-z0-9_-]+)/) || [])[1]; await web('/join/' + l, 'POST', { kid: 'good-key', pem: PEM }); };
    await add('4440001', 'Al'); await add('4440002', 'Bo'); X.cash = 20000; X.sh = undefined;
    const A = US.U['4440001'], B2 = US.U['4440002'], tap = (chat, from, data) => US.userTap({ id: 'q', from: { id: Number(from) }, data, message: { message_id: 1, chat: { id: Number(chat), type: 'private' } } });
    CFG.LATE_MAXN = 10; const n = X.orders.length; await US.signal({ ticker: 'KXBTC15M-Z1', ev: 'KXBTC15M-Z1', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle();
    ok(X.orders.length === n + 2 && X.orders.slice(n).every(o => o.count === '1.00'), 'the owner going to 10 never changes a user: both still buy 1');
    await tap('4440001', '4440001', 'us|q|5'); ok((A.size || 1) === 1, 'picking a bigger size only asks');
    const o1 = owner.length; await tap('4440001', '4440001', 'us|y|5|1'); ok(A.size === 5 && (B2.size || 1) === 1 && owner.length === o1 + 1 && /1 → 5 contracts/.test(owner[o1]), 'Yes → 5 for that user only, and the owner is told');
    const n2 = X.orders.length; await US.signal({ ticker: 'KXBTC15M-Z2', ev: 'KXBTC15M-Z2', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle();
    ok(X.orders.length === n2 + 2 && X.orders[n2].count + ' ' + X.orders[n2 + 1].count === '5.00 1.00', 'next buy: 5 for one account, 1 for the other');
    await US.signal({ ticker: 'KXBTC15M-Z3', ev: 'KXBTC15M-Z3', side: 'yes', px: 0.92, c: T + 150e3 }); await US.idle(); ok(X.orders[n2 + 2].count === '1.00', 'under 95¢ stays 1 at any size');
    await tap('4440001', '4440002', 'us|y|10|5'); ok(A.size === 5, 'someone else\'s tap is ignored'); await tap('4440001', '4440001', 'us|y|10|1'); ok(A.size === 5, 'an old Yes button does not jump the size, it asks again');
    ok(await tap('4440001', '4440001', 'u|rm|4440002') === false && B2.status === 'active', 'a user can never use the owner\'s buttons');
    await US.onMessage(msg('4440001', '/contracts 50')); ok(A.size === 5 && /most allowed is 10/.test(last('4440001').text), 'more than 10 is refused');
    await US.callback('u|set|4440001|max|3'); { const m = X.orders.length; await US.signal({ ticker: 'KXBTC15M-Z4', ev: 'KXBTC15M-Z4', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle(); ok(X.orders[m].count === '3.00', 'the owner\'s "most contracts" for a user wins over their pick'); }
    await US.onMessage(msg('4440001', 'contracts 2')); ok(A.size === 2, 'going down is instant');
    X.cash = 500; { const m = X.orders.length; A.K.pos = []; await tap('4440001', '4440001', 'us|y|3|2'); await US.signal({ ticker: 'KXBTC15M-Z5', ev: 'KXBTC15M-Z5', side: 'yes', px: 0.97, c: T + 150e3 }); await US.idle(); const c5 = X.orders[m]; ok(A.size === 3 && c5 && Number(c5.count) * 0.98 <= 3.0, '$5 account: the 60% limit still holds'); }
    BLOCK = 'standing down'; await US.onMessage(msg('4440001', '/contracts 1')); ok(A.size === 3 && /restarting/.test(last('4440001').text), 'a copy standing down changes nothing'); BLOCK = null;
    await US.save(true); US = mk(); await US.load(); ok(US.U['4440001'].size === 3, 'the size survives a restart'); }

  { console.log('\n10b. The price re-check reads the order book, not the lagging market page (12/26 11:57 PM)'); X.cash = 20000; const go = async (t, px) => { const n = X.orders.length; await US.signal({ ticker: t, ev: t, side: 'no', px, c: T + 150e3 }); await US.idle(); return X.orders.length - n; };
    X.ask = { ...(X.ask || {}), 'KXNEAR15M-Q1': 0.86, 'KXNEAR15M-Q2': 0.97, 'KXNEAR15M-Q3': 0.97 }; X.book = { 'KXNEAR15M-Q1': 0.958, 'KXNEAR15M-Q2': 0.70, 'KXNEAR15M-Q3': null };
    ok(await go('KXNEAR15M-Q1', 0.958) === 2, 'page says 86¢, book says 95.8¢ → both users buy, like the owner'); ok(await go('KXNEAR15M-Q2', 0.97) === 0, 'page says 97¢, book already fell to 70¢ → nobody buys'); ok(await go('KXNEAR15M-Q3', 0.97) === 0, 'nobody selling → no order'); }

  console.log('\n11. When to get in, each account on its own (12/26 10:56 PM)');
  { const A = US.U['4440001'], B2 = US.U['4440002']; X.cash = 20000; for (const u of [A, B2]) u.K.pos = []; await US.callback('u|set|4440001|reset');
    const tap = (chat, from, data) => US.userTap({ id: 'q', from: { id: Number(from) }, data, message: { message_id: 1, chat: { id: Number(chat), type: 'private' } } });
    const sig = (t, px, side = 'yes') => ({ ticker: 'KXSOL15M-' + t, ev: 'KXSOL15M-' + t, side, px, c: T + 600e3 }), early = async s => { US.early(s); await US.idle(); };
    ok(US.earlyMin('X') === null, 'nobody set it → the bot does nothing extra');
    await US.onMessage(msg('4440001', '/entry 70')); ok(A.at === undefined && /Get in at 70%/.test(last('4440001').text) && /more than 70 out of 100/.test(last('4440001').text), '/entry 70 asks first and says what it needs to win');
    await tap('4440001', '4440002', 'ue|y|70|0'); ok(A.at === undefined, 'someone else\'s tap is ignored');
    const o1 = owner.length; await tap('4440001', '4440001', 'ue|y|70|0'); ok(A.at === 70 && B2.at === undefined && /normal → 70%/.test(owner[o1]) && US.earlyMin('X') === 0.7, 'Yes → 70% for that user only, the owner is told');
    let n = X.orders.length; await early(sig('E1', 0.68)); ok(X.orders.length === n, 'at 68% nothing happens');
    await early(sig('E1', 0.71)); ok(X.orders.length === n + 1 && X.orders[n].price === '0.7200' && Number(X.orders[n].count) === US.U['4440001'].size && A.K.pos.some(p => p.ev === 'KXSOL15M-E1' && p.e === 70) && !B2.K.pos.length, 'at 71% the one who chose 70 buys, at the size they chose; the other account does not');
    await early(sig('E1', 0.80)); ok(X.orders.length === n + 1, 'one buy per market');
    n = X.orders.length; await US.signal(sig('E1', 0.97)); await US.idle(); ok(X.orders.length === n + 1 && B2.K.pos.length === 1, 'at 12½ minutes only the normal account buys that market');
    n = X.orders.length; await US.signal(sig('E2', 0.75)); await US.idle(); ok(X.orders.length === n + 1 && B2.K.pos.length === 1, 'at 12½ minutes 75% is enough for the 70% account, not for the normal one');
    A.paused = true; ok(US.earlyMin('X') === null, 'paused → no early buys'); A.paused = false; A.K.day.stopped = true; ok(US.earlyMin('X') === null, 'day stop → no early buys'); A.K.day.stopped = false;
    X.refuse = true; n = X.orders.length; for (let i = 0; i < 6; i++) await early(sig('E3', 0.75)); X.refuse = false; ok(US.earlyMin('KXSOL15M-E3') === null, 'a market that keeps refusing is tried at most 3 times');
    await tap('4440001', '4440001', 'ue|q|29'); await US.onMessage(msg('4440001', '/entry 100')); ok(A.at === 70 && /from 30 to 99/.test(last('4440001').text), 'only 30–99 is accepted');
    await US.callback('u|set|4440001|floor|95'); await US.onMessage(msg('4440001', '/entry 60')); ok(A.at === 70 && /owner set your lowest price to 95%/.test(last('4440001').text) && US.earlyMin('X') === 0.95, 'a floor the owner set for someone still holds'); await US.callback('u|set|4440001|reset');
    await US.save(true); US = mk(); await US.load(); ok(US.U['4440001'].at === 70, 'the setting survives a restart');
    await US.onMessage(msg('4440002', '/menu')); const kb = last('4440002').reply_markup.inline_keyboard.flat().map(b => b.callback_data); ok(/YOUR BOT/.test(last('4440002').text) && ['um|st', 'ue|show', 'us|show', 'um|pau', 'um|link'].every(x => kb.includes(x)), '/menu has every action');
    for (const d of [...kb, 'um|menu', 'ue|q|up', 'ue|q|down', 'ue|q|normal', 'us|q|up', 'us|q|down', 'us|menu', 'ue|menu']) if (await tap('4440002', '4440002', d) !== true) ok(false, 'button works: ' + d);
    ok(US.U['4440002'].paused === true, 'every user button answers; Pause paused that account'); await tap('4440002', '4440002', 'um|res'); ok(!US.U['4440002'].paused && !US.U['4440001'].paused, 'Resume');
    await US.onMessage(msg('4440001', '/entry normal')); ok(US.U['4440001'].at === undefined, 'back to normal is instant'); }

  { // v43.37: routine saves wait for the database window; what a person just did is saved at once
    let open = false, puts = 0; const D2 = new Map(DB);
    const U2 = users.create({ req, tg, say: async () => {}, cfg: () => CFG, money, cents, label: x => x, feeTotal: () => 0.01, d, cnt, dbGet: async k => D2.has(k) ? JSON.parse(D2.get(k)) : null, dbPut: async (k, v) => { puts++; D2.set(k, JSON.stringify(v)); }, dbOpen: () => open, blocked: () => null, secret: 'test-only', publicUrl: 'https://bot.test', polyus, base: 'https://k.test', now: () => T, test: true });
    let has = false; U2.enc && (has = true); await U2.load(); const p0 = puts; U2.S.dirty = true; await U2.tick(); const shut = puts - p0; open = true; U2.S.dirty = true; await U2.tick();
    ok(has && shut === 0 && puts === p0 + 1, 'routine save waits for the database window, then happens once', `${shut} ${puts - p0}`);
    open = false; U2.S.dirty = true; await U2.save(true); ok(puts === p0 + 2, 'a change a person made is saved at once, window or not'); }
  { // v43.42: restarted while the database is down — a user is not a stranger
    let up = false; const said = [], asks = [], D3 = new Map([['users', JSON.stringify({ at: T, off: false, u: { 7770001: { id: '7770001', name: 'Kim', status: 'pending', created: T } } })]]);
    const U3 = users.create({ req, tg: async (m, b) => { said.push(b); return { ok: true }; }, say: async t => { asks.push(t); }, cfg: () => CFG, money, cents, label: x => x, feeTotal: () => 0.01, d, cnt, dbGet: async k => { if (!up) throw new Error('database HTTP 402'); return D3.has(k) ? JSON.parse(D3.get(k)) : null; }, dbPut: async () => {}, blocked: () => null, secret: 'test-only', publicUrl: 'https://bot.test', polyus, base: 'https://k.test', now: () => T, test: true });
    await U3.load(); await U3.onMessage(msg('7770001', '/status')); ok(/restarting/.test(said.slice(-1)[0].text) && !asks.length && /still loading/.test(await U3.admin('/users', '/users')), 'users not loaded yet: "restarting", no false access request, /users says they are loading', said.slice(-1)[0].text);
    up = true; await new Promise(r => setTimeout(r, 500)); ok(U3.S.ready && U3.U['7770001'], 'they come back by themselves once the database answers'); }
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e.stack); process.exit(1); });
