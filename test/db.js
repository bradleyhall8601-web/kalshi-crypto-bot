// Neon history store (Brad 11/28 2:41 PM: "Yes neon"): history the pinned message has no room for goes to the database; settings and live records never leave the pinned message.
process.env.BOT_TEST = '1';
const zlib = require('zlib');
const { W, start } = require('./harness');
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };
const msgs = () => W.tg.filter(x => x.method === 'sendMessage' && !String(x.body.text).startsWith('⚙️ BOT SETTINGS')).map(x => x.body.text);
const last = () => msgs().slice(-1)[0] || '';
const pinnedBlob = () => { const t = String(W.pinned || '').split('\n').slice(1).join('\n'); return JSON.parse(t.startsWith('Z:') ? zlib.inflateRawSync(Buffer.from(t.slice(2), 'base64')).toString() : t); };
W.pinned = '⚙️ BOT SETTINGS (do not unpin)\n' + JSON.stringify({ v: 26, SERIES: ['KXBTCD'], SETL: Date.now(), PAPER: 1, LATE_MIN: 0.8, LATE_LIVE: 0, DAY_LOSS_PCT: 0.5,
  PAPERS: { late: { sw: { e9: [5, 4, 0.3, 2, 0, 0, 5, 0.3] } }, live: { pos: [], n: 7, w: 6, sum: 1.23, cost: 6 } } });
(async () => {
  console.log('\nNeon history store');
  const { post } = start({ FAKE_DB: '1' }); await wait(2500);
  const send = async t => { await post({ message: { chat: { id: 42 }, text: t } }); await wait(300); };
  await send('/_db');
  ok(/DBSTATE on:true loaded:true healthy:true/.test(last()), 'database read at start (empty) → in use', last());
  await send('/_dbflush'); await send('/_db');
  ok(/sw:true/.test(last()), 'history (buy-in test totals) written to the database', last());
  let b = pinnedBlob();
  ok(b.DBX === 1 && !(b.PAPERS && b.PAPERS.late && b.PAPERS.late.sw), 'pinned message leaves that history out (room for settings)', JSON.stringify(b.PAPERS && b.PAPERS.late).slice(0, 200));
  ok(b.DAY_LOSS_PCT === 0.5 && b.OWNER && b.v >= 26, 'settings and the active-copy lease stay in the pinned message');
  await send('/paper'); await wait(300);
  ok(/m9 5·/.test(last()), 'the bot still has the totals in memory', (last().match(/⏱ Buy-in minute tests[^\n]*/) || [''])[0]);
  await send('/_dbreload'); await send('/paper'); await wait(300);
  ok(/m9 5·/.test(last()), 'a fresh start fills the totals back from the database', (last().match(/⏱ Buy-in minute tests[^\n]*/) || [''])[0]);
  await send('/_dbfail 1'); await send('/_dbflush'); await send('/_dbflush'); await wait(300); // the failed write marks it unhealthy; the next save keeps the history
  b = pinnedBlob();
  ok(!b.DBX && b.PAPERS && b.PAPERS.late && b.PAPERS.late.sw, 'database down: the pinned message keeps the history again (works as before)', JSON.stringify(b.PAPERS && b.PAPERS.late).slice(0, 200));
  ok(!msgs().some(m => /postgres|neon\.tech|password/i.test(m)), 'no database address or password in any Telegram message');
  await send('/_dbbad'); const dbw = msgs().filter(m => /database isn't answering/.test(m));
  ok(dbw.length === 1 && /restart now would stop your users/.test(dbw[0]), 'database down 30 min: one warning, not at 10 min and not repeated', dbw.length);
  // free plan: 100 compute-hours a month at 0.25 = 400 awake hours; the database sleeps after 5 quiet minutes (12/27: awake all month, cut off on the 27th)
  const { dbWindow } = require('../dbwin'); let last5 = -1e9, awake = 0; const t0 = Date.parse('2027-01-01T00:00:00Z');
  for (let m = 0; m < 31 * 1440; m++) { if (dbWindow(t0 + m * 60e3)) last5 = m; if (m - last5 <= 5) awake++; }
  ok(awake / 60 * 0.25 < 75, 'routine database work in its windows uses under 75 of the 100 free hours in a 31-day month', (awake / 60 * 0.25).toFixed(1));
  ok(dbWindow(Date.parse('2027-01-01T13:51:30Z')) && dbWindow(Date.parse('2027-01-01T13:21:00Z')) && !dbWindow(Date.parse('2027-01-01T13:35:00Z')), 'open at :50–:59 (check reports) and :20–:22, closed otherwise');
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
