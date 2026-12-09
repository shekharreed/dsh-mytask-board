/**
 * Task-board Host service shared by HTTP actions and agent tools.
 * @module dsh-mytask-board/service
 */

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, extname, join, resolve, sep } from 'node:path'
import {
  BoardError, bindSession, captureReport, clearMilestone, clearProjectMap, countByStatus, createTask, docTemplate,
  getTask, isTaskId, longestPrefix, MAX_DOC_TOTAL_BYTES, setMilestoneSession, setMilestoneSnapshot, setProjectMap, setTaskDoc,
  taskDetail, taskSummary, unbindSession, updateTask,
} from '../core/board.js'
import { designMergeTarget, milestoneView, workBrief, workPackageSlug } from '../core/milestone.js'
import { claimPlan } from '../core/milestone.js'
import { checkDesignRefs } from './design.js'
import { createWorktree } from './worktree.js'
import { fetchMilestone } from './milestone.js'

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

export class TaskBoardService {
  /**
   * @param {{store: import('./store.js').BoardStore, workspaceRegistry?: any, workingDirectory?: any, sessions?: any, config?: {dataDirectory?: string}}} deps
   */
  constructor({ store, ctx, workspaceRegistry, workingDirectory, sessions, config }) {
    this.store = store
    this._config = config ?? {}
    this.ctx = ctx
    this._workspaceRegistry = workspaceRegistry
    this._workingDirectory = workingDirectory
    this._sessions = sessions
    // Task Sessions stay out of Workspace membership until their first turn.
    // DSH reuses any blank Session already attached to a Workspace as the
    // target of "New Session"; a reserved task Session must not be eligible.
    this._reservedSessions = new Set()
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
      milestones: board.milestones
        .map((item) => milestoneView(item))
        .filter((view) => view !== null)
        .map((view) => ({
          ...view,
          wps: view.wps.map((row) => ({ ...row, worktree: this.safeWorktreeState(project, row.wp) })),
        })),
      milestoneSessions: board.milestoneSessions,
      tasks: board.tasks.map((task) => taskSummary(task, captures.get(task.id))),
    }
  }

  /** @param {Project} project */
  async state(project) {
    const board = await this.board(project)
    try { await this.reconcileTaskSessions(project, board) } catch { /* best effort */ }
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
    return { milestones: result.board.milestones.map((item) => milestoneView(item)), revision: result.board.revision }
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

  /**
   * Create the worktree for one work package. Only the worktree is written:
   * the current checkout is never switched, reset or cleaned. Without
   * `worktree: true` this returns the commands instead of touching git.
   * @param {Project} project
   * @param {{wp?: unknown, worktree?: unknown, mergeDesign?: unknown, base?: unknown}} input
   */
  /**
   * Attach a provisioned Session to its Workspace immediately. Milestone
   * Sessions are opened deliberately from the panel, so they must not wait for
   * a first turn the way a reserved task Session does.
   * @param {Project} project
   * @param {string} sessionId
   */
  async attachToWorkspace(project, sessionId) {
    const workspace = this.workspaceRegistry?.get?.(project.workspaceId)
    if (workspace === undefined || typeof workspace.attachSession !== 'function') return false
    if (workspace.sessionIds?.includes?.(sessionId)) {
      this._reservedSessions.delete(sessionId)
      return true
    }
    try {
      await workspace.attachSession(sessionId)
      this._reservedSessions.delete(sessionId)
      return true
    } catch (error) {
      this.ctx?.logger?.warn?.(`task-board: could not attach Milestone Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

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
    const result = await createWorktree({ repoPath: project.path, worktreePath: spot.path, branch, base, mergeRef })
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
    const slug = workPackageSlug(issue.wp)
    const branch = `wp/${slug}`
    const base = typeof input.base === 'string' && input.base !== '' ? input.base : 'origin/main'
    const spot = this.worktreePathFor(project, slug)
    const warnings = []

    const mergeRef = await this.designMergeRefFor(project, issue, base)

    const worktree = { path: spot.path, relPath: spot.relPath, exists: existsSync(spot.path), created: false }
    if (input.worktree !== false && worktree.exists !== true) {
      try {
        const created = await createWorktree({ repoPath: project.path, worktreePath: spot.path, branch, base, mergeRef })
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
    if (typeof bound === 'string' && this.sessions?.get?.(bound) !== undefined) {
      const current = this.sessionDirectory(bound)
      if (current === sessionCwd) {
        sessionId = bound
      } else if (await this.moveSession(bound, sessionCwd)) {
        sessionId = bound
        sessionMoved = true
      }
    }
    const sessionReused = sessionId !== undefined
    if (sessionId === undefined) {
      const created = await this.provisionMilestoneSession(project, { wp: issue.wp, title: issue.title, cwd: sessionCwd })
      if (typeof created.error === 'string') throw new BoardError('unavailable', created.error)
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
    if (typeof bound === 'string' && this.sessions?.get?.(bound) !== undefined) {
      const current = this.sessionDirectory(bound)
      if (current === cwd) return { sessionId: bound, markdown, reused: true, sessionCwd: cwd }
      if (await this.moveSession(bound, cwd)) return { sessionId: bound, markdown, reused: true, sessionMoved: true, sessionCwd: cwd }
    }
    const created = await this.provisionMilestoneSession(project, { wp, title: issue.title, cwd })
    if (typeof created.error === 'string') throw new BoardError('unavailable', created.error)
    const result = await this.store.withBoard(project.path, this.meta(project), undefined, async (current) => {
      const next = setMilestoneSession(current, key, created.sessionId)
      return { board: next, value: created.sessionId }
    })
    return { sessionId: created.sessionId, markdown, reused: false, sessionCwd: cwd, revision: result.board.revision }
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
      await this.attachToWorkspace(project, sessionId)
      const wanted = item.cwd ?? project.path
      if (wanted !== project.path) {
        if (!(await this.moveSession(sessionId, wanted))) {
          this.ctx?.logger?.warn?.(`task-board: Session ${sessionId} stays at the workspace root; could not move it to ${wanted}`)
        }
      }
      const session = this.sessions?.get?.(sessionId)
      if (session !== undefined) {
        try { this.sessionTitle?.rename?.(session, `${item.wp} · ${item.title.replace(/^\[WP\]\s*/, '')}`) } catch { /* display only */ }
      }
      return { sessionId }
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
    return { milestones: result.board.milestones.map((item) => milestoneView(item)), revision: result.board.revision }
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
      const title = `${task.id} · ${task.title}`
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
   * Keep one task Session out of its Workspace until its first turn starts.
   * @param {Project} project
   * @param {string} sessionId
   */
  async reserveSession(project, sessionId) {
    this._reservedSessions.add(sessionId)
    const workspace = this.workspaceRegistry?.get?.(project.workspaceId)
    if (workspace === undefined || typeof workspace.detachSession !== 'function') return
    try {
      await workspace.detachSession(sessionId)
    } catch (error) {
      this.ctx?.logger?.warn?.(`task-board: could not detach reserved Session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * Reattach a reserved task Session once its first turn starts. A Session
   * that never sends a turn never enters Workspace membership, so it cannot
   * be picked up as a fresh conversation.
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
   * Startup repair: reconcile task Sessions already attached to a Workspace
   * by an older plugin build. Idempotent.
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
   * @param {string} sessionId
   */
  async sessionTasks(sessionId) {
    const session = this.sessions?.get?.(sessionId)
    if (session === undefined) return { tasks: [] }
    const cwd = this.workingDirectory?.get(session) ?? session.header?.cwd
    const workspaces = this.workspaceRegistry?.list?.() ?? []
    const workspace = typeof cwd === 'string' ? longestPrefix(workspaces, cwd) : undefined
    if (workspace === undefined) return { tasks: [] }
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
