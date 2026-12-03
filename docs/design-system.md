# SeatRace design system

Small on purpose: one page, a handful of components, tokens as CSS custom properties in [`web/styles.css`](../web/styles.css). Everything below works in light and dark (`prefers-color-scheme`).

## Color

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--paper` | `#f6f4ef` | `#111114` | Page background, like ticket stock |
| `--surface` | `#ffffff` | `#1b1b20` | Cards |
| `--surface-2` | `#efece4` | `#24242b` | Read-only inputs, sold-out card, code chips |
| `--ink` | `#16161a` | `#f4f2ec` | Text, primary button, ticket |
| `--muted` | `#55555f` | `#a9a9b5` | Hints, captions, input borders |
| `--line` | `#ddd9cf` | `#34343d` | Dividers, card borders |
| `--accent` | `#c2410c` | `#fb923c` | "Signal orange": scarcity, retries, your seat |
| `--success` / `-bg` | `#166534` / `#e8f5ec` | `#4ade80` / `#12261a` | Recovered-booking note |
| `--danger` / `-bg` | `#b91c1c` / `#fdecec` | `#f87171` / `#2c1515` | Errors |
| `--info` / `-bg` | `#1d4ed8` / `#e9effd` | `#93b4ff` / `#17203a` | Onboarding |
| `--focus` | `#1d4ed8` | `#93b4ff` | Focus ring |

Orange means "time matters" and nothing else: low stock, a retry in progress, your seat in the strip. It never means success or error, so its meaning stays sharp.

### Measured contrast (WCAG 2.2 AA needs 4.5:1 for text)

| Pair | Ratio |
| --- | --- |
| ink on paper (light / dark) | 16.42 / 16.84 |
| muted on surface (light / dark) | 7.37 / 7.38 |
| accent on surface (light / dark) | 5.18 / 7.58 |
| accent on paper (light) | 4.71 |
| white on accent (badge, light) | 5.18 |
| danger on danger-bg (light / dark) | 5.66 / 6.20 |
| success on success-bg (light / dark) | 6.35 / 9.14 |
| focus ring on paper (light / dark) | 6.10 / 9.17 |

## Type

System font stack for text (fast, familiar, no download on a bad connection). Monospace for numbers people compare or read aloud: the seat count, ticket codes, booking keys, timestamps. Numbers use `tabular-nums` so the counter doesn't jitter.

| Token | Size | Use |
| --- | --- | --- |
| `--step-4` | 3.5–5.5 rem (fluid) | Seat count |
| `--step-3` | 2–2.75 rem (fluid) | Event title |
| `--step-2` | 1.6 rem | Section titles, ticket heading |
| `--step-1` | 1.25 rem | Result headings, primary button |
| `--step-0` | 1 rem | Body; inputs never go below 16 px, so iOS doesn't zoom on focus |
| `--step--1` | 0.875 rem | Hints, captions, timeline |

## Spacing and shape

4-pt based scale `--space-1` … `--space-7` (0.25 → 3 rem). Radius `14px` for cards, `8px` for controls. One soft shadow, used only on the event card so it reads as the "object" on the page.

## Components

| Component | States | Notes |
| --- | --- | --- |
| Primary button | default, hover, pressed (scale 0.98), busy (spinner + "Claiming your seat…", `aria-busy`), reconnecting | 56 px tall; a busy button ignores taps instead of disabling, so focus isn't lost |
| Secondary / quiet / toggle buttons | default, hover, pressed; toggle uses `aria-pressed` + "· on" text | All ≥ 44 px |
| Text field | default, hover, invalid (`aria-invalid`, red border, ⚠ message), locked (read-only + lock note) | Hint and error both wired through `aria-describedby` |
| Stock flag | low (≤ 5), last (1), out (0) | Icon + text, announced once per threshold |
| Seat strip | open, taken, mine | Decorative (`aria-hidden`); the number carries the meaning |
| Result card | ticket, sold out, error, pending | Heading receives focus on render |
| Ticket | fresh ("You're in."), returning ("Your ticket") | Prints in with a clip-path reveal; perforation line |
| Timeline row | you, you (retry), network, server | Tone colors plus words, never color alone |

## Motion

| Interaction | Animation | Duration |
| --- | --- | --- |
| Count changes | number drops in | 420 ms |
| Result appears | rise 8 px + fade | 380 ms |
| Ticket appears | prints top-down | 600 ms |
| Seat taken | block shrinks to an outline | 400 ms |

Easing `cubic-bezier(0.2, 0.8, 0.2, 1)`. With `prefers-reduced-motion: reduce`, every animation and transition drops to 1 ms and the spinner stops spinning.
