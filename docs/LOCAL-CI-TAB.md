# LOCAL-CI Tab — Issue Link, Run Detail, and Retention

> Goal: make one LOCAL-CI run first-class in the task board — visible from the GitHub issue row it belongs to, openable as a full panel tab in a GitHub Actions–like page, and cleanable on both the local machine and a remote runner before its disk space becomes a problem.

Status: design (interaction and system contract). No code in this document.

## 0. Decisions at a glance

| # | Decision | Why |
|---|---|---|
| D1 | CI is a **top-level panel tab** (`Tasks / CI / Milestone / Capability map`), not a drawer or a new plugin | The panel already owns Workspace, worktrees, WP rows and fixed-argv host execution; a detail drawer cannot hold jobs, steps and logs |
| D2 | The issue row gains a **CI status chip** and a `查看执行详情` entry | The user asked for the status and the entry where the work package already lives |
| D3 | A run is linked to a WP **by derivation**, not by persisting a link: `run.git.branch === wp/<slug>` (or the worktree slug), latest run wins | No `board.json` migration, no stale links, and the key already exists in both systems (`milestoneStart` creates `wp/<slug>` and `.dsh/worktrees/<slug>`) |
| D4 | Opening the chip **deep-links into the CI tab** with the run selected and a context banner (`← 里程碑`) | One predictable destination; the tab is reachable from the sidebar too |
| D5 | The detail page mirrors **GitHub Actions**: run header → jobs → steps → per-step logs, plus Summary and Artifacts | Immediate recognition; the information model of `run.json` already has jobs/steps |
| D6 | CI data stays **external**: the plugin reads the LOCAL-CI index/run directory and never writes CI state into `board.json` | Same doctrine as the Milestone tab (GitHub is the source) and the Capability map (the file is the source) |
| D7 | Cleanup is **preview-first** and has two levels: one run, or a policy (`keep latest N`, `older than D days`, scope); running runs are never deleted | Remote disk is finite; deletion is irreversible; a dry-run keeps the destructive step explicit |
| D8 | Retention **belongs to LOCAL-CI** (`ci:local gc` / new `ci:local rm`); the plugin only renders the plan and calls it | One implementation of "what is deletable"; no second deletion policy to drift |
| D9 | Live logs are **phase 3**: LOCAL-CI writes step logs at step end, so V1 shows the current step and completed steps. A `run.log` tee (LOCAL-CI change) enables continuous log tailing | Honest UX; no fake spinner pretending to be a live log |

## 1. Product framing

### 1.1 Users and scenarios

- A developer opens the **Milestone** tab to see "what can start". After starting `AL1-EVT-03` and running LOCAL-CI on `wp/al1-evt-03`, the same issue row should say whether CI passed, without switching to a terminal.
- The same developer gets a failing run from a colleague (or from the agent) and wants the step and log without SSH-ing to `self-ci-runner` and reading `/tmp/local-ci-*.out`.
- A runner's disk fills up after a week of verify runs. The developer wants to see how much is used and delete old runs **on the remote machine**, with a preview, without touching the newest run or anything currently running.

### 1.2 Problem

- LOCAL-CI results are rich (`run.json`, `steps/*.log`, `summary.md`, `artifacts/`) but discoverable only through the CLI or by opening a path.
- Remote runs are worse: the index lives in the runner's `~/.cache/appbase-ci`, the run directory lives inside a remote worktree, and the only current "UI" is `ssh … tail -f`.
- The board knows the issue → worktree → branch chain but not the CI result; the CI result knows the branch but not the issue.
- Nothing manages run data over time; the remote runner is shared, so cleanup must show whose runs are affected.

### 1.3 Success signals

| Signal | Target |
|---|---|
| Chip accuracy | For a WP with a `wp/<slug>` run, the chip shows that run's state within one poll (≤ 5 s local, ≤ 15 s remote) |
| One-click depth | WP chip → run detail in one click, with the branch filter already applied |
| No dead links | A deleted run selected by the page falls back to the next run or an explicit empty state; no 404 view |
| Cleanup safety | 100% of deletions happen after a dry-run listing; running runs are never offered |
| Remote space | The runner header shows free space and total run bytes; a warning appears below the configured threshold |

### 1.4 Non-goals

- Writing anything to GitHub: issues, checks, PRs. The board never becomes a GitHub client.
- Replacing `ci:local`: the plugin does not parse workflows, run steps, or manage services.
- Storing run history in `board.json` or a second database.
- Starting/re-running jobs in V1 (needs a `run --detach --json` contract; phase 3).
- Multi-user access control, runner scheduling, or a hosted dashboard.

### 1.5 Fit with the existing plugin

| Existing capability | Reused as |
|---|---|
| Workspace registry and `project.path` | Scope runs to one Workspace; filter `runDir` under the workspace (including `.dsh/worktrees/**`) |
| Milestone WP rows and `milestoneStart` | `wp.branch` is already `wp/<slug>`; the worktree is already `.dsh/worktrees/<slug>` — that is the entire link key |
| Fixed-argv host execution (`git`, `gh`) | Same discipline for `ssh`, `du`, `df`; no shell interpolation |
| `ActionButton`, cards, theme tokens, `DICT` | Same visual language and i18n; no new UI library |
| `/api` owner-only carrier, action route | New routes reuse the carrier; mutations go through the existing action POST |
| Agent tools (`task_*`, `milestone_*`) | Read-only `ci_*` tools; management stays user-only |
| External-source doctrine (Milestone, Capability map) | CI source of truth stays LOCAL-CI; the plugin caches only in memory |

## 2. Domain model

### 2.1 Identity and linking

```text
WP (issue) ── wp.branch = "wp/<slug>" ──┐
             worktree  = ".dsh/worktrees/<slug>" │
                                                 ├── Run (LOCAL-CI)
Run = <runner>:<runId>                            │   run.git.branch
  run.json.git.branch ───────────────────────────┘   run.git.worktree
  runDir/reports/local-ci/<date>/<worktree>-<runId>/
```

- `slug = wp.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')` — the same `workPackageSlug` the plugin already uses.
- `wpBranch = wp/<slug>`; `wpWorktree = .dsh/worktrees/<slug>`; `worktreeName = <slug>`.
- A **RunRef** is `local:<runId>` or `<remoteId>:<runId>`; `runId` matches `^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{6}$`.
- A **CiLink** is derived on read: `{ wp, milestoneKey, title, branch, run }`.

Matching order (first match wins; all are exact string/path comparisons, never prefix-only):

| Priority | Rule | Notes |
|---|---|---|
| 1 | `run.git.branch === wp.branch` | Primary; survives a moved worktree |
| 2 | `run.git.worktree === slug` | Fallback for an index/run record without a branch |
| 3 | `run.runDir` is under `<project>/<worktreeRoot>/<slug>/reports/local-ci/` | Local only, last resort |
| — | no match | The WP is shown as `CI 未运行`, not as an error |

- **Latest per WP**: maximum `startedAt`; ties break on `runId` descending. A running run beats a finished run only because it started later; no special casing.
- **Multiple milestones**: two WPs with the same `wp` id cannot coexist in one repo; `slug` collisions across repos in one workspace are not possible (one Workspace = one checkout). The milestone key is kept for display only.
- **Closed WPs** still show their latest run; a closed issue does not hide evidence.
- **No link persistence**. If branch matching later proves insufficient (renamed branch, CI on another branch), the fallback is a deliberate `ciLinks` override in `board.json` — a separate decision, not part of V1.

### 2.2 Run states

| LOCAL-CI state | Chip | GitHub Actions analogue | Meaning |
|---|---|---|---|
| `running` | ● brand, text `运行中` / `running` | In progress | The run is still writing; never deletable |
| `passed` | ● success, `通过` | Success | Every step passed |
| `partial` | ● warning, `部分通过` | Success with warnings | Steps passed but `degraded` is non-empty |
| `failed` | ● error, `失败` | Failure | At least one step failed |
| `cancelled` | ● secondary, `已取消` | Cancelled | SIGTERM/SIGINT |
| missing/unknown | ● secondary, `未知` | — | Index unreadable or an unknown future state; never shown as passed |
| `none` | ● secondary, `未运行` | No run | No matching run exists |

### 2.3 Data sources

| Source | Used for | Cost |
|---|---|---|
| `$APPBASE_CI_HOME/runs/<runId>.json` | Run list (index-level) | One small JSON per run |
| `runDir/run.json` | Detail: `summary.jobs[].steps[]`, `git`, `degraded`, artifacts | One JSON per opened run |
| `runDir/steps/<NN>-<slug>.log` | Per-step log | Tail read only |
| `runDir/summary.md` | Summary sub-tab | One small file |
| `runDir/artifacts/**` | Artifacts sub-tab (list) | Directory walk, no content |
| `df -Pk <dir>` / `statfs` | Free space per runner | One command per poll at most |
| `du -sk <runDir>` | Size fallback for old runs | On demand only |

### 2.4 Index fields (LOCAL-CI prerequisite, additive)

The current index is enough to list but not to link or size: it has `worktree`, not `branch`; it has no `sizeBytes`. Add three fields at finalize:

```json
{
  "schemaVersion": 1,
  "runId": "20261211T084438Z-73c748",
  "runDir": "/home/devbox/appbase-ci/al1-evt-03-work/reports/local-ci/2026-12-11/al1-evt-03-work-20261211T084438Z-73c748",
  "pid": 60816,
  "startedAt": 1765442678000,
  "finishedAt": 1765443566849,
  "state": "passed",
  "exitCode": 0,
  "workflow": ".github/workflows/ci.yml",
  "event": "pull_request",
  "worktree": "al1-evt-03-work",
  "branch": "wp/al1-evt-03",       // new
  "headSha": "938be319…",           // new
  "sizeBytes": 12345678              // new
}
```

- Additive; `schemaVersion` stays `1` so older readers keep working. The plugin must still tolerate missing fields (fallback: read `run.json` for a local run; show `—` for remote old runs).
- `sizeBytes` is measured once after finalize (walk the run dir, excluding nothing — step logs and artifacts are the point).
- This is the only LOCAL-CI change V1 needs; it makes the WP chip cheap (no N remote `cat` calls).

## 3. Information architecture

### 3.1 Panel tabs

```text
┌ Tasks ─────────────────────────────────────────────────────────────────┐
│ 任务看板   CI  里程碑  能力地图                 [Workspace ▾] [刷新]   │
├────────────────────────────────────────────────────────────────────────┤
```

- Recommended order: `Board / CI / Milestone / Capability map`. CI sits next to the board because it is an operational view; the map moves last because it is reference material.
- If changing the order is undesirable in the first release, append `CI` after `Milestone` and move it later; the navigation model does not change.
- The tab is always present. With `localCi.enabled: false`, it shows a configuration card (see §8.5), not an error.

### 3.2 Navigation model

The panel already has an intent object for cross-slot navigation (`navigation.pending` for a task). Add a symmetric CI intent:

```js
navigation.pendingCi = { runner: 'self-ci-runner', runId: '20261211T084438Z-73c748', wp: 'AL1-EVT-03', from: 'milestone' }
```

Flow for the WP chip:

1. The chip is clicked → `openCiRun({ wp, ref })`.
2. Set `navigation.pendingCi`, `setView('ci')`, and remember `ciReturn = 'milestone'`.
3. The CI tab resolves the ref, sets the branch filter to `wp/<slug>`, selects the run, and consumes the intent.
4. The CI page shows a context bar: `AL1-EVT-03 · wp/al1-evt-03 · 来自里程碑` and a `← 里程碑` button (only when `ciReturn === 'milestone'`).
5. `← 里程碑` switches back to the Milestone tab; the CI selection is kept for the next visit.

Direct entry from the sidebar tab has no context bar and no return button; it opens the last selected run (persisted per Workspace) or the newest run.

Intent arbitration: the panel effect consumes `pendingCi` before `pending` (task), because a CI chip click is an explicit destination. A chip click clears a stale task intent; a task chip click clears `pendingCi`. The two intents never open two views in one tick.

Persistence:
- `dsh.task-board.view` already exists; add `ci` to `VIEWS`.
- New `dsh.task-board.ci.<workspaceId>` stores `{ ref }` (not logs); if the run no longer exists, fall back to the newest.
- No URL routing: the panel has no route. Deep-linking from a WP is in-panel; a browser refresh loses the intent but keeps the tab and last ref. This is called out as a known limitation.

## 4. Issue row: status and entry

### 4.1 Placement

The WP card is already dense (order, id, issue number, state, size, layer, CP1, critical, ready, dependencies, blockers, worktree/session, actions). Add one dedicated line **after the worktree/session line**, before the action row:

```text
┌──────────────────────────────────────────────────────────────────────┐
│ #1  AL1-EVT-03  #40  open   M  L2  design ok  critical  ready        │
│ [WP] AL1-EVT-03 · Realtime delivery target, tables.* channel …       │
│ docs/architecture/designs/AL1-EVENTS.md · §1, §5, §7, §8, §9         │
│ Depends: AL1-EVT-02, AL1-TBL-01   Unlocks: (none)                    │
│ 工作区：.dsh/worktrees/al1-evt-03 · 会话：已绑定                     │
│ CI  ● 通过 · 14m49s · 2 小时前 · self-ci-runner        查看执行详情 → │
│ [开工]  [▾ 更多]                                                     │
└──────────────────────────────────────────────────────────────────────┘
```

- The whole `CI …` line is one button (`role="button"`, focusable, `aria-label`); the trailing `查看执行详情 →` is its affordance, not a nested button.
- The chip is shown when `worktreeState.exists === true` **or** a matching run exists. A WP that was never started and has no run shows nothing (avoids noise on dozens of `todo` rows).
- For a closed WP, keep the chip when a run exists (evidence of the last run).
- The card's action row remains `开工 / ▾ 更多`; the CI line is the only new interactive element.

### 4.2 States and copy

| Situation | Row content | Click |
|---|---|---|
| Matching run | `CI ● 通过 · 14m49s · 2 小时前 · self-ci-runner` | Open that run |
| Running | `CI ● 运行中 · 3m12s · self-ci-runner` | Open with auto-refresh |
| Failed | `CI ● 失败 · 14m · 昨天 · self-ci-runner` | Open at the first failed step |
| No matching run, worktree exists | `CI ○ 未运行` + `查看` | Open the CI tab filtered to the WP branch, empty state with how-to-run |
| Runner unreachable | `CI ◌ 状态不可用` + retry | CI tab with the runner's error banner |
| Index unreadable | `CI ◌ 未知` | CI tab; do not claim passed |

- Colors: success / error / warning / brand / secondary tokens only.
- Tooltip (native `title`): workflow, branch, short sha, duration, target, run id.
- If more than one run matches, the chip shows the latest and a count (`· 3`), and the detail's left list is filtered to that branch.
- The Milestone header may later aggregate (`CI: 3 通过 · 1 失败 · 2 运行中`); phase 3, after the per-row chip is stable.

### 4.3 `▾ 更多`

Add one item, `查看 CI 历史`, which opens the CI tab with the branch filter and **no** selected run (list mode). It is distinct from the chip's "open the latest run".

### 4.4 Why not put CI in the readiness gates

`wp.ready` and the owner gates answer "may this WP start", which is GitHub/design information. CI answers "did the last run pass", which is evidence, not permission. Making a failed CI block `开工` would change the board's semantics and confuse a WP that has not run yet. CI stays a status chip and an optional future review hint.

## 5. CI tab — run list

### 5.1 Layout (wide)

```text
┌ CI ───────────────────────────────────────────────────────────────────────┐
│ CI 运行            [Local ▾]  [全部状态 ▾]  [搜索分支/Run]   ⟳ 自动刷新 │
│ 磁盘：本机 2.1 GiB / 剩余 12.4 GiB · self-ci-runner 8.4 GiB / 剩余 23 GiB │
├───────────────────────────┬───────────────────────────────────────────────┤
│ 运行列表 (32)             │  Run 20261211T084438Z-73c748                 │
│ ● 通过  #73c748           │  CI · verify · pull_request                  │
│   wp/al1-evt-03 · 14m49s  │  AL1-EVT-03 · wp/al1-evt-03 · 938be319        │
│   2 小时前 · 18.3 MiB     │  self-ci-runner · 通过 · 14m49s               │
│                           │  ───────────────────────────────────────────  │
│ ● 失败  #dba3e0           │  概览   日志   摘要   产物                    │
│   wp/al1-tbl-04 · 12m    │  [job card]                                   │
│   昨天 · 16.1 MiB         │                                               │
│                           │                                               │
│ ○ 未运行                 │                                               │
└───────────────────────────┴───────────────────────────────────────────────┘
```

### 5.2 Header and filters

- Runner selector: `Local` + every configured remote; `全部` merges them. The selected runner persists per Workspace.
- State filter: `全部 / 运行中 / 通过 / 失败 / 部分通过 / 已取消`.
- Search: branch, worktree, run id, workflow.
- Date grouping in the list: `今天 / 昨天 / 更早`.
- Refresh button + auto-refresh toggle; the interval is 3 s while the CI tab is visible and a run is running, 15 s otherwise; polling stops when the tab is hidden or the panel unmounts.
- Disk summary uses the `runners[].stats` from the list endpoint; a runner with an error shows `—`.
- The list is capped at 50 runs by default with `加载更多` (local/remote pagination is by `startedAt`), so a long-lived `APPBASE_CI_HOME` cannot freeze the tab.

### 5.3 List item

```text
● 通过   #73c748   wp/al1-evt-03   14m49s   2 小时前   18.3 MiB
          CI · verify · self-ci-runner        AL1-EVT-03
```

- Status icon, run id suffix, branch (or worktree if no branch), duration, relative time, size (if known), workflow, runner, and the linked WP chip (if any).
- Selected item uses the panel's existing selected-card treatment (`bg-layer-2`), not a new pattern.
- Right-click / `…` menu (phase 2): `复制 runDir`, `删除…`.

### 5.4 Empty, loading, error

| State | Content |
|---|---|
| Loading first page | Skeleton rows / `加载中…` |
| No runs at all | Illustration-free card: `还没有 CI 运行` + how a run appears (`pnpm ci:local run verify --node 22`) + `查看配置` |
| No runs for the filter | `当前筛选没有匹配项。` + `清除筛选` |
| Runner unreachable | Banner above the list: `self-ci-runner 不可达：…` + `重试`; local runs remain usable |
| Corrupt index | Skip the file, count it in a subtle footer `2 个运行记录无法读取`, never fail the page |

## 6. CI tab — run detail (GitHub Actions–like)

### 6.1 Layout (wide)

```text
┌ ← 里程碑   AL1-EVT-03 · wp/al1-evt-03 · 来自里程碑        [刷新] [取消] [清理…] │
│                                                                             │
│ ● 通过   CI · verify   #20261211T084438Z-73c748                             │
│ pull_request · wp/al1-evt-03 · 938be319 · self-ci-runner · 14m49s · 18.3 MiB│
│ workflow .github/workflows/ci.yml · 无 degraded · 退出码 0                  │
│ ─────────────────────────────────────────────────────────────────────────── │
│ 概览  日志  摘要  产物                                                        │
│                                                                             │
│ ┌ verify (node=22) · 成功 · 14m17s ────────────────────────────────────────┐ │
│ │ ✓ pnpm install                    · 12s                                  │ │
│ │ ✓ Run pnpm verify                 · 14m05s   [查看日志]                  │ │
│ │ ✓ Upload coverage                 · 3s                                   │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 6.2 Header

- Status icon + text, workflow file, event, branch, short `headSha`, runner, duration, `dirty` badge if the run's git was dirty, `degraded` count, exit code.
- Actions:
  - `刷新` — re-read the run.
  - `取消` — only for `running`; confirm; local: `ci:local cancel`; remote: same CLI over SSH. Disabled if the process is already gone.
  - `清理…` — opens the cleanup dialog scoped to this run (§8).
- If the run is running, show `elapsed` and a stop button; the page polls.

### 6.3 Overview

- One card per `summary.jobs[]` entry: `job`, matrix (`node=22`), conclusion badge, duration.
- Step rows inside the card: status icon, name, duration, `查看日志` (selects the step and opens Logs).
- The first failed step is auto-selected when the run failed and the detail opens from the WP chip.
- `degraded[]` is shown as a warning list (`OSV_SCANNER_MISSING`, …); `partial` is never rendered as green.
- Step errors (when present) render under the step in the error token.

### 6.4 Logs

- Step selector (dropdown or the step list stays in Overview), full-width monospace pane.
- Line numbers, wrap toggle, search (client-side within the loaded tail), copy, download-as-text.
- Server returns at most `maxBytes` (default 256 KiB, max 1 MiB) from the end; `truncated: true` renders `仅显示最后 256 KiB`.
- While a step is executing, its log file may be empty/absent (LOCAL-CI writes at step end). The pane says `该步骤结束后才写入日志` and keeps polling; phase 3 adds `run.log` for a continuous tail.
- An empty log is a valid state (`无输出`), not an error.

### 6.5 Summary

- `summary.md` rendered in a `<pre>` with the same typography as the plugin's document editors. No new markdown renderer dependency; headings remain readable as plain text.
- `复制` and `下载 .md` (where a download route exists; otherwise copy only).

### 6.6 Artifacts

- Table: name, files, bytes, last modified; `复制路径` per row.
- Browser download is deliberately out of V1 (binary routing and path safety are a separate piece); the runner path is still one click away.
- Empty: `没有产物`.

### 6.7 Responsive and accessible

- Wide: list 300–340 px + detail flex. Medium: list 260 px. Narrow (< 720 px): the list fills the tab; selecting a run replaces it with the detail and adds `← 运行列表`; the context `← 里程碑` remains when the run was opened from a WP.
- Step rows are buttons (`aria-expanded` for the expanded state), log region has an accessible label, status changes use `aria-live="polite"` (not every poll), focus moves to the detail heading when a run is opened from the chip.
- Keyboard: `Tab` through list, `Enter` opens, `Esc` closes the context bar? (No overlay; `Esc` only in dialogs.)

## 7. System contract

### 7.1 Module layout (host)

| Module | Responsibility (one sentence) |
|---|---|
| `src/core/local-ci.js` | Pure parsing, validation, matching (`wpSlug`, branch/worktree link), formatting, tail truncation |
| `src/host/local-ci-local.js` | Filesystem adapter for one local `APPBASE_CI_HOME` |
| `src/host/local-ci-remote.js` | SSH adapter with fixed argv, timeouts, output caps and bounded concurrency |
| `src/host/local-ci-service.js` | Merge local/remote results, link runs to WPs, cache with TTL, map errors to `BoardError` |
| `src/host/api.js` | Register the CI routes and `ci.*` actions |
| `src/host/tools.js` | Register `ci_list`, `ci_view`, `ci_logs` (read-only) |
| `src/host/service.js` | Thin methods that delegate to `LocalCiService` (no CI logic in the task service) |
| `client.js` | The CI tab, the WP chip, the deep link, the cleanup dialog |
| `index.js` | Parse `localCi` config, construct the service, register it |

Dependency direction: `client` → HTTP → `api` → `local-ci-service` → `local-ci-local` / `local-ci-remote`; `core` is pure and imported by both adapters and tests. No client-side SSH, no client-side path handling.

### 7.2 HTTP routes

| Method | Path | Returns |
|---|---|---|
| `GET` | `/api/task-board/ci?workspaceId=` | `{ runners, runs }` (index-level list; linked `wp` included) |
| `GET` | `/api/task-board/ci/run?workspaceId=&ref=` | `{ run: { index, summary, git, services, degraded, steps, artifacts }, summaryMarkdown }` |
| `GET` | `/api/task-board/ci/log?workspaceId=&ref=&step=&maxBytes=&fromEnd=1` | `{ text, truncated, bytes }` |
| `GET` | `/api/task-board/ci/space?workspaceId=` | `{ runners: [{ id, runs, bytes, freeBytes, oldestStartedAt, warn }] }` |
| `POST` | `/api/task-board/action` | `ci.cancel`, `ci.delete`, `ci.gc` (see below) |

List payload example:

```json
{
  "ok": true,
  "runners": [
    { "id": "local", "label": "本机", "kind": "local", "state": "ok", "error": null },
    { "id": "self-ci-runner", "label": "self-ci-runner", "kind": "ssh", "state": "ok", "error": null }
  ],
  "runs": [
    {
      "ref": "self-ci-runner:20261211T084438Z-73c748",
      "runner": "self-ci-runner",
      "runId": "20261211T084438Z-73c748",
      "workflow": ".github/workflows/ci.yml",
      "event": "pull_request",
      "state": "passed",
      "exitCode": 0,
      "startedAt": 1765442678000,
      "finishedAt": 1765443566849,
      "durationMs": 888849,
      "worktree": "al1-evt-03-work",
      "branch": "wp/al1-evt-03",
      "headSha": "938be319…",
      "sizeBytes": 19188941,
      "issue": { "wp": "AL1-EVT-03", "milestoneKey": "shekharreed/appbase#1", "title": "[WP] AL1-EVT-03 · …" }
    }
  ]
}
```

Action payloads:

```json
{ "workspaceId": "ws-1", "action": "ci.cancel", "payload": { "ref": "self-ci-runner:…" } }
{ "workspaceId": "ws-1", "action": "ci.delete", "payload": { "ref": "self-ci-runner:…", "expectedSizeBytes": 19188941 } }
{ "workspaceId": "ws-1", "action": "ci.gc", "payload": { "runner": "self-ci-runner", "dryRun": true, "scope": "worktree", "keepLatest": 10, "olderThanDays": 14 } }
```

- `ci.delete` refuses `state === "running"` and returns `conflict` when the size changed since the preview (`expectedSizeBytes`).
- `ci.gc` returns the LOCAL-CI plan: `{ actions: [{ ref, reason, bytes }], reclaimedBytes, kept, skippedRunning }`; `dryRun: false` executes and returns the same shape plus `applied: true`.
- All routes are on the owner-only `/api` carrier; no new unauthenticated route and no arbitrary path in a query.

### 7.3 Agent tools

| Tool | Parameters | Result |
|---|---|---|
| `ci_list` | `workspaceId?`, `runner?`, `branch?`, `state?`, `limit?` (≤ 50) | Runs with state/duration/linked WP |
| `ci_view` | `ref` | Summary, jobs/steps, degraded, artifacts |
| `ci_logs` | `ref`, `step?`, `tailLines?` (≤ 400) | Log tail, truncated flag |

- Read-only. `ci.cancel` / `ci.delete` / `ci.gc` are **not** agent tools in V1: they destroy remote data or stop a user's run, and the plugin's existing permission model keeps destructive operations user-only.
- Tool output never includes `plan.env`; run records are environment-redacted by LOCAL-CI already, and the plugin returns only the fields above.

### 7.4 Config

```yaml
- insert:
    - id: task-board
      name: 'dsh-mytask-board'
      config:
        dataDirectory: .dsh/tasks
        worktreeRoot: .dsh/worktrees
        localCi:
          enabled: true
          home: /home/devbox/.cache/appbase-ci     # optional; default ~/.cache/appbase-ci
          pollMs: 3000                              # 1000..15000
          remotes:
            - id: self-ci-runner                    # ^[a-z0-9-]{1,32}$, unique
              host: self-ci-runner                  # ssh alias or user@host; no shell metacharacters
              home: /home/devbox/.cache/appbase-ci  # absolute, no whitespace
              workRoot: /home/devbox/appbase-ci     # absolute; scope for runDir filtering
          cleanup:
            keepLatest: 10                          # default for the dialog
            olderThanDays: 14
            warnFreeBytes: 5368709120               # 5 GiB; header warning threshold
```

- Validation follows the plugin's existing style: a bad value degrades the CI tab to a config error card, never breaks the board.
- The patch replaces the whole `config` object (loader behavior), so the docs repeat the existing keys in examples.
- `localCi.enabled: false` (or no `localCi` block) hides no data but shows the config card; the task board is unaffected.

### 7.5 Security and lifecycle

- **Paths**: never from the client. A `ref` resolves to an index entry; the run dir comes from the index and must be absolute, under the runner's configured `home`/`workRoot` or the workspace for local runs. Symlinks are rejected with `realpath`.
- **SSH**: `BatchMode=yes`, `ConnectTimeout=10`, command timeout 20 s, `maxBuffer` 1 MiB per read, concurrency ≤ 4. Host and paths come from config; run ids and step names are validated before interpolation. Commands are fixed argv; no shell string is built from user input.
- **No client-side filesystem**: the browser receives text/JSON only; large logs are capped.
- **Cancellation**: `ci.cancel` reuses LOCAL-CI's own signal handling; the plugin does not kill PIDs directly.
- **Lifecycle**: no host timers; the cache has a 5 s TTL and is dropped with the service. Client intervals are cleaned up on unmount/tab hide; in-flight fetches are aborted with `AbortController`.
- **Concurrency with the CLI**: deletion is safest through `ci:local` (which already skips running runs). A direct `rm` fallback re-checks `state`/`pid` immediately before deleting and treats `ENOENT` as success.

### 7.6 Failure mapping

| Situation | HTTP | Client |
|---|---|---|
| Unknown run/ref | 404 `NOT_FOUND` | `运行已不存在` + back to list |
| Runner unreachable | 502 `UNAVAILABLE` | Per-runner banner; other runners usable |
| Malformed run id/path | 400 `INVALID_INPUT` | Inline validation, no retry |
| Run running (delete/cancel) | 409 `CONFLICT` | `该运行仍在执行，不能删除` |
| Log too large | 200 with `truncated: true` | Tail notice |
| Corrupt index/record | Skip + footer count | Never a page-level failure |

## 8. Cleanup and retention

### 8.1 What consumes space

```text
Runner home (~/.cache/appbase-ci)
└── runs/<runId>.json                  ~KB each
Worktree reports/local-ci/<date>/<run>-<runId>/
├── run.json                           ~KB
├── summary.md                         ~KB
├── steps/NN-*.log                     the bulk: verify logs, test output
└── artifacts/                         coverage, reports, binaries
```

- Deleting a run removes the index entry and the run directory. It never touches the checkout, `node_modules`, the branch, Sessions or the workflow.
- `--clean-generated` in `ci:local gc` deletes workspace-level generated files and is **not** exposed by the plugin (too broad for a CI tab).
- Remote worktrees also hold `node_modules`, `coverage` and build caches; those are worktree storage (the Milestone tab's existing `清理目录内容` / `彻底删除工作目录` actions), not run data. The CI tab says so in its cleanup dialog to avoid double-cleaning.

### 8.2 Space visibility

- Header per runner: run count, run bytes (sum of `sizeBytes`, fallback `—`), free disk, oldest run age, a warning badge when `freeBytes < cleanup.warnFreeBytes`.
- Run detail: size and `复制 runDir`.
- List: size per row when the index has it.
- Space endpoint computes on a 30 s TTL; `du` fallback only for a selected run, never for the whole list.

### 8.3 Two cleanup levels

**A. One run** — detail `清理…` → confirm dialog:

```text
删除这个运行？
20261211T084438Z-73c748 · wp/al1-evt-03 · 通过 · 18.3 MiB
不会删除工作区、分支或会话。运行正在执行时不可删除。
[取消]  [删除运行]
```

- Server re-checks state; a running run is refused with `CONFLICT`.
- After deletion: close the detail if it was selected, refresh the list and space summary, keep the WP chip accurate (falls back to the next latest run or `未运行`).

**B. Policy GC** — CI tab `清理…` → dialog:

```text
清理 LOCAL-CI 运行数据
范围: [当前 worktree ▾]  (当前 worktree / 当前 workspace 全部 worktree / 整个 runner)
保留最新: [10] 条 / 分支
删除早于: [14] 天
包含: [✓ 已通过] [✓ 已失败] [✓ 已取消] [ ] 部分通过
[预览]  [取消]

预览（不会删除运行中的记录）
状态      Run                分支            年龄   大小     原因
通过      …73c748            wp/al1-evt-03   2 天   18.3 MiB 超过保留数量
失败      …dba3e0            wp/al1-tbl-04   16 天  16.1 MiB 超过保留天数
合计 2 个运行 · 释放 34.4 MiB · 保留最新 10 条/分支 · 跳过 1 个运行中
[返回]  [删除 2 个运行]
```

- Default scope is **current worktree** (`<worktreeRoot>/<slug>` of the selected WP) or the currently filtered branch. "整个 runner" requires an explicit acknowledgement and lists how many **other worktrees** are affected (the runner is shared; other agents may be running there).
- The preview is always a dry-run (`ci.gc` with `dryRun: true`); the destructive button is enabled only after the preview returns and the current selection has not changed.
- Running runs are skipped by the host and reported as `跳过 1 个运行中`; the client cannot opt in to deleting them.
- The newest run of each branch is kept even when it exceeds the age, unless the user explicitly turns off `保留最新一条` (a separate checkbox).
- Apply calls `ci.gc` with `dryRun: false`; result shows freed bytes and refreshed stats; failures list per action (partially applied is possible and reported, never hidden).
- `ci:local`'s current `gc` already implements "older than / max runs / skip running"; this design requires exposing `--keep-latest`, `--json`, and a single-run `rm`. That is the only LOCAL-CI contract work for cleanup.

### 8.4 Remote-specific rules

- SSH deletion runs the **same** LOCAL-CI command on the runner (`ci:local rm <runId>` / `ci:local gc …`) so the index and the worktree stay consistent.
- `ci:local` runs with the runner user's `APPBASE_CI_HOME`; the plugin passes the configured `home` explicitly so a different shell profile cannot point at another directory.
- A remote run is identifiable by `ref`; the plugin never accepts a raw remote path from the client.
- The plugin shows `shared runner` when a remote is configured; the GC scope selector defaults to the current worktree, and the entire-runner option is visually separated (danger) and requires the acknowledgement checkbox.
- If SSH fails mid-delete, the result is reported per run; the next preview recomputes from the runner's index (no local tombstone is invented).

### 8.5 Configuration and disabled state

- `localCi.enabled: false` → the CI tab shows a card: what to configure, an example block, and a `重新加载` button. The Milestone tab does not show CI chips (no data source), so no row changes.
- A runner with `home` outside the allowed roots is rejected at config parse and shown as a config error for that runner only.

### 8.6 Retention defaults (recommendation)

| Kind of run | Keep | Age | Notes |
|---|---|---|---|
| `verify` (default) | 10 per branch | 14 days | The values used in this design's examples |
| `console-catalog` | 5 per branch | 7 days | Cheaper to recreate |
| Artifacts | inherit the run | — | No separate artifact-only deletion in V1 |
| Running | never deleted | — | Enforced by LOCAL-CI and re-checked by the host |

These are dialog defaults and config values, not a hidden automatic job. Automatic retention (a LOCAL-CI config or host cron) is a later decision; the plugin must not run background timers.

## 9. Failure and edge-case matrix

| Situation | WP chip | CI tab | Cleanup |
|---|---|---|---|
| Run finished while the detail is open | Chip updates on next poll | Refresh keeps the selection; status updates | Delete now allowed |
| Run deleted while selected | Chip falls back | `运行已不存在` + back to list | Dialog closes and refreshes |
| Branch renamed, run old branch | Chip shows `未运行` | Run still listed under the old branch | Normal |
| Worktree removed after a run | Chip still shows the run (branch match) | Detail readable (run dir may be gone → `not found` for logs) | Delete index only; run dir already gone is a success |
| Two worktrees with the same slug in different repos | N/A in one Workspace | Runs grouped by branch/worktree | Scope per worktree |
| Remote index has runs from other worktrees | Not linked unless branch matches | Visible under `整个 runner` scope; filterable | Default scope excludes them |
| Runner offline | `状态不可用` | Banner; cached list if any, otherwise empty | Disabled with a reason |
| Clock skew between hosts | Relative time from `startedAt` may look odd | Absolute time in tooltip | Age uses the runner's own timestamps; document the assumption |
| Log file missing but step exists | — | `无输出` | — |

## 10. Implementation map (when approved)

### 10.1 LOCAL-CI prerequisites (appbase repo)

1. Index fields: add `branch`, `headSha`, `sizeBytes` at finalize (tolerant for old indexes).
2. `ci:local rm <runId> [--dry-run] [--json]`.
3. `ci:local gc` gains machine-readable output (`--json` is currently accepted but ignored), `--keep-latest N`, and a preview suitable for the dialog (the current `--older-than`/max-runs behavior stays).
4. Phase 3 only: `run.log` tee and `run --detach --json` (start/re-run from the panel).

### 10.2 Plugin changes

| File | Change |
|---|---|
| `src/core/local-ci.js` | New pure module: parse/index normalize, `wpSlug`, link matching, state mapping, tail truncation |
| `src/host/local-ci-local.js` | New fs adapter |
| `src/host/local-ci-remote.js` | New SSH adapter (fixed argv, timeout, caps, cancel/delete/gc) |
| `src/host/local-ci-service.js` | New orchestration + TTL cache + WP link computation from board snapshots |
| `src/host/api.js` | Four `GET` routes + `ci.cancel` / `ci.delete` / `ci.gc` actions |
| `src/host/tools.js` | `ci_list`, `ci_view`, `ci_logs` |
| `src/host/service.js` | Delegate methods only |
| `index.js` | Config parse + service wiring |
| `client.js` | `ci` tab, WP chip + deep link, run list, run detail, logs, summary, artifacts, cleanup dialog, DICT en/zh |
| `test/local-ci-core.test.js` | Pure parsing/linking/tail tests |
| `test/local-ci-host.test.js` | Temp index/run dirs, fake SSH runner, cache, error mapping |
| `test/api.test.js` | Route/action harness cases |
| `test/client-render.test.js` | CI tab empty/list/detail/cleanup render, WP chip states |
| `test/client-smoke.test.js` | Slot count unchanged; module loads |
| `docs/LOCAL-CI-TAB.md` | This document |
| `docs/DETAIL.md`, `README.md`, `CHANGELOG.md` | Features/config/tools/API after implementation; version 0.4.0 |

No new runtime dependency; no `board.json` schema change; `engines.dsh` unchanged.

## 11. Phases

| Phase | Scope | Exit criteria |
|---|---|---|
| P0 (read local) | LOCAL-CI index fields; CI tab list/detail/logs for the local home; WP chip derived from branch; deep link; empty/error states; tests/docs | A local verify run appears in the tab; the WP chip links to it; logs and summary render |
| P1 (remote read) | SSH adapter, runner selector, per-runner error isolation, space header; shared-runner warnings | The `self-ci-runner` run used in this session is visible from the panel with jobs/steps/logs |
| P2 (cleanup) | `rm`/`gc` contract, single-run delete, policy GC preview/apply, WP chip fallback after delete | Deleting the selected run updates the list, the chip and the space header; a running run is refused |
| P3 (live/start) | `run.log` tail, cancel, run/re-run from the panel via `run --detach --json`, Milestone header aggregation, task-detail CI section | A run can be started/cancelled from the panel; logs stream while a step runs |

P0 is useful on its own and does not depend on the SSH path; P1 is what removes the manual `ssh … tail` step; P2 is the answer to the remote disk constraint.

## 12. Open questions

1. **Tab order**: `Board / CI / Milestone / Capability map` (recommended) or append CI after Milestone for the first release?
2. **Runner model**: only `~/.ssh/config` aliases, or also hosts saved by `dsh-ssh-hosts` (which currently exposes no service to other plugins)?
3. **Link override**: is branch/worktree derivation enough, or should a WP be able to pin a specific run later?
4. **Live logs**: is "step log after the step finishes" acceptable for P1, or should `run.log` be a P1 prerequisite?
5. **Artifacts**: is "copy path" enough for V1, or is a browser download required?
6. **Retention ownership**: manual policy dialog only (recommended), or also an automatic `ci:local gc` configuration/job later?
