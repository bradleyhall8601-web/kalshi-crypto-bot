// Users (Brad 12/11 2:06 PM CT): other people use the bot as their own — each tied to their own Telegram chat and their own Kalshi
// (and, if they have one, Polymarket US) account. Brad is the only owner/admin. Users get no AI and no settings: they can only see
// their own results, pause/resume and set their own contract size (/contracts, 12/26). Their keys come in through a one-time private web link (never through Telegram or chat),
// are checked against the exchange, and are stored encrypted (AES-256-GCM, key derived from a secret that lives only in Render env).
// Trading: the same signal as the owner's real 15-min money (12½ min, favorite in the latemin–latemax band, each person's own contract
// size at 95¢+, else 1), placed in each user's own account with their own limits: open bets ≤ 60% of their money, day stop at 50% of the day's start.
'use strict';
const crypto = require('crypto');

const rec = () => ({ n: 0, w: 0, sum: 0, cost: 0 });
const r2 = x => Math.round(x * 100) / 100;
const ctDay = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(ms));
const ctTime = ms => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const MAX_USERS = 25;

// ---------- contract size from Telegram (Brad 12/26 10:40 PM CT: "I want it to scale the contracts up, AND the users … separately") ----------
// One screen for the owner and for each user. Going up always asks first and says what one loss costs; going down is instant.
const STEPS = [1, 2, 3, 5, 10];
const sizeAsk = t => { const m = String(t || '').trim().toLowerCase().match(/^\/?(?:contracts?|size|scale)(?:@\w+)?(?:\s+(up|down|\d{1,4}))?$/); return !m || (/^scale$/.test(t.trim().toLowerCase())) ? null : { want: m[1] || '' }; };
const cts = n => `${n} contract${n === 1 ? '' : 's'}`;
function sizeScreen({ cur, cap, cash = null, money, pre, want = '', from = null, yes = false, at = 0 }) { // → { text, kb, set? } — set = the size to save now
  const b = (text, ...p) => ({ text, callback_data: [pre, ...p].join('|') }), P = at ? Math.max(at, 50) / 100 : 0.97; // P: what a contract costs at their entry setting
  const home = (top, c = cur) => ({ text: `${top ? top + '\n\n' : ''}📏 CONTRACTS PER BET: ${c}\n${at ? `You get in at ${at}%: a win pays up to about ${Math.round((1 - P) * 100)}¢ per contract, a loss costs about ${Math.round(P * 100)}¢ or more.` : 'A win pays about 1–5¢ per contract. A loss costs about 95–99¢ per contract.'} At ${cts(c)}, one loss is about ${money(P * c)}.\n${cash === null ? '' : `Kalshi cash: ${money(cash)}. `}Open bets never go over 60% of the account, so a bet can be smaller than this if cash is short.\n\nPick a size:`,
    kb: [STEPS.filter(n => n <= cap).map(n => b(n === c ? `• ${n} •` : String(n), 'q', n)), [b('➖ Down', 'q', 'down'), b('➕ Up', 'q', 'up')], [b('⬅️ Menu', 'menu')]] });
  if (want === '') return home('');
  const n = want === 'up' ? STEPS.find(x => x > cur) || cur + 1 : want === 'down' ? [...STEPS].reverse().find(x => x < cur) || 1 : Number(want);
  if (!Number.isInteger(n) || n < 1) return home('Pick a whole number, 1 or more.');
  if (n > cap) return home(cur >= cap ? `You're at the most allowed (${cap}).` : `The most allowed is ${cap}.`);
  if (n === cur) return home(`Already at ${cts(n)}.`);
  if (n < cur || (yes && Number(from) === cur)) return { ...home(`✅ Set to ${cts(n)} per bet, starting with the next buy.`, n), set: n };
  const risk = P * n; // going up: ask first (also when an old button is tapped after the size changed)
  return { text: `📏 Go from ${cur} to ${cts(n)} per bet?\n\n• A win pays ${n}× what 1 contract pays: ${at ? `up to about ${money((1 - P) * n)}` : `about ${money(0.01 * n)}–${money(0.05 * n)}`}.\n• One loss costs about ${money(risk)}${at && P < 0.9 ? '' : ' and wipes out many wins (about 30 at 97¢)'}.${cash !== null && cash > 0 ? `\n• That is ${Math.round(risk / cash * 100)}% of the ${money(cash)} Kalshi cash.` : ''}\n• Several coins can lose in the same 15 minutes. Up to 60% of the account can be in open bets at once.\n\nThe strategy is not proven profitable. A bigger size makes wins and losses bigger. It does not improve the odds.`,
    kb: [[b(`✅ Yes, ${cts(n)}`, 'y', n, cur)], [b(`⬅️ No, stay at ${cur}`, 'show')]] };
}
// ---------- when to get in (Brad 12/26 10:56 PM CT: each person's own choice, 30%–99%, "getting in … earlier"; affects only the one setting it) ----------
// 0 = normal (the 12½-minute look at 95¢+). N = buy the leading side as soon as it is priced N% or more; the last look is still at 12½ minutes.
const entryAsk = t => { const m = String(t || '').trim().toLowerCase().match(/^\/?(?:entry|get ?in)(?:@\w+)?(?:\s+(?:at\s+)?(normal|off|up|down|\d{1,3}))?\s*%?$/); return m ? { want: m[1] === 'off' ? 'normal' : m[1] || '' } : null; };
const ATS = [30, 40, 50, 60, 70, 80, 85, 90, 95, 97, 98, 99];
function entryScreen({ cur, floor = 0.95, min = 30, pre, want = '', from = null, yes = false }) { // → { text, kb, set? } — set = 0 (normal) or 30–99
  const b = (text, ...p) => ({ text, callback_data: [pre, ...p].join('|') }), name = c => c ? `${c}%` : 'normal', nf = Math.round(floor * 100);
  const home = (top, c = cur) => { const opts = ATS.filter(n => n >= min).map(n => b(n === c ? `• ${n}% •` : `${n}%`, 'q', n)), rows = []; while (opts.length) rows.push(opts.splice(0, 4));
    return { text: `${top ? top + '\n\n' : ''}🎯 GET IN AT: ${c ? `${c}%` : 'NORMAL'}\n${c ? `The bot buys the leading side as soon as it is priced ${c}% or more, any time from 30 seconds into the 15 minutes up to the 12½-minute mark.` : `The bot looks once, at 12½ minutes, and buys the leading side if it is priced ${nf}% or more.`}\n\nLower = earlier: a win pays more, but it loses more often. The leading side is always above 50%, so 30, 40 and 50 all mean "right at the start".\n\nPick yours (or type /entry 75):`,
      kb: [...rows, [b('➖ Earlier', 'q', 'down'), b('➕ Later', 'q', 'up')], [b(c ? '↩️ Normal (12½ min)' : '• Normal (12½ min) •', 'q', 'normal'), b('⬅️ Menu', 'menu')]] }; };
  if (want === '') return home('');
  const at = cur || nf, n = want === 'normal' ? 0 : want === 'up' ? Math.min(99, at >= 95 ? at + 1 : at + 5) : want === 'down' ? Math.max(30, at > 95 ? at - 1 : at - 5) : Number(want);
  if (n !== 0 && (!Number.isInteger(n) || n < 30 || n > 99)) return home('Pick a whole number from 30 to 99.');
  if (n && n < min) return home(`The owner set your lowest price to ${min}%.`);
  if (n === cur) return home(`Already at ${name(n)}.`);
  if (n === 0 || (yes && Number(from) === cur)) return { ...home(`✅ Set to ${name(n)}, starting with the next buy.`, n), set: n };
  const P = Math.max(n, 50);
  return { text: `🎯 Get in at ${n}%?\n\n• The bot buys as soon as the leading side is ${n}% or more${n <= 50 ? ', which is right at the start' : ''}.\n• At ${P}¢ a contract, a win pays up to about ${100 - P}¢ and a loss costs about ${P}¢.\n• To make money it has to win more than ${P} out of 100 bets, plus fees.${n < 90 ? '\n• So far, the bot\'s real bets bought under 90¢ have lost money overall.' : ''}\n• It can buy in more markets than the normal setting, so more of the account can be in open bets (up to 60%).\n\nThis is not proven profitable. It changes only your own account.`,
    kb: [[b(`✅ Yes, get in at ${n}%`, 'y', n, cur)], [b(`⬅️ No, stay at ${name(cur)}`, 'show')]] };
}

function cleanPem(raw) { // accept the key pasted any way (spaces, \n, one line)
  raw = String(raw || '').replace(/\\n/g, '\n').trim();
  const m = raw.match(/-----BEGIN ([A-Z ]*PRIVATE KEY)-----([\s\S]*?)-----END \1-----/);
  if (!m) return raw; const body = m[2].replace(/\s+/g, '');
  return `-----BEGIN ${m[1]}-----\n${(body.match(/.{1,64}/g) || []).join('\n')}\n-----END ${m[1]}-----\n`;
}

function create(o) {
  const { req, log = () => {}, tg, say = async () => {}, cfg = () => ({}), money, cents, label = t => t, feeTotal, d, cnt,
    dbGet, dbPut, dbOpen = () => true, stored = () => true, blocked = () => null, secret, publicUrl = '', polyus, base, prefix = '/trade-api/v2', now = () => Date.now(), test = false } = o;
  const KEY = crypto.hkdfSync('sha256', Buffer.from(String(secret || '')), Buffer.from('kbot-users-v1'), Buffer.from('creds'), 32);
  const U = {}; // chat id → user
  const live = {}; // chat id → { k: Kalshi client, pm: Polymarket instance } (decrypted only in memory)
  const S = { ready: false, off: false, dirty: false, savedAt: 0, asked: {}, wait: {}, eq: new Set() }; // wait: people who asked to join and are not decided yet (kept in the database, no keys in it)
  const pause = ms => test || ms <= 0 ? Promise.resolve() : new Promise(r => setTimeout(r, ms));
  const ulog = (u, ...a) => log(`USER ${u.id}`, ...a);
  const send = async (id, text, x = {}) => { const r = await tg('sendMessage', { chat_id: id, text: String(text).slice(0, 4000), ...x }).catch(e => ({ ok: false, error: e.message }));
    log(`TG→USER ${id}`, r && r.ok ? 'sent' : r && r.queued ? 'held (Telegram not answering — goes out when it is back)' : 'NOT SENT ' + String(r && r.error || '').slice(0, 80), '|', String(text).split('\n')[0].slice(0, 60)); return r; }; // checks can see each user got their messages
  const sgn = v => `${v >= 0 ? '+' : '−'}${money(Math.abs(v))}`;

  // ---------- per-user limits (owner sets with /setuser; the contract size is each user's own choice, up to the owner's cap for them) ----------
  const uc = u => u.cfg || {};
  const uMin = u => Math.max(u.at ? u.at / 100 : cfg().LATE_MIN || 0.9, uc(u).min || 0); // their own entry setting (/entry), else the normal floor; a floor the owner set for them always holds
  const uCap = u => uc(u).maxn || 10; // the most this user may pick
  const uMaxN = u => Math.max(1, Math.min(u.size || 1, uCap(u))); // their own pick, never tied to the owner's size; 1 until they choose
  const uStop = u => uc(u).stop || 0.5;
  const uDesc = u => `${u.at ? `gets in at ${Math.round(uMin(u) * 100)}%` : `floor ${Math.round(uMin(u) * 100)}¢`} · ${cts(uMaxN(u))} per bet · day stop ${Math.round(uStop(u) * 100)}%`;

  // ---------- encryption ----------
  function enc(obj) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv); const ct = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]); return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') }; }
  function dec(e) { const c = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(e.iv, 'base64')); c.setAuthTag(Buffer.from(e.tag, 'base64')); return JSON.parse(Buffer.concat([c.update(Buffer.from(e.ct, 'base64')), c.final()]).toString()); }

  // ---------- Kalshi client per user ----------
  function kclient(keyId, pem) {
    const key = crypto.createPrivateKey(cleanPem(pem)); keyId = String(keyId || '').trim();
    const once = (method, path, body) => { const ts = String(Date.now()), msg = Buffer.from(ts + method + prefix + path.split('?')[0]);
      const sig = (key.asymmetricKeyType === 'ed25519' ? crypto.sign(null, msg, key) : crypto.sign('sha256', msg, { key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST })).toString('base64');
      return req(base + prefix + path, { method, body, headers: { 'KALSHI-ACCESS-KEY': keyId, 'KALSHI-ACCESS-TIMESTAMP': ts, 'KALSHI-ACCESS-SIGNATURE': sig } }); };
    const call = async (method, path, body, tries = 0) => { try { return await once(method, path, body); } catch (e) { if (/-> 429/.test(e.message) && tries < 3 && method === 'GET') { await pause(800 * (tries + 1)); return call(method, path, body, tries + 1); } throw e; } };
    return { call };
  }
  const hide = e => String(e && e.message || e).replace(/KALSHI-ACCESS-[A-Z-]+[^,}]*/g, '').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{4,}/gi, '[key id]').slice(0, 200);
  async function kBalance(K) { const b = await K.call('GET', '/portfolio/balance'); const shards = {}; for (const x of b.balance_breakdown || []) shards[x.exchange_index] = Number(x.balance) || 0; return { cash: d(b, 'balance'), shards }; }

  function pmFor(u, creds) {
    return polyus.create({ req, log: (...a) => ulog(u, ...a), say: t => send(u.id, t), cfg: () => ({ ...cfg(), LATE_MIN: uMin(u), LATE_MAXN: uMaxN(u), LATE_AT: u.at ? Math.round(uMin(u) * 100) : 0 }), money, env: { POLY_US_KEY_ID: creds.pid, POLY_US_SECRET: creds.psec, BOT_TEST: test ? '1' : '' }, now, blocked: () => blocked() || (S.off ? 'users are switched off' : u.paused ? 'paused' : u.status !== 'active' ? 'not active' : null) });
  }
  function unlock(u) { // decrypt this user's keys into memory
    delete live[u.id]; if (!u.enc) return null;
    let c; try { c = dec(u.enc); } catch (e) { ulog(u, 'keys could not be decrypted — user must relink'); u.relink = 1; return null; }
    const L = live[u.id] = {};
    if (c.kid && c.pem) { try { L.k = kclient(c.kid, c.pem); } catch (e) { ulog(u, 'Kalshi key unusable'); } }
    if (c.pid && c.psec) { L.pm = pmFor(u, c); if (u.P) L.pm.load(u.P); }
    return L;
  }

  // ---------- store ----------
  const blob = () => Object.fromEntries(Object.entries(U).map(([id, u]) => [id, { ...u, P: live[id] && live[id].pm ? live[id].pm.blob() : u.P }]));
  async function save(force = false) { if (!S.ready || (!S.dirty && !force) || blocked()) return; /* a copy standing down never overwrites the newer copy's users */ S.dirty = false; S.savedAt = now(); try { await dbPut('users', { at: now(), off: S.off, u: blob() }); } catch (e) { S.dirty = true; log('USERS save failed', e.message); } }
  function loadFrom(x) { if (x && x.u) { for (const [id, u] of Object.entries(x.u)) { U[id] = u; if (u.status === 'active') unlock(u); } S.off = !!x.off; } S.ready = true; }
  async function saveWait() { if (blocked()) return; try { await dbPut('users_wait', { at: now(), w: S.wait }); } catch (e) { log('USERS waiting list save failed', e.message); } }
  async function load(hand) { if (S.ready) return; try { const x = hand || await dbGet('users'); loadFrom(x);
    try { const w = await dbGet('users_wait'); if (w && w.w) S.wait = { ...w.w, ...S.wait }; } catch (e) { log('USERS waiting list load failed', e.message); } log('USERS loaded', Object.keys(U).length, 'users,', Object.values(U).filter(u => u.status === 'active').length, 'active', '| sizes', Object.values(U).filter(u => u.status === 'active').map(u => `${uMaxN(u)}/${uCap(u)}`).join(' ')); } catch (e) { log('USERS load failed', e.message, '— retry in 1 min'); setTimeout(load, test ? 200 : 60e3); } }
  const dirty = () => { S.dirty = true; };

  // ---------- signup link ----------
  function newLink(u) { const tok = crypto.randomBytes(24).toString('base64url'); u.tok = { h: sha(tok), exp: now() + 30 * 60e3, tries: 0 }; dirty(); return `${publicUrl}/join/${tok}`; }
  const byTok = tok => Object.values(U).find(u => u.tok && u.tok.h === sha(tok) && u.tok.exp > now() && u.status !== 'removed');
  const page = (title, body) => `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:24px auto;padding:0 16px;color:#222}label{display:block;margin:14px 0 4px;font-weight:600}input,textarea{width:100%;box-sizing:border-box;padding:8px;font:14px monospace;border:1px solid #bbb;border-radius:6px}textarea{height:140px}button{margin-top:18px;padding:12px 18px;font-size:16px;border:0;border-radius:6px;background:#1a5;color:#fff;width:100%}.n{background:#fff6e0;border:1px solid #e8c873;padding:10px 12px;border-radius:6px;font-size:14px}h2{font-size:17px;margin-top:26px}</style></head><body><h1 style="font-size:22px">${esc(title)}</h1>${body}</body></html>`;
  function form(u) {
    return page('Link your accounts', `<p>Hi ${esc(u.name || '')}. Paste your own API keys below. They go straight to the bot, encrypted — not through Telegram. This link works once and expires in 30 minutes.</p>
<div class="n"><b>Real money.</b> The bot places real bets in <i>your</i> account: ${u.at ? 'in each 15-minute crypto market it buys the favorite as soon as it\'s priced' : 'at 12½ minutes into each 15-minute crypto market it buys the favorite if it\'s priced'} ${Math.round(uMin(u) * 100)}–${Math.round((cfg().LATE_MAX || 0.99) * 100)}¢ (${cts(uMaxN(u))} per bet; only you can change that, with /contracts), keeps open bets under 60% of your money, and stops for the day after losing ${Math.round(uStop(u) * 100)}% of the day's starting money. Most bets win a few cents; a loss costs about a dollar. The strategy is <b>not proven profitable</b> — you can lose money. Not financial advice. You can pause in Telegram any time, or delete the key in your exchange account to cut access instantly.</div>
<form method="post" autocomplete="off">
<h2>Kalshi</h2><p style="font-size:14px">Kalshi → Account &amp; security → API keys → Create key. Copy the Key ID and the private key (the whole block, including the BEGIN/END lines).</p>
<label>Kalshi Key ID</label><input name="kid" spellcheck="false">
<label>Kalshi private key</label><textarea name="pem" spellcheck="false"></textarea>
<h2>Polymarket US (optional)</h2><p style="font-size:14px">polymarket.us → Developer → create a key. Leave blank if you don't have an account.</p>
<label>Polymarket Key ID</label><input name="pid" spellcheck="false">
<label>Polymarket secret key</label><input name="psec" spellcheck="false" type="password">
<button type="submit">Check and link</button></form>`);
  }
  async function web(rq, rs) { // GET/POST /join/<token> — returns true when handled
    const m = String(rq.url || '').match(/^\/join\/([A-Za-z0-9_-]{20,64})$/); if (!m) return false;
    const hdr = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff', 'Strict-Transport-Security': 'max-age=31536000' };
    const out = (code, html) => { rs.writeHead(code, hdr); rs.end(html); };
    const u = S.ready && byTok(m[1]);
    if (!u) { out(404, page('Link expired', '<p>This link is no longer valid. Send /link to the bot in Telegram for a new one.</p>')); return true; }
    if (rq.method === 'GET') { out(200, form(u)); return true; }
    if (rq.method !== 'POST') { out(405, page('Not allowed', '')); return true; }
    const body = await new Promise(res => { let b = '', big = false; rq.on('data', c => { if (big) return; b += c; if (b.length > 20000) { big = true; b = ''; res(null); } }); rq.on('end', () => res(big ? null : b)); rq.on('error', () => res('')); rq.on('close', () => res(big ? null : b)); });
    if (body === null) { out(413, page('Too large', '<p>That was too much text. Paste only the keys.</p>')); return true; } // v43.18: an oversized post is answered, not left hanging
    const f = Object.fromEntries(new URLSearchParams(body)), kid = String(f.kid || '').trim(), pem = String(f.pem || '').trim(), pid = String(f.pid || '').replace(/\s+/g, ''), psec = String(f.psec || '').replace(/\s+/g, '');
    dirty(); if (++u.tok.tries > 5) { delete u.tok; dirty(); out(429, page('Too many tries', '<p>Send /link in Telegram for a new link.</p>')); return true; }
    const bad = msg => out(400, page('Not linked yet', `<p>${esc(msg)}</p><p><a href="">Try again</a></p>`));
    if (!(kid && pem) && !(pid && psec)) { bad('Enter your Kalshi key, your Polymarket key, or both.'); return true; }
    const creds = {}, got = [];
    if (kid || pem) {
      if (!(kid && pem)) { bad('For Kalshi, both the Key ID and the private key are needed.'); return true; }
      try { const b = await kBalance(kclient(kid, pem)); creds.kid = kid; creds.pem = pem; got.push(`Kalshi (cash ${money(b.cash)})`); }
      catch (e) { ulog(u, 'Kalshi key check failed', hide(e)); bad(/-> 401|-> 403/.test(e.message) ? 'Kalshi did not accept that key. Check the Key ID and the full private key.' : /DECODER|PEM|asn1|key/i.test(e.message) ? 'That private key could not be read. Paste the whole block, including the BEGIN and END lines.' : 'Could not reach Kalshi to check the key. Try again in a minute.'); return true; }
    }
    if (pid || psec) {
      if (!(pid && psec)) { bad('For Polymarket, both the Key ID and the secret are needed.'); return true; }
      const t = polyus.create({ req, log: () => {}, env: { POLY_US_KEY_ID: pid, POLY_US_SECRET: psec } });
      let c = null; try { c = t.hasKeys() ? await t.balance() : null; } catch (e) { ulog(u, 'Polymarket key check failed', hide(e)); }
      if (!c) { bad('Polymarket did not accept that key. Check the Key ID and the secret.'); return true; }
      creds.pid = pid; creds.psec = psec; got.push(`Polymarket (cash ${money(c.cur)})`);
    }
    const old = (() => { try { return u.enc ? dec(u.enc) : {}; } catch (e) { return {}; } })();
    u.enc = enc({ ...old, ...creds }); u.has = { k: !!(creds.kid || old.kid), p: !!(creds.pid || old.pid) }; delete u.tok; delete u.relink;
    const first = u.status !== 'active'; u.status = 'active'; u.linkedAt = now(); if (!u.since) u.since = u.linkedAt; if (first) u.paused = false;
    unlock(u); dirty(); await save(true);
    ulog(u, 'linked', got.map(x => x.split(' (')[0]).join(' + '));
    out(200, page('Linked ✅', `<p>Linked: ${esc(got.join(', '))}. You can close this page.</p><p>The bot starts with the next 15-minute window and reports every buy and result in Telegram. Send /status there any time, or /pause to stop.</p>`));
    await send(u.id, `✅ Linked: ${got.join(', ')}.\nThe bot trades for you from the next 15-minute window. You'll get every buy and result here.\n/menu – buttons for everything\n/status – your results · /pause – stop · /resume – start again`);
    await say(`👤 ${u.name || u.id} linked ${got.map(x => x.split(' (')[0]).join(' + ')} and is now active.`, { reply_markup: { inline_keyboard: userKb(u.id) } });
    return true;
  }

  // ---------- Kalshi trading for users ----------
  function kRoll(u, cash) { const K = u.K = u.K || { pos: [], all: rec(), hi: rec(), lo: rec() }; const k = ctDay(now()); if (!K.day || K.day.k !== k) K.day = { k, ...rec(), start: cash || 0, stopped: false }; if (!K.day.start && cash) K.day.start = cash; return K; }
  async function kBuy(u, sig) {
    const L = live[u.id], K = kRoll(u); if (!L || !L.k) return;
    if (K.pos.some(p => p.ev === sig.ev)) return;
    if (K.day.stopped) { ulog(u, 'skip', sig.ticker, 'day stop'); return; }
    const C = cfg(), lim = Math.max(sig.px, Math.min(C.LATE_MAX, r2(sig.px + (C.LATE_GRACE || 0.01))));
    const mk = (await L.k.call('GET', `/markets/${sig.ticker}`)).market || {}; const idx = Number.isInteger(mk.exchange_index) ? mk.exchange_index : 0;
    const b = await kBalance(L.k); kRoll(u, b.cash);
    const open = K.pos.reduce((a, p) => a + p.cost, 0), money0 = b.cash + open;
    let count = sig.px < 0.95 && !u.at ? 1 : uMaxN(u); // the size they picked; the 60% room check below can only make it smaller
    const room = Math.min((C.MAX_OPEN_PCT || 0.6) * money0 - open, b.cash - 0.05); // 5¢ spare: live 12/11 3:42 PM Kalshi refused a buy that fit to the cent (insufficient_balance)
    while (count > 0 && count * lim + feeTotal(count, lim) > room) count--;
    if (count < 1) { ulog(u, 'skip', sig.ticker, 'no room', r2(room), 'cash', b.cash); return; }
    const need = count * lim + feeTotal(count, lim) + 0.02;
    // Kalshi keeps cash per exchange section (shard) and an order spends only its market's section. The per-section balance is read
    // directly (?exchange_index=) — the breakdown is a snapshot that lags transfers (Kalshi docs). Live 12/11 4:42–5:42 PM: buys refused.
    const shardCash = async () => { await pause(1100); return d(await L.k.call('GET', `/portfolio/balance?exchange_index=${idx}`), 'balance'); }; // balance reads: 1 per second on basic accounts
    let have = await shardCash();
    if (have < need) {
      const [src, sc] = Object.entries(b.shards).filter(([k]) => Number(k) !== idx).sort((x, y) => y[1] - x[1])[0] || [];
      let amt = r2(need - have + 0.05); if (sc > amt) amt = r2(Math.min(sc, Math.max(amt, 3 * need))); // enough for a few buys: one transfer per window, not one per coin
      if (src === undefined || !(sc >= amt)) { ulog(u, 'skip', sig.ticker, 'not enough cash in that exchange section', r2(have), 'need', r2(need)); return; }
      try { await L.k.call('POST', '/portfolio/intra_exchange_instance_transfer', { source: 'event_contract', destination: 'event_contract', amount: Math.round(amt * 10000), source_exchange_shard: Number(src), destination_exchange_shard: idx, client_transfer_id: crypto.randomUUID() }); }
      catch (e) { ulog(u, 'skip', sig.ticker, 'shard transfer refused', hide(e)); if (/scope|forbidden|-> 403/.test(e.message) && !u.warnScope) { u.warnScope = 1; dirty(); await send(u.id, '⚠️ Some buys are skipped: your Kalshi key isn\'t allowed to move cash between Kalshi\'s exchange sections. In Kalshi, create a key with transfer permission (or full access) and send /link to replace it.'); } return; }
      for (let i = 0; i < 4 && have < need; i++) have = await shardCash(); // a transfer takes a moment to land
      ulog(u, 'moved', money(amt), 'to shard', idx, 'now', r2(have));
      if (have < need) { ulog(u, 'skip', sig.ticker, 'transfer not landed yet'); return; }
    }
    const why = blocked() || (S.off ? 'users off' : u.paused ? 'paused' : null); if (why) return;
    // Re-read the book right before the order, as the owner's buy does: a buy limit has no floor, and a user's order goes out seconds after
    // the signal (queue + cash reads). Live 12/12 7:27 AM CT: owner skipped XRP when it fell to 88¢; both users filled at 87–88¢ (floor 90¢).
    // v43.35: from the order book, like the owner's re-check. The market page lags it: live 12/26 11:57 PM it still said 86–94.6¢ for four coins the
    // owner was filled on at 95.8–97¢ in the same seconds, so the users skipped them (and an old high price could just as well let a bad buy through).
    let ask = NaN; { let ob = null; try { ob = (await L.k.call('GET', `/markets/${sig.ticker}/orderbook?depth=20`)).orderbook_fp || null; } catch (e) { ulog(u, 'book read failed', sig.ticker, hide(e)); }
      if (ob) { const opp = (ob[sig.side === 'yes' ? 'no_dollars' : 'yes_dollars'] || []).filter(x => Number(x[1]) > 0).map(x => Number(x[0])).filter(x => x > 0); ask = opp.length ? Math.round((1 - Math.max(...opp)) * 1e4) / 1e4 : 0; } // 0 = nobody selling → skipped below
      else { const mq = (await L.k.call('GET', `/markets/${sig.ticker}`)).market || {}; ask = d(mq, sig.side === 'yes' ? 'yes_ask' : 'no_ask'); } }
    if (ask === ask) {
      if (!(ask > 0) || ask < uMin(u) || ask > C.LATE_MAX) { ulog(u, 'skip', sig.ticker, sig.side, 'ask now', ask, 'outside', uMin(u), '–', C.LATE_MAX); return; }
      if (ask < 0.95 && count > 1 && !u.at) count = 1;
    }
    const body = { ticker: sig.ticker, side: sig.side === 'yes' ? 'bid' : 'ask', count: count.toFixed(2), price: (sig.side === 'yes' ? lim : 1 - lim).toFixed(4), time_in_force: 'immediate_or_cancel', self_trade_prevention_type: 'taker_at_cross', client_order_id: 'kusr-' + crypto.randomUUID(), exchange_index: idx };
    const t0 = Math.floor(now() / 1000) - 2; let r;
    try { r = await L.k.call('POST', '/portfolio/events/orders', body); }
    catch (e) {
      if (/-> 4\d\d/.test(e.message) && !/-> 408/.test(e.message)) { ulog(u, 'order refused', sig.ticker, hide(e), '| section', idx, 'had', r2(have), 'need', r2(need)); return; }
      ulog(u, 'order outcome unknown', sig.ticker, hide(e)); await pause(3000); // a timeout may still have filled: read the fills
      let fs = []; try { fs = ((await L.k.call('GET', `/portfolio/fills?ticker=${sig.ticker}&min_ts=${t0}`)).fills || []).filter(f => (f.ticker || f.market_ticker) === sig.ticker); } catch (e2) { return; }
      const n = fs.reduce((a, f) => a + cnt(f), 0); if (!(n > 0)) return;
      const px = fs.reduce((a, f) => a + cnt(f) * Number(sig.side === 'yes' ? f.yes_price_dollars : f.no_price_dollars), 0) / n;
      r = { fill_count: n, average_fill_price: sig.side === 'yes' ? px : 1 - px };
    }
    const filled = Number(r.fill_count) || 0; if (!(filled > 0)) { ulog(u, 'not filled', sig.ticker, sig.side, 'limit', lim); return; }
    const avgY = Number(r.average_fill_price), px = avgY === avgY ? (sig.side === 'yes' ? avgY : 1 - avgY) : lim;
    const fees = Number(r.average_fee_paid) === Number(r.average_fee_paid) ? Number(r.average_fee_paid) * filled : feeTotal(filled, px);
    const p = { t: sig.ticker, ev: sig.ev, side: sig.side, px, n: filled, cost: r2(filled * px + fees), c: sig.c, ...(sig.early ? { e: u.at } : {}) };
    K.pos.push(p); dirty(); ulog(u, 'BUY', sig.ticker, sig.side, filled, px, p.cost);
    return p;
  }
  let q = Promise.resolve();
  const signal = sig => (S.lastSig = now(), q = q.then(() => signal1(sig)).catch(e => log('USERS signal failed', e.message))); // one at a time: each buy sees the previous one's open bets
  const idle = () => q;
  async function signal1(sig) { // the owner's 15-min decision: { ticker, ev, side, px, c }
    if (!S.ready || S.off || blocked()) return;
    const C = cfg(); if (!(sig.px <= C.LATE_MAX)) return; // each person's own lowest price is checked below
    for (const u of Object.values(U)) {
      if (u.status !== 'active' || u.paused || !live[u.id] || !live[u.id].k) continue;
      if (sig.px < uMin(u)) { ulog(u, 'skip', sig.ticker, 'under their floor', sig.px); continue; }
      try { const p = await kBuy(u, sig); if (p) (u.buf = u.buf || []).push(p); } catch (e) { ulog(u, 'buy failed', sig.ticker, hide(e)); }
    }
  }
  // early entry: people who picked "get in at N%" — asked for every open market on every 10-second scan (server.js earlyEntry)
  const eTry = new Map(), eKey = (u, ev) => u.id + '|' + ev;
  const eWant = (u, ev) => u.at && u.status === 'active' && !u.paused && live[u.id] && live[u.id].k && !(u.K && u.K.pos.some(p => p.ev === ev)) && !(u.K && u.K.day && u.K.day.stopped && u.K.day.k === ctDay(now())) && (eTry.get(eKey(u, ev)) || 0) < 3;
  const earlyMin = ev => { if (!S.ready || S.off || blocked()) return null; const xs = Object.values(U).filter(u => eWant(u, ev)).map(uMin); return xs.length ? Math.min(...xs) : null; };
  function early(sig) { // { ticker, ev, side, px, c } → buys for the people whose own setting is reached, nobody else
    if (!(sig.px <= cfg().LATE_MAX) || !S.ready || S.off || blocked()) return;
    const us = Object.values(U).filter(u => eWant(u, sig.ev) && sig.px >= uMin(u) && !S.eq.has(eKey(u, sig.ev))); if (!us.length) return;
    if (eTry.size > 2000) for (const k of [...eTry.keys()].slice(0, 1000)) eTry.delete(k);
    S.lastSig = now();
    for (const u of us) { const k = eKey(u, sig.ev); S.eq.add(k); eTry.set(k, (eTry.get(k) || 0) + 1);
      q = q.then(async () => { try { if (u.at && !u.paused && u.status === 'active') { const p = await kBuy(u, { ...sig, early: 1 }); if (p) (u.buf = u.buf || []).push(p); } } catch (e) { ulog(u, 'early buy failed', sig.ticker, hide(e)); } finally { S.eq.delete(k); S.lastSig = now(); } }); }
  }
  async function flush() { // one buy message per user per window (after the window's signals have settled)
    if (now() - (S.lastSig || 0) < (test ? 0 : 8000)) return;
    if (Object.values(U).some(u => (u.buf || []).some(p => p.e))) await save(true); // early bets stay open for minutes: saved at once, so a crash can't buy them twice
    for (const u of Object.values(U)) { const b = u.buf; if (!b || !b.length) continue; u.buf = [];
      await send(u.id, `🟢 BOUGHT (${b.every(p => p.e) ? `your ${b[0].e}% setting` : '12½-minute rule'})\n${b.map(p => `${p.side === 'yes' ? '⬆️' : '⬇️'} ${label(p.t).replace(/ ≥ \$[\d,.]+/, '')} · ${p.n} ${p.side.toUpperCase()} @ ${cents(p.px)} = ${money(p.cost)} · win +${money(p.n - p.cost)}`).join('\n')}`); }
  }
  // v43.24 (Brad 12/14 12:38 PM CT: "the users shall have a message that let them know their all time account funds, positive or negative
  // and must be true, that shall be the same as mine"): realized profit straight from THEIR Kalshi settlements since they joined — payouts
  // minus what the positions cost minus fees, the same formula as the owner's 'all-time' (winning contracts pay $1 if Kalshi's revenue is blank)
  async function kAllTime(u, fresh = false) {
    const L = live[u.id]; if (!L || !L.k) return null;
    const A = u.KA = u.KA || {}; if (!fresh && A.at && now() - A.at < 4 * 60e3) return A;
    const since = Math.floor((u.since || u.linkedAt || 0) / 1000); let cursor = '', tot = 0, n = 0, pages = 0; const seen = new Set();
    do { const r = await L.k.call('GET', `/portfolio/settlements?limit=200&min_ts=${since}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      for (const x of r.settlements || []) { const res = String(x.market_result || x.result || '').toLowerCase(); let rev = d(x, 'revenue'); const win = res === 'yes' ? cnt(x, 'yes_count') : res === 'no' ? cnt(x, 'no_count') : 0;
        if (!(rev > 0) && win > 0) rev = win; if (!(rev === rev)) rev = 0; seen.add(x.ticker || x.market_ticker); tot += rev - (d(x, 'yes_total_cost') || 0) - (d(x, 'no_total_cost') || 0) - (d(x, 'fee_cost') || 0); n++; }
      cursor = r.cursor || ''; } while (cursor && ++pages < 50);
    A.v = r2(tot); A.n = n; A.at = now(); dirty(); return { ...A, seen };
  }
  const sinceTxt = u => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'numeric', day: 'numeric' }).format(new Date(u.since || u.linkedAt || now()));
  async function allTimeLine(u, out = []) { let A = null; try { A = await kAllTime(u, true); } catch (e) { ulog(u, 'all-time read failed', hide(e)); }
    if (!A) return `all ${u.K.all.n} bets ${sgn(u.K.all.sum)}`;
    const late = A.seen ? out.filter(x => !A.seen.has(x.t)).reduce((a, x) => a + x.pl, 0) : 0; // just settled, not on Kalshi's settlement list yet
    return `all-time ${sgn(r2(A.v + late))} (your Kalshi account since ${sinceTxt(u)})`; }
  async function kSettle(u) {
    const L = live[u.id], K = u.K; if (!L || !L.k || !K || !K.pos.length) return;
    const out = [];
    for (const p of K.pos.filter(x => now() > x.c + 60e3)) {
      let m; try { m = (await L.k.call('GET', `/markets/${p.t}`)).market || {}; } catch (e) { continue; }
      const res = String(m.result || '').toLowerCase(); if (res !== 'yes' && res !== 'no') { if (now() > p.c + 6 * 3600e3) { K.pos = K.pos.filter(x => x !== p); ulog(u, 'gave up settling', p.t); } continue; }
      const won = res === p.side, pl = r2((won ? p.n : 0) - p.cost);
      K.pos = K.pos.filter(x => x !== p); kRoll(u);
      for (const R of [K.all, K.day, p.px >= 0.95 ? K.hi : K.lo]) { R.n++; if (won) R.w++; R.sum = r2(R.sum + pl); R.cost = r2(R.cost + p.cost); }
      out.push({ ...p, won, pl });
    }
    if (!out.length) return; dirty();
    const D = K.day;
    let stop = ''; if (!D.stopped && D.start > 0 && (D.sum - (D.off || 0)) <= -uStop(u) * D.start) { D.stopped = true; stop = `\n🛑 Day stop: down ${money(-D.sum)} today (${Math.round(uStop(u) * 100)}% of the day's start). No more buys until midnight CT.`; }
    await send(u.id, `🧾 RESULTS\n${out.map(x => `${x.won ? '✅' : '❌'} ${label(x.t).replace(/ ≥ \$[\d,.]+/, '')} ${x.side.toUpperCase()} @ ${cents(x.px)} ${sgn(x.pl)}`).join('\n')}\n📊 Account today ${D.w}W·${D.n - D.w}L ${sgn(D.sum)} · ${await allTimeLine(u, out)}${stop}`);
    ulog(u, 'RESULTS', out.length, 'today', D.n, D.sum);
  }
  let busy = false;
  async function tick() { // every 10 s: Polymarket per user, Kalshi settlements, save
    if (busy || !S.ready) return; busy = true;
    try {
      for (const u of Object.values(U)) { if (u.status !== 'active') continue; const L = live[u.id]; if (!L) continue;
        if (L.pm && !u.paused && !S.off) { try { await L.pm.tick(); } catch (e) { ulog(u, 'Polymarket failed', hide(e)); } }
        else if (L.pm) { try { await L.pm.settle(); } catch (e) { /* retried next tick */ } }
        try { await kSettle(u); } catch (e) { ulog(u, 'settle failed', hide(e)); }
        const l15 = 900 - Math.floor(now() / 1000) % 900; // one-time all-time notice (v43.24), never during the buying seconds
        if (!u.atNote && L.k && !(l15 <= 220 && l15 >= 90)) { try { const A = await kAllTime(u, true); u.atNote = 1; dirty();
          await send(u.id, `📊 YOUR ACCOUNT ALL-TIME\nYour Kalshi account since you joined (${sinceTxt(u)}): ${sgn(A.v)} over ${A.n} settled bet${A.n === 1 ? '' : 's'} — real profit/loss, straight from Kalshi's records (payouts minus cost and fees).\nFrom now on every 🧾 RESULTS message ends with your all-time, the same as the owner's.`); ulog(u, 'ALLTIME note', A.n, A.v); } catch (e) { ulog(u, 'all-time read failed', hide(e)); } } }
      for (const [id, L] of Object.entries(live)) if (L.pm) { const j = JSON.stringify(L.pm.blob()); if (j !== L.pj) { if (L.pj !== undefined) dirty(); L.pj = j; } } // Polymarket state changes inside the module
      if (S.dirty && now() - S.savedAt > (test ? 0 : 15 * 60e3) && dbOpen()) await save(); // Neon free plan: few writes (restarts hand users over directly)
    } finally { busy = false; }
  }

  // ---------- Telegram ----------
  const HELP = 'Commands\n/status – your money and results\n/menu – buttons for everything\n/entry – when the bot gets in, 30–99% (yours only)\n/contracts – contracts per bet (yours only)\n/pause – stop buying\n/resume – start again\n/link – link or update your Kalshi / Polymarket keys\n/help – this list';
  async function status(u) {
    const L = live[u.id] || {}, K = u.K || { all: rec(), pos: [] }, D = K.day && K.day.k === ctDay(now()) ? K.day : rec(), lines = [`📊 Your bot — ${u.paused ? '⏸ PAUSED' : S.off ? '⏸ off (owner)' : '▶️ running'}\n⚙️ ${uDesc(u)}`];
    if (L.k) { let c = '…'; try { c = money((await kBalance(L.k)).cash); } catch (e) { c = 'can\'t reach Kalshi'; }
      lines.push(`\nKALSHI · cash ${c}${K.pos.length ? ` · ${K.pos.length} open` : ''}\n📅 Today ${D.n} · ${D.w}W·${D.n - D.w}L · ${sgn(D.sum)}${K.day && K.day.stopped && K.day.k === ctDay(now()) ? ' · 🛑 day stop' : ''}\n📈 All ${K.all.n} · ${K.all.w}W·${K.all.n - K.all.w}L · ${sgn(K.all.sum)}`); }
    else if (!(u.has && u.has.k)) lines.push('\nKalshi: not linked (/link)');
    if (L.pm) { try { await L.pm.balance(); } catch (e) { /* shown as … */ } lines.push('\n' + L.pm.lines().replace(/ \(ON[^)]*\)| \(OFF[^)]*\)/, '').replace('POLYMARKET REAL', 'POLYMARKET')); }
    if (u.relink) lines.push('\n⚠️ Your keys need to be linked again: /link');
    return send(u.id, lines.join('\n'), { reply_markup: { inline_keyboard: [[{ text: '🎛 Menu', callback_data: 'um|menu' }, { text: '🎯 When to get in', callback_data: 'ue|show' }, { text: '📏 Contracts', callback_data: 'us|show' }]] } });
  }
  async function setSize(u, o) { // a user's own contract size — touches only this user
    const why = !S.ready || blocked() ? 'The bot is restarting. Try again in a minute.' : u.status !== 'active' ? 'Connect your account first: /link' : null; if (why) return { text: why, kb: [] };
    let cash = null; const L = live[u.id]; if (o.want && L && L.k) { try { cash = (await kBalance(L.k)).cash; } catch (e) { /* shown without the cash line */ } }
    const cur = uMaxN(u), r = sizeScreen({ cur, cap: uCap(u), cash, money, pre: 'us', at: u.at ? Math.round(uMin(u) * 100) : 0, ...o });
    if (r.set) { u.size = r.set; dirty(); await save(true); ulog(u, 'size', cur, '->', r.set); await say(`📏 ${u.name || u.id} set their own size: ${cur} → ${cts(r.set)} per bet.`); }
    return r;
  }
  async function setEntry(u, o) { // a user's own entry setting — touches only this user
    const why = !S.ready || blocked() ? 'The bot is restarting. Try again in a minute.' : u.status !== 'active' ? 'Connect your account first: /link' : null; if (why) return { text: why, kb: [] };
    const cur = u.at || 0, r = entryScreen({ cur, floor: Math.max(cfg().LATE_MIN || 0.9, uc(u).min || 0), min: Math.max(30, Math.round((uc(u).min || 0) * 100)), pre: 'ue', ...o });
    if (r.set !== undefined) { if (r.set) u.at = r.set; else delete u.at; dirty(); await save(true); ulog(u, 'entry', cur || 'normal', '->', r.set || 'normal'); await say(`🎯 ${u.name || u.id} set when their bot gets in: ${cur ? cur + '%' : 'normal'} → ${r.set ? r.set + '%' : 'normal'}. Only their account changes.`); }
    return r;
  }
  const uMenu = u => ({ text: `🎛 YOUR BOT — ${u.paused ? '⏸ PAUSED' : S.off ? '⏸ off (owner)' : '▶️ running'}\n🎯 Gets in at: ${u.at ? `${Math.round(uMin(u) * 100)}%` : `normal (12½ min, ${Math.round(uMin(u) * 100)}%+)`}\n📏 Contracts per bet: ${uMaxN(u)}\n${u.has && u.has.k ? '✅ Kalshi connected' : '➖ Kalshi not connected'} · ${u.has && u.has.p ? '✅ Polymarket connected' : '➖ Polymarket not connected'}\n\nThese settings are used on every account you connected, and only yours.`,
    kb: [[{ text: '📊 My results', callback_data: 'um|st' }, { text: '🔄 Refresh', callback_data: 'um|menu' }], [{ text: '🎯 When to get in', callback_data: 'ue|show' }, { text: '📏 Contracts', callback_data: 'us|show' }], [u.paused ? { text: '▶️ Resume', callback_data: 'um|res' } : { text: '⏸ Pause', callback_data: 'um|pau' }, { text: '🔗 Connect accounts', callback_data: 'um|link' }]] });
  async function userTap(q) { // a user's button: only in their own private chat, tapped by them, and only for their own account
    const id = String(q.message && q.message.chat && q.message.chat.id), u = U[id]; if (!u || u.status !== 'active' || !q.from || String(q.from.id) !== id) return false;
    const [pre, act, n, from] = String(q.data).split('|'); if (!['us', 'ue', 'um'].includes(pre)) return false;
    const o = act === 'q' ? { want: n } : act === 'y' ? { want: n, from, yes: true } : {}; let r;
    if (act === 'menu') r = uMenu(u);
    else if (pre === 'us') r = await setSize(u, o);
    else if (pre === 'ue') r = await setEntry(u, o);
    else if (act === 'st' || act === 'link') { await tg('answerCallbackQuery', { callback_query_id: q.id, text: '' }); await onMessage({ chat: { id: Number(id), type: 'private' }, from: q.from, text: act === 'st' ? '/status' : '/link' }); return true; }
    else if (act === 'pau' || act === 'res') { if (!S.ready || blocked()) r = { text: 'The bot is restarting. Try again in a minute.', kb: [] }; else { u.paused = act === 'pau'; dirty(); await save(true); r = uMenu(u); r.set = 1; } }
    else return false;
    await tg('answerCallbackQuery', { callback_query_id: q.id, text: r.set !== undefined ? 'Saved' : '' }); await tg('editMessageText', { chat_id: id, message_id: q.message.message_id, text: r.text, reply_markup: { inline_keyboard: r.kb } }); return true;
  }
  async function onMessage(msg) { // any private message from someone who isn't the owner — returns true when handled
    const id = String(msg.chat.id), t = String(msg.text || '').trim().toLowerCase(), u = U[id];
    if (msg.chat.type !== 'private') return true; // groups: ignore
    if (!S.ready && stored()) { await send(id, 'The bot is restarting. Saved accounts come back by themselves. Try again in a few minutes.'); return true; } // v43.42: users not loaded yet (database down at a restart) — they were told "This is a private bot" and filed as new requests
    if (!u || u.status === 'removed') {
      const name = [msg.from && msg.from.first_name, msg.from && msg.from.last_name].filter(Boolean).join(' ') || 'someone', un = msg.from && msg.from.username ? ' @' + msg.from.username : '';
      if (Object.keys(S.asked).length > 500) S.asked = {}; // v43.18: strangers' access requests can't grow memory without limit
      const W = S.wait[id];
      if (!(W && W.no) && (!S.asked[id] || now() - S.asked[id] > 3600e3)) { S.asked[id] = now(); // declined people never ring again; the others at most once an hour
        const ks = Object.keys(S.wait); if (!W && ks.length >= 100) delete S.wait[ks.sort((x, y) => S.wait[x].at - S.wait[y].at)[0]];
        S.wait[id] = { name: (name + un).slice(0, 60), first: name.split(' ')[0].slice(0, 40), at: now() }; await saveWait();
        await say(`👤 Access request: ${name}${un} (id ${id})\nTap Approve to let them in. They then get their private link to connect their own account.\n(or type /adduser ${id} ${name.split(' ')[0]})`, { reply_markup: { inline_keyboard: askKb(id) } }); }
      await send(id, 'This is a private bot. Your request was sent to the owner — you\'ll get a message here once you\'re added.'); return true;
    }
    if (u.status === 'pending' || u.relink || t.startsWith('/link')) { if (!S.ready) return send(id, 'Starting up — try again in a minute.'), true;
      await send(id, `🔐 Your private link to connect your accounts (works once, expires in 30 minutes):\n${newLink(u)}\n\nYour keys go straight to the bot, encrypted — never paste them into Telegram.`); await save(true); return true; }
    if (t.startsWith('/pause')) { u.paused = true; dirty(); await save(true); await send(id, '⏸ Paused. No new buys; open bets still settle. /resume to start again.'); return true; }
    if (t.startsWith('/resume')) { u.paused = false; dirty(); await save(true); await send(id, '▶️ Running. The next buys come at the next 12½-minute mark.'); return true; }
    if (/^\/?menu$/.test(t)) { const r = uMenu(u); await send(id, r.text, { reply_markup: { inline_keyboard: r.kb } }); return true; }
    const e = entryAsk(t); if (e) { const r = await setEntry(u, e); await send(id, r.text, { reply_markup: { inline_keyboard: r.kb } }); return true; }
    const z = sizeAsk(t); if (z) { const r = await setSize(u, z); await send(id, r.text, { reply_markup: { inline_keyboard: r.kb } }); return true; }
    if (t.startsWith('/status') || t.startsWith('/start')) { await status(u); return true; }
    await send(id, HELP); return true;
  }
  // ---------- owner's buttons in Telegram (Brad 12/26 10:14 PM CT: "I need to be able to do it all from telegram easy") ----------
  // Every button does exactly what the typed command does (it goes through admin()); the server only passes on taps from the owner's own chat.
  const B = (text, ...p) => ({ text, callback_data: ['u', ...p].join('|') });
  const askKb = id => [[B('✅ Approve', 'add', id), B('🚫 Decline', 'no', id)], [B('👥 All users', 'list')]];
  const people = () => Object.values(U).filter(u => u.status !== 'removed');
  const waiting = () => Object.entries(S.wait).filter(([id, w]) => !w.no && !(U[id] && U[id].status !== 'removed')).sort((x, y) => y[1].at - x[1].at).slice(0, 8);
  const icon = u => u.status === 'active' ? (u.paused ? '⏸' : '🟢') : '⏳';
  function listKb() {
    const k = waiting().map(([id, w]) => [B(`✅ Approve ${w.first || id}`, 'add', id), B('🚫 Decline', 'no', id)]);
    for (const u of people()) k.push([B(`${icon(u)} ${u.name || u.id}`, 'm', u.id)]);
    k.push([B('➕ Invite someone', 'inv'), B('🔄 Refresh', 'list')]); if (people().length) k.push([S.off ? B('▶️ Resume all users', 'on') : B('⏸ Pause all users', 'off')]); return k;
  }
  function userKb(id) {
    const u = U[id]; if (!u || u.status === 'removed') return listKb(); const k = [];
    if (u.status === 'active') { const D = u.K && u.K.day; k.push([u.paused ? B('▶️ Resume', 'res', id) : B('⏸ Pause', 'pau', id), B('⚙️ Limits', 'lim', id)]); if (D && D.stopped && D.k === ctDay(now())) k.push([B('🔓 Lift day stop', 'stop', id)]); }
    k.push([B(u.status === 'active' ? '🔗 Send a new key link' : '🔗 Send signup link again', 'add', id)], [B('🗑 Remove', 'rmq', id), B('⬅️ All users', 'list')]); return k;
  }
  const limKb = id => [[B('Floor 95¢', 'set', id, 'floor', 95), B('97¢', 'set', id, 'floor', 97), B('98¢', 'set', id, 'floor', 98)], [B('Day stop 10%', 'set', id, 'stop', 10), B('25%', 'set', id, 'stop', 25), B('50%', 'set', id, 'stop', 50)], [B('Most contracts 1', 'set', id, 'max', 1), B('3', 'set', id, 'max', 3), B('5', 'set', id, 'max', 5), B('10', 'set', id, 'max', 10)], [B('↩️ Normal limits', 'set', id, 'reset'), B('⬅️ Back', 'm', id)]];
  function userText(u) { const K = u.K || { all: rec() }, D = K.day && K.day.k === ctDay(now()) ? K.day : rec(), P = live[u.id] && live[u.id].pm ? live[u.id].pm.state.all : null;
    return `${icon(u)} ${u.name || '—'} (${u.id}) · ${u.status}${u.has && u.has.k ? ' · Kalshi' : ''}${u.has && u.has.p ? ' · Poly' : ''}${u.status === 'pending' ? '\n   approved, but has not connected an account yet' : ''}\n   ${uDesc(u)}\n   Kalshi today ${D.w}W·${D.n - D.w}L ${sgn(D.sum)} · all ${K.all.n} ${sgn(K.all.sum)}${P ? ` · Poly all ${P.n} ${sgn(P.sum)}` : ''}`; }
  const keyboard = t => { const a = String(t || '').trim().split(/\s+/), c = a[0].replace(/@\w+$/, ''); return /^\/?users$|^\/users(on|off)$/.test(c) ? listKb() : /^\/(adduser|pauseuser|resumeuser|removeuser|resetstop|setuser)$/.test(c) ? userKb(a[1]) : null; }; // the buttons that go under a typed command's reply
  let botName = '';
  async function callback(data) { // one tap by the owner → { toast, text, kb }
    const [, act, id, k, v] = String(data).split('|'), u = U[id], run = c => admin(c.toLowerCase(), c);
    if (!S.ready) return { toast: 'Starting up — tap again in a minute' };
    if (blocked()) return { toast: 'The bot is restarting — tap again in a minute' }; // a copy standing down could not save the change
    const list = (toast, top) => ({ toast, text: (top ? top + '\n\n' : '') + listText(), kb: listKb() });
    const one = (toast, top) => U[id] && U[id].status !== 'removed' ? { toast, text: (top ? top + '\n\n' : '') + userText(U[id]), kb: userKb(id) } : list(toast, top);
    if (act === 'list') return list('Updated');
    if (act === 'on' || act === 'off') return list('Done', await run('/users' + act));
    if (act === 'inv') { if (!botName) { try { const me = await tg('getMe', {}); botName = (me && me.ok && me.result && me.result.username) || ''; } catch (e) { /* shown below */ } }
      return { toast: '', text: botName ? `➕ INVITE SOMEONE\nSend them this link:\nhttps://t.me/${botName}\n\n1. They open it and press Start.\n2. You get an Approve button here.\n3. They get a private link to connect their own account.` : '➕ INVITE SOMEONE\nHave them open this bot in Telegram and press Start. You then get an Approve button here.', kb: [[B('⬅️ All users', 'list')]] }; }
    if (!/^\d{4,15}$/.test(id || '')) return { toast: 'Unknown button' };
    if (act === 'add') { const w = S.wait[id]; if (!w && (!u || u.status === 'removed')) return list('No longer waiting'); return one('Done', await run(`/adduser ${id}${!(u && u.name) && w ? ' ' + w.first : ''}`)); }
    if (act === 'no') { if (u && u.status !== 'removed') return one('Already a user'); const w = S.wait[id] || { name: id, first: '', at: now() }; S.wait[id] = { ...w, no: 1 }; await saveWait(); return list('Declined', `🚫 ${w.name || id} declined. They won't ring you again.`); }
    if (!u || u.status === 'removed') return list('No longer a user');
    if (act === 'm') return one('');
    if (act === 'pau') return one('Paused', await run(`/pauseuser ${id}`));
    if (act === 'res') return one('Running', await run(`/resumeuser ${id}`));
    if (act === 'stop') return one('Lifted', await run(`/resetstop ${id}`));
    if (act === 'lim') return { toast: '', text: `⚙️ LIMITS\n${userText(u)}\n\nFloor = the lowest price the bot buys at. Day stop = the share of the day's money they can lose before it stops until midnight. Most contracts = the highest size they may pick; they pick the size themselves (now ${uMaxN(u)}, most ${uCap(u)}).`, kb: limKb(id) };
    if (act === 'set') { const top = await run(`/setuser ${id} ${k}${v ? ' ' + v : ''}`); return { toast: 'Saved', text: top, kb: limKb(id) }; }
    if (act === 'rmq') return { toast: '', text: `🗑 Remove ${u.name || id}?\nThe bot stops trading for them and deletes their keys. Open bets still settle in their own account.`, kb: [[B('🗑 Yes, remove', 'rm', id), B('⬅️ No, keep', 'm', id)]] };
    if (act === 'rm') return list('Removed', await run(`/removeuser ${id}`));
    return { toast: 'Unknown button' };
  }
  function listText() {
    const xs = people(), w = waiting();
    return `👥 USERS${S.off ? ' (⏸ all off)' : ''}\n${w.length ? `🔔 WAITING FOR YOU\n${w.map(([id, x]) => `• ${x.name} (${id}) · asked ${ctTime(x.at)} CT ${ctDay(x.at).slice(5).replace('-', '/')}`).join('\n')}\n\n` : ''}${xs.length ? xs.map(userText).join('\n') + '\n\nTap a name to manage them.' : S.ready ? 'No users yet. Tap Invite someone below.' : '⏳ Your users are still loading after a restart. Saved users come back by themselves; look again in a few minutes.'}`;
  }
  async function admin(t, raw) { // owner commands — returns a reply, or null when not a user command
    const a = String(raw || '').trim().split(/\s+/), cmd = t.split(/\s+/)[0].replace(/@\w+$/, '');
    if (cmd === '/adduser') {
      const id = a[1]; if (!/^-?\d{4,15}$/.test(id || '')) return 'Use: /adduser <telegram id> [name]  (the id is in the access request message)';
      if (!S.ready) return 'Starting up — try again in a minute.'; // before the saved users are loaded an addition would be lost
      if (Object.values(U).filter(x => x.status !== 'removed').length >= MAX_USERS && !U[id]) return `User limit (${MAX_USERS}) reached.`;
      const u = U[id] = { ...(U[id] || {}), id, name: a.slice(2).join(' ').slice(0, 40) || (U[id] && U[id].name) || '', status: U[id] && U[id].status === 'active' ? 'active' : 'pending', created: (U[id] && U[id].created) || now() };
      const r = await send(id, `👋 You've been added to the trading bot.\n🔐 Connect your own Kalshi (and Polymarket US, if you have it) here — works once, expires in 30 minutes:\n${newLink(u)}\n\nYour keys go straight to the bot, encrypted. Never paste keys into Telegram.\n${HELP}`);
      await save(true); if (S.wait[id]) { delete S.wait[id]; await saveWait(); }
      return r && r.ok ? `✅ ${u.name || id} added — signup link sent to them.` : `✅ ${u.name || id} added, but I couldn't message them yet: they must open the bot and press Start first. Then they'll get the link when they send /link.`;
    }
    if (cmd === '/removeuser' || cmd === '/pauseuser' || cmd === '/resumeuser') {
      const u = U[a[1]]; if (!u) return `No user ${a[1] || ''}. /users lists them.`;
      if (cmd === '/removeuser') { u.status = 'removed'; delete u.enc; delete u.tok; delete live[u.id]; u.has = {}; await save(true); await send(u.id, 'Your access to the bot has ended. Your keys were deleted from the bot — you can also delete them in your Kalshi/Polymarket account.'); return `🗑 ${u.name || u.id} removed; their keys were deleted.`; }
      u.paused = cmd === '/pauseuser'; await save(true); return `${u.paused ? '⏸' : '▶️'} ${u.name || u.id} ${u.paused ? 'paused' : 'resumed'}.`;
    }
    if (cmd === '/resetstop') { // owner: lift one user's day stop now; the stop counts again from here, from their current cash
      const u = U[a[1]]; if (!u || u.status !== 'active') return `No active user ${a[1] || ''}. /users lists them.`;
      const K = kRoll(u), L = live[u.id]; let cash = K.day.start; try { if (L && L.k) cash = (await kBalance(L.k)).cash; } catch (e) { /* keep the old start */ }
      K.day.stopped = false; K.day.off = K.day.sum; K.day.start = cash || K.day.start; dirty(); await save(true);
      await send(u.id, `▶️ The owner lifted your day stop. Buying resumes at the next 12½-minute mark (stop now at ${Math.round(uStop(u) * 100)}% of ${money(K.day.start)}).`);
      return `▶️ ${u.name || u.id}: day stop lifted — counts again from ${money(K.day.start)} (stops at −${money(uStop(u) * K.day.start)} more).`;
    }
    if (cmd === '/setuser') { // per-user limits, owner only: floor 90–99¢, most contracts they may pick 1–10, day stop 10–50%
      const u = U[a[1]]; if (!u || u.status === 'removed') return `No user ${a[1] || ''}. /users lists them.`;
      const k = String(a[2] || '').toLowerCase(), v = Number(a[3]); u.cfg = { ...(u.cfg || {}) };
      if (k === 'reset') u.cfg = {};
      else if (k === 'floor' && v >= 90 && v <= 99) u.cfg.min = v / 100;
      else if (k === 'max' && Number.isInteger(v) && v >= 1 && v <= 10) u.cfg.maxn = v;
      else if (k === 'stop' && v >= 10 && v <= 50) u.cfg.stop = v / 100;
      else return 'Use: /setuser <id> floor 90–99 · /setuser <id> max 1–10 (most contracts they may pick) · /setuser <id> stop 10–50 (% of the day\'s start) · /setuser <id> reset';
      dirty(); await save(true); await send(u.id, `⚙️ Your bot's limits were updated by the owner: ${uDesc(u)}.`);
      return `⚙️ ${u.name || u.id}: ${uDesc(u)}`;
    }
    if (cmd === '/usersoff' || cmd === '/userson') { S.off = cmd === '/usersoff'; dirty(); await save(true); return S.off ? '⏸ All users paused (your own trading is unchanged). /userson to resume.' : '▶️ Users trading again.'; }
    if (cmd === '/users' || /^users$/.test(cmd) && a.length === 1) return listText();
    return null;
  }
  const userCommands = [{ command: 'menu', description: 'Buttons for everything' }, { command: 'status', description: 'Your money and results' }, { command: 'entry', description: 'When the bot gets in, 30–99% (yours only)' }, { command: 'contracts', description: 'Contracts per bet (your account only)' }, { command: 'pause', description: 'Stop buying' }, { command: 'resume', description: 'Start again' }, { command: 'link', description: 'Link your Kalshi / Polymarket keys' }, { command: 'help', description: 'Commands' }];

  return { U, S, load, save, web, signal, idle, flush, tick, onMessage, userTap, early, earlyMin, admin, callback, keyboard, userCommands, enc, dec, newLink, kBuy, kSettle, handBlob: () => ({ at: now(), off: S.off, u: blob() }) };
}

module.exports = { create, cleanPem, sizeAsk, sizeScreen, entryAsk, entryScreen };
