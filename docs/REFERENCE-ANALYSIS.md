# DSH Task Board Reference Analysis

> Read date: 2026-11-26. Source-level reading: `dsh-taskboard@0.10.1` (cloader), `dsh-task-board@0.1.0` (scwlkq), `dsh-project-tasks` (hyper-open).
> All other plugins were read only at README/metadata level; such entries are marked "README-level" in this document.
> Purpose: to inform tradeoffs for our own `@local/task-board`, not to recommend a direct replacement.

## 1. Conclusion

| Reference | Maturity evidence | Positioning | Relationship to us |
|---|---|---|---|
| `dsh-taskboard` | npm 0.10.1; ~1,487 downloads in the past week; requires DSH `>=0.2.2-rc.3`, Node `>=24.9`; 60 test files | Agent-first execution board: human creates card → agent claims → human accepts; worktree, cron, DoD, execution reports, SSE | The most feature-complete "execution-oriented" reference; DSH version mismatch means it cannot be used directly as a dependency |
| `dsh-task-board` (scwlkq) | 2 stars; README declares DSH `0.1.0-rc.6`; early-stage project | Single-package durable board; Session bridge, Typert RPC, accept/reject/retry, round history | Lightweight-shape reference; old version, not recommended for direct installation |
| `dsh-project-tasks` (hyper-open) | 0 stars; created 2026-11 | Project-level three-column board + lifecycle + priority + review gate + auto-dispatch | The small "project-scoped" implementation closest to ours; usable as an interaction reference |
| Others | `deepseek-kanban` 4 stars, `dsh-taskflow` 1 star, `dsh-task-notice-board` early-stage | Automation/git, hierarchical tasks, task-session collaboration boundary | Single-point references, not adopted wholesale |

**Judgment: the DSH task board ecosystem has well-designed entries, but no true large-scale adoption.** `dsh-taskboard` is the most mature and most downloaded in this niche; `dsh-task-board` and `hyper` are lightweight references. Our differentiation remains **discussion capture + docs + origin/execution separation**, and we should not become a copy of an execution-oriented board.

## 2. Architecture comparison

| Dimension | `dsh-taskboard` | `dsh-task-board` (scwlkq) | `dsh-project-tasks` | Ours |
|---|---|---|---|---|
| Data | Global JSON ledger (`DSH_HOME/dsh-taskboard.json`); file lock + serial queue + temp-file fsync + rename | `storage-domain` persistence; Host service | `storage-domain`; Host is authoritative | One `.dsh/tasks/board.json` + docs per Workspace; atomic write + `.bak` |
| Host entry points | `tools` + `systemPrompt` + custom `/taskboard` route + SSE + execution/scheduling service | Host service + Typert RPC + Session bridge | Host + custom `/taskboard` route + SSE + auto-claim poller | `tools` + `systemPrompt` + exact `/api/task-board/*` routes; no custom public routes |
| Sessions | Creates/reuses an agent session per execution; worktree as convention; opening framework lines + task body injection; settlement watcher | Creates/reuses a session per round; Session bridge delivery | Creates/reuses a session per task; auto-dispatch starts the agent directly | One dedicated session per task (`sessionController`); the user opens the session; empty sessions are prefilled with the brief |
| State/protocol | 7 states + blocked marker; `ifVersion` mandatory; agent cannot mark done; cannot grab while held; project boundary | Task + round; accept/reject/retry; agent cannot mark done | 6 states + blocked side state; claim/session record | 6 states; AI cannot mark done; blocked requires a reason; review→in_progress requires a note; `in_progress` requires a session |
| Execution automation | Manual/cron; global concurrency cap; worktree/multi-repo mirror; DoD/report/diff | Manual start/stop; round evidence | auto-claim polling; reusable idle session | Manual; no auto-run, no automatic state changes |
| Client | React, SSE + revision gap recovery; localStorage filters/sort/collapse; five columns; project grouping; completed-column cap | React, snapshot poller (non-overlapping polling); slot/overlay | React, SSE; project-level; priority/archive | Plain JS + React, focus refresh; project selection persistence; five columns + abandoned filter |
| Security | Custom routes trusted at the server boundary; write routes perform Origin checks | Goes through Host service/official RPC | Custom routes; Origin checks | Goes through `/api`, owner-only; no unauthenticated routes exposed |
| Tests | 60: locks/recovery/staleness/execution recovery/scheduling/SSE/UI/security | Has tests; smaller in volume | Smaller | 33: core/host/client smoke/rich brief/project selection persistence/capability map |

## 3. Worth learning (by priority)

### P0 · Rich task brief (directly amplifies our differentiation)

`dsh-taskboard` injects two parts when opening an execution: the plugin framework lines (next step, acceptance protocol, worktree boundary) + the task body (description/prompt/comments/checklist). It is not just a single sentence of "go do this task".

Our current `openSessionWithBrief` has already been upgraded to a rich brief (P0 landed):

- Reads the task details + `background.md` / `plan.md`;
- Generates a "task snapshot" draft: meta information, fixed sections for background/plan, items to be filled in, execution requirements;
- When docs are missing, writes "not yet written" explicitly, never fabricates; each section is truncated, with the path given for the full content;
- Only empty sessions are prefilled, `whenDraftExists:'keep'` preserves the user's draft; the user still opens/sends it, it does not start automatically.

This is a low-cost, high-perception improvement, and it does not require execution automation.

### P1 · DoD/acceptance checklist + structured execution report

Reference: `dsh-taskboard`'s `taskboard_checklist` (item-by-item checking + evidence note) and `taskboard_execution_report` (summary/changed files/self-verification/artifacts/risks); cards in the to-accept column display `☑ n/m`, highlighted in red when not all items are checked.

We can start with:

- Add `acceptance: string[]` to tasks (or a checklist structure); maintainable in the create/edit form;
- Add `task_check` / `task_doc(kind='report')`, or add `acceptance` to `task_update`;
- Show completion progress in the details/board; prompt the unfinished items at review;
- The execution report as a structured section of `progress.md`, or a separate `report.md`;
- The AI still cannot mark done; the acceptor reads the report + checklist.

### P1 · revision/live refresh

Reference: `dsh-taskboard` catches up via SSE + revision gap; `scwlkq` uses a non-overlapping `SnapshotPoller`.

We currently rely on focus refresh + `load()` after each operation, so multiple tabs/background execution will see stale data. Suggestions:

- First add lightweight `rev` polling (e.g. 5–10s while the page is visible), or SSE (if the `/api` bridge supports streaming responses);
- The client detects a `rev` jump and re-fetches; avoid concurrent requests overwriting each other;
- Do not copy the reference plugins' unauthenticated `/taskboard` route; keep the security model `/api` owner-only.

### P1 · One execution per task + concurrency gate

Reference: `dsh-taskboard` puts the "state gate + execution record write + claim" into the same serial mutation, plus a global concurrency cap; `scwlkq` uses round records.

Our `session.provision` can currently be called repeatedly (a double-click/multiple tabs would rebind the session). Suggestions:

- Add "current execution session" semantics to tasks; an explicit "open new session" must be explicitly confirmed/replaced;
- Serialize provision in the service layer, returning "session already exists" instead of silently creating a new one;
- If a global session count limit is needed, add a configurable cap (reference default 3).

### P1 · Versioned optimistic concurrency

Reference: `ifVersion` is mandatory, every task write bumps version+1; on conflict the current version is returned.

We already have `expectedUpdatedAt`, board `revision`, doc `hash`, but `updatedAt` in milliseconds may collide. Options:

- Add a monotonic `version` to tasks, write operations must carry the version; keep `updatedAt` for display;
- Or keep using `expectedUpdatedAt`, but fall back to `revision` within the same millisecond.

### P2 · UI interaction details

- Completed-column cap/collapse (reference default 50, adjustable 10–500; search exempt);
- Filter/sort/collapse persistence (we already persist project selection);
- Double-click a card to go straight to the execution session (reference 250ms debounce, single click selects);
- Project group collapse/sticky headers; "assigned to me" filter;
- Create/edit two-column, slash completion, templates, import/export — as needed, do not do it all at once.

### P2 · Tests and protocol text

- Extract the system prompt protocol into a single constant + regression tests (reference `protocol-text.ts`);
- Add crash/lock/staleness/SSE gap/concurrency tests (reference coverage of 60 tests);
- Add host E2E: real session creation, binding, recovery; we already have host tests and could add a smoke test with a real DSH session.

## 4. Not learning / not introducing for now

| Item | Why not |
|---|---|
| Automatic execution/auto-dispatch | Our product is "discussion capture + manual execution"; automatically starting an agent requires a new execution gate, concurrency, and failure recovery, beyond the current scope |
| worktree/branch/merge | Strong isolation depends on git conventions; our session isolation is sufficient for the current scenario; doing this requires a separate project |
| cron scheduling | DSH already has Schedules; if we do this it should integrate with `schedule_*`, not copy a scheduler |
| Auto-move to review | The reference uses "session ended without following the protocol" as a fallback; our states are explicitly driven, and automatic state changes would break the promise |
| blocked as a marker | The reference's `blocked` is a side state; our `blocked` is a state with history/reason; no refactor |
| Custom unauthenticated `/taskboard` route | The reference is trusted at the server boundary + Origin check; we use `/api` owner-only, which is safer, no regression |
| Multi-root/linked workspaces, external sync (ZenTao/TAPD), roles/group chat, attachments/templates/import-export | Enterprise collaboration/asset layer, not needed for the current single-developer scenario |
| Depending on `@deepseek-ai/*` + TS build | The reference's packaging depends on profile resolution; our local link cannot resolve it, so we chose zero-dependency JS; not changing unless we move to npm publishing + prebuild |

## 5. What we have landed / next steps

**Landed (after this reference review)**:

- Atomic writes with `fsync` (sync the temp file before rename), avoiding a zero-length ledger after power loss;
- Project selection persistence; an independent session per task; origin/execution;
- P0 rich task brief (fixed sections + items to be filled in + execution requirements + empty-session/no draft overwrite/no fabrication when docs are missing).

**Suggested order**:

1. **Rich task brief** (P0, directly improves the "discussion → execution" experience);
2. **DoD/acceptance report** (P1, the capability that most resembles a "mature task system");
3. **revision refresh + one-execution-per-task gate** (P1, reliability for multiple tabs/repeated clicks);
4. **Completed-column cap, filter persistence, double-click into session** (P2, UI feel);
5. worktree/scheduler only when "automatic execution" becomes a product goal.

## 6. Reference links

- [dsh-taskboard（cloader）](https://github.com/cloader/dsh-taskboard) · [npm](https://www.npmjs.com/package/dsh-taskboard)
- [dsh-task-board（scwlkq）](https://github.com/scwlkq/dsh-task-board) · [dshbase 页](https://dshbase.com/zh/plugins/dsh-task-board/)
- [dsh-project-tasks（hyper-open）](https://github.com/hyper-open/dsh-task-board)
- [deepseek-kanban-plugin](https://github.com/callmesoul/deepseek-kanban-plugin)
- [dsh-taskflow](https://github.com/Oak-liuhj/dsh-taskflow)
- [dshbase 插件目录](https://dshbase.com/zh/plugins/directory/)
- Mature product comparisons: [Linear Agent](https://linear.app/docs/linear-agent.md), [Linear Agent best practices](https://linear.app/developers/agent-best-practices.md), [GitHub Copilot coding agent](https://github.com/microsoft/vscode-docs/blob/284f20ec9cfc6589f9505c1a5895056e728d355d/blogs/2025/07/17/copilot-coding-agent.md), [Obsidian Tasks](https://github.com/obsidian-tasks-group/obsidian-tasks), [Claude Code todo tracking](https://code.claude.com/docs/en/agent-sdk/todo-tracking)
