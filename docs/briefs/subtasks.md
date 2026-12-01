# Subtasks — product brief

## Problem

A project owner working a broad task ("extend the OAuth provider matrix and add Apple support") keeps that task `in_progress` for days while the real work splits into independent deliverables — provider catalog, Apple client secret, rate limits, control-plane settings, tests — so the board cannot show which deliverable is blocked or done, a session's `todo_write` steps disappear when the session ends, and the decomposition lives only in prose.

Evidence (observed, not surveyed): the live `appbase-cordis` board holds 16 tasks (revision 196, last write 2026-11-27) — 1 `in_progress`, 5 `review`, 7 `todo`, 2 `done`, 1 `abandoned` — and only 24 of its 195 history entries are status changes, none of them `blocked`. `T-0002` has 73 progress lines, six phases (S0–S6), five review panels, and a single status change; it has been `in_progress` for 5.2 days, but its recorded activity is one 47-minute burst. The user reported that coarse parent tasks "indeed produce many subtasks" and asked for them to be tracked. There is no usage metric or interview set yet.

## Not doing

- Arbitrary-depth trees. One level only: it covers the observed decomposition and avoids tree UI, cycle checks, and recursive roll-up.
- Per-subtask execution sessions and documents. Subtasks are slices of the parent session's work; the parent owns its session and background/plan/progress documents. A subtask that outgrows this is promoted to a top-level task.
- A per-subtask `review` state or acceptance marker. Parent `review`/`done` remains the only human acceptance gate; this brief is about visibility and tracking, not item-by-item acceptance.
- Automatic parent status changes from child status. Status stays explicit; roll-up is display plus a write guard, never an auto-transition.
- Reparenting, dependencies, estimates, assignees, bulk actions, and drag-reorder in P0.
- Subtask cards in board columns by default. The board stays parent-only; children are managed in the task drawer.
- Per-subtask tags, priority, and documents in P0.
- Review/acceptance throughput — the observed review backlog (five tasks, 2.6-day median) is out of scope; this feature tracks work, it does not change acceptance speed.

## Success signal

Unit: parents that enter `in_progress` during the six-week window. Minimum n = 10; if fewer than 10 after six weeks, extend by two weeks, then the adoption signal fails.

Primary signal: at least 3 of the first 10 parents with two or more subtasks reach `review` within five days of their **first subtask being created**. Supporting signal: the per-child **abandonment rate is below 20%**; deferrals are reported separately because defer is guard-forced and never counts as completed. Visibility check: in a two-minute spot check, the owner can name the blocked or done child of three active parents without opening a document. Baseline comes from board `history` with a published script.

Do **not** use "zero active subtasks at review/done" (the guard makes it true), median dwell at n=1, or "child-title search returns the parent" (an acceptance test).

Kill or re-scope if fewer than 20% of parents entering `in_progress` carry two or more subtasks, or if the first 10 such parents show no completed subtask.

Verdict: BUILD (scoped P0 plus the four-week dogfood gate; evidence is qualitative, and the gate is the experiment).
