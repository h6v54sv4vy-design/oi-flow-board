# Deploy

OI Flow Board needs the Node server because the browser reads Binance data through local API routes:

- `/api/market`
- `/api/leaderboard`
- `/healthz`

## Start Locally

```bash
npm start
```

Open:

```text
http://127.0.0.1:5173
```

## Public Hosting

Use a Node-capable host such as Render, Railway, Fly.io, VPS, or any platform that can run:

```bash
npm start
```

Set the platform port with its normal `PORT` environment variable. The server listens on `0.0.0.0` by default for public hosting.

## Render Settings

If the GitHub repo contains only this project folder:

```text
Build Command: npm install
Start Command: npm start
Health Check Path: /healthz
```

If this project is inside a larger repo, set:

```text
Root Directory: oi-flow-board
Build Command: npm install
Start Command: npm start
Health Check Path: /healthz
```

This repo also includes `render.yaml`, so Render can read the service settings from the repository.

## Notes

- No OpenAI API is used.
- No private Binance key is used.
- Binance public API rate limits still apply.
