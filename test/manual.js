// Hand-placed bets (Brad 11/28 10:08 PM: not in the 60% cap, "but just keep track of them"). Run: node test/manual.js
process.env.BOT_TEST = '1';
const { W, start } = require('./harness');
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ✅', n); } else { fail++; console.log('  ❌', n, x); } };
const msgs = () => W.tg.filter(x => x.method === 'sendMessage' && !String(x.body.text).startsWith('⚙️ BOT SETTINGS')).map(x => x.body.text);
const last = () => msgs().slice(-1)[0] || '';
const zlib = require('zlib');
const pinned = () => { const t = W.pinned, zi = t.indexOf('Z:'); return zi >= 0 ? JSON.parse(zlib.inflateRawSync(Buffer.from(t.slice(zi + 2).trim(), 'base64')).toString()) : JSON.parse(t.slice(t.indexOf('{'))); };
const until = async (f, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (f()) return true; } catch (e) {} await wait(200); } return false; };

const now = Math.floor(Date.now() / 1000), soon = Date.now() + 30 * 60e3;
W.markets['KXSOLD-MAN2-T70'] = { ticker: 'KXSOLD-MAN2-T70', event_ticker: 'KXSOLD-MAN2', status: 'open', close_time: new Date(soon).toISOString() };
W.orderList = [{ order_id: 'm1', client_order_id: '' }, { order_id: 'm2', client_order_id: 'app-123' }, { order_id: 'b1', client_order_id: 'kbot-abc' }];
W.fills.push(
  { order_id: 'm1', ticker: 'KXETHD-MAN1-T1700', outcome_side: 'yes', action: 'buy', count_fp: '2.00', yes_price_dollars: '0.2000', no_price_dollars: '0.8000', fee_cost: '0.0100', ts: now - 600 }, // yours: 2 YES at 20¢
  { order_id: 'm2', ticker: 'KXSOLD-MAN2-T70', outcome_side: 'no', action: 'buy', count_fp: '1.00', yes_price_dollars: '0.5000', no_price_dollars: '0.5000', fee_cost: '0.0200', ts: now - 300 }, // yours, still open
  { order_id: 'b1', ticker: 'KXBTCD-BOT1-T60000', outcome_side: 'yes', action: 'buy', count_fp: '1.00', yes_price_dollars: '0.9000', no_price_dollars: '0.1000', fee_cost: '0.0100', ts: now - 600 }, // the bot's
  { order_id: 'zz', ticker: 'KXXRPD-UNK-T1', outcome_side: 'yes', action: 'buy', count_fp: '1.00', yes_price_dollars: '0.5000', no_price_dollars: '0.5000', fee_cost: '0.0100', ts: now - 600 }); // order not listed: unknown
W.settlements.push({ ticker: 'KXBTC15M-26DEC042215-15', settled_time: '2026-12-05T04:30:00Z', market_result: 'yes', revenue: 0, yes_total_cost: 350, no_total_cost: 0, fee_cost: '0.43', yes_count_fp: '25.71', no_count_fp: '0.00' }); // 12/4 bet, in the account's history
W.positions.push({ ticker: 'KXSOLD-MAN2-T70', position_fp: '1.00', market_exposure_dollars: '0.5200' });

(async () => {
  const { post } = start({}); await wait(800);
  const send = t => post({ message: { chat: { id: 42 }, text: t } });
  console.log('\n1. Hand-placed bets are told apart from the bot\'s (client order id), tagged and tallied');
  await send('/scan'); await wait(2500); // first account check: older settlements are history, never replayed
  W.settlements.push(
    { ticker: 'KXETHD-MAN1-T1700', settled_time: new Date(Date.now() + 1000).toISOString(), market_result: 'yes', revenue: 200, yes_total_cost: 40, no_total_cost: 0, fee_cost: '0.01', yes_count_fp: '2.00', no_count_fp: '0.00' },
    { ticker: 'KXBTCD-BOT1-T60000', settled_time: new Date(Date.now() + 2000).toISOString(), market_result: 'no', revenue: 0, yes_total_cost: 90, no_total_cost: 0, fee_cost: '0.01', yes_count_fp: '1.00', no_count_fp: '0.00' },
    { ticker: 'KXXRPD-UNK-T1', settled_time: new Date(Date.now() + 3000).toISOString(), market_result: 'yes', revenue: 100, yes_total_cost: 50, no_total_cost: 0, fee_cost: '0.01', yes_count_fp: '1.00', no_count_fp: '0.00' });
  for (let i = 0; i < 4 && !msgs().some(m => /🧾 RESULTS/.test(m)); i++) { await send('/_acct2'); await wait(2500); }
  const r = msgs().find(m => /🧾 RESULTS/.test(m)) || '';
  ok(/🏆 WIN \+\$1\.59 · ETH hourly[^\n]*✋ your bet/.test(r), 'your bet is tagged "✋ your bet" in the results', r);
  ok(/💔 LOSS −?\$0\.91 · BTC hourly(?![^\n]*your bet)/.test(r) && /🏆 WIN \+\$0\.49 · XRP hourly(?![^\n]*your bet)/.test(r), "the bot's bet and an unknown order are not tagged", r);
  ok(/✋ yours today 1W·0L \+\$1\.59/.test(r), 'the account line shows your own bets separately', r);
  await send('/status'); await wait(500);
  ok(/✋ Your own bets \(not in the bot's limits\): today 2 bets · \$0\.93 in · settled 1W·0L \+\$1\.59 · 1 open \(\$0\.52\) · all-time 1W·0L \+\$1\.59/.test(last()), '/status: your bets today, money in, settled result, open position, all-time', (last().match(/✋[^\n]*/) || [''])[0]);
  await until(() => (pinned().MANA || {}).n === 1, 8000);
  ok((pinned().MANA || {}).n === 1 && Math.abs((pinned().MANA || {}).pnl - 1.59) < 1e-9, 'all-time tally saved (survives restarts)', JSON.stringify(pinned().MANA));

  console.log('\n2. A winning settlement whose revenue is missing is still paid (12/4 9:15 PM: 25 YES won, reported as a −$3.93 loss)');
  W.orderList.push({ order_id: 'm3', client_order_id: '' });
  W.fills.push({ order_id: 'm3', ticker: 'KXBTC15M-MAN3-15', outcome_side: 'yes', action: 'buy', count_fp: '25.00', yes_price_dollars: '0.1560', no_price_dollars: '0.8440', fee_cost: '0.0300', ts: now - 300 });
  const n2 = msgs().length;
  W.settlements.push({ ticker: 'KXBTC15M-MAN3-15', settled_time: new Date(Date.now() + 1000).toISOString(), market_result: 'yes', revenue: 0, yes_total_cost: 390, no_total_cost: 0, fee_cost: '0.03', yes_count_fp: '25.00', no_count_fp: '0.00' });
  for (let i = 0; i < 4 && !msgs().slice(n2).some(m => /BTC 15-min/.test(m)); i++) { await send('/_acct2'); await wait(2500); }
  const r2 = msgs().slice(n2).find(m => /BTC 15-min/.test(m)) || '';
  ok(/🏆 WIN \+\$21\.07 · BTC 15-min[^\n]*✋ your bet/.test(r2), 'the 25 winning contracts are paid out: WIN +$21.07, not a loss', r2);
  ok(/✋ yours today 2W·0L \+\$22\.66/.test(r2), 'your tally today counts it as a win', r2);

  console.log('\n3. The old 12/4 one-time correction never fires again (12/21 10:36 PM it re-fired and added a fake +$25.71 to the day)');
  const day0 = (pinned().LED || {}).pnl;
  for (let i = 0; i < 3; i++) { await send('/_acct2'); await wait(2000); }
  ok(!msgs().some(m => /CORRECTION/.test(m)), 'no "CORRECTION" message for the old 12/4 bet', msgs().filter(m => /CORRECTION/.test(m)).join(' | '));
  ok((pinned().LED || {}).pnl === day0, 'the day result is not changed by it', JSON.stringify([day0, (pinned().LED || {}).pnl]));

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('TEST CRASH', e); process.exit(1); });
