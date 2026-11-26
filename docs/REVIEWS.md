# Design review record

This record summarizes the design review of the task-board plugin design document (`DESIGN.md`), which moved from v0.3-draft to v0.5 between review rounds and was signed off as an A+ design on 2026-11-26. Four independent review tracks — product, engineering/technical architecture, interaction/UX, and AI collaboration and tool design — audited the same document against the installed DSH 0.2.2-rc.2 runtime (profile `web`), each round producing a score, a list of blocking (P0) and non-blocking (P1) findings, and a signed verdict. The sign-off is a design sign-off, not implementation acceptance: no plugin was installed, no Host/Client end-to-end test was performed, the client page was never connected for live rendering checks, and the dogfood study had not started. This file replaces the raw Chinese review transcripts and keeps the scores, the decisions each round forced, and the gates that still guard implementation.

## Review dimensions

- **Product** — whether each committed feature traces to a named user problem, whether the primary loop closes, how work is sliced and sequenced, and whether adoption, retention and capture quality have measurable signals, thresholds and a falsification criterion.
- **Engineering / technical** — whether the core mechanisms (Host↔Client transport, session creation and binding, file consistency, document concurrency, security, tests, packaging) are built on verified runtime primitives or have executable spike gates, with source evidence for every claim.
- **Interaction / UX** — information architecture, one-click closure, status and provenance visibility, failure and recovery paths, narrow-screen and keyboard behaviour, focus management, typography and colour tokens, and consistency across the document.
- **AI collaboration** — tool schemas and output/error contracts, capture contract quality as seen by the model, context efficiency and token budget, permission and status boundaries for agents, subagent policy, failure modes, and testability.

## Final scores

| Dimension | Score | Grade | Sign-off report | Decisive reason |
|---|---:|---|---|---|
| Product | **9.0** | A+ | `product-round4.md` | P0a split into P0a1/P0a2 with retention in the dogfood build; success-signal denominators and thresholds consistent; main loop complete |
| Technical | **9.3** | A+ | `tech-round3.md` | Precise `connection.fetch` routes, `sessions.create` + `session.bind` ordering, `withFileLock` + atomic write, streaming request body, bind ownership checks; all 5 P1s closed |
| Interaction | **9.2** | A+ | `ux-round4.md` | Chip with `+N` and refresh, drawer focus trap, font-size tokens, autosave edge cases, draft/needs-completion capture, failure/undo/narrow-screen/a11y closure |
| AI collaboration | **9.2** | A+ | `ai-round3.md` | output/error unions, `expectedUpdatedAt`/hash, `done` forbidden to tools, subagent rejection, fixed capture headings and read-session-first prompt, test matrix |

**P0 = 0, P1 = 0.** All four dimensions are ≥9. The A+ scorecard (`A-PLUS-SCORECARD.md`) records the same figures and adds that the verdict is a design sign-off and not an implementation acceptance.

The reviewers used one shared grade scale: A+ requires every dimension ≥9 with no open P0; A requires each of the six sub-dimensions ≥8.5 with the P0 set closed or on a clear closure plan; B means the direction holds but blocking problems remain.

## Round history

| Round | Design | Product | Technical | Interaction | AI | Outcome |
|---|---|---|---|---|---|---|
| Round 1 | v0.3-draft | 7.3 / B | 6.0 / B | 7.0 / B | 6.0 / B | Not signable. Four reports raised 7 product, 3 technical, 7 interaction and 9 AI P0 findings, merged into 13 structural P0 items. The data model, six states and document skeleton held, but "promise vs evidence", "P0 vs closure", capture trust, and concurrency/failure recovery did not. |
| Round 2 | v0.4 | 8.9 / A | 8.8 / A | 8.8 / A | 8.7 / A | Structural revision. All technical P0s closed (channel, binding, file consistency); product P0-5 only partially closed (P0a still a full first release); AI P0-5 partial (fixed headings missing from the model-visible description); 5 technical P1s, 10 interaction P1s and 9 AI P1s remained. |
| Round 3 | v0.5 (delta) | 8.9 / A | 9.3 / A+ | 8.9 / A | 9.2 / A+ | Technical and AI signed A+. Product still had 3 P1s (retention mechanism sat in P0a2 while dogfood started after P0a1; §6.2 scope contradiction; undefined 10–30% review band). Interaction still had 3 P1s (§6.2 contradiction; `session.unbind` vs the `in_progress ⇒ session` invariant; unreliable `beforeunload` save). |
| Round 4 | v0.5 (final) | 9.0 / A+ | signed in R3 | 9.2 / A+ | signed in R3 | Final sign-off. The three product P1s and the three interaction P1s were closed and only P2 notes remained; A+ scorecard issued. |

The A+ scorecard rolls the final v0.5 sign-off into a single round-3 row; the source reports show that product and interaction needed one more delta pass (round 4) before signing, while technical and AI signed at round 3. Rounds 1–3 covered all four dimensions; round 4 covered product and interaction only.

The raw report files are archived outside this repository (their names are kept here for traceability). Round 1 reports are `product.md`, `tech.md`, `ux.md` and `ai.md`; later rounds add a `-roundN` suffix (`product-round4.md`, `ux-round4.md`, `tech-round3.md`, `ai-round3.md`). `SYNTHESIS-v0.4.md` merges the round-1 findings into the 13 structural P0 items and records the conflict decisions taken where the reviewers disagreed.

## What changed as a result

### Product scope and success signals

- Scope was rebuilt around a traceability chain: each P0a function traces to a user problem, an acceptance check and an observable signal (§5.0), and unsupported claims are tagged `EVIDENCE: hypothesis` instead of stated as facts.
- P0 was split into P0a1 (the hero loop and the dogfood cut), P0a2 (board usability) and P0b (efficiency). P0a1 also carries the turn-tail retention row and the stale / waiting-acceptance quick filters, so retention and maintenance decay are measurable on the build that dogfood actually uses.
- Success signals were fixed with thresholds and time windows: n=8 (author plus 7 DSH users, at least 5 external), 2-week dogfood, activation ≥6/8 within 3 days, core loop ≥60% of week-1 tasks reopened from the board within 24h, retention ≥30% with ≥4/8 active in week 2, capture ≥80% MVC with empty-background tasks <10%, and maintenance decay (review ≤3 days and pass rate ≥30%; fewer than 40% of active tasks stale for 7 days).
- A kill criterion was written down: if fewer than 3 of 8 participants complete one full loop in week 1, the scope falls back to a capture-only release. Six statuses were kept, and the review 10–30% band got an explicit action (keep review, add one-click accept/reject and stale filtering, re-evaluate after two dogfood rounds).

### Session creation and binding

- "Create and start" now runs task-first: create the task as `todo`, call `sessions.create({workspaceId})`, then `session.bind({start:true})` inside the same board write lock, then `openSession`. The unverified `connectWorkspace + startSession` path was dropped.
- Failures are repairable and leave no half-state: the task stays `todo` with no session, the blank session is archived best-effort, and the detail view offers retry and cleanup. No orphan tasks are created.
- `in_progress` requires a non-empty session as a service-level invariant. `session.unbind` under `in_progress` must carry `targetStatus` (default `todo`), and the UI no longer shows actions that would necessarily fail, including blocked tasks whose unblocking needs a session first.
- `session.bind` validates that the session is live, top-level (`delegationDepth === 0`), rooted in the task's workspace, and not archived; the archived predicate and the `sessions`-optional degradation are carried into the spike gate.

### Documents, concurrency, and capture

- A single-writer discipline was adopted: `withFileLock` plus `writeFileAtomic`, revision re-read under the lock, docs-first write order, `.bak` and corrupt-file recovery, and schema migration. Cross-Host concurrent writes are explicitly unsupported rather than silently tolerated.
- Each document has a content etag (`docs[].hash`, sha256) and writes require `expectedHash`; a 409 returns the current hash and byte size and both copies are kept. Sizes are capped at 64 KiB per write and 256 KiB per document, and `write` on `progress` is rejected so only `append` grows progress.
- Editor autosave runs at 800 ms with saving/saved/failed-retry states, saves before navigation, and keeps a localStorage draft across failures and 409s. Dirty state is flushed on `pagehide`/`visibilitychange:hidden` with a keepalive fetch or `sendBeacon`; loss of the last <800 ms is stated in acceptance instead of being promised away.
- Capture became honest and checkable: a minimum viable capture (problem + goal in background, chosen plan + open questions in plan), Host parsing of the fixed headings into `capture.written/missing/sections/mvc`, and UI labels of draft / needs-completion / confirmed (`初稿` / `待补全` / `已确认`) instead of "captured". The fixed headings and a "read the session first, mark open questions" instruction entered the model-visible tool description and prompt.

### Agent tool contracts and permissions

- Each of the five tools received an exact output/error union (`oneOf` success plus per-tool error), stable error codes returning `current`/`allowed` or `currentUpdatedAt`/`currentHash`, short rendered text, and split `presentCall`/`presentResult`; `isConcurrencySafe` is declared only on read-only tools.
- `done` was removed from the tool status enum and `task_create` accepts only `todo`/`in_progress`. The service layer rejects a transition to `done` for `actor='tool'`, so completion stays a user decision made in the UI, with history recording who acted.
- Write tools reject `subagent_session` whenever `delegationDepthOf(agent) > 0`, while read tools stay available to subagents; prompt intent boundaries and a duplicate guard reduce task spam.
- Workspace and project resolution uses longest-prefix matching, worktrees map to their main workspace, and `no_project` returns cwd plus known workspaces instead of silently creating a board in a worktree.

### Interaction and accessibility

- The reverse loop entered P0a1 as a single-task chip in the session header (most recently updated linked task plus `+N`); clicking it opens the board and selects that task, and the chip refreshes on task `tool/result` and `turn/end` rather than by polling.
- The task detail became a modal drawer: background is `inert`, focus enters the drawer and returns to the originating card, Esc closes it, `⋯` menus get `aria-haspopup="menu"` with arrow/Enter/Esc keys, and narrow screens use status-grouped accordions with `aria-expanded`.
- Typography and colour come from host tokens: font sizes inherit `--dsh-content-font-size` and `--dsh-code-font-size` with no hard-coded px, and status colours and tag hues are tokens. Narrow-screen layout, empty states and card information hierarchy were specified.
- State changes use optimistic updates with rollback, inline errors and retry, plus a 5-second undo for status changes, abandon, rebind and reopen; the abandoned column is visible and recoverable.

## Sign-off gates

1. **§4.8 spike, all five checks must pass before implementation:**
   - Session binding: `sessions.create` → `session.bind(start:true)` → `openSession` → `sessions.using` plus draft initialization, 20 consecutive runs without misbinding, still openable after restart, and cross-workspace / subagent / archived binds rejected without creating orphan tasks.
   - Transport: the five precise `/api/task-board/*` routes on a real `dsh web` deployment behind a reverse proxy — GET/HEAD/POST round-trips, non-owner 403, POST 405/413, streaming body capped at 256 KiB without whole-body buffering, and the plugin still active with tools usable when `connection` is absent.
   - File consistency: two-process concurrent board writes under `withFileLock` without lost writes, docs-first ordering, `.bak`/corrupt recovery, and an atomic-write mode that takes effect.
   - Prompt order: the plugin section lands near order 2550 in the final system prompt.
   - First screen: Client panel, icon and chip register at `immediately:true`, and `client.js` loads without error.
2. **§7.4 token gate:** measure the first-turn prompt (section plus five tool schemas); stay within 600 tokens, otherwise merge `task_view` into `task_list` per the fallback plan. AI review records this as an execution gate, not a design gap.
3. **Dogfood starts immediately after P0a1** with n=8, without waiting for P0a2/P0b; the kill criterion triggers the capture-only fallback.
4. **A failed spike or token gate reduces scope per §4.8** rather than turning an unverified mechanism into a commitment.
5. **Items the reviews left for implementation:** the AI review's two minor P1s (an explicit 64 KiB limit on `task_create` background/plan, and explicit `tags` AND / `status` OR semantics for `task_list`) and a written oracle for the idempotency replay test, with `clientCallId` deferred to P0b; the technical P2s (`session.bind` archived predicate, `session.unbind` target status, `sessions`-optional degradation, abandoned + `start:true` semantics); and the interaction P2s (P0a1 empty-state call to action, 10/14/22 px manual font check, `+N` preferring an active task, turn-tail off switch).
6. **No live end-to-end validation has been done.** Reviews are based on the design text and the installed runtime contract; dogfood success signals remain hypotheses until measured, and the page-level checks (font sizes, focus, light/dark, narrow screens) are manual acceptance items after implementation.

## Archive note

The raw review transcripts are archived outside this repository.
