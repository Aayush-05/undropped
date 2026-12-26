# Undropped

A webhook inbox for a small store. Store a payment once, track each receiving app separately and recover just the missing deliveries.

[Open the live app](https://undropped.vercel.app) · [Watch the 90-second demo](https://undropped.vercel.app/demo.mp4) · [Product decisions](PRODUCT.md) · [Architecture](ARCHITECTURE.md) · [AI sessions and notes](ai/PROMPTS.md)

The access code is in the submission message. Use made-up data only. The demo shares state between visitors.

![Delivery routes on the hosted app](docs/overview.png)

## Try it

1. Open **Playground**, set **Orders API** to **Fail**, then send a payment. Open **Inspect event**. The other two apps should succeed independently.
2. Switch Orders to **Succeed** while retries are running. The next successful attempt appears in Events. **Slow** takes eight seconds against a five-second timeout.
3. For manual recovery, leave Orders failing through all six attempts, roughly a minute plus scheduling time. Try **Send 100 events**. Once retries stop, restore the receiver, open the incident and replay a single failure or the whole remaining group. **Restore all** resets simulator behavior. Paused routes must be resumed in Destinations.
4. To send separate HTTP requests, copy the cURL example from Playground. The three built-in routes match event types beginning with `playground.`. Types without a route remain searchable. Add a matching route, then open the event and select **Send to matching destinations**.

## Local setup

Use Node 24 or newer, npm and a running PostgreSQL 16+ server. From the repository root run

```sh
npm ci
createdb undropped_dev
cp server/.env.example server/.env
npm run build --workspace server
npm run migrate --workspace server
```

Run each command in a separate terminal from the root.

```sh
npm run dev --workspace server
npm run dev:worker --workspace server
npm run dev --workspace web
```

Open [localhost:5173](http://localhost:5173). Vite proxies the API to port 8787. Rebuild the server and restart both Node processes after server edits. On a fresh database the failure and slow simulators start enabled. Use **Restore all** for a healthy baseline.

```sh
npm run lint
npm run typecheck
npm run build
npm test
```

Tests use real HTTP servers and a separate local Postgres database. The suite creates and truncates `undropped_test`. Pre-create it if your role lacks CREATEDB. Use `TEST_DATABASE_URL` for a different local database named `undropped_test_*`. The tests ignore the app database URL.

## Configuration

[server/.env.example](server/.env.example) lists the defaults. Set `DATABASE_URL`, `PORT` and `PUBLIC_BASE_URL` consistently. Only allow private hosts for local development. Set a unique `PLAYGROUND_ENDPOINT_TOKEN` and a separate `DEMO_ACCESS_CODE` for the public sandbox. Without the code the local dashboard is open and should stay on a trusted machine.

The deployed version uses Vercel, pooled Neon Postgres and QStash. Run migrations before deploying, preferably through a direct database connection. Set `SWEEP_TRIGGER=qstash`, `QSTASH_URL`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` and `SWEEP_CALLBACK_URL=https://<host>/api/internal/sweep`. After deployment, POST to `/api/worker/setup` with the demo session to install the recurring check. See [deployment notes](docs/DEPLOYMENT.md).

## Boundaries

- The hosted sandbox only delivers to its own HTTP simulators. The Playground token stays restricted to these receivers even locally. For external integrations self-host, create a separate row in `ingest_endpoints` with a UUID, private token and unique source name, then add a matching destination.
- This is a shared evaluation workspace. No provider signature verification, tenant isolation, automatic retention or guaranteed ordering. JSON is normalized. Credentials in recognized headers are masked. Bodies can still contain sensitive data.
- 2xx succeeds. Timeouts, network errors, 408, 429 and 5xx retry after 2, 4, 8, 16 and 32 seconds with ±10% jitter. Retry-After is capped at 60 seconds. Redirects and other 4xx stop immediately. A real store would extend retries into hours. Receivers must handle duplicates.
- Input is limited to 256 KiB. Response previews are capped at 4 KiB. The default 120 requests per minute per IP applies per server instance. The Playground batch uses a single transaction.
- Scheduler or database quotas and cold starts can delay recovery. Browser notifications need permission and an open workspace. There is no off-site paging. [Verification notes](docs/VERIFICATION.md) describe the live checks and their limits.
