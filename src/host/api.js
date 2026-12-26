/**
 * HTTP surface on the shared `/api` carrier. Exact Fetch routes are owner-only
 * and authenticated by the carrier; no custom webServer resource is used.
 * @module dsh-mytask-board/api
 */

import { BoardError } from '../core/board.js'

const MAX_ACTION_BYTES = 256 * 1024
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
const HTML_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}

const API_CODES = {
  invalid_input: 'INVALID_INPUT',
  not_found: 'NOT_FOUND',
  conflict: 'CONFLICT',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  REVISION_CONFLICT: 'REVISION_CONFLICT',
  no_project: 'NO_PROJECT',
  doc_too_large: 'DOC_TOO_LARGE',
  map_too_large: 'MAP_TOO_LARGE',
  BOARD_CORRUPT: 'BOARD_CORRUPT',
  unavailable: 'UNAVAILABLE',
  subagent_session: 'INVALID_INPUT',
}

function json(request, body, status = 200) {
  return new Response(request.method === 'HEAD' ? null : JSON.stringify(body), { status, headers: JSON_HEADERS })
}

/** @param {string} value */
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char])
}

/** @param {Request} request @param {string} body @param {number} [status] */
function html(request, body, status = 200) {
  return new Response(request.method === 'HEAD' ? null : body, { status, headers: HTML_HEADERS })
}

/** @param {Request} request @param {unknown} error */
function htmlError(request, error) {
  const status = statusFor(error)
  const message = error instanceof Error ? error.message : 'The capability map could not be loaded.'
  return html(request, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Capability map unavailable</title></head><body style="margin:0;padding:32px;font:14px/1.6 system-ui,sans-serif;color:#334155;background:#f8fafc"><h1 style="font-size:18px;margin:0 0 8px">项目能力地图不可用</h1><p style="margin:0 0 6px">无法读取关联的 HTML 文件。</p><pre style="white-space:pre-wrap;word-break:break-word;background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:12px">${escapeHtml(message)}</pre></body></html>`, status)
}

function statusFor(error) {
  if (error instanceof BoardError) {
    if (typeof error.details?.status === 'number') return error.details.status
    switch (error.code) {
      case 'invalid_input':
      case 'no_project':
      case 'subagent_session':
        return 400
      case 'not_found':
        return 404
      case 'conflict':
      case 'REVISION_CONFLICT':
      case 'INVALID_TRANSITION':
        return 409
      case 'doc_too_large':
      case 'map_too_large':
        return 413
      case 'unavailable':
        return 502
      default:
        return 500
    }
  }
  return 500
}

function errorBody(error) {
  if (error instanceof BoardError) {
    return {
      code: API_CODES[error.code] ?? 'INTERNAL',
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    }
  }
  return { code: 'INTERNAL', message: 'The task board operation failed.' }
}

async function mapped(request, operation) {
  try {
    return json(request, { ok: true, ...(await operation()) })
  } catch (error) {
    return json(request, { ok: false, error: errorBody(error) }, statusFor(error))
  }
}

async function readAction(request) {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_ACTION_BYTES) {
    throw new BoardError('invalid_input', `action body exceeds ${MAX_ACTION_BYTES} bytes`, { status: 413 })
  }
  if (request.body === null) throw new BoardError('invalid_input', 'action body is required')
  const reader = request.body.getReader()
  let total = 0
  const chunks = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_ACTION_BYTES) {
      await reader.cancel()
      throw new BoardError('invalid_input', `action body exceeds ${MAX_ACTION_BYTES} bytes`, { status: 413 })
    }
    chunks.push(value)
  }
  const text = new TextDecoder().decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))))
  let body
  try {
    body = JSON.parse(text)
  } catch {
    throw new BoardError('invalid_input', 'action body must be valid JSON')
  }
  if (typeof body !== 'object' || body === null) throw new BoardError('invalid_input', 'action body must be an object')
  return body
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {import('./service.js').TaskBoardService} service
 */
export function registerApi(ctx, service) {
  ctx.inject(['connection'], (ctx) => {
    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/task-board/state',
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: (request) => mapped(request, async () => {
        const url = new URL(request.url)
        const workspaceId = url.searchParams.get('workspaceId')
        if (workspaceId === null || workspaceId.length === 0) throw new BoardError('invalid_input', 'workspaceId is required')
        const project = service.resolveById(workspaceId)
        return service.state(project)
      }),
    }), 'task-board: state route')

    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/task-board/doc',
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: (request) => mapped(request, async () => {
        const url = new URL(request.url)
        const workspaceId = url.searchParams.get('workspaceId')
        const taskId = url.searchParams.get('taskId')
        const kind = url.searchParams.get('kind')
        if (workspaceId === null || taskId === null || kind === null) {
          throw new BoardError('invalid_input', 'workspaceId, taskId, and kind are required')
        }
        const project = service.resolveById(workspaceId)
        return service.readDoc(project, taskId, kind)
      }),
    }), 'task-board: doc route')

    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/task-board/map',
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const url = new URL(request.url)
          const workspaceId = url.searchParams.get('workspaceId')
          if (workspaceId === null || workspaceId.length === 0) throw new BoardError('invalid_input', 'workspaceId is required')
          const project = service.resolveById(workspaceId)
          const map = await service.readMap(project)
          return html(request, map.content)
        } catch (error) {
          return htmlError(request, error)
        }
      },
    }), 'task-board: map route')

    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/task-board/session',
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: (request) => mapped(request, async () => {
        const url = new URL(request.url)
        const sessionId = url.searchParams.get('sessionId')
        if (sessionId === null || sessionId.length === 0) throw new BoardError('invalid_input', 'sessionId is required')
        return service.sessionTasks(sessionId)
      }),
    }), 'task-board: session route')

    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/task-board/action',
      methods: ['POST'],
      requestBody: 'streaming',
      fetch: (request) => mapped(request, async () => {
        const body = await readAction(request)
        const project = service.resolveById(body.workspaceId)
        const expectedRevision = typeof body.expectedRevision === 'number' ? body.expectedRevision : undefined
        const payload = typeof body.payload === 'object' && body.payload !== null ? body.payload : {}
        switch (body.action) {
          case 'task.create':
            return service.create(project, payload, 'user', expectedRevision, {
              createSession: payload.createSession === true,
              agentPreset: typeof payload.agentPreset === 'string' ? payload.agentPreset : undefined,
            })
          case 'task.update':
            return service.update(project, payload.id, { ...payload, expectedRevision }, 'user')
          case 'task.status':
            return service.update(project, payload.id, {
              status: payload.to,
              note: payload.note,
              blockedReason: payload.blockedReason,
              expectedUpdatedAt: payload.expectedUpdatedAt,
              expectedRevision,
            }, 'user')
          case 'map.set':
            return service.setMap(project, payload.path, 'user', expectedRevision)
          case 'map.clear':
            return service.clearMap(project, 'user', expectedRevision)
          case 'milestone.sync':
            return service.milestoneSync(project, payload, 'user', expectedRevision)
          case 'milestone.checkDesign':
            return service.milestoneCheckDesign(project)
          case 'milestone.prPlan':
            return service.milestonePrPlan(project, payload)
          case 'milestone.prCreate':
            return service.milestonePrCreate(project, payload)
          case 'worktree.batch':
            return payload.planId !== undefined
              ? service.worktreeBatchRun(project, payload)
              : service.worktreeBatchPlan(project, payload)
          case 'milestone.clean':
            return service.milestoneClean(project, {
              wp: payload.wp,
              dryRun: payload.dryRun === true,
            })
          case 'milestone.drop':
            return service.milestoneDrop(project, {
              wp: payload.wp,
              dryRun: payload.dryRun === true,
              expectedPath: typeof payload.expectedPath === 'string' ? payload.expectedPath : undefined,
            })
          case 'milestone.reclaim':
            return service.milestoneReclaim(project, {
              wp: payload.wp,
              dryRun: payload.dryRun === true,
              allowUnmerged: payload.allowUnmerged === true,
              removeBranch: payload.removeBranch === true,
              expectedPath: typeof payload.expectedPath === 'string' ? payload.expectedPath : undefined,
            })
          case 'milestone.start':
            return service.milestoneStart(project, payload)
          case 'milestone.claim':
            return service.milestoneClaim(project, payload)
          case 'milestone.session':
            return service.milestoneSession(project, payload)
          case 'milestone.brief':
            return service.milestoneBrief(project, payload)
          case 'milestone.clear':
            return service.milestoneClear(project, payload, 'user', expectedRevision)
          case 'milestone.plan':
            return service.milestonePlan(project, payload, 'user', expectedRevision)
          case 'doc.write':
          case 'doc.append':
            return service.writeDoc(project, payload.id, {
              kind: payload.kind,
              action: body.action === 'doc.append' ? 'append' : 'write',
              content: payload.content,
              expectedHash: payload.expectedHash,
              expectedRevision,
              actor: 'user',
            })
          case 'session.attach':
            return service.attachTaskSession(project, payload.id)
          case 'session.provision':
            return service.provisionForTask(project, payload.id, {
              start: payload.start === true,
              agentPreset: typeof payload.agentPreset === 'string' ? payload.agentPreset : undefined,
              expectedRevision,
              actor: 'user',
            })
          case 'session.bind':
            return service.bind(project, payload.id, payload.sessionId, {
              start: payload.start === true,
              expectedRevision,
              actor: 'user',
            })
          case 'session.unbind':
            return service.unbind(project, payload.id, {
              targetStatus: payload.targetStatus,
              expectedRevision,
              actor: 'user',
            })
          default:
            throw new BoardError('invalid_input', `unknown action ${String(body.action)}`)
        }
      }),
    }), 'task-board: action route')
  })
}
