// Restart test: the bot boots with a pinned settings message from a previous run.
process.env.BOT_TEST = '1';
const { W, start } = require('./harness');
const pinnedBlob = () => { const t = W.pinned, zi = t.indexOf('\nZ:'); return zi >= 0 ? JSON.parse(require('zlib').inflateRawSync(Buffer.from(t.slice(zi + 3).trim(), 'base64')).toString()) : JSON.parse(t.slice(t.indexOf('{'))); }; // pinned settings: plain or compressed
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };
const msgs = () => W.tg.filter(x => x.method === 'sendMessage' && !String(x.body.text).startsWith('⚙️ BOT SETTINGS')).map(x => x.body.text);
const last = () => msgs().slice(-1)[0] || '';

const today = (() => { // same day-key the bot uses (midnight Chicago, unix seconds)
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return String(Math.floor((Date.now() - (+p.hour * 3600 + +p.minute * 60 + +p.second) * 1000) / 1000));
})();
const closedAgo = Date.now() - 10 * 60e3, openClose = Date.now() + 30 * 60e3;
W.markets['KXBTCD-OLD-T60000'] = { ticker: 'KXBTCD-OLD-T60000', event_ticker: 'KXBTCD-OLD', status: 'settled', result: 'yes', close_time: new Date(closedAgo).toISOString() };
// an open market in a window we already alerted on: must NOT alert again after restart
W.markets['KXBTCD-SEEN-T60040'] = { ticker: 'KXBTCD-SEEN-T60040', event_ticker: 'KXBTCD-SEEN', status: 'open', close_time: new Date(openClose).toISOString(), floor_strike: 60040, strike_type: 'greater', yes_ask_dollars: '0.2600', yes_bid_dollars: '0.2400', no_ask_dollars: '0.7600', exchange_index: 2 };
W.pinned = '⚙️ BOT SETTINGS (do not unpin)\n' + JSON.stringify({
  MIN_EDGE: 0.05, SMALL_TRADE: 3, SMALL_DAY: 20, UNLOCK_PROFIT: 100, RELOCK_PROFIT: 50, SCALED_TRADE_PCT: 0.02, SCALED_DAY_PCT: 0.1, MIN_PRICE: 0.15, MAX_PRICE: 0.85,
  MIN_MINUTES: 8, MAX_MINUTES: 70, MODEL_WEIGHT: 0.5, VOL_MULT: 1, MAX_ALERTS_PER_RUN: 2, SCAN_EVERY_MIN: 1, ALERT_TTL_MIN: 4, SERIES: ['KXBTCD'], manualLock: true, paused: false, v: 6, AUTO_HOURLY: 0, RESERVE: 1, TRADE_PCT: 0.25, AUTO_FAST: 1, FAST_DAY: 0, FAST_MAX_LOSS: 0,
  SC: { n: 0, wins: 0, sumP: 0, brier: 0, pnl: 0, open: [{ t: 'KXBTCD-OLD-T60000', s: 'y', p: 0.6, a: 0.5, c: closedAgo }], ev: { 'KXBTCD-SEEN': openClose } },
  LED: { day: today, spent: 6.5, fast: 4, autoPnl: 0, streak: 0, fastOff: false, auto: [1, 2, 3, 4].map(i => ({ t: 'KXBTC15M-L' + i + '-00', s: 'y', n: 3, cost: 1.5, c: closedAgo })) },
  SETL: Date.now() - 60e3,
});

for (let i = 1; i <= 4; i++) W.markets['KXBTC15M-L' + i + '-00'] = { ticker: 'KXBTC15M-L' + i + '-00', event_ticker: 'KXBTC15M-L' + i, status: 'settled', result: 'no', close_time: new Date(closedAgo).toISOString() };
W.settlements = [
  { ticker: 'KXBTCD-OLD-T60000', settled_time: new Date(Date.now() - 30e3).toISOString(), market_result: 'yes', revenue: 1800, yes_total_cost: 210, no_total_cost: 0, fee_cost: '0.1234' },
  { ticker: 'KXBTCD-ANCIENT', settled_time: new Date(Date.now() - 3600e3).toISOString(), revenue: 0, yes_total_cost: 100, no_total_cost: 0 },
];
(async () => {
  const { post } = start({});
  await wait(800);
  const send = t => post({ message: { chat: { id: 42 }, text: t } });
  console.log('\nRestart persistence');
  await send('/settings'); await wait(300);
  const st = msgs().find(m => /Current settings/.test(m)) || ''; ok(/edge = 0.05/.test(st) && /trade = 3/.test(st) && /day = 20/.test(st) && /markets = KXBTCD, KXBTC15M, KXETHD/m.test(st) && /KXZEC15M, KXADA15M, KXBCH15M, KXTON15M$/m.test(st), 'custom settings restored (+ every coin added once on upgrade)', st);
  await send('/status'); await wait(500);
  ok(/Today: \$6\.50 of \$20\.00/.test(last()), "today's spending restored (fees + NO buys kept)", last());
  await send('/auto'); await send('/lock'); await wait(300);
  await send('/scan'); await wait(1500);
  ok(!msgs().some(m => /TRADE IDEA/.test(m) && /60,040/.test(m)), 'already-alerted window not re-alerted after restart');
  await send('/stats'); await wait(300);
  ok(/Settled: 1/.test(last()) && /actual: 100%/.test(last()) && /Paper profit: \+\$0\.48/.test(last()), 'scorecard graded the settled alert', last());
  ok(msgs().some(m => /🏆 WIN \+\$15\.78 · BTC hourly ≥ \$60,000\.00 → YES/.test(m)), 'new settlement reported with profit');
  ok(!msgs().some(m => /KXBTCD-ANCIENT/.test(m)), 'old settlements not replayed after restart');
  W.settlements.push({ ticker: 'KXETHD-NEW1-T1700', settled_time: new Date(Date.now() + 1000).toISOString(), market_result: 'no', revenue: 0, yes_total_cost: 40, no_total_cost: 0, fee_cost: '0.01' },
    { ticker: 'KXBTCD-NEW2-T60500', settled_time: new Date(Date.now() + 2000).toISOString(), market_result: 'yes', revenue: 100, yes_total_cost: 90, no_total_cost: 0, fee_cost: '0.01' });
  const mr = msgs().length; await wait(21000); await send('/scan'); await wait(2500);
  const rs = msgs().slice(mr).filter(m => /🧾 RESULTS|🏆 WIN|💔 LOSS/.test(m));
  ok(rs.length === 1 && /🧾 RESULTS · 1W·1L/.test(rs[0]) && /💔 LOSS/.test(rs[0]) && /🏆 WIN/.test(rs[0]) && /📊 Account today/.test(rs[0]), 'settlements that arrive together come as ONE results message', JSON.stringify(rs));
  W.settlements.push({ ticker: 'KXSOLD-NEW3-T70', settled_time: new Date(Date.now() + 1000).toISOString(), market_result: 'yes', revenue: 100, yes_total_cost: 80, no_total_cost: 0, fee_cost: '0.01' });
  const mr2 = msgs().length; await send('/_acct2'); await wait(2500);
  const rs2 = msgs().slice(mr2).filter(m => /KXSOLD-NEW3|SOL/.test(m) && /WIN/.test(m));
  ok(rs2.length === 1, 'two account checks at the same moment report a settlement once (live 11/25 12:45 PM double count)', JSON.stringify(rs2));
  ok(msgs().some(m => /🛡 SAFE MODE for the rest of today \(protecting your wallet\): (\d losses in a row|down \$\d)[\s\S]*Still trading — 1 contract at a time/.test(m)), 'losing day switches to safe mode (keeps trading small)', msgs().filter(m => /SAFE|stopped/.test(m)).join(' | '));
  await send('/status'); await wait(500);
  ok(/Auto 15-min: ON · 🛡 SAFE MODE today/.test(last()) && /result −\$6\.00/.test(last()), '/status shows safe mode + day result', last());
  const blob = pinnedBlob();
  ok(blob.SC.n === 1 && blob.SC.open.length === 0 && blob.manualLock === true && blob.LED.safe === true, 'scorecard, lock and safe mode saved to pinned');
  ok(msgs().some(m => /📝 Alert check · BTC hourly ≥ \$60,000\.00 YES @ 50¢ → ✅ right/.test(m)), 'graded alert reported');
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(2); });
