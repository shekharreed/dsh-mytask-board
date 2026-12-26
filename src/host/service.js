/**
 * Task-board Host service shared by HTTP actions and agent tools.
 * @module dsh-mytask-board/service
 */

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, readFile, realpath, stat } from 'node:fs/promises'
import { basename, extname, join, resolve, sep } from 'node:path'
import {
  BoardError, bindSession, captureReport, clearMilestone, clearMilestonePlan, clearMilestoneSession, clearProjectMap, countByStatus, createTask, docTemplate,
  getTask, isTaskId, longestPrefix, MAX_DOC_TOTAL_BYTES, MAX_PLAN_NOTE, setMilestonePlan, setMilestoneSession, setMilestoneSnapshot, setProjectMap, setTaskDoc,
  setMilestonePr, taskDetail, taskSummary, unbindSession, updateTask,
} from '../core/board.js'
import { designMergeTarget, milestoneKey, milestoneView, validatePlan, workBrief, workPackageSlug } from '../core/milestone.js'
import { claimPlan } from '../core/milestone.js'
import { buildPrDraft, MAX_PR_BASES, MAX_PR_BODY, MAX_PR_COMMITS, MAX_PR_FILES, MAX_PR_OUTSIDE, MAX_PR_TITLE, outsideWriteSet, prKey } from '../core/pr.js'
import { checkDesignRefs } from './design.js'
import { cleanWorktree, createWorktree, deleteMergedBranch, inspectWorktree, measureCleanable, measureDirectory, pruneWorktrees, removeWorktree } from './worktree.js'
import { fetchMilestone } from './milestone.js'
import { githubPr, parseGithubRemote } from './pull-request.js'

/**
 * Locate one work package across the linked milestones.
 * @param {ReturnType<typeof import('../core/board.js').emptyBoard>} board
 * @param {string} wp
 */
function findWorkPackage(board, wp) {
  if (typeof wp !== 'string' || wp === '') throw new BoardError('invalid_input', 'wp is required')
  for (const snapshot of board.milestones) {
    const issue = snapshot.issues.find((item) => item.wp === wp)
    if (issue === undefined) continue
    const row = milestoneView(snapshot).wps.find((item) => item.wp === wp)
    if (row === undefined) continue
    return { snapshot, issue, row }
  }
  throw new BoardError('not_found', `no work package ${wp} in any linked milestone`)
}

/** @typedef {{workspaceId: string, name: string, path: string}} Project */
/** @typedef {{id: string, title?: string} | null} SessionRef */

const MAX_MAP_BYTES = 5 * 1024 * 1024
const MAX_MAP_PATH = 300

/** @param {unknown} raw @returns {string} */
function normalizeMapPath(raw) {
  if (typeof raw !== 'string') throw new BoardError('invalid_input', 'map path must be a string')
  const text = raw.trim().replace(/\\/g, '/')
  if (text.length === 0) throw new BoardError('invalid_input', 'map path is required')
  if (text.length > MAX_MAP_PATH) throw new BoardError('invalid_input', `map path must be at most ${MAX_MAP_PATH} characters`)
  if (text.includes('\0')) throw new BoardError('invalid_input', 'map path contains a NUL byte')
  if (text.startsWith('/') || /^[A-Za-z]:\//.test(text)) throw new BoardError('invalid_input', 'map path must be relative to the project')
  const parts = []
  for (const part of text.split('/')) {
    if (part.length === 0 || part === '.') continue
    if (part === '..') throw new BoardError('invalid_input', 'map path must not contain ..')
    parts.push(part)
  }
  const normalized = parts.join('/')
  if (normalized.length === 0) throw new BoardError('invalid_input', 'map path is required')
  const ext = extname(normalized).toLowerCase()
  if (ext !== '.html' && ext !== '.htm') throw new BoardError('invalid_input', 'map must be an .html or .htm file')
  return normalized
}

/**
 * @param {unknown} value
 * @returns {SessionRef | undefined}
 */
function sessionPatch(value) {
  if (value === null) return null
  if (typeof value === 'object' && value !== null && typeof value.id === 'string') {
    return { id: value.id, ...(typeof value.title === 'string' ? { title: value.title } : {}) }
  }
  return undefined
}

/**
 * A Session title body without the id prefix. The board names a Session
 * `<id> · <title>`; issue titles already start with `[WP] <id> · `, so a naive
 * prefix produced `AL1-SQL-00b · AL1-SQL-00b · …` in the sidebar.
 * @param {string} id
 * @param {string} title
 * @returns {string}
 */
function workPackageTitleBody(id, title) {
  const stripped = title.replace(/^\[WP\]\s*/, '')
  const prefix = `${id} · `
  return stripped.startsWith(prefix) ? stripped.slice(prefix.length) : stripped
}

/** A title the board gave a Session: `<WP-ID> · …` (e.g. `AL1-SQL-00b · …`). */
const WORK_PACKAGE_TITLE = /^[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+ · /

/** A board Session may be detached only after this much quiet time. */
const STALE_SESSION_MS = 60 * 60 * 1000

/** Cap on Session logs read by one reclaim plan; a defensive limit, not a policy. */
const MAX_SESSION_LOGS = 2000

/** Batch limits: small enough that one request stays bounded and reviewable. */
const BATCH_MAX_ITEMS = 50
const BATCH_PLAN_TTL_MS = 10 * 60 * 1000
const BATCH_MAX_PLANS = 20
const BATCH_LOG_BUDGET = 500

/** PR plans are in-memory, one-shot, and short-lived, like storage-action plans. */
const PR_PLAN_TTL_MS = 15 * 60 * 1000
const PR_PLAN_MAX = 20

const SAFE_PR_BASE = /^[A-Za-z0-9._/-]+$/

/** @param {string} value */
function isSafePrBase(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
    && SAFE_PR_BASE.test(value) && !value.includes('..') && !value.startsWith('-')
    && !value.startsWith('/') && !value.endsWith('/')
}

/** Directory identity used to prove "the same worktree, not a replacement". */
async function pathIdentity(path) {
  try {
    const info = await lstat(path)
    return `${info.dev}:${info.ino}`
  } catch {
    return null
  }
}

export class TaskBoardService {
  /**
   * @param {{store: import('./store.js').BoardStore, workspaceRegistry?: any, workingDirectory?: any, sessions?: any, config?: {dataDirectory?: string}}} deps
   */
  constructor({ store, ctx, workspaceRegistry, workingDirectory, sessions, config, pullRequest }) {
    this.store = store
    this._config = config ?? {}
    this.ctx = ctx
    this._workspaceRegistry = workspaceRegistry
    this._workingDirectory = workingDirectory
    this._sessions = sessions
    this._prHost = pullRequest ?? githubPr
    // Task Sessions stay out of Workspace membership until their first turn.
    // DSH reuses any blank Session already attached to a Workspace as the
    // target of "New Session"; a reserved task Session must not be eligible.
    this._reservedSessions = new Set()
    /** Sessions the panel has opened: never detached while they may be on screen. */
    this._openSessions = new Set()
    this._repairing = undefined
    this._sessionHeaders = undefined
  }

  /** @returns {any} */
  get workspaceRegistry() {
    return this._workspaceRegistry ?? this.ctx?.get?.('workspaceRegistry')
  }

  /** @returns {any} */
  get workingDirectory() {
    return this._workingDirectory ?? this.ctx?.get?.('workingDirectory')
  }

  /** @returns {any} */
  get sessions() {
    return this._sessions ?? this.ctx?.get?.('sessions')
  }

  /** @returns {any} */
  get sessionController() {
    return this.ctx?.get?.('sessionController')
  }

  /** @returns {any} */
  get sessionTitle() {
    return this.ctx?.get?.('sessionTitle')
  }

  /** @returns {any} */
  get sessionQuery() {
    return this.ctx?.get?.('sessionQuery')
  }

  /** @returns {any} */
  get projectionCache() {
    return this.ctx?.get?.('sessionProjectionCache')
  }

  /** @param {Project} project */
  meta(project) {
    return { workspaceId: project.workspaceId, name: project.name }
  }

  /**
   * Resolve the project for one Agent via its effective working directory.
   * @param {any} agent
   * @param {{allowSubagent?: boolean}} [options]
   * @returns {Project}
   */
  resolveForAgent(agent, options = {}) {
    if (agent === undefined || agent === null) {
      throw new BoardError('no_project', 'No calling Session is available.', { cwd: '', workspaces: [] })
    }
    const session = agent.session
    const cwd = this.workingDirectory?.get(session) ?? session.header?.cwd
    if (typeof cwd !== 'string' || cwd.length === 0) {
      throw new BoardError('no_project', 'The Session has no working directory.', { cwd: '', workspaces: [] })
    }
    const workspaces = this.workspaceRegistry?.list?.() ?? []
    const workspace = longestPrefix(workspaces, cwd)
    if (workspace === undefined) {
      throw new BoardError('no_project', `No Workspace owns ${cwd}.`, {
        cwd,
        workspaces: workspaces.map((item) => ({ id: item.id, path: item.path, title: item.title })),
      })
    }
    return { workspaceId: workspace.id, name: workspace.title, path: workspace.path }
  }

  /**
   * @param {string} workspaceId
   * @returns {Project}
   */
  resolveById(workspaceId) {
    const workspace = this.workspaceRegistry?.get?.(workspaceId)
    if (workspace === undefined) {
      throw new BoardError('no_project', `Unknown Workspace ${workspaceId}.`, { cwd: '', workspaces: [] })
    }
    return { workspaceId: workspace.id, name: workspace.title, path: workspace.path }
  }

  /** @param {Project} project */
  async board(project) {
    return this.store.readBoard(project.path, this.meta(project))
  }

  /**
   * Derived milestone views with the stored local execution plan applied.
   * @param {ReturnType<typeof import('../core/board.js').emptyBoard>} board
   */
  milestoneViews(board) {
    const plans = board.milestonePlans ?? {}
    return board.milestones
      .map((item) => milestoneView(item, { plan: plans[milestoneKey(item)] ?? null }))
      .filter((view) => view !== null)
  }

  /**
   * @param {Project} project
   * @param {ReturnType<typeof import('../core/board.js').emptyBoard>} board
   */
  async projected(project, board) {
    const captures = await this.store.captureMap(project.path, board)
    return {
      project: { workspaceId: project.workspaceId, name: project.name },
      revision: board.revision,
      tags: board.tags,
      counts: countByStatus(board),
      map: await this.mapView(project, board.map),
      milestones: this.milestoneViews(board)
        .map((view) => ({
          ...view,
          wps: view.wps.map((row) => ({
            ...row,
            worktree: this.safeWorktreeState(project, row.wp),
            pr: (board.milestonePrs ?? {})[prKey(view, row.wp)] ?? null,
          })),
        })),
      milestoneSessions: board.milestoneSessions,
      tasks: board.tasks.map((task) => taskSummary(task, captures.get(task.id))),
    }
  }

  /** @param {Project} project */
  async state(project) {
    const board = await this.board(project)
    try { await this.reconcileTaskSessions(project, board) } catch { /* best effort */ }
    try { await this.reconcileMilestoneSessions(project, board) } catch { /* best effort */ }
    return this.projected(project, board)
  }

  /**
   * Validate one project-relative HTML path and resolve it inside the workspace.
   * @param {Project} project
   * @param {unknown} raw
   * @returns {Promise<{path: string, absolute: string, bytes: number, title: string}>}
   */
  async resolveMapFile(project, raw) {
    const path = normalizeMapPath(raw)
    let root
    try {
      root = await realpath(project.path)
    } catch {
      throw new BoardError('not_found', 'the project directory does not exist')
    }
    const candidate = resolve(root, path)
    if (candidate !== root && !candidate.startsWith(root + sep)) {
      throw new BoardError('invalid_input', 'map path must stay inside the project')
    }
    let absolute
    try {
      absolute = await realpath(candidate)
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
        throw new BoardError('not_found', `map file not found: ${path}`)
      }
      throw new BoardError('invalid_input', `map file is not readable: ${path}`)
    }
    if (!absolute.startsWith(root + sep)) {
      throw new BoardError('invalid_input', 'map path must stay inside the project')
    }
    let info
    try {
      info = await stat(absolute)
    } catch {
      throw new BoardError('not_found', `map file not found: ${path}`)
    }
    if (!info.isFile()) throw new BoardError('invalid_input', 'map path must be an HTML file')
    if (info.size > MAX_MAP_BYTES) {
      throw new BoardError('map_too_large', `map file exceeds ${MAX_MAP_BYTES} bytes`, { bytes: info.size, limit: MAX_MAP_BYTES })
    }
    return { path, absolute, bytes: info.size, title: basename(path) }
  }

  /**
   * @param {Project} project
   * @param {any} map
   * @returns {Promise<any>}
   */
  async mapView(project, map) {
    if (map === null || map === undefined) return null
    try {
      const file = await this.resolveMapFile(project, map.path)
      return { ...map, title: map.title || file.title, bytes: file.bytes, available: true }
    } catch (error) {
      return {
        ...map,
        available: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /**
   * @param {Project} project
   * @param {unknown} raw
   * @param {'user'|'ai'} actor
   * @param {number | undefined} expectedRevision
   */
  async setMap(project, raw, actor = 'user', expectedRevision = undefined) {
    const file = await this.resolveMapFile(project, raw)
    const result = await this.store.withBoard(project.path, this.meta(project), expectedRevision, async (board) => {
      const next = setProjectMap(board, { path: file.path, title: file.title })
      return { board: next, value: next.map }
    })
    return { map: await this.mapView(project, result.value), revision: result.board.revision }
  }

  /**
   * @param {Project} project
   * @param {'user'|'ai'} actor
   * @param {number | undefined} expectedRevision
   */
  async clearMap(project, actor = 'user', expectedRevision = undefined) {
    const result = await this.store.withBoard(project.path, this.meta(project), expectedRevision, async (board) => {
      const next = clearProjectMap(board)
      return { board: next, value: null }
    })
    return { map: null, revision: result.board.revision }
  }

  /**
   * Refresh the milestone cache from GitHub (read-only, fixed argv).
   * @param {Project} project
   * @param {{repo?: unknown, number?: unknown}} input
   * @param {'user'|'ai'} actor
   * @param {number | undefined} expectedRevision
   */
  async milestoneSync(project, input, actor = 'user', expectedRevision = undefined) {
    const snapshot = await fetchMilestone(input)
    const result = await this.store.withBoard(project.path, this.meta(project), expectedRevision, async (board) => {
      const next = setMilestoneSnapshot(board, snapshot)
      return { board: next, value: next.milestones }
    })
    return { milestones: this.milestoneViews(result.board), revision: result.board.revision }
  }

  /**
   * CP1 probe: read-only git check of every linked design, grouped by the ref
   * the issue itself points at. No user input, so it cannot answer the wrong
   * question by accident.
   * @param {Project} project
   */
  async milestoneCheckDesign(project) {
    const board = await this.board(project)
    const groups = new Map()
    for (const milestone of board.milestones) {
      for (const issue of milestone.issues) {
        if (typeof issue.design !== 'string' || issue.design === '') continue
        const ref = typeof issue.designRef === 'string' && issue.designRef !== '' ? issue.designRef : 'origin/main'
        const designs = groups.get(ref) ?? new Set()
        designs.add(issue.design)
        groups.set(ref, designs)
      }
    }
    if (groups.size === 0) return { checkedAt: new Date().toISOString(), refs: {} }
    return checkDesignRefs({
      cwd: project.path,
      groups: [...groups].map(([ref, designs]) => ({ ref, designs: [...designs] })),
    })
  }

  /** Drop expired PR plans and keep the in-memory plan store bounded. */
  prunePrPlans() {
    const store = this._prPlans ?? (this._prPlans = new Map())
    const now = Date.now()
    for (const [id, plan] of store) {
      if (now - plan.createdAt > PR_PLAN_TTL_MS) store.delete(id)
    }
    while (store.size > PR_PLAN_MAX) {
      let oldest
      for (const [id, plan] of store) {
        if (oldest === undefined || plan.createdAt < oldest.createdAt) oldest = { id, createdAt: plan.createdAt }
      }
      if (oldest === undefined) break
      store.delete(oldest.id)
    }
  }

  /**
   * Recompute every fact a PR plan exposes. Read-only toward the worktree and
   * GitHub (except the explicit refreshBase fetch); no plan token is made here
   * so prCreate can reuse the same checks for its live revalidation.
   * @param {Project} project
   * @param {string} wp
   * @param {string | undefined} requestedBase
   * @param {boolean} refreshBase
   */
  async collectPrFacts(project, wp, requestedBase, refreshBase = false) {
    const board = await this.board(project)
    const { snapshot, issue, row } = findWorkPackage(board, wp)
    const key = prKey(snapshot, issue.wp)
    const branch = row.branch
    const blocked = []
    const warnings = []
    /** @type {(code: string, message: string, details?: Record<string, unknown>) => void} */
    const block = (code, message, details) => blocked.push({ code, message, ...(details === undefined ? {} : { details }) })
    /** @type {(code: string, message: string, details?: Record<string, unknown>) => void} */
    const warn = (code, message, details) => warnings.push({ code, message, ...(details === undefined ? {} : { details }) })

    if (issue.state === 'closed') block('issue-closed', 'this work package is closed')

    const boundId = board.milestoneSessions[key]?.sessionId
    const hasSession = typeof boundId === 'string' && boundId !== ''
    let session
    if (!hasSession) {
      block('no-session', 'this work package has no bound Session')
    } else {
      session = this.sessions?.get?.(boundId)
      if (session === undefined) block('session-missing', 'the bound Session is not live')
      else if (this.runningSessionIds([boundId]).length > 0) block('session-running', 'the bound Session is still running')
    }

    const spot = this.worktreePathFor(project, workPackageSlug(issue.wp))
    const worktreeExists = existsSync(spot.path)
    let worktreeReal = null
    if (!worktreeExists) {
      block('worktree-missing', 'the worktree has not been created')
    } else {
      worktreeReal = await realpath(spot.path).catch(() => null)
      if (worktreeReal === null) block('not-a-worktree', 'the worktree path cannot be resolved')
    }

    if (worktreeReal !== null && hasSession) {
      const sessionDirectory = this.sessionDirectory(boundId)
      if (typeof sessionDirectory !== 'string' || sessionDirectory === '') {
        block('session-outside-worktree', 'the bound Session has no working directory')
      } else {
        const sessionReal = await realpath(sessionDirectory).catch(() => resolve(sessionDirectory))
        if (sessionReal !== worktreeReal && !sessionReal.startsWith(`${worktreeReal}${sep}`)) {
          block('session-outside-worktree', 'the bound Session is not working inside this worktree')
        }
      }
    }

    let auth = { ok: true, message: '' }
    try {
      auth = await this._prHost.authStatus()
    } catch (error) {
      auth = { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
    if (!auth.ok) block('auth-unavailable', `GitHub CLI is not signed in${auth.message === '' ? '' : `: ${auth.message}`}`)

    let defaultBranch = ''
    let defaultBranchError = ''
    try {
      defaultBranch = (await this._prHost.repoDefaultBranch(snapshot.repo)).trim()
    } catch (error) {
      defaultBranchError = error instanceof Error ? error.message : String(error)
    }
    const baseName = requestedBase !== undefined ? requestedBase : defaultBranch
    const baseKnown = typeof baseName === 'string' && isSafePrBase(baseName)
    if (!baseKnown) {
      block('base-unresolved', defaultBranchError === ''
        ? 'the PR base branch could not be resolved'
        : `the PR base branch could not be resolved: ${defaultBranchError}`)
    }
    const baseRef = baseKnown ? `origin/${baseName}` : ''

    if (refreshBase && baseKnown && worktreeReal !== null) {
      await this._prHost.refreshBase(worktreeReal, baseName)
    }

    let info = null
    if (worktreeReal !== null) {
      try {
        info = await inspectWorktree({
          repoPath: project.path,
          worktreePath: worktreeReal,
          base: baseRef === '' ? 'origin/main' : baseRef,
        })
      } catch (error) {
        block('worktree-unreadable', `cannot inspect the worktree: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (info !== null) {
      if (info.toplevel !== worktreeReal || info.registered !== true) {
        block('not-a-worktree', 'this path is not the registered worktree of the package')
      }
      if (info.statusOk !== true) block('worktree-unreadable', 'cannot read the worktree status')
      else if (info.clean !== true) block('dirty', `${info.dirtyCount} uncommitted change(s) in the worktree`)
      if (info.head.detached === true || info.head.branch !== branch) {
        block('branch-mismatch', `the worktree must have ${branch} checked out`)
      }
    }

    const headSha = info?.head?.sha ?? ''
    const baseSha = info?.base?.sha ?? ''
    if (info !== null && baseKnown && baseSha === '') block('base-unresolved', `cannot resolve origin/${baseName}`)

    let diff = null
    if (info !== null && baseKnown && baseSha !== '') {
      diff = await this._prHost.diffFacts(worktreeReal, baseRef)
      if (diff === null || diff.ahead < 1) block('no-commits', `there are no commits between origin/${baseName} and HEAD`)
    }

    if (info !== null && baseKnown && baseSha !== '' && worktreeReal !== null) {
      const remoteBaseSha = await this._prHost.remoteHead(worktreeReal, baseName)
      if (remoteBaseSha === null) block('base-unresolved', `origin/${baseName} does not exist`)
      else if (remoteBaseSha !== baseSha) warn('base-stale', `origin/${baseName} on the remote differs from the local remote-tracking ref`)
    }

    if (worktreeReal !== null) {
      const remote = parseGithubRemote(await this._prHost.remoteUrl(worktreeReal))
      if (remote === null || remote.toLowerCase() !== snapshot.repo.toLowerCase()) {
        block('remote-mismatch', `the worktree origin must be github.com/${snapshot.repo}`)
      }
    }

    let bases = []
    if (worktreeReal !== null) {
      try {
        bases = await this._prHost.listRemoteBases(worktreeReal)
      } catch { /* non-fatal: the selector falls back to the default branch */ }
    }
    bases = [...new Set([
      ...(defaultBranch === '' ? [] : [defaultBranch]),
      ...(baseKnown ? [baseName] : []),
      ...bases,
    ].filter((item) => isSafePrBase(item)))].slice(0, MAX_PR_BASES)
    if (baseKnown && !bases.includes(baseName)) bases.unshift(baseName)

    let existingPr = null
    if (auth.ok) {
      const found = await this._prHost.listPrsForHead(snapshot.repo, branch)
      existingPr = found.find((item) => item.state === 'open') ?? found[0] ?? null
      if (existingPr !== null) block('pr-exists', `pull request #${existingPr.number} already exists`, { url: existingPr.url })
    }

    let push = { needed: false, remoteSha: null }
    if (worktreeReal !== null && headSha !== '') {
      const remoteSha = await this._prHost.remoteHead(worktreeReal, branch)
      push = { needed: true, remoteSha }
      if (remoteSha === null) {
        push.needed = true
      } else if (remoteSha === headSha) {
        push.needed = false
      } else if (await this._prHost.isAncestor(worktreeReal, remoteSha, headSha)) {
        push.needed = true
      } else {
        block('remote-diverged', 'the remote branch has commits that are not in the worktree')
      }
    }

    const changed = diff?.files ?? []
    const outside = outsideWriteSet(changed.map((item) => item.path), issue.write)
    if (outside.length > 0) {
      warn('outside-write-set', `${outside.length} changed file(s) are outside write[]`, {
        count: outside.length, paths: outside.slice(0, MAX_PR_OUTSIDE),
      })
    }
    const draft = buildPrDraft({ snapshot, issue, baseName, isDefaultBase: defaultBranch !== '' && baseName === defaultBranch })
    if (draft.bodyTruncated) warn('body-truncated', 'the default PR body was clipped to the configured size limit')

    const base = {
      name: baseKnown ? baseName : '',
      default: defaultBranch !== '' && baseName === defaultBranch,
      ref: baseRef,
      sha: baseSha,
      stale: warnings.some((item) => item.code === 'base-stale'),
    }

    return {
      wp: issue.wp,
      repo: snapshot.repo,
      milestoneKey: milestoneKey(snapshot),
      milestoneTitle: snapshot.title,
      issue: { number: issue.number, state: issue.state, title: issue.title },
      sessionId: hasSession ? boundId : '',
      worktree: { path: worktreeReal ?? spot.path, relPath: spot.relPath },
      branch,
      base,
      bases,
      head: { sha: headSha, detached: info?.head?.detached === true },
      push,
      commits: { count: diff?.ahead ?? 0, sample: (diff?.commits ?? []).slice(0, MAX_PR_COMMITS) },
      files: {
        changed: changed.length,
        additions: diff?.additions ?? 0,
        deletions: diff?.deletions ?? 0,
        sample: changed.slice(0, MAX_PR_FILES).map((item) => ({ status: item.status, path: item.path })),
        outsideWriteSet: outside.slice(0, MAX_PR_OUTSIDE),
        outsideWriteSetTotal: outside.length,
      },
      blocked,
      warnings,
      existingPr,
      title: draft.title,
      body: draft.body,
      draft: true,
    }
  }

  /**
   * Read-only PR plan: preflight, editable draft, and a one-shot planId when
   * the package is eligible. No board/git/GitHub write (an explicit
   * refreshBase is the only remote-tracking fetch).
   * @param {Project} project
   * @param {{wp?: unknown, base?: unknown, refreshBase?: unknown}} input
   */
  async milestonePrPlan(project, input = {}) {
    const wp = typeof input.wp === 'string' ? input.wp.trim() : ''
    if (wp === '') throw new BoardError('invalid_input', 'wp is required')
    let requestedBase
    if (typeof input.base === 'string') {
      const raw = input.base.trim()
      if (raw !== '') {
        if (!isSafePrBase(raw)) throw new BoardError('invalid_input', 'base must be a valid branch name')
        requestedBase = raw
      }
    } else if (input.base !== undefined && input.base !== null) {
      throw new BoardError('invalid_input', 'base must be a string')
    }
    const facts = await this.collectPrFacts(project, wp, requestedBase, input.refreshBase === true)
    if (facts.blocked.length > 0) return { ...facts, eligible: false, planId: null, expiresAt: null }

    this.prunePrPlans()
    const store = this._prPlans ?? (this._prPlans = new Map())
    const planId = `pr_${randomUUID().replace(/-/g, '')}`
    const createdAt = Date.now()
    store.set(planId, {
      planId,
      workspaceId: project.workspaceId,
      wp: facts.wp,
      milestoneKey: facts.milestoneKey,
      prKey: `${facts.milestoneKey}:${facts.wp}`,
      issueNumber: facts.issue.number,
      sessionId: facts.sessionId,
      worktreePath: facts.worktree.path,
      branch: facts.branch,
      headSha: facts.head.sha,
      baseName: facts.base.name,
      baseSha: facts.base.sha,
      baseDefault: facts.base.default,
      warnings: facts.warnings.map((item) => item.code).sort(),
      createdAt,
      consumed: false,
    })
    return { ...facts, eligible: true, planId, expiresAt: new Date(createdAt + PR_PLAN_TTL_MS).toISOString() }
  }

  /**
   * Consume a PR plan, re-check its fingerprint under the worktree lock, push
   * the branch when needed, create the GitHub PR, then record a local link.
   * @param {Project} project
   * @param {{wp?: unknown, planId?: unknown, title?: unknown, body?: unknown, draft?: unknown, acknowledgedWarnings?: unknown}} input
   */
  async milestonePrCreate(project, input = {}) {
    const wp = typeof input.wp === 'string' ? input.wp.trim() : ''
    const planId = typeof input.planId === 'string' ? input.planId : ''
    if (wp === '' || planId === '') throw new BoardError('invalid_input', 'wp and planId are required')
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    if (title === '' || title.length > MAX_PR_TITLE) throw new BoardError('invalid_input', `title must be 1-${MAX_PR_TITLE} characters`)
    const body = typeof input.body === 'string' ? input.body : null
    if (body === null || Buffer.byteLength(body, 'utf8') > MAX_PR_BODY) {
      throw new BoardError('invalid_input', `body must be a string of at most ${MAX_PR_BODY} bytes`)
    }
    const draft = input.draft !== false
    const acknowledged = new Set(Array.isArray(input.acknowledgedWarnings)
      ? input.acknowledgedWarnings.filter((item) => typeof item === 'string')
      : [])

    this.prunePrPlans()
    const store = this._prPlans ?? (this._prPlans = new Map())
    const plan = store.get(planId)
    if (plan === undefined) throw new BoardError('conflict', 'the PR plan expired or was already used; check the plan again')
    if (plan.workspaceId !== project.workspaceId) throw new BoardError('conflict', 'the PR plan belongs to another workspace')
    if (plan.consumed === true) throw new BoardError('conflict', 'the PR plan was already used; check the plan again')
    if (plan.wp !== wp) throw new BoardError('conflict', 'the PR plan is for a different work package')

    const release = await this.lockWorktree(plan.worktreePath)
    try {
      const claimed = store.get(planId)
      if (claimed === undefined || claimed !== plan || claimed.consumed === true) {
        throw new BoardError('conflict', 'the PR plan was already used; check the plan again')
      }
      const facts = await this.collectPrFacts(project, wp, plan.baseName)
      const drift = []
      if (facts.blocked.length > 0) drift.push(...facts.blocked)
      if (facts.issue.number !== plan.issueNumber) drift.push({ code: 'state-changed', message: 'the issue number changed' })
      if (facts.sessionId !== plan.sessionId) drift.push({ code: 'state-changed', message: 'the bound Session changed' })
      if (facts.worktree.path !== plan.worktreePath) drift.push({ code: 'state-changed', message: 'the worktree changed' })
      if (facts.branch !== plan.branch) drift.push({ code: 'state-changed', message: 'the working branch changed' })
      if (facts.head.sha !== plan.headSha) drift.push({ code: 'state-changed', message: 'HEAD changed after the plan' })
      if (facts.base.name !== plan.baseName || facts.base.sha !== plan.baseSha) drift.push({ code: 'state-changed', message: 'the base branch changed after the plan' })
      if (facts.base.default !== plan.baseDefault) drift.push({ code: 'state-changed', message: 'the repository default branch changed after the plan' })
      const warningCodes = facts.warnings.map((item) => item.code).sort()
      if (JSON.stringify(warningCodes) !== JSON.stringify(plan.warnings)) {
        drift.push({ code: 'warnings-changed', message: 'the PR warnings changed; review them again' })
      }
      if (drift.length > 0) {
        throw new BoardError('conflict', 'the work package changed since the PR plan; review it again', {
          code: 'state-changed', issues: drift,
        })
      }

      const unacknowledged = warningCodes.filter((code) => !acknowledged.has(code))
      if (unacknowledged.length > 0) {
        throw new BoardError('invalid_input', 'PR warnings must be acknowledged', { codes: unacknowledged })
      }

      plan.consumed = true
      let pushed = false
      if (facts.push.needed) {
        try {
          await this._prHost.pushBranch(facts.worktree.path, facts.branch)
          pushed = true
        } catch (error) {
          throw new BoardError('unavailable', error instanceof Error ? error.message : String(error), { stage: 'push', pushed: false })
        }
      }

      let created
      try {
        created = await this._prHost.createPr({
          repo: facts.repo,
          branch: facts.branch,
          base: facts.base.name,
          title,
          body,
          draft,
        })
      } catch (error) {
        // A timeout or an "already exists" answer can still mean the PR was
        // created. Look once by head before reporting failure; a second plan
        // would find the same URL too, but this saves the user a round trip.
        let raced = null
        try {
          const found = await this._prHost.listPrsForHead(facts.repo, facts.branch)
          raced = found.find((item) => item.state === 'open') ?? null
        } catch { /* keep the original create error */ }
        if (raced === null) {
          throw new BoardError('unavailable', error instanceof Error ? error.message : String(error), { stage: 'create', pushed })
        }
        created = { number: raced.number, url: raced.url }
      }

      const warnings = []
      let revision
      try {
        const saved = await this.store.withBoard(project.path, this.meta(project), undefined, async (current) => {
          const next = setMilestonePr(current, plan.prKey, {
            number: created.number,
            url: created.url,
            createdAt: new Date().toISOString(),
          })
          return { board: next, value: next.revision }
        })
        revision = saved.value
      } catch (error) {
        warnings.push({ code: 'link-not-saved', message: error instanceof Error ? error.message : String(error) })
        revision = (await this.board(project)).revision
      }

      try {
        const session = this.sessions?.get?.(plan.sessionId)
        const forgeSession = this.ctx?.get?.('forgeSession')
        if (session !== undefined && forgeSession !== undefined && typeof forgeSession.track === 'function') {
          await Promise.resolve(forgeSession.track(session, created.url))
        }
      } catch (error) {
        warnings.push({ code: 'forge-track-failed', message: error instanceof Error ? error.message : String(error) })
      }

      this.ctx?.logger?.info?.(`task-board: created PR #${created.number} for ${facts.wp} at ${created.url}`)
      return {
        created: true,
        wp: facts.wp,
        pr: { number: created.number, url: created.url, isDraft: draft },
        sessionId: plan.sessionId,
        revision,
        warnings,
        pushed,
      }
    } finally {
      release()
    }
  }

  /**
   * Create the worktree for one work package. Only the worktree is written:
   * the current checkout is never switched, reset or cleaned. Without
   * `worktree: true` this returns the commands instead of touching git.
   * @param {Project} project
   * @param {{wp?: unknown, worktree?: unknown, mergeDesign?: unknown, base?: unknown}} input
   */
  /**
   * The committed directory of a Session, falling back to its header.
   * @param {string} sessionId
   */
  sessionDirectory(sessionId) {
    const session = this.sessions?.get?.(sessionId)
    if (session === undefined) return undefined
    try {
      const directory = this.workingDirectory?.get?.(session)
      if (typeof directory === 'string' && directory !== '') return directory
    } catch { /* fall through to the header */ }
    return typeof session.header?.cwd === 'string' ? session.header.cwd : undefined
  }

  /**
   * Move an existing Session to a directory through the Host operation that owns
   * it. Returns false when the deployment cannot resolve the Session's Agent.
   * @param {string} sessionId
   * @param {string} path
   */
  async moveSession(sessionId, path) {
    const controller = this.sessionController
    const workingDirectory = this.workingDirectory
    if (controller === undefined || typeof controller.resolveAgent !== 'function') return false
    if (workingDirectory === undefined || typeof workingDirectory.set !== 'function') return false
    try {
      const resolved = await controller.resolveAgent(sessionId)
      if (resolved?.agent === undefined) return false
      await workingDirectory.set(resolved.agent, path)
      return true
    } catch (error) {
      this.ctx?.logger?.warn?.(`task-board: could not move Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  /**
   * Working directory from the persisted projection only (no header fallback),
   * so a caller can tell "known from disk" apart from "assumed from the header".
   * @param {string} sessionId
   * @param {any} header
   * @returns {string | undefined}
   */
  projectedDirectory(sessionId, header) {
    if (header === undefined || this.projectionCache === undefined) return undefined
    try {
      const block = this.projectionCache.cachedSnapshot?.(header, ['workingDirectory'])
      const cwd = block?.values?.workingDirectory
      return typeof cwd === 'string' && cwd !== '' ? cwd : undefined
    } catch {
      return undefined
    }
  }

  /**
   * Sessions whose live or persisted working directory is inside one directory.
   * A known working directory (live handle or cached projection) is authoritative
   * — it is folded from the same `workspace-root/change` events the log holds —
   * so only a Session with neither needs its log read. That keeps a workspace
   * with hundreds of Sessions from decompressing every log for a download-sized
   * check.
   * @param {Project} project
   * @param {any} board
   * @param {string} dirPath absolute, real path
   * @returns {Promise<{inside: Array<{sessionId: string, header: any, cwd: string, bound: string | null, turns: number, blank: boolean, subagent: boolean}>, unknown: string[], partial: boolean, exceeded: boolean}>}
   */
  async sessionsInDirectory(project, board, dirPath, options = {}) {
    const headers = await this.sessionHeaders()
    const boundBy = new Map()
    for (const [key, binding] of Object.entries(board.milestoneSessions ?? {})) {
      if (typeof binding?.sessionId === 'string') boundBy.set(binding.sessionId, key)
    }
    const cache = new Map()
    const budget = options.budget ?? { used: 0, max: MAX_SESSION_LOGS }
    let exceeded = false
    const readLog = async (sessionId) => {
      if (cache.has(sessionId)) return cache.get(sessionId)
      if (budget.used >= budget.max) { exceeded = true; return null }
      budget.used += 1
      let facts = null
      try {
        const snapshot = await this.sessionQuery?.readSession?.(sessionId)
        const events = Array.isArray(snapshot?.events) ? snapshot.events : []
        let cwd
        let turns = 0
        for (const event of events) {
          if (event?.type === 'workspace-root/change' && typeof event?.data?.cwd === 'string') cwd = event.data.cwd
          else if (event?.type === 'turn/start') turns += 1
        }
        facts = { cwd, turns }
      } catch {
        facts = null
      }
      cache.set(sessionId, facts)
      return facts
    }
    const isInside = (cwd) => cwd === dirPath || cwd.startsWith(`${dirPath}${sep}`)
    const inside = []
    const unknown = []
    let partial = false
    for (const [sessionId, header] of headers) {
      const live = this.sessionDirectory(sessionId)
      const projected = this.projectedDirectory(sessionId, header)
      const cheap = live ?? projected
      // A known working directory is authoritative: the projection is folded
      // from the same `workspace-root/change` events the log carries. Only a
      // Session with no live handle and no cached projection needs its log,
      // which is what keeps a large workspace from decompressing every log.
      if (cheap !== undefined) {
        if (!isInside(cheap)) continue
        const facts = await readLog(sessionId)
        inside.push({
          sessionId, header, cwd: cheap, bound: boundBy.get(sessionId) ?? null,
          turns: facts?.turns ?? 0, blank: (facts?.turns ?? 0) === 0, subagent: header?.origin === 'subagent',
        })
        continue
      }
      const facts = await readLog(sessionId)
      const cwd = facts?.cwd ?? (typeof header?.cwd === 'string' ? header.cwd : undefined)
      if (cwd === undefined) {
        if (boundBy.has(sessionId)) unknown.push(sessionId)
        else partial = true
        continue
      }
      if (!isInside(cwd)) continue
      inside.push({
        sessionId, header, cwd, bound: boundBy.get(sessionId) ?? null,
        turns: facts?.turns ?? 0, blank: (facts?.turns ?? 0) === 0, subagent: header?.origin === 'subagent',
      })
    }
    return { inside, unknown, partial, exceeded }
  }

  /**
   * Session ids in one list whose Agent is currently running, when the
   * deployment exposes the Agent registry.
   * @param {string[]} sessionIds
   * @returns {string[]}
   */
  runningSessionIds(sessionIds) {
    const agents = this.ctx?.get?.('agents')
    if (agents === undefined || typeof agents.get !== 'function') return []
    return sessionIds.filter((id) => agents.get(id)?.status === 'running')
  }

  /**
   * Per-path mutex: reclaim and worktree creation for one path never interleave.
   * In-process only; one Host process serves a workspace.
   * @param {string} path
   * @returns {Promise<() => void>} release
   */
  async lockWorktree(path) {
    const locks = this._worktreeLocks ?? (this._worktreeLocks = new Map())
    const previous = locks.get(path) ?? Promise.resolve()
    let release
    const current = new Promise((resolveLock) => { release = resolveLock })
    const marker = previous.then(() => current)
    locks.set(path, marker)
    await previous
    return () => {
      release()
      if (locks.get(path) === marker) locks.delete(path)
    }
  }

  /**
   * Read-only reclaim plan for one work package: the worktree facts, the
   * Sessions that must be moved out of it, and every reason it cannot be
   * reclaimed. Never writes anything.
   * @param {Project} project
   * @param {{wp?: unknown, allowUnmerged?: unknown, removeBranch?: unknown}} input
   */
  async reclaimPlan(project, input = {}) {
    const board = await this.board(project)
    const { snapshot, issue } = findWorkPackage(board, typeof input.wp === 'string' ? input.wp.trim() : '')
    const slug = workPackageSlug(issue.wp)
    const spot = this.worktreePathFor(project, slug)
    const key = `${snapshot.repo}#${snapshot.number}:${issue.wp}`
    const allowUnmerged = input.allowUnmerged === true
    const removeBranch = input.removeBranch === true
    if (!existsSync(spot.path)) {
      return { wp: issue.wp, key, path: spot.path, relPath: spot.relPath, exists: false, plan: null, blocked: [] }
    }
    const stat0 = await lstat(spot.path)
    if (stat0.isSymbolicLink()) throw new BoardError('invalid_input', `${spot.relPath} is a symbolic link`)
    const root = this.worktreeRootFor(project)
    const realRoot = await realpath(root.abs)
    const realTarget = await realpath(spot.path)
    if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${sep}`)) {
      throw new BoardError('invalid_input', `${spot.relPath} is outside the worktree root`)
    }

    const info = await inspectWorktree({ repoPath: project.path, worktreePath: realTarget })
    const measured = await measureDirectory(realTarget)
    const found = await this.sessionsInDirectory(project, board, realTarget)
    const blocked = []
    if (info.registered !== true) blocked.push({ code: 'not-registered', message: `${spot.relPath} is not a registered worktree` })
    if (info.statusOk !== true) blocked.push({ code: 'unreadable', message: `cannot read the status of ${spot.relPath}` })
    else if (info.clean !== true) blocked.push({ code: 'dirty', message: `${info.dirtyCount} uncommitted change(s)`, details: info.dirtySample })
    if (info.base.sha === null) blocked.push({ code: 'no-base', message: `cannot resolve ${info.base.ref}` })
    else if (info.merged !== true && !allowUnmerged) blocked.push({ code: 'unmerged', message: `${info.ahead} unmerged commit(s)`, details: info.unmergedSample })
    if (found.unknown.length > 0) blocked.push({ code: 'session-unknown', message: 'a bound Session has no determinable working directory', details: found.unknown })
    const running = this.runningSessionIds(found.inside.map((item) => item.sessionId))
    if (running.length > 0) blocked.push({ code: 'session-running', message: 'a Session in this worktree is running', details: running })
    const movable = found.inside.filter((item) => item.subagent !== true)
    if (movable.length > 0 && (typeof this.sessionController?.resolveAgent !== 'function' || typeof this.workingDirectory?.set !== 'function')) {
      blocked.push({ code: 'no-migration', message: 'this deployment cannot move a Session out of a worktree' })
    }
    if (found.exceeded) blocked.push({ code: 'too-many-sessions', message: `more than ${MAX_SESSION_LOGS} Session logs to inspect` })

    const boundId = board.milestoneSessions[key]?.sessionId
    const boundBlank = typeof boundId === 'string' && found.inside.some((item) => item.sessionId === boundId && item.blank)
    const sessions = found.inside.map((item) => ({
      sessionId: item.sessionId,
      bound: item.bound,
      turns: item.turns,
      action: item.subagent ? 'leave' : item.blank ? 'move-detach' : 'move',
    }))
    return {
      wp: issue.wp,
      key,
      path: realTarget,
      relPath: spot.relPath,
      exists: true,
      bytes: measured.bytes,
      bytesComplete: measured.complete,
      plan: {
        worktree: info,
        sessions,
        binding: boundBlank ? 'clear' : 'keep',
        branch: removeBranch && info.merged === true && info.head.branch !== null ? 'delete' : 'keep',
      },
      blocked,
      partial: found.partial,
    }
  }

  /**
   * Detach one Session from its Workspace and forget every bookkeeping set the
   * board keeps for it. Used after the worktree it worked in is gone.
   * @param {Project} project
   * @param {string} sessionId
   */
  async detachFromWorkspace(project, sessionId) {
    const workspace = this.workspaceRegistry?.get?.(project.workspaceId)
    if (workspace === undefined || typeof workspace.detachSession !== 'function') return false
    try {
      await workspace.detachSession(sessionId)
    } catch (error) {
      this.ctx?.logger?.warn?.(`task-board: could not detach Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
    this._reservedSessions.delete(sessionId)
    this._openSessions.delete(sessionId)
    return true
  }

  /**
   * Resolve and validate the worktree of one work package for a storage action.
   * Shared by `milestoneClean` and `milestoneDrop`; never touches Sessions.
   * @param {Project} project
   * @param {unknown} wp
   * @returns {Promise<{issue: any, key: string, spot: {path: string, relPath: string}, target: string | null}>}
   */
  async worktreeTarget(project, wp) {
    const board = await this.board(project)
    const { snapshot, issue } = findWorkPackage(board, typeof wp === 'string' ? wp.trim() : '')
    const spot = this.worktreePathFor(project, workPackageSlug(issue.wp))
    const key = `${snapshot.repo}#${snapshot.number}:${issue.wp}`
    if (!existsSync(spot.path)) return { issue, key, spot, target: null }
    const stat0 = await lstat(spot.path)
    if (stat0.isSymbolicLink()) throw new BoardError('invalid_input', `${spot.relPath} is a symbolic link`)
    const root = this.worktreeRootFor(project)
    const realRoot = await realpath(root.abs)
    const realTarget = await realpath(spot.path)
    if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${sep}`)) {
      throw new BoardError('invalid_input', `${spot.relPath} is outside the worktree root`)
    }
    return { issue, key, spot, target: realTarget }
  }

  /**
   * Storage action A: delete ignored and untracked files inside one worktree
   * (`git clean -xdf`). The checkout, the branch, the Sessions and the binding
   * are all untouched, so nothing has to be migrated. Refuses a dirty tree.
   * @param {Project} project
   * @param {{wp?: unknown, dryRun?: unknown}} input
   */
  async milestoneClean(project, input = {}) {
    const { issue, key, spot, target } = await this.worktreeTarget(project, input.wp)
    const base = { wp: issue.wp, key, path: spot.path, relPath: spot.relPath, exists: target !== null }
    if (target === null) return { ...base, cleaned: false, blocked: [] }
    const info = await inspectWorktree({ repoPath: project.path, worktreePath: target })
    const blocked = []
    if (info.registered !== true) blocked.push({ code: 'not-registered', message: `${spot.relPath} is not a registered worktree` })
    if (info.statusOk !== true) blocked.push({ code: 'unreadable', message: `cannot read the status of ${spot.relPath}` })
    else if (info.clean !== true) blocked.push({ code: 'dirty', message: `${info.dirtyCount} uncommitted change(s)`, details: info.dirtySample })
    const measured = await measureCleanable({ worktreePath: target })
    const plan = { ...base, worktree: info, ignoredFiles: info.ignoredFiles, bytes: measured.bytes, bytesComplete: measured.complete, blocked }
    if (blocked.length > 0 || input.dryRun === true) return { ...plan, executed: false }
    const release = await this.lockWorktree(target)
    try {
      const before = await measureDirectory(target)
      const result = await cleanWorktree({ repoPath: project.path, worktreePath: target })
      const after = await measureDirectory(target)
      const freedBytes = before.complete === true && after.complete === true ? Math.max(0, before.bytes - after.bytes) : null
      this.ctx?.logger?.info?.(`task-board: cleaned ${spot.relPath} (${result.ignoredFiles ?? '?'} ignored entries, ${freedBytes ?? '?'} bytes)`)
      return { ...plan, executed: true, cleaned: true, freedBytes }
    } finally {
      release()
    }
  }

  /**
   * Storage action B: delete the worktree directory itself, **without migrating
   * any Session**. The branch, the board binding and every Session log are left
   * alone; Sessions whose working directory was there will point at a path that
   * no longer exists. Refuses a dirty tree and never uses `--force`.
   * @param {Project} project
   * @param {{wp?: unknown, dryRun?: unknown, expectedPath?: unknown}} input
   */
  async milestoneDrop(project, input = {}) {
    const { issue, key, spot, target } = await this.worktreeTarget(project, input.wp)
    const base = { wp: issue.wp, key, path: spot.path, relPath: spot.relPath, exists: target !== null }
    if (target === null) return { ...base, removed: false, blocked: [] }
    const info = await inspectWorktree({ repoPath: project.path, worktreePath: target })
    const blocked = []
    if (info.registered !== true) blocked.push({ code: 'not-registered', message: `${spot.relPath} is not a registered worktree` })
    if (info.statusOk !== true) blocked.push({ code: 'unreadable', message: `cannot read the status of ${spot.relPath}` })
    else if (info.clean !== true) blocked.push({ code: 'dirty', message: `${info.dirtyCount} uncommitted change(s)`, details: info.dirtySample })
    const measured = await measureDirectory(target)
    const plan = { ...base, worktree: info, ignoredFiles: info.ignoredFiles, bytes: measured.bytes, bytesComplete: measured.complete, blocked }
    if (blocked.length > 0 || input.dryRun === true) return { ...plan, executed: false }
    const expected = typeof input.expectedPath === 'string' ? input.expectedPath : ''
    if (expected !== '' && expected !== target) {
      throw new BoardError('invalid_input', 'the worktree changed since the plan; reopen the dialog')
    }
    const release = await this.lockWorktree(target)
    try {
      await removeWorktree({ repoPath: project.path, worktreePath: target })
      try { await pruneWorktrees({ repoPath: project.path }) } catch { /* metadata only */ }
      const freedBytes = measured.complete === true ? measured.bytes : null
      this.ctx?.logger?.info?.(`task-board: dropped worktree ${spot.relPath} (${freedBytes ?? '?'} bytes) without migrating Sessions`)
      return { ...plan, executed: true, removed: true, sessionsUntouched: true, bindingKept: true, freedBytes }
    } finally {
      release()
    }
  }

  /** Drop expired plans and keep the in-memory plan store bounded. */
  pruneBatchPlans() {
    const store = this._batchPlans ?? (this._batchPlans = new Map())
    const now = Date.now()
    for (const [id, plan] of store) {
      if (now - plan.createdAt > BATCH_PLAN_TTL_MS) store.delete(id)
    }
    while (store.size > BATCH_MAX_PLANS) {
      let oldest
      for (const [id, plan] of store) if (oldest === undefined || plan.createdAt < oldest.createdAt) oldest = { id, createdAt: plan.createdAt }
      if (oldest === undefined) break
      store.delete(oldest.id)
    }
  }

  /**
   * Batch step 1 (read-only): plan a storage action for several work packages.
   * Every item keeps its own guards; nothing is written and no Session is moved.
   * @param {Project} project
   * @param {{op?: unknown, wps?: unknown}} input
   */
  async worktreeBatchPlan(project, input = {}) {
    const op = input.op === 'drop' ? 'drop' : input.op === 'clean' ? 'clean' : input.op === 'reclaim' ? 'reclaim' : null
    if (op === null) throw new BoardError('invalid_input', 'op must be clean, drop or reclaim')
    const wps = Array.isArray(input.wps)
      ? input.wps.map((value) => (typeof value === 'string' ? value.trim() : '')).filter((value) => value !== '')
      : []
    if (wps.length === 0) throw new BoardError('invalid_input', 'wps must contain at least one work package')
    if (wps.length > BATCH_MAX_ITEMS) throw new BoardError('invalid_input', `a batch is limited to ${BATCH_MAX_ITEMS} work packages`)
    if (new Set(wps).size !== wps.length) throw new BoardError('invalid_input', 'wps contains duplicates')

    const board = await this.board(project)
    const budget = { used: 0, max: BATCH_LOG_BUDGET }
    const items = []
    for (const wp of [...wps].sort()) {
      let target
      try {
        target = await this.worktreeTarget(project, wp)
      } catch (error) {
        if (error instanceof BoardError && error.code === 'not_found') {
          throw new BoardError('invalid_input', `work package ${wp} is no longer linked; refresh and select again`)
        }
        throw error
      }
      const { issue, key, spot } = target
      const base = { wp: issue.wp, milestoneKey: key, path: spot.path, relPath: spot.relPath, exists: target.target !== null }
      if (target.target === null) {
        items.push({ ...base, eligible: false, blocked: [{ code: 'absent', message: 'the worktree does not exist' }], ignoredFiles: null, merged: null, ahead: null, identity: null, sessionsAtRisk: null })
        continue
      }
      const info = await inspectWorktree({ repoPath: project.path, worktreePath: target.target })
      const blocked = []
      if (info.registered !== true) blocked.push({ code: 'not-registered', message: `${spot.relPath} is not a registered worktree` })
      if (info.statusOk !== true) blocked.push({ code: 'unreadable', message: `cannot read the status of ${spot.relPath}` })
      else if (info.clean !== true) blocked.push({ code: 'dirty', message: `${info.dirtyCount} uncommitted change(s)`, details: info.dirtySample })
      let sessionsAtRisk = null
      if (op === 'drop') {
        const found = await this.sessionsInDirectory(project, board, target.target, { budget })
        sessionsAtRisk = found.exceeded ? null : found.inside.length
      }
      if (op === 'reclaim') {
        // Reclaim has its own richer plan (Sessions to move, binding, branch);
        // reuse it so the batch cannot drift from the single-item behaviour.
        const single = await this.reclaimPlan(project, { wp: issue.wp, allowUnmerged: input.allowUnmerged === true })
        const existing = new Set(blocked.map((item) => item.code))
        for (const reason of single.blocked) if (!existing.has(reason.code)) blocked.push(reason)
        sessionsAtRisk = (single.plan?.sessions ?? []).filter((item) => item.action !== 'leave').length
      }
      const measured = op === 'clean' ? await measureCleanable({ worktreePath: target.target }) : await measureDirectory(target.target)
      items.push({
        ...base,
        path: target.target,
        eligible: blocked.length === 0,
        blocked,
        ignoredFiles: info.ignoredFiles,
        bytes: measured.bytes,
        bytesComplete: measured.complete,
        merged: info.merged,
        ahead: info.ahead,
        // Inode alone is not enough: a recreated directory can reuse it.
        identity: {
          inode: await pathIdentity(target.target),
          head: info.head.sha,
          branch: info.head.branch,
          toplevel: info.toplevel,
        },
        sessionsAtRisk,
      })
    }
    const planId = `b_${randomUUID().replace(/-/g, '')}`
    this.pruneBatchPlans()
    this._batchPlans.set(planId, { planId, workspaceId: project.workspaceId, op, allowUnmerged: input.allowUnmerged === true, createdAt: Date.now(), consumed: false, items })
    return {
      ok: true,
      planId,
      op,
      items,
      summary: {
        total: items.length,
        eligible: items.filter((item) => item.eligible).length,
        blocked: items.filter((item) => item.eligible !== true).length,
        ignoredFiles: items.reduce((sum, item) => sum + (item.ignoredFiles ?? 0), 0),
        bytes: items.reduce((sum, item) => sum + (item.bytes ?? 0), 0),
      },
    }
  }

  /**
   * Batch step 2: execute a stored plan. Identity is verified for every item
   * first; any drift aborts the whole batch before the first write. Items whose
   * eligibility changed are skipped, not fatal.
   * @param {Project} project
   * @param {{planId?: unknown, stopOnError?: unknown, acknowledgeSessions?: unknown}} input
   */
  async worktreeBatchRun(project, input = {}) {
    const planId = typeof input.planId === 'string' ? input.planId : ''
    if (planId === '') throw new BoardError('invalid_input', 'planId is required')
    this.pruneBatchPlans()
    const plan = this._batchPlans.get(planId)
    if (plan === undefined) throw new BoardError('conflict', 'the batch plan expired or was already used; plan again')
    if (plan.workspaceId !== project.workspaceId) throw new BoardError('conflict', 'the batch plan belongs to another workspace')
    if (plan.consumed === true) throw new BoardError('conflict', 'the batch plan was already used; plan again')
    if (plan.op === 'drop' && input.acknowledgeSessions !== true) {
      throw new BoardError('invalid_input', 'dropping worktrees needs acknowledgeSessions')
    }
    if (this._batchRunning === true) throw new BoardError('conflict', 'another batch is already running')
    this._batchRunning = true
    try {
      // Identity first: the batch must never delete a replacement directory.
      const drift = []
      for (const item of plan.items) {
        if (item.exists !== true) continue
        const current = await pathIdentity(item.path)
        if (current === null) {
          drift.push({ wp: item.wp, reason: 'missing' })
          continue
        }
        if (current !== item.identity.inode) {
          drift.push({ wp: item.wp, reason: 'replaced' })
          continue
        }
        // A recreated directory can reuse an inode; the checkout must still be
        // the same commit on the same branch.
        const now = await inspectWorktree({ repoPath: project.path, worktreePath: item.path })
        if (now.statusOk !== true || now.toplevel !== item.identity.toplevel
          || now.head.sha !== item.identity.head || now.head.branch !== item.identity.branch) {
          drift.push({ wp: item.wp, reason: 'replaced' })
        }
      }
      if (drift.length > 0) {
        throw new BoardError('conflict', 'the worktrees changed since the plan; nothing was done', { issues: drift })
      }
      plan.consumed = true
      const stopOnError = input.stopOnError === true
      const results = []
      let aborted = false
      for (const item of plan.items) {
        if (aborted) { results.push({ wp: item.wp, status: 'skipped', reason: 'aborted' }); continue }
        if (item.eligible !== true) { results.push({ wp: item.wp, status: 'skipped', blocked: item.blocked }); continue }
        try {
          if (plan.op === 'clean') {
            const result = await this.milestoneClean(project, { wp: item.wp })
            if (result.executed !== true) {
              results.push({ wp: item.wp, status: 'skipped', blocked: result.blocked })
            } else {
              results.push({ wp: item.wp, status: (result.ignoredFiles ?? 0) === 0 ? 'noop' : 'done', ignoredFiles: result.ignoredFiles ?? null, freedBytes: result.freedBytes ?? null })
            }
          } else if (plan.op === 'drop') {
            const result = await this.milestoneDrop(project, { wp: item.wp, expectedPath: item.path })
            if (result.executed === true) results.push({ wp: item.wp, status: 'done', freedBytes: result.freedBytes ?? null })
            else if (result.exists === false) results.push({ wp: item.wp, status: 'already-absent' })
            else results.push({ wp: item.wp, status: 'skipped', blocked: result.blocked })
          } else {
            const result = await this.milestoneReclaim(project, { wp: item.wp, expectedPath: item.path, allowUnmerged: plan.allowUnmerged === true })
            if (result.executed === true) results.push({ wp: item.wp, status: 'done', moved: result.result?.moved?.length ?? 0, freedBytes: result.result?.freedBytes ?? null })
            else if (result.exists === false) results.push({ wp: item.wp, status: 'already-absent' })
            else if ((result.result?.failed ?? []).length > 0) results.push({ wp: item.wp, status: 'failed', error: `could not migrate: ${result.result.failed.join(', ')}` })
            else results.push({ wp: item.wp, status: 'skipped', blocked: result.blocked })
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          results.push({ wp: item.wp, status: 'failed', error: message })
          if (stopOnError === true || (error instanceof BoardError && error.code === 'unavailable')) aborted = true
        }
      }
      const summary = {
        done: results.filter((item) => item.status === 'done').length,
        noop: results.filter((item) => item.status === 'noop').length,
        skipped: results.filter((item) => item.status === 'skipped').length,
        failed: results.filter((item) => item.status === 'failed').length,
        alreadyAbsent: results.filter((item) => item.status === 'already-absent').length,
        freedBytes: results.reduce((sum, item) => sum + (typeof item.freedBytes === 'number' ? item.freedBytes : 0), 0),
      }
      this.ctx?.logger?.info?.(`task-board: batch run ${planId} op=${plan.op} done=${summary.done} skipped=${summary.skipped} failed=${summary.failed}`)
      return { ok: true, executed: true, op: plan.op, planId, results, summary }
    } finally {
      this._batchRunning = false
    }
  }

  /**
   * Explicit reclaim: migrate the Sessions out, remove the worktree, then clean
   * the blank binding. The removal is the only irreversible step and it runs
   * after every Session has left the directory.
   * @param {Project} project
   * @param {{wp?: unknown, dryRun?: unknown, allowUnmerged?: unknown, removeBranch?: unknown, expectedPath?: unknown}} input
   */
  async milestoneReclaim(project, input = {}) {
    const plan = await this.reclaimPlan(project, input)
    if (plan.exists !== true || plan.blocked.length > 0 || input.dryRun === true) {
      return { ...plan, executed: false, result: null }
    }
    const expected = typeof input.expectedPath === 'string' ? input.expectedPath : ''
    if (expected !== '' && expected !== plan.path) {
      throw new BoardError('invalid_input', 'the worktree changed since the plan; reopen the dialog')
    }
    const release = await this.lockWorktree(plan.path)
    try {
      const fresh = await inspectWorktree({ repoPath: project.path, worktreePath: plan.path })
      if (fresh.registered !== true) {
        return { ...plan, executed: false, blocked: [{ code: 'not-registered', message: 'the worktree is no longer registered' }] }
      }
      if (fresh.clean !== true) {
        return { ...plan, executed: false, blocked: [{ code: 'dirty', message: `${fresh.dirtyCount} uncommitted change(s) appeared`, details: fresh.dirtySample }] }
      }
      const moved = []
      const failed = []
      for (const item of plan.plan.sessions) {
        if (item.action === 'leave') continue
        if (await this.moveSession(item.sessionId, project.path)) {
          this._openSessions.delete(item.sessionId)
          moved.push(item.sessionId)
        } else {
          failed.push(item.sessionId)
        }
      }
      if (failed.length > 0) {
        return { ...plan, executed: false, result: { moved, failed } }
      }
      const beforeRemove = await measureDirectory(plan.path)
      await removeWorktree({ repoPath: project.path, worktreePath: plan.path })
      const detached = []
      for (const item of plan.plan.sessions) {
        if (item.action !== 'move-detach') continue
        if (await this.detachFromWorkspace(project, item.sessionId)) detached.push(item.sessionId)
      }
      let bindingCleared = false
      if (plan.plan.binding === 'clear') {
        await this.store.withBoard(project.path, this.meta(project), undefined, async (board) => ({
          board: clearMilestoneSession(board, plan.key),
          value: null,
        }))
        bindingCleared = true
      }
      const notes = []
      let branchRemoved = false
      if (plan.plan.branch === 'delete' && fresh.head.branch !== null) {
        try {
          await deleteMergedBranch({ repoPath: project.path, branch: fresh.head.branch })
          branchRemoved = true
        } catch (error) {
          notes.push(`branch ${fresh.head.branch} kept: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      try { await pruneWorktrees({ repoPath: project.path }) } catch { /* metadata only */ }
      this.ctx?.logger?.info?.(`task-board: reclaimed worktree ${plan.relPath} (branch ${branchRemoved ? 'deleted' : 'kept'}, moved ${moved.length}, detached ${detached.length})`)
      return {
        ...plan,
        executed: true,
        result: { worktreeRemoved: !existsSync(plan.path), moved, detached, bindingCleared, branchRemoved, notes, freedBytes: beforeRemove.complete === true ? beforeRemove.bytes : null },
      }
    } finally {
      release()
    }
  }

  /**
   * Current working directory of a Session from the live handle, the persisted
   * workingDirectory projection, or the session header. Used to find blank
   * milestone Sessions still sitting in a worktree after a restart.
   * @param {string} sessionId
   * @param {any} [header]
   * @returns {string | undefined}
   */
  sessionCwdFor(sessionId, header) {
    const direct = this.sessionDirectory(sessionId)
    if (typeof direct === 'string' && direct !== '') return direct
    if (header !== undefined && this.projectionCache !== undefined) {
      try {
        const block = this.projectionCache.cachedSnapshot?.(header, ['workingDirectory'])
        const directory = block?.values?.workingDirectory
        if (typeof directory === 'string' && directory !== '') return directory
      } catch { /* fall through to the header */ }
    }
    return typeof header?.cwd === 'string' && header.cwd !== '' ? header.cwd : undefined
  }

  /**
   * Header of one Session, live or only persisted. The startup header cache is
   * refreshed on a miss so a Session created after it was built still resolves.
   * @param {string} sessionId
   * @returns {Promise<any | undefined>}
   */
  async sessionHeaderFor(sessionId) {
    const cached = (await this.sessionHeaders()).get(sessionId)
    if (cached !== undefined) return cached
    const query = this.sessionQuery
    if (query === undefined || typeof query.listSessions !== 'function') return undefined
    try {
      const records = await query.listSessions()
      const fresh = records.find((record) => record?.header?.id === sessionId)
      if (fresh === undefined) return undefined
      this._sessionHeaders = new Map(records.map((record) => [record.header.id, record.header]))
      return fresh.header
    } catch {
      return undefined
    }
  }

  /**
   * Whether a Session exists, whether or not its Agent is loaded. A restart
   * leaves every stored Session "cold", and treating that as "gone" is what
   * made 开工 create a second Session and rewrite the binding.
   * @param {string} sessionId
   * @returns {Promise<boolean>}
   */
  async sessionExists(sessionId) {
    if (this.sessions?.get?.(sessionId) !== undefined) return true
    return (await this.sessionHeaderFor(sessionId)) !== undefined
  }

  /**
   * Reuse the Session bound to one work package: same directory when it already
   * works there, moved there when it does not, and never abandoned while it has
   * turns (a move that fails keeps the history rather than starting over).
   * @param {string} sessionId
   * @param {string} wanted
   * @returns {Promise<{reused: boolean, moved?: boolean, warning?: string}>}
   */
  async reuseBoundSession(sessionId, wanted) {
    const header = await this.sessionHeaderFor(sessionId)
    if (header === undefined && this.sessions?.get?.(sessionId) === undefined) return { reused: false }
    const current = this.sessionDirectory(sessionId) ?? this.sessionCwdFor(sessionId, header)
    if (current === wanted) return { reused: true }
    if (await this.moveSession(sessionId, wanted)) return { reused: true, moved: true }
    const blank = await this.sessionBlank(sessionId, header)
    if (blank === false) {
      return { reused: true, warning: `session: could not move to ${wanted}; it opens where it already is` }
    }
    return { reused: false }
  }

  /**
   * The title the board gave a Session, from the projection when the cache has
   * it and from the log otherwise.
   * @param {string} sessionId
   * @param {any} [header]
   * @returns {Promise<string | undefined>}
   */
  async sessionTitleOf(sessionId, header) {
    if (header !== undefined && this.projectionCache !== undefined) {
      try {
        const block = this.projectionCache.cachedSnapshot?.(header, ['title'])
        const projected = block?.values?.title
        if (typeof projected === 'string' && projected !== '') return projected
      } catch { /* fall through to the log */ }
    }
    try {
      const snapshot = await this.sessionQuery?.readSession?.(sessionId)
      const event = (snapshot?.events ?? []).find((item) => item?.type === 'session/title')
      const title = event?.data?.title
      if (typeof title === 'string' && title !== '') return title
    } catch { /* unknown */ }
    return undefined
  }

  /**
   * Detach blank Work-package Sessions no binding owns. DSH's New Session reuses
   * the first blank Workspace member, and every board Session's header cwd is
   * the Workspace root, so a leftover blank WP Session is what a user's "new
   * conversation" silently becomes — carrying that work package's brief draft.
   * Only stale, unbound, blank Session are touched: one the panel just opened is
   * never ripped away (see docs/SESSION-LIFECYCLE.md).
   * @param {Project} project
   * @param {any} board
   * @param {Map<string, any>} headers
   */
  async detachStaleOrphanSessions(project, board, headers) {
    const workspace = this.workspaceRegistry?.get?.(project.workspaceId)
    if (workspace === undefined || typeof workspace.detachSession !== 'function') return
    const owned = new Set()
    for (const binding of Object.values(board.milestoneSessions ?? {})) {
      if (typeof binding?.sessionId === 'string') owned.add(binding.sessionId)
    }
    // Task Sessions have their own reconcile; this cleanup is only about
    // milestone leftovers.
    for (const task of board.tasks ?? []) {
      if (typeof task?.session?.id === 'string') owned.add(task.session.id)
    }
    const now = Date.now()
    for (const sessionId of [...(workspace.sessionIds ?? [])]) {
      if (owned.has(sessionId) || this._openSessions.has(sessionId)) continue
      const header = headers.get(sessionId)
      if (header === undefined) continue
      const createdAt = typeof header.createdAt === 'number' ? header.createdAt : 0
      if (now - createdAt < STALE_SESSION_MS) continue
      const blank = await this.sessionBlank(sessionId, header)
      if (blank !== true) continue
      const title = await this.sessionTitleOf(sessionId, header)
      if (typeof title !== 'string' || !WORK_PACKAGE_TITLE.test(title)) continue
      try {
        await workspace.detachSession(sessionId)
        this.ctx?.logger?.info?.(`task-board: detached blank Work-package Session ${sessionId} (${title}); no binding owns it`)
      } catch (error) {
        this.ctx?.logger?.warn?.(`task-board: could not detach orphan Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * Resolve the worktree location for one package. The root is configurable but
   * must stay inside the workspace, so a Session created there keeps its
   * Workspace mapping and the path stays git-ignored by the repo's `.dsh/` rule.
   * @param {Project} project
   * @param {string} slug
   */
  worktreePathFor(project, slug) {
    const configured = this._config?.worktreeRoot
    const raw = typeof configured === 'string' && configured.trim() !== '' ? configured.trim() : '.dsh/worktrees'
    const root = raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
    if (root === '' || root.startsWith('/') || root.split('/').includes('..')) {
      throw new BoardError('invalid_input', 'worktreeRoot must be a relative path inside the workspace without ..')
    }
    const base = resolve(project.path, root)
    if (base !== project.path && !base.startsWith(project.path + sep)) {
      throw new BoardError('invalid_input', 'worktreeRoot must stay inside the workspace')
    }
    return { path: join(base, slug), relPath: `${root}/${slug}` }
  }

  /**
   * Worktree state for a row; an invalid configuration degrades to "absent"
   * instead of failing the whole board.
   * @param {Project} project @param {string} wp
   */
  safeWorktreeState(project, wp) {
    try {
      return this.worktreeStateFor(project, workPackageSlug(wp))
    } catch (error) {
      return { path: '', relPath: '', exists: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * The configured worktree root for a project, without a package slug.
   * @param {Project} project
   */
  worktreeRootFor(project) {
    const probe = this.worktreePathFor(project, 'x')
    return { abs: probe.path.slice(0, -2), rel: probe.relPath.slice(0, -2) }
  }

  /**
   * Where a Session works, when it works inside a worktree of its Workspace.
   * @param {string} sessionId
   * @param {Project} project
   */
  sessionWorktree(sessionId, project) {
    const directory = this.sessionDirectory(sessionId)
    if (typeof directory !== 'string' || directory === '') return null
    if (project === undefined || project === null) return null
    let root
    try {
      root = this.worktreeRootFor(project)
    } catch {
      return null
    }
    const prefix = root.abs + sep
    if (!directory.startsWith(prefix)) return null
    const rest = directory.slice(prefix.length).split(sep).join('/')
    return { path: directory, relPath: `${root.rel}/${rest}` }
  }

  /** @param {Project} project @param {string} slug */
  worktreeStateFor(project, slug) {
    const spot = this.worktreePathFor(project, slug)
    return { path: spot.path, relPath: spot.relPath, exists: existsSync(spot.path) }
  }

  /**
   * Read-only: should the design branch be merged in because the design is not
   * present at the base? Returns the merge ref or undefined.
   * @param {Project} project
   * @param {{design?: string, designRef?: string}} issue
   * @param {string} base
   */
  async designMergeRefFor(project, issue, base) {
    const target = designMergeTarget(issue.designRef)
    if (target === '' || target === base) return undefined
    if (typeof issue.design !== 'string' || issue.design === '') return undefined
    try {
      // The question is about the BASE: a design that is already there needs no
      // merge. Asking the design ref instead always answers "present".
      const probe = await checkDesignRefs({ cwd: project.path, groups: [{ ref: base, designs: [issue.design] }] })
      const group = probe.refs[base]
      const presentAtBase = group !== undefined && typeof group.error !== 'string' && group.files?.[issue.design]?.exists === true
      return presentAtBase ? undefined : target
    } catch {
      return target
    }
  }

  /**
   * Create the worktree for one work package without opening a Session.
   * @param {Project} project
   * @param {{wp?: unknown, worktree?: unknown, mergeDesign?: unknown, base?: unknown}} input
   */
  async milestoneClaim(project, input = {}) {
    const board = await this.board(project)
    const { issue, row } = findWorkPackage(board, typeof input.wp === 'string' ? input.wp.trim() : '')
    if (issue.state === 'closed') {
      throw new BoardError('invalid_input', '该工作包已关闭，不能创建工作区；请查看已绑定会话或重新打开 issue。')
    }
    const slug = workPackageSlug(issue.wp)
    const branch = `wp/${slug}`
    const base = typeof input.base === 'string' && input.base !== '' ? input.base : 'origin/main'
    const spot = this.worktreePathFor(project, slug)
    const mergeRef = input.mergeDesign === true ? designMergeTarget(issue.designRef) : await this.designMergeRefFor(project, issue, base)
    if (input.worktree !== true) {
      return {
        automated: false,
        branch,
        path: spot.path,
        relPath: spot.relPath,
        commands: claimPlan({ ...row, designRef: issue.designRef }, { mergeDesign: input.mergeDesign === true }).commands,
      }
    }
    const releaseClaim = await this.lockWorktree(spot.path)
    let result
    try {
      result = await createWorktree({ repoPath: project.path, worktreePath: spot.path, branch, base, mergeRef })
    } finally { releaseClaim() }
    return { automated: true, wp: issue.wp, relPath: spot.relPath, ...result }
  }

  /**
   * One-click start: worktree (if needed) -> Session -> brief that knows the
   * worktree state. The design branch is merged automatically, and only when the
   * design is not already present at the base.
   * @param {Project} project
   * @param {{wp?: unknown, worktree?: unknown, base?: unknown}} input
   */
  async milestoneStart(project, input = {}) {
    const board = await this.board(project)
    const { snapshot, issue, row } = findWorkPackage(board, typeof input.wp === 'string' ? input.wp.trim() : '')
    if (issue.state === 'closed') {
      throw new BoardError('invalid_input', '该工作包已关闭，不能开工；请查看已绑定会话或重新打开 issue。')
    }
    const slug = workPackageSlug(issue.wp)
    const branch = `wp/${slug}`
    const base = typeof input.base === 'string' && input.base !== '' ? input.base : 'origin/main'
    const spot = this.worktreePathFor(project, slug)
    const warnings = []

    const mergeRef = await this.designMergeRefFor(project, issue, base)

    const worktree = { path: spot.path, relPath: spot.relPath, exists: existsSync(spot.path), created: false }
    if (input.worktree !== false && worktree.exists !== true) {
      try {
        const releaseStart = await this.lockWorktree(spot.path)
        let created
        try {
          created = await createWorktree({ repoPath: project.path, worktreePath: spot.path, branch, base, mergeRef })
        } finally { releaseStart() }
        worktree.created = created.created === true
        worktree.exists = worktree.created || existsSync(spot.path)
        if (created.created !== true && typeof created.reason === 'string') {
          worktree.reason = created.reason
          worktree.error = created.reason
          warnings.push(`worktree: ${created.reason}`)
        }
      } catch (error) {
        worktree.exists = existsSync(spot.path)
        worktree.error = error instanceof Error ? error.message : String(error)
        warnings.push(`worktree: ${worktree.error}`)
      }
    }
    if (mergeRef !== undefined) worktree.merged = mergeRef
    if (typeof issue.design === 'string' && issue.design !== '' && (issue.designRef ?? '') === '') {
      warnings.push('design-ref-unknown')
    }

    const sessionCwd = worktree.exists === true ? worktree.path : project.path
    const key = `${snapshot.repo}#${snapshot.number}:${issue.wp}`
    const bound = board.milestoneSessions[key]?.sessionId
    let sessionId
    let sessionMoved = false
    if (typeof bound === 'string') {
      const reuse = await this.reuseBoundSession(bound, sessionCwd)
      if (reuse.reused === true) {
        sessionId = bound
        sessionMoved = reuse.moved === true
        if (typeof reuse.warning === 'string') warnings.push(reuse.warning)
      }
    }
    const sessionReused = sessionId !== undefined
    if (sessionReused) {
      const member = await this.ensureMilestoneMember(project, sessionId)
      if (member.member !== true) warnings.push('session: could not attach the reused Session to the Workspace; the composer stays locked until the next open')
    }
    if (sessionId === undefined) {
      const created = await this.provisionMilestoneSession(project, { wp: issue.wp, title: issue.title, cwd: sessionCwd })
      if (typeof created.error === 'string') throw new BoardError('unavailable', created.error)
      if (typeof created.warning === 'string' && created.warning !== '') warnings.push(created.warning)
      sessionId = created.sessionId
      await this.store.withBoard(project.path, this.meta(project), undefined, async (current) => {
        const next = setMilestoneSession(current, key, sessionId)
        return { board: next, value: sessionId }
      })
    }

    const brief = workBrief(
      { ...row, milestone: `${snapshot.repo}#${snapshot.number}`, write: issue.write, dod: issue.dod },
      { worktree: input.worktree !== false, mergeDesign: mergeRef !== undefined, worktreeState: worktree },
    )
    return {
      wp: issue.wp,
      milestone: `${snapshot.repo}#${snapshot.number}`,
      branch,
      sessionId,
      sessionReused,
      sessionMoved,
      sessionCwd,
      worktree,
      mergeRef: mergeRef ?? '',
      brief,
      warnings,
    }
  }

  /**
   * Compose the start brief for one work package. The worktree state is probed
   * here so the text can never disagree with disk.
   * @param {Project} project
   * @param {{wp?: unknown, worktree?: unknown, mergeDesign?: unknown}} input
   */
  async milestoneBrief(project, input = {}) {
    const board = await this.board(project)
    const { snapshot, issue, row } = findWorkPackage(board, typeof input.wp === 'string' ? input.wp.trim() : '')
    const worktree = this.worktreeStateFor(project, workPackageSlug(issue.wp))
    return {
      wp: issue.wp,
      markdown: workBrief({ ...row, milestone: `${snapshot.repo}#${snapshot.number}`, write: issue.write, dod: issue.dod }, {
        worktree: input.worktree !== false,
        mergeDesign: input.mergeDesign === true,
        worktreeState: worktree,
      }),
    }
  }

  /**
   * Create (or reuse) the execution Session bound to one work package and return
   * the brief that should open it. The binding lives in board.json — a local
   * link, never a copy of the work package's state.
   * @param {Project} project
   * @param {{wp?: unknown, worktree?: unknown, mergeDesign?: unknown}} input
   */
  async milestoneSession(project, input = {}) {
    const board = await this.board(project)
    const { snapshot, issue, row } = findWorkPackage(board, typeof input.wp === 'string' ? input.wp.trim() : '')
    const wp = issue.wp
    const key = `${snapshot.repo}#${snapshot.number}:${wp}`
    const worktree = this.worktreeStateFor(project, workPackageSlug(wp))
    const markdown = workBrief({ ...row, milestone: `${snapshot.repo}#${snapshot.number}`, write: issue.write, dod: issue.dod }, {
      worktree: input.worktree !== false,
      mergeDesign: input.mergeDesign === true,
      worktreeState: worktree,
    })
    const cwd = worktree.exists === true ? worktree.path : project.path
    const bound = board.milestoneSessions[key]?.sessionId
    const memberWarning = (member) => member.member === true
      ? ''
      : 'session: could not attach the Session to its Workspace; the composer stays locked until the next open'
    if (issue.state === 'closed') {
      if (typeof bound === 'string' && await this.sessionExists(bound)) {
        // Reviewing a finished package: open the existing Session in place and
        // never create a new one or claim a worktree for a closed issue.
        const warning = memberWarning(await this.ensureMilestoneMember(project, bound))
        return { sessionId: bound, markdown, reused: true, sessionCwd: cwd, ...(warning === '' ? {} : { warning }) }
      }
      throw new BoardError('invalid_input', '该工作包已关闭且没有已绑定的会话；请查看简报，或重新打开 issue。')
    }
    if (typeof bound === 'string') {
      const reuse = await this.reuseBoundSession(bound, cwd)
      if (reuse.reused === true) {
        const warning = memberWarning(await this.ensureMilestoneMember(project, bound))
        const notes = [warning, reuse.warning].filter((item) => typeof item === 'string' && item !== '')
        return {
          sessionId: bound, markdown, reused: true,
          ...(reuse.moved === true ? { sessionMoved: true } : {}),
          sessionCwd: reuse.moved === true ? cwd : (await this.sessionCwdFor(bound, (await this.sessionHeaders()).get(bound))) ?? cwd,
          ...(notes.length === 0 ? {} : { warning: notes.join('; ') }),
        }
      }
    }
    const created = await this.provisionMilestoneSession(project, { wp, title: issue.title, cwd })
    if (typeof created.error === 'string') throw new BoardError('unavailable', created.error)
    const result = await this.store.withBoard(project.path, this.meta(project), undefined, async (current) => {
      const next = setMilestoneSession(current, key, created.sessionId)
      return { board: next, value: created.sessionId }
    })
    return {
      sessionId: created.sessionId,
      markdown,
      reused: false,
      sessionCwd: cwd,
      revision: result.board.revision,
      ...(typeof created.warning === 'string' && created.warning !== '' ? { warning: created.warning } : {}),
    }
  }

  /**
   * Provision a Session for a work package: same lifecycle hooks as a task
   * Session (reserved until its first turn, title renamed for the sidebar).
   * @param {Project} project
   * @param {{wp: string, title: string, cwd?: string}} item
   */
  async provisionMilestoneSession(project, item) {
    try {
      const controller = this.sessionController
      if (controller === undefined || typeof controller.create !== 'function') {
        return { error: 'Session creation is unavailable in this deployment.' }
      }
      const requestedId = `session-${randomUUID()}`
      // Bind the Workspace at creation (the Host rejects workspaceId together
      // with cwd) and move the directory afterwards; moving never changes the
      // Session's Workspace membership, while a cwd outside a Workspace root
      // leaves the composer without one.
      const created = await controller.create({ sessionId: requestedId, workspaceId: project.workspaceId })
      const sessionId = typeof created?.sessionId === 'string' ? created.sessionId : requestedId
      const warnings = []
      // Move first, while the Session is still a Workspace member: the directory
      // change must not depend on a later detach. The Session then stays a
      // member, because the panel is about to open it: DSH renders the composer
      // inert for a blank Session that belongs to no Workspace, and an inert
      // composer never starts the turn that would attach it.
      const wanted = item.cwd ?? project.path
      if (wanted !== project.path) {
        if (!(await this.moveSession(sessionId, wanted))) {
          warnings.push(`session: could not move to ${wanted}; it stays at the workspace root`)
          this.ctx?.logger?.warn?.(`task-board: Session ${sessionId} stays at the workspace root; could not move it to ${wanted}`)
        }
      }
      const member = await this.ensureMilestoneMember(project, sessionId)
      if (member.member !== true) {
        warnings.push('session: could not attach to the Workspace; the composer stays locked until the next open')
      }
      const session = this.sessions?.get?.(sessionId)
      if (session !== undefined) {
        try { this.sessionTitle?.rename?.(session, `${item.wp} · ${workPackageTitleBody(item.wp, item.title)}`) } catch { /* display only */ }
      }
      return { sessionId, ...(warnings.length === 0 ? {} : { warning: warnings.join('; ') }) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Drop one linked milestone (`repo` + `number`), or every one when omitted.
   * @param {Project} project
   * @param {{repo?: unknown, number?: unknown}} [input]
   * @param {'user'|'ai'} actor
   * @param {number | undefined} expectedRevision
   */
  async milestoneClear(project, input = {}, actor = 'user', expectedRevision = undefined) {
    const repo = typeof input.repo === 'string' ? input.repo.trim() : ''
    const number = Number(input.number)
    const key = repo !== '' && Number.isInteger(number) && number > 0 ? `${repo}#${number}` : undefined
    const result = await this.store.withBoard(project.path, this.meta(project), expectedRevision, async (board) => {
      const next = clearMilestone(board, key)
      return { board: next, value: null }
    })
    return { milestones: this.milestoneViews(result.board), revision: result.board.revision }
  }

  /**
   * Set or clear the local execution plan for one linked milestone. This writes
   * only board-local planning state; GitHub and issue state are untouched.
   * @param {Project} project
   * @param {{repo?: unknown, number?: unknown, order?: unknown, note?: unknown, clear?: unknown}} input
   * @param {'user'|'ai'} actor
   * @param {number | undefined} expectedRevision
   */
  async milestonePlan(project, input = {}, actor = 'user', expectedRevision = undefined) {
    const result = await this.store.withBoard(project.path, this.meta(project), expectedRevision, async (board) => {
      const repo = typeof input.repo === 'string' ? input.repo.trim() : ''
      const number = Number(input.number)
      const wantedKey = repo !== '' && Number.isInteger(number) && number > 0 ? `${repo}#${number}` : ''
      let snapshot = null
      if (wantedKey !== '') snapshot = board.milestones.find((item) => milestoneKey(item) === wantedKey) ?? null
      else if (board.milestones.length === 1) snapshot = board.milestones[0]
      if (snapshot === null) {
        throw new BoardError('not_found', wantedKey === ''
          ? 'repo and number are required when several milestones are linked'
          : `milestone ${wantedKey} is not linked`)
      }
      const key = milestoneKey(snapshot)
      if (input.clear === true) {
        return { board: clearMilestonePlan(board, key), value: { key, cleared: true } }
      }
      const view = milestoneView(snapshot)
      const order = Array.isArray(input.order)
        ? input.order.map((id) => typeof id === 'string' ? id.trim() : '')
        : []
      const issues = validatePlan(order, view.wps)
      if (issues.length > 0) {
        throw new BoardError('invalid_input', 'plan is not a valid execution order', { issues })
      }
      const note = typeof input.note === 'string' ? input.note.trim().slice(0, MAX_PLAN_NOTE) : ''
      const next = setMilestonePlan(board, key, order, {
        source: actor === 'ai' ? 'agent' : 'user',
        note,
        now: new Date().toISOString(),
      })
      return { board: next, value: { key, cleared: false } }
    })
    const views = this.milestoneViews(result.board)
    const key = result.value.key
    const view = views.find((item) => `${item.repo}#${item.number}` === key)
    return {
      key,
      milestones: views,
      plan: view?.plan ?? null,
      orderSource: view?.orderSource ?? 'derived',
      revision: result.board.revision,
      cleared: result.value.cleared === true,
    }
  }

  /** @param {Project} project */
  async readMap(project) {
    const board = await this.board(project)
    if (board.map === null) throw new BoardError('not_found', 'no capability map is linked for this project')
    const file = await this.resolveMapFile(project, board.map.path)
    let content
    try {
      content = await readFile(file.absolute, 'utf8')
    } catch {
      throw new BoardError('not_found', `map file not found: ${board.map.path}`)
    }
    const bytes = Buffer.byteLength(content, 'utf8')
    if (bytes > MAX_MAP_BYTES) {
      throw new BoardError('map_too_large', `map file exceeds ${MAX_MAP_BYTES} bytes`, { bytes, limit: MAX_MAP_BYTES })
    }
    return { ...board.map, title: board.map.title || file.title, bytes, content }
  }

  /**
   * @param {Project} project
   * @param {string} id
   */
  async detail(project, id) {
    const board = await this.board(project)
    const task = getTask(board, id)
    const capture = await this.store.captureOf(project.path, task)
    return { task: taskDetail(task, capture), capture, revision: board.revision }
  }

  /**
   * Provision a new dedicated execution Session for one task.
   * The Session is created outside Workspace membership so the blank-session
   * reuse of the "New Session" action cannot claim it before its first turn.
   * @param {Project} project
   * @param {ReturnType<typeof taskDetail>} task
   * @param {string | undefined} agentPreset
   * @returns {Promise<{sessionId: string, title: string} | {error: string}>}
   */
  async provisionSession(project, task, agentPreset) {
    try {
      const controller = this.sessionController
      if (controller === undefined || typeof controller.create !== 'function') {
        return { error: 'Session creation is unavailable in this deployment.' }
      }
      const requestedId = `session-${randomUUID()}`
      const created = await controller.create({
        sessionId: requestedId,
        cwd: project.path,
        ...(agentPreset === undefined ? {} : { agentPreset }),
      })
      const sessionId = typeof created?.sessionId === 'string' ? created.sessionId : requestedId
      await this.reserveSession(project, sessionId)
      const title = `${task.id} · ${workPackageTitleBody(task.id, task.title)}`
      const session = this.sessions?.get?.(sessionId)
      if (session !== undefined) {
        try { this.sessionTitle?.rename?.(session, title) } catch { /* title is a display concern */ }
      }
      return { sessionId, title }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Keep one reserved Session (task or milestone) out of its Workspace until its
   * first turn starts.
   * @param {Project} project
   * @param {string} sessionId
   */
  async reserveSession(project, sessionId) {
    this._reservedSessions.add(sessionId)
    const workspace = this.workspaceRegistry?.get?.(project.workspaceId)
    if (workspace === undefined || typeof workspace.detachSession !== 'function') return false
    try {
      await workspace.detachSession(sessionId)
      return true
    } catch (error) {
      this.ctx?.logger?.warn?.(`task-board: could not detach reserved Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  /**
   * Make a milestone Session a Workspace member, which is what makes its
   * composer editable while it is still blank. The panel opens milestone
   * Sessions immediately, so they are never left reserved: a blank Session
   * outside every Workspace renders an inert composer, and the first turn that
   * would attach it can never start.
   * @param {Project} project
   * @param {string} sessionId
   * @returns {Promise<{blank: boolean | undefined, member: boolean}>}
   */
  async ensureMilestoneMember(project, sessionId) {
    const header = (await this.sessionHeaders()).get(sessionId)
    const blank = await this.sessionBlank(sessionId, header)
    const workspace = this.workspaceRegistry?.get?.(project.workspaceId)
    if (workspace === undefined || typeof workspace.attachSession !== 'function' || !Array.isArray(workspace.sessionIds)) {
      return { blank, member: false }
    }
    if (workspace.sessionIds.includes(sessionId)) {
      this._reservedSessions.delete(sessionId)
      return { blank, member: true }
    }
    try {
      await workspace.attachSession(sessionId)
      this._reservedSessions.delete(sessionId)
      return { blank, member: workspace.sessionIds.includes(sessionId) }
    } catch (error) {
      this.ctx?.logger?.warn?.(`task-board: could not attach milestone Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      return { blank, member: false }
    }
  }

  /**
   * Reattach a reserved Session (task or milestone) once its first turn starts.
   * A Session that never sends a turn never enters Workspace membership, so it
   * cannot be picked up as a fresh conversation.
   * @param {any} session
   */
  async onTurnStart(session) {
    const sessionId = session?.id
    if (typeof sessionId !== 'string' || !this._reservedSessions.has(sessionId)) return
    const cwd = typeof session.header?.cwd === 'string' ? session.header.cwd : undefined
    if (cwd === undefined) return
    const workspaces = this.workspaceRegistry?.list?.() ?? []
    const workspace = longestPrefix(workspaces, cwd)
    if (workspace === undefined) return
    if (workspace.sessionIds?.includes?.(sessionId)) {
      this._reservedSessions.delete(sessionId)
      return
    }
    if (typeof workspace.attachSession !== 'function') return
    try {
      await workspace.attachSession(sessionId)
      this._reservedSessions.delete(sessionId)
      this._openSessions.delete(sessionId)
    } catch (error) {
      this.ctx?.logger?.warn?.(`task-board: could not attach reserved Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * Read whether one Session has started no turn.
   * @param {string} sessionId
   * @param {any} [header]
   * @returns {Promise<boolean | undefined>} true/false when known, undefined otherwise.
   */
  async sessionBlank(sessionId, header) {
    const live = this.sessions?.get?.(sessionId)
    if (live !== undefined) {
      try {
        const metadata = this.sessionQuery?.getListMetadata?.(live)
        if (metadata !== undefined) return metadata.blank === true
      } catch { /* fall through to the persisted face */ }
    }
    if (header !== undefined && this.projectionCache !== undefined) {
      try {
        const block = this.projectionCache.cachedSnapshot?.(header, ['sessionListMetadata'])
        const metadata = block?.values?.sessionListMetadata
        if (metadata !== undefined) return metadata.blank === true
      } catch { /* fall through to the log */ }
    }
    try {
      const snapshot = await this.sessionQuery?.readSession?.(sessionId)
      if (snapshot?.events !== undefined) return !snapshot.events.some((event) => event.type === 'turn/start')
    } catch { /* unknown */ }
    return undefined
  }

  /** @returns {Promise<Map<string, any>>} */
  async sessionHeaders() {
    if (this._sessionHeaders !== undefined) return this._sessionHeaders
    const query = this.sessionQuery
    if (query === undefined || typeof query.listSessions !== 'function') return new Map()
    try {
      const records = await query.listSessions()
      this._sessionHeaders = new Map(records.map((record) => [record.header.id, record.header]))
      return this._sessionHeaders
    } catch {
      return new Map()
    }
  }

  /**
   * Keep blank task Sessions out of Workspace membership and re-group used
   * ones that an earlier repair detached. A blank task Session stays out of
   * the registry so the DSH "New Session" action cannot claim it; a used one
   * is a normal workspace conversation again.
   * @param {Project} project
   * @param {any} board
   * @param {Map<string, any>} [headers]
   */
  async reconcileTaskSessions(project, board, headers) {
    const workspace = this.workspaceRegistry?.get?.(project.workspaceId)
    if (workspace === undefined) return
    const attached = new Set(workspace.sessionIds ?? [])
    const sessionIds = []
    for (const task of board.tasks) {
      const sessionId = task.session?.id
      if (typeof sessionId === 'string') sessionIds.push(sessionId)
    }
    if (sessionIds.length === 0) return
    const headerMap = headers === undefined ? await this.sessionHeaders() : headers
    const seen = new Set()
    for (const sessionId of sessionIds) {
      if (seen.has(sessionId)) continue
      seen.add(sessionId)
      // Unknown blankness is not enough to move a Session: a used Session
      // must stay grouped with its Workspace.
      const blank = await this.sessionBlank(sessionId, headerMap.get(sessionId))
      if (blank === undefined) continue
      if (blank) {
        // The panel may be showing this Session right now: detaching it would
        // freeze its composer (see docs/SESSION-LIFECYCLE.md). An opened
        // Session keeps its membership until its first turn.
        if (this._openSessions.has(sessionId)) {
          this._reservedSessions.delete(sessionId)
          continue
        }
        this._reservedSessions.add(sessionId)
        if (!attached.has(sessionId) || typeof workspace.detachSession !== 'function') continue
        try {
          await workspace.detachSession(sessionId)
          attached.delete(sessionId)
        } catch (error) {
          this.ctx?.logger?.warn?.(`task-board: could not detach blank Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
        }
        continue
      }
      this._reservedSessions.delete(sessionId)
      if (attached.has(sessionId) || typeof workspace.attachSession !== 'function') continue
      try {
        await workspace.attachSession(sessionId)
        attached.add(sessionId)
      } catch (error) {
        this.ctx?.logger?.warn?.(`task-board: could not attach used Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * Keep blank milestone Sessions out of Workspace membership and reattach used
   * ones. This covers both the board's bindings and orphaned milestone Sessions
   * that an older build moved into a worktree and left blank: DSH "New Session"
   * would otherwise reuse them and land in that worktree.
   * @param {Project} project
   * @param {any} board
   * @param {Map<string, any>} [headers]
   */
  async reconcileMilestoneSessions(project, board, headers) {
    const workspace = this.workspaceRegistry?.get?.(project.workspaceId)
    if (workspace === undefined) return
    const attached = new Set(workspace.sessionIds ?? [])
    const headerMap = headers === undefined ? await this.sessionHeaders() : headers
    const bound = new Set()
    for (const binding of Object.values(board.milestoneSessions ?? {})) {
      if (typeof binding?.sessionId === 'string') bound.add(binding.sessionId)
    }
    for (const sessionId of bound) {
      const header = headerMap.get(sessionId)
      const blank = await this.sessionBlank(sessionId, header)
      if (blank === true) {
        // A bound Session is one the panel opens, so it must be a member:
        // detaching it renders an inert composer and the Session can never
        // reach the first turn that would attach it again. Older builds that
        // detached blank bindings are repaired here as well.
        this._reservedSessions.delete(sessionId)
        if (!attached.has(sessionId) && typeof workspace.attachSession === 'function') {
          try {
            await workspace.attachSession(sessionId)
            attached.add(sessionId)
          } catch (error) {
            this.ctx?.logger?.warn?.(`task-board: could not attach blank milestone Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
        continue
      }
      if (blank === false) {
        this._reservedSessions.delete(sessionId)
        if (!attached.has(sessionId) && typeof workspace.attachSession === 'function') {
          try {
            await workspace.attachSession(sessionId)
            attached.add(sessionId)
          } catch (error) {
            this.ctx?.logger?.warn?.(`task-board: could not attach used milestone Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
      }
    }
    let root
    try { root = this.worktreeRootFor(project).abs } catch { return }
    for (const sessionId of [...attached]) {
      if (bound.has(sessionId)) continue
      const header = headerMap.get(sessionId)
      const cwd = this.sessionCwdFor(sessionId, header)
      if (typeof cwd !== 'string' || !(cwd === root || cwd.startsWith(`${root}${sep}`))) continue
      const blank = await this.sessionBlank(sessionId, header)
      if (blank !== true) continue
      this._reservedSessions.add(sessionId)
      if (typeof workspace.detachSession !== 'function') continue
      try {
        await workspace.detachSession(sessionId)
        attached.delete(sessionId)
      } catch (error) {
        this.ctx?.logger?.warn?.(`task-board: could not detach blank worktree Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * Startup repair: reconcile task and milestone Sessions already attached to a
   * Workspace by an older plugin build (including blank milestone Sessions in a
   * worktree, which DSH "New Session" would otherwise reuse). Idempotent.
   */
  async repairReservedSessions() {
    if (this._repairing !== undefined) return this._repairing
    this._repairing = (async () => {
      const workspaces = this.workspaceRegistry?.list?.() ?? []
      if (workspaces.length === 0) return
      const headers = await this.sessionHeaders()
      for (const workspace of workspaces) {
        const project = { workspaceId: workspace.id, name: workspace.title, path: workspace.path }
        let board
        try { board = await this.store.readBoard(project.path, this.meta(project)) } catch { continue }
        try { await this.reconcileTaskSessions(project, board, headers) } catch { /* best effort */ }
        try { await this.reconcileMilestoneSessions(project, board, headers) } catch { /* best effort */ }
        try { await this.detachStaleOrphanSessions(project, board, headers) } catch { /* best effort */ }
      }
    })().catch((error) => {
      this.ctx?.logger?.warn?.(`task-board: could not repair reserved Sessions: ${error instanceof Error ? error.message : String(error)}`)
    }).finally(() => {
      this._repairing = undefined
    })
    return this._repairing
  }

  /**
   * Create one task. By default a dedicated execution Session is provisioned in
   * the same Workspace; the caller Session is recorded only as `origin`.
   * @param {Project} project
   * @param {unknown} input
   * @param {'user'|'ai'} actor
   * @param {number | undefined} expectedRevision
   * @param {{createSession?: boolean, agentPreset?: string}} [options]
   */
  async create(project, input, actor, expectedRevision = undefined, options = {}) {
    if (typeof input !== 'object' || input === null) throw new BoardError('invalid_input', 'input must be an object')
    const payload = /** @type {Record<string, unknown>} */ (input)
    const createSession = options.createSession === true
    const requestedStatus = typeof payload.status === 'string' ? payload.status : 'todo'
    const background = typeof payload.background === 'string' && payload.background.trim().length > 0 ? payload.background : undefined
    const plan = typeof payload.plan === 'string' && payload.plan.trim().length > 0 ? payload.plan : undefined
    const taskPayload = createSession ? { ...payload, status: 'todo', session: null } : payload
    const result = await this.store.withBoard(project.path, this.meta(project), expectedRevision, async (board) => {
      const created = createTask(board, taskPayload, { actor })
      let next = created.board
      let task = created.task
      for (const [kind, content] of [['background', background], ['plan', plan]]) {
        if (content === undefined) continue
        const ref = await this.store.writeDoc(project.path, task.id, kind, content)
        next = setTaskDoc(next, task.id, ref, { actor }).board
        task = getTask(next, task.id)
      }
      return { board: next, value: task }
    })
    let task = result.value
    let session = null
    let sessionError
    if (createSession) {
      const provisioned = await this.provisionSession(project, task, options.agentPreset)
      if ('error' in provisioned) {
        sessionError = provisioned.error
      } else {
        try {
          const linked = await this.store.withBoard(project.path, this.meta(project), undefined, async (board) => {
            const bound = bindSession(board, task.id, { id: provisioned.sessionId, title: provisioned.title }, {
              start: requestedStatus === 'in_progress',
              actor,
            })
            return { board: bound.board, value: bound.task }
          })
          task = linked.value
          session = { sessionId: provisioned.sessionId, title: provisioned.title }
        } catch (error) {
          sessionError = error instanceof Error ? error.message : String(error)
          try { await this.workspaceRegistry?.archiveSession?.(provisioned.sessionId) } catch { /* best effort */ }
        }
      }
    }
    const capture = await this.store.captureOf(project.path, task)
    return {
      task: taskDetail(task, capture),
      capture,
      session,
      ...(sessionError === undefined ? {} : { sessionError }),
    }
  }

  /**
   * @param {Project} project
   * @param {string} id
   * @param {Record<string, unknown>} patch
   * @param {'user'|'ai'} actor
   */
  async update(project, id, patch, actor) {
    if (typeof patch !== 'object' || patch === null) throw new BoardError('invalid_input', 'patch must be an object')
    const normalized = { ...patch }
    const session = sessionPatch(normalized.session)
    if (normalized.session !== undefined) {
      if (session === undefined) throw new BoardError('invalid_input', 'session must be an object or null')
      normalized.session = session
    }
    const result = await this.store.withBoard(project.path, this.meta(project), normalized.expectedRevision, async (board) => {
      const updated = updateTask(board, id, normalized, { actor })
      return { board: updated.board, value: updated.task }
    })
    const capture = await this.store.captureOf(project.path, result.value)
    return { task: taskDetail(result.value, capture), capture }
  }

  /**
   * @param {Project} project
   * @param {string} id
   * @param {string} sessionId
   * @param {{start?: boolean, actor?: 'user'|'ai'}} options
   */
  async bind(project, id, sessionId, options = {}) {
    const actor = options.actor ?? 'user'
    this.validateSession(project, sessionId)
    const result = await this.store.withBoard(project.path, this.meta(project), options.expectedRevision, async (board) => {
      const linked = bindSession(board, id, { id: sessionId }, { start: options.start === true, actor })
      return { board: linked.board, value: linked.task }
    })
    const capture = await this.store.captureOf(project.path, result.value)
    return { task: taskDetail(result.value, capture), capture }
  }

  /**
   * @param {Project} project
   * @param {string} id
   * @param {{targetStatus?: 'todo'|'blocked', actor?: 'user'|'ai'}} options
   */
  async unbind(project, id, options = {}) {
    const actor = options.actor ?? 'user'
    const result = await this.store.withBoard(project.path, this.meta(project), options.expectedRevision, async (board) => {
      const unlinked = unbindSession(board, id, { targetStatus: options.targetStatus ?? 'todo', actor })
      return { board: unlinked.board, value: unlinked.task }
    })
    const capture = await this.store.captureOf(project.path, result.value)
    return { task: taskDetail(result.value, capture), capture }
  }

  /**
   * Provision and bind a new dedicated Session for an existing task.
   * @param {Project} project
   * @param {string} id
   * @param {{start?: boolean, agentPreset?: string, actor?: 'user'|'ai'}} options
   */
  async provisionForTask(project, id, options = {}) {
    const board = await this.board(project)
    const task = getTask(board, id)
    const provisioned = await this.provisionSession(project, task, options.agentPreset)
    if ('error' in provisioned) {
      const capture = await this.store.captureOf(project.path, task)
      return { task: taskDetail(task, capture), capture, session: null, sessionError: provisioned.error }
    }
    try {
      const linked = await this.store.withBoard(project.path, this.meta(project), options.expectedRevision, async (current) => {
        const bound = bindSession(current, id, { id: provisioned.sessionId, title: provisioned.title }, {
          start: options.start === true,
          actor: options.actor ?? 'user',
        })
        return { board: bound.board, value: bound.task }
      })
      const capture = await this.store.captureOf(project.path, linked.value)
      return { task: taskDetail(linked.value, capture), capture, session: { sessionId: provisioned.sessionId, title: provisioned.title } }
    } catch (error) {
      try { await this.workspaceRegistry?.archiveSession?.(provisioned.sessionId) } catch { /* best effort */ }
      const capture = await this.store.captureOf(project.path, task)
      return { task: taskDetail(task, capture), capture, session: null, sessionError: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Attach the Session bound to a task, right before the panel opens it. A task
   * Session is provisioned outside Workspace membership so DSH's New Session
   * cannot reuse it while it sits blank; it must be a member before it is
   * opened, or the composer renders inert and the first turn can never start.
   * @param {Project} project
   * @param {string} id task id
   * @returns {Promise<{sessionId: string | null, attached: boolean}>}
   */
  async attachTaskSession(project, id) {
    const board = await this.board(project)
    const task = getTask(board, id)
    const sessionId = task.session?.id
    if (typeof sessionId !== 'string') return { sessionId: null, attached: false }
    const workspace = this.workspaceRegistry?.get?.(project.workspaceId)
    if (workspace === undefined || typeof workspace.attachSession !== 'function' || !Array.isArray(workspace.sessionIds)) {
      return { sessionId, attached: false }
    }
    if (workspace.sessionIds.includes(sessionId)) {
      this._reservedSessions.delete(sessionId)
      this._openSessions.add(sessionId)
      return { sessionId, attached: true }
    }
    try {
      await workspace.attachSession(sessionId)
      this._reservedSessions.delete(sessionId)
      this._openSessions.add(sessionId)
      return { sessionId, attached: workspace.sessionIds.includes(sessionId) }
    } catch (error) {
      this.ctx?.logger?.warn?.(`task-board: could not attach task Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      return { sessionId, attached: false }
    }
  }

  /**
   * @param {Project} project
   * @param {string} id
   * @param {{kind: string, action: 'write'|'append', content: string, expectedHash?: string, actor?: 'user'|'ai'}} options
   */
  async writeDoc(project, id, options) {
    const actor = options.actor ?? 'user'
    const kind = options.kind
    if (kind !== 'background' && kind !== 'plan' && kind !== 'progress') {
      throw new BoardError('invalid_input', `document kind ${kind} is not available`)
    }
    if (options.action !== 'write' && options.action !== 'append') {
      throw new BoardError('invalid_input', 'action must be write or append')
    }
    if (typeof options.content !== 'string' || options.content.trim().length === 0) {
      throw new BoardError('invalid_input', 'content is required')
    }
    if (options.action === 'write' && kind === 'progress') {
      throw new BoardError('invalid_input', 'progress is append-only')
    }
    if (options.action === 'append' && kind !== 'progress') {
      throw new BoardError('invalid_input', 'append is only available for progress')
    }
    const result = await this.store.withBoard(project.path, this.meta(project), options.expectedRevision, async (board) => {
      getTask(board, id)
      const existing = await this.store.readDoc(project.path, id, kind)
      let content
      if (options.action === 'append') {
        const base = existing?.content ?? docTemplate(kind)
        const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
        const line = options.content.trim().startsWith('-') ? options.content.trim() : `- ${stamp} · ${options.content.trim()}`
        content = `${base.replace(/\s*$/, '')}\n${line}\n`
      } else {
        if (existing !== undefined) {
          if (typeof options.expectedHash !== 'string' || options.expectedHash.length === 0) {
            throw new BoardError('invalid_input', 'expectedHash is required to replace an existing document')
          }
          if (options.expectedHash !== existing.ref.hash) {
            throw new BoardError('conflict', 'document changed; reload and retry', {
              currentHash: existing.ref.hash,
              currentUpdatedAt: existing.ref.updatedAt,
            })
          }
        } else if (typeof options.expectedHash === 'string' && options.expectedHash.length > 0) {
          throw new BoardError('conflict', 'document no longer exists', { currentHash: '' })
        }
        content = options.content
      }
      if (Buffer.byteLength(content, 'utf8') > MAX_DOC_TOTAL_BYTES) {
        throw new BoardError('doc_too_large', `document exceeds ${MAX_DOC_TOTAL_BYTES} bytes`, {
          bytes: Buffer.byteLength(content, 'utf8'),
          limit: MAX_DOC_TOTAL_BYTES,
        })
      }
      const ref = await this.store.writeDoc(project.path, id, kind, content)
      const updated = setTaskDoc(board, id, ref, { actor })
      const capture = await this.store.captureOf(project.path, updated.task)
      return { board: updated.board, value: { kind, ...ref, capture } }
    })
    return result.value
  }

  /**
   * @param {Project} project
   * @param {string} id
   * @param {string} kind
   */
  async readDoc(project, id, kind) {
    const board = await this.board(project)
    const task = getTask(board, id)
    const ref = task.docs.find((doc) => doc.kind === kind)
    if (ref === undefined) throw new BoardError('not_found', `document ${kind} not found`, { id, kind })
    const doc = await this.store.readDoc(project.path, id, kind)
    if (doc === undefined) throw new BoardError('not_found', `document ${kind} file is missing`, { id, kind })
    return { ...ref, content: doc.content }
  }

  /**
   * The work package a Session is bound to, in the shape the Session panel
   * needs. Binding is the source of truth; cwd is never used to guess.
   * @param {ReturnType<typeof import('../core/board.js').emptyBoard>} board
   * @param {string} sessionId
   */
  workPackageForSession(board, sessionId) {
    for (const snapshot of board.milestones) {
      const view = milestoneView(snapshot)
      for (const row of view.wps) {
        const key = prKey(snapshot, row.wp)
        if (board.milestoneSessions[key]?.sessionId !== sessionId) continue
        return {
          key,
          wp: row.wp,
          milestone: milestoneKey(snapshot),
          milestoneTitle: snapshot.title,
          issue: { number: row.number, state: row.state, title: row.title },
          branch: row.branch,
          pr: (board.milestonePrs ?? {})[key] ?? null,
        }
      }
    }
    return null
  }

  /**
   * @param {string} sessionId
   */
  async sessionTasks(sessionId) {
    const session = this.sessions?.get?.(sessionId)
    if (session === undefined) return { tasks: [], workPackage: null }
    const cwd = this.workingDirectory?.get(session) ?? session.header?.cwd
    const workspaces = this.workspaceRegistry?.list?.() ?? []
    const workspace = typeof cwd === 'string' ? longestPrefix(workspaces, cwd) : undefined
    if (workspace === undefined) return { tasks: [], workPackage: null }
    const project = { workspaceId: workspace.id, name: workspace.title, path: workspace.path }
    const board = await this.board(project)
    const captures = await this.store.captureMap(project.path, board)
    const tasks = board.tasks.flatMap((task) => {
      const linked = task.session?.id === sessionId
      const origin = task.origin?.kind === 'session' && task.origin.sessionId === sessionId
      if (!linked && !origin) return []
      const relation = linked && origin ? 'both' : linked ? 'execution' : 'origin'
      return [{ ...taskSummary(task, captures.get(task.id)), relation }]
    }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return {
      project: { workspaceId: workspace.id, name: workspace.title },
      tasks,
      worktree: this.sessionWorktree(sessionId, project),
      workPackage: this.workPackageForSession(board, sessionId),
    }
  }

  /**
   * @param {Project} project
   * @param {string} sessionId
   */
  validateSession(project, sessionId) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw new BoardError('invalid_input', 'session id is required')
    }
    if (this.sessions === undefined || typeof this.sessions.get !== 'function') {
      throw new BoardError('invalid_input', 'session validation is unavailable')
    }
    const session = this.sessions.get(sessionId)
    if (session === undefined) throw new BoardError('not_found', `session ${sessionId} is not live`, { id: sessionId })
    const header = session.header
    if (header?.parentSession !== undefined || header?.origin === 'subagent' || (header?.delegationDepth ?? 0) > 0) {
      throw new BoardError('invalid_input', 'a subagent session cannot be linked')
    }
    const cwd = this.workingDirectory?.get(session) ?? header?.cwd
    const workspaces = this.workspaceRegistry?.list?.() ?? []
    const workspace = typeof cwd === 'string' ? longestPrefix(workspaces, cwd) : undefined
    if (workspace === undefined || workspace.id !== project.workspaceId) {
      throw new BoardError('invalid_input', 'session does not belong to this workspace')
    }
  }
}

export { BoardError, getTask, isTaskId, taskDetail, taskSummary }
