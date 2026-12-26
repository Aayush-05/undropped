> **Early design notes, 23 December 2026.** This is a record of the build process. For the shipped behavior see [the README](../README.md), [architecture](../ARCHITECTURE.md) and [live checks](VERIFICATION.md).

# Design system

Defined before any screen was built (`web/src/styles/global.css` is the
source of truth; this document is the rationale).

## Color

Warm off-white surfaces, near-black ink, one brand accent. Semantic colors
are reserved for system states and never used decoratively.

| Token | Value | Use |
|---|---|---|
| `bg` | `#fafaf9` | application surface |
| `surface` | `#ffffff` | cards, list rows, panels |
| `subtle` / `subtle-2` | `#f4f3f1` / `#ededeb` | hover fills, segmented controls |
| `ink` | `#1c1917` | primary text |
| `ink-2` | `#5f5b56` | secondary text (≥ 7:1 on `bg`) |
| `ink-3` | `#857f78` | tertiary metadata (≈ 4.6:1 on `bg`) |
| `line` / `line-strong` | `#e7e5e2` / `#d3d0cb` | hairline / hover borders |
| `accent` | `#c2410c` | ember rust — the single brand color; links, primary actions, focus |
| `ok` | `#15803d` | delivered, healthy, resolved |
| `warn` | `#b45309` | awaiting retry, recovering, slow |
| `danger` | `#b91c1c` | failed, needs intervention |

Status is always rendered as **dot + label** (never color alone). Soft
tints (`*-soft`) exist for selected/hover backgrounds, not decoration.

## Typography

Inter Variable (UI) + JetBrains Mono Variable (identifiers, timestamps,
HTTP codes, payloads). Self-hosted woff2 — no external font CDN.

| Class | Size | Role |
|---|---|---|
| `text-2xs` | 11px | uppercase section labels, metadata, favicon-scale text |
| `text-xs` | 12px | table meta, status chips, mono data |
| `text-sm` | 13px | default body and table text |
| `text-base` | 14px | emphasized body |
| `text-lg` | 18px | page titles (compact, per brief) |

`font-variant-numeric: tabular-nums` on every count, code and timestamp so
columns of values align for comparison. Weight: 600 only for headings and
the wordmark; medium (500) for interactive labels; nothing else is bold.

## Spacing, lines, radii, elevation

4px base grid (Tailwind scale). Borders instead of shadows — cards are flat
1px `line`; only floating layers (dialogs, menus) get `shadow-overlay`.
Radii capped at 8px; most elements 4–6px. No nested-card ornament.

## Focus, motion, states

- Single global focus treatment: 2px ember outline, 2px offset — visible on
  every interactive element, including rows (`role="button"` + keyboard
  activation) and switches.
- Motion: 100–140ms color/opacity transitions and a 2s in-flight dot pulse;
  `prefers-reduced-motion` removes all of it.
- Every disabled action carries its reason (via `title`), per the brief.
- Delivery dots on event rows are backed by an `sr-only` text summary.

## Status vocabulary (single source: `src/lib/status.ts`)

| State | Tone | Label |
|---|---|---|
| delivered | ok | Delivered |
| awaiting retry | warn | Awaiting retry |
| failed | danger | Failed — needs replay |
| in flight | neutral, pulsing | In flight |
| incident recovering | warn | Recovering automatically |
| incident needs intervention | danger | Needs intervention |
| incident resolved | ok | Resolved |
| destination healthy / failing / paused / idle | ok / danger / neutral / neutral | |

## Brand mark

An open catch basin (ink bracket) holding an ember dot — an event, held.
Legible at 16px favicon; no clouds, shields, bolts or sparkles. Wordmark:
lowercase `undropped`, 600 weight, tight tracking.

## Refinement pass (post-review, 2026-12-23)

The first draft read as a generic admin tool. Changes made after the
owner's review, with rationale (before: `docs/screenshots/m2/`, after:
`docs/screenshots/m2-refined/`):

1. **A dominant focal point per page.** Overview now opens with a
   sentence-sized status headline ("alert-relay needs replay") with a
   18–20px semibold statement and a danger/warn/ok dot — the intervene-or-
   not answer lands before any statistic. Generic counts moved to the
   bottom strip.
2. **Brand accent separated from warning color.** `warn` moved from
   amber-orange `#b45309` to the distinctly yellower `#a16207`; ember
   `#c2410c` is now unambiguously *brand*, amber unambiguously *system*.
3. **Metrics derived from one dataset.** Destination stats, incident
   counts, and overview totals are all computed in
   `src/fixtures/derive.ts` from the same event list — the earlier draft
   hardcoded "842 delivered" beside a strip showing 27, which contradicted
   itself. Overview/destination/incident counts can no longer disagree.
4. **The final retry never lies.** An exhausted delivery's last attempt
   now reads "Retries exhausted" with "6 of 6 — limit reached" and
   "Terminal — will not retry until replayed"; previously every retryable
   attempt claimed "another attempt is scheduled".
5. **Events and deliveries never conflated.** The overview strip reads
   "10 events · 30 deliveries · 18 delivered…"; incident stats label
   events-affected separately from deliveries.
6. **Incidents as the signature screen.** Each episode is now a
   report-style block: destination title, four large tabular stats
   (affected / recovered / retrying / need replay), a 6px outcome bar, a
   plain-language recovery sentence, and a scoped replay action whose
   caption states the duplicate-safety rule.
7. **Attempt history as an aligned readout.** Attempts render as a
   bordered table (# / time / code / outcome + latency) instead of loose
   lines, with the delivery id shown as the stable idempotency key.
8. **Playground as a test bench.** Simulated destinations sit under a
   "Test environment" heading; send buttons respond with an honest
   inline notice (fixture mode — nothing is sent, links to outcomes come
   with the live pipeline) rather than dead disabled buttons.
9. **Accessibility hardening.** Tertiary ink darkened from `#857f78`
   (3.6–4.0:1) to `#6d6862` (≥5:1) after an automated contrast audit
   failed it at AA. Re-audit: every text element ≥4.5:1.
10. **Responsive hardening.** Overflow audited at 320/375/390/430/1440 —
    clean; critical incident counts and failure reasons wrap instead of
    truncating; simulator rows restructured so names never wrap
    awkwardly; payloads and long ids use `break-all` where needed.
11. **Designed loading and error states**, previewable via the fixture
    scenario switch (Active / Healthy / Empty / Loading / Error) —
    skeletons and a "stored events are safe while this view is
    unavailable" error panel.

## Final validation pass (post-review, 2026-12-23)

Root causes found and fixed rather than patched over:

1. **Screenshot "clipping" was a capture artifact, not an app defect.**
   Pixel analysis of the supplied PNGs showed ~7,900 app-content pixels
   touching the right capture edge while DOM audits showed no overflow:
   the harness scaled 1440px content for an assumed 800px window against
   a ~719px viewport. The harness now auto-fits the real window; new
   captures measure 0 edge-content pixels.
2. **Loading/error previews rendered active data** — the fixture store
   dropped the requested scenario when building the active dataset for
   those states. Fixed; each of the five states is verified distinct in
   the DOM.
3. **alert-relay's event filter was fiction** — seven events had
   deliveries to it that its own filter excludes. Those delivery rows no
   longer exist; the event detail discloses "filtered out for this
   event type" so filtering is visible, not silent.
4. **`attemptTimes()` walked backwards in time.** Every
   schedule-generated attempt history was reverse-chronological; the
   regression suite caught it. Fixed to T+0,+2,+6,+14,+30,+62s, and the
   "awaiting retry" fixtures were re-timed (4s/8s old) so their next
   attempts are genuinely in the future.
5. **A delivered fixture had no success attempt** — replaced with a
   truthful 4-fails-then-200 history.
6. **Historical vs current failures** read differently now: a healthy
   destination shows "previous failure — recovered", a failing one
   shows the live error.
7. **Attempt tables on mobile** stack identity (#, time, code, latency)
   and outcome on two lines instead of squeezing an unreadable outcome
   column; incident stats use fixed grids so alignment is stable at
   every width; retry countdowns render in a fixed, findable spot under
   the delivery header.
8. **Nine regression tests** (`web/src/fixtures/data.test.ts`) now pin
   the review's consistency rules: filters respected, chronology,
   no-attempt-before-receipt, status/attempt integrity, totals
   reconciliation, episode accounting, events-vs-deliveries
   distinction.
