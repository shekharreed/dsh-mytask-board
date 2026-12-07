# DSH Project Task Board Plugin · Design

- Version: v0.5 (A+ signed-off edition)
- Date: 2026-11-26
- Status: four-dimension A+ sign-off passed (Product 9.0 / Tech 9.3 / UX 9.2 / AI collaboration 9.2; P0=0, P1=0)
- Review reports: [REVIEWS.md](REVIEWS.md)
- Nature: **design sign-off, not implementation acceptance**; all §4.8 spikes passing + §7.4 token measurement meeting target is the P0a1 start gate

**A+ Scorecard**

| Dimension | Score | Verdict | Report |
|---|---:|---|---|
| Product | 9.0 | A+ | `docs/REVIEWS.md` |
| Tech | 9.3 | A+ | `docs/REVIEWS.md` |
| UX | 9.2 | A+ | `docs/REVIEWS.md` |
| AI collaboration | 9.2 | A+ | `docs/REVIEWS.md` |

All four dimensions are ≥9, P0=0, P1=0. Sign-off conditions are in §4.8 spikes and §7.4 tokens; do not enter implementation before the spikes have been run.

**Main changes in v0.5**

- P0a split into P0a1 (hero loop, the dogfood starting point) / P0a2 (board usability); success signals unified at n=8, adding the value signal, maintenance decay, and retention mechanisms (turn-tail/stalled filter).
- Capture: 10 fixed headings go into the `task_create` description; the prompt adds "read the session first / mark open items"; UI first draft / to-be-completed / MVC; parser placeholder/alias fixtures.
- AI contract: write(progress) rejected, note deferred to P0b, query/counts/recentProgress boundaries, title/blocked/note validation, priority none/null, in_progress requires session.
- Tech: action switched to streaming + 256 KiB self-limit; session.bind ownership validation; connection optional; sessions.using source enhanced; mode/.bak/orphan/crash boundaries.
- UX: multi-task chip +N/refresh, drawer focus trap, font tokens, autosave edge cases, menu/accordion a11y, INDEX/project-switch tab alignment.

## 0. A+ Standard and Re-review Gate

A+ must satisfy all of the following at the same time:

1. **Product**: every P0a1/P0a2 feature traces back to a specific problem in §1.2; the main flow is closed-loop; non-goals are explicit; there are observable success signals, thresholds, time windows, and kill criteria; the product dimension is ≥9.
2. **Tech**: key mechanisms have source/contract evidence from the currently installed instance, or there is an executable spike gate; the Host↔Client channel, session binding, file consistency, security, and tests all have deterministic designs; no commitment treats "unverified" as "already true"; the tech dimension is ≥9.
3. **Interaction**: normal/empty/error/narrow-screen/keyboard/accessibility states are complete; both the main path and failure paths have a next step; no self-contradictory P0/P1; the interaction dimension is ≥9.
4. **AI collaboration**: tool schema/output/error, capture contract, permission constraints, and failure modes are executable; output is bounded; it will not induce task spam, fabricated documents, or unauthorized completion; the AI dimension is ≥9.
5. **No unresolved P0**; all P1 items are fixed or accepted in writing with a verification plan; §12 no longer has blocking open items.

Re-review method: the four reviews re-check this document item by item and must give "P0 closure evidence + score"; if any dimension is <9 or any P0 remains open, the document moves to the next version.

## 1. Problem, Users, Success Signals

### 1.1 Users and Scenarios

Target user: a single developer doing real project development with DSH (local machine, single user, Workspace as the project directory), with multiple sessions open at the same time.

`EVIDENCE: hypothesis`. The profiles below are inferred from the requirements discussion in this session and the way DSH is used; no user interviews have been conducted yet; §1.5 gives a low-cost validation plan and falsification conditions.

Typical scenarios:

- An approach is discussed in session A, but at implementation time you cannot find "what was decided back then".
- 5–10 things are in progress at once, scattered across different sessions, with no master table.
- A task moves to another session or another day, and the background has to be re-explained.
- You want the AI to take over, but the AI does not know the context.

### 1.2 Problems (ordered by pain)

1. **Project-level work has no single view**: sessions are linear, projects are multi-track.
2. **Discussion output is not reusable**: background, thinking, plan, and interaction logic stay in the chat log, and new sessions have to re-explain them.
3. **Tasks are disconnected from the execution site**: you know "what to do" but cannot get back to "where to do it".
4. **State is invisible**: you do not know which items are in progress, stuck, or awaiting acceptance.

### 1.3 Goals

- One versionable, migratable task ledger per project that the AI can read and write.
- Every task has status, tags, an execution session, and background/plan/progress documents.
- Three one-click paths: conversation→task, task→session, session→task.
- The AI creates/updates tasks in any session and structurally captures discussion output.

### 1.4 Non-goals (v1)

Multi-person collaboration/assignment/permissions; hours/estimates/burndown/milestones/dependency graphs; cross-project aggregation; automatically generating tasks from session logs; rich-text editor; hard deletion of tasks; dedicated mobile optimization; multiple Hosts concurrently writing the same project.

### 1.5 Success Signals and Validation Plan

`EVIDENCE: hypothesis`. The numbers are first-edition targets and will be calibrated after dogfood.

| Signal | Definition | Threshold / time window | How observed |
|---|---|---|---|
| Activation | First "create task from conversation" after installation | ≥6/8 participants have ≥1 task within 3 days; author <10 minutes | Local opt-in `stats.json` event counts (no network, no content) |
| Core loop | Tasks created in week 1 whose execution session was opened from the board within 24h | ≥60% (denominator = tasks created in week 1) | Local event counts |
| Value signal | Cold-start test: a new session completes a meaningful kickoff using only the task documents | ≥8 of 10 tasks pass | Manual spot checks + records |
| Retention | Tasks created in week 1 are still updated/completed in week 2 | ≥30% (denominator = week-1 tasks); week-2 active ≥4/8 | Local events + weekly follow-up |
| Capture quality | AI-created tasks reach MVC (§3.3) | ≥80%; tasks with empty background <10% (≥10 samples) | Spot-check 10 real tasks + cold-start test |
| Maintenance decay | Average review dwell / active tasks not updated for 7 days | review ≤3 days and pass rate ≥30%; active tasks not updated for 7 days <40% | Status duration of open board tasks |

**Validation plan**: 2-week dogfood, **n=8 (author + 7 DSH users, at least 5 external)**; a 15-minute interview each week; local logs require consent first, are not uploaded, and can be withdrawn; record "creation time, capture completeness, whether the user returned to the session from the board, whether updates continue in week 2". The denominator is uniformly "participants who completed first installation and entered the board panel", or annotated by task count. `stats.json` lives at `.dsh/tasks/stats.json` and stores only event counts, no task content; it is not committed to git by default (with a .gitignore hint).

**kill criterion (falsification condition)**: if <3 of the 8 participants complete one full loop in the first week (create task from conversation→board→open session→write documents), then **roll back the scope**: deliver only the capture-only version of "conversation capture + session binding" and stop investing in board decoration; if the capture MVC pass rate is <50%, fix capture first and do not ship the board. dogfood must start immediately after P0a1, without waiting for P0a2/P0b.

### 1.6 Difference from Existing Approaches (why not TODO.md / Issues)

- Ordinary TODO/Issues do not bind an "execution session" and do not automatically capture the background/plan/interaction logic from the conversation.
- The differentiating point of this design is the trio of **capture + session back-link + in-project file ledger**; the board is only a view, not the value itself.
- The cost is "one extra structural-capture step at creation time"; hypothesis 1 in §1.5 specifically validates whether this step is worth it.

## 2. Conceptual Model

### 2.1 One Sentence

Fish the things to be done in a project out of the conversation and turn them into task cards with status, tags, an execution session, and background/plan/progress documents; the files inside the project directory are the source of truth, and the AI can create cards, modify cards, and write documents in any session.

### 2.2 Model Diagram

```
Workspace (= one project directory)
└─ .dsh/tasks/
    ├─ board.json                 ← single source of truth for task data (docs[] is the only document index)
    ├─ INDEX.md                   ← derived view (P0b, can be disabled)
    └─ docs/T-0007/
        ├─ background.md
        ├─ plan.md
        └─ progress.md

Task T-0007
├─ status / tags / priority / order
├─ session  ───────────────▶ execution session (nullable, replaceable, navigable)
├─ origin   ───────────────▶ {kind:'session',...} | {kind:'board',...}
└─ docs[]   ───────────────▶ document index (background/plan/progress + note)
```

### 2.3 Tasks, Sessions, todo

| Concept | Scope | Lifecycle | Ownership |
|---|---|---|---|
| Task | Project (Workspace) | Long-lived, across sessions | Project files |
| Session | Session | One conversation | DSH session log |
| `todo_write` | Single session | Current work steps | DSH session log |

- A task is bound to one execution session by default; one session can be associated with multiple tasks.
- `origin` and `session` are separate: after opening a new session for execution, the origin is not lost.
- `todo_write` can still be used inside the execution session to list steps; there is no automatic sync.
- Status is advanced explicitly by a human/AI; the session's runtime state is only a hint.

### 2.4 Task Fields

| Field | Type | Description |
|---|---|---|
| `id` | `T-0001` | Auto-incremented within the project, stable; the document directory uses it |
| `title` | string | Imperative sentence, ≤60 characters |
| `description` | string | Card subtitle, 1–2 lines |
| `status` | enum | `todo / in_progress / blocked / review / done / abandoned` |
| `tags` | string[] | Free-form tags; namespaces recommended |
| `priority` | `P0/P1/P2/null` | Sorting and badge |
| `order` | number | Manual order within the same status column |
| `session` | `{id,title?} \| null` | Execution session |
| `origin` | `{kind:'session',sessionId,title,seq,at} \| {kind:'board',at}` | Origin; a board-created task has no origin session |
| `docs` | `DocRef[]` | `{kind,title,path,updatedAt,bytes,hash}`; `hash` is the document etag |
| `blockedReason` | string \| null | Required for `blocked` |
| `history` | `HistoryEntry[]` | Status/session/document metadata changes, cap 200; narrative progress goes only to `progress.md` |
| `createdAt/updatedAt/createdBy` | — | Audit, `by: user \| ai` |

`origin.seq` is for audit only (the session position at creation) and does not do message-level deep links (P2).

### 2.5 State Machine (Six States) and actor Permissions

| State | Semantics | Board position |
|---|---|---|
| `todo` (not started) | Created but not acted on | Column 1 |
| `in_progress` (in progress) | Advanced by a session or started by a person | Column 2 |
| `blocked` (blocked) | Waiting on a decision/dependency/external condition, **the reason is mandatory** | Column 3 |
| `review` (awaiting acceptance) | AI/person considers it done, awaiting acceptance | Column 4 |
| `done` (complete) | Acceptance passed | Column 5 |
| `abandoned` (abandoned) | Not doing it, history retained | Not in any column, filterable/restorable |

The reason `review` is kept: it is the only encoding of "AI delivers vs. human accepts"; without it, whatever the AI says is complete is complete.

**Transitions and actor**

| Current | Can go to | UI (user) | AI tool | Condition |
|---|---|---|---|---|
| todo | in_progress | ✓ | ✓ | Prompt to open/bind a session when there is none |
| todo | done | ✓ (backfill) | ✗ | Requires confirmation; AI can only review |
| todo | abandoned | ✓ | ✓ | Reason optional |
| in_progress | blocked | ✓ | ✓ | **Reason required** |
| in_progress | review | ✓ | ✓ | May attach an explanation; the AI main path |
| in_progress | done | ✓ | ✗ | Small tasks completed directly; AI forbidden |
| in_progress | todo | ✓ | ✗ | Return to not started (controlled unbind/pause) |
| in_progress | abandoned | ✓ | ✓ | Reason optional |
| blocked | in_progress | ✓ | ✓ | Unblocked, the reason stays in history |
| blocked | abandoned | ✓ | ✓ | — |
| review | done | ✓ | ✗ | Acceptance passed; write completedAt |
| review | in_progress | ✓ | ✓ | Sent back, explanation required; progress may be appended |
| review | abandoned | ✓ | ✓ | — |
| done | in_progress | ✓ | ✗ | Reopen |
| abandoned | todo | ✓ | ✗ | Restore |

**Hard rules**

- The initial status of `task_create` may only be `todo` / `in_progress`.
- **`in_progress` must have a non-empty `session`**: `task_create(status=in_progress, session=none)` returns `invalid_input`; `task_update`/`session.unbind` must not turn `in_progress` into a sessionless task (return to `todo`/`blocked` first).
- The AI tool's `status` enum **does not include `done`**; the service layer rejects it once more when `actor='tool'`, returning `invalid_transition` + `请让用户在界面验收` (please have the user accept it in the UI).
- `done` is written only by the UI's "acceptance passed", with history `by: user`.
- Every change writes `history`; an illegal transition returns the current status + the allowed targets.
- No automatic status coupling; no hard deletion.
- **Falsifiable/action interval**: <10% or average dwell >3 days → evaluate merging review into a `done + pending confirmation` flag (without adding a seventh state); 10–30% → keep review, add one-click accept/send-back and a stalled filter, then re-evaluate after two consecutive dogfood rounds; >30% and dwell ≤3 days → keep review and make it the default acceptance path.

### 2.6 Tags

- Free-form tags + recommended namespaces: `type:feature / type:bug / module:auth / source:ai`.
- `board.json.tags` registry: `{ colorHue?: number, group?: string }`; no hard-coded hex is stored.
- Filtering: P0a2 multi-tag **AND** + no tags; OR is P0b.
- v1 creates/applies tags; tag rename/delete/recolor is P0b (batch update).
- `priority` is a field, not a tag; the document explicitly avoids maintaining it in two places.

### 2.7 Task–Session Binding Optimization (A+ flow)

**Current state and root cause**

- The original design had `task_create` default to `session: current`, and the Host wrote the caller's `agent.session.id` directly into the task; the client's "create only" did not create a session.
- Cause: in the P0a1 stage, session creation on the Host side was unverified, so "bind the current session" was used as a fallback; this conflicts with the product requirement of "one independent execution session per task".
- Symptom: whichever session you mark a task in, the task binds to that session; the execution session and the discussion session are mixed together.

**A+ goals**

- A task = an independent execution session; the discussion session serves only as `origin` (the source).
- Create an independent session by default; use current only when the user explicitly asks to "do it in the current session".

**Flow**

1. In session A the user says "list X as a task" → the Host creates `T-0001` (origin=A), creates an independent session S in the same Workspace with the title `T-0001 · X`, and binds the task to S; default todo (in_progress only if the user asks to start).
2. The chip in session A shows `T-0001 · 独立会话` (independent session); clicking it opens S; when S is empty, pre-fill a **rich task brief**: task metadata + the fixed background/plan sections + to-be-completed items + execution requirements (first restate goals/constraints/open questions, then give a 3–6 step plan, then execute; use task_doc for progress, push to review at the end). Each brief section is truncated and the full content is given as a document path; when a document is missing, explicitly write "not written yet" and do not fabricate; do not overwrite a non-empty session or an existing draft.
3. "Create" on the board likewise creates the task + an independent session (without opening it); "Create and open" opens S.
4. Task detail shows both the origin session and the execution session; it supports opening a new session / rebinding / unbinding.
5. Creation failure: the task remains todo + no session + `sessionError`; do not silently bind the current session; offer retry/open new session.

**Rules**

- `task_create.session` has the enum `new/current`, default `new`; `new` is created and named by the Host calling `sessionController.create` + `workspaceRegistry.attachSession` + `sessionTitle.rename`.
- `task_update.session` still supports current/none; opening a new session for an existing task goes through `session.provision`.
- `/api/task-board/session` returns `relation: execution|origin|both`; clicking the chip of an origin task opens the execution session.
- A task's `origin` always records the discussion session; `session` records the execution session; the two are separate.

### 2.8 Project Capability Map Tab (optional)

- The Tasks panel gains a top-level Tab: `看板` (Board) / `项目能力地图` (Project capability map); the map is project-level material, not a task attachment.
- Each Workspace can associate one in-project `.html`/`.htm` in `board.json` (`map.path`), default `null`; no association does not affect the board.
- Interaction: when unassociated, show a path input + associate; when associated, show the path, reload, open in a new tab, replace, unbind; if the file is deleted/out of bounds, show unavailable + replace/unbind.
- Validation: relative path, no `..`/absolute path, only `.html/.htm`, realpath confined within the Workspace, ≤5 MiB; validated both on association and on every read.
- Display: `/api/task-board/map` returns HTML owner-only; `Content-Security-Policy: sandbox allow-scripts; default-src 'none'; ...; connect-src 'none'`; iframe `sandbox="allow-scripts"`, same-origin is not opened up.
- Detailed design and acceptance: [CAPABILITY-MAP-TAB.md](CAPABILITY-MAP-TAB.md).

## 3. Data, Files, Consistency

### 3.1 Directory

```
<project directory>/.dsh/tasks/
├─ board.json
├─ board.json.bak
├─ INDEX.md                    # P0b, derived view, can be disabled
└─ docs/T-0007/{background,plan,progress}.md
```

`dataDirectory` defaults to `.dsh/tasks` and must be a relative path inside the Workspace; absolute paths, `..`, and symlink escapes are rejected.

### 3.2 board.json

```json
{
  "version": 1,
  "project": { "workspaceId": "ws_xxx", "name": "example-app" },
  "revision": 42,
  "nextTaskNumber": 8,
  "tags": { "module:auth": { "colorHue": 212 } },
  "tasks": [
    {
      "id": "T-0007",
      "title": "Login endpoint integration",
      "description": "Replace the mock login with real authentication",
      "status": "in_progress",
      "tags": ["module:auth", "type:feature"],
      "priority": "P1",
      "order": 0,
      "session": { "id": "session-123", "title": "Implement the login endpoint" },
      "origin": { "kind": "session", "sessionId": "session-120", "title": "Login endpoint discussion", "seq": 88, "at": "2026-11-26T03:10:00Z" },
      "docs": [
        { "kind": "background", "title": "Background", "path": "docs/T-0007/background.md", "updatedAt": "...", "bytes": 1200, "hash": "sha256:..." },
        { "kind": "plan", "title": "Plan", "path": "docs/T-0007/plan.md", "updatedAt": "...", "bytes": 2400, "hash": "sha256:..." }
      ],
      "blockedReason": null,
      "history": [{ "at": "...", "by": "ai", "kind": "status", "from": "todo", "to": "in_progress", "note": "Start implementation" }],
      "createdAt": "...", "updatedAt": "...", "createdBy": "ai"
    }
  ]
}
```

Design rationale: one file satisfies "maintain task data as one file per project"; long documents are separated; `docs[]` is the only document index; `hash` is the document etag; `origin` supports the session/board branches.

### 3.3 Document Templates, MVC, capture

`background.md` fixed sections: `## 问题` (Problem) `## 目标` (Goal) `## 约束` (Constraints) `## 相关引用` (Related references).

`plan.md` fixed sections: `## 已产出的思路` (Approach produced so far) `## 选定方案` (Chosen approach) `## 备选与取舍` (Alternatives and trade-offs) `## 交互逻辑` (Interaction logic) `## 关键决策` (Key decisions) `## 未决问题` (Open questions).

`progress.md`: timeline, append-only: `- 2026-11-26 11:20 · [会话] ...`.

**Minimum Viable Capture (MVC)**

- `background` must contain meaningful content for "problem + goal"; "constraints" may be written as "none/undecided".
- `plan` must contain meaningful content for "chosen approach" and must have an "open questions" section; a small task may have a one-line approach + open questions.
- Parts that were not written are scaffolded by the Host and reported in `capture.missing`; the UI shows `待补全` (to be completed), and silent omission is not allowed.
- Do not copy whole chat logs; do not treat placeholders as "already written".

**Host Parsing and Return**

`capture` is derived by the Host by parsing the document sections, not self-reported by the AI:

```ts
interface CaptureReport {
  written: Array<'background' | 'plan'>        // actually written in this call
  missing: Array<'background' | 'plan'>        // not provided / scaffolded only
  sections: {
    background: { filled: number; total: number; missing: string[] }
    plan: { filled: number; total: number; missing: string[]; openQuestions: number }
  }
  mvc: boolean
}
```

`filled` = non-placeholder content under a section heading; the placeholder set = empty, `-`, `—`, `待补充`, `待定`, `TBD`, `TODO`, `N/A` (`无` counts as valid, e.g. "constraints: none"). `openQuestions` = the number of `- [ ]` items under `## 未决问题`. The UI copy uses `初稿：背景 3/4 节，方案 4/6 节 · 未决 2` (Draft: background 3/4 sections, plan 4/6 sections · 2 open questions) and does not use "captured". Parser unit tests cover correct headings, the `问题：` alias, wrong headings, and empty sections.

### 3.4 Index

- `board.json.docs[]` is the only index; the UI document list renders from it.
- `INDEX.md` is a **derived view** (P0b, off by default): deterministic ordering, rebuilt from the board, failures do not block; after the board is modified externally, `GET state` detects a revision/mtime mismatch and marks stale/rebuilds.
- Do not treat INDEX as a second source of truth.

### 3.5 Write Protocol (cross-process, ordering, backup, migration)

- Use `@deepseek-ai/dsh-atomic-write`'s `writeFileAtomic` + `withFileLock(boardPath, op, { waitMs: 2000 })`.
- **Re-read from disk** the `revision` inside the lock and compare it with `expectedRevision`; on mismatch return `REVISION_CONFLICT` and write nothing.
- **docs written first, board written after**: the board never references a nonexistent document; if the board write fails, keep the newly created docs from this attempt as orphans (**mark only, never auto-delete**, since they may be user-authored), and the UI/maintenance command prompts for cleanup.
- Before every successful board write, **copy** the old file to `board.json.bak` (do not rename, to avoid the board path being missing when a write fails); on corruption keep `board.json.corrupt-<ts>` and do not overwrite.
- `writeFileAtomic` with an explicit `mode` (default `0o600`, configurable to `0o644` for shared projects); the package does not guarantee fsync, so **there is no promise of no loss on power failure**, only no loss on process crash/concurrency. `.bak`/`.corrupt-*` are not committed to git by default (documented hint).
- `version` migration: `< CURRENT` back up then migrate; `> CURRENT` read-only with a warning; unknown fields are preserved.
- **Guarantee boundary for external edits**: when an editor does not participate in locking, the last rename wins; if a revision/mtime change can be detected, return 409; if it cannot be detected, do not promise "never overwrite". `withFileLock` is only effective on the same host/same PID namespace; **concurrent writes to the same project from multiple Hosts are not supported**, written explicitly into the v1 limitations.
- Unload drain: reject new requests, wait for the current write to complete (with a timeout), release the lock; in-flight operations observe the abort signal.

### 3.6 Document Concurrency

- `docs[].hash` is the content sha256; `task_view` / `GET doc` return `hash`.
- `task_doc write` overwriting an existing document must carry `expectedHash`; on mismatch return `conflict` + the current `hash/bytes`.
- `task_doc append` is allowed only for `progress` / `note` and does not need an etag.
- A single write is ≤64 KiB; a single document is ≤256 KiB; over the limit returns `doc_too_large`; do not echo the body back into the model result.
- The UI editor uses the same etag; on 409, "keep mine / keep theirs / copy my content"; never overwrite silently.

### 3.7 Security, Paths, Sizes

- All Host entry points validate: `taskId ^T-\d{4,}$`, `kind` enum, `dataDirectory` relative path, still inside the Workspace after `realpath`, and reject symlink escapes.
- Do not accept arbitrary paths passed by the client; accept only workspaceId/taskId/kind.
- `action` uses `requestBody:'streaming'` + a handler self-limit of 256 KiB (413 when exceeded) and does not rely on `buffered`'s global 300 MiB buffer; documents ≤64 KiB per write; `Cache-Control: no-store`.
- `board.json.lock` is not committed to git (documentation note/`.gitignore` hint).
- Documents may contain project-sensitive information: on first board creation, indicate that `.dsh/tasks` is written into the project directory and that whether to commit it is the user's decision.

### 3.8 Wire Projection and Performance

- `GET state` returns only the list projection: `id/title/status/tags/priority/order/session{sessionId,title}/docs 摘要/capture 摘要/updatedAt`; **no history, no origin details, no document bodies**.
- Only `task_view` / `GET doc` return full fields/bodies.
- Performance target: P0a1 with 50 active tasks + collapsed done/abandoned, filtering <100ms; 500 tasks is the P0b stress test (pagination/virtual list) and is not a P0a1 gate.

## 4. DSH Plugin Shape

### 4.1 Bundle

```
package.json      # dsh.bundle.patch + dsh.client(platform:'web', immediately:true, inject:[...])
cordis.patch.yml  # insert host lines
index.js          # Host: store + tools + prompt + /api/task-board/* routes
client.js         # Client: main panel + sidebar icon + session chip + task tool card (P0b)
locale/*.json     # meta.title/description/detail + UI copy
icon.svg
docs/DETAIL.md
```

The Client only `require('react')` + services through ctx; **importing** `@deepseek-ai/dsh-client-ui-primitives` or any Harness Client package is **forbidden**. `dsh.client.inject` is only load/prefetch metadata, not apply ordering; slot dependencies use `ctx.slots.inject`.

The Host may import `@deepseek-ai/dsh-tools` / `@deepseek-ai/schemastery` / `@deepseek-ai/dsh-atomic-write` (resolvable inside the Host); **pure store/state-machine modules import no `@deepseek-ai/*`**, so bare-Node unit tests can run.

### 4.2 Host Responsibilities

- `board-core` (pure functions): schema validation, state machine, templates, capture parsing, path resolution, tag filtering.
- `board-store` (Host edge): `withFileLock` + `writeFileAtomic`, revision, docs-first, backup, migration, INDEX.
- `task-board-service`: create/update/transition/doc/session/tag; shared by HTTP and tools.
- 5 tools + system prompt section + 5 `/api/task-board/*` routes.

### 4.3 Client Entry Points (verified)

| Entry | Mechanism | Stage |
|---|---|---|
| Sidebar "Tasks" icon | `sidebar.panellist`, `id: tasks`, order 20 | P0a1 |
| Central board panel | `main` keyed slot, `key: tasks` | P0a1 |
| Session header task chip | `conversation.session.header.utilities` | P0a1 (single-task minimal version) |
| turn-tail retention row after task completion | `conversation.chat.turnTail` | P0a1 |
| Task tool card | `tool.call.toolview` key | P0b |
| Sidebar session-row task marker | `sidebar.session.row.leading` | P0b |

Reference: the `main` + `sidebar.panellist` + `layout.selectPanel` of Plugins / Schedules.

### 4.4 Host ↔ Client Channel (replacing the wrong v0.3 approach)

**v0.3's mistake**: `ctx.webServer.register({kind:'prefix', resource})` serves only GET/HEAD, and POST directly returns 405; HTTP resources have no `PeerScope`, so owner checks cannot be done; custom routes bypass the `/api` `connection.admit(req)` authentication. Therefore "only accept the owner peer" does not hold, and the write path is unusable.

**v0.5 approach**: **exact `/api` routes** registered through `ctx.connection.fetch.register`:

```ts
ctx.connection.fetch.register({
  path: '/api/task-board/state',
  methods: ['GET', 'HEAD'],
  requestBody: 'buffered',
  fetch: request => handleState(request),
})
```

- The path must be an exact path under `/api`; prefixes are not supported; `GET/HEAD/POST`.
- `state/doc/session` use `buffered` (no body); `action` uses `streaming` + a self-limit of 256 KiB (413 when exceeded) — `buffered` buffers against the global 300 MiB first, so a 256 KiB memory ceiling cannot be claimed.
- Authentication, Host/Origin, and cookies are handled by the `/api` carrier; an exact route **is reachable only by the owner peer**, and other principals get 403.
- Host base `inject: ['tools','systemPrompt']`; routes are registered inside `ctx.inject(['connection'], setupRoutes)`, and when `connection` is missing the plugin still activates, tools remain available, and the panel shows a read-only notice; the disposer returns `Promise<void>` and is held with `ctx.effect`.
- The client uses same-origin `fetch('/api/task-board/state?...')`; reverse-proxy reachability is not a problem (the `dsh-mission` in the same profile already runs same-origin fetch behind the same reverse proxy).
- Without `connection` (e.g. some Desktop carriers): the panel shows `当前部署不支持看板数据接口` (the current deployment does not support the board data API), and tools remain available; do not claim support for unverified carriers.

Five exact routes:

| Route | Method | Purpose |
|---|---|---|
| `/api/task-board/state` | GET/HEAD | List projection + tags + revision |
| `/api/task-board/doc` | GET/HEAD | Single document body + hash |
| `/api/task-board/session` | GET/HEAD | Session's associated tasks (header chip) |
| `/api/task-board/map` | GET/HEAD | Project capability map HTML (sandboxed CSP) |
| `/api/task-board/action` | POST | Create/update/status/document/bind/tag/map association |

The `action` route uses `requestBody:'streaming'` + a handler self-limit of 256 KiB; the other three have no body.

### 4.5 API Contract

Unified errors:

```ts
type ApiError =
  | { code: 'INVALID_INPUT'; message: string }
  | { code: 'NOT_FOUND'; message: string }
  | { code: 'INVALID_TRANSITION'; message: string; current: TaskStatus; allowed: TaskStatus[] }
  | { code: 'CONFLICT'; message: string; currentHash?: string; currentUpdatedAt?: string }
  | { code: 'REVISION_CONFLICT'; message: string; revision: number }
  | { code: 'NO_PROJECT'; message: string; cwd: string; workspaces: Array<{ id: string; path: string; title: string }> }
  | { code: 'DOC_TOO_LARGE'; message: string; bytes: number; limit: number }
  | { code: 'BOARD_CORRUPT'; message: string; backupPath?: string }
  | { code: 'INTERNAL'; message: string }
```

`POST action`:

```json
{ "workspaceId": "ws_x", "expectedRevision": 42, "action": "task.status", "payload": { "id": "T-0007", "to": "review", "note": "..." } }
```

action: `task.create | task.update | task.status | doc.write | doc.append | session.bind | session.unbind | tag.rename | tag.delete`. Success returns `{ ok: true, revision, result }`; failure returns `{ ok: false, error }`, mapped to HTTP 400/404/409/500.

`session.bind` validates and sets within the same board write lock: the session must be live, top-level (`delegationDepth === 0`), have a cwd belonging to that workspace, and not be archived; when the `sessions` service is unavailable, binding is rejected (no skipped validation); on failure `invalid_input`/`not_found`. `start:true` goes through the state machine: done→in_progress (reopen, one history entry), abandoned→todo→in_progress (restore+start, two history entries); no bypass. `session.unbind` under `in_progress` must carry `targetStatus` (default `todo`), otherwise `invalid_transition`.

### 4.6 Configuration

```yaml
config:
  dataDirectory: .dsh/tasks
  generateIndex: false
  promptSection: true
  turnTail: true
```

The state set and field structure are not configurable. `generateIndex` is off by default (can be enabled in P1); `turnTail` turns off the §6.15 retention row.

### 4.7 Lifecycle

- Host `inject: ['tools','systemPrompt']`; routes are registered inside `ctx.inject(['connection'], setupRoutes)`; optional `workingDirectory`, `workspaceRegistry`, `sessions`. Without `connection` the plugin still activates, tools remain available, and the panel shows a read-only notice.
- All registrations are held with `ctx.effect`; the `connection.fetch` disposer is a Promise, and the effect awaits/serializes.
- No `connection`: read-only notice; no `workingDirectory`: write tools are rejected (`NO_PROJECT`).
- `apply` returns a drain: reject new requests, wait for the current lock operation to complete (2s timeout), release the lock.
- Client `dsh.client.inject` declares load hints such as `dsh-client-ui-layout`, `dsh-client-ui-sidebar`, `dsh-client-locale`, `dsh-client-ui-conversation`; slots use `slots.inject`.

### 4.8 Verified Facts, To-Be-Verified, and Spike Gates

**Verified (source/contract of the currently installed instance)**

| Fact | Evidence |
|---|---|
| `ctx.connection.fetch.register` supports exact `/api` routes, GET/HEAD/POST, owner-only | `dsh-client-connection/src/rpc.ts:146-176`; `rpc-host.ts:207-231` |
| `WebResource` is GET/HEAD only, with no peer | `dsh-host-webserver/src/index.ts:65,667-694` |
| Client `ctx.sessions.create({workspaceId})` is exposed and returns a SessionId | `dsh-api-session-controller/src/client/contract/sessions.ts:88`; `sessions/service.ts:450` |
| `startSession` returns void and internally re-selects blank, so it cannot be used as a binding basis | `dsh-client-ui-workspace/src/client/navigation.ts:82,91,208-260,337-350` |
| A custom order for `systemPrompt.section` must use a literal numeric value | `dsh-system-prompt/src/index.ts:136-175,486-488` |
| `workingDirectory.get(session)` returns a valid directory | Inspect the `workingDirectory` contract |
| `ToolDefinition.output` is required | `dsh-tools/src/contracts.ts:27-30` |
| `withFileLock` + `writeFileAtomic` are available; cross-host is not supported | `dsh-atomic-write/src/index.ts:80,238` |
| Pure Node cannot import `@deepseek-ai/*`; inside the Host it can | `dsh-app-boot/src/profile.ts`; profile resolution bootstrap |
| Tool card `presentCall`/`presentResult` are separate; `rawInput` is not suitable for enlarging documents | `dsh-tools/src/contracts.ts:90-102`; `presentation.ts:53-67` |

**Pre-P0 spikes (1–2 days; all must pass before entering implementation)**

1. `sessions.create({workspaceId})` → Host `session.bind(start:true)` → `openSession(id)` → `sessions.using(id,{source:'taskBoard'})` + `conversation.input.requestDraftInitialization`; 20 consecutive runs without a wrong binding; openable after restart; bind rejects cross-workspace/subagent/archived; cleanup on failure **produces no orphan tasks** (a blank session may remain; archive/record it). The TS version needs `declare module '@deepseek-ai/dsh-api-session-controller/client' { interface SessionReferenceSourceMap { taskBoard: unknown } }`; the JS version only needs the runtime string; if `using` is not used, skip the draft, and do not depend on the `openSession+binding` ordering.
2. The five `connection.fetch` routes round-trip GET/POST on a real `dsh web` deployment (including a reverse proxy); non-owner 403; POST 405/413 boundaries; **an oversized body gets 413 under the streaming self-limit, without full buffering**; with no `connection` the plugin still activates and tools remain available.
3. Two processes concurrently writing the board: no lost writes under `withFileLock`; after docs-first the board does not reference missing documents; `.bak`/corrupt is recoverable; `writeFileAtomic` mode takes effect.
4. The section appears near 2550 in the final system prompt (between TOOL_SCHEDULE 2500 and TOOL_WORKFLOW 2600).
5. With Client `immediately:true`, the panel/icon/chip register on the first screen; `client.js` loads without exceptions.
6. First-round prompt token measurement: section + 5 tools schema; if over 600 tokens, apply the §7.4 merge contingency; record the snapshot.

If any spike fails: reduce scope according to the degradation in §4.8, and do not write unverified mechanisms as commitments. Archival predicate: use live + the `workspaceRegistry` archived set; if there is no public `isArchived`, confirm in spike #1 whether the live check already excludes archived sessions.

**Implementation note (2026-12-07) — reserved Session reuse.** DSH's New Session flow reuses any blank Session that is already a member of the current Workspace (`createInWorkspace` checks `workspace.sessionIds`). A dedicated task Session created as a normal Workspace member is therefore blank, hidden, and eligible: the next New Session inherits its `T-XXXX · title` and board link even though the user started an unrelated conversation. The implementation now creates a reserved Session with `cwd` (not `workspaceId`), detaches it from the Workspace until its first `turn/start`, and reconciles existing blank task Sessions on startup and board load (used detached Sessions are reattached). Board and document links are unaffected, because task lookup resolves the Session through its `cwd`.

## 5. Functional Specification and Traceability

### 5.0 Traceability Matrix (Problem → Feature → Acceptance → Signal)

| Problem (§1.2) | P0a1/P0a2 feature | Acceptance | Signal (§1.5) |
|---|---|---|---|
| 1 No single project-level view | Board panel, status columns, stalled/awaiting-acceptance quick filters (tags/search P0a2) | Current project's tasks visible within 3s of opening the panel; status/quick filters correct | Activation, retention |
| 2 Discussion artifacts not reusable | Create from conversation, MVC capture, document details, origin backlink | ≥8 of 10 real discussions reach MVC; a new session can start from the documents alone | Capture quality, core loop |
| 3 Tasks disconnected from the execution site | Session binding, open session, session chip, fixing failed creation | One click from the task card to the execution session; one click back to the board inside the session | Core loop |
| 4 Status invisible | Six states, status menu, undo, activity/progress | Correct status changes, rollback on failure, readable history | Retention, maintenance decay |

P0a1 (the hero loop, shipped first) = minimal board view + cards + status menu + details + documents + capture + session bind/open + single-task chip + 5 tools + install/i18n + turn-tail retention row + stalled/awaiting-acceptance quick filters + empty state/onboarding. P0a2 = create dialog, tags/search/sorting; dogfood starts after P0a1. P0b's drag-and-drop, OR, tag management, list, INDEX, keyboard, and 500-task performance belong to efficiency/quality (see §9).

### 5.1 Feature Table

| No. | Feature | Phase | Acceptance |
|---|---|---|---|
| F1 | Board panel (5 columns + collapsed done/abandoned) | P0a1 | Opens from the sidebar icon; correct project by default; loading/empty/error states |
| F2 | Create task (title/description/tags/priority/initial background/session mode) | P0a2 | Validation; initial background lands in background; not silent |
| F3 | Card (title/tags/session chip/document draft status) | P0a1 | Information hierarchy; click into details |
| F4 | Status menu + history + undo | P0a1 | Illegal transitions rejected; rollback on failure; 5s undo |
| F5 | Details drawer (overview/documents/activity; origin) | P0a1 | Closing returns focus to the card; both origin branches |
| F6 | Document read/write + autosave + etag | P0a1 | Drafts not lost; 409 conflicts handled; draft status |
| F7 | Capture (MVC + capture parsing + backfill) | P0a1 | First draft/to be completed/missing sections clickable; 10 samples |
| F8 | Session bind/open/create (spike gate) | P0a1 | No wrong bindings; failures fixable; no "in progress without a session" |
| F9 | Single-task chip in the session header | P0a1 | Shown when there is a task; hidden when there is none; click returns to the board |
| F10 | 5 AI tools + prompt | P0a1 | output/error contracts; done prohibited; subagent rejected |
| F11 | Tag AND + untagged + search/sorting | P0a2 | Filters correct; toast when a newly created task is filtered out |
| F12 | Install/presentation/zh-en/icon/DETAIL | P0a1 | Bundle installable; locale/theme |
| F16 | turn-tail retention row + stalled/awaiting-acceptance filters | P0a1 | Appears after a turn completes in a task session; can log progress/submit for acceptance/open the task |
| F13 | Drag-and-drop + rollback | P0b | Illegal moves rejected; back to the original column on failure; undo |
| F14 | Tag OR/management, list, INDEX, keyboard, 500-task performance | P0b | See §10 |
| F15 | Custom tool card, sidebar session marker, multi-task chip | P0b | Open task; multi-task list |

## 6. Interaction Specification

### 6.1 Entry Points and Project

- Sidebar "Tasks" icon (order 20) → central board.
- Default project precedence: `navigation.pendingWorkspace` (the explicit project when opening from a chip/task) → the Workspace last selected and persisted in the task panel (`localStorage: dsh.task-board.workspaceId`) → the first Workspace. Switching in the dropdown writes the persisted value; the next visit reuses it; if the Workspace is deleted/unavailable, fall back to the first one and update the persisted value. Switching projects clears the selected task.
- The project name is shown at the top of the panel; long names are truncated + tooltip.
- While the board is open: refresh on window focus; manual refresh button; P0b adds a "There are N new tasks" hint (no background watcher).

### 6.2 Board

- P0a1: 5 columns, cards, status menu, stalled/awaiting-acceptance quick filters; **no drag-and-drop**; tag AND/search/sorting P0a2.
- The done column is collapsed to the first 5 entries by default; abandoned is hidden by default and shown as a 6th column (collapsible) when filtering + an inline "Restore".
- Narrow screens <720px: a **status-grouped accordion list** (not 5 columns scrolled horizontally); 720–1100px: column width floor of 220px + horizontal scrolling.
- List/table view P0b; do not write it as P0a1 copy.

### 6.3 Card

- Hierarchy: title (2 lines) > tags (at most 2 + n) > session chip + document draft status; ID/priority as secondary badges; updated time on hover.
- Session chip as text: `● 运行中` (● running) / `○ 空闲` (○ idle) / `无会话` (no session) / `会话不可用` (session unavailable); clicking only opens the session (stopPropagation); full `aria-label`.
- Document status: `初稿 背景3/4 · 方案4/6` (draft: background 3/4 · plan 4/6) / `待补全` (to be completed) / `无文档` (no document); never show a fake "已捕获" (captured).
- Card menu (visible `⋯`, appearing on hover/focus; right-click is a shortcut): the primary action depends on status (for todo, "Start" first prompts to open a new session/bind the current session; cancelling keeps todo; for in_progress, submit for acceptance/log progress; for blocked, unblock/log progress; for review, pass/send back; for done, reopen/open session), the rest go under "More".

### 6.4 Task Details (Drawer)

- A 480px overlay drawer on the right; full-screen on narrow screens; focus returns to the original card after closing; filters and scroll position are preserved.
- Header: ID, title (inline editing), status control, tags, priority.
- Session row: `● 运行中 · 登录接口实现` + primary "Open session" button + `⋯` (change linked session P0b / open a new session for this task / unlink).
- Tabs: Overview / Documents / Activity.
  - Overview: background summary, next step, document draft status, origin.
  - Documents: document list on the left (background/plan/progress; note P0b), markdown rendering + editing on the right; save status.
  - Activity: timeline of status/session/document metadata changes, labelled `user/ai`; explained as distinct from the narrative "progress" log.
- Origin: `来源：会话「…」· 11:20 创建` (origin: session "…" · created 11:20) + `[打开来源会话]` (open origin session); board branch `来源：看板新建 · 11:20` (origin: created on board · 11:20); when the origin session is unavailable, show "来源会话不可用" (origin session unavailable) and do not render an empty link.
- Quick actions vary by status; not fixed at three.

### 6.5 Create Task

Fields: title*, description, tags, priority, initial background, initial plan (optional), session mode (open a new session / do not link yet).

Buttons: primary `创建并打开` (Create and open), secondary `创建` (Create); cancel is at the top right/as text. Inline title validation + character count.

- Both paths create an **independent execution session** (Host `task.create(createSession:true)`); the only difference is whether it opens immediately.
- `创建`: the task goes to todo, bound to the new session; stay on the board. Details allow "open session/open new session".
- `创建并打开`: same as above, and opens the independent session; when the session is empty, prefill the rich task brief (goal/constraints/open questions/to be completed/execution requirements).
- Failure: the task stays todo + no session + `sessionError`; do not silently bind the current session; retry/open new session is possible; never produce "in progress without a session".
- Initial background → the problem/goal of `background.md`; initial plan → the chosen approach/open items of `plan.md`. Never silently dropped.
- Creation success toast: `已创建 T-0007` (Created T-0007); if the current filter hides it: `当前筛选未显示 · 清除筛选查看` (not shown by the current filter · clear the filter to view).

### 6.6 Capture and Origin

- After creation the tool card/details show "初稿：背景 3/4 节，方案 4/6 节 · 未决 2" (Draft: background 3/4 sections, plan 4/6 sections · 2 open), with data from Host parsing (§3.3).
- Missing items show "待补全" (to be completed); clicking "补充背景/补充方案" (fill in background/fill in plan) opens the documents tab and **scrolls to the first missing section** (by heading anchor); no green checkmark.
- When `capture.mvc=false`, the card/details show "未达 MVC · 待补全" (MVC not reached · to be completed), not "初稿齐全" (draft complete).
- The user can explicitly "确认初稿" (confirm the first draft) (P0b); after confirmation it shows "已确认" (confirmed); before that only "初稿" (first draft) is shown.
- Backfill: jump to the origin session and copy a prompt ("请先读本会话事件，补全 T-0007 的背景/方案；看不见的标未决，不要编造" — read this session's events first and complete the background/plan of T-0007; mark anything you cannot see as open and do not invent); if the origin is unavailable (archived/subagent/the user does not want to switch) → edit directly in the documents tab and do not force a session switch.
- Do not copy the whole chat log; `origin` backlink.

### 6.7 Sessions

- Task→session: card chip, details "Open session", create and open; `openSessionWithBrief` (prefill the rich brief for an empty session; do not overwrite a non-empty session/an existing draft; otherwise open normally).
- Session→task: the header chip shows the most recently active linked or origin task; the execution task shows `▦ T-0007 · 进行中` (in progress), the origin task shows `▦ T-0007 · 独立会话` (independent session) + `+N`; clicking the origin task opens its execution session, clicking the execution task opens the board; nothing renders when there is no task.
- New independent session: Host `session.provision` generates the title `T-XXXX · 标题`; on failure it returns `sessionError` and does not fall back to binding the current session.
- Chip click: `layout.selectPanel('tasks')` + select the task; a shared store in the same plugin module completes the cross-slot navigation.
- Chip refresh: prefer subscribing to the task-related `tool/result`, `turn/end` (if the slot does not expose the event stream, refresh on window focus, session switch, and board open; no polling); refresh immediately after creating a task.
- The P0a1 chip is read-only display + open; no "rebind/multi-task popover" (P0b).
- Rebind/unbind: details `⋯`; P0a1 provides "unlink + retry creating a session"; "change linked session/choose an existing session" is P0b; inside a session (chip/details) "bind the current session" is available, the root-level board does not offer it.
- `解除关联` (unlink) is directly available only in `todo/done/abandoned`; `in_progress` must first go back to `todo`/`blocked` (or carry `targetStatus`); for `blocked` without a session, "unblock" first prompts to open a new session/bind, otherwise it stays blocked. The UI does not show buttons that are bound to fail.
- No automatic status coupling; an invalid session shows "会话不可用" (session unavailable), with options to open a new session/unlink.

### 6.8 Document Editing, Saving, and Conflicts

- 800ms debounce autosave; a fixed status in the header: `保存中… / 已保存 11:20 / 保存失败 · 重试` (saving… / saved 11:20 / save failed · retry).
- On save failure, keep the local draft + "copy contents"; do not close the editor.
- Before switching tabs/closing the drawer/switching panels/opening a session: try to save first; on failure show a lightweight confirmation (save/discard/cancel), not a browser confirm.
- `progress` "log a progress entry" saves on submit; `background/plan` support `Ctrl/Cmd+S`.
- Opening an empty document does not write a file; it is created only on first input, so an empty template is not treated as "already written".
- 409: `文档已在别处修改` (the document was modified elsewhere), show both sides' updated time/summary, and offer "keep mine / keep theirs / copy my contents"; merged editing P1.
- Autosave uses `expectedHash`; a successful save updates the local hash.
- Flush on browser `pagehide` / `visibilitychange:hidden`: use a `keepalive` fetch (or `sendBeacon`) + write a localStorage draft; `beforeunload` does not rely on synchronous saving. Input from the last <800ms may be lost; on return, restore from the local draft and notify; this is written into acceptance, with no promise of zero loss.
- On a 409 "keep mine", re-read the other side's hash first; the next save must carry the new hash; avoid repeated conflicts with a stale hash.

### 6.9 Failures and Undo

- All status/binding/abandon changes: optimistic update + rollback on failure + inline error bar + retry; on 409 keep the target and, after refreshing, offer "retry" if the task still exists.
- Success toast with 5s undo: `已移到 进行中 · 撤销` (moved to in progress · undo), `已废弃 · 撤销` (abandoned · undo), `已解除会话 · 撤销` (session unlinked · undo), `已重开 · 撤销` (reopened · undo); undo goes through the same service method and writes history.
- Undo uses the same `expectedUpdatedAt`/`expectedHash`; if the task has changed meanwhile, after refreshing show "任务已变化，撤销失败" (the task has changed, undo failed) and do not overwrite.
- Bind/open failure toasts carry a primary CTA (retry/open/unlink); on `archive` failure, details show "空白会话未清理" (the blank session was not cleaned up) with a retry.
- Abandon/unlink do not confirm, they undo; only irreversible actions confirm (v1 has almost none).
- Drag-and-drop (P0b) reuses the same transaction and rollback; announced via `aria-live`.
- Create-undo (within 60s and unmodified) P0b: controlled deletion of this task and its documents, with an audit entry; no general hard delete.

### 6.10 Filters, Tags, Sorting

- Phase: P0a1 has only the stalled ≥7 days/awaiting-acceptance quick filters; the full status multi-select, tags, search, and sorting below are P0a2. Status multi-select (abandoned hidden by default); tag multi-select AND + untagged; session (all/with/without); search (title/ID/description; placeholder "搜索任务" (Search tasks)); sorting (manual/updated/created/priority).
- Under manual sorting, in-column reordering is allowed (P0b); under other sortings, dragging within a column only changes status, drops at the end of the target column, and notifies.
- Tag color is stored as `colorHue`, rendered with `color-mix` + theme tokens; no hard-coded hex.
- Tag management (rename/delete/recolor) P0b; batch rename/delete, writes history.

### 6.11 Empty States and Onboarding

- No Workspace: guide the user to open a workspace.
- Workspace present, no board: 3-step onboarding (≤3 minutes): ① confirm the project; ② say "把这个列为任务" (make this a task) in the conversation or click "新建任务" (New task); ③ open the task session/view the first draft. The P0a1 first screen is not blank: the empty state directly offers two CTAs, "在对话里让 AI 创建" (let the AI create it in the conversation) and "新建任务" (New task); no sample data; the guide card can be used and dismissed.
- Filter empty: clear the filter.
- Loading: skeleton; connection failure: `无法连接 Host · 重试` (cannot connect to Host · retry); a partial document failure does not fail the whole board.
- Read-only cache notice (if the API degrades).

### 6.12 Narrow Screens

- <720px: status-grouped accordion; full-screen details; full-screen create dialog; action buttons do not wrap or truncate.
- 720–1100px: the board scrolls horizontally, column width ≥220px.
- Long titles truncate to 2 lines + tooltip; multiple tags `+n`; many tasks collapse done/abandoned.

### 6.13 Accessibility and Keyboard

- P0a1: visible `⋯` menu, focus ring, dialog focus trap + Esc + return to the trigger button on close, `aria-live` status announcements, color is not the only status indicator, drag-and-drop (P0b) has a menu alternative.
- The drawer is itself a modal layer: `inert` background when open, focus moves into the drawer, Esc closes, closing returns to the original card; `⋯` has `aria-haspopup="menu"`, and the menu supports arrow keys/Enter/Esc.
- On narrow screens the accordion header is a button (`aria-expanded`), expandable/collapsible by keyboard.
- P0b: shortcuts wired into `ctx.shortcuts` (`page` scope, ignore editable), `/` focuses the panel search only (does not steal from the conversation input), `n` creates, `j/k` move, `Esc` layers (close popover → close drawer → back to board); `?` help; detect conflicts with host global keys.

### 6.14 Copy, Theme, i18n

- Status: `待开始` (not started) / `进行中` (in progress) / `受阻` (blocked) / `待验收` (awaiting acceptance) / `完成` (done) / `已废弃` (abandoned); actions: `开始` (start) / `提交验收` (submit for acceptance) / `通过验收` (pass acceptance) / `打回` (send back) / `标记受阻` (mark blocked) / `解除受阻` (unblock) / `废弃` (abandon) / `恢复` (restore) / `重开` (reopen).
- Capture terminology: `初稿` (first draft) / `补充背景` (fill in background) / `补充方案` (fill in plan) / `待补全` (to be completed); do not use "capture/backfill" as user-facing copy (may be explained in help).
- Session terminology is unified as "为此任务开新会话 / 更换关联会话 / 解除关联" (open a new session for this task / change the linked session / unlink).
- Activity vs progress: the tab explains "活动=变更记录，进展=叙述日志" (activity = change log, progress = narrative log).
- Status colors: todo `--dsw-alias-state-idle-primary`, in_progress `--dsw-alias-brand-primary`, blocked `--dsw-alias-state-error-primary`, review `--dsw-alias-state-warn-primary`, done `--dsw-alias-state-success-primary`, abandoned idle; always paired with an icon + text.
- Tag colors use hue + `color-mix` for the background, with `--dsw-alias-label-primary` for text; light/dark walkthrough.
- Font sizes inherit from the host's `--dsh-content-font-size` / `--dsh-code-font-size`; cards/drawer/documents/code blocks do not hard-code px.
- zh/en; other languages fall back to en; dates localized; error copy is "cause + next step".

### 6.15 Retention and Revisit Mechanisms

- **turn-tail retention row** (P0a1): after every completed turn in a task session, show `▦ T-0007 · 状态 · 动作` in `conversation.chat.turnTail`; actions depend on status and only offer transitions allowed from the current status: todo `[开始]` ([Start]), in_progress `[记进展] [提交验收]` ([Log progress] [Submit for acceptance]), blocked `[解除受阻] [记进展]` ([Unblock] [Log progress]), review `[通过验收] [打回]` ([Pass acceptance] [Send back]), done/abandoned only `[打开任务]` ([Open task]); conflicts/failures are flagged in red with a refresh, and success shows "状态已更新" (status updated). It appears only when the current session has a bound task, and can be dismissed; status changes only on click, never automatically.
- **Stalled/awaiting-acceptance filters** (P0a1): board quick filters `停滞 ≥7 天` (stalled ≥7 days) and `待验收` (awaiting acceptance); the weekly review entry point (P1) starts from these two filters.
- **Non-intrusive**: no toast on every turn; only one dismissible turn-tail line; the user can turn it off in settings.
- Goal: turn "created and forgotten" from a product assumption into observable behavior (§1.5 maintenance decay signal).

## 7. AI Collaboration

### 7.1 Tools (5)

| Tool | Purpose | Key parameters | Output |
|---|---|---|---|
| `task_list` | Filter tasks | `status[]`, `tags[]`, `query` (case-insensitive substring of title/id/description), `session`(any/linked/unlinked), `limit`(20/50), `offset` | `{ tasks, total, shown, hasMore, counts }`; counts by status |
| `task_view` | Single-task details | `id` | `{ task, docs, recentProgress, origin, capture }`; recentProgress is the latest 5 entries, ≤2 KiB, marked when truncated |
| `task_create` | Create a task from the current conversation + an independent execution session | `title*`(≤60), `description?`, `tags?`, `priority?`(P0/P1/P2/none), `status?`(todo/in_progress, default todo), `session?`(new/current, default new; new creates an independent session, current only when explicitly requested), `background?`, `plan?` (each ≤64 KiB) | `{ task, capture, session?, sessionError? }` |
| `task_update` | Change status/fields | `id*`, `expectedUpdatedAt*`, `status?`(excluding done), `title?`, `tags?`(full replacement), `priority?`(none=clear), `description?`, `blockedReason?`(required for blocked), `session?`(current/none), `note?`(required for review→in_progress) | `{ task }` |
| `task_doc` | Write documents | `id*`, `kind*`(background/plan/progress; note P0b), `action*`(write/append), `content*`(≤64 KiB), `expectedHash?`(required when write targets an existing document) | `{ kind, path, updatedAt, hash, bytes, capture }` |

- `task_doc write` only allows background/plan (note P0b); `progress` can only append; `append` only allows progress/note; `write(progress)` returns `invalid_input` (progress is append-only).
- `task_create(status=in_progress, session=none)` returns `invalid_input`; `task_update`/`session.unbind` must not leave `in_progress` without a session.
- One note per task arrives in P0b; notes are not enabled in P0a1 (to avoid docId identity issues).
- Length/cross-field validation is done explicitly in execute (the DSH parameter DSL has no maxLength): title ≤60, blockedReason required, note required for review→in_progress; failure returns `invalid_input`.
- `priority:'none'` is stored as `null`; `status` defaults to `todo`.
- Read-only tools are `isConcurrencySafe`; write tools are exclusive by default.
- `expectedUpdatedAt`/`expectedHash` come from the most recent `task_view`; a mismatch returns `conflict`.
- `session: current` binds the caller's session; `none` unbinds; subagent write tools are rejected outright.
- `task_create` defaults to `session: new` (an independent execution session, with origin recording the caller); `session: current` only when the user explicitly requests it; subagents cannot create.
- `task_list.tags` is AND (all listed tags must match); `status` is OR (any match); `query` is a title/id/description substring.
- `task_create`'s background/plan are each ≤64 KiB; exceeding the limit returns `doc_too_large` (aligned with task_doc).
- Idempotency: P0b adds `clientCallId` + a replay oracle (the same key returns the same task, without creating duplicates).
- Before creating, if a similar task may already exist, call `task_list` to check for duplicates; idempotency is not guaranteed (P1 adds `clientCallId`).

### 7.2 Output / Error Contract

```ts
type TaskToolError =
  | { code: 'not_found'; id: string; message: string }
  | { code: 'conflict'; id: string; message: string; currentUpdatedAt?: string; currentHash?: string }
  | { code: 'invalid_transition'; id: string; message: string; current: TaskStatus; allowed: TaskStatus[] }
  | { code: 'invalid_input'; message: string }
  | { code: 'no_project'; message: string; cwd: string; workspaces: Array<{ id: string; path: string; title: string }> }
  | { code: 'subagent_session'; message: string }
  | { code: 'doc_too_large'; message: string; bytes: number; limit: number }
  | { code: 'board_corrupt'; message: string; backupPath?: string }
  | { code: 'internal_error'; message: 'The task board operation failed.' }
```

Each tool uses `oneOf: [成功, 该工具可能返回的错误联合]`; only codes that can occur for this tool are declared; `internal_error` exposes no internal details. Errors are **return values**, not throws; the model can self-heal from `allowed`/`currentUpdatedAt`/`currentHash`. `task_list` is bounded (limit/offset/hasMore); `task_doc` does not echo the body.

### 7.3 Capture Contract (goes into the model-visible description)

The `task_create` description includes:

> Create one project task and link it to the calling Session. Use only when the user asks to track a work item; never create proactively or in bulk. Fill `background` from the discussion: problem, goal, constraints, references. Fill `plan` from the discussion: approach already produced, chosen approach, alternatives, interaction logic, decisions, open questions. Use these exact markdown headings — background: `## 问题`, `## 目标`, `## 约束`, `## 相关引用`; plan: `## 已产出的思路`, `## 选定方案`, `## 备选与取舍`, `## 交互逻辑`, `## 关键决策`, `## 未决问题`. Write only what the discussion supports; put unknowns under 未决问题, never invent. Omit a section you cannot fill; the Host scaffolds it and reports `capture.missing`. Before creating, call task_list when a similar open task may already exist. A delegated subagent cannot create tasks.

`background` fixed sections (literal headings): `## 问题` (Problem) / `## 目标` (Goal) / `## 约束` (Constraints) / `## 相关引用` (Related references). `plan` fixed sections: `## 已产出的思路` (Approach produced so far) / `## 选定方案` (Chosen approach) / `## 备选与取舍` (Alternatives and trade-offs) / `## 交互逻辑` (Interaction logic) / `## 关键决策` (Key decisions) / `## 未决问题` (Open questions). The parser tolerates aliases such as `问题：` (Problem:), but the description follows the fixed headings.

The long-session/compaction protocol **is written into the §7.4 prompt body** (not only here): when the discussion is not in context, first look back with the session search/read tools; whatever still cannot be obtained is written as "未决/待补" (open/to be completed), not completed by inference.

`capture` is parsed by the Host from document sections (§3.3), not self-reported by the AI; the tool card reports only verifiable facts.

### 7.4 System prompt section

Injected only when the task tools are visible in the current scope and `promptSection !== false`; `order: 2550` (a literal value; do not use `getSectionOrder('...')`).

> The project task board (`task_*`) is only for registering trackable project work items: it is not a scheduled reminder (use `schedule_*`) and not an in-session step (use `todo_write`). When the user explicitly asks to register something, use `task_create` to write the `background`/`plan` distilled from the discussion in one pass; write anything uncertain under "未决问题" (open questions) and never invent; by default create an independent execution session (the current session is only recorded as the origin), and only use the current session to execute when the user explicitly asks; if a similar task may already exist, call `task_list` first to check for duplicates. Afterwards use `task_update` / `task_doc`. You can advance a task at most to `review`; `done` must be confirmed by the user on the board; `blocked` must record a reason. If the discussion that preceded creating the task is no longer in the current context, first look back with the session search/read tools; write whatever still cannot be obtained under "未决问题" or mark it "待补" (to be completed); do not complete it by inference.

Token budget: the section ≤120 Chinese characters/words (measured tokens are authoritative); the 5 tool schemas together target ≤600 tokens; **measure the first-round prompt before the P0a1 exit** and record a snapshot. If over, first merge `task_view` into `task_list` (in the `id` selector); do not merge `task_doc`.

### 7.5 Permissions, Subagent, Project Resolution

- **actor**: HTTP/UI = user; tool = ai. A tool cannot do done; create status is only todo/in_progress; done is UI-only.
- **subagent**: when `delegationDepthOf(agent) > 0`, `task_create`/`task_update`/`task_doc` return `subagent_session` directly; `task_list`/`task_view` are allowed to read.
- **project resolution**: `cwd = workingDirectory.get(session)` (not `header.cwd`); `workspaceRegistry.list()` **longest-prefix** match; no match returns `no_project`, with cwd + optional workspaces, prompting the user to open the corresponding workspace or retry in a main-workspace session; **never silently create a board in cwd**.
- **worktree**: in P0a1 a worktree path returns `no_project` + guidance; resolving a worktree to its main Workspace automatically is P1 (requires `worktrees`/session metadata) and is not claimed as supported in P0a1.
- **Cross-project**: the `project` parameter is P1; P0a1 does not support one session creating a task for another Workspace, but the error is recoverable.

### 7.6 Tool Result Presentation

- P0a1 **implements `presentCall`/`presentResult`**: title/ID/status/written documents, short text; `rawInput` holds only the title/id, not the document body.
- `output.render` is short and narratable; do not JSON.stringify the whole task.
- "First draft 3/4 sections" comes from `capture`, not from the AI self-reporting.
- A custom `tool.call.toolview` (with an "open task" button) is P0b; in P0a1 the session header chip carries the reverse loop.

### 7.7 Failure Modes and Evaluation Matrix

| Failure mode | Defense | Test |
|---|---|---|
| Task spam | Create only on explicit user request; duplicate check; subagent rejection; P0b undo | 5 consecutive creations/repeated calls |
| Fabricated documents | Capture contract in the description; write only verifiable facts; mark unknowns as open; capture.missing; read first in long sessions | Long-session/compaction fixtures |
| AI marking done on its own | Tool enum excludes done + service layer rejects by actor | tool calls done → error |
| Subagent creating cards | Write tools rejected | Subagent call → subagent_session |
| Cross-project/worktree | Longest prefix + recoverable no_project | Subdirectory/worktree/no workspace |
| Concurrent overwrite | expectedUpdatedAt/expectedHash/revision | Bidirectional concurrent writes |
| Duplicate tool retries | Duplicate check; P1 idempotency key | Replayed calls |
| Document too large | 64 KiB/call, 256 KiB/document | Limit-exceeded error |
| Capture heading mismatch | Fixed headings in the description + parser aliases + unit tests | Correct headings/`问题：`/wrong headings/empty sections |
| prompt/description drift | Snapshot tests | Description contains the 10 headings; prompt contains the read-first sentence |
| Token over budget | Measurement; merge task_view if over 600 | First-round token snapshot |
| progress overwrite | write(progress) rejected | invalid_input |
| in_progress without a session | Service-layer invariant | invalid_input |

## 8. Key Flows

### A. Creating a Task from a Conversation (P0a1 core)

1. The user says "把刚才的缓存方案列为任务，标签 模块:缓存，P1" (make the caching plan just discussed a task, tag module:cache, P1).
2. The AI summarizes per the template and calls `task_create` (background/plan, session:new).
3. The Host creates task `T-0007` (origin=current session) and an independent session S in the same Workspace, titled `T-0007 · 标题`, binding the task to S; returns task/capture/session.
4. The tool card shows "已创建 T-0007 · 独立会话 S" (created T-0007 · independent session S); the origin session's header chip shows `T-0007 · 独立会话`.
5. The user clicks the chip → S opens (an empty session is prefilled with the brief); or opens the board → details; documents are editable.
6. Work is executed in S; saying "log progress/change the plan" → `task_doc`; the AI can go at most to review; the origin session can still look back via the chip.
7. The user passes acceptance → done.

### B. Creating a Task from the Board and Starting It (P0a2)

1. Sidebar "Tasks" → board → new.
2. Fill in title/tags/priority/initial background/plan → `创建` / `创建并打开`.
3. Host `task.create(createSession:true)` creates the task + an independent session and binds them; `创建并打开` opens the session and prefills the brief; `创建` stays on the board.
4. Failure: the task is todo + no session + `sessionError`; do not silently bind the current session.
5. After the session opens, the origin session's chip shows the task; the user sends the start message.

### C. Blocked, Acceptance, Reopen (P0a1)

- Mark blocked (reason required) → the reason on the card → unblock back to in progress.
- The AI submits review (with acceptance points) → the user passes/sends back (sending back requires a note, and may append progress).
- The UI can go straight to done (backfill/small tasks); the AI never can.
- Reopen: done→in_progress (UI); writes history + undo.

### D. From a Session Back to the Task (P0a1)

- Header chip `▦ T-0007 · 进行中` → the board with the task selected; hidden when there is no task; multi-task list P0b.

### E. Failures, Conflicts, Undo (P0a1)

- Status/binding/abandon failure → rollback + error bar + retry; after a 409 refresh, retry is available.
- 5s undo; abandoned tasks can be restored from the toast/6th column.
- Document 409 → keep both sides' contents + choose; the draft is not lost.

### F. Tags and Filters (P0a2)

- Tagging → multi-select AND + untagged filter → search/sorting; a toast when a newly created task is filtered out; OR/management P0b.

## 9. Phasing

| Phase | Content | Exit |
|---|---|---|
| **Spike** | Session binding + connection.fetch + file locks + prompt order + Client loading | All pass; on failure, narrow scope per the degradation plan |
| **P0a1** | Minimal board view + cards + status menu + details + documents + capture + sessions + single-task chip + 5 tools + install/i18n + turn-tail + stalled/awaiting-acceptance filters + empty state/onboarding | Can independently complete "conversation→task→session→document→acceptance"; dogfood starts immediately (retention has a mechanism, first use has guidance) |
| **P0a2** | Create dialog + tags/search/sorting | Board usability; does not block dogfood |
| **P0b** | Drag-and-drop + rollback, OR, tag management, list, INDEX, full project switching, keyboard, 500-task performance, custom tool card, multi-task chip, sidebar marker, create-undo, idempotency, worktree resolution | Board efficiency and scale |
| **P1** | Document search, dependencies, WIP, cross-project, message-level deep links, `workspaceFiles.changes`, templates, import/export | — |

P0a1 is "if you could deliver only one thing"; P0a2 does not block dogfood; P0b does not block the main loop.

## 10. Acceptance

### 10.1 P0a1 Features

- In any session, have the AI create a task → `.dsh/tasks` gets a board + documents; origin correct; capture matches the document facts.
- Legal/illegal transitions; AI done rejected; done is UI-only; history `by` correct; undo takes effect within 5s and is readable.
- Document autosave/dirty/409; the draft is not lost; first draft/to be completed come from parsing.
- Forced refresh/backgrounding: the local draft is restored; the last <800ms is acceptable and noted.
- The chip returns to the board in one click; both origin branches (session/board) render.
- Corrupt files are not overwritten; revision/document conflicts recoverable; locks/backups/migration.
- The turn-tail retention row appears; the stalled ≥7 days / awaiting-acceptance quick filters work.
- The 3-step onboarding works; empty/error states.

### 10.1b P0a2 Features

- AI `task_create` creates an independent session by default (origin=current session); board creation does the same; failure keeps todo/no session + `sessionError`; no "in progress without a session".
- The origin session's chip shows "独立会话" (independent session); clicking opens the execution session; an empty execution session is prefilled with the brief.
- Create-dialog field validation; initial background/plan written to disk; a toast when the current filter does not show the newly created task.
- Tag AND/untagged/search/sorting; broken tag links/empty states.

### 10.2 Quality

- Cold start: a new session can state the next step from the task documents alone + cite at least one document section; ≥8 of 10 samples.
- Security: owner-only; path allowlist; body/document limits; symlinks rejected.
- Performance: filtering 50 active tasks <100ms; 500 tasks is P0b.
- Theme/light-dark/zh-en/keyboard focus/dialog a11y/narrow-screen accordion; three font-size tiers 10/14/22 + manual acceptance for long text.

### 10.3 Test Matrix

| Layer | Content | Constraint |
|---|---|---|
| Pure Node | board parsing/validation, state machine, templates, capture parsing (correct headings/aliases/wrong headings/empty sections/placeholders), path resolution, tag filtering | Does not import `@deepseek-ai/*` |
| Host store | withFileLock/atomic writes/revision/docs-first/backup/migration/lock contention; `mode`/`.bak`/orphan markers | Loaded inside the Host |
| API | The five routes called via `Request` against `connection.fetch`; owner/non-owner; streaming 413; bind ownership checks; document limits | No port started |
| Tools | The 5 tools' input→output/error; done rejection; subagent; conflict; doc limit; title/blocked/note validation; write(progress) rejection; in_progress+none rejection; token/description snapshots; P0b idempotent replay oracle | host-loader |
| Host E2E | A real session creates a task → files → tool result → board state → open session | Install the bundle |
| Client | `client.js` syntax/module-loading smoke; manual checklist for panel/icon/chip/drawer/409/empty state/narrow screen/keyboard/theme | Manual when browser control is unavailable |
| Lifecycle | Install/uninstall/restart; unload drain; lock release | — |

### 10.4 Product Signals

Run 2 weeks of dogfood after P0a1 per §1.5; record and compare against the thresholds; when the kill criterion triggers, roll back the scope.

## 11. Risks

| Risk | Impact | Mitigation / signal |
|---|---|---|
| Maintenance decay (task graveyard) | The board shows stale statuses | 5s undo, §6.15 turn-tail retention row, stalled/awaiting-acceptance filters, weekly revisit; maintenance decay signal |
| Capture hallucination | Documents unusable | Contract in the description + section parsing + to be completed + read first in long sessions; MVC spot checks |
| Session API changes | Bindings/drafts break | spike + degradation (bind current only/no draft); version gate |
| Cross-Host concurrency | Lost writes | Explicitly unsupported in v1; the withFileLock limitation is documented |
| File corruption | Data loss | `.bak` + corrupt retention + migration + repair prompts |
| Task spam | Noise | Explicit intent + duplicate check + subagent rejection + undo |
| review parking lot | Broken loop | One-click acceptance/send back; ≤3-day signal; falsifiable merge |
| worktree fragmentation | Created in the wrong project | P0a1 `no_project` is recoverable; resolution P1 |
| Data entering git | Sensitive information | Prompt on first use; the user decides; no auto-commit |
| Reverse proxy/desktop carrier | Panel unusable | connection.fetch spike; read-only notice without a carrier |

## 12. Decisions and Pending Confirmation

**Decided (written after review)**

- Six states kept; the AI goes at most to review; done is UI-only; review is a falsifiable merge.
- P0 split into P0a1/P0a2/P0b; drag-and-drop/OR/INDEX/keyboard/500/full switcher deferred; dogfood starts after P0a1.
- The single-task chip in the session header is in P0a1; tool card customization P0b.
- Capture = MVC + section parsing + first draft/to be completed; "已捕获" (captured) is not used.
- Host↔Client uses precise `/api` routes via `connection.fetch`; no webServer resource.
- Session binding uses `sessions.create` + `session.bind` + `openSession`; not `connectWorkspace+startSession`.
- File writes use `withFileLock` + `writeFileAtomic`; docs-first; `.bak`/migration.
- `origin` supports both session/board branches.
- INDEX is off by default and can be enabled in P0b.

**Still awaiting user sign-off (does not affect A+; defaults exist)**

1. Data directory: `.dsh/tasks/` (default) or the project root `tasks/`.
2. Whether INDEX.md is on by default (off by default, P0b).
3. Dogfood participant list and timing (default n=8: the author + 7 DSH users, at least 5 external, 2 weeks; starts after P0a1).

## Appendix A: DSH Evidence Index (current installation instance)

- Host↔Client precise routes: `dsh-client-connection/src/rpc.ts:146-176`; `rpc-host.ts:207-231`; `dsh-host-webserver/src/index.ts:65,667-694` (WebResource is read-only).
- Session creation: `dsh-api-session-controller/src/client/contract/sessions.ts:88`; `sessions/service.ts:450`; `dsh-client-ui-workspace/src/client/navigation.ts:82,91,208-260,337-350`.
- Drafts: `dsh-client-ui-conversation/src/client/contract/input.ts:238`; `input/hub.ts:85-90`.
- Prompt order: `dsh-system-prompt/src/index.ts:136-175,486-488`.
- Tool output: `dsh-tools/src/contracts.ts:27-40,90-102`; `presentation.ts:53-67`.
- Atomic writes/locks: `dsh-atomic-write/src/index.ts:80,238`.
- Pure-Node resolution limits: `dsh-app-boot/src/profile.ts`; profile resolution bootstrap.
- Slot: `main` (keyed), `sidebar.panellist` (id-addressed main), `conversation.session.header.utilities` (session-scoped list).
- Error/race reference: `dsh-tool-schedule/src/index.ts` (output oneOf, expectedUpdatedAt, subagent rejection, presentCall).

## Appendix B: Review P0 Closure Table

| Source | P0 | Where closed in this version |
|---|---|---|
| Product | Success signals/metrics | §1.5 (incl. dogfood/kill) |
| Product | Traceability/P0 too heavy | §5.0, §9 (P0a1/P0a2/P0b) |
| Product/Interaction | Unreliable session binding | §4.8 spike, §6.5/§8.B, §4.5 `session.bind` |
| Product/AI/Technical | Document concurrency/overwrite | §3.5/§3.6/§6.8 (etag/409/autosave) |
| Product/Interaction | Capture quality/"已捕获" misleading | §3.3, §6.6, §7.3 (MVC/parsing/first draft) |
| Product/Interaction/AI | AI marking done on its own | §2.5, §7.1/§7.2/§7.5 |
| Product/Interaction | Missing reverse loop | §4.3, §6.7, §8.D (chip P0a1) |
| Interaction | origin has no board branch | §2.4, §6.4 (union) |
| Interaction | Edited draft lost | §6.8 (autosave/leave protection) |
| Interaction | Status failures without rollback/undo | §6.9 |
| AI | output/error contracts | §7.1/§7.2 |
| AI | Optimistic concurrency | §7.1 (expectedUpdatedAt/expectedHash) |
| AI | Unsafe subagent | §7.5 |
| AI | prompt ambiguity/spam | §7.4/§7.7 |
| AI | task_doc semantics/size | §3.6/§7.1 |
| AI | project resolution/worktree | §7.5 |
| AI | presentCall/Result | §7.6 |
| Technical | Host↔Client channel | §4.4/§4.5 (connection.fetch) |
| Technical | Session binding | §4.5/§4.8/§6.5 |
| Technical | Cross-process/cross-file consistency | §3.5/§3.6 (withFileLock/docs-first) |
| Technical | prompt order | §7.4 (2550) |
| Technical | Testing/migration/packaging | §10.3/§3.5/§4.1 |


## Appendix C: P0a1 Implementation Record (2026-11-26)

- Location: this repository's root (bundle `dsh-mytask-board`, installed into the web profile via Plugin Manager as a local `link:`).
- Host: `src/core/board.js` (pure logic), `src/host/store.js` (atomic writes/file locks/backups), `src/host/service.js`, `src/host/tools.js` (5 tools + prompt), `src/host/api.js` (5 precise `/api/task-board/*` routes).
- Client: `client.js` (Tasks main panel, sidebar icon, session chip, turn-tail, details/document editing, create-task dialog, search/tag filtering/sorting).
- Tests: `node --test test/*.test.js` → 33/33 pass (including concurrent creation, document hash conflicts, AI done rejection, corrupt files not overwritten, client module smoke, independent session creation/binding with the origin/execution relation, the rich-brief builder's fixed sections/missing document/truncation/missing one document, wiring tests for blank prefill/no injection for non-blank, project-selection persistence, capability-map association/read/path guard/sandbox CSP, and the wiring assertion that the map Tab is already connected to the tree returned by BoardPanel).
- Host E2E: in the example-app Workspace, a real session called `task_create` → generated `board.json` + `background.md`/`plan.md`; `task_view` returned `updatedAt`/doc hash; `task_update` advanced todo→in_progress→review; AI `done` was rejected by `invalid_transition` (returning current/allowed); `task_doc append progress` wrote progress; `.bak` was generated.
- Reference analysis: `docs/REFERENCE-ANALYSIS.md` (source-level comparison of `dsh-taskboard` / `scwlkq` / `hyper`; the P0 rich task brief has landed; P1 DoD/report/revision/gate; automatic execution/worktree not introduced for now).
- Project capability map: `board.map` + `GET /api/task-board/map` + sandboxed iframe + associated/replace/unlink/unavailable states; see `docs/CAPABILITY-MAP-TAB.md` for details.
- Rich task brief: `buildTaskBrief` generates metadata/to be completed/execution requirements from the background/plan fixed sections + capture; it prefills only an empty session, `whenDraftExists:'keep'` preserves the user's draft; when documents are missing it does not fabricate.
- Binding optimization: `task_create` defaults to `session:new`; the Host creates independent sessions titled `T-XXXX · 标题` via `sessionController.create` + `workspaceRegistry.attachSession` + `sessionTitle.rename`; the origin session's chip opens the execution session by `relation: origin`; `session.provision` supports existing tasks; failure returns `sessionError` and does not silently bind the current session. The above is covered by host tests; the real E2E rebound T-0001 to the independent session `session-<uuid>` via `task_update session=new` (title `T-0001 · Align task-board view icons and font sizes with the current Web`, origin retained, status in_progress). Opening an independent session in the real UI still needs a page refresh to verify.
- Deviations from the design (implementation facts):
  1. A local profile bundle cannot resolve `@deepseek-ai/*` bare imports (tested: `schemastery`, `dsh-atomic-write`, `dsh-tools` all fail), so the Host depends on no `@deepseek-ai/*`: vendored `writeFileAtomic`/`withFileLock` (`src/host/atomic.js`) and a local `defineTool` parameter conversion; the `Config` schema is omitted and configuration goes through patch lines.
  2. `in_progress → todo` was added to the state machine as a UI-only controlled transition, for unbinding/pausing; not available to the AI.
  3. After installation, the client module requires a **page refresh** to enter the Slot graph; the current page was loaded before installation, so visual acceptance is not yet complete.
- The P0a2 create-task dialog, search/tag filtering/sorting, and empty-state CTAs are implemented; P0b/P1 (drag-and-drop, OR, INDEX, tag management, list, keyboard, automatic worktree resolution, idempotency) are not implemented and keep the phasing in the design.
