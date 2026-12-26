/**
 * Pure task-board domain: schema, status rules, capture parsing, project paths.
 * This module must not import any `@deepseek-ai/*` package so plain Node tests
 * can load it without the Host's profile resolution bootstrap.
 * @module dsh-mytask-board/core
 */

import { createHash } from 'node:crypto'
import { resolve, sep } from 'node:path'
import { MAX_ISSUES, MAX_MILESTONES, milestoneKey, normalizeMilestone, normalizeMilestones } from './milestone.js'

export const BOARD_VERSION = 1
export const STATUSES = ['todo', 'in_progress', 'blocked', 'review', 'done', 'abandoned']
export const ACTIVE_STATUSES = ['todo', 'in_progress', 'blocked', 'review']
export const DOC_KINDS = ['background', 'plan', 'progress']
export const BACKGROUND_SECTIONS = ['问题', '目标', '约束', '相关引用']
export const PLAN_SECTIONS = ['已产出的思路', '选定方案', '备选与取舍', '交互逻辑', '关键决策', '未决问题']
export const PLACEHOLDERS = new Set(['', '-', '—', '待补充', '待定', 'TBD', 'TODO', 'N/A'])
export const MAX_TITLE = 60
export const MAX_DOC_BYTES = 64 * 1024
export const MAX_DOC_TOTAL_BYTES = 256 * 1024

/** Typed domain failure carried to the API/tool error mapper. */
export class BoardError extends Error {
  /**
   * @param {string} code - stable code such as `invalid_input`.
   * @param {string} message - model/user readable message.
   * @param {Record<string, unknown>} [details] - recoverable fields.
   */
  constructor(code, message, details = undefined) {
    super(message)
    this.name = 'BoardError'
    this.code = code
    this.details = details
  }
}

const UI_TRANSITIONS = {
  todo: ['in_progress', 'done', 'abandoned'],
  in_progress: ['todo', 'blocked', 'review', 'done', 'abandoned'],
  blocked: ['in_progress', 'abandoned'],
  review: ['done', 'in_progress', 'abandoned'],
  done: ['in_progress'],
  abandoned: ['todo'],
}

const AI_TRANSITIONS = {
  todo: ['in_progress', 'abandoned'],
  in_progress: ['blocked', 'review', 'abandoned'],
  blocked: ['in_progress', 'abandoned'],
  review: ['in_progress', 'abandoned'],
  done: [],
  abandoned: [],
}

/**
 * @param {'user'|'ai'} actor - who requests the transition.
 * @param {string} from - current status.
 * @param {string} to - target status.
 * @returns {boolean}
 */
export function canTransition(actor, from, to) {
  if (from === to) return true
  const table = actor === 'ai' ? AI_TRANSITIONS : UI_TRANSITIONS
  return (table[from] ?? []).includes(to)
}

/**
 * @param {'user'|'ai'} actor
 * @param {string} from
 * @param {string} to
 */
export function assertTransition(actor, from, to) {
  if (canTransition(actor, from, to)) return
  const table = actor === 'ai' ? AI_TRANSITIONS : UI_TRANSITIONS
  throw new BoardError('INVALID_TRANSITION', `Cannot move ${from} -> ${to} as ${actor}`, {
    current: from,
    allowed: table[from] ?? [],
  })
}

/** @param {string} id */
export function isTaskId(id) {
  return typeof id === 'string' && /^T-\d{4,}$/.test(id)
}

/** @param {number} n */
export function taskId(n) {
  return `T-${String(n).padStart(4, '0')}`
}

/** @param {string} taskIdValue @param {string} kind */
export function docPath(taskIdValue, kind) {
  return `docs/${taskIdValue}/${kind}.md`
}

/** @param {string} content */
export function hashContent(content) {
  return `sha256:${createHash('sha256').update(content, 'utf8').digest('hex')}`
}

/** @param {string} content */
export function byteLength(content) {
  return Buffer.byteLength(content, 'utf8')
}

/**
 * @param {string} taskIdValue
 * @param {string} kind
 * @param {string} content
 * @param {string} now
 */
export function docRef(taskIdValue, kind, content, now) {
  const title = kind === 'background' ? '背景' : kind === 'plan' ? '方案' : kind === 'progress' ? '进展' : '备注'
  return {
    kind,
    title,
    path: docPath(taskIdValue, kind),
    updatedAt: now,
    bytes: byteLength(content),
    hash: hashContent(content),
  }
}

/** @param {'background'|'plan'|'progress'} kind */
export function docTemplate(kind) {
  if (kind === 'background') {
    return '# 背景\n\n## 问题\n\n## 目标\n\n## 约束\n\n## 相关引用\n'
  }
  if (kind === 'plan') {
    return '# 方案\n\n## 已产出的思路\n\n## 选定方案\n\n## 备选与取舍\n\n## 交互逻辑\n\n## 关键决策\n\n## 未决问题\n'
  }
  return '# 进展\n\n'
}

/**
 * @param {{workspaceId?: string, name?: string}} [project]
 */
export function emptyBoard(project = {}) {
  return {
    version: BOARD_VERSION,
    project: { workspaceId: project.workspaceId ?? '', name: project.name ?? '' },
    revision: 0,
    nextTaskNumber: 1,
    tags: {},
    tasks: [],
    map: null,
    milestones: [],
    milestoneSessions: {},
    milestonePlans: {},
    milestonePrs: {},
  }
}

/** @param {unknown} value @returns {{path: string, title: string, linkedAt: string, updatedAt: string} | null} */
export function normalizeProjectMap(value) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object') return null
  const raw = /** @type {Record<string, unknown>} */ (value)
  const path = typeof raw.path === 'string' ? raw.path.trim() : ''
  if (path.length === 0) return null
  return {
    path,
    title: typeof raw.title === 'string' ? raw.title : '',
    linkedAt: typeof raw.linkedAt === 'string' ? raw.linkedAt : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  }
}

/** @param {ReturnType<typeof emptyBoard>} board @param {{path: string, title?: string}} input @param {{now?: string}} [options] */
export function setProjectMap(board, input, options = {}) {
  const path = typeof input.path === 'string' ? input.path.trim() : ''
  if (path.length === 0) throw new BoardError('invalid_input', 'map path is required')
  const now = options.now ?? new Date().toISOString()
  return {
    ...board,
    revision: board.revision + 1,
    map: {
      path,
      title: typeof input.title === 'string' ? input.title : '',
      linkedAt: board.map?.path === path ? board.map.linkedAt : now,
      updatedAt: now,
    },
  }
}

/** @param {ReturnType<typeof emptyBoard>} board */
export function clearProjectMap(board) {
  if (board.map === null) return board
  return { ...board, revision: board.revision + 1, map: null }
}

/**
 * Session bindings for milestone work packages. This is a local link between an
 * external work item and a Session — never a copy of the item's state.
 * @param {unknown} value
 */
export function normalizeMilestoneSessions(value) {
  if (value === null || typeof value !== 'object') return {}
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof key !== 'string' || key === '') continue
    if (entry === null || typeof entry !== 'object') continue
    const sessionId = typeof entry.sessionId === 'string' ? entry.sessionId : ''
    if (sessionId === '') continue
    out[key] = { sessionId, createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : '' }
  }
  return out
}

/**
 * Bind a Session to one work package. Repeated calls with the same key replace
 * the previous binding instead of accumulating.
 * @param {ReturnType<typeof emptyBoard>} board
 * @param {string} key
 * @param {string} sessionId
 * @param {{now?: string}} [options]
 */
export function setMilestoneSession(board, key, sessionId, options = {}) {
  if (typeof key !== 'string' || key === '') throw new BoardError('invalid_input', 'session key is required')
  if (typeof sessionId !== 'string' || sessionId === '') throw new BoardError('invalid_input', 'sessionId is required')
  return {
    ...board,
    revision: board.revision + 1,
    milestoneSessions: {
      ...board.milestoneSessions,
      [key]: { sessionId, createdAt: options.now ?? new Date().toISOString() },
    },
  }
}

/** @param {ReturnType<typeof emptyBoard>} board @param {string} key */
export function clearMilestoneSession(board, key) {
  if (board.milestoneSessions[key] === undefined) return board
  const next = { ...board.milestoneSessions }
  delete next[key]
  return { ...board, revision: board.revision + 1, milestoneSessions: next }
}

/**
 * Local links from a work package to a PR created for it. Like Session
 * bindings this is a pointer, not a copy of issue/PR state: title, draft,
 * checks and review are read from GitHub.
 * @param {unknown} value
 */
export function normalizeMilestonePrs(value) {
  if (value === null || typeof value !== 'object') return {}
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof key !== 'string' || key === '') continue
    if (entry === null || typeof entry !== 'object') continue
    const number = entry.number
    const url = typeof entry.url === 'string' ? entry.url.trim() : ''
    if (!Number.isInteger(number) || number <= 0 || url === '') continue
    out[key] = {
      number,
      url,
      createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : '',
    }
  }
  return out
}

/**
 * Link one work package to the PR just created for it.
 * @param {ReturnType<typeof emptyBoard>} board
 * @param {string} key
 * @param {{number: number, url: string, createdAt?: string}} pr
 * @param {{now?: string}} [options]
 */
export function setMilestonePr(board, key, pr, options = {}) {
  if (typeof key !== 'string' || key === '') throw new BoardError('invalid_input', 'milestone key is required')
  if (pr === null || typeof pr !== 'object' || !Number.isInteger(pr.number) || pr.number <= 0) {
    throw new BoardError('invalid_input', 'pr number must be a positive integer')
  }
  const url = typeof pr.url === 'string' ? pr.url.trim() : ''
  if (url === '') throw new BoardError('invalid_input', 'pr url is required')
  return {
    ...board,
    revision: board.revision + 1,
    milestonePrs: {
      ...(board.milestonePrs ?? {}),
      [key]: {
        number: pr.number,
        url,
        createdAt: options.now ?? pr.createdAt ?? new Date().toISOString(),
      },
    },
  }
}

/** @param {ReturnType<typeof emptyBoard>} board @param {string} key */
export function clearMilestonePr(board, key) {
  const prs = board.milestonePrs ?? {}
  if (prs[key] === undefined) return board
  const next = { ...prs }
  delete next[key]
  return { ...board, revision: board.revision + 1, milestonePrs: next }
}

export const MAX_PLAN_NOTE = 2000

/**
 * Local execution plan for one milestone: the total WP order an agent or the
 * user decided on. This is a board-local decision, never issue state; syncs
 * keep it and the view validates it against the current snapshot.
 * @param {unknown} value
 */
export function normalizeMilestonePlans(value) {
  if (value === null || typeof value !== 'object') return {}
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof key !== 'string' || key === '') continue
    if (entry === null || typeof entry !== 'object') continue
    const order = Array.isArray(entry.order)
      ? entry.order.filter((id) => typeof id === 'string' && id !== '').slice(0, MAX_ISSUES)
      : []
    if (order.length === 0) continue
    out[key] = {
      version: 1,
      order,
      note: typeof entry.note === 'string' ? entry.note.slice(0, MAX_PLAN_NOTE) : '',
      source: entry.source === 'user' || entry.source === 'agent' ? entry.source : '',
      updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : '',
    }
    if (Object.keys(out).length >= MAX_MILESTONES) break
  }
  return out
}

/**
 * Store one validated plan. The service validates the order against the
 * snapshot first; this helper only enforces the stored shape.
 * @param {ReturnType<typeof emptyBoard>} board
 * @param {string} key
 * @param {string[]} order
 * @param {{source?: 'agent'|'user', note?: string, now?: string}} [options]
 */
export function setMilestonePlan(board, key, order, options = {}) {
  if (typeof key !== 'string' || key === '') throw new BoardError('invalid_input', 'milestone key is required')
  if (!Array.isArray(order) || order.length === 0) throw new BoardError('invalid_input', 'plan order is required')
  const normalized = order.map((id) => typeof id === 'string' ? id.trim() : '')
  if (normalized.some((id) => id === '')) throw new BoardError('invalid_input', 'plan order must contain only WP ids')
  return {
    ...board,
    revision: board.revision + 1,
    milestonePlans: {
      ...(board.milestonePlans ?? {}),
      [key]: {
        version: 1,
        order: normalized.slice(0, MAX_ISSUES),
        note: typeof options.note === 'string' ? options.note.trim().slice(0, MAX_PLAN_NOTE) : '',
        source: options.source === 'user' ? 'user' : 'agent',
        updatedAt: options.now ?? new Date().toISOString(),
      },
    },
  }
}

/** @param {ReturnType<typeof emptyBoard>} board @param {string} key */
export function clearMilestonePlan(board, key) {
  const plans = board.milestonePlans ?? {}
  if (plans[key] === undefined) return board
  const next = { ...plans }
  delete next[key]
  return { ...board, revision: board.revision + 1, milestonePlans: next }
}

/**
 * Upsert one milestone snapshot into the registry. GitHub is the source of
 * truth, so this only replaces a cache; every derived field is recomputed on read.
 * @param {ReturnType<typeof emptyBoard>} board
 * @param {unknown} snapshot
 */
export function setMilestoneSnapshot(board, snapshot) {
  const normalized = normalizeMilestone(snapshot)
  if (normalized === null) throw new BoardError('invalid_input', 'milestone snapshot is invalid')
  const key = milestoneKey(normalized)
  const rest = board.milestones.filter((item) => milestoneKey(item) !== key)
  return { ...board, revision: board.revision + 1, milestones: [normalized, ...rest].slice(0, MAX_MILESTONES) }
}

/**
 * Remove one linked milestone, or every milestone when no key is given.
 * @param {ReturnType<typeof emptyBoard>} board
 * @param {string} [key]
 */
export function clearMilestone(board, key) {
  const nextMilestones = key === undefined ? [] : board.milestones.filter((item) => milestoneKey(item) !== key)
  const nextPlans = { ...(board.milestonePlans ?? {}) }
  const nextPrs = { ...(board.milestonePrs ?? {}) }
  if (key === undefined) {
    for (const planKey of Object.keys(nextPlans)) delete nextPlans[planKey]
    for (const prKey of Object.keys(nextPrs)) delete nextPrs[prKey]
  } else {
    delete nextPlans[key]
    for (const prKey of Object.keys(nextPrs)) {
      if (prKey.startsWith(`${key}:`)) delete nextPrs[prKey]
    }
  }
  const changed = nextMilestones.length !== board.milestones.length
    || Object.keys(nextPlans).length !== Object.keys(board.milestonePlans ?? {}).length
    || Object.keys(nextPrs).length !== Object.keys(board.milestonePrs ?? {}).length
  if (!changed) return board
  return { ...board, revision: board.revision + 1, milestones: nextMilestones, milestonePlans: nextPlans, milestonePrs: nextPrs }
}

/** @param {unknown} value @param {string} [label] */
function stringValue(value, label) {
  if (typeof value !== 'string') throw new BoardError('BOARD_CORRUPT', `${label} must be a string`)
  return value
}

/** @param {unknown} value @returns {string[]} */
export function normalizeTags(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const tag = item.trim()
    if (tag.length === 0 || tag.length > 48) continue
    if (!out.includes(tag)) out.push(tag)
  }
  return out
}

/** @param {unknown} value @returns {'P0'|'P1'|'P2'|null} */
export function normalizePriority(value) {
  if (value === 'P0' || value === 'P1' || value === 'P2') return value
  return null
}

/**
 * @param {unknown} origin
 * @param {string} now
 */
function normalizeOrigin(origin, now) {
  if (typeof origin === 'object' && origin !== null) {
    if (origin.kind === 'board') return { kind: 'board', at: typeof origin.at === 'string' ? origin.at : now }
    if (origin.kind === 'session' && typeof origin.sessionId === 'string') {
      return {
        kind: 'session',
        sessionId: origin.sessionId,
        ...(typeof origin.title === 'string' ? { title: origin.title } : {}),
        ...(typeof origin.seq === 'number' ? { seq: origin.seq } : {}),
        at: typeof origin.at === 'string' ? origin.at : now,
      }
    }
  }
  return { kind: 'board', at: now }
}

/**
 * @param {unknown} session
 * @returns {{id: string, title?: string} | null}
 */
export function normalizeSession(session) {
  if (typeof session !== 'object' || session === null) return null
  if (typeof session.id !== 'string' || session.id.length === 0) return null
  return {
    id: session.id,
    ...(typeof session.title === 'string' && session.title.length > 0 ? { title: session.title } : {}),
  }
}

/**
 * @param {unknown} entry
 * @returns {Record<string, unknown>}
 */
function normalizeHistoryEntry(entry) {
  if (typeof entry !== 'object' || entry === null) return {}
  return {
    at: typeof entry.at === 'string' ? entry.at : '',
    by: entry.by === 'user' ? 'user' : 'ai',
    kind: typeof entry.kind === 'string' ? entry.kind : 'update',
    ...(typeof entry.from === 'string' ? { from: entry.from } : {}),
    ...(typeof entry.to === 'string' ? { to: entry.to } : {}),
    ...(typeof entry.note === 'string' && entry.note.length > 0 ? { note: entry.note } : {}),
  }
}

/**
 * @param {unknown} raw
 * @param {string} now
 */
export function normalizeTask(raw, now = new Date().toISOString()) {
  if (typeof raw !== 'object' || raw === null) throw new BoardError('BOARD_CORRUPT', 'task must be an object')
  const id = stringValue(raw.id, 'task.id')
  if (!isTaskId(id)) throw new BoardError('BOARD_CORRUPT', `invalid task id ${id}`)
  const status = stringValue(raw.status, 'task.status')
  if (!STATUSES.includes(status)) throw new BoardError('BOARD_CORRUPT', `invalid status ${status}`)
  const docs = Array.isArray(raw.docs) ? raw.docs.flatMap((doc) => {
    if (typeof doc !== 'object' || doc === null) return []
    if (!DOC_KINDS.includes(doc.kind)) return []
    return [{
      kind: doc.kind,
      title: typeof doc.title === 'string' ? doc.title : doc.kind,
      path: typeof doc.path === 'string' ? doc.path : docPath(id, doc.kind),
      updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : now,
      bytes: typeof doc.bytes === 'number' ? doc.bytes : 0,
      hash: typeof doc.hash === 'string' ? doc.hash : '',
    }]
  }) : []
  return {
    id,
    title: stringValue(raw.title, 'task.title'),
    description: typeof raw.description === 'string' ? raw.description : '',
    status,
    tags: normalizeTags(raw.tags),
    priority: normalizePriority(raw.priority),
    order: typeof raw.order === 'number' && Number.isFinite(raw.order) ? raw.order : 0,
    session: normalizeSession(raw.session),
    origin: normalizeOrigin(raw.origin, now),
    docs,
    blockedReason: typeof raw.blockedReason === 'string' ? raw.blockedReason : null,
    history: Array.isArray(raw.history) ? raw.history.map(normalizeHistoryEntry).filter((entry) => entry.at !== '') : [],
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
    createdBy: raw.createdBy === 'user' ? 'user' : 'ai',
  }
}

/**
 * @param {unknown} raw
 * @param {{workspaceId?: string, name?: string}} [project]
 */
export function normalizeBoard(raw, project = {}) {
  if (raw === undefined || raw === null) return emptyBoard(project)
  if (typeof raw !== 'object') throw new BoardError('BOARD_CORRUPT', 'board must be an object')
  const version = typeof raw.version === 'number' ? raw.version : BOARD_VERSION
  if (version > BOARD_VERSION) {
    throw new BoardError('BOARD_CORRUPT', `board version ${version} is newer than supported ${BOARD_VERSION}`)
  }
  const tasks = Array.isArray(raw.tasks) ? raw.tasks.map((task) => normalizeTask(task)) : []
  const tags = typeof raw.tags === 'object' && raw.tags !== null ? raw.tags : {}
  return {
    version: BOARD_VERSION,
    project: {
      workspaceId: typeof raw.project?.workspaceId === 'string' ? raw.project.workspaceId : (project.workspaceId ?? ''),
      name: typeof raw.project?.name === 'string' ? raw.project.name : (project.name ?? ''),
    },
    revision: typeof raw.revision === 'number' ? raw.revision : 0,
    nextTaskNumber: typeof raw.nextTaskNumber === 'number' ? raw.nextTaskNumber : tasks.length + 1,
    tags,
    tasks,
    map: normalizeProjectMap(raw.map),
    milestones: normalizeMilestones(raw.milestones ?? raw.milestone ?? null),
    milestoneSessions: normalizeMilestoneSessions(raw.milestoneSessions),
    milestonePlans: normalizeMilestonePlans(raw.milestonePlans),
    milestonePrs: normalizeMilestonePrs(raw.milestonePrs),
  }
}

/** @param {{tasks: Array<{status: string, order: number}>}} board @param {string} status */
function nextOrder(board, status) {
  const orders = board.tasks.filter((task) => task.status === status).map((task) => task.order)
  return orders.length === 0 ? 0 : Math.max(...orders) + 1
}

/** @param {{tasks: Array<{status: string}>}} board */
export function countByStatus(board) {
  /** @type {Record<string, number>} */
  const counts = Object.fromEntries(STATUSES.map((status) => [status, 0]))
  for (const task of board.tasks) counts[task.status] = (counts[task.status] ?? 0) + 1
  return counts
}

/**
 * @param {unknown} input
 * @param {string} now
 * @returns {{title: string, description: string, status: string, tags: string[], priority: 'P0'|'P1'|'P2'|null, session: {id: string, title?: string} | null, origin: Record<string, unknown>, blockedReason: string | null, note: string | undefined}}
 */
function normalizeCreateInput(input, now) {
  if (typeof input !== 'object' || input === null) throw new BoardError('invalid_input', 'input must be an object')
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (title.length === 0) throw new BoardError('invalid_input', 'title is required')
  if (title.length > MAX_TITLE) throw new BoardError('invalid_input', `title must be at most ${MAX_TITLE} characters`)
  const status = typeof input.status === 'string' ? input.status : 'todo'
  if (status !== 'todo' && status !== 'in_progress') {
    throw new BoardError('invalid_input', 'new task status must be todo or in_progress')
  }
  const session = normalizeSession(input.session)
  if (status === 'in_progress' && session === null) {
    throw new BoardError('invalid_input', 'in_progress requires a linked session')
  }
  return {
    title,
    description: typeof input.description === 'string' ? input.description.trim() : '',
    status,
    tags: normalizeTags(input.tags),
    priority: normalizePriority(input.priority),
    session,
    origin: normalizeOrigin(input.origin, now),
    blockedReason: typeof input.blockedReason === 'string' && input.blockedReason.trim().length > 0 ? input.blockedReason.trim() : null,
    note: typeof input.note === 'string' && input.note.trim().length > 0 ? input.note.trim() : undefined,
  }
}

/**
 * Create one task on a cloned board.
 * @param {ReturnType<typeof emptyBoard>} board
 * @param {unknown} input
 * @param {{actor?: 'user'|'ai', now?: string, docs?: Array<Record<string, unknown>>}} [options]
 */
export function createTask(board, input, options = {}) {
  const actor = options.actor ?? 'ai'
  const now = options.now ?? new Date().toISOString()
  const normalized = normalizeCreateInput(input, now)
  const next = structuredClone(board)
  const number = next.nextTaskNumber
  const id = taskId(number)
  next.nextTaskNumber = number + 1
  const created = {
    id,
    title: normalized.title,
    description: normalized.description,
    status: normalized.status,
    tags: normalized.tags,
    priority: normalized.priority,
    order: nextOrder(next, normalized.status),
    session: normalized.session,
    origin: normalized.origin,
    docs: [],
    blockedReason: normalized.blockedReason,
    history: [{
      at: now,
      by: actor,
      kind: 'create',
      to: normalized.status,
      ...(normalized.note === undefined ? {} : { note: normalized.note }),
    }],
    createdAt: now,
    updatedAt: now,
    createdBy: actor,
  }
  next.tasks.push(created)
  next.revision = board.revision + 1
  return { board: next, task: created }
}

/**
 * @param {ReturnType<typeof emptyBoard>} board
 * @param {string} id
 */
export function getTask(board, id) {
  const task = board.tasks.find((item) => item.id === id)
  if (task === undefined) throw new BoardError('not_found', `task ${id} not found`, { id })
  return task
}

/** @param {string} current @param {string} now */
export function stampAfter(current, now) {
  const c = Date.parse(current)
  const n = Date.parse(now)
  if (Number.isFinite(c) && Number.isFinite(n) && n <= c) return new Date(c + 1).toISOString()
  return now
}

/**
 * @param {ReturnType<typeof emptyBoard>} board
 * @param {string} id
 * @param {Record<string, unknown>} patch
 * @param {{actor?: 'user'|'ai', now?: string}} [options]
 */
export function updateTask(board, id, patch, options = {}) {
  const actor = options.actor ?? 'ai'
  const now = options.now ?? new Date().toISOString()
  if (typeof patch !== 'object' || patch === null) throw new BoardError('invalid_input', 'patch must be an object')
  const next = structuredClone(board)
  const task = getTask(next, id)
  const stamp = stampAfter(task.updatedAt, now)
  if (typeof patch.expectedUpdatedAt === 'string' && patch.expectedUpdatedAt !== task.updatedAt) {
    throw new BoardError('conflict', 'task changed; call task_view and retry', {
      id,
      currentUpdatedAt: task.updatedAt,
    })
  }
  const before = {
    status: task.status,
    session: JSON.stringify(task.session),
    title: task.title,
    description: task.description,
    tags: JSON.stringify(task.tags),
    priority: task.priority,
    blockedReason: task.blockedReason,
  }
  const note = typeof patch.note === 'string' && patch.note.trim().length > 0 ? patch.note.trim() : undefined
  if (typeof patch.title === 'string') {
    const title = patch.title.trim()
    if (title.length === 0) throw new BoardError('invalid_input', 'title is required')
    if (title.length > MAX_TITLE) throw new BoardError('invalid_input', `title must be at most ${MAX_TITLE} characters`)
    task.title = title
  }
  if (typeof patch.description === 'string') task.description = patch.description.trim()
  if (patch.tags !== undefined) task.tags = normalizeTags(patch.tags)
  if (patch.priority !== undefined) task.priority = normalizePriority(patch.priority)
  if (patch.origin !== undefined) task.origin = normalizeOrigin(patch.origin, now)
  if (patch.session !== undefined) {
    if (patch.session === null) task.session = null
    else task.session = normalizeSession(patch.session)
  }
  if (patch.status !== undefined) {
    if (typeof patch.status !== 'string' || !STATUSES.includes(patch.status)) {
      throw new BoardError('invalid_input', `invalid status ${String(patch.status)}`)
    }
    assertTransition(actor, task.status, patch.status)
    if (patch.status === 'blocked') {
      const reason = typeof patch.blockedReason === 'string' ? patch.blockedReason.trim() : (task.blockedReason ?? '')
      if (reason.length === 0) throw new BoardError('invalid_input', 'blocked requires blockedReason')
      task.blockedReason = reason
    } else if (task.status === 'blocked' && patch.status !== 'blocked') {
      task.blockedReason = null
    }
    if (task.status === 'review' && patch.status === 'in_progress' && note === undefined) {
      throw new BoardError('invalid_input', 'review -> in_progress requires note')
    }
    task.status = patch.status
  }
  if (patch.blockedReason !== undefined) {
    task.blockedReason = typeof patch.blockedReason === 'string' && patch.blockedReason.trim().length > 0
      ? patch.blockedReason.trim()
      : null
  }
  if (task.status === 'in_progress' && task.session === null) {
    throw new BoardError('invalid_input', 'in_progress requires a linked session')
  }
  if (task.status === 'blocked' && (task.blockedReason ?? '').length === 0) {
    throw new BoardError('invalid_input', 'blocked requires blockedReason')
  }
  const changed = task.status !== before.status
    || JSON.stringify(task.session) !== before.session
    || task.title !== before.title
    || task.description !== before.description
    || JSON.stringify(task.tags) !== before.tags
    || task.priority !== before.priority
    || task.blockedReason !== before.blockedReason
    || note !== undefined
  if (changed) {
    task.history.push({
      at: stamp,
      by: actor,
      kind: task.status !== before.status ? 'status' : 'update',
      ...(task.status !== before.status ? { from: before.status, to: task.status } : {}),
      ...(note === undefined ? {} : { note }),
    })
    task.updatedAt = stamp
    next.revision = board.revision + 1
  }
  return { board: next, task }
}

/**
 * @param {ReturnType<typeof emptyBoard>} board
 * @param {string} id
 * @param {{id: string, title?: string}} session
 * @param {{start?: boolean, actor?: 'user'|'ai', now?: string}} [options]
 */
export function bindSession(board, id, session, options = {}) {
  const actor = options.actor ?? 'user'
  const now = options.now ?? new Date().toISOString()
  const normalized = normalizeSession(session)
  if (normalized === null) throw new BoardError('invalid_input', 'session id is required')
  // Link first so a start transition sees a non-null session.
  let next = updateTask(board, id, { session: normalized }, { actor, now }).board
  if (options.start !== true) return { board: next, task: getTask(next, id) }
  let current = getTask(next, id)
  if (current.status === 'abandoned') {
    next = updateTask(next, id, { status: 'todo', note: 'restore before start' }, { actor, now }).board
    current = getTask(next, id)
  }
  if (current.status === 'done') {
    next = updateTask(next, id, { status: 'in_progress', note: 'reopen and start' }, { actor, now }).board
    current = getTask(next, id)
  }
  if (current.status !== 'in_progress') {
    next = updateTask(next, id, { status: 'in_progress', note: 'start' }, { actor, now }).board
    current = getTask(next, id)
  }
  return { board: next, task: current }
}

/**
 * Attach or replace one document ref on a cloned board.
 * @param {ReturnType<typeof emptyBoard>} board
 * @param {string} id
 * @param {ReturnType<typeof docRef>} ref
 * @param {{actor?: 'user'|'ai'}} [options]
 */
export function setTaskDoc(board, id, ref, options = {}) {
  const next = structuredClone(board)
  const task = getTask(next, id)
  const index = task.docs.findIndex((doc) => doc.kind === ref.kind)
  if (index >= 0) task.docs[index] = ref
  else task.docs.push(ref)
  task.updatedAt = ref.updatedAt
  task.history.push({ at: ref.updatedAt, by: options.actor ?? 'ai', kind: 'doc', note: `${ref.kind} updated` })
  next.revision = board.revision + 1
  return { board: next, task }
}

/**
 * @param {ReturnType<typeof emptyBoard>} board
 * @param {string} id
 * @param {{actor?: 'user'|'ai', now?: string}} [options]
 */
export function unbindSession(board, id, options = {}) {
  const actor = options.actor ?? 'user'
  const now = options.now ?? new Date().toISOString()
  const task = getTask(board, id)
  let next = board
  if (task.status === 'in_progress') {
    const target = options.targetStatus ?? 'todo'
    if (target !== 'todo' && target !== 'blocked') throw new BoardError('invalid_input', 'targetStatus must be todo or blocked')
    next = updateTask(next, id, { status: target, note: 'unbind session' }, { actor, now }).board
  }
  return updateTask(next, id, { session: null }, { actor, now })
}

/** @param {string} text @param {string[]} names */
function parseSections(text, names) {
  /** @type {Map<string, string[]>} */
  const contents = new Map(names.map((name) => [name, []]))
  /** @type {Set<string>} */
  const present = new Set()
  let current = null
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line)
    if (heading !== null) {
      const name = heading[1].replace(/[:：]\s*$/, '').trim()
      if (names.includes(name)) {
        current = name
        present.add(name)
      } else {
        current = null
      }
      continue
    }
    const alias = /^(问题|目标|约束|相关引用|已产出的思路|选定方案|备选与取舍|交互逻辑|关键决策|未决问题)[:：]\s*(.*)$/.exec(line)
    if (alias !== null) {
      current = alias[1]
      present.add(current)
      if (alias[2].trim().length > 0) contents.get(current)?.push(alias[2])
      continue
    }
    if (current !== null) contents.get(current)?.push(line)
  }
  /** @type {Record<string, {filled: boolean, present: boolean}>} */
  const sections = {}
  for (const name of names) {
    const body = (contents.get(name) ?? []).join('\n').trim()
    sections[name] = { present: present.has(name), filled: present.has(name) && !isPlaceholder(body) }
  }
  return sections
}

/** @param {string} value */
export function isPlaceholder(value) {
  const text = value.trim()
  if (text.length === 0) return true
  if (PLACEHOLDERS.has(text)) return true
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0)
  return lines.length > 0 && lines.every((line) => PLACEHOLDERS.has(line))
}

/**
 * Parse background/plan markdown and report capture completeness from facts.
 * @param {{background?: string, plan?: string}} docs
 */
export function captureReport(docs = {}) {
  const backgroundText = typeof docs.background === 'string' ? docs.background : ''
  const planText = typeof docs.plan === 'string' ? docs.plan : ''
  const background = parseSections(backgroundText, BACKGROUND_SECTIONS)
  const plan = parseSections(planText, PLAN_SECTIONS)
  const backgroundFilled = BACKGROUND_SECTIONS.filter((name) => background[name].filled)
  const planFilled = PLAN_SECTIONS.filter((name) => plan[name].filled)
  const openQuestions = planText.split(/\r?\n/).filter((line) => /^\s*[-*]\s*\[ \]/.test(line)).length
  const mvc = background['问题'].filled && background['目标'].filled
    && plan['选定方案'].filled && plan['未决问题'].present
  return {
    written: [
      ...(backgroundText.trim().length > 0 ? ['background'] : []),
      ...(planText.trim().length > 0 ? ['plan'] : []),
    ],
    missing: [
      ...(backgroundText.trim().length === 0 ? ['background'] : []),
      ...(planText.trim().length === 0 ? ['plan'] : []),
    ],
    sections: {
      background: {
        filled: backgroundFilled.length,
        total: BACKGROUND_SECTIONS.length,
        missing: BACKGROUND_SECTIONS.filter((name) => !background[name].filled),
      },
      plan: {
        filled: planFilled.length,
        total: PLAN_SECTIONS.length,
        missing: PLAN_SECTIONS.filter((name) => !plan[name].filled),
        openQuestions,
      },
    },
    mvc,
  }
}

/**
 * List projection for the board panel (no history/body).
 * @param {ReturnType<typeof normalizeTask>} task
 * @param {ReturnType<typeof captureReport>} [capture]
 */
export function taskSummary(task, capture) {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    tags: task.tags,
    priority: task.priority,
    order: task.order,
    session: task.session,
    originKind: task.origin.kind,
    docs: task.docs.map(({ kind, title, updatedAt, bytes }) => ({ kind, title, updatedAt, bytes })),
    ...(capture === undefined ? {} : { capture }),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  }
}

/**
 * @param {ReturnType<typeof normalizeTask>} task
 * @param {ReturnType<typeof captureReport>} [capture]
 */
export function taskDetail(task, capture) {
  return {
    ...taskSummary(task, capture),
    origin: task.origin,
    blockedReason: task.blockedReason,
    docs: task.docs.map(({ kind, title, path, updatedAt, bytes, hash }) => ({ kind, title, path, updatedAt, bytes, hash })),
    history: task.history.slice(-200),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    createdBy: task.createdBy,
  }
}

/**
 * @param {Array<{status: string, tags: string[], title: string, id: string, description: string, session: unknown}>} tasks
 * @param {{statuses?: string[], tags?: string[], query?: string, session?: 'any'|'linked'|'unlinked', tagMode?: 'and'|'or'}} [filters]
 */
export function filterTasks(tasks, filters = {}) {
  const statuses = Array.isArray(filters.statuses) && filters.statuses.length > 0 ? filters.statuses : null
  const tags = Array.isArray(filters.tags) ? filters.tags : []
  const query = typeof filters.query === 'string' ? filters.query.trim().toLowerCase() : ''
  const tagMode = filters.tagMode === 'or' ? 'or' : 'and'
  return tasks.filter((task) => {
    if (statuses !== null && !statuses.includes(task.status)) return false
    if (tags.length > 0) {
      const hit = tagMode === 'and' ? tags.every((tag) => task.tags.includes(tag)) : tags.some((tag) => task.tags.includes(tag))
      if (!hit) return false
    }
    if (query.length > 0) {
      const haystack = `${task.id}\n${task.title}\n${task.description}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    if (filters.session === 'linked' && task.session === null) return false
    if (filters.session === 'unlinked' && task.session !== null) return false
    return true
  })
}

/**
 * Longest registered Workspace whose canonical path contains the effective cwd.
 * @param {Array<{id: string, path: string, title?: string}>} workspaces
 * @param {string} cwd
 */
export function longestPrefix(workspaces, cwd) {
  const target = resolve(cwd)
  let best
  for (const workspace of workspaces) {
    const root = resolve(workspace.path)
    if (target === root || target.startsWith(root + sep)) {
      if (best === undefined || root.length > resolve(best.path).length) best = workspace
    }
  }
  return best
}

/** @param {string} now */
export function isStale(now) {
  return (value) => {
    if (typeof value !== 'string') return false
    const time = Date.parse(value)
    if (!Number.isFinite(time)) return false
    return Date.now() - time > 7 * 24 * 60 * 60 * 1000
  }
}
