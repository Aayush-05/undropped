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

The automated suite uses a disposable PostgreSQL database, HTTP receivers, simulated socket failures and unit tests. Run one suite per test database at a time because setup truncates tables. The final checks passed 73 server tests and 12 web tests, lint, type checking and both builds.
