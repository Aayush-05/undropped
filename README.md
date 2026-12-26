<p align="center">
  <picture>
    <source media="(max-width: 560px)" srcset="docs/readme/banner-mobile.png">
    <img src="docs/readme/banner.png" width="100%" alt="Undropped. Store webhooks once. Replay only what failed.">
  </picture>
</p>

<p align="center">
  <a href="https://undropped.vercel.app"><img src="docs/readme/launch.png" width="149" alt="Open the app"></a>
  &nbsp;
  <a href="https://undropped.vercel.app/demo.mp4"><img src="docs/readme/play.png" width="149" alt="Watch the 52-second demo"></a>
</p>

<p align="center">
  <a href="PRODUCT.md">Product</a> ·
  <a href="ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/VERIFICATION.md">Tests</a> ·
  <a href="ai/PROMPTS.md">AI&nbsp;notes</a>
</p>

**A customer paid, but the order never arrived.** Undropped gives a small store one place to trace the payment, see which apps received it and recover the deliveries that failed. The original request and every attempt stay together.

<picture>
  <source media="(max-width: 560px)" srcset="docs/readme/outage-mobile.png">
  <img src="docs/readme/outage.png" width="100%" alt="Orders needs 100 replays while email receipts and inventory are healthy.">
</picture>

## One outage, one recovery decision

In this run, 100 payments went to three apps. Orders was offline. The incident grouped the failures so we could check one order before replaying the other 99.

| Destination | While Orders was offline | After recovery |
| --- | --- | --- |
| Email receipts | 100 delivered | No repeat receipts |
| Orders API | 100 exhausted retries | 1 test replay + 99 bulk replays |
| Inventory | 100 delivered | No repeat updates |

The unit of recovery is a **delivery to one app**. Replaying the payment everywhere would risk sending a second receipt. [See how the worker handles duplicates.](ARCHITECTURE.md)

## Try the live sandbox

Use the access code from the submission message. The demo is shared. Please use made-up data.

1. **Break one route.** In [Playground](https://undropped.vercel.app/playground), set Orders API to **Fail** and send one payment. Select **Inspect event** and open the HTTP 500 row. Compare it with the two successful deliveries.
2. **Watch a retry.** Set Orders back to **Succeed** within a minute. Return to the same event. A successful attempt appears below the errors. **Slow** simulates an eight-second response against a five-second timeout.
3. **Recover a batch.** Set Orders to **Fail**, send 100 events and let all six attempts finish. Restore the receiver. In [Incidents](https://undropped.vercel.app/incidents), open an affected event and replay one delivery. Return to the incident to replay the rest.

Use **Restore all** when finished. Paused routes resume separately in Destinations.

<details>
<summary><strong>Send individual requests from a terminal</strong></summary>

Copy the authenticated ingestion URL from Playground into a local environment variable named `INGEST_URL`. Keep it private.

```sh
curl -i "$INGEST_URL" \
  -H 'Content-Type: application/json' \
  -d '{"type":"playground.payment.succeeded","order":"ORD-10482","amount":4200,"currency":"USD"}'
```

Expect HTTP 202 with an event ID and the number of matched deliveries. In Events, press `/` and search for `ORD-10482`. Built-in destinations match types beginning with `playground.`. A stored event with zero matches appears under **No route**. After adding a matching destination, open it and choose **Send to matching destinations**.

</details>

## How a payment travels

| Step | What happens | Source |
| --- | --- | --- |
| Accept | Store the event and its delivery jobs in one Postgres transaction before acknowledging it. | [Ingestion](server/src/http/ingest.ts) |
| Deliver | Claim work with expiring leases. Limit each app to five of the ten delivery slots. | [Worker](server/src/engine/sweep.ts) |
| Retry | Classify responses, schedule the next attempt and keep the history. | [Retry policy](server/src/engine/retry.ts) |
| Recover | Group failures by app and replay only outstanding failures in that incident. | [Incidents](server/src/engine/incidents.ts) · [Replay](server/src/http/uiApi.ts) |

The hosted worker runs on Vercel. Neon Postgres holds the queue and deadlines. QStash wakes the worker, with a separate 15-minute check for stranded work. Locally, a polling process runs the same delivery engine.

## Run locally

Use **Node 24+**, npm and a running **PostgreSQL 16+** server. From the repository root run

```sh
npm ci
createdb undropped_dev
cp server/.env.example server/.env
npm run build --workspace server
npm run migrate --workspace server
```

Start each process in its own terminal from the root.

| Process | Command |
| --- | --- |
| HTTP API | `npm run dev --workspace server` |
| Delivery worker | `npm run dev:worker --workspace server` |
| Web app | `npm run dev --workspace web` |

Open [localhost:5173](http://localhost:5173). Vite proxies API requests to port 8787. A fresh database starts with failure and slow simulation enabled. Use **Restore all** for a healthy baseline. Rebuild the server and restart both Node processes after server edits.

<details>
<summary><strong>Environment variables and deployment</strong></summary>

[server/.env.example](server/.env.example) lists defaults. Keep real secrets out of version control.

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection. Prefer a direct connection for migrations and a pooled connection at runtime. |
| `PORT`, `PUBLIC_BASE_URL` | API port and externally reachable origin, without a trailing slash. |
| `ALLOW_PRIVATE_DESTINATION_HOSTS` | Enable only for local development. |
| `DEMO_ACCESS_CODE`, `PLAYGROUND_ENDPOINT_TOKEN` | Separate random secrets for dashboard login and ingestion. Without a code, the local dashboard is open. |
| `SWEEP_TRIGGER`, `SWEEP_CALLBACK_URL` | For hosted execution, use `qstash` and `https://<host>/api/internal/sweep`. |
| `QSTASH_URL`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | Regional scheduler endpoint, API token and callback verification keys. |

Run migrations before deployment. Once deployed, POST to `/api/worker/setup` with the demo session to install the recurring check. See [deployment instructions](docs/DEPLOYMENT.md).

</details>

<details>
<summary><strong>Tests and verification</strong></summary>

```sh
npm run lint
npm run typecheck
npm run build
npm test
```

Server tests use real HTTP receivers and a disposable Postgres database. Tests truncate tables in `undropped_test`. Pre-create the database if your role lacks CREATEDB. For concurrent runs, use separate `TEST_DATABASE_URL` values pointing to local databases named `undropped_test_*`.

The [hosted verification log](docs/VERIFICATION.md) covers both the single-transaction Playground batch and 100 separate HTTP requests. It also records slow receivers, retry exhaustion and scoped replay.

</details>

## Limits worth knowing

- **Delivery is at least once.** Store `undropped-delivery-id` with the business change to deduplicate retries. A provider resend can create a new event. Ordering is not guaranteed.
- **The hosted app is a shared sandbox.** Only built-in simulator URLs are allowed. The Playground source stays isolated even locally. To connect external services, self-host and add a separate `ingest_endpoints` row with a UUID, private token and source name. Provider signature verification, tenant isolation and automatic retention are outside this demo.
- **Retries are accelerated.** Timeouts, network failures, 408, 429 and 5xx retry after 2, 4, 8, 16 and 32 seconds with ±10% jitter. Retry-After is capped at 60 seconds. Redirects and other 4xx stop immediately. A real store would extend retries into hours.
- **Limits apply.** Input is capped at 256 KiB and response previews at 4 KiB. Recognized credential headers are masked. JSON bodies can contain sensitive data. The default rate limit is 120 requests per IP per minute per server instance.
- **Alerts need an open tab.** Browser notifications require permission. There is no off-site paging. Cold starts and provider quotas can delay recovery.
