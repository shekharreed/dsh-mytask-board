/**
 * Host-side board file store. Uses the shipped atomic write + cross-process
 * lock primitives; pure domain logic stays in `src/core/board.js`.
 * @module @local/task-board/store
 */

import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic, withFileLock } from './atomic.js'
import {
  BoardError, captureReport, docRef, DOC_KINDS, emptyBoard, MAX_DOC_BYTES, normalizeBoard,
} from '../core/board.js'

/** @typedef {{workspaceId: string, name: string}} ProjectMeta */
/** @typedef {{dir: string, board: string, docs: string}} ProjectPaths */

export class BoardStore {
  /**
   * @param {{dataDirectory?: string}} [config]
   */
  constructor(config = {}) {
    this.dataDirectory = typeof config.dataDirectory === 'string' && config.dataDirectory.length > 0
      ? config.dataDirectory
      : '.dsh/tasks'
    if (this.dataDirectory.startsWith('/') || this.dataDirectory.split('/').includes('..')) {
      throw new BoardError('invalid_input', 'dataDirectory must be a relative path inside the workspace')
    }
  }

  /** @param {string} projectDir @returns {ProjectPaths} */
  paths(projectDir) {
    const dir = join(projectDir, this.dataDirectory)
    return { dir, board: join(dir, 'board.json'), docs: join(dir, 'docs') }
  }

  /** @param {string} projectDir @param {string} taskId @param {string} kind */
  docPath(projectDir, taskId, kind) {
    if (!DOC_KINDS.includes(kind)) throw new BoardError('invalid_input', `unknown document kind ${kind}`)
    return join(this.paths(projectDir).docs, taskId, `${kind}.md`)
  }

  /**
   * @param {string} projectDir
   * @param {string} taskId
   * @param {string} kind
   */
  async readDoc(projectDir, taskId, kind) {
    const file = this.docPath(projectDir, taskId, kind)
    try {
      const content = await readFile(file, 'utf8')
      return { content, ref: docRef(taskId, kind, content, new Date().toISOString()) }
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return undefined
      throw error
    }
  }

  /**
   * @param {string} projectDir
   * @param {string} taskId
   * @param {string} kind
   * @param {string} content
   */
  async writeDoc(projectDir, taskId, kind, content) {
    if (!DOC_KINDS.includes(kind)) throw new BoardError('invalid_input', `unknown document kind ${kind}`)
    const bytes = Buffer.byteLength(content, 'utf8')
    if (bytes > MAX_DOC_BYTES) {
      throw new BoardError('doc_too_large', `document exceeds ${MAX_DOC_BYTES} bytes`, { bytes, limit: MAX_DOC_BYTES })
    }
    const file = this.docPath(projectDir, taskId, kind)
    await writeFileAtomic(file, content, { mode: 0o600, dirMode: 0o700 })
    return docRef(taskId, kind, content, new Date().toISOString())
  }

  /**
   * @param {string} projectDir
   * @param {ProjectMeta} projectMeta
   */
  async readBoard(projectDir, projectMeta = { workspaceId: '', name: '' }) {
    const { board: boardPath } = this.paths(projectDir)
    let text
    try {
      text = await readFile(boardPath, 'utf8')
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return emptyBoard(projectMeta)
      throw error
    }
    try {
      const raw = JSON.parse(text)
      const board = normalizeBoard(raw, projectMeta)
      board.project = {
        workspaceId: board.project.workspaceId || projectMeta.workspaceId || '',
        name: board.project.name || projectMeta.name || '',
      }
      return board
    } catch (error) {
      if (error instanceof BoardError) {
        throw new BoardError('BOARD_CORRUPT', `board.json is invalid: ${error.message}`, {
          backupPath: `${boardPath}.corrupt-${Date.now()}`,
        })
      }
      throw new BoardError('BOARD_CORRUPT', 'board.json is not valid JSON', {
        backupPath: `${boardPath}.corrupt-${Date.now()}`,
      })
    }
  }

  /** @param {string} boardPath */
  async backup(boardPath) {
    try {
      await copyFile(boardPath, `${boardPath}.bak`)
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error
    }
  }

  /**
   * Run one read-modify-write cycle under the cross-process file lock.
   * @template T
   * @param {string} projectDir
   * @param {ProjectMeta} projectMeta
   * @param {number | undefined} expectedRevision
   * @param {(board: ReturnType<typeof emptyBoard>) => Promise<{board: ReturnType<typeof emptyBoard>, value: T}> | Promise<{board: ReturnType<typeof emptyBoard>}>} operation
   * @param {{waitMs?: number}} [options]
   * @returns {Promise<T>}
   */
  async withBoard(projectDir, projectMeta, expectedRevision, operation, options = {}) {
    const { dir, board: boardPath } = this.paths(projectDir)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    return withFileLock(boardPath, async () => {
      const board = await this.readBoard(projectDir, projectMeta)
      if (expectedRevision !== undefined && expectedRevision !== null && expectedRevision !== board.revision) {
        throw new BoardError('REVISION_CONFLICT', 'board changed; refresh and retry', { revision: board.revision })
      }
      const result = await operation(board)
      if (result === undefined || result.board === undefined) return result
      const next = result.board
      if (next.revision !== board.revision) {
        await this.backup(boardPath)
        await writeFileAtomic(boardPath, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
      }
      return result
    }, { waitMs: options.waitMs ?? 2000 })
  }

  /**
   * Read + capture for one task. Docs are read from disk; the board index is
   * authoritative for which docs exist.
   * @param {string} projectDir
   * @param {{docs: Array<{kind: string}>}} task
   */
  async captureOf(projectDir, task) {
    const docs = {}
    for (const ref of task.docs) {
      if (ref.kind !== 'background' && ref.kind !== 'plan') continue
      const doc = await this.readDoc(projectDir, /** @type {{id: string}} */ (task).id, ref.kind)
      if (doc !== undefined) docs[ref.kind] = doc.content
    }
    return captureReport(docs)
  }

  /**
   * Read all background/plan docs for a board's tasks.
   * @param {string} projectDir
   * @param {ReturnType<typeof emptyBoard>} board
   */
  async captureMap(projectDir, board) {
    /** @type {Map<string, ReturnType<typeof captureReport>>} */
    const map = new Map()
    for (const task of board.tasks) {
      map.set(task.id, await this.captureOf(projectDir, task))
    }
    return map
  }
}
