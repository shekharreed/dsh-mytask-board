# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Milestone other-issue visibility.** The derived view now carries `otherIssues` (`{number,title,state}`, sorted by issue number) for issues without a `wp:` contract; `totals.other` counts the same rows. The Milestone tab renders them in a separate, expanded-by-default read-only section with GitHub links, while the selector and summaries show both WP and other-issue counts. When every WP is closed and hidden by the completed filter, the tab says so instead of looking unloaded. Other issues never enter the WP graph, plans, readiness or completion counts; no snapshot migration or resync is required.

- **Work-package PR hand-off.** A Milestone WP card (when a Session and worktree exist) and the bound Session's new **工作包** panel section both open the same PR dialog. Its read-only `milestone.prPlan` preflight checks the bound Session, registered clean worktree, branch/base, commits, write-set warnings, GitHub auth and an existing PR; then shows an editable title/body/base with Draft checked. `milestone.prCreate` consumes a 15-minute one-shot plan, re-checks the head/base/session/worktree fingerprint under the per-worktree lock, pushes only `wp/<slug>` without force when needed, and runs `gh pr create` with the body on stdin. Success stores a minimal `milestonePrs[key]` link, an optional `forgeSession.track` attaches it to the DSH forge panel, and no PR state is copied into the board. It never auto-commits, rebases, force-pushes, merges, or exposes a write tool to agents. Design: `docs/PR-CREATION.md`.

- **Every storage action now reports the storage it frees.** A plan shows `bytes` (what the action would free) and an execution reports `freedBytes`; batch summaries add the total. `clean` measures git's own `git clean -ndx` listing (the same ignore rules the action uses), while `drop` / `reclaim` measure the directory; both walks stop at 200k entries and report `bytesComplete:false` instead of stalling. The panel formats the value (KB/MB/GB) in the plan dialog, the result list and the batch summary.

- **Batch storage actions** (`worktree.batch` + multi-select in the Milestone tab). Selecting work packages opens a plan first: every item keeps its own guards, the plan is stored server-side under a one-shot `planId` (10 min TTL, at most 20 live plans, 50 items per batch), and the client never sends paths. Execution verifies the identity of **every** item (inode + HEAD + branch + git top-level, so a recreated directory cannot pass) and aborts the whole batch with zero writes on any drift; only then does it re-check eligibility per item, where drift skips that item instead of aborting the rest. Items run sequentially through the single-item `milestoneClean` / `milestoneDrop` / `milestoneReclaim` (which own their per-path locks); `clean` and `reclaim` are available, `drop` needs `acknowledgeSessions` and shows the Sessions at risk in the plan. `reclaim` moves the Sessions out first and reports how many each item moved; a failed migration fails that item without touching the rest. Design: `docs/WORKTREE-BATCH.md`.

- **Two storage actions for an applied work package** (`▾ 更多`): `清理目录内容` runs `git clean -xdf` inside a clean worktree, dropping `node_modules` and other ignored files while the checkout, the branch, the Sessions and the binding all stay — roughly 90% of a worktree's size on this repository. `彻底删除工作目录` removes the directory and prunes the metadata **without migrating any Session**: the branch, the binding and every Session log survive, but Sessions that worked there point at a path that no longer exists. Both refuse a dirty worktree, never use `--force`, and never read Session logs, so they are not affected by the reclaim scan.

- **Explicit worktree reclaim** (`milestone.reclaim` + `回收工作区…` in a work package's `▾ 更多`). It is a dry-run plan first: the worktree must be registered, clean, and its branch merged into `origin/main` (or the caller acknowledges `allowUnmerged`); the plan lists every Session whose working directory is inside it. Execution moves all of them to the workspace root, **then** runs `git worktree remove` without `--force`, then detaches blank Sessions and clears their binding, and finally prunes metadata. Branches are kept unless `removeBranch` is explicitly set, which uses `git branch -d` only. Blocked worktrees are reported with a reason and the confirm button stays disabled. Design: `docs/WORKTREE-RECLAIM.md`.

- A **local milestone execution plan**: an agent or the user can write a complete, validated WP order once (`milestone_plan` tool / `milestone.plan` action / Milestone-tab editor). The plan is stored in `board.json` (`milestonePlans`), survives syncs while the WP set and depends remain valid, and falls back to the automatic order when a later sync makes it invalid. The tab gains 执行计划 / 按依赖自动 / 按 Epic views, dependency and unlock chips, a direct Sync action, and a plan rationale/source/time.
- A **`milestone_sync`** agent tool: the same GitHub refresh as the Milestone tab's Sync button, exposed so an agent can close a stale cache after issues, PRs or owner gates change (the read-only `milestone_status` can then see the new state). It syncs one linked milestone, or the only linked one when repo/number are omitted, and returns the refreshed fetchedAt/ready/blocked/revision; `gh` failures surface as `unavailable`.
- A permanent **Tasks** button in the Session header opens the board from any conversation, including Sessions with no linked task (the existing chip stays contextual). The board remembers its last tab (board / capability map / milestone) across reloads in `localStorage`; opening a specific task still forces the board tab.
- A header chip next to the branch shows the directory the Session actually works in (`.dsh/worktrees/<slug>`), so a worktree is visible without opening the board. The `/session` route now reports `worktree`, and the chip hides itself for Sessions outside a worktree.

- Completed work packages are now visually explicit: a `已完成` badge, a dimmed card and a `已完成 N` count in the compact/summary header. A closed row's primary action is `查看会话` when a Session is bound or `复制开工简报` otherwise; `▾ 更多` drops the invalid worktree/session/command entries for that row. The host rejects `milestone.start`, `milestone.claim` and a new `milestone.session` for a closed WP with `invalid_input`; `milestone.session` with a bound Session and `milestone.brief` remain available, so finished work can still be reviewed.

### Changed

- The milestone row order now follows `depends`: a stable layer/critical-path order for the automatic view, and the stored plan order for the plan view. A blocked row's position no longer claims to be "what to do first"; `milestone_status` returns the full WP graph and the applied order.

### Fixed

- **Client plugin reload no longer collides with its old locale dictionary.** `ctx.locale.register('taskBoard', …)` was called directly, so the first HMR page sync left the previous dictionary behind and the replacement failed with `locale namespace "taskBoard" already has locale "en"`. The registration is now an owned `ctx.effect`, which is disposed before the plugin is applied again; a full page refresh clears a dictionary leaked by the earlier build.

- **`milestone_status` output schema no longer rejects valid summaries.** The view started returning `totals.issues` while the tool's closed output schema still omitted it, so agent calls failed with invalid output. The schema now declares `issues`, `otherIssues` is declared and returned, and the tool maps totals field by field instead of spreading the entire view object. A schema-conformance test covers the summary shape.

- **Reclaim no longer decompresses every Session log.** A working directory known from the live handle or from the cached projection is authoritative, so only Sessions with neither are read; the previous rule also re-read every Session that sat at the workspace root, which hit the 200-log safety cap on a 278-Session workspace and refused a valid reclaim with `too-many-sessions`. On the current workspace all 278 Sessions have a `workingDirectory` projection and only 6 are inside a worktree, so a plan now reads 6 logs instead of 278.

- **`开工` reuses the stored Session after a restart.** The reuse test required a loaded Agent, and a restart leaves every Session stored but cold, so each start created a second Session and rewrote the binding; the first one stayed in the Workspace as New Session fodder. `reuseBoundSession` now accepts a persisted Session, moves it to the worktree when needed, and never abandons a Session that already has turns — a failed move opens it where it is and reports a warning.
- **Stale blank Work-package Sessions are detached at startup.** DSH's New Session reuses the first blank Workspace member, and every board Session's header cwd is the Workspace root, so a leftover blank WP Session was what a user's "new conversation" silently became — carrying that work package's brief draft. Sessions that are blank, unbound, and titled `<WP-ID> · …`, older than an hour, are detached; bound, opened and untitled Sessions are untouched.
- **Session titles no longer repeat the id.** `[WP] AL1-SQL-00b · …` rendered as `AL1-SQL-00b · AL1-SQL-00b · …` in the sidebar; the id prefix is stripped before the board's own prefix is added.
- **A Session the panel opens is now always a Workspace member** (`docs/SESSION-LIFECYCLE.md`). DSH renders the composer inert — not editable, the workspace chip reading `选择工作区` — for a blank Session that belongs to no Workspace, and an inert composer can never start the first turn that would have attached it. A blank milestone Session detached until its first turn was therefore a dead end: `开工` opened a page that accepted no input and no restart repaired it. `provisionMilestoneSession` now attaches after moving into the worktree, `milestone.start` / `milestone.session` re-attach a blank binding on every open, and `reconcileMilestoneSessions` attaches blank bindings (an older build's detach is repaired on the next board load) while still detaching unbound leftovers inside the worktree root.
- A dormant task Session still stays outside Workspace membership, so DSH's New Session cannot reuse it while it sits blank for days; the panel now calls the new `session.attach` action right before opening it, and the board's reconcile never detaches a Session it has opened (`_openSessions`) — a board reload used to freeze the composer of the conversation on screen. The New Session reuse window is therefore limited to a Session the user has just opened and not yet used, instead of one created hours earlier.
- A Session the panel opens is never left reserved by a failed move or attach: both are returned as warnings and shown in the panel, and the Session keeps (or regains) its Workspace membership.
- The automatic critical path is now deterministic (length, terminal issue, full id sequence) and cycle-safe; a dependency cycle no longer overflows the recursion. External dependencies are surfaced without becoming edges.
- The automatic design-branch merge was inverted: the probe asked whether the design exists at the design ref (always true) instead of at the base, so it always decided "no merge" and worktrees silently lacked the design. It now probes the base; the e2e covers both answers.

### Added

- Stale-snapshot guard: a board synced before design-ref derivation stores the design path with no branch, so the brief fell back to `origin/main` and start skipped the merge. Rows now carry `designRefUnknown`, the tab shows a re-sync hint, and `milestone.start` reports a `design-ref-unknown` warning.

### Fixed

- Milestone Sessions did not join their Workspace: creation passed only `cwd` and then detached the Session, so it stayed outside the Workspace until a first turn. Creation binds `workspaceId` (a cwd inside a Workspace subdirectory is not recognised as that Workspace, so the composer showed 选择工作区 with nothing selected) and then moves the directory into the worktree with `workingDirectory.set`, which does not change membership.
- Re-clicking a package reused a Session whose directory was the checkout root even after the worktree existed. Reuse now aligns the directory through `workingDirectory.set`, and falls back to a fresh Session when the deployment cannot resolve the Agent.

### Changed

- The milestone row is now one primary action plus two fact lines: 开工 / 继续 / 准备中…, with the worktree state and Session binding shown as facts. The worktree and merge checkboxes are gone; the command block moved behind 更多 → 复制命令, and the summary line states what will be created.

### Changed

- Worktrees move to `<workspace>/.dsh/worktrees/<slug>` (configurable via `worktreeRoot`). `.dsh/` is already git-ignored and the path stays inside the Workspace, so a Session created there keeps its Workspace mapping.
- The start brief is worktree-aware: with an existing worktree it prints a `## 工作区` section instead of the command block, and adds a `## 工作区创建失败` section when creation failed. It no longer tells a session to create a worktree that is already there.

### Added

- `milestone.start({ wp })`: one call does worktree (when needed) → Session (cwd = the worktree) → brief. It decides by itself whether to merge the design branch (only when the design is absent at the base) and reports worktree failures as warnings while still opening the Session.

### Added

- Worktree creation for a work package: `milestone.claim({ wp, worktree: true })` creates `../wt-<slug>` on `wp/<slug>`, optionally merging the design branch in. It is the only module that writes git, it never switches the source checkout, and an existing branch or path is reported rather than overwritten.

- Session binding per work package: `milestone.session({ wp })` provisions or reuses an execution Session, records the link in `board.json` (`milestoneSessions`, keyed `repo#n:wp`), and returns the brief. The panel opens the Session and seeds a blank draft with it. The link is local, never a copy of the package state.

- Work brief per package: `milestone.brief({ wp, worktree?, mergeDesign? })` and the `brief` field on `milestone_status({ wp })` compose design anchor, contract, commands, write scope, DoD and stop conditions into markdown ready to paste into a session. The panel has a 开工简报 button.

### Changed

- CP1 no longer asks for a base ref. Each work package derives its design ref from its own GitHub blob link, then the mission branch, then `origin/main`, and the probe resolves `origin/<name>` when only the remote-tracking ref exists. The panel states the rule instead of offering an input.
- Start commands gain a **merge the design branch** variant (`git merge --no-ff origin/<ref> --no-edit`) for when the design is not on the base yet.

### Fixed

- Work-package ids were hard-coded to the `AL1-` prefix, so a second mission's contract dependencies were silently dropped; the pattern is now generic.
- A design ref taken from a GitHub URL resolved the stale local branch before `origin/<name>`; remote-first, local as fallback.
- `milestone.claim({ worktree: false })` returned the command-plan object instead of its command list.

### Added

- `scripts/e2e-milestone.mjs` (`npm run e2e:milestone`): one command exercises sync, view, CP1, brief, HTTP action, session binding and worktree creation against a fixture milestone, in a throwaway worktree, with cleanup.

- The milestone tab rendered blank: the list refactor dropped the `toolbar` element while the return still referenced it, so the component threw during render. A render test with a minimal React shim now mounts the component, which `node --check` could never catch.

## [0.3.0] - 2026-12-08

### Added

- CP1 probe in the milestone tab: read-only git against a configurable base ref reports whether each work package's design file exists, and whether its body still matches the `doc_rev` review anchor. Deduplicated per file, nothing cached, nothing written.

- Milestone registry: link several milestones at once (`board.json` keeps `milestones[]`, identity `repo#number`, newest first, max 8). A legacy single link migrates on read.
- Grouping and depth: the list groups by parent issue (mission / epic) with collapsible sections, tags each row with its dependency layer (`L1`, `L2`, …), indents by it, and marks critical-path rows.
- Milestone tab rework: milestone selector with counts and a stale dot, an **all** view that tags each row with its milestone, filters (all / ready / blocked), search, and a collapsed link form.
- `milestone.clear` accepts `{ repo, number }` to remove one link.

- Milestone tab: link a GitHub milestone (`owner/repo` + number) and read it into a cached snapshot. Shows work packages, block reasons, owner gates, critical path, write-set collisions and contract defects. Read-only: GitHub stays the single source of truth and nothing is written back.
- `src/core/milestone.js`: dependency-free contract parsing (`wp`, `depends`, `owner_gates`, `write`, `dod`) and derived view (ready/blocked, critical path, collisions).
- `milestone.sync` / `milestone.clear` actions; the derived view rides on `GET /api/task-board/state`.
- Start commands per work package (`claimPlan`): branch, optional isolated worktree, design section and clause/oracle annotations. Printed and copied only; the plugin never spawns git.
- `milestone_status({ wp, base? })`: one call returns that package's contract (design section, clause/oracle, write scope, DoD), block reasons, start commands and CP1 status against a git base.
- `milestone_status` agent tool: read-only report of what can start and why not (gates, block reasons, critical path, write conflicts). Refreshing stays a user action in the tab.
- `docs/MILESTONE-TAB.md`.

## [0.2.2] - 2026-12-07

### Fixed

- The milestone tab showed raw locale keys: the panel reads the inline `client.js` dictionary, not `locale/*.json`.
- Sync succeeded but the success toast threw `say is not defined`; the toast state belongs to the board panel.
- The repo input could push the number field and Sync out of view.

- A new conversation no longer inherits a task's reserved blank Session. Task Sessions stay outside Workspace membership until their first turn; DSH's New Session action only reuses blank Sessions already attached to the Workspace. Existing blank task Sessions are detached when the plugin starts or the board state loads.

## [0.2.1] - 2026-12-01

### Changed

- Clarified the installation paths for the Web UI, the `plugin_manager` agent tool, and the `dsh plugin` CLI. No runtime changes.


## [0.2.0] - 2026-12-01

### Changed

- Renamed the package from `@local/task-board` to `dsh-mytask-board`. The module id changes, so this is a breaking bump.
- Removed `private` from the package manifest so the bundle can be published to npm.
- Added `repository`, `homepage`, `bugs`, and `author` metadata.

## [0.1.0] - 2026-12-01

### Added

- Per-workspace task board with a `board.json` index, Markdown documents, atomic writes, a cross-process lock, and document hashes.
- Agent tools: `task_list`, `task_view`, `task_create`, `task_update`, `task_doc`.
- Dedicated execution Session per task, with `origin` tracking and `session.provision` / `session.bind` / `session.unbind`.
- Exact owner-only `/api/task-board/*` routes on the DSH `/api` carrier.
- Web GUI: Tasks panel, status columns, search / tag / sort filters, detail drawer, session chip, and a status-aware post-turn action row.
- Optional project capability map tab with a sandboxed preview.
- Design document, reference analysis, and design review record.

### Known limitations

- Deferred: drag-and-drop, OR tag filters, tag management, list view, derived `INDEX.md`, keyboard shortcuts, 500-task virtualization, worktree auto-resolution, idempotency keys, and note documents.
