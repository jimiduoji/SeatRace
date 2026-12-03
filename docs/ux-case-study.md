# SeatRace booking UI: UX case study

**Role:** solo designer and developer  
**Tools:** Figma ([file](https://www.figma.com/design/nKc1Vi6wNAO2ZIGsRURgAg/Seatrace): sketches, wireframes, design system, hi-fi screens, prototype), HTML/CSS/JS (working prototype in [`web/`](../web))
**Scope:** the attendee booking flow for a free campus event with limited seats

> Status: sketches, wireframes, design system, hi-fi screens and the working prototype are done. The usability sessions in section 10 are next; the results table stays empty until real sessions happen.

## 1. The problem

The SeatRace backend already guarantees two things: the last seat goes to exactly one person, and a retried request with the same `Idempotency-Key` returns the original order rather than a second one.

Users can't see either guarantee. When a popular event opens, a student on a weak signal taps "Book," the spinner hangs, and they do what everyone does: tap again, refresh, or switch to another app. Each of those can turn into a double booking, a lost booking, or a support message reading "did I get in?"

**Design goal:** make the backend's guarantees *felt* in the interface, so a user with a bad connection still ends up knowing, with certainty, whether they have a seat.

## 2. Who it's for

**Maya, second-year student, booking on the train.**  
Has one bar of signal between stations. Heard the event will fill in minutes. Taps fast and doesn't read long text. Her fear is "I tapped, it froze, and now I don't know if I'm in."

**Theo, student-org volunteer at the door.**  
Checks tickets on a printed list or his phone. Wants a short code he can read aloud, and no one turning up with two tickets under one name.

Secondary: anyone using a screen reader, keyboard only, or system dark mode. These are treated as requirements, not extras (section 8).

## 3. Journey map (Maya)

| Stage | Doing | Thinking | Feeling | Design response |
| --- | --- | --- | --- | --- |
| Arrive | Opens the link from a group chat | "How many are left?" | Rushed | Seat count is the biggest thing on screen; no login, one field |
| Decide | Types her name | "Is this the name they'll check?" | Unsure | Label says *Name on ticket*, hint says it's shown at the door |
| Submit | Taps **Claim my seat** | "Come on…" | Anxious | Button shows progress immediately; a second tap does nothing |
| Wait (bad signal) | Stares at spinner | "Should I tap again?" | Panicked | Status line says *we're resending the same request, you won't be booked twice*, with a countdown |
| Outcome | Sees ticket or sold-out | "Am I in or not?" | Relief / disappointment | One unambiguous screen per outcome, focus moved to its heading |
| After | Screenshots ticket, adds to calendar | "Don't lose this" | Calm | Short ticket code, copy button, `.ics` download, ticket survives a refresh |

## 4. User stories

- As an attendee, I want to see how many seats are left so I can decide whether to try.
- As an attendee on a bad connection, I want the app to retry for me without booking me twice.
- As an attendee who refreshed mid-booking, I want to finish that same booking instead of starting over.
- As an attendee who missed out, I want to be told clearly that nothing is held under my name.
- As a screen-reader user, I want every outcome announced and focus moved to it.
- As a door volunteer, I want a short code that's easy to read aloud.

## 5. Prioritization (MoSCoW)

| Must | Should | Could | Won't (this version) |
| --- | --- | --- | --- |
| One-field booking form | Live seat counter (polls every 4 s) | Waitlist / notify when a seat frees up | Payments |
| Safe automatic retry with the same key | Copy ticket code | Seat map | Accounts and login |
| A clear screen for every server outcome | Add to calendar (`.ics`) | Share ticket image | Organizer dashboard |
| Resume an interrupted booking after refresh | First-visit explainer | Push notifications | |
| WCAG 2.2 AA | Dark mode | | |

Waitlist is a "Could" because the API has no cancellation path, so a seat never comes back today. Showing a "notify me" button that can't fire would be a fake affordance.

## 6. The flow

```mermaid
flowchart TD
    A[Open event link] --> B{Seats left?}
    B -- 0 --> SO[Sold-out screen]
    B -- yes --> C[Enter name]
    C --> D{Name empty?}
    D -- yes --> E[Inline error, focus field] --> C
    D -- no --> F[Save booking key on device, lock name]
    F --> G[POST /orders with key]
    G -- no response --> R{Retries left?}
    R -- yes --> W[Countdown: same request again in 1s, 2s, 4s] --> G
    R -- no --> X[Can't reach server: Try again uses same key]
    X --> G
    G -- 201 --> T[Ticket: You're in]
    G -- 200 --> TR[Ticket + 'you were booked once, not twice']
    G -- 409 sold_out --> SO
    G -- 409 key_reused --> KR[Booked under another name: start fresh]
    G -- 404 --> NF[Event not found]
```

### Every server answer has exactly one screen

| Server says | User sees | Primary action | Why |
| --- | --- | --- | --- |
| `201` new order | Ticket: **You're in.** | Copy code / Add to calendar | Celebrate, then help them keep it |
| `200` replay after a retry | Ticket + green note: *your connection dropped after the server saved your seat… booked once, not twice* | Same | Turns the scariest moment into proof the system works |
| `200` replay, no retry (e.g. resumed after refresh) | Ticket + *you'd already claimed this seat* | Same | No false alarm |
| `409 sold_out` | **Sold out. Someone got the last seat first.** + *nothing is held under your name* | Check the count again | Closure; nothing to cancel |
| `409 key_reused` | **This booking was already made under another name** | Start a fresh booking | Explains it without blaming the user |
| `404 event_not_found` | **We can't find this event** | (check the link) | Form is hidden; nothing to submit |
| No response ×4 | **We couldn't reach the server** + *Try again sends the exact same request* | Try again | Honest uncertainty, safe next step |
| `5xx` | Treated like no response, then *Something went wrong on our side* | Try again | Retrying is safe because of the key |

## 7. Key design decisions

**1. Lock the name while a booking is unresolved.**
The idempotency key belongs to one name. If Maya edits her name after a lost response, the retry would come back `409 key_reused` even though she may already hold a seat. So the field becomes read-only with a lock icon and a one-line reason. Escaping is still possible ("Use a different name instead"), and the copy warns that a seat may already be held under the old name.

**2. Save the key before sending.**
The key is written to `localStorage` before the first request. If the tab is closed mid-request, reopening the page offers **Finish my booking**, which sends the same key. In demo mode this storage is in memory only, because the simulated server resets on reload too.

**3. Honest scarcity.**
No countdown timers or "12 people are looking at this." The count comes from `GET /events/{id}`. The strip of seat blocks and "*N seats claimed since you opened this page*" show momentum using only numbers the server actually returned.

**4. Race replay** *(the part I'd show first)*.
A collapsible log of what the phone and the server said to each other: request, lost response, retry with the same key, `200 replay`. Most users will never open it. For a curious user, a teammate, or a reviewer, it turns an invisible backend property into a story you can watch.

**5. Edge-case lab** *(demo mode only)*.
Buttons to drop the next response, go offline, unleash 30 rival bookers, leave one seat, or pre-claim the booking key under another name. I built it so I could design every error state from the real thing rather than from imagination. It also lets a usability-test moderator trigger a failure on cue.

## 8. Accessibility (WCAG 2.2 AA)

| Criterion | How it's met |
| --- | --- |
| 1.4.3 Contrast (minimum) | Every text/background pair is at least 4.5:1 in both themes (lowest: accent on paper, 4.71:1). Checked with a script, values in `design-system.md` |
| 1.4.1 Use of color | Stock warnings use an icon + text ("Only 3 left"), errors use a heading + ⚠, not color alone |
| 1.4.10 Reflow | Single column down to 320 px; no horizontal scroll |
| 1.4.12 Text spacing | No fixed heights on text containers |
| 2.1.1 Keyboard | Everything is a native `button`, `input`, `details`, or link |
| 2.4.1 Bypass blocks | "Skip to booking" link |
| 2.4.3 Focus order / 3.2.2 | After any outcome, focus moves to the result heading (`tabindex="-1"`) |
| 2.4.7 / 2.4.11 Focus visible | 3 px outline with offset, never removed |
| 2.5.8 Target size | All controls at least 44 × 44 px; primary button 56 px tall |
| 3.3.1 / 3.3.3 Error identification | Inline error linked with `aria-describedby`, `aria-invalid`, focus returned to the field |
| 4.1.3 Status messages | Retry countdown in a `role="status"` region; seat thresholds (5 left, last seat, sold out) announced once each, not on every poll |
| Motion | All animation disabled under `prefers-reduced-motion` |
| Forced colors | Seat blocks and ticket keep visible borders in Windows High Contrast |

## 9. Success metrics and tracked events

The prototype emits these events (visible in the lab panel, `window.seatraceEvents`). A real build would forward them to an analytics tool.

| Metric | Definition | Events | Target |
| --- | --- | --- | --- |
| Booking success rate | succeeded ÷ submitted, excluding sold-out | `booking_submitted`, `booking_succeeded` | > 95% when seats remain |
| Silent recovery rate | successes with `attempts > 1` ÷ sessions with any `request_failed` | `request_failed`, `booking_succeeded` | As high as possible: each one is a support ticket avoided |
| Give-up rate | `booking_gave_up` ÷ `booking_submitted` | | Track by network type |
| Duplicate bookings | orders per person per event | server side | **0** (the whole point) |
| Validation friction | `validation_error` per session | | < 0.1 |
| Post-booking engagement | `calendar_added` or `ticket_code_copied` ÷ successes | | Baseline first |

Future instrumentation: session heatmaps on the result screens to see whether people find **Try again**, and click tracking on the Race replay toggle to see if anyone opens it.

## 10. Usability test plan

**Participants:** 5 students, at least one who uses a screen reader or keyboard only.  
**Setup:** phone, demo mode, moderator controls the Edge-case lab.  
**Tasks:**
1. Get a seat for yourself. *(baseline)*
2. Get a seat for a friend. Moderator turns on **Drop my next response** before the tap.
3. Try again after the moderator taps **Leave one seat** and then **Rush**.
4. Moderator turns on **Go offline**. Get a seat.

**Questions after each task:** "Do you have a seat right now? How sure are you, 1–5?" "Would you have tapped again?"

| # | Task | Finding | Severity | Change made |
| --- | --- | --- | --- | --- |
| | | *(to be filled in after sessions)* | | |

## 11. What I'd do next

- Run the five sessions above and update this page with real findings.
- Organizer view: live list of names and ticket codes, with check-in.
- Waitlist, once the API supports cancellations.
- Add `GET /events/{id}` metadata (title, time, place) so the page stops using sample copy in live mode.
