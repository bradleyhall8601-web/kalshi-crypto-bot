// Telegram not answering must not flood the chat (11/29 7:13 PM: timed-out settings edits posted new settings messages; timed-out sends were resent). Run: node test/tgflood.js
process.env.BOT_TEST = '1';
const { W, start } = require('./harness');
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };
const sends = re => W.tg.filter(x => x.method === 'sendMessage' && re.test(String(x.body.text))).length;

(async () => {
  const { post } = start({}); await wait(1500);
  const send = t => post({ message: { chat: { id: 42 }, text: t } });
  await send('/set slip 0.01'); await wait(1500);
  const base = W.settingsSends || 0;
  ok(base >= 1 && W.pinnedId, 'settings pinned at start', base);
  console.log('\n1. Telegram times out: no new settings messages, no repeated reports');
  W.tgHang = true; const n0 = W.tg.length;
  await send('/set slip 0.02'); await wait(3000);
  await send('/set slip 0.03'); await wait(3000);
  const during = W.tg.slice(n0);
  const setSends = during.filter(x => x.method === 'sendMessage' && String(x.body.text).startsWith('⚙️ BOT SETTINGS')).length;
  ok(setSends === 0, 'a timed-out settings edit does not post a new settings message', setSends);
  const rep = during.filter(x => x.method === 'sendMessage' && !String(x.body.text).startsWith('⚙️ BOT SETTINGS'));
  const texts = rep.map(x => x.body.text), dup = texts.length - new Set(texts).size;
  ok(dup === 0, 'a timed-out report is not sent again (no duplicates)', JSON.stringify(texts.map(t => t.slice(0, 40))));
  const edits = during.filter(x => x.method === 'editMessageText').length;
  ok(edits >= 1, 'edits are still tried (safe to repeat)', edits);
  console.log('\n2. Telegram back: the same pinned message is updated, nothing new posted');
  W.tgHang = false; await wait(1500); await send('/set slip 0.01'); await wait(2000);
  ok((W.settingsSends || 0) === base, 'no new settings message after recovery', W.settingsSends);
  ok(/"SLIP":0\.01/.test(W.pinned) || /^⚙️ BOT SETTINGS\nZ:/.test(W.pinned), 'pinned settings updated in place', String(W.pinned).slice(0, 80));
  console.log('\n3. Pinned message really gone (400 not found): a new one is posted once');
  W.editGone = true; W.pinnedId = 999999; await send('/set slip 0.02'); await wait(2500);
  ok((W.settingsSends || 0) === base + 1, 'exactly one new settings message', W.settingsSends);
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
