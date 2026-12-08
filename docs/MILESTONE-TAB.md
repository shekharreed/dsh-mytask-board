# Milestone Tab — Design and Interaction

> Goal: read one GitHub milestone into the board and answer "what can start, and why not".
> GitHub stays the single source of truth; the board only caches a snapshot and derives a view.

## 1. Product tradeoffs

- **Read-only projection, not a second state store.** The board never writes issue state. Editing stays on GitHub; a local copy would repeat the "same fact in two places" failure this board exists to avoid.
- **Optional per workspace.** The tab always exists; when unlinked it shows a repo/number form. Not linking never affects the task board.
- **Contracts are data, not code.** An issue body is parsed; nothing in it is executed. `gh` is called with fixed argv, never through a shell.
- **A failed sync is an error, a corrupt cache is not.** A malformed `milestone` field degrades to `null` so the board still opens; an unreachable repository surfaces as a failed action.
- **No CP1 in the UI yet.** "Is the design present in this checkout, and does its revision match the review anchor" needs repository access. The tab reports what GitHub alone can prove (depends, owner gates, clause, write sets) and leaves the repository-side check to the agent tooling.

## 2. Data model

`board.json` gains an optional `milestones` array — a registry, not a single link. Identity is `repo#number`; upsert replaces in place, newest first, capped at 8. A legacy single `milestone` field normalizes into the array on read, so old boards keep working with no migration.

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
  }]
}
```

`milestoneSync` bumps `revision` through the same `withBoard` protocol as every other mutation, so optimistic concurrency and conflict handling are unchanged.

## 3. Derivation rules

All derived fields are recomputed on read; none is persisted.

| Field | Rule |
|---|---|
| `wps` | issues whose body carries a fenced YAML block with `wp:` |
| `other` | mission / epic / bug rows without a contract — expected, not a defect |
| `broken` | a `[WP]` row whose contract is missing or unparsable — a defect, always surfaced |
| block reason | `depends open: …`, `owner gates unchecked: …`, `contract has no clause` |
| `criticalPath` | longest chain over `depends`, independent of input order |
| `collisions` | two unrelated WPs whose non-generated `write` entries overlap; generated paths (`docs/STATUS.md`, `docs/status/**`, `capability-map.*`, `tests/traceability.json`, `pnpm-lock.yaml`, root `package.json`, `scripts/test/gates.test.mjs`, `.github/workflows/ci.yml`) are ignored |
| `stale` | `fetchedAt` older than 15 minutes, or unparsable |
| cross-milestone identity | every row carries its `milestone` label; the registry key is `repo#number`, so two milestones never merge their ids |

Contract parsing tolerates what real issues contain: inline and indented `depends`, lowercase ids (`AL1-SQL-00a` never collapses into `AL1-SQL-00`), and trailing `# comment` annotations on `write` entries.

## 4. API

| Action | Payload | Result |
|---|---|---|
| `milestone.sync` | `{ repo, number }` | fresh derived view + new revision |
| `milestone.clear` | `{}` or `{ repo, number }` | remove one, or the whole registry |

The derived views also ride on the existing `GET /api/task-board/state` response as `milestones: View[]`, so the panel needs no extra request.

Failure mapping: invalid `owner/name` or milestone number → `400 INVALID_INPUT`; `gh` missing, unauthenticated, timed out, or repository unreachable → `502 UNAVAILABLE` with the last stderr lines.

## 4.1 Agent tool

`milestone_status` is read-only and has two shapes.

**Summary** (`{}`) returns one row per linked milestone for the calling workspace: repo/number/title/branch/fetchedAt, `stale`, totals (`wps/ready/blocked/closed/other/broken`), owner gates, `ready`, `criticalPath`, `collisions`, and every blocked row with its reasons. When nothing is linked it returns `linked: false` plus a hint, never an error — an empty link is a normal state.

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

**The plugin never runs these.** Nothing in the host spawns git; the board prints commands and the person (or the agent) runs them. Making the plugin able to mutate a checkout is a separate decision with its own blast radius.

## 4.2b Session binding

`milestone.session({ wp })` creates the execution Session for one package (same lifecycle as a task Session: reserved until its first turn, title renamed to `<wp> · <title>`) and returns `{ sessionId, markdown, reused }`.

The Session is created with `workspaceId` and then moved into the worktree with `workingDirectory.set` (a milestone Session is opened deliberately; it must not wait for a first turn the way a reserved task Session does). Re-clicking a package whose Session sits in the checkout root after its worktree exists moves it there through `workingDirectory.set`, and only falls back to a new Session when the Agent cannot be resolved.

The binding is stored in `board.json` as `milestoneSessions: { "<repo>#<n>:<wp>": { sessionId, createdAt } }` — a **local link**, never a copy of the work package's state. Re-clicking a package whose Session is still alive returns the same Session (`reused: true`) instead of creating another.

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

Third top-level tab next to `board` and `map`:

```
里程碑
├─ 选择器：全部 N │ AL1 · 29 │ AL2 · 12 │ + 关联里程碑     ● = 已过期
├─ 表单（折叠）：owner/repo · 编号 · 同步 · 移除
├─ CP1 行：检查设计（基线按 issue 自动派生，无输入框）
├─ 摘要（按选择显示，单个里程碑时给出完整信息）
│   标题 · repo#n · fetchedAt · [已过期] · 设计分支
│   工作包 / 可开工 / 阻塞 / 已关闭 / 契约不可解析
│   Owner gates G1☐ …  ·  关键路径 A → B  ·  写集冲突 X × Y
├─ 工具条：全部 │ 可开工 │ 被阻塞   🔍 搜索   12 / 29
└─ 列表（可开工优先，同组按 issue 号）
     AL1-SQL-00a  #22  open  medium  L1  关键路径
     标题 · design § · 阻塞原因
     工作区：未创建 · 会话：未绑定
     将创建 .dsh/worktrees/al1-sql-00a（分支 wp/al1-sql-00a）
     [ 开工 ]  [ ▾ 更多 ]
```

**One row, one primary action.** `开工` creates the worktree when it is missing, opens the bound Session, and seeds a blank draft with the brief; the label becomes `继续` once a Session is bound, and `准备中…` while the call runs. `▾ 更多` holds the manual paths: session only, worktree only, copy brief, copy commands.

There is no worktree checkbox and no merge checkbox: the worktree is what the flow is for, and the design branch is merged only when the design is absent at the base — a decision the server makes from the same read-only probe CP1 uses.

- The row's state line is a fact (`existsSync` + `board.json`), not a memory: 工作区 shows the relative path or 未创建, 会话 shows 已绑定 or 未绑定.
- **全部** mode merges rows from every linked milestone and tags each row with its milestone, so two repositories never become indistinguishable.
- **Grouped by parent issue** (mission / epic), collapsible, with per-group counts. Rows carry `L<n>` — the dependency depth, 1 for a leaf — and are indented by it, so "what comes first" reads top-down instead of by issue number.
- Rows on the critical path carry a brand-coloured rail and a `关键路径` tag; `L15` in AL1 means the deepest chain is fifteen work packages long.
- Filters are the management primitive: *可开工* answers "what now", *被阻塞* answers "what is stuck"; the count on the right is `shown / total`.
- Block reasons stay the primary text: when everything is blocked, the useful answer is *why*, not a colour.

## 6. Non-goals

- Writing to GitHub (comment, close, label) — out of scope for this tab.
- Switching the source checkout — work package work always happens in a new worktree, so the checkout you are reading this in keeps its branch.
- Storing per-WP execution state — the board already has tasks for local work; duplicating WP state would create a third source of truth.
- CP1 (design in base / review-anchor drift) — needs a checkout; keep it in the agent-side loop check.
- Scheduling or auto-refresh — a manual sync plus the stale badge is enough at 35 items.
- Cross-milestone dependency analysis — `depends` only resolves inside one milestone; identical work-package ids in two repositories stay separate by registry key.
