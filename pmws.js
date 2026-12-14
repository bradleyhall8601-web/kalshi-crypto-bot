// Polymarket US live price feed (Brad 12/12 3:39 PM CT: "YOU ARE COO… continue to make fixes").
// Why: the public REST book (gateway.polymarket.us) lags a few seconds and shares a rate limit with every app on Render's outbound
// address — live 12/12 about half of real orders expired at a stale price and ~1 coin an hour was skipped on a 429. Polymarket's docs say
// to use the Markets WebSocket instead of polling: wss://api.polymarket.us/v1/ws/markets, signed in the handshake with the same X-PM-*
// headers as the REST API (Ed25519 over timestamp + "GET" + path). This file is a small dependency-free WebSocket client (RFC 6455) plus
// a book cache. The bot only trusts a book from here while the connection is alive; otherwise it falls back to the REST book as before.
'use strict';
const https = require('https'), http = require('http'), crypto = require('crypto');

// ---- minimal RFC 6455 client ----
function frame(op, payload, mask = true) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || ''));
  const len = data.length, head = [0x80 | op];
  let ext = Buffer.alloc(0);
  if (len < 126) head.push((mask ? 0x80 : 0) | len);
  else if (len < 65536) { head.push((mask ? 0x80 : 0) | 126); ext = Buffer.alloc(2); ext.writeUInt16BE(len); }
  else { head.push((mask ? 0x80 : 0) | 127); ext = Buffer.alloc(8); ext.writeBigUInt64BE(BigInt(len)); }
  if (!mask) return Buffer.concat([Buffer.from(head), ext, data]);
  const key = crypto.randomBytes(4), out = Buffer.alloc(len);
  for (let i = 0; i < len; i++) out[i] = data[i] ^ key[i & 3];
  return Buffer.concat([Buffer.from(head), ext, key, out]);
}

function parser(onFrame) { // feeds raw socket bytes, calls onFrame(op, payload, fin)
  let buf = Buffer.alloc(0);
  return chunk => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = !!(buf[0] & 0x80), op = buf[0] & 0x0f, masked = !!(buf[1] & 0x80);
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const mk = masked ? buf.subarray(off, off + 4) : null; if (masked) off += 4;
      if (buf.length < off + len) return;
      let p = buf.subarray(off, off + len);
      if (mk) { p = Buffer.from(p); for (let i = 0; i < p.length; i++) p[i] ^= mk[i & 3]; }
      buf = buf.subarray(off + len);
      onFrame(op, p, fin);
    }
  };
}

function wsConnect(url, headers, { onOpen = () => {}, onText = () => {}, onClose = () => {} } = {}) {
  const u = new URL(url), secure = u.protocol === 'wss:', key = crypto.randomBytes(16).toString('base64');
  const lib = secure ? https : http;
  let sock = null, closed = false, parts = [], partOp = 0;
  const close = (why) => { if (closed) return; closed = true; try { sock && sock.end(frame(8, Buffer.alloc(0))); } catch (e) { /* ignore */ } try { sock && sock.destroy(); } catch (e) { /* ignore */ } onClose(why); };
  const req = lib.request({ host: u.hostname, port: u.port || (secure ? 443 : 80), path: u.pathname + u.search, method: 'GET', timeout: 15e3,
    headers: { ...headers, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key } });
  req.on('upgrade', (res, s, head) => {
    const want = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    if (res.headers['sec-websocket-accept'] !== want) { sock = s; return close('bad handshake'); }
    sock = s; s.setNoDelay(true); s.setTimeout(0);
    const feed = parser((op, p, fin) => {
      if (op === 9) { try { s.write(frame(10, p)); } catch (e) { /* ignore */ } return; }
      if (op === 10) return onText(null, 'pong');
      if (op === 8) return close('server closed' + (p.length >= 2 ? ' ' + p.readUInt16BE(0) + ' ' + p.subarray(2).toString().slice(0, 80) : ''));
      if (op === 1 || op === 2) { partOp = op; parts = [p]; } else if (op === 0) parts.push(p); else return;
      if (fin) { const all = Buffer.concat(parts); parts = []; if (partOp === 1 || partOp === 2) onText(all.toString('utf8')); }
    });
    s.on('data', feed); s.on('close', () => close('socket closed')); s.on('error', e => close('socket error ' + e.message));
    if (head && head.length) feed(head);
    onOpen();
  });
  req.on('response', res => { let b = ''; res.on('data', d => { b += d; }); res.on('end', () => close(`handshake HTTP ${res.statusCode} ${b.replace(/\s+/g, ' ').slice(0, 120)}`)); });
  req.on('timeout', () => { req.destroy(); close('handshake timeout'); });
  req.on('error', e => close('connect error ' + e.message));
  req.end();
  return { send: t => { if (!closed && sock) sock.write(frame(1, t)); }, ping: () => { if (!closed && sock) sock.write(frame(9, Buffer.from('k'))); }, close: () => close('closed by bot'), get open() { return !closed && !!sock; } };
}

// ---- the book feed ----
// One feed for the whole process (the owner's keys sign it); every Polymarket instance (owner + users) reads the same public books.
function createFeed({ url = 'wss://api.polymarket.us/v1/ws/markets', sign, log = () => {}, now = () => Date.now(), connect = wsConnect, timers = { setTimeout, clearTimeout, setInterval, clearInterval } }) {
  const F = { books: new Map(), want: new Set(), wantAt: new Map(), subbed: new Set(), lastMsg: 0, openAt: 0, conn: null, tries: 0, msgs: 0, reqN: 0, firstLogged: false, stopped: false };
  let pingT = null, retryT = null;
  const subscribe = slugs => { if (!F.conn || !F.conn.open || !slugs.length) return; F.reqN++;
    F.conn.send(JSON.stringify({ subscribe: { requestId: `md-${F.reqN}`, subscriptionType: 'SUBSCRIPTION_TYPE_MARKET_DATA', marketSlugs: slugs } }));
    for (const s of slugs) F.subbed.add(s); };
  const take = d => { // a marketData object: { marketSlug, bids, offers, state }
    if (!d || !d.marketSlug) return false;
    const lv = a => (Array.isArray(a) ? a : []).map(x => ({ p: Number(x.px && typeof x.px === 'object' ? x.px.value : x.px), s: Number(x.qty) })).filter(x => x.p > 0 && x.s > 0);
    const bids = lv(d.bids), asks = lv(d.offers || d.asks);
    const bid = bids.length ? Math.max(...bids.map(x => x.p)) : 0, ask = asks.length ? Math.min(...asks.map(x => x.p)) : 0;
    F.books.set(d.marketSlug, { bid, ask, bidSize: bids.filter(x => x.p === bid).reduce((s, x) => s + x.s, 0), askSize: asks.filter(x => x.p === ask).reduce((s, x) => s + x.s, 0), state: d.state, at: now() });
    return true;
  };
  const onText = (t, kind) => {
    F.lastMsg = now(); if (kind === 'pong' || t == null) return;
    let m; try { m = JSON.parse(t); } catch (e) { return; }
    F.msgs++;
    const got = take(m.marketData) || take(m.result && m.result.marketData);
    if (!F.firstLogged) { F.firstLogged = true; log('POLYUS FEED first message', got ? `book ${m.marketData ? m.marketData.marketSlug : ''}` : String(t).replace(/X-PM-[A-Za-z-]+/g, '').slice(0, 160)); }
    if (!got && (m.error || m.errors || /error|reject|denied|unauthor/i.test(String(t).slice(0, 300)))) log('POLYUS FEED says', String(t).slice(0, 200));
  };
  const schedule = () => { if (F.stopped || retryT) return; const wait = Math.min(60e3, 2e3 * Math.pow(2, Math.min(F.tries, 5))); F.tries++; retryT = timers.setTimeout(() => { retryT = null; start(); }, wait); };
  function start() {
    if (F.stopped || (F.conn && F.conn.open)) return;
    const path = new URL(url).pathname;
    F.subbed = new Set(); F.firstLogged = false;
    F.conn = connect(url, sign('GET', path), {
      onOpen: () => { F.openAt = now(); F.lastMsg = now(); F.tries = 0; log('POLYUS FEED connected'); subscribe([...F.want]); },
      onText,
      onClose: why => { F.conn = null; log('POLYUS FEED closed', String(why).slice(0, 160)); schedule(); },
    });
  }
  const healthy = () => !!(F.conn && F.conn.open && now() - F.lastMsg < 25e3);
  return {
    start() { if (!sign) return; start(); if (!pingT) pingT = timers.setInterval(() => { if (F.conn && F.conn.open) { F.conn.ping(); if (now() - F.lastMsg > 45e3) { log('POLYUS FEED silent 45 s — reconnecting'); F.conn.close(); } } }, 10e3); },
    stop() { F.stopped = true; if (pingT) timers.clearInterval(pingT); if (retryT) timers.clearTimeout(retryT); if (F.conn) F.conn.close(); },
    want(slugs) { // the markets the bot is about to trade; a fresh connection when the subscription list grows stale
      const fresh = slugs.filter(s => !F.want.has(s)); for (const s of slugs) F.wantAt.set(s, now()); if (!fresh.length) return;
      for (const s of fresh) F.want.add(s);
      // v43.20: the 5-min paper test also asks for books, so the list grows faster — when trimming, keep every market asked for in the
      // last 20 min (the 15-min markets being traded), and never reconnect inside the real 15-min buying seconds (90–220 s left)
      const left15 = 900 - Math.floor(now() / 1000) % 900;
      if (F.want.size > 32 && !(left15 <= 220 && left15 >= 90)) { const keep = new Set(slugs); for (const s of F.want) if (!keep.has(s) && !(now() - (F.wantAt.get(s) || 0) < 20 * 60e3)) { F.want.delete(s); F.wantAt.delete(s); F.books.delete(s); } if (F.conn && F.conn.open) { F.conn.close(); return; } }
      subscribe(fresh);
    },
    book(slug) { if (!healthy()) return null; const b = F.books.get(slug); return b ? { ...b } : null; }, // only while the connection is alive
    healthy, take, onText, state: F,
  };
}

module.exports = { createFeed, wsConnect, frame, parser };
