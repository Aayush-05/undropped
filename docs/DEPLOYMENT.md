# Running the hosted sandbox

Vercel serves the static Vite build and dispatches API paths through [one function](../api/index.js). The function and pooled Neon database are in Singapore. QStash wakes the function over HTTPS. Only the due rows in Postgres determine which deliveries run.

## Deploy

1. Install dependencies and build the server. Apply migrations with `DATABASE_URL` set to the target database’s direct connection string. The migration runner holds a session lock. The app itself uses a pooled connection with prepared statements disabled.
2. Set the production environment described in the [README](../README.md). Use unique random values for the dashboard and ingestion secrets. Set the public base URL to the stable origin without a trailing slash. The callback path is `/api/internal/sweep`. Keep private host access disabled.
3. Deploy from the root with `vercel deploy --prod`. Confirm the public health endpoint works and the overview rejects unauthenticated requests.
4. With the demo code in the local environment, install the safety schedule once. Repeating the call updates the same named schedule.

```sh
curl --fail --request POST "$PUBLIC_BASE_URL/api/worker/setup" \
  --header "x-demo-code: $DEMO_ACCESS_CODE" --header "Content-Type: application/json" --data '{}'
```

Look for `{"scheduled":true}`. Check the scheduler dashboard for `undropped-recovery`. The [schedule](https://upstash.com/docs/qstash/api-reference/schedules/create-a-schedule) calls the signed worker every 15 minutes. The daily Vercel cron hits health only. Normal execution relies on immediate and delayed callbacks, so a retry needn't wait 15 minutes. A 90-second function limit leaves headroom after the 45-second claim loop for draining, network timeouts and a follow-up publish.

## If deliveries fall behind

Check for paused destinations, work older than its deadline, signed callback errors and quota exhaustion. Overview offers a worker check for overdue work. Scheduling an extra sweep is safe. A lease blocks competing workers and an expired lease is recoverable. A missing database commit cannot be recovered by a wake-up. In that case the provider needs to retry.

The recurring job uses up to 96 scheduled invocations per day before traffic and retries. Check provider usage during evaluation. Keep the deployment and schedule active for the 14-day evaluation window. Rotate both secrets and retire the schedule when taking the demo down.
