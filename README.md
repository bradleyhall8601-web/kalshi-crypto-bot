# Kalshi crypto prediction bot

Fully automatic bot for 15-minute crypto up/down markets (BTC, ETH, SOL, XRP, DOGE, BNB, HYPE, NEAR, ZEC) on Kalshi, with the same rule mirrored on Polymarket US. Everything is run and reported in Telegram.

**The rule:** about 12½ minutes into each window, buy the favorite priced 95–99¢, 1 contract by default. It sits out sudden price moves and major news on Kalshi, and for the owner's Polymarket buys. Everything else (hourly/daily, sweeps, resting bids, sports, weather, underdogs) is practice only.

**Status:** no strategy here has a proven edge. At these prices one loss wipes out dozens of wins.

## Files
- `server.js` – main loop, Kalshi trading, reports, Telegram commands
- `polyus.js`, `pmws.js` – Polymarket US trading and live prices
- `users.js` – invited users, each on their own account and limits
- `news.js` – news and event pauses
- `other.js`, `fade.js`, `research.js` – practice tests and research
- `dbwin.js` – database time windows (keeps within the free plan)

## Run and test
`npm start` runs it (hosted on Render). `npm test` runs every test against fake exchanges: no network, no real orders. Keys live only in Render environment variables.

## Disclaimer
Trading risks losing money. Past results don't predict future ones. Use small amounts. Not financial advice.

See SECURITY.md.
