#!/usr/bin/env node
/**
 * Automated end-to-end run for the milestone tab.
 *
 * Creates nothing on GitHub: point it at an existing fixture milestone. It works
 * in a throwaway git worktree so the real board file and checkout are untouched,
 * then walks the whole chain: sync → view → CP1 → brief → session binding →
 * worktree creation.
 *
 * Usage:
 *   node scripts/e2e-milestone.mjs --milestone 2 [--repo owner/name] [--workspace .] [--keep]
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fetchMilestone } from '../src/host/milestone.js'
import { checkDesignRefs } from '../src/host/design.js'
import { BoardStore } from '../src/host/store.js'
import { TaskBoardService } from '../src/host/service.js'
import { registerApi } from '../src/host/api.js'
import { milestoneView } from '../src/core/milestone.js'

const argv = process.argv.slice(2)
const value = (name, fallback) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 && argv[index + 1] !== undefined && !argv[index + 1].startsWith('--') ? argv[index + 1] : fallback
}
const flag = (name) => argv.includes(`--${name}`)

const repo = value('repo', 'shekharreed/appbase')
const milestoneNumber = Number(value('milestone', '0'))
const sourceWorkspace = resolve(value('workspace', process.cwd()))
const keep = flag('keep')

if (!Number.isInteger(milestoneNumber) || milestoneNumber <= 0) {
  console.error('pass --milestone <number> (the fixture milestone)')
  process.exit(2)
}

let failures = 0
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  (${detail})`}`)
}

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const gitOrNull = (cwd, ...args) => {
  try { return git(cwd, ...args) } catch { return null }
}

// The claim creates a branch in the shared repository, so the run refuses to
// start if one is already there and removes its own branch afterwards.
const claimBranches = ['wp/e2e-a-01', 'wp/e2e-a-02']
const preexisting = new Map(claimBranches.map((branch) => [branch, gitOrNull(sourceWorkspace, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`) !== null]))
const leftover = [...preexisting].filter(([, existed]) => existed).map(([branch]) => branch)
if (leftover.length > 0) {
  console.error(`refusing to run: ${leftover.join(', ')} already exists in ${sourceWorkspace}; delete first`)
  process.exit(2)
}

const root = await mkdtemp(join(tmpdir(), 'milestone-e2e-'))
const repoPath = join(root, 'repo')
let removed = false
try {
  git(sourceWorkspace, 'worktree', 'add', '--detach', repoPath, 'HEAD')
  console.log(`workspace: throwaway worktree at ${repoPath}`)

  // ---- 1. sync: GitHub -> snapshot -> derived view
  const snapshot = await fetchMilestone({ repo, number: milestoneNumber })
  const view = milestoneView(snapshot)
  check('sync reads the milestone', snapshot.issues.length >= 4, `${snapshot.issues.length} issues`)
  check('mission branch is derived', snapshot.branch !== '', snapshot.branch)
  check('work packages are parsed', view.totals.wps === 2 && view.totals.broken === 1, `wps=${view.totals.wps} broken=${view.totals.broken}`)
  check('a broken contract is surfaced, not dropped', view.totals.broken === 1, `broken=${view.totals.broken}`)
  const ready = view.wps.filter((row) => row.ready).map((row) => row.wp)
  check('the independent package is ready', ready.includes('E2E-A-01'), ready.join(',') || 'none')
  const blockedRow = view.wps.find((row) => row.wp === 'E2E-A-02')
  check('the dependent package reports both reasons',
    blockedRow !== undefined && blockedRow.reasons.some((r) => r.startsWith('depends open')) && blockedRow.reasons.some((r) => r.startsWith('owner gates unchecked')),
    blockedRow?.reasons.join(' | ') ?? 'missing')
  check('groups are derived from the parent issue', view.groups.length >= 1, view.groups.map((g) => g.parent).join(','))
  check('dependency layers are derived', view.wps.every((row) => row.layer >= 1), view.wps.map((r) => `L${r.layer}`).join(' '))

  // ---- 2. persistence through the real service + store
  // A stateful stand-in for the Host services the board talks to: session
  // creation, the committed directory, and Workspace membership.
  const created = new Set()
  /** Stored Sessions survive a restart even when their Agent is unloaded. */
  const persisted = new Set()
  const dirs = new Map()
  const attached = new Set()
  const routes = new Map()
  const workspace = {
    id: 'e2e',
    title: 'e2e',
    path: repoPath,
    sessionIds: [],
    async attachSession(id) {
      attached.add(id)
      if (!workspace.sessionIds.includes(id)) workspace.sessionIds.push(id)
    },
    async detachSession(id) {
      const index = workspace.sessionIds.indexOf(id)
      if (index >= 0) workspace.sessionIds.splice(index, 1)
    },
  }
  const fakeCtx = {
    inject: (deps, fn) => fn(fakeCtx),
    effect: (factory) => factory(),
    connection: { fetch: { register: (route) => { routes.set(route.path, route); return () => {} } } },
    get: (name) => ({
      workspaceRegistry: { get: (id) => (id === 'e2e' ? workspace : undefined), list: () => [workspace] },
      workingDirectory: {
        get: (session) => dirs.get(session.id) ?? session.header?.cwd ?? repoPath,
        set: async (agent, path) => { dirs.set(agent.id, path); return path },
      },
      sessions: { get: (id) => (created.has(id) ? { id, header: { cwd: dirs.get(id) } } : undefined) },
      sessionController: {
        create: async ({ sessionId, cwd, workspaceId }) => {
          if (workspaceId !== undefined && cwd !== undefined) {
            const error = new Error('session.create accepts workspaceId or cwd, not both')
            error.code = 'session/invalid-request'
            throw error
          }
          created.add(sessionId)
          persisted.add(sessionId)
          dirs.set(sessionId, cwd ?? workspace.path)
          if (workspaceId !== undefined) {
            attached.add(sessionId)
            if (!workspace.sessionIds.includes(sessionId)) workspace.sessionIds.push(sessionId)
          }
          return { sessionId }
        },
        // The Host can load a stored Session on demand, so a cold binding is resolvable.
        resolveAgent: async (id) => (persisted.has(id) ? { agent: { id } } : { error: { code: 'session/not-found' } }),
      },
      sessionTitle: { rename: () => {} },
      sessionQuery: {
        getListMetadata: () => ({ blank: false }),
        listSessions: async () => [...persisted].map((id) => ({ header: { id, cwd: dirs.get(id) ?? repoPath, createdAt: Date.now() } })),
        // A stored Session records every directory change; the reclaim plan reads
        // these when the Agent is not loaded.
        readSession: async (id) => ({ events: [{ type: 'workspace-root/change', data: { cwd: dirs.get(id) ?? repoPath } }] }),
      },
      sessionProjectionCache: undefined,
    })[name],
  }
  const service = new TaskBoardService({ store: new BoardStore({ dataDirectory: '.dsh/tasks' }), ctx: fakeCtx })
  const project = { workspaceId: 'e2e', name: 'e2e', path: repoPath }

  const synced = await service.milestoneSync(project, { repo, number: milestoneNumber })
  check('sync persists the snapshot', synced.milestones.length === 1, `revision=${synced.revision}`)
  const state = await service.state(project)
  check('state carries the derived view', state.milestones.length === 1 && state.milestones[0].totals.wps === view.totals.wps)
  check('bindings start empty', Object.keys(state.milestoneSessions).length === 0)

  // ---- 3. CP1: derives a ref per package and probes the checkout
  const design = await service.milestoneCheckDesign(project)
  const refs = Object.keys(design.refs)
  check('CP1 derives a ref per package', refs.length >= 1, refs.join(', '))
  const resolvable = Object.values(design.refs).find((group) => typeof group.error !== 'string')
  check('CP1 resolves at least one derived ref', resolvable !== undefined, resolvable?.usedRef ?? 'none')
  const unpinned = resolvable === undefined ? false : Object.values(resolvable.files).some((file) => file.status === 'unpinned')
  check('a document without a review anchor reports unpinned', unpinned)
  const unreachable = Object.values(design.refs).some((group) => typeof group.error === 'string')
  check('an unreachable ref degrades that group only', unreachable || refs.length > 1)

  // ---- 4. brief
  const brief = await service.milestoneBrief(project, { wp: 'E2E-A-01' })
  check('brief has the design and contract sections',
    brief.markdown.includes('## 设计') && brief.markdown.includes('## 契约') && brief.markdown.includes('## 开工命令'))
  check('brief lists the write scope and DoD',
    brief.markdown.includes('## 写集') && brief.markdown.includes('## 验收'))

  // ---- 4b. the same brief through the HTTP action surface
  registerApi(fakeCtx, service)
  const actionRoute = routes.get('/api/task-board/action')
  check('action route registered', actionRoute !== undefined, [...routes.keys()].join(', '))
  if (actionRoute !== undefined) {
    const response = await actionRoute.fetch(new Request('http://127.0.0.1/api/task-board/action', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'e2e', action: 'milestone.brief', payload: { wp: 'E2E-A-01' } }),
    }))
    const body = await response.json()
    check('HTTP action returns the brief', response.status === 200 && body.ok === true && typeof body.markdown === 'string')
    const unknown = await actionRoute.fetch(new Request('http://127.0.0.1/api/task-board/action', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'e2e', action: 'milestone.nope', payload: {} }),
    }))
    const unknownBody = await unknown.json()
    check('an unknown action is rejected', unknown.status === 400 && unknownBody.ok === false && unknownBody.error.code === 'INVALID_INPUT')
  }

  // ---- 5. session binding: create once, reuse afterwards
  const first = await service.milestoneSession(project, { wp: 'E2E-A-01' })
  check('session provisioned and bound', typeof first.sessionId === 'string' && first.reused === false, first.sessionId)
  check('the brief travels with the session', typeof first.markdown === 'string' && first.markdown.includes('E2E-A-01'))
  const second = await service.milestoneSession(project, { wp: 'E2E-A-01' })
  check('re-clicking reuses the live session', second.sessionId === first.sessionId && second.reused === true)
  check('the session is a Workspace member before the panel opens it',
    workspace.sessionIds.includes(first.sessionId), first.sessionId)
  const afterBind = await service.state(project)
  const binding = afterBind.milestoneSessions[`${repo}#${milestoneNumber}:E2E-A-01`]
  check('the binding is persisted by key', binding?.sessionId === first.sessionId, JSON.stringify(binding ?? null))

  // The merge decision must ask about the base, not about the design ref.
  const atBase = await service.designMergeRefFor(project, { design: 'docs/architecture/kernel/KERNEL-CONTRACT.md', designRef: 'claude/e2e-fixture' }, 'origin/main')
  check('no merge when the design is already at the base', atBase === undefined, String(atBase))
  const absentAtBase = await service.designMergeRefFor(project, { design: 'docs/e2e/fixture-design.md', designRef: 'claude/e2e-fixture' }, 'origin/main')
  check('merge when the design is absent at the base', absentAtBase === 'origin/claude/e2e-fixture', String(absentAtBase))

  // ---- 6. one click: worktree -> session -> worktree-aware brief
  const headBefore = git(repoPath, 'rev-parse', 'HEAD')
  const branchBefore = git(repoPath, 'rev-parse', '--abbrev-ref', 'HEAD')
  const failing = await service.milestoneStart(project, { wp: 'E2E-A-02' })
  check('start decides to merge a design that is absent', failing.mergeRef !== '', failing.mergeRef)
  check('a merge that cannot resolve degrades to a warning, not a throw',
    typeof failing.worktree.error === 'string' && failing.warnings.length > 0, failing.worktree.error)
  check('the session still opens after a worktree problem', typeof failing.sessionId === 'string')

  const started = await service.milestoneStart(project, { wp: 'E2E-A-01' })
  check('start creates the worktree', started.worktree.created === true, started.worktree.relPath)
  check('the worktree lands inside the workspace',
    started.worktree.path.startsWith(repoPath) && started.worktree.relPath.startsWith('.dsh/worktrees/'), started.worktree.relPath)
  check('the session cwd is the worktree', started.sessionCwd === started.worktree.path, started.sessionCwd)
  check('the brief carries a workspace section instead of commands',
    started.brief.includes('## 工作区') && !started.brief.includes('git worktree add'))
  check('start did not merge a design that is already on the base', started.mergeRef === '', started.mergeRef)
  // The panel opens this Session immediately: a non-member blank Session renders
  // an inert composer, so start must leave it attached.
  check('start leaves the Session a Workspace member', workspace.sessionIds.includes(started.sessionId), started.sessionId)

  check('a session created for a worktree is moved into it',
    started.sessionMoved === true && dirs.get(started.sessionId) === started.worktree.path,
    dirs.get(started.sessionId))
  check('reuse moves a session that was created before the worktree existed',
    started.sessionReused === true && started.sessionMoved === true && dirs.get(started.sessionId) === started.worktree.path,
    `${started.sessionMoved} -> ${dirs.get(started.sessionId)}`)
  const again2 = await service.milestoneStart(project, { wp: 'E2E-A-01' })
  check('start is idempotent', again2.worktree.created === false && again2.sessionReused === true)

  // A restart leaves the Session stored but not loaded into the Agent registry.
  // 开工 must reuse that binding instead of creating a second Session and
  // rewriting it (which used to leave the first one as New Session fodder).
  created.delete(started.sessionId)
  const cold = await service.milestoneStart(project, { wp: 'E2E-A-01' })
  check('a restart does not orphan the bound Session',
    cold.sessionId === started.sessionId && cold.sessionReused === true, cold.sessionId)
  const coldState = await service.state(project)
  check('the binding still points at the original Session',
    coldState.milestoneSessions[`${repo}#${milestoneNumber}:E2E-A-01`]?.sessionId === started.sessionId)
  check('the source checkout did not move during start',
    git(repoPath, 'rev-parse', 'HEAD') === headBefore && git(repoPath, 'rev-parse', '--abbrev-ref', 'HEAD') === branchBefore,
    branchBefore)

  // The same one-click through the HTTP action surface (idempotent: the worktree exists).
  const startResponse = await actionRoute.fetch(new Request('http://127.0.0.1/api/task-board/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId: 'e2e', action: 'milestone.start', payload: { wp: 'E2E-A-01' } }),
  }))
  const startBody = await startResponse.json()
  check('HTTP start returns a session and the worktree state',
    startResponse.status === 200 && startBody.ok === true && typeof startBody.sessionId === 'string' && startBody.worktree?.exists === true,
    startBody.worktree?.relPath ?? '')
  check('HTTP start is idempotent', startBody.sessionReused === true && startBody.worktree?.created === false)

  const afterStart = await service.state(project)
  const startedRow = afterStart.milestones[0].wps.find((item) => item.wp === 'E2E-A-01')
  check('state exposes the worktree', startedRow?.worktree?.exists === true, startedRow?.worktree?.relPath)

  const manual = await service.milestoneClaim(project, { wp: 'E2E-A-02', worktree: false })
  check('without worktree:true it only returns commands', manual.automated === false && manual.commands.length > 0)

  // ---- 6b. batch storage: plan -> execute through the stored plan
  const batchPlan = await service.worktreeBatchPlan(project, { op: 'clean', wps: ['E2E-A-01'] })
  check('batch plan marks the worktree eligible', batchPlan.items.length === 1 && batchPlan.items[0].eligible === true,
    JSON.stringify(batchPlan.items[0]?.blocked ?? []))
  const batchRun = await service.worktreeBatchRun(project, { planId: batchPlan.planId })
  check('batch clean runs through the one-shot plan',
    batchRun.executed === true && ['done', 'noop'].includes(batchRun.results[0]?.status))
  let replay = null
  try { await service.worktreeBatchRun(project, { planId: batchPlan.planId }) } catch (error) { replay = error.code }
  check('a used plan cannot be replayed', replay === 'conflict')

  // ---- 7. explicit reclaim: migrate the Session, remove the worktree, keep the branch
  const worktreePathForReclaim = started.worktree.path
  const reclaimPlan = await service.reclaimPlan(project, { wp: 'E2E-A-01' })
  check('the reclaim plan reports the worktree and its Sessions',
    reclaimPlan.exists === true && reclaimPlan.plan.worktree.registered === true && reclaimPlan.plan.sessions.length >= 1,
    JSON.stringify((reclaimPlan.blocked ?? []).map((item) => item.code)))
  const reclaimDry = await service.milestoneReclaim(project, { wp: 'E2E-A-01', dryRun: true })
  check('a dry run reclaim writes nothing',
    reclaimDry.executed === false && existsSync(worktreePathForReclaim) === true)
  const reclaimed = await service.milestoneReclaim(project, { wp: 'E2E-A-01', allowUnmerged: true })
  check('reclaim removes the worktree', reclaimed.executed === true && existsSync(worktreePathForReclaim) === false,
    JSON.stringify(reclaimed.blocked ?? []))
  check('reclaim moves the Session out of the worktree', dirs.get(reclaimed.sessionId ?? started.sessionId) === repoPath,
    dirs.get(started.sessionId))
  check('reclaim keeps the branch by default', gitOrNull(repoPath, 'rev-parse', '--verify', 'wp/e2e-a-01') !== null)
  const afterReclaim = await service.state(project)
  check('reclaim clears the binding of a blank Session',
    afterReclaim.milestoneSessions[`${repo}#${milestoneNumber}:E2E-A-01`] === undefined)
  const repeated = await service.milestoneReclaim(project, { wp: 'E2E-A-01' })
  check('a second reclaim is a no-op', repeated.exists === false && repeated.executed === false)

  console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}`)
} catch (error) {
  failures += 1
  console.error(`FAIL  the run threw: ${error instanceof Error ? error.message : String(error)}`)
} finally {
  if (!keep) {
    // start() creates worktrees inside the throwaway checkout; remove them and
    // any branch this run created, in the shared repository.
    const worktreePaths = [
      join(repoPath, '.dsh/worktrees/e2e-a-01'),
      join(repoPath, '.dsh/worktrees/e2e-a-02'),
      repoPath,
    ]
    for (const path of worktreePaths) {
      try { execFileSync('git', ['-C', sourceWorkspace, 'worktree', 'remove', '--force', path], { stdio: 'ignore' }) } catch { /* best effort */ }
    }
    try { execFileSync('git', ['-C', sourceWorkspace, 'worktree', 'prune'], { stdio: 'ignore' }) } catch { /* best effort */ }
    for (const branch of claimBranches) {
      if (preexisting.get(branch) === true) continue
      try { execFileSync('git', ['-C', sourceWorkspace, 'branch', '-D', branch], { stdio: 'ignore' }) } catch { /* best effort */ }
    }
    try { await rm(root, { recursive: true, force: true }) } catch { /* best effort */ }
    removed = true
  }
  if (keep) console.log(`kept: ${root}`)
  console.log(removed ? 'cleaned up the throwaway worktree' : '')
  process.exit(failures === 0 ? 0 : 1)
}
