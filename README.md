# AI Trading Engine

Release 0.1 — browser-based market analysis and demo trading.

## Run
Open `index.html` in a modern browser, or publish this repository with GitHub Pages.

## Current capabilities
- Connects to Deriv's public market-data WebSocket and loads the symbols exposed by that feed.
- Filters the returned symbols by market category where the feed supplies category metadata.
- Builds a recent-price chart and calculates EMA 9/21, RSI 14, and recent support/resistance estimates.
- Displays BUY / SELL / WAIT rule-based analysis with illustrative risk levels.
- Provides local simulated demo positions, balance tracking, manual close, and simple SL/TP auto-close.
- Stores demo state in browser local storage.

## Important limitations
- This is a working analysis/demo prototype, not a live trading bot.
- Demo positions are simulated in the browser. No orders are sent to Deriv or another broker.
- Market coverage depends on the symbols available through the public Deriv feed; it is not yet a multi-broker data integration.
- Authenticated broker execution, historical candle APIs, a hosted AI model, user accounts, server-side risk controls, and production security are not implemented.
- Public data availability and WebSocket behavior can change. A browser may suspend a connection when the page is in the background.

## Safety
Use demo mode only. Do not enter broker passwords, API tokens, or account secrets into this application. Never treat the rule-based signal as a guaranteed trade.
