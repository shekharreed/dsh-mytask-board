# dsh-mytask-board

A per-workspace task board for **DeepSeek Harness**. Tasks carry a status, tags, an optional dedicated execution Session, and background / plan / progress Markdown documents. Agents drive the board through `task_*` tools; the Web GUI adds a **Tasks** panel, a session-header chip, and a status-aware post-turn action row.

> **Status:** version 0.2.2. Install from npm, a tagged release, or a local checkout.

## Features

- **Workspace-scoped storage** — everything lives in `<workspace>/.dsh/tasks/`; `board.json` is the single index and documents are plain Markdown.
- **Five agent tools** — `task_list`, `task_view`, `task_create`, `task_update`, `task_doc`.
- **Dedicated execution Session** — `task_create` provisions a new Session in the same Workspace by default and records the calling Session as `origin`; `session: current` links the current conversation instead. A dormant Session stays outside Workspace membership so DSH's **New Session** action never reuses it, and the panel attaches it (`session.attach`) right before opening it: DSH renders the composer inert for a blank Session that belongs to no Workspace ([`docs/SESSION-LIFECYCLE.md`](docs/SESSION-LIFECYCLE.md)).
- **Explicit lifecycle** — the agent may advance a task up to `review`; only the user can approve `done`; `blocked` requires a reason; `in_progress` requires a linked Session.
- **Capture from documents** — background and plan are parsed from fixed Markdown headings, so the model cannot self-report completeness.
- **Safe concurrent writes** — atomic writes with `fsync` before rename, a cross-process file lock, a monotonic `revision`, and per-document SHA-256 etags.
- **Web GUI** — status columns, search / tag / sort filters, a detail drawer with document autosave, a permanent header entry to the panel, a remembered tab (board / capability map / milestone), a session chip, and a post-turn row whose actions follow the task status.
- **Milestone execution plan** — link a GitHub milestone, read its work packages and `depends`, and let an agent write a complete local execution order once (`milestone_plan`). The Milestone tab shows 执行计划 / 按依赖自动 / 按 Epic views, dependency and unlock chips, a deterministic critical-path fallback, and a textarea plan editor; `board.json` stores the plan, while GitHub stays the source for issue state. Non-WP issues are listed separately (read-only, outside the graph) and returned to agents as `otherIssues`; they never affect readiness or completion. The `milestone_sync` tool runs the same GitHub refresh as the tab's Sync, so an agent can close a stale cache without a UI click.
- **Work-package PR hand-off** — open a PR from a Milestone WP card or its bound Session panel (`工作包` section). Both entries share one dialog: a read-only preflight, editable title/body/base, default-draft PR, warning acknowledgement and a one-shot confirm. The host pushes only the WP branch (never force), runs `gh pr create`, saves a local link and tracks the PR in DSH forge. No auto commit, merge or agent write tool. See [`docs/PR-CREATION.md`](docs/PR-CREATION.md).
- **Explicit worktree reclaim** — an applied work package's `▾ 更多` menu offers `回收工作区…`: a dry-run plan (registered, clean, branch merged), then migrate the Sessions out, `git worktree remove` without `--force`, detach blank bindings, and prune. Branches are kept unless asked. See [`docs/WORKTREE-RECLAIM.md`](docs/WORKTREE-RECLAIM.md).
- **Batch storage actions** — multi-select work packages in the Milestone tab, review a per-item plan, then clean (or drop) them in one go. The plan is server-side and one-shot; execution aborts before any write if any worktree's identity changed. See [`docs/WORKTREE-BATCH.md`](docs/WORKTREE-BATCH.md).
- **Storage actions** — the same menu also offers `清理目录内容` (`git clean -xdf` inside a clean worktree: dependencies go, the checkout and every Session stay) and `彻底删除工作目录` (delete the directory without migrating Sessions; branch and binding survive). Both refuse a dirty worktree and never read Session logs.
- **Optional capability map** — link a project-relative HTML file and view it in a sandboxed tab.

## Requirements

| Requirement | Version |
| --- | --- |
| DeepSeek Harness | `>=0.2.0-0 <0.3.0` (declared as `engines.dsh`; verified on `0.2.3-alpha.2`) |
| Node.js (development) | 24 |

## Installation

The package is published as [`dsh-mytask-board`](https://www.npmjs.com/package/dsh-mytask-board) on npm.

### Web UI

Open **Plugins**, choose **Add plugin**, enter `dsh-mytask-board`, and select **Install**. A newly installed bundle is enabled by default; confirm it under **Installed plugins**. The same field also accepts a git tag (`github:shekharreed/dsh-mytask-board#v0.2.2`) or a local checkout (`link:/path/to/dsh-mytask-board`).

### Agent

Ask the DSH agent to install the bundle; it calls the `plugin_manager` tool:

```json
{ "action": "install_bundle", "target": "dsh-mytask-board" }
```

Use a version, a git tag, or a local checkout by changing the target:

```json
{ "action": "install_bundle", "target": "dsh-mytask-board@0.2.2" }
{ "action": "install_bundle", "target": "github:shekharreed/dsh-mytask-board#v0.2.2" }
{ "action": "install_bundle", "target": "link:/path/to/dsh-mytask-board" }
```

### CLI

`dsh plugin` forwards to pnpm in the profile and installs the package only. Enable the bundle afterwards in **Plugins** (or with the `plugin_manager` action `set_bundle`).

```bash
dsh plugin --profile web add dsh-mytask-board
```

For a git tag or a local checkout:

```bash
dsh plugin --profile web add github:shekharreed/dsh-mytask-board#v0.2.2
dsh plugin --profile web add link:/path/to/dsh-mytask-board
```

Verify or remove the dependency:

```bash
dsh plugin --profile web why dsh-mytask-board
dsh plugin --profile web remove dsh-mytask-board
```

Host tools and HTTP routes reload when the profile recomposes. After editing `client.js`, refresh the Web page; Client HMR may pick it up automatically.


## Usage

### Web GUI

- Open **Tasks** in the sidebar. The board is scoped to the selected Workspace.
- Create a task from the board, or ask the agent in a conversation to "list this as a task".
- Click a card to open the detail drawer: edit background / plan / progress, open or create the linked Session, and move the task through the status actions.
- The session header shows the linked task. The post-turn row appears under each completed turn and offers only transitions that are valid for the current status.

### Agent tools

| Tool | Key arguments | Result |
| --- | --- | --- |
| `task_list` | `statuses[]`, `tags[]`, `query`, `session`, `limit`, `offset` | Page of task summaries plus `total`, `shown`, `hasMore`, `counts` |
| `task_view` | `id` | Full task, document index, `capture`, recent progress entries |
| `task_create` | `title`, `description`, `tags`, `priority`, `status`, `session` (`new`/`current`), `background`, `plan` | Created task, `capture`, optional `session` |
| `task_update` | `id`, `expectedUpdatedAt`, `status`, `title`, `description`, `tags`, `priority`, `blockedReason`, `session`, `note` | Updated task |
| `task_doc` | `id`, `kind` (`background`/`plan`/`progress`), `action` (`write`/`append`), `content`, `expectedHash` | Written document metadata |

`task_update` never accepts `done`: the agent submits `review` and the user approves. Writes are optimistic — `expectedUpdatedAt` and `expectedHash` come from the latest `task_view`, and a mismatch returns a conflict instead of overwriting.

### HTTP API

All routes are exact owner-only routes on DSH's authenticated `/api` carrier.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/task-board/state?workspaceId=` | Board projection: tasks, counts, tags, revision |
| `GET` | `/api/task-board/doc?workspaceId=&taskId=&kind=` | One document with its hash |
| `GET` | `/api/task-board/session?sessionId=` | Tasks linked to or originated by a Session |
| `GET` | `/api/task-board/map?workspaceId=` | Linked capability-map HTML |
| `POST` | `/api/task-board/action` | Mutations (see below) |

`POST /api/task-board/action` takes `{ workspaceId, action, payload, expectedRevision? }`. Actions: `task.create`, `task.update`, `task.status`, `map.set`, `map.clear`, `doc.write`, `doc.append`, `session.provision`, `session.bind`, `session.unbind`.

## Task lifecycle

| From | Agent (AI) | User (UI) |
| --- | --- | --- |
| `todo` | `in_progress`, `abandoned` | `in_progress`, `done`, `abandoned` |
| `in_progress` | `blocked`, `review`, `abandoned` | `todo`, `blocked`, `review`, `done`, `abandoned` |
| `blocked` | `in_progress`, `abandoned` | `in_progress`, `abandoned` |
| `review` | `in_progress`, `abandoned` | `done`, `in_progress`, `abandoned` |
| `done` | — | `in_progress` |
| `abandoned` | — | `todo` |

- `in_progress` requires a linked Session.
- `blocked` requires `blockedReason`.
- `review -> in_progress` requires a note (the send-back reason).

## Data and storage

```
<workspace>/.dsh/tasks/
├── board.json              # index: tasks, tags, revision
├── board.json.bak          # previous revision
├── board.json.lock         # cross-process writer lock
└── docs/
    └── T-0001/
        ├── background.md
        ├── plan.md
        └── progress.md
```

- `board.json` is the only index; `docs[]` lists the documents that exist.
- Documents are written before the board, so the index never references a missing file.
- `revision` increases monotonically; `expectedRevision` guards whole-board writes.
- Document writes use SHA-256 etags; `progress.md` is append-only.
- A corrupt board is reported and preserved, never silently overwritten.

## Configuration

| Key | Default | Description |
| --- | --- | --- |
| `dataDirectory` | `.dsh/tasks` | Path relative to the Workspace root. Absolute paths and `..` are rejected. |
| `promptSection` | `true` | Inject the task-board guidance into the agent system prompt. |

The patch also accepts `generateIndex` and `turnTail`; they are reserved for the deferred derived-index view and per-user row preference and are not wired in this snapshot.

## Documentation

- [docs/DESIGN.md](docs/DESIGN.md) — design rationale, data model, status machine, API, and UI specification.
- [docs/REVIEWS.md](docs/REVIEWS.md) — design review record and scores.
- [docs/REFERENCE-ANALYSIS.md](docs/REFERENCE-ANALYSIS.md) — comparison with related task-board plugins.
- [docs/CAPABILITY-MAP-TAB.md](docs/CAPABILITY-MAP-TAB.md) — capability-map tab design and security notes.
- [docs/DETAIL.md](docs/DETAIL.md) — Plugin Manager detail page.
- [docs/SUBTASKS.md](docs/SUBTASKS.md) — one-level subtasks design proposal.
- [docs/briefs/subtasks.md](docs/briefs/subtasks.md) — subtask product brief (problem, not-doing, success signal, verdict).
- [docs/SUBTASKS-BASELINE.md](docs/SUBTASKS-BASELINE.md) — pre-P0 baseline for the subtask success signal.
- [docs/PR-CREATION.md](docs/PR-CREATION.md) — work-package PR delivery design and implementation: plan, confirm, push/create, and DSH forge hand-off.

## Development

```bash
npm run check   # node --check index.js client.js + all tests
npm test        # tests only
```

Layout:

```
index.js                 Host apply: store + service + tools + routes
client.js                Web client module: board, chip, turn-tail
src/core/board.js        Pure schema, status machine, capture, paths (no Host imports)
src/host/store.js        Atomic board/doc I/O, lock, backup
src/host/service.js      Shared service for tools and HTTP
src/host/tools.js        Five agent tools + prompt section
src/host/api.js          Exact /api/task-board/* routes
src/host/atomic.js       Vendored atomic write + file lock
locale/{en,zh}.json      Plugin metadata
docs/DESIGN.md           Design rationale and specification
docs/REVIEWS.md          Design review record
docs/REFERENCE-ANALYSIS.md  Comparison with related plugins
docs/CAPABILITY-MAP-TAB.md  Capability-map tab design
docs/DETAIL.md           Plugin Manager detail page
```

The test suite covers the core state machine, capture parsing, host API routes, session binding, and the client module smoke test. `test/fixtures/e2e-workspace/` keeps a copy of an earlier real board for reference.

## Status and roadmap

P0a1 and P0a2 are implemented (board, detail drawer, sessions, capability map, post-turn row). Deferred: drag-and-drop, OR tag filters, tag management, list view, derived `INDEX.md`, keyboard shortcuts, 500-task virtualization, worktree auto-resolution, idempotency keys, and note documents.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup and test commands. Report security issues privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Copyright (c) 2026 dsh-mytask-board contributors.
