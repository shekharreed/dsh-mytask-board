# Session lifecycle — the composer contract

The board opens Sessions on the user's behalf (`开工`, `打开会话`, `Create and open`).
Whether that Session can be typed into at all is decided by DSH, not by the board,
and the rule is not obvious. This note pins the two constraints, the invariant the
board must hold, and the tests that hold it.

## 1. Two facts about DSH (verified in the installed version)

### C1 — a blank Session is only editable when it is a Workspace member

`@deepseek-ai/dsh-client-ui-conversation`:

```js
const sessionWorkspace = workspaces.items.find(w => w.sessionIds.includes(sessionId))
const chipTitle = sessionWorkspace?.title ?? (workspaces.phase === 'ready' ? undefined : workspaceLabel(cwd))
const hero = sessionId === undefined || (shellPhase === 'blank' && ...)
const inert = sessionId === undefined || (hero && chipTitle === undefined)
const disabled = removed || inert || !live || blocked !== undefined
const editable = live && !locked && !machineBusy     // false while inert
```

A Session with no turns is `hero`. If it is not a member of any Workspace,
`chipTitle` is undefined, the composer becomes `inert`: **not editable**, and it
degrades into a "choose workspace" trigger (dashed border, the `选择工作区` chip).
The model selector greys out with it (`modelSeatLocked = removed || inert || !live`).
There is no error message — the page simply looks frozen.

### C2 — "New Session" reuses the first blank Workspace member

`@deepseek-ai/dsh-client-ui-workspace`:

```js
const blank = sessions.ids.find(id => summary.blank
  && summary.cwd === workspace.path          // the stored SessionHeader cwd
  && workspace.sessionIds.includes(id)
  && !archived.includes(id) ...)
```

`summary.cwd` is the **immutable** `SessionHeader.cwd`, not the live working
directory. Every board Session is created at the Workspace root (a Session whose
header cwd is a subdirectory cannot be attached at all: `attachSession` requires
`header.cwd === workspace.path`), so `summary.cwd === workspace.path` is true for
all of them, forever. A blank member board Session is therefore always the first
candidate DSH's New Session will reuse.

## 2. Why both constraints cannot be dodged

C1 needs membership; C2 fires on membership. Detaching satisfies C2 and violates
C1 (the Session becomes inert and can never start the first turn that would have
attached it — a closed loop). Attaching satisfies C1 and leaves C2's window open.

The only real lever is **when** the Session is a member:

| Session state | Membership | Why |
| --- | --- | --- |
| provisioned, never opened (an agent created a task) | **detached** | it may sit blank for days; C2 would steal it |
| the panel is opening it (`开工`, `打开会话`, `Create and open`) | **attached** | C1: the user must be able to type |
| first turn started (`onTurnStart`) | **attached** | it is no longer blank, C2 cannot fire |
| seeded draft left unsent | attached (residual) | see §4 |

So the rule is: **attach at open, detach while dormant.** The board must never
hand the user a Session it has detached — that is the bug this note exists for.

### The closed loop to avoid

`开工` → create Session → detach → open → composer inert → no turn → `onTurnStart`
never runs → nothing ever re-attaches. A startup repair that re-detaches makes it
permanent. Never detach a Session the panel is about to open.

## 3. Implementation

- `provisionMilestoneSession` attaches the Session (after moving it into the
  worktree) instead of detaching it — `开工` opens it immediately.
- `milestoneStart` / `milestoneSession` call `ensureMilestoneMember` on the reused
  binding, so a binding left detached by an older build is repaired on the next
  open instead of failing silently.
- Task Sessions are still provisioned detached (`task_create` may never be
  opened), and the panel calls `session.attach` before `ui.openSession`. A
  Session the panel opened is remembered (`_openSessions`) and the board's
  reconcile never detaches it again — otherwise a board reload would freeze the
  composer of the conversation on screen.
- `reuseBoundSession` decides whether a binding can be opened: a stored Session
  counts even when its Agent is not loaded (a restart leaves every Session
  cold), it is moved to the worktree when it works elsewhere, and a Session that
  already has turns is never abandoned because a move failed — the board opens
  it where it is and reports the warning.
- `detachStaleOrphanSessions` runs at startup: a blank, unbound Session carrying
  a board title (`<WP-ID> · …`) and older than an hour is detached, so it stops
  being a New Session candidate. Bound Sessions, Sessions the panel opened, and
  Sessions without a board title are left alone.
- A board Session is named `<id> · <title>`; the id prefix is stripped from the
  title first, so `[WP] AL1-SQL-00b · …` no longer renders as
  `AL1-SQL-00b · AL1-SQL-00b · …`.
- `reconcileMilestoneSessions` attaches blank bound Sessions and only detaches
  *unbound* leftovers inside the worktree root (orphans with no panel path).
- `onTurnStart` keeps its job: a reserved Session joins its Workspace on the first
  turn, so a used Session is a normal member from then on.

## 4. Residual risk

A Session opened from the panel and left without a first turn stays attached, so
DSH's New Session may reuse it. This is accepted because it is strictly narrower
than the alternative:

- while that Session is the current conversation, DSH's reuse is a no-op (it
  reuses the conversation already on screen);
- the board binding is unaffected, and reopening the row re-attaches and reopens
  the same Session;
- the previous strategy (detach until first turn) made the composer permanently
  inert for every Session without turns — the failure this note fixes.

If the window ever matters, close it by making the Session non-blank (seed a
turn) rather than by detaching it again.

## 5. Test contract

The two constraints must be asserted as invariants, not as call logs:

```js
// C1: what the composer can edit
const editable = (session) => !(session.blank && !workspace.sessionIds.includes(session.id))
// C2: what New Session may reuse
const reusable = (session) => session.blank && session.cwd === workspace.path
  && workspace.sessionIds.includes(session.id)
```

- after `milestone.start` / `milestone.session` / `session.attach`: `editable === true`
- for a dormant task Session (never opened): `reusable === false`
- after `onTurnStart`: `editable === true` and `reusable === false`

`test/host.test.js` covers these; `scripts/e2e-milestone.mjs` asserts
`workspace.sessionIds.includes(sessionId)` after `milestone.start` — not the
`attached` call ledger, which stays green across a create-then-detach.
