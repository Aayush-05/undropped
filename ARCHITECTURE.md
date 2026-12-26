# How a payment gets through

```text
Provider POST /ingest/:token       Playground send
                   ↘                ↙
                 classify + match routes
                          ↓
          Postgres transaction ── commit ──→ wake worker, then 202*
            event + N deliveries                  ↓
                                      signed QStash callback
                                         or local poll
                                                ↓
                                      lease due deliveries
                                      ↙         ↓         ↘
                                  Orders     Receipts    Inventory
                                      ↘         ↓         ↙
                                 persist each attempt + outcome
                                     ↓             ↓
                              next deadline   incident / replay
```

*The HTTP ingest endpoint returns 202. Playground returns a batch receipt. The database commit is the acceptance boundary. A missed wake-up delays work. No queue write is needed to reconstruct it.*

**Data model.** An ingest endpoint identifies a source. An event stores its classified type, JSON, filtered request headers and optional batch ID. Each matching destination gets one delivery, unique by event and destination. Each attempt records its cycle, sequence, time, latency, HTTP status and a bounded response or error. Failed deliveries retain their incident ID through recovery. One open incident per app groups actual failures. Counts come from member deliveries. After all succeed and eight seconds pass without further activity, the incident closes.

**Scheduling.** Postgres holds deadlines. QStash only wakes the deployed worker. Ingest, replay and resume request an immediate wake. A sweep schedules the earliest retry, expiring lease or quiet close using [absolute time](https://upstash.com/docs/qstash/api-reference/messages/publish-a-message). Wakes in the same second can share a callback. A separate 15-minute schedule checks for stranded rows. The function stops claiming after 45 seconds and drains outstanding requests within a 90-second deployment budget. Local development runs the same engine in a polling process.

**Crashes and duplicates.** A claim gets a 90-second lease. Before HTTP, the worker records an in-progress attempt. After HTTP, it updates the job only if it still owns that lease. Another sweep marks abandoned attempts interrupted and retries, or flags an exhausted job. A crash after the receiver commits and before the worker records a 200 can produce a duplicate. Store `undropped-delivery-id` under a unique constraint in the same transaction as the business change. That ID survives replay. For separate provider resends also deduplicate by provider event ID.

**Isolation.** A short advisory lock serializes slot assignment. Workers rank due rows per destination, count active leases and claim with `SKIP LOCKED`. HTTP runs outside the transaction. Ten global slots and at most five per app keep one slow endpoint from taking the pool. Pausing preserves queued work.

**At 100×.** Repeated queue ranking, count queries, payload searches and the shared claim lock are likely bottlenecks. Measure oldest due age and claim latency first. Partition workers by destination, maintain per-app counters, index extracted order references and move large bodies to object storage. Keep the transactional record of accepted work.
