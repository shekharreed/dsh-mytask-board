# Subtask baseline (pre-P0)

> Aggregate measurement only: no task titles and no document bodies. Method: [`scripts/subtask-baseline.mjs`](../scripts/subtask-baseline.mjs) against a real workspace board on 2026-12-01, window 2026-10-20 → 2026-12-01, board revision 196, last task update 2026-11-27.

## Results

| Metric | Value |
|---|---|
| Tasks | 16 |
| `todo` / `in_progress` / `blocked` / `review` / `done` / `abandoned` | 7 / 1 / 0 / 5 / 2 / 1 |
| History entries | 195 |
| Status changes | 24 (12.3% of history) |
| Status changes per task | median 1.5, max 5, 7 tasks with zero |
| Tasks that ever entered `in_progress` (six-week window) | 9 |
| Median dwell in `in_progress` | ~0h |
| Tasks that ever entered `review` / currently in review | 8 / 5 |
| Median review dwell | 2.6 days |
| Progress lines in total / largest progress document | 956 / 371 |
| Active tasks not updated for 7+ days | 0 (the board is 5 days old) |

## What it means for the signal

- **The six-week minimum n=10 is at risk.** Only 9 parents entered `in_progress` in the window, and the board has been dormant since 2026-11-27. The brief's n<10 branch (extend by two weeks, then fail adoption) is the right rule; the signal must start when P0 ships, not be back-dated.
- **Status upkeep is the primary threat.** 12.3% of history entries are status changes; seven tasks have none; the median task flips status 1.5 times while some have hundreds of progress lines. Per-item status is a new habit and it is the entire value of subtasks; if the dogfood shows the same ratio for children, kill the feature rather than add more UI.
- **The observed bottleneck is review, not `in_progress`.** Five tasks sit in review with a 2.6-day median; `in_progress` dwell is near zero because agents move work to review quickly. This feature does not fix review throughput; the brief now states review/acceptance throughput is out of scope, and the signal measures reaching review, not passing it.
- **The decomposition is prose-heavy.** 956 progress lines under 16 tasks, with one 371-line document, support the original problem: the work is already decomposed in prose, but not in a board-visible structure.

## What the baseline cannot show

The board has no subtasks, so per-child completion, abandonment, deferral, the visibility check, and per-parent status changes cannot be measured yet. Those are the first measurements after P0; the script is the same, with `parentId`-aware aggregates added in the P0 change.

## Decision

Proceed with the scoped P0; keep the six-week window and the n<10 branch; add the per-parent status-change and per-child abandonment/deferral counts to the post-P0 run; state review throughput as out of scope.
