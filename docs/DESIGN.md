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
