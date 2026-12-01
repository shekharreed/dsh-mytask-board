# Subtasks — product and technical design (proposal)

> Status: proposal for `v0.3.0`, not implemented.
> Product brief: [briefs/subtasks.md](briefs/subtasks.md) (problem, not-doing, success signal, verdict).
> Scope: one level of subtasks under an existing task, across the board UI, agent tools, HTTP API, and storage.
> Review: this revision incorporates two adversarial review rounds. The main changes are a visibility-only problem, a measurable success signal, a defer exit that preserves I5, a bounded projection (≤50 total children), a drawer fed by `/task` and never closed by search, and the full write-path/guard inventory.
> Baseline: [SUBTASKS-BASELINE.md](SUBTASKS-BASELINE.md) (pre-P0 aggregates, six-week window, script).
> Review status: two independent adversarial reviews (product/UX and technical/architecture). No open P0. Paper score: 8.5–8.8 / A. The A+ gate (every dimension ≥9) requires the six-week dogfood evidence in the brief (≥10 parents entering `in_progress`, per-child abandonment/deferral counts, visibility checks, prompt token snapshot); A+ is not a documentation claim.

## 1. Recommendation

Add **one level of first-class subtasks** to the existing task model. A subtask is a normal task record with `parentId` set; it has its own status, title, description, order, blocked reason, history, and timestamps. The parent keeps the session and the background/plan/progress documents. The board stays **parent-only by default** and manages children in the task drawer. Subtasks have no `review` state: the parent's `review`/`done` remains the human acceptance gate. This design is about **tracking and visibility**, not per-item acceptance.

This is the smallest shape that solves the observed friction:

- **Durable decomposition** — subtasks survive sessions and appear on the board through the parent card (`3/5`, `1 blocked`, `last activity`).
- **Per-item status** — blocked work is visible instead of buried in `progress.md`.
- **Bounded complexity** — one level, no child sessions, no child documents, no tree UI, no auto status coupling.
- **No board noise** — columns and counts remain top-level; children are in the drawer.
- **Preserved product model** — task vs Session vs `todo_write` stays distinct (DESIGN §2.3): subtasks are durable project work; `todo_write` remains for in-session steps.

## 2. Why now: evidence and gaps

Observed on the live board in `appbase-cordis` (revision 196, last write 2026-11-27):

- 16 tasks: 1 `in_progress`, 5 `review`, 7 `todo`, 2 `done`, 1 `abandoned`. Of 195 history entries only 24 are status changes, none `blocked`; the board has been dormant for four days at review time.
- Several tasks describe whole subsystems: `T-0002` "extend the OAuth provider matrix and add Apple support", `T-0004` "complete the Admin user/session/Target surface", `T-0013` "Messaging product API and message status".
- `T-0002`'s `progress.md` records six implementation phases (S0–S6), five review panels, follow-ups, and gate decisions under one task — 73 progress lines and **one** status change. It has been `in_progress` for 5.2 days, but its recorded activity is one 47-minute burst.
- The user reported that coarse parent tasks "indeed produce many subtasks" and asked for them to be tracked.

What existing mechanisms do not cover:

| Mechanism | Scope | Why it is insufficient |
|---|---|---|
| `todo_write` | One session | Session-scoped; disappears from the board; cannot be handed to another session; no status, owner, or history. |
| `progress.md` | Parent task | Narrative only; no per-item status, no blocked filter, no completion count, no per-child read-back. |
| Sibling top-level tasks | Project | Loses the parent relationship, pollutes the board, and makes the parent's completion unclear. |
| Tags / title prefixes | Project | No status, no roll-up, no guard, no UI affordance. |

Cost of not solving: the board hides which part of a broad task is stuck; a new session repeats context because the decomposition lives only in prose; the stalled/updated surfaces show a broad task as one stale card while some of its parts moved.

## 3. Options considered

| Option | Shape | Verdict |
|---|---|---|
| A. Do nothing / rely on `todo_write` | Steps stay in the session | Rejected: session-scoped, invisible after the turn, no board status. |
| B. Checklist items only | Title + done flag under a parent | Rejected: no `in_progress`/`blocked`, no reason, no history; cannot express "waiting on a decision". |
| C. One-level subtasks, parent-owned session/docs, no child review | `parentId` on the task record | **Adopted** |
| D. Arbitrary tree | Parent/child at any depth | Rejected for now: tree UI, cycle checks, recursive roll-up, and mental overhead exceed the observed need. |
| E. Full child tasks (own session, docs, review) | Every child is a top-level task in disguise | Rejected: session/doc explosion, duplicate acceptance, board noise. |
| F. Separate subtask entity and tools | New store, new tools | Rejected: duplicates the task model and widens the public API without a new capability. |
| G. Auto-derived parent status | Parent status computed from children | Rejected: violates the explicit-status principle (DESIGN §2.5) and removes human control. |
| H. Per-child acceptance marker/review | A second acceptance gate per child | Rejected for P0: visibility is the observed pain; parent acceptance stays the only gate (brief "Not doing"). |

## 4. Data model

### 4.1 Record

`board.json` keeps one `tasks` array. A subtask is a task with `parentId` set:

```js
{
  id: 'T-0017',              // global, monotonically allocated; never dotted
  parentId: 'T-0002',        // null = top-level
  title: 'Apple client secret from .p8 + teamId',
  description: '',           // optional, ≤60-char title limit
  status: 'todo',            // subtask status set, see §5.1
  order: 2,                  // sibling order; top-level order is unchanged
  tags: [],                  // always [] on a subtask (P0)
  priority: null,            // always null on a subtask (P0)
  session: null,             // always null; the effective session is the parent's
  docs: [],                  // always []; documents belong to the parent
  origin: { kind: 'session', sessionId: '…', … },  // audited, same shape as today
  blockedReason: null,
  history: [ … ],            // create/status/update/promote/abandon entries
  createdAt: '…', updatedAt: '…', createdBy: 'user' | 'ai'
}
```

**Why global IDs, not `T-0007.1`:** the id is the document path, the tool argument, the API key, and the history key. A dotted id would break `isTaskId`, `docs/`, and every tool contract. The UI shows the relationship as a breadcrumb (`T-0002 › T-0017`); the id stays opaque and stable. If a dotted display is wanted later, it is a presentation-only derived ordinal.

**Invariants** (enforced in `src/core/board.js`, on **every write path**, not only in the UI or tool schemas):

| # | Invariant | Enforcement |
|---|---|---|
| I1 | One level: a subtask's parent must be top-level (`parent.parentId === null`) | create + normalize; reject `invalid_input` |
| I2 | The parent exists in the same board; no self-parent; no cycle | create; repair on load |
| I3 | A subtask has `session: null`, `docs: []`, `tags: []`, `priority: null` | `assertTopLevel(board, id)` used by create, update, `bindSession`, `unbindSession`, `provisionForTask`, and every session patch; field rejection in core, not only in tool schemas |
| I4 | Subtask status ∈ `todo, in_progress, blocked, done, abandoned`; never `review` | subtask transition tables |
| I5 | A child `in_progress` requires the parent's session; a parent cannot be unbound while any child is `in_progress` | update + `unbindSession` guard |
| I6 | Parent in `review`, `done`, or `abandoned` ⇒ every child is `done`/`abandoned` | parent transition guard, checked **for every transition to `review`/`done`** (including `todo → done`) |
| I7 | While the parent is `review`/`done`/`abandoned`, a child cannot move to an active status, and no child can be created | child update + create guard |
| I8 | Per parent: at most **15 non-abandoned** children (`todo`/`in_progress`/`blocked`/`done`) and at most **50 total** children; warn at 8 non-abandoned; `abandoned` is excluded from the 15 but counts toward the 50 | create + every transition from `abandoned`/`done` into an active status; abandoned do not count toward 15 but count toward 50 |
| I9 | A parent update never silently changes child records; only `abandoned` **with `cascade: true`** cascades, and `defer` is the dedicated child-rewriting exception | core cascade/defer in one clone + one revision |
| I10 | `counts` are top-level; `subtaskCounts` are aggregate; no double counting | projections |
| I11 | A child change does not rewrite the parent's `updatedAt`; roll-up and `lastActivityAt` are derived | update code |
| I12 | Every write path that can set status/session/docs re-checks I1–I11 | one guard module + write-path inventory (§14.1) |

**Field restrictions.** Tools *and* the HTTP action reject `session`, `background`, `plan`, `tags`, and `priority` on a subtask (`invalid_input`). The HTTP action is the real public API and runs the same core checks; a tool-schema rejection is a second line, not the only one. The UI hides those controls.

### 4.2 Projections

`taskSummary` adds:

```js
{
  parentId: 'T-0002' | null,
  blockedReason: string | null,          // needed by the child row
  lastActivityAt: string,                // max(task.updatedAt, max(child.updatedAt))
  subtaskCounts: { total, done, abandoned, blocked, active } | undefined
}
```

- Top-level tasks carry `subtaskCounts` and `lastActivityAt` from one `Map` pass per board read; subtasks carry `parentId`/`blockedReason` and omit counts.
- `taskDetail` adds `parent` (for a subtask; includes the parent's `session` as `effectiveSession`) and `subtasks`: **the `/task` route returns all children (≤50 by I8)**, while the `task_view` tool returns at most **20** active/blocked-first summaries plus `hasMore` to keep the model output bounded. `/task` children carry `recentHistory` (last five entries) for the row expander; the tool does not. The tool output also carries `subtaskIds` (all ≤50) so a child can be fetched after `hasMore`.
- `counts` in `/state` counts top-level tasks by status; add aggregate `subtaskCounts` by status for the header.
- `sessionTasks` resolves linked/originated tasks to their **top-level ancestor**, with this precedence: parent execution session first, then child origin; dedupe by parent id; return top-level tasks only, sorted by `lastActivityAt`. A session that only touched a subtask still shows its parent chip. If the top-level ancestor's only relation is a child origin (no execution session of its own), the chip opens the board rather than the child's origin session.
- `task_list`'s `counts` remain top-level; child rows are never mixed into the same page.
- `lastActivityAt` is the field the stalled filter, the "updated" sort, and the session chip order use; `updatedAt` stays the parent's own edit time (I11).

### 4.3 Migration and board version

- Bump `BOARD_VERSION` to `2`.
- `normalizeBoard` migrates v1 by setting `parentId: null` on every task; a v1 board is otherwise unchanged.
- A board with `version > 2` is rejected as `BOARD_CORRUPT` and **every route fails with HTTP 500**; it is not "read-only". The same is true when the published 0.2.x plugin meets a v2 board: its `version > BOARD_VERSION` guard throws before it can read or write anything, so it cannot drop `parentId`, but it also cannot abandon or export the board. Upgrade the bundle; the old plugin is not a safe reader.
- **Repair is a side-channel, not a board field.** `normalizeBoard` returns `{ board, repairs }`, where `repairs` is `[{ taskId, kind: 'invalid_parent' | 'depth' | 'self', message }]`. `BoardStore.readBoard` forwards that pair; `withBoard` never serializes `repairs` (it serializes `board` only). `/state` returns `repairs` to the UI, which shows a hint on the affected row.
- Invalid `parentId` links are cleared in memory. **No history entry is fabricated during a read.** On the next `withBoard` write, the store appends exactly one `kind: 'repair'` history entry per repaired task, bumps the revision, and persists the cleared links — even when the operation itself changed nothing.
- Status inconsistencies (for example a `done` parent with an active child) are **not** auto-repaired; the UI shows a repair hint and the write guards keep rejecting until the user resolves them.
- Tests cover v1 → v2 migration, version rejection, repair reporting, no `repairs` in `board.json`, and the one-repair-entry rule.

## 5. Lifecycle and roll-up

### 5.1 Subtask states (five, no `review`)

| From | AI can move to | User can move to |
|---|---|---|
| `todo` | `in_progress`, `done`, `abandoned` | `in_progress`, `done`, `abandoned` |
| `in_progress` | `blocked`, `done`, `abandoned` | `todo`, `blocked`, `done`, `abandoned` |
| `blocked` | `in_progress`, `abandoned` | `in_progress`, `abandoned` |
| `done` | — | `in_progress` |
| `abandoned` | — | `todo` |

The existing `canTransition(actor, from, to)` cannot express this: it has no scope and the top-level AI table forbids `done`. Add a scope flag and **four tables** — `TOP_UI`, `TOP_AI`, `SUB_UI`, `SUB_AI` — resolved inside `updateTask` from the target's `parentId`. The subtask AI table allows `todo → done` and `in_progress → done`; the subtask tables contain no `review`. Test every cell of all four tables.

- **AI may mark a subtask `done` — recorded decision.** This is completion of a work item, not acceptance; the human acceptance gate is the parent's `review` → `done`. The parent prompt still forbids `done`; the tool description and DESIGN §2.5/§7.1/§7.4 must state the split. The dogfood checks that this does not turn into micro-step child creation.
- `blocked` requires a non-empty `blockedReason`.
- `in_progress` requires the parent's session (I5). If the parent has no session, the write fails with `invalid_input` and the UI disables "Start" with "start the parent first".
- No child `review`: per-deliverable review would double the acceptance loop; the parent review is the acceptance unit.
- Every change writes history and a monotonic `updatedAt`; no hard delete.

### 5.2 Parent status guards

| Parent action | Condition | Result |
|---|---|---|
| **any** transition to `review` or `done` (including `todo → done`) | every child is `done`/`abandoned` | allowed; otherwise `INVALID_TRANSITION` (uppercase) with `activeSubtasks` |
| child active transition | parent in `review`/`done`/`abandoned` | rejected with `INVALID_TRANSITION` + `parentStatus` |
| create child | parent in `todo`/`in_progress`/`blocked` | allowed; in `review`/`done`/`abandoned` rejected |
| parent `abandoned` with active children | `cascade: true` present | allowed; otherwise rejected with `activeSubtasks` |
| parent `done → in_progress` | children stay terminal | allowed; then children can be reopened |
| parent `review → in_progress` (send back) | children stay terminal | allowed; then children can be edited |
| parent has active children and cannot pass review | **Defer open subtasks** | allowed when the parent is `todo`/`in_progress`/`blocked`; moves active children to a follow-up |

- **The guard lives in `updateTask` before any mutation**, not only in the transition table; `todo → done` is the path the table alone misses.
- **Status is never auto-derived.** The UI shows `3/5` and "ready for review" as hints; it does not move the parent.
- **Defer is all-or-nothing by design**: the guard is parent-level; a per-child defer would leave active children on the parent and not clear the guard. To drop one child, abandon or promote it.
- **Defer open subtasks** is the honest exit from the guard: a user action creates a new top-level follow-up task (`Follow-up: <parent title>` clipped to 60, description `Deferred from T-0002`, todo, no session/docs), copies the tagged progress into the follow-up's `progress.md` (docs-first), moves all active children to it, and returns one revision. If the doc write fails, the board is unchanged; the doc is reused on retry. **Defer preserves I5**: any `in_progress` child is first moved to `todo` with a `paused for defer` history entry (I5 has no session requirement for todo); `todo` stays todo; `blocked` stays blocked with its reason. The parent then has only terminal children and can be reviewed. `task.defer` is restricted at the API level to parents in `todo`/`in_progress`/`blocked`; the UI disables it under `review`/`done`/`abandoned`.
- **Abandon cascade is explicit and atomic**: with active children, the UI confirms and sends `cascade: true`; the core performs one clone, sets each active child to `abandoned`, writes one history entry per child, and bumps the revision once. Raw API calls and the AI cannot silently abandon children. This is the one confirmation exception to DESIGN §6.9's immediate-abandon + 5s undo; record the exception in DESIGN §6.9 (no silent divergence).
- The parent guard runs inside the same `withBoard` lock, reading children from the cloned board, so a concurrent child start and parent review cannot both commit.
- A parent with **all children abandoned** can be reviewed/done with a warning ("all subtasks abandoned"); this is allowed because the work was explicitly dropped.

### 5.3 Session and documents

- **Effective session** of a subtask = its parent's `session`. There is no child session and no child `session.provision`.
- **`session.provision`, `session.bind`, `session.unbind`, and every `session` patch in `task_update` call `assertTopLevel`.** A child id returns `invalid_input`. This closes the paths that bypass the tool schemas.
- **A parent cannot be unbound while any child is `in_progress`**: `task_update session:none` / `session.unbind` returns `INVALID_TRANSITION` with `activeSubtasks`. Without this guard I5 cannot hold after an unbind.
- **Documents** belong to the parent. `task_doc` with a subtask id returns `invalid_input` with the parent id: "subtasks have no documents; append progress to the parent T-0002".
- **Progress convention**: when the agent logs progress about a subtask, it appends to the parent `progress.md` with a `[T-0017]` prefix. The tool does not enforce the prefix; the prompt recommends it. `task_view` on a child returns the last five parent progress lines containing `[T-0017]`, so the convention is readable, not write-only.
- **Promote is atomic.** In one `withBoard` operation: write the promoted task's `progress.md` containing the copied `[T-0017]` lines (docs-first, DESIGN §3.5), then update the board: `parentId = null`, `order` at the end of the top-level list, a `promote` history entry on the child, and a `promoted` backlink entry on the parent. If the board write fails, the doc is an orphan under the same task id and is reused on retry; no cross-task path is written. The confirm dialog says the parent keeps its own log.
- `task_view` on a child returns `parent` with `session` (the effective session), so the model does not try to provision a child session.
- The session header chip and turn-tail row show the **parent**; a `3/5` roll-up and a blocked dot summarize children. No child chips.

### 5.4 Roll-up display

- `subtaskCounts = { total, done, abandoned, blocked, active }`; `active = todo + in_progress + blocked`.
- Progress is `done / total` plus `· N abandoned` (never silently shrink the denominator). When `total = 0`, show "no subtasks".
- Card and drawer show `3/5` and, when blocked > 0, `· 1 blocked` in the warning color.
- Header count remains top-level tasks; a secondary label shows `N subtasks`.
- The UI distinguishes "ready for review" (active = 0, parent `in_progress`) from "review/done" (parent status).
- `lastActivityAt` drives the stalled filter, the "updated" sort, and the session chip order; the card's hover time shows it.

## 6. Agent tools (still five)

| Tool | Change | Contract |
|---|---|---|
| `task_create` | add `parent?: string` | With `parent`: `status` must be `todo`; `session`, `background`, `plan`, `tags`, `priority` are rejected **in core**; **`createSession` must be absent or `false`** (a `true` value returns `invalid_input`); the doc-writing loop in `service.create` is skipped; max 15 non-abandoned / 50 total; parent must be active (`todo`/`in_progress`/`blocked`). |
| `task_list` | add optional `query` | Always top-level paging; `query` matches **id/title/description** of the top-level task or any child and returns the parent **only if the parent still satisfies `statuses`/`tags`/`session`**; `counts` top-level; add `subtaskCounts`, `lastActivityAt`, and `matchedSubtasks: { count, childIds }` (childIds ≤3). Children are read with `task_view`, not a second list mode. |
| `task_view` | parent returns `subtasks` + `subtaskCounts`; child returns `parent` + filtered progress | `subtasks` is capped at **20** active/blocked-first summaries plus `hasMore` and `subtaskIds` (all ≤50), so the model can fetch any child by id; the `/task` route returns all ≤50 for the drawer; child `recentProgress` = last five parent lines containing `[T-0017]`; `parent.session` is the effective session. |
| `task_update` | add `detach?: boolean` for promotion; guards | Promote only from `todo`/`done`/`abandoned`; reject attaching/reparenting (P1); child field restrictions; `assertTopLevel` for every `session` patch; parent unbind guard; cap check on restores. |
| `task_doc` | reject a child id | `invalid_input` naming the parent; no behavior change for top-level tasks. |

- **No new tool** is added: the five-tool prompt budget stays. If the schema grows past the token budget, compress the `task_list` description first and record the measured count.
- **`task_create` with `parent` never creates a session** — the current default `session:new` must be bypassed (`createSession: false`, `session: null`). A raw `task.create` action with `parent` and `createSession: true` must return `invalid_input` **before** any session is provisioned (the service option is not a board field).
- **`task_update`'s `status` enum gains `done`** so the model can complete a subtask. The service allows `done` only when the target has a `parentId` and `actor = ai`; on a top-level task it still returns `invalid_transition`.
- **Prompt rewrite, not append.** The current prompt says "you may advance a task at most to `review`; `done` must be confirmed by the user"; replace that sentence in `src/host/tools.js` and DESIGN §7.4 with: "Parent tasks advance at most to `review`; subtasks (`parentId`) may be marked `done`; the parent's `review`/`done` is still the user's acceptance. Create subtasks only when the user asks to split a task, not for every step." Update DESIGN §2.5/§7.1/§7.4 in the same change and record measured tokens for **both** budgets: the system-prompt section (≤120 words) and the five tool schemas (≤600 tokens). Measure with the Host's token meter (the same service the agent uses) and snapshot the counts plus the text hash in a test fixture; do not claim a count without the snapshot.
- **AI permissions**: write tools remain rejected for subagents; AI can `done` a subtask, cannot `done` a parent.
- **Errors**: reuse `invalid_input`, `invalid_transition`, `conflict`; the tool `errorText`/schema must render and declare `activeSubtasks`, `parentStatus`, `parent`, `limit`, and `field` — new detail fields are otherwise invisible to the model. When a parent transition is blocked by active children, include `exit: 'defer'` and `hint: 'ask the user to defer open subtasks'` so the model has a path.
- **Conflict**: a child update carries the child's `expectedUpdatedAt`; the parent guard reads children at write time under the lock. No new conflict type.
- **Search semantics are shared with the UI** (one core predicate): **id/title/description** of the top-level task or any child; the tool and `/state?query` must not diverge, and both return `matchedSubtasks: { count, childIds }` (childIds ≤3, count full).

## 7. HTTP API

| Method | Path | Change |
|---|---|---|
| `GET` | `/api/task-board/state?workspaceId=&query=` | Top-level only; optional server-side `query` (debounced by the client) matching **id/title/description** of the top-level task or any child; each top-level task carries `subtaskCounts`, `lastActivityAt`, and `matchedSubtasks: { count, childIds }`; response adds aggregate `subtaskCounts` and `repairs`. No `parent` parameter; children are read from `/task`. |
| `GET` | `/api/task-board/task?workspaceId=&id=` | **New** exact owner-only route for the drawer: `{ task, capture, subtasks, parent, revision }`. `subtasks` is bounded by I8 (≤50 total) so no pagination is needed; active/blocked first, then todo, done, abandoned; each child carries `recentHistory` (last five) for the expander. |
| `GET` | `/api/task-board/session?sessionId=` | Returns top-level ancestors of linked/originated tasks (parent execution session first, then child origin; deduped), sorted by `lastActivityAt`, not children. |
| `POST` | `/api/task-board/action` | `task.create` payload gains `parent`; a `parent` + `createSession: true` combination is `INVALID_INPUT`; `task.update` accepts `detach: true` (promote; the tool uses the same name); `task.status`/`task.update` apply the parent guards and the `cascade: true` requirement for abandon; new `task.defer` moves active children to a new follow-up task (UI only, user actor, parent in `todo`/`in_progress`/`blocked`); it requires `expectedRevision`, pauses `in_progress` children, and copies the `[T-id]` progress lines to the follow-up's `progress.md`. |

- Existing routes are unchanged; the new route is exact, owner-only, and follows the same `ok/error` envelope.
- `task.defer` requires the user actor (HTTP/UI); the agent tools do not expose it (a defer is a user decision). It requires `expectedRevision`, creates the follow-up as a top-level task, returns `{ task, followUp, revision }`, pauses `in_progress` children to `todo` with history, and copies the tagged progress lines.
- The old client (0.2.x) and the old Host cannot run against a v2 board: the Host throws `BOARD_CORRUPT` and every route returns 500; there is no read-only mode. Upgrade the bundle; the board file is not rewritten by the old code.
- Errors keep the existing codes: `INVALID_INPUT` 400, `INVALID_TRANSITION`/`CONFLICT`/`REVISION_CONFLICT` 409, `NOT_FOUND` 404. The transition guard must throw the uppercase `INVALID_TRANSITION` code; lowercase falls through to HTTP 500.

## 8. UI and interaction

### 8.1 Board

- Columns, counts, filters, and sorting remain **top-level only**.
- A parent card adds one roll-up line: `3/5` with a small progress bar or dots, and `· 1 blocked` in the warning color when a child is blocked. No child cards in columns.
- The stalled quick filter and the "updated" sort use **`lastActivityAt`**, not the parent's `updatedAt`; a parent whose child moved is not shown as stalled.
- Search is server-side (`/state?query=`), debounced 200 ms with an `AbortController`; it matches **id/title/description** of the parent or a child, and a child match returns the parent with a "matches a subtask" hint (from `matchedSubtasks`). **Remove the local text filter** so there is no double filtering; status/tag/sort stay local.
- `allTags` comes from an **unfiltered** `/state` response (fetched on workspace change and after mutations) so the tag chips do not shrink while typing. Do not derive tags from the query result.
- **No card-level add button.** The card is already `role="button"` with a nested session button; another nested control would break keyboard/touch semantics. Adding a subtask is done from the drawer header only in P0. A card menu can add it in P1.
- A board-level toggle "Show subtasks" is **P1**; if added, children are indented under the parent and not counted in column totals.
- A parent whose only active work is a blocked child stays in its own status column but carries the warning dot; do not move it to the blocked column.

### 8.2 Detail drawer

Tabs: **Overview / Subtasks (n) / Documents**. The signed Activity tab is **not** part of this change or its tab order; it remains a separate signed gap (record it in the implementation plan rather than claiming it). If it is present, place it after Documents.

```
┌ T-0002 · Extend the OAuth provider matrix and add Apple support ─┐
│ [status] [tags] [priority]   [Defer open subtasks] [Submit for review] │
│ ▸ Subtasks  3/5 · 1 blocked · 2 abandoned                       │
│ + Add a subtask and press Enter                    [Add]        │
│ ┌────────────────────────────────────────────────────────────┐  │
│ │ ⛔ Rate-limit start/callback   [status ▾]  ▸  ⋯            │  │
│ │ ● Apple client secret          [status ▾]  ▸  ⋯            │  │
│ │ ○ Provider catalog             [status ▾]  ▸  ⋯            │  │
│ └────────────────────────────────────────────────────────────┘  │
```

- **The Subtasks tab header contains the Add subtask input**; there is no card-level trigger in P0 (the card is a single `role="button"`).
- **The drawer's task and children come from `/task`**, not from `state.tasks`. `selectedId` is set by the card and **never cleared by `load()`**; only an explicit close clears it. A server-side query may hide the selected parent from the board, but the drawer stays open with its `/task` data (origin, history, capture included).
- After every child mutation (add, status, promote, abandon, restore, defer) refetch `/task` **and** the board; the query is preserved; a post-action `load()` must not clear an in-flight query.
- Header shows `3/5 · 1 blocked · N abandoned` plus a `ready for review` hint when applicable.
- **Row order** is `blocked → in_progress → todo → done → abandoned`, then sibling `order`; done/abandoned are collapsed behind "Show N completed/abandoned" by default. The total is ≤50, so all rows are renderable when expanded; no pagination.
- Each row: a native `<select>` for status in P0 (a popover primitive is P1), title, blocked reason on a second line, and an **expander** showing description + the last five history entries. Disable `in_progress` in the select when the parent has no session, and require the inline reason editor before committing `blocked`; a disabled option carries a reason. Row actions: **Promote to task**, **Abandon**, **Restore**. No hard delete.
- **Block/reject reasons are captured inline**: a small editor in the row (textarea + Save/Cancel, Esc cancels, focus returns to the status control). Do not use `window.prompt`.
- The **single** add input sits at the top of the Subtasks tab, above the rows (there is no second entry point). Enter creates; empty/whitespace rejected; it shows `N/15` non-abandoned capacity and is disabled when **either** the 15 non-abandoned or the 50 total cap is reached (the hint names which); warn at 8 non-abandoned; failure shows an inline error, focus stays.
- Parent actions: **Submit for review** and **Done** are disabled with a reason when `active > 0` (`3 subtasks still open`); **Done** remains user-only. When `active = 0` and the parent is `in_progress`, show a "Ready for review" hint, not an automatic transition.
- **Defer open subtasks** is shown when `active > 0` and the parent is `todo`/`in_progress`/`blocked`; it asks for confirmation (it pauses `in_progress` children), creates the follow-up, moves active children, and offers "Open follow-up" in the toast. This is the honest exit instead of abandoning real work.
- When the parent is `review`/`done`: show a banner ("Parent is in review/done. Send it back to change subtasks.") and disable row status, add, promote, abandon, restore, and defer.
- **Restore parent and children in one transaction**: when the parent is `abandoned` with cascaded children, the restore action asks whether to restore the parent + children together; pre-check the 15 non-abandoned cap, restore up to the cap, report `restored N of M` if the whole set does not fit, and leave the rest abandoned (never a silent partial); one revision, one history entry per record.
- **Send-back mapping**: when a parent review is sent back, the banner asks which subtask failed and offers "Reopen subtask" for that row instead of reopening everything.
- The **Documents** tab stays parent-only; the session row stays parent-only.
- Empty state: "No subtasks. Split this task into durable pieces, or keep it as one card." with the add input.

### 8.3 Create, promote, and defer

- The New task dialog creates **top-level** tasks only; subtasks are created in the drawer header.
- **Promote to task** asks for confirmation, is enabled only for `todo`/`done`/`abandoned`, detaches (`parentId = null`), keeps the id and history, copies the `[T-0017]` progress lines into the new task's `progress.md` in the same `withBoard` operation, writes a backlink history entry on both tasks, sets `order` to the end of the top-level list, and shows a toast with an "Open task" action. The confirm dialog says the parent keeps its own log; a failed board write leaves an orphan doc under the same task id and is reused on retry.
- Promoting an `in_progress`/`blocked` subtask is rejected by the API; the UI explains "Finish or pause it first". Promoting under a `review`/`done` parent is rejected (the parent banner already makes the rows read-only).
- **Defer open subtasks** creates a top-level follow-up (`Follow-up: <parent title>` clipped to 60, todo, no session/docs), pauses `in_progress` children to `todo` with history, copies the `[T-id]` tagged progress lines into the follow-up's `progress.md`, moves all active children to it (the confirm lists them), and leaves done/abandoned children on the parent. The parent can then pass review; the follow-up is worked as a normal task.

### 8.4 Session chip and turn-tail

- The chip and the post-turn row show the **parent** task with `3/5`; when blocked > 0 they show a warning dot (`aria-label` includes "1 blocked subtask"). The chip order uses `lastActivityAt`.
- **Every surface gates `submitReview` on `subtaskCounts.active === 0`**: the turn-tail row and the drawer CTA (the current card has no separate primary action). With active children, the action is hidden or disabled with the reason and an "Open subtasks" action; never offer a transition that the guard will reject.
- No child chip or child turn-tail row.
- Clicking the chip opens the parent drawer; the turn-tail "Open task" opens the parent. If the parent has an execution session, the chip opens that session; if the only relation is a child origin, it opens the board instead.

### 8.5 Narrow screens, accessibility, i18n

- **Mechanism**: the client has only inline styles today. Add a `useMediaQuery('(max-width: 719px)')` hook (or an equivalent `matchMedia` listener) that switches the drawer to full-screen and stacks rows; do not claim responsive CSS that does not exist.
- **Entry and focus**: the only P0 entry is the drawer header's **Add subtask** control. Opening the drawer from a card focuses the Close button; choosing Add subtask focuses the input. There is no card-level trigger in P0. Trap Tab within the drawer (`keydown` cycling, or `inert` on the background where available), set `aria-modal="true"`, and return focus to the originating card on close.
- Each row is a list item with a focusable native status `<select>` labelled with the subtask title, a labelled add input, and a live region for add/status/defer results. The progress element has `aria-valuenow`/`aria-valuemax` and an accessible label.
- New locale keys in `en`/`zh` (no hardcoded copy): `subtasks`, `addSubtask`, `subtaskPlaceholder`, `readyForReview`, `subtasksStillOpen`, `parentInReview`, `promoteSubtask`, `deferSubtasks`, `subtasksBlocked`, `subtasksAbandoned`, `repairHint`, `showCompletedSubtasks`. Add them to both dictionaries and to the client-smoke label assertions.
- No new colors: reuse `--dsw-alias-state-*`, `--dsw-alias-label-*`, font-size tokens.

## 9. Management rules and edge cases

| Case | Rule |
|---|---|
| Max subtasks | 15 **non-abandoned** (`todo`/`in_progress`/`blocked`/`done`) and 50 **total** per parent; warn at 8 non-abandoned; `invalid_input` with `limit`; the cap is checked on create **and** on every restore/transition into an active status; defer/promote are the escape hatches |
| Cleared without completion | Count subtasks abandoned or deferred; it is a success-signal input, not a hidden cleanup |
| AI-created share | Record `createdBy` on subtasks; the dogfood reports the share created by the agent |
| Restore all | A parent abandoned with cascaded children offers one "Restore all children" action; one revision, one history entry per child |
| Promote | Only `todo`/`done`/`abandoned`; detach; include `parentId` in changed-detection; write a `promote` history entry; copy tagged progress atomically; backlink both tasks; no session |
| Defer | Parent `todo`/`in_progress`/`blocked`; user action; create a follow-up top-level task; pause `in_progress` children to `todo`; move active children; one revision; parent can then review |
| Parent abandon | With active children, require `cascade: true`; confirm in the UI (DESIGN §6.9 exception); one clone, one revision, one history entry per child; terminal children stay |
| Parent restore | `abandoned → todo`; children stay as they are (restore individually) |
| Parent review/done with active child | Rejected at write time; UI disables actions with a reason; defer is the exit |
| Parent unbind with an `in_progress` child | Rejected (`INVALID_TRANSITION` + `activeSubtasks`) |
| Parent `blocked` with a child `in_progress` | Allowed (the parent's blocker may be external); the UI shows both states |
| Child active under review/done/abandoned parent | Rejected; UI read-only banner |
| Create child under review/done/abandoned parent | Rejected |
| Reopen a child of a done parent | Reopen the parent first |
| All children abandoned | Parent may still be reviewed/done with an "all abandoned" warning |
| Invalid `parentId` on load | Clear in memory; expose `repairs`; next write appends one `repair` entry and bumps the revision; UI shows a hint |
| Status inconsistency on load | Do not auto-repair; show a repair hint; writes stay guarded until resolved |
| Duplicate child titles | Allowed; the id disambiguates |
| Long title/description | 60-char title limit as today; follow-up titles are clipped |
| Concurrent child start + parent review | The board lock serializes; the second write sees the invariant and returns 409 |
| Child progress | Append to the parent `progress.md`; `[T-0017]` prefix; `task_view` reads the last five tagged lines |
| Reorder children | P1 (up/down); P0 grouped order |
| Reparent a child | P1; P0 rejects attach/reparent (defer is the dedicated exception) |
| Hard delete | Never; abandon/restore only |

## 10. Performance

- `/state` returns top-level tasks only; 500 top-level tasks + 5,000 children stay a 500-row projection plus counts.
- `subtaskCounts` and `lastActivityAt` are computed in **one `Map` pass** over `board.tasks`; `captureMap` skips subtasks (no documents). Do not compute counts with a per-task `filter`.
- `countByStatus` counts **top-level only**; `nextOrder` is **parent-scoped**.
- `taskSummary` gains `parentId`, `blockedReason`, `lastActivityAt`, and `subtaskCounts`; `taskDetail` adds `parent`/all `subtasks` (≤50 total).
- The drawer loads its task and children from `/task`; at most 50 rows, all renderable when expanded.
- `task_list` computes captures for the **page only**, not the whole board before paging; `captureOf` stays sequential per document.
- Search runs server-side in one predicate over id/title/description of the parent and its children; the client debounces 200 ms and aborts stale requests. Search cost is `O(top-level × children)`, bounded by 15 active; no index in P0. The tag list comes from a separate unfiltered load.
- No polling: the board refreshes on focus/manual refresh as today; the existing `plugin-manager/changed`/turn events are unchanged.

## 11. Security and permissions

- All routes remain exact owner-only routes on the authenticated `/api` carrier; no new secrets, no new network calls.
- `parentId` is validated inside the board; it cannot reference another Workspace or a foreign id.
- Actor rules: AI can create subtasks (unless a subagent), update status up to `done`, and never `done` a parent; users keep `done` on parents and are the only actor for `defer`/`cascade`.
- Subagent writes stay rejected (`subagent_session`); reads stay allowed.
- The tool prompt and the UI both state the child-done/parent-review split, so a misleading tool result is not the only defense.
- Documents stay on the parent; no new document paths, no path traversal surface; promote writes only the promoted task's own `progress.md`.

## 12. Tests and acceptance

| Layer | Tests |
|---|---|
| Core (`src/core/board.js`) | create with parent; depth/self/cycle; 15 non-abandoned / 50 total; restore-over-cap; task_view cap 20; child field restrictions; **all cells of TOP_UI/TOP_AI/SUB_UI/SUB_AI**; AI `todo→done`; blocked reason; in_progress requires parent session; parent guard on **every** transition to review/done (including `todo→done`); child active under review/done; parent unbind with in_progress child; cascade with/without `cascade:true`; defer (pause in_progress); promote changes revision + history + progress copy; roll-up counts + `lastActivityAt`; v1→v2 migration; version rejection; repair reporting + no `repairs` in JSON + one repair entry + revision bump |
| Host service/tools | `task_create parent` (no session, no docs, no fields; `createSession:true` rejected); `task_list` child-title query with status/tag filters + `matchedSubtasks`; `task_view` children/parent + effective session + filtered child progress; `task_update detach`; `task_doc` child rejection; `session.provision`/`bind`/`unbind` child rejection; error `errorText` renders `activeSubtasks`/`parentStatus`; subagent rejection; `task.defer` |
| API | `/state?query=` by T-id (parent and child), title, description; `/task` includes `recentHistory`; actions with guards; `task.defer` user-only + `expectedRevision` + progress copy; restore-all; 400/409 bodies; owner-only 403; uppercase `INVALID_TRANSITION` never 500 |
| Client smoke | Pure `__test` helpers for row ordering, action-disabled state, and select-option gating (in_progress without parent session; blocked needs a reason); Subtasks tab, add input, native status control, expander, inline reason editor, defer, restore-all, review/done banner, promote, empty state, all new locale keys in both dictionaries. The stub-React harness cannot render the drawer; do not claim rendered coverage. |
| Tool/prompt snapshot | Tool descriptions and prompt section text snapshotted; measured token counts for **both** budgets (≤120-word section, ≤600-token tools) using the Host token meter; snapshot the text hash + counts |
| Baseline | `scripts/subtask-baseline.mjs` runs on the live board before P0 and after P0; the post-P0 version adds per-parent status changes, per-child completion/abandonment/deferral, and the six-week n count |
| E2E | Parent + 3 children → complete → review → done; blocked child surfaces; defer; promote; cascade abandon; parent unbind rejection; old v1 board loads; drawer stays open across a query |

**Acceptance checklist:**

- [ ] A parent card shows `3/5`, a blocked indicator, and does not look stalled while a child moves.
- [ ] Search for a child title returns the parent with a "matches a subtask" hint; the drawer stays open when the query hides the parent from the board.
- [ ] The Subtasks tab adds, starts, blocks, completes, promotes, abandons, defers, and restores without leaving the drawer, and refetches after each mutation.
- [ ] `Submit for review`/`Done` is impossible with an active child on the turn-tail, the card, and the drawer, from **any** source status; the reason is visible.
- [ ] A child cannot start when the parent has no session; the parent cannot be unbound while a child is `in_progress`.
- [ ] A child change under a `review`/`done` parent is rejected and the UI explains why.
- [ ] A parent abandon with active children requires `cascade: true`; the UI confirms; one revision.
- [ ] Defer pauses `in_progress` children and moves active children; the parent can then be reviewed.
- [ ] Every write is atomic, revision-guarded, and history-stamped; a v1 board migrates without data loss; repairs do not duplicate history and never appear in `board.json`.
- [ ] No new tool is added; both prompt budgets are measured and snapshotted.
- [ ] Narrow-screen, focus trap, keyboard, and screen-reader paths work for add/status/promote/defer.

## 13. Rollout

- **P0 — `0.3.0`**: model + invariants + migration; four transition tables; five tools; `/state` (query/repairs) + `/task` + actions (including `task.defer`); board roll-up + `lastActivityAt`; drawer Subtasks tab fed by `/task`, grouping, expander, inline reason; parent guards + defer; promote with atomic progress copy; i18n; tests. Dogfood on this workspace. The drawer ships **three** tabs (Overview/Subtasks/Documents); the signed Activity tab is a separate P0b gap and must not be claimed as delivered.
- **P1 — `0.3.x`**: reorder, re-parent, board "show subtasks", blocked-child filter, search highlighting, bulk actions, drag, popover row menu, per-child artifact/session if evidence demands.
- **P2**: dependencies between subtasks, estimates, assignees, auto-suggested subtasks from `plan.md`, per-subtask documents/sessions.

**Dogfood gate (six weeks):** the success signal in the brief. Kill/re-scope if fewer than 20% of parents entering `in_progress` use two or more subtasks, or if the first 10 such parents show no completed child. Deferral rate is tracked separately; a parent whose active children were deferred does not count as completed.

## 14. Risks and open questions

### 14.1 Write-path inventory (implementation guardrails)

There are eight write paths; only two share `updateTask`. Every one of them must run the core guards:

| Path | Guard |
|---|---|
| `createTask` (`task.create`) | parent exists/active/top-level; field restrictions; no session (`createSession:true` rejected); no docs; 15 non-abandoned / 50 total |
| `updateTask` (`task.update` / `task.status`) | scope-specific transition table; every review/done guard; child active-under-finished-parent; parent unbind guard; cap on restores; `detach` in changed-detection |
| `bindSession` (`session.bind`) | `assertTopLevel` |
| `unbindSession` (`session.unbind`) | `assertTopLevel`; reject while a child is `in_progress` |
| `provisionForTask` (`session.provision`) | `assertTopLevel` |
| `setTaskDoc` (`doc.write` / `doc.append`) | `assertTopLevel`; no child documents |
| cascade abandon / defer | one clone; `cascade: true` / user defer; one history per changed child; one revision; defer pauses in_progress |
| repair on load | no write during read; `repairs` side-channel; one `repair` entry + revision on the next write |

**Most dangerous assumptions (from the reviews):**

1. Guards live in one place — they do not; the eight paths above are the real surface.
2. Tool-schema rejection is enough — the HTTP action and the session routes bypass tool schemas; core checks are mandatory.
3. A v2 board is "read-only" under the old plugin — it is a 500 on every route, not a safe read.
4. The drawer can render children from `/state` — it cannot; `/task` must be refetched after every child mutation and the drawer must not close when a query hides the parent.
5. A child-title match is visible in the UI — only if `/state?query` and `task_list query` share one predicate; the client must use it.

### 14.2 Risks

| Risk | Mitigation |
|---|---|
| Board noise | Parent-only columns, counts, 15 limit, drawer-only management |
| Agent creates a subtask per micro-step | Prompt: subtasks only when the user asks to split; `todo_write` for steps; 15 limit; UI add only |
| Status ambiguity (child done vs parent acceptance) | No child `review`; explicit copy; parent review/done guard |
| Session confusion | Effective session = parent; `assertTopLevel`; promote for a real session |
| Token budget | Measure both budgets; snapshot descriptions; compress `task_list` first; no new tool |
| Migration/rollback | Version 2 gate; old plugin returns 500 (not read-only); upgrade; tests |
| Scope creep | P1/P2 list is frozen; no tree, no general reparent, no child docs in P0 |
| Repair ambiguity | Clear invalid links in memory; `repairs` side-channel; one repair entry on the next write; status inconsistencies surface, never auto-fix |
| Defer weakens the signal | Track deferral rate; deferrals never count as completed children; the success signal counts completed children only |
| Per-item status upkeep | The value depends on it; the dogfood signal counts completed children; if statuses stay stale, kill the feature rather than adding more UI |
| Fewer than 10 parents in four weeks | Extend the window by two weeks, then fail adoption; never judge on one or two parents |
| AI-created subtasks dominate | Report the `createdBy` share; the prompt says only on user request; the 15 cap bounds the damage |

### 14.3 DESIGN amendments required before implementation

The signed DESIGN is not silently changed by this proposal. The implementation change must update these sections in the same commit:

- §2.5 state machine: subtask state set, AI `done` on subtasks, parent guard on every review/done transition.
- §3.2 `board.json`: `parentId`, `BOARD_VERSION = 2`, migration and repair side-channel.
- §5.0 traceability / §10.1 acceptance: subtask rows and the invariant checks.
- §6.4 task drawer: the Subtasks tab and the row behaviors.
- §6.9 abandon: the cascade confirmation exception to the immediate-abandon + 5s undo rule.
- §7.1 tools: `parent`, `detach`, the `done` split, bounded child output.
- §7.3 capture: subtasks have no documents; parent progress carries `[T-id]`.
- §7.4 prompt: replace the "done is user-only" sentence with the parent/subtask split; record both token budgets.
- §10.3 test matrix and §12 decisions: subtask cases, defer, repair, restore-all, deferral metric.

### 14.4 Open questions for the product owner

1. AI-created subtasks — should the agent be allowed to create up to the 15 cap without a per-subtask user request, or should every subtask require an explicit ask? (The AI-done decision is recorded above: parent review remains the acceptance gate.)
2. Limits: 15 non-abandoned / 50 total, warn at 8 — accept, or choose 10/30?
3. Promote only from `todo`/`done`/`abandoned` — accept, or also allow promoting `in_progress` by first pausing it?
4. Parent `done` with all children abandoned — allow with a warning (recommended), or require at least one done child?
5. Progress entries for a subtask use `[T-0017]` in the parent `progress.md` — accept the convention, or add a per-subtask progress section?
6. Is the board-level "Show subtasks" toggle P0 or P1? (Recommended P1.)
7. Parent unbind with an `in_progress` child — reject (recommended, preserves I5), or auto-pause the children?
8. Defer open subtasks — is a dedicated follow-up task the right exit, or should the user be allowed to accept a parent with open children by cascading them to abandoned?
9. Restore-all — should restoring a parent also offer restoring its cascaded children in one action (recommended), or keep one-by-one restores?
10. (Duplicate resolved in item 1.)
