# Verification notes · 26 December 2026 UTC

All test orders were synthetic. The shared sandbox accumulates records. Compare IDs and changes in counts when reproducing a test.

| Check | Observed |
| --- | --- |
| Separate requests | 100 HTTP/2 POSTs with 18 concurrent requests finished in 3.631 seconds. All returned 202 with three jobs. All 100 distinct IDs appeared in the Events API. Delivery totals advanced by 300. |
| Short outage | Orders responded 500 then 200. Inventory timed out then returned 200. Email succeeded once. Restoring behavior was enough to recover both apps. |
| Extended outage | The Playground stored 100 payments and 300 jobs in 0.67 seconds. Orders exhausted all six attempts. The two healthy apps delivered all 200 jobs. |
| Replay | Replayed one from Events, then the remaining 99 from Incidents. The incident closed. A database check showed 100 Orders deliveries in cycle two, all other 200 in cycle one. |
| Private browser | Signed out, the overview API returned 401. A fresh login opened the workspace. On a 390 px viewport, the 25th row opened at the top, Back restored the scroll position, and Older moved the cursor by 30 events. |
| Keyboard and payload | Typed `ORD-82075` using the search shortcut and got one match. Selected refund and expanded the large payload to 120,145 formatted characters. The stored type was `playground.refund.created`. |
| Video | Played the deployed MP4 and sought to the final scene. The downloaded file matched the local original. |

The first HTTP client run stopped on a connection timeout. Its 21 stored requests were retained and delivered. The timed run used a new set of 100 order IDs. These are observations from one deployment, not a throughput or uptime guarantee. Mobile checks used Chrome viewport emulation.

The automated suite uses a disposable PostgreSQL database, HTTP receivers, simulated socket failures and unit tests. Run one suite per test database at a time because setup truncates tables. The final checks passed 73 server tests and 14 web tests, lint, type checking and both builds.

## Repeat run on the deployed build

- The timed HTTP/2 run accepted 100 independent requests in 3.792 seconds. All 100 IDs were distinct and matched stored records. All 300 delivery jobs completed.
- Inventory timed out after 5,010 ms. Receipts and Orders completed in 56 ms and 133 ms respectively. Inventory succeeded on its next attempt after the receiver was restored.
- In a separate Playground run, Orders returned 500 twice and then 200 for a single payment. The next batch stored 100 payments in 0.89 seconds. The browser connection dropped during monitoring. On returning five hours later all 100 failed Orders deliveries were still available. After one single replay and one bulk replay, each Orders job was in cycle two. All 200 healthy jobs stayed in cycle one.
- The 52-second captioned video uses the resulting live screens with edited timing, a guided pointer and close-ups. The five-hour wait is cut. The ingestion URL is hidden.
- A fast click on an already visible result used to lose its selection when the search timer fired. After the fix, immediate and delayed clicks both retained the search term and selected ID on the deployed site. The inspector showed all three deliveries in each check.
