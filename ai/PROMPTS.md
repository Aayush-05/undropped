# Working with AI

I used OpenCode with GLM 5.3 (Sarvam, max) for the original build and Codex with GPT-6 for the independent review and fixes. The quotes below are excerpts from the [OpenCode chat](sessions/opencode.txt). The [Codex chat](sessions/codex.txt) includes the later production checks. Estimated active work was 6–8 hours. The timestamps include breaks.

## The product decision · 5

> Explore incident grouping as the preferred additional feature.
>
> Instead of forcing Riya to investigate hundreds of individual failed deliveries, group related failures by destination and failure episode.

I wanted the recovery screen to answer how many orders still needed help. That made a destination’s failure episode the unit of recovery, with the event underneath for investigation.

## Where the model was wrong · 8368

> on playground i clicked on send 100 event and then i went to events it shows 50 events and why everything so slow

The completion report sounded confident, but trying the batch contradicted it. The first fix raised the list limit and still left a ceiling. The audit led to cursor pagination and a separate check that all 100 accepted IDs were actually present.

## A prompt I had to narrow · 900 and 1187

> Perform a focused design refinement pass before proceeding.

That still left me guessing whether the right edge was being cut off. I changed the request to isolate the cause before making another visual change.

> The latest screenshots appear to show content clipping on the right. Investigate whether this is an actual layout defect or a screenshot capture issue before modifying the layout.

The capture was the problem. The follow-up also caught a real issue with backwards timestamps in the attempt history.

## Pushing back on hosting · 172

> Before committing to paid hosting, evaluate a free-tier architecture using Vercel, Supabase PostgreSQL and Trigger.dev or Upstash QStash for durable asynchronous job execution.
>
> An always-on worker is an implementation choice, not an assignment requirement.

OpenCode had ruled out a free deployment by assuming a permanent worker. I asked it to reconsider the constraint. The deployed worker can stop between callbacks because the database owns the deadlines. Neon replaced Supabase when the existing account had no free project slot.

## Rules, tools and verification

> Do not fabricate research, tests, user feedback, metrics or completed functionality.

I used the opening directive as the project rules and the OpenCode build agent with milestone reviews. I asked Codex for an independent review because a passing local suite had missed a live delivery stuck for more than two days. Playwright, real HTTP receivers and Postgres made it possible to check what the UI claimed. The Sound skill blocked an attempted narration clip, so the walkthrough uses captions over the actual hosted application.

## Paxel coverage

I chose the assignment’s raw-session option. The [Paxel uploader](https://paxel.ycombinator.com/upload.sh) checked for OpenCode’s `session`, `message` and `part` tables. This build used `session_v2`, `session_message` and `session_part` and had none of those older tables. A Codex-only report would omit the original design, implementation and most of the steering. No report was generated, so there is no Paxel assessment to disagree with.
