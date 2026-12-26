# Milestone Tab — Design and Interaction

> Goal: read one GitHub milestone into the board and answer "what can start, and why not".
> GitHub stays the single source of truth for issues; the board caches a snapshot and derives a view. It also stores a **local execution plan** (`milestonePlans`) — a planning decision, never issue state.

## 1. Product tradeoffs

- **Read-only issue projection plus a board-local plan.** The board never writes issue state; editing stays on GitHub. The only local decision is the execution order (`milestonePlans`), keyed by `repo#number`; it is validated against the snapshot and never becomes a second copy of issue state.
- **Optional per workspace.** The tab always exists; when unlinked it shows a repo/number form. Not linking never affects the task board.
- **Contracts are data, not code.** An issue body is parsed; nothing in it is executed. `gh` is called with fixed argv, never through a shell.
- **A failed sync is an error, a corrupt cache is not.** A malformed `milestone` field degrades to `null` so the board still opens; an unreachable repository surfaces as a failed action.
- **No CP1 in the UI yet.** "Is the design present in this checkout, and does its revision match the review anchor" needs repository access. The tab reports what GitHub alone can prove (depends, owner gates, clause, write sets) and leaves the repository-side check to the agent tooling.

## 2. Data model

`board.json` gains an optional `milestones` array — a registry, not a single link. Identity is `repo#number`; upsert replaces in place, newest first, capped at 8. A legacy single `milestone` field normalizes into the array on read, so old boards keep working with no migration. A parallel `milestonePlans` map stores the local execution order; `milestone.clear` removes the plan with its snapshot, while a sync keeps it and revalidates it on read.

```json
{
  "milestones": [{
    "version": 1,
    "repo": "shekharreed/appbase",
    "number": 1,
    "title": "AL1",
    "branch": "claude/appbase-cordis-arch-review-45f982",
    "gates": { "G1": false, "G2": false },
    "fetchedAt": "2026-12-08T06:00:00.000Z",
    "issues": [
      { "number": 22, "title": "[WP] AL1-SQL-00a · …", "state": "open", "wp": "AL1-SQL-00a",
        "design": "docs/architecture/designs/AL1-SQL-SEAM.md", "designSection": "§4, §13",
        "clause": "N/A (gate WP)", "oracle": "spec", "depends": [], "gates": ["G1", "G3"],
        "write": ["pnpm-workspace.yaml"], "dod": ["pnpm verify"] }
    ]
  }],
  "milestonePlans": {
    "shekharreed/appbase#1": {
      "version": 1,
      "order": ["AL1-SQL-00a", "AL1-SQL-00b", "..."],
      "note": "AI: critical path first; TBL-01 after SQL-00",
      "source": "agent",
      "updatedAt": "2026-12-09T06:30:00.000Z"
    }
  }
}
```

`milestoneSync` bumps `revision` through the same `withBoard` protocol as every other mutation, so optimistic concurrency and conflict handling are unchanged. `milestonePlans` is a **board-local decision**, never issue state: a sync does not overwrite it, and it is validated against the refreshed snapshot on read.

## 3. Derivation rules

All derived fields are recomputed on read. The local execution plan is the one persisted planning decision; it is never a derived field and is revalidated against the refreshed snapshot.

| Field | Rule |
|---|---|
| `wps` | issues whose body carries a fenced YAML block with `wp:`; these alone form the execution graph |
| `otherIssues` | sorted `{number,title,state}` inventory of mission / epic / bug / closeout rows without a contract — expected, not defects; read-only and outside the graph |
| `broken` | a `[WP]` row whose contract is missing or unparsable — a defect, always surfaced |
| `totals` | `{issues, wps, ready, blocked, closed, other, broken}`; `issues = wps + other + broken`, and `closed` counts closed WPs only (never non-WP issues) |
| block reason | `depends open: …`, `owner gates unchecked: …`, `contract has no clause`, `dependency cycle` |
| `criticalPath` | longest chain over `depends`, deterministic tie-break (length, terminal issue, full id sequence); cycle nodes excluded |
| `order` | 1..N reading position: a valid local plan when present; otherwise the stable auto order (layer, critical path, unlock count, issue number; cycle nodes last) |
| `derivedOrder` | the auto order, even when a plan is applied; used by the "按依赖自动" view and the editor's fill action |
| `blocks` | direct dependents (reverse known `depends`), stable by issue number |
| `externalDeps` | `depends` ids absent from this milestone; still block readiness, never become edges |
| `cycle` | a node Kahn cannot process: in a dependency cycle or depending on one; no total order exists |
| `plan` | `{status: applied|invalid, source, updatedAt, note, order, issues}`; an invalid plan falls back to `derived` and keeps the stored order for editing |
| `collisions` | two unrelated WPs whose non-generated `write` entries overlap; generated paths (`docs/STATUS.md`, `docs/status/**`, `capability-map.*`, `tests/traceability.json`, `pnpm-lock.yaml`, root `package.json`, `scripts/test/gates.test.mjs`, `.github/workflows/ci.yml`) are ignored |
| `stale` | `fetchedAt` older than 15 minutes, or unparsable |
| cross-milestone identity | every row carries its `milestone` label; the registry key is `repo#number`, so two milestones never merge their ids |

Contract parsing tolerates what real issues contain: inline and indented `depends`, lowercase ids (`AL1-SQL-00a` never collapses into `AL1-SQL-00`), and trailing `# comment` annotations on `write` entries.

## 4. API

| Action | Payload | Result |
|---|---|---|
| `milestone.sync` | `{ repo, number }` | fresh derived view + new revision |
| `milestone.plan` | `{ repo, number, order, note?, clear? }` | validate a complete WP order (topological, full set) and store it, or clear the plan; returns the updated views/plan |
| `milestone.clear` | `{}` or `{ repo, number }` | remove one, or the whole registry (and its plan) |

The derived views also ride on the existing `GET /api/task-board/state` response as `milestones: View[]`, so the panel needs no extra request.

Failure mapping: invalid `owner/name` or milestone number → `400 INVALID_INPUT`; `gh` missing, unauthenticated, timed out, or repository unreachable → `502 UNAVAILABLE` with the last stderr lines.

## 4.1 Agent tool

`milestone_status` is read-only. `milestone_sync` is the write tool for the GitHub refresh (the same Host operation as the tab's Sync button), and `milestone_plan` is the write tool for the local order (see below).

**Summary** (`{}`) returns one row per linked milestone for the calling workspace: repo/number/title/branch/fetchedAt, `stale`, totals, owner gates, `ready`, `criticalPath`, `collisions`, `otherIssues`, every blocked row with its reasons, and the full `wps` graph (`depends`, `blocks`, `openDeps`, `gatesUnchecked`, `externalDeps`, `ready`, `cycle`, `order`) plus `orderSource` and `plan`. The full graph is what an agent needs to propose an order; `otherIssues` is context only and never becomes a WP, dependency or completion denominator. The output schema is closed over these fields, so the producer mapping is explicit rather than spreading the view's `totals` wholesale. When nothing is linked it returns `linked: false` plus a hint, never an error.

**Sync** (`milestone_sync`) — write tool. It calls the same `milestoneSync` Host operation as the tab's Sync button: fetch the milestone and its issues from GitHub and replace the local snapshot. Pass `repo` and `number` to sync one linked milestone; omit both when exactly one milestone is linked. It writes the local cache only; GitHub is not modified. Use it after an issue closes, a PR merges, or owner gates change, then read `milestone_status` for the refreshed readiness. A `gh` failure returns `UNAVAILABLE` (not `internal_error`).

**Execution plan** (`milestone_plan`) — write tool. Given a complete ordered WP list (every WP exactly once, every known dependency before its dependent) and an optional `note`, it validates the order against the current snapshot and stores it locally. Unknown/duplicate/missing WPs, dependency-order violations and cycles are returned as `invalid_input` with a readable `issues` list; an invalid plan is never stored. `clear: true` returns to the automatic order. Read `milestone_status` first; the board rejects an order that violates `depends`.

**One work package** (`{ wp, base? }`) returns the execution context for that package in a single call:

```
WP AL1-SQL-01 (#26, open) in shekharreed/appbase#1 - blocked
  design: docs/architecture/designs/AL1-SQL-SEAM.md · §3, §4.5, §9
  clause: AL-SQL-16 · oracle: spec · size: medium
  depends: AL1-SQL-00 · owner gates: G1, G2, G5, G7
  blocked: depends open: AL1-SQL-00; owner gates unchecked: G1, G2, G5, G7
  CP1: none (al1/49-on-main @ 5bcbbc4f3ec4, rev 64409e038c20, anchor f809241509fa)
  write (11): …
  dod: …  start: git fetch origin && git switch -c wp/al1-sql-01 origin/main
```

This is the reason the tool exists: the contract, the two checkpoints and the start commands arrive together, so an execution session does not need a second round trip to `gh issue view`.

Refreshing the cache is deliberately *not* a tool: it is a network action the user triggers from the tab (`milestone.sync`), so an agent cannot silently re-read GitHub mid-turn.

## 4.1b CP1 probe (read-only git)

The tab can answer "is the design actually in my checkout, and is it the revision that was reviewed?" — the one thing GitHub cannot tell you.

`milestone.checkDesign` takes **no input**. Each work package's ref is derived, in order:

1. the branch named in the issue's own `github.com/.../blob/<ref>/<design>` link (`issue-link`, 29/29 in AL1);
2. the mission issue's `branch:` field (`mission-branch`);
3. `origin/main` (`default`).

A branch name from a URL is usually only a remote-tracking ref locally, so the probe resolves the requested form first and then `origin/<name>`; the merge commands target the resolved `origin/` form for the same reason.

It runs **read-only git** in the workspace: `rev-parse --verify`, `rev-parse <base>:<path>`, `show <base>:<path>` and `show <anchor>:<path>`. Fixed argv, no shell, 15 s timeout, paths and refs validated (no `..`, no leading `-`). It writes nothing.

Paths are deduplicated, so 29 work packages over four design documents cost a handful of git calls.

| status | meaning | UI |
|---|---|---|
| `absent` | the file is not on the base ref | 设计未落地 |
| `body` | body (before `## 14.`) differs from the reviewed revision | 设计已变更 |
| `none` | body identical; only the review block was appended | 设计正常 |
| `unpinned` | no `doc_rev` anchor (plans) | 无评审锚点 |
| `missing` | the anchor commit is not in this checkout (shallow clone) | 锚点不可达 |

Results are grouped by ref and shown per row only after the user clicks **检查设计**; nothing is cached in `board.json`, because the checkout changes independently of GitHub. The panel states the rule ("base derived from each issue") instead of asking for a ref — a hand-typed ref can silently answer a question nobody asked.

## 4.2 Start commands (print, never execute)

Each work package carries two command variants, both built by the pure `claimPlan`:

```bash
git fetch origin
git switch -c wp/al1-sql-01 origin/main
# design: docs/architecture/designs/AL1-SQL-SEAM.md · §3, §4.5, §9
# clause: AL-SQL-16 · oracle: spec
```

The panel does not show the block by default any more: the row states what will happen in one line, and the full commands live behind **▾ 更多 → 复制命令**.

**Closed packages are read-only.** The card shows a `已完成` badge and a dimmed row; its primary action is `查看会话` when a Session is bound (the existing Session is opened for review, no new Session or worktree) or `复制开工简报` when none is bound. `milestone.start`, `milestone.claim` and a new `milestone.session` for a closed WP return `invalid_input`; `milestone.session` with a bound Session and `milestone.brief` remain available. `▾ 更多` for a closed row offers only the bound Session and the brief.

**The plugin never runs these.** Nothing in the host spawns git; the board prints commands and the person (or the agent) runs them. Making the plugin able to mutate a checkout is a separate decision with its own blast radius.

## 4.2b Session binding

`milestone.session({ wp })` creates the execution Session for one package (title renamed to `<wp> · <title>`) and returns `{ sessionId, markdown, reused }`.

The Session is created with `workspaceId`, **moved into the worktree**, and **kept a Workspace member** (`ensureMilestoneMember`). Membership is what makes the composer editable: DSH renders a blank Session that belongs to no Workspace inert, so a detach here produced a page that accepted no input and could never reach the first turn that would have re-attached it (see [`SESSION-LIFECYCLE.md`](SESSION-LIFECYCLE.md)). A failed move or attach is returned as a `warning` and shown in the panel, and never costs the Session its membership. `reconcileMilestoneSessions` runs on every `/state` load and at startup: it attaches blank bindings (repairing any binding an older build detached) and detaches only unbound leftovers inside the worktree root. Re-clicking a package whose Session sits in the checkout root after its worktree exists moves it there through `workingDirectory.set`, and only falls back to a new Session when the Agent cannot be resolved.

The binding is stored in `board.json` as `milestoneSessions: { "<repo>#<n>:<wp>": { sessionId, createdAt } }` — a **local link**, never a copy of the work package's state. Re-clicking a package whose Session is still alive returns the same Session (`reused: true`) instead of creating another. For a **closed** package with a bound Session, `milestone.session` returns that Session for review without moving it; for a closed package without a binding it throws `invalid_input` instead of creating one.

The panel then opens that Session and, only when its draft is blank, seeds the conversation with the work brief. A dead Session id is ignored and replaced on the next click.

## 4.2c Worktree creation (the only write)

`milestone.claim({ wp, worktree: true, mergeDesign?, base? })` is the single action that writes to a checkout. Its scope is deliberately narrow:

- it creates **one new worktree** at `<workspace>/.dsh/worktrees/<slug>` (configurable via `worktreeRoot`) on a new branch `wp/<slug>`;
- it **never** switches, resets, cleans or checks out anything in the source repository — verified by a test that compares `HEAD` before and after;
- fixed argv, no shell; branch names must match `wp/[a-z0-9-]+`; the base ref is validated;
- **idempotent by inspection**: an existing branch or an occupied path is reported (`branch-exists`, `path-exists`) instead of being overwritten;
- it merges the design branch itself when the design is not present at the base (`git merge --no-ff origin/<ref> --no-edit` inside the new worktree), so no checkbox is needed;
- without `worktree: true` it returns the commands and touches nothing.

## 4.3 Work brief

`milestone.brief({ wp })` composes a markdown brief for one package — the text a session should start from. It probes the worktree state itself, so the text never disagrees with disk:

```
# AL1-SQL-01 · issue #26
> shekharreed/appbase#1 · open · L4 · 关键路径
## 设计      file, section, derived base ref
## 契约      clause/oracle/size, dependencies marked 未闭合, gates marked 未勾选
## 工作区   (when the worktree exists: relative path, absolute path, branch)
## 开工命令  (only when it does not exist yet)
## 写集      every write[] entry
## 验收      DoD as checkboxes
## 停止条件  the three stop conditions
```

It is markdown because it is pasted into a conversation, not parsed. The panel copies it; `milestone_status({ wp })` returns the same text as `brief` so an agent can hand it over without a second call.

## 4.4 Automated end-to-end run

`scripts/e2e-milestone.mjs` walks the whole chain against a fixture milestone, in a throwaway git worktree, and prints PASS/FAIL per step:

```
npm run e2e:milestone -- --milestone 2 --workspace <checkout>
```

It covers: sync → derived view (ready, block reasons, groups, layers) → persistence through the real store → CP1 probe over derived refs → brief → the same brief through the HTTP action route → session provisioning and reuse → worktree creation, idempotency, and that the source checkout does not move.

The fixture lives outside the product line: milestone `E2E-FIXTURE` with a ready package, a blocked package (dependency + gate), a broken contract and a mission issue whose gate stays unchecked. The run refuses to start if the claim branch already exists, and removes its worktree, branch and temp directory afterwards.

## 5. UI

Third top-level tab next to `board` and `map`. The tab has three order views:

| View | Content |
|---|---|
| 执行计划 (`plan`) | default when a valid local plan exists; a **flat list** in the plan's total order (re-grouping by layer would change the user's order) |
| 按依赖自动 (`auto`) | the stable derived order, grouped into dependency waves (`L1..`) with the deterministic critical-path strip |
| 按 Epic (`epic`) | the original mission/epic grouping for ownership |

```
里程碑
├─ 选择器：全部 29 工作包 · 15 其他 issue │ AL1 · 29 工作包 · 15 其他 issue │ AL2 · 12 工作包 │ + 关联里程碑     ● = 已过期
├─ 执行计划：AI · 2026-12-09 14:30 · 29 项       [同步] [编辑顺序] [恢复自动]
│   排序理由：……（可展开）   ⚠ 缓存已过期 / 门禁未勾选提示
├─ 现在可开工：AL1-SQL-00a（按当前顺序）
├─ 工具条：[执行计划] [按依赖自动] [按 Epic] · [全部] [可开工] [被阻塞] [显示已完成] 🔍
├─ 计划列表（平铺，顺序即 plan.order）
│   #1  AL1-SQL-00a  #22  CP  L1  [已完成]  依赖 无 · 解锁 SQL-00b, SQL-00
│       门禁 G1☐ G3☐   [查看会话] [▾ 更多]
│   #27 AL1-HOST-01  #25  CP  L15  依赖 API-04○ API-05○ … · 解锁 API-06
├─ 其他 issue（非 WP） · 15                     [展开/收起]
│   #83  [BUG] …                              待处理
│   #100 [Closeout] …                         已关闭
└─ 计划失效横幅（若有）：新增/删除 WP、依赖冲突 → 回退自动，旧 plan 保留可编辑
```

The **plan editor** is a textarea (one WP id per line) plus an optional rationale. Save validates the full set and the dependency order; the server is authoritative and returns readable `issues`. `用自动顺序填充` prefills the derived order; `恢复自动` clears the plan.

**One row, one primary action.** `开工` creates the worktree when it is missing, opens the bound Session, and seeds a blank draft with the brief; the label becomes `继续` once a Session is bound, and `准备中…` while the call runs. A **closed** package never offers `开工`/`继续`: the primary is `查看会话` when bound, `复制开工简报` otherwise; `▾ 更多` holds only the paths that are valid for the row. The host rejects start/claim/new-session for a closed package, so a stale UI cannot create a worktree for finished work.

There is no worktree checkbox and no merge checkbox: the worktree is what the flow is for, and the design branch is merged only when the design is absent at the base — a decision the server makes from the same read-only probe CP1 uses.

- Direct **同步** lives in the plan header/summary, not only behind `+ 关联里程碑`; stale/gate warnings point at it.
- **全部** mode keeps a summary per linked milestone; each milestone has its own plan and order. Do not merge unlike plans into one global order.
- Each card shows `order`, `L<layer>`, `CP`, a `已完成` badge for a closed WP (dimmed row, no Start/Continue), `依赖` chips (`✓ 已完成` / `○ open` / `?` external), `解锁` chips, and structured blockers. The card's secondary facts (design, worktree, session) stay below; the primary action is Start/Continue for open WPs and View session/Copy brief for closed ones.
- Done WPs are hidden by default; `显示已完成` reveals them; the plan still covers the full set, and the compact/summary header shows `已完成 N` next to `可开工` and `阻塞`.
- `otherIssues` render in their own expanded-by-default section after the WP list, sorted by issue number, with a GitHub link, title and open/closed label. They are read-only (no Start, claim or PR actions), ignore the order views and WP filters, and are not hidden by `显示已完成`. When all WPs are closed and hidden, the completed-filter notice explains the empty WP list while this section remains visible; the selector appends the other-issue count when non-zero and the summary always shows both `工作包` and `其他 issue` counts.
- The critical path strip is the derived longest chain (deterministic), even when the plan order differs; it is an insight, not the plan.
- Filters: *可开工* answers "what now", *被阻塞* answers "what is stuck"; the count on the right is `shown / total`.
- When a plan is invalid, the UI falls back to the auto order and keeps the stored plan for editing; it never silently rewrites the plan.

## 6. Non-goals

- Writing to GitHub issue state (comment, close, label) — out of scope for this tab. The separately scoped work-package PR hand-off ([PR-CREATION.md](PR-CREATION.md)) can push the WP branch and create a PR only after explicit user confirmation; it never writes issue state.
- Switching the source checkout — work package work always happens in a new worktree, so the checkout you are reading this in keeps its branch.
- Storing per-WP execution state — the local `milestonePlans` order is a planning decision (one list per milestone), not a copy of issue state; the board still owns no WP status.
- Local dependency overrides that change `blocked` — depends stays GitHub-derived; P1 may add ordering-only constraints, clearly labelled, without a second blocked source.
- CP1 (design in base / review-anchor drift) — needs a checkout; keep it in the agent-side loop check.
- Scheduling or auto-refresh — a manual sync plus the stale badge is enough at 35 items.
- Cross-milestone dependency analysis — `depends` only resolves inside one milestone; identical work-package ids in two repositories stay separate by registry key.
