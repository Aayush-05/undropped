# Undropped

**A customer paid. Did the store get the order?** Riya needs to answer that while someone is waiting. Then she needs to find the other orders affected by the same outage and recover them without sending a second receipt.

## What I learned

A store can keep a log and build a retry script for each provider. The catch is that the rules vary. [Stripe](https://docs.stripe.com/webhooks#automatic-retries) retries live events for up to three days. [GitHub](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries) leaves redelivery to the receiver. Once a request has missed the store entirely, searching its application logs can’t tell Riya what she missed.

[Hookdeck](https://hookdeck.com/docs/retries) already offers retries and manual recovery. [Svix](https://docs.svix.com/retries) explains the duplicate risk when the response gets lost. The question I kept coming back to was what a store engineer should see after opening a laptop at 9 a.m. A hundred red rows still make Riya work out which orders need help.

## One incident per affected app

This is the extra feature. A single failed attempt opens an incident. Later failures at that app join it, even if the events came from different sources. Each affected delivery counts once. During a short outage Riya can see progress and leave it alone. When retries run out, she can try one order, check the response and replay the rest together.

The distinction matters. In the demo, 100 payments create 300 deliveries. Only Orders goes down. The incident contains 100 affected orders even after six attempts each. Email receipts and inventory stay out of the replay. The event inspector still shows the initial failures after recovery.

## Designing for an interruption

The first version gave similar weight to counters, recent activity and the recovery action. I replaced that with one answer at the top, followed by the paths from the inbox to each app. Select an app to narrow the search. Search by the order number from the customer’s message, or press `/` in Events. On a phone the selected event gets the whole screen.

Orange marks an action. Red means something needs attention. Labels carry the meaning without color. I dropped decorative graphs, a separate marketing site and a rules editor. A short list of type prefixes covers this store. A browser alert works while the dashboard is open. An always-on paging service needs ownership, escalation and noise controls beyond this exercise.

## Next

Add reconciliation against a provider’s payment list. Undropped can only recover events it accepted. Reconciliation could find payments that never reached it. I’d measure time from a support message to identifying the order, time to clear the incident, and duplicate downstream actions per replay. A fast recovery that ships an order twice is a failure.
