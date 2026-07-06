# OI Flow Board

A Binance USD-M Futures dashboard for comparing:

- Price in USDT
- Open interest value in USDT
- Quote volume in USDT
- OI value gainers and losers across Binance USDT perpetual contracts

## Local Run

```bash
npm install
npm start
```

Open:

```text
http://127.0.0.1:5173
```

## Deploy On Render

1. Push this folder to GitHub.
2. Open Render.
3. Create a new Web Service from the GitHub repo.
4. Use these settings:

```text
Build Command: npm install
Start Command: npm start
Health Check Path: /healthz
```

If this folder is inside a larger repo, set:

```text
Root Directory: oi-flow-board
```

## API

The server exposes:

- `/api/market`
- `/api/leaderboard`
- `/healthz`

No private Binance key is required.
