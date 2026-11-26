/**
 * Task-board Host service shared by HTTP actions and agent tools.
 * @module @local/task-board/service
 */

import { randomUUID } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, extname, resolve, sep } from 'node:path'
import {
  BoardError, bindSession, captureReport, clearProjectMap, countByStatus, createTask, docTemplate,
  getTask, isTaskId, longestPrefix, MAX_DOC_TOTAL_BYTES, setProjectMap, setTaskDoc,
  taskDetail, taskSummary, unbindSession, updateTask,
} from '../core/board.js'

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
  constructor({ store, ctx, workspaceRegistry, workingDirectory, sessions }) {
    this.store = store
    this.ctx = ctx
    this._workspaceRegistry = workspaceRegistry
    this._workingDirectory = workingDirectory
    this._sessions = sessions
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
      tasks: board.tasks.map((task) => taskSummary(task, captures.get(task.id))),
    }
  }

  /** @param {Project} project */
  async state(project) {
    return this.projected(project, await this.board(project))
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
        workspaceId: project.workspaceId,
        ...(agentPreset === undefined ? {} : { agentPreset }),
      })
      const sessionId = typeof created?.sessionId === 'string' ? created.sessionId : requestedId
      try {
        const workspace = await this.workspaceRegistry?.resolveByPath?.(project.path)
        await workspace?.attachSession?.(sessionId)
      } catch {
        // A missing Workspace attachment does not prevent the dedicated Session from opening.
      }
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
