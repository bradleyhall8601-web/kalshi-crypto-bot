// v43.20 (live 12/13 7:36 PM CT): a restart that can't see the settings pin must never trade on factory defaults. Run: node test/settingsloss.js
process.env.BOT_TEST = '1';
const { W, start } = require('./harness');
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };
const msgs = () => W.tg.filter(x => x.method === 'sendMessage' && !String(x.body.text).startsWith('⚙️ BOT SETTINGS')).map(x => x.body.text);
const last = () => msgs().slice(-1)[0] || '';
W.pinned = '⚙️ BOT SETTINGS (do not unpin)\n' + JSON.stringify({ v: 42, SERIES: ['KXBTCD'], SETL: Date.now(), PAPER: 1, LATE_MIN: 0.9, LATE_MAX: 0.99, LATE_LIVE: 1, DAY_LOSS_PCT: 0.5 });
(async () => {
  console.log('\nSettings pin lost on a restart');
  const { post } = start({ FAKE_DB: '1' }); await wait(2500);
  const send = async t => { await post({ message: { chat: { id: 42 }, text: t } }); await wait(400); };
  await send('/_dbflush'); await wait(300);
  await send('/_reloadsettings'); ok(/ready:true paper:1 latemin:0.9/.test(last()), 'normal restart reads the pin', last());
  W.pinned = null; await send('/_reloadsettings');
  ok(/ready:true paper:1 latemin:0.9/.test(last()), 'pin missing → the Neon copy of the settings is used (not defaults)', last());
  await send('/_dbdel settings'); W.pinned = null; await send('/_reloadsettings');
  ok(/ready:false/.test(last()), 'pin missing and no Neon copy, but the bot has run before → NOT ready (no new bets), no defaults', last());
  ok(msgs().some(m => /Couldn't load my saved settings \(the settings pin is missing\)/.test(m)), 'owner told: no new real bets until the settings load');
  await send('/_dbdel extras'); await send('/_dbdel settings'); W.pinned = null; await send('/_reloadsettings');
  ok(/ready:true/.test(last()), 'a true first run (nothing in Neon) still starts', last());
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
