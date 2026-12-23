# Research addendum — hosting verification (2026-12-23)

Verified via pricing comparisons and vendor pages checked Oct–Dec 2026.

| Platform | Free tier | Long-running worker | Postgres |
|---|---|---|---|
| Railway | One-time $5 trial (≤30 days); then $1/mo credit — covers ~100 MB held all month | Worker = a normal service without a public domain | One-click, private network |
| Render | Free web services only (spin down after 15 min idle) | **No free workers**; smallest paid worker $7/mo | Free Postgres **expires after 30 days** |
| Fly.io | No free tier for new orgs (2h machine trial) | Process groups, always-on machines (~$2.19–6.70/mo each) | Managed Postgres from ~$38/mo; self-hosted cheaper |

Conclusions:

- **[V]** There is no free way in 2026 to run a public, always-on webhook
  reliability demo with a persistent worker and durable Postgres. Free
  tiers exist only for request-scoped web services that spin down — which
  would make automatic retries stop while idle, i.e. a demo that fails at
  its one job.
- **[V]** Railway Hobby is the cheapest coherent option that runs the web
  service, worker and Postgres in one project with a private network
  (~$5–10/mo at demo scale). Render works at ~$13–20/mo with better
  dashboard clarity but coarser pricing steps. Fly.io is viable but more
  configuration for the same result.

Sources:
- https://www.devtoolreviews.com/reviews/fly-io-vs-render-vs-railway-docker-workers-2026 (checked 2026-12-08)
- https://ownkube.io/compare/railway-render-fly-io-free-tiers (checked 2026-12-03)
- https://pethost.dev/blog/railway-vs-render-vs-fly-io-pricing/ (checked 2026-10-25)
- https://kaviosoftware.com/blog/railway-vs-render-vs-fly-io (checked 2026-11-28)
