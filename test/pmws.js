// Polymarket US live price feed (pmws.js): WebSocket client + book cache. Local server only; no network. Run: node test/pmws.js
'use strict';
const http = require('http'), crypto = require('crypto');
const { createFeed, wsConnect, frame, parser } = require('../pmws');
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await wait(20); } return false; };

// a tiny WebSocket server: records handshake headers and client text, can push text, ping, close
function server() {
  const S = { heads: [], texts: [], socks: [], reject: false };
  S.http = http.createServer((q, r) => { r.writeHead(426); r.end('upgrade required'); });
  S.http.on('upgrade', (q, sock) => {
    S.heads.push(q.headers);
    if (S.reject) { sock.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 12\r\n\r\nunauthorized'); return; }
    const acc = crypto.createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n\r\n`);
    S.socks.push(sock);
    sock.on('data', parser((op, p) => { if (op === 1) S.texts.push(p.toString()); if (op === 9) sock.write(frame(10, p, false)); if (op === 8) sock.end(); }));
    sock.on('error', () => {});
  });
  S.push = t => { for (const s of S.socks) if (!s.destroyed) s.write(frame(1, t, false)); };
  S.pushSplit = t => { const b = Buffer.from(t), h = Math.floor(b.length / 2); for (const s of S.socks) if (!s.destroyed) { const a = frame(1, b.subarray(0, h), false); a[0] &= 0x7f; s.write(a); s.write(frame(0, b.subarray(h), false)); } };
  S.kill = () => { for (const s of S.socks) s.destroy(); S.socks = []; };
  return new Promise(r => S.http.listen(0, '127.0.0.1', () => { S.url = `ws://127.0.0.1:${S.http.address().port}/v1/ws/markets`; r(S); }));
}
const lv = (p, q) => ({ px: { value: String(p), currency: 'USD' }, qty: String(q) });

(async () => {
  console.log('\n1. Frames');
  { const got = []; const P = parser((op, p, fin) => got.push([op, p.toString(), fin])); const big = 'x'.repeat(70000);
    const f1 = frame(1, 'hello'), f2 = frame(1, big, false); P(f1.subarray(0, 3)); P(Buffer.concat([f1.subarray(3), f2.subarray(0, 100)])); P(f2.subarray(100));
    ok(got.length === 2 && got[0][1] === 'hello' && got[1][1] === big, 'masked and 64 KB+ frames decode, split across socket reads'); }

  console.log('\n2. Connection');
  const S = await server(); const logs = [];
  const sign = (m, path) => ({ 'X-PM-Access-Key': 'k', 'X-PM-Timestamp': '1', 'X-PM-Signature': `sig:${m}${path}` });
  const F = createFeed({ url: S.url, sign, log: (...a) => logs.push(a.join(' ')) });
  F.want(['cpc-btc-x', 'cpceth-eth-x']); F.start();
  ok(await until(() => S.texts.length > 0), 'connects and subscribes');
  ok(S.heads[0]['x-pm-signature'] === 'sig:GET/v1/ws/markets' && S.heads[0]['x-pm-access-key'] === 'k', 'handshake signed with GET + the WebSocket path (docs: same X-PM-* headers as REST)');
  const sub = JSON.parse(S.texts[0]).subscribe;
  ok(sub.subscriptionType === 'SUBSCRIPTION_TYPE_MARKET_DATA' && sub.marketSlugs.join() === 'cpc-btc-x,cpceth-eth-x', 'subscribes to full market data for the wanted markets', S.texts[0]);
  ok(!logs.some(l => /sig:/.test(l)), 'the signature is never logged');

  console.log('\n3. Books');
  S.push(JSON.stringify({ requestId: 'md-1', subscriptionType: 'SUBSCRIPTION_TYPE_MARKET_DATA', marketData: { marketSlug: 'cpc-btc-x', bids: [lv(0.96, 5), lv(0.95, 9)], offers: [lv(0.97, 3), lv(0.98, 7)], state: 'MARKET_STATE_OPEN' } }));
  ok(await until(() => F.book('cpc-btc-x')), 'a market data message fills the book');
  const b = F.book('cpc-btc-x'); ok(b.bid === 0.96 && b.ask === 0.97 && b.bidSize === 5 && b.askSize === 3, 'best bid/ask and the size resting there', JSON.stringify(b));
  S.pushSplit(JSON.stringify({ marketData: { marketSlug: 'cpceth-eth-x', bids: [lv(0.06, 4)], offers: [lv(0.08, 4)], state: 'MARKET_STATE_OPEN' } }));
  ok(await until(() => F.book('cpceth-eth-x')), 'a message split over two frames is put back together');
  ok(logs.some(l => /FEED first message book cpc-btc-x/.test(l)), 'logs the first message so a check can confirm the format');

  console.log('\n4. Liveness');
  F.want(['cpcsol-sol-x']); ok(await until(() => S.texts.some(t => /cpcsol-sol-x/.test(t))), 'new markets are added to the live subscription');
  S.kill(); ok(await until(() => !F.healthy()), 'a dropped connection is noticed');
  ok(F.book('cpc-btc-x') === null, 'no book is trusted while the connection is down (the bot falls back to REST)');
  ok(await until(() => F.healthy(), 5000), 'reconnects by itself');
  ok(await until(() => S.texts.filter(t => /subscribe/.test(t)).length >= 3), 'and subscribes again to what it wants');
  F.stop(); S.kill();

  console.log('\n5. Refused handshake');
  { const S2 = await server(); S2.reject = true; const L = []; let closed = '';
    const c = wsConnect(S2.url, {}, { onClose: w => { closed = w; } }); await until(() => closed);
    ok(/401/.test(closed) && !c.open, 'a refused handshake is reported with its status', closed); S2.http.close(); void L; }
  S.http.close();
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
