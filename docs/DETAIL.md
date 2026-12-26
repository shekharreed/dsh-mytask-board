# Task board

Per-workspace tasks for agent-assisted development. Each task has a status, tags, an optional execution session, and background/plan/progress markdown documents.

## What it does

- Adds a **Tasks** panel and sidebar icon. The board is scoped to the current Workspace.
- The agent can create tasks from a conversation with `task_create`; background and plan are captured from the discussion using fixed markdown headings.
- Each task can link a session; the conversation header shows the linked task and opens the board in one click.
- Documents live under `.dsh/tasks/docs/<task-id>/`; the task index lives in `.dsh/tasks/board.json`.
- Status changes are explicit. The agent may advance a task to `review`; only the user can approve `done`.
- Concurrent edits are protected by a file lock and per-task document hashes.
- **Milestone** tab: link one or more GitHub milestones (`owner/repo` + number) and read their issues into cached snapshots. A selector switches between them; the **all** view tags every work package with its milestone. It shows work packages, block reasons (open dependencies, unchecked owner gates, a missing clause), the critical path, write-set conflicts, and contract defects. GitHub stays the source of truth for issue state; the board never edits issues. A separately confirmed **PR hand-off** can push the WP branch and create a PR from a WP card or its bound Session panel; see [PR-CREATION.md](PR-CREATION.md).
- Each work package can emit **start commands** (branch, optional isolated worktree, design section, clause/oracle). They are printed and copied only — the plugin does not run git.
- The agent can read the same view with the `milestone_status` tool.

## Usage

1. In a conversation, ask the agent to turn the current discussion into a task, or say “list this as a task”.
2. Open **Tasks** from the sidebar to see the board, edit documents, or open the linked session.
3. Use the task detail to start a session, record progress, submit for review, or approve completion.

## Limits

- Single-user, local files. The board is one `board.json` per Workspace; multi-Host concurrent writes are not supported.
- Confirm the file lock and session-linking behavior in your deployment before relying on them (see the design spike list).
- `INDEX.md`, drag-and-drop, OR tag filters, and note documents are deferred.
- The milestone tab needs the `gh` CLI on the Host, signed in. A sync is a user action; the cache is marked stale after 15 minutes.
- Milestone readiness is derived from issue text alone. Whether the linked design file exists in your checkout is not checked here.
