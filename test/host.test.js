/** Host store/service integration tests (local modules only). */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BoardStore } from '../src/host/store.js'
import { TaskBoardService } from '../src/host/service.js'
import { BoardError } from '../src/core/board.js'

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'task-board-'))
  const store = new BoardStore({ dataDirectory: '.dsh/tasks' })
  const session = {
    id: 'session-1',
    seq: 10,
    header: { cwd: dir, delegationDepth: 0 },
  }
  const created = new Map()
  const attached = []
  const detached = []
  const requests = []
  let blank = false
  const workspace = {
    id: 'ws-1',
    path: dir,
    title: 'test',
    sessionIds: [],
    async attachSession(id) {
      attached.push(id)
      if (!workspace.sessionIds.includes(id)) workspace.sessionIds.push(id)
    },
    async detachSession(id) {
      detached.push(id)
      workspace.sessionIds = workspace.sessionIds.filter((item) => item !== id)
    },
  }
  const ctx = {
    get(name) {
      if (name === 'workspaceRegistry') {
        return {
          list: () => [workspace],
          get: (id) => id === 'ws-1' ? workspace : undefined,
          resolveByPath: async () => workspace,
        }
      }
      if (name === 'workingDirectory') return { get: () => dir }
      if (name === 'sessions') return { get: (id) => id === 'session-1' ? session : created.get(id) }
      if (name === 'sessionQuery') {
        return {
          getListMetadata: () => ({ blank, lastPromptAt: blank ? null : 1 }),
          listSessions: async () => [{ header: { id: 'session-1', cwd: dir } }],
          readSession: async () => ({ events: [] }),
        }
      }
      if (name === 'sessionController') {
        return {
          async create(request) {
            requests.push(request)
            const id = request.sessionId ?? 'session-new'
            created.set(id, { id, seq: 0, header: { cwd: request.cwd ?? dir, delegationDepth: 0 } })
            return { sessionId: id, ...(request.agentPreset === undefined ? {} : { agentPreset: request.agentPreset }) }
          },
        }
      }
      if (name === 'sessionTitle') {
        return { rename: (target, title) => { renamed.push({ id: target.id, title }); return { title } } }
      }
      return undefined
    },
  }
  const renamed = []
  const service = new TaskBoardService({ store, ctx })
  const project = service.resolveForAgent({ session })
  return {
    dir, store, service, project, session, created, attached, detached, requests, renamed, workspace,
    setBlank: (value) => { blank = value },
  }
}

test('create: board + docs + capture, list state', async () => {
  const { dir, service, project } = await fixture()
  try {
    const created = await service.create(project, {
      title: '登录接口接入',
      tags: ['类型:test'],
      background: '## 问题\n登录是 mock\n## 目标\n接真实鉴权\n',
      plan: '## 选定方案\n路由层校验\n## 未决问题\n- [ ] 过期跳转\n',
    }, 'ai')
    assert.equal(created.task.id, 'T-0001')
    assert.equal(created.task.status, 'todo')
    assert.equal(created.capture.mvc, true)
    assert.deepEqual(created.task.docs.map((doc) => doc.kind), ['background', 'plan'])
    const board = JSON.parse(await readFile(join(dir, '.dsh/tasks/board.json'), 'utf8'))
    assert.equal(board.tasks[0].id, 'T-0001')
    assert.equal(board.revision, 3)
    const state = await service.state(project)
    assert.equal(state.tasks.length, 1)
    assert.equal(state.tasks[0].capture.mvc, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('concurrent creates do not lose tasks', async () => {
  const { dir, service, project } = await fixture()
  try {
    await Promise.all([
      service.create(project, { title: 'first' }, 'ai'),
      service.create(project, { title: 'second' }, 'ai'),
      service.create(project, { title: 'third' }, 'ai'),
    ])
    const state = await service.state(project)
    assert.equal(state.tasks.length, 3)
    assert.deepEqual(state.tasks.map((task) => task.id).sort(), ['T-0001', 'T-0002', 'T-0003'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('doc append/write conflict and progress write rejection', async () => {
  const { dir, service, project } = await fixture()
  try {
    const created = await service.create(project, { title: 'docs', background: '## 问题\nA\n## 目标\nB\n' }, 'ai')
    const appended = await service.writeDoc(project, created.task.id, { kind: 'progress', action: 'append', content: 'first', actor: 'ai' })
    assert.equal(appended.kind, 'progress')
    assert.ok(appended.bytes > 0)
    const read = await service.readDoc(project, created.task.id, 'background')
    await assert.rejects(
      () => service.writeDoc(project, created.task.id, { kind: 'background', action: 'write', content: 'replaced', expectedHash: 'wrong', actor: 'ai' }),
      (error) => error instanceof BoardError && error.code === 'conflict',
    )
    const replaced = await service.writeDoc(project, created.task.id, { kind: 'background', action: 'write', content: '## 问题\nC\n## 目标\nD\n', expectedHash: read.hash, actor: 'ai' })
    assert.notEqual(replaced.hash, read.hash)
    await assert.rejects(
      () => service.writeDoc(project, created.task.id, { kind: 'progress', action: 'write', content: 'overwrite', actor: 'ai' }),
      (error) => error instanceof BoardError && error.code === 'invalid_input',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('status: AI cannot done; UI can; conflict on stale updatedAt', async () => {
  const { dir, service, project } = await fixture()
  try {
    const created = await service.create(project, { title: 'status', session: { id: 'session-1' }, status: 'in_progress' }, 'ai')
    await assert.rejects(
      () => service.update(project, created.task.id, { status: 'done', expectedUpdatedAt: created.task.updatedAt }, 'ai'),
      (error) => error instanceof BoardError && error.code === 'INVALID_TRANSITION',
    )
    const done = await service.update(project, created.task.id, { status: 'done', expectedUpdatedAt: created.task.updatedAt }, 'user')
    assert.equal(done.task.status, 'done')
    await assert.rejects(
      () => service.update(project, created.task.id, { title: 'stale', expectedUpdatedAt: created.task.updatedAt }, 'ai'),
      (error) => error instanceof BoardError && error.code === 'conflict',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('bind: validates workspace and starts; session task lookup', async () => {
  const { dir, service, project } = await fixture()
  try {
    const created = await service.create(project, { title: 'bind' }, 'ai')
    const linked = await service.bind(project, created.task.id, 'session-1', { start: true, actor: 'user' })
    assert.equal(linked.task.status, 'in_progress')
    assert.equal(linked.task.session.id, 'session-1')
    const sessionTasks = await service.sessionTasks('session-1')
    assert.equal(sessionTasks.project.workspaceId, 'ws-1')
    assert.equal(sessionTasks.tasks[0].id, created.task.id)
    await assert.rejects(
      () => service.bind(project, created.task.id, 'missing', { actor: 'user' }),
      (error) => error instanceof BoardError && error.code === 'not_found',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('corrupt board is reported without overwrite', async () => {
  const { dir, service, project } = await fixture()
  try {
    await service.create(project, { title: 'x' }, 'ai')
    const boardPath = join(dir, '.dsh/tasks/board.json')
    const original = await readFile(boardPath, 'utf8')
    await writeFile(boardPath, '{ not json', 'utf8')
    await assert.rejects(
      () => service.state(project),
      (error) => error instanceof BoardError && error.code === 'BOARD_CORRUPT',
    )
    assert.equal(await readFile(boardPath, 'utf8'), '{ not json')
    await writeFile(boardPath, original, 'utf8')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})


test('createSession: task gets a dedicated Session, origin stays the caller', async () => {
  const { dir, service, project, created, attached, detached, requests, renamed, workspace } = await fixture()
  try {
    const result = await service.create(project, {
      title: '独立会话任务',
      origin: { kind: 'session', sessionId: 'session-1', title: '讨论会话', seq: 3, at: '2026-11-26T00:00:00.000Z' },
      background: '## 问题\nA\n## 目标\nB\n',
    }, 'ai', undefined, { createSession: true, agentPreset: 'default' })
    assert.equal(result.task.session.id, result.session.sessionId)
    assert.equal(result.task.session.title, 'T-0001 · 独立会话任务')
    assert.equal(result.task.origin.sessionId, 'session-1')
    assert.equal(result.task.status, 'todo')
    assert.ok(created.has(result.session.sessionId))
    assert.equal(requests[0].cwd, dir)
    assert.equal(requests[0].workspaceId, undefined)
    assert.deepEqual(attached, [])
    assert.deepEqual(detached, [result.session.sessionId])
    assert.equal(workspace.sessionIds.includes(result.session.sessionId), false)
    assert.equal(renamed[0].title, 'T-0001 · 独立会话任务')
    const originTasks = await service.sessionTasks('session-1')
    assert.equal(originTasks.tasks[0].relation, 'origin')
    assert.equal(originTasks.tasks[0].session.id, result.session.sessionId)
    const executionTasks = await service.sessionTasks(result.session.sessionId)
    assert.equal(executionTasks.tasks[0].relation, 'execution')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('reserved Session attaches to its Workspace on the first turn', async () => {
  const { dir, service, project, attached, detached, workspace } = await fixture()
  try {
    const task = await service.create(project, { title: 'attach on turn' }, 'ai')
    const result = await service.provisionForTask(project, task.task.id, { actor: 'user' })
    const sessionId = result.session.sessionId
    assert.ok(detached.includes(sessionId))
    assert.equal(workspace.sessionIds.includes(sessionId), false)
    await service.onTurnStart({ id: sessionId, header: { cwd: dir } })
    assert.deepEqual(attached, [sessionId])
    assert.ok(workspace.sessionIds.includes(sessionId))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('state releases a blank task Session attached by an older build', async () => {
  const { dir, service, project, attached, detached, workspace, setBlank } = await fixture()
  try {
    const task = await service.create(project, { title: 'legacy blank', session: { id: 'session-1' }, status: 'in_progress' }, 'user')
    workspace.sessionIds = ['session-1']
    setBlank(true)
    const state = await service.state(project)
    assert.equal(state.tasks[0].id, task.task.id)
    assert.ok(detached.includes('session-1'))
    assert.equal(workspace.sessionIds.includes('session-1'), false)
    // A used task Session must stay grouped with its Workspace.
    workspace.sessionIds = ['session-1']
    setBlank(false)
    await service.state(project)
    assert.ok(workspace.sessionIds.includes('session-1'))
    // A used Session detached by an earlier repair is re-grouped.
    workspace.sessionIds = []
    await service.state(project)
    assert.ok(workspace.sessionIds.includes('session-1'))
    assert.ok(attached.includes('session-1'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('startup repair detaches a legacy blank task Session', async () => {
  const { dir, service, project, detached, workspace, setBlank } = await fixture()
  try {
    await service.create(project, { title: 'legacy blank', session: { id: 'session-1' }, status: 'in_progress' }, 'user')
    workspace.sessionIds = ['session-1']
    setBlank(true)
    await service.repairReservedSessions()
    assert.ok(detached.includes('session-1'))
    assert.equal(workspace.sessionIds.includes('session-1'), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('New Session reuse cannot claim a reserved task Session', async () => {
  const { dir, service, project, workspace } = await fixture()
  try {
    const result = await service.create(project, { title: 'reserved' }, 'ai', undefined, { createSession: true })
    const reservedId = result.session.sessionId
    // The selection DSH's New Session flow performs: any blank Session that
    // is a Workspace member and shares its cwd is eligible for reuse.
    const eligibleBlank = (session) => session.blank && session.cwd === dir && workspace.sessionIds.includes(session.id)
    assert.equal(eligibleBlank({ id: reservedId, cwd: dir, blank: true }), false)
    workspace.sessionIds.push('session-user-blank')
    const userBlank = { id: 'session-user-blank', cwd: dir, blank: true }
    assert.equal([{ id: reservedId, cwd: dir, blank: true }, userBlank].find(eligibleBlank).id, 'session-user-blank')
    // Once the reserved Session actually starts, it is a normal non-blank
    // workspace conversation and still cannot be reused as a New Session.
    await service.onTurnStart({ id: reservedId, header: { cwd: dir } })
    assert.ok(workspace.sessionIds.includes(reservedId))
    assert.equal([{ id: reservedId, cwd: dir, blank: false }, userBlank].find(eligibleBlank).id, 'session-user-blank')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('provisionForTask: existing task gets a new Session', async () => {
  const { dir, service, project } = await fixture()
  try {
    const created = await service.create(project, { title: 'existing' }, 'ai')
    const result = await service.provisionForTask(project, created.task.id, { start: true, actor: 'user', agentPreset: 'default' })
    assert.equal(result.task.status, 'in_progress')
    assert.equal(result.task.session.title, 'T-0001 · existing')
    assert.ok(result.session.sessionId)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})


test('project map: link, read, unavailable file, and path guards', async () => {
  const { dir, service, project } = await fixture()
  try {
    await mkdir(join(dir, 'docs'), { recursive: true })
    await writeFile(join(dir, 'docs', 'map.html'), '<!doctype html><title>Map</title><p>hello</p>', 'utf8')
    const linked = await service.setMap(project, 'docs/map.html')
    assert.equal(linked.map.path, 'docs/map.html')
    assert.equal(linked.map.available, true)
    assert.equal(linked.map.title, 'map.html')
    const state = await service.state(project)
    assert.equal(state.map.path, 'docs/map.html')
    const read = await service.readMap(project)
    assert.match(read.content, /hello/)
    assert.equal(read.path, 'docs/map.html')

    await assert.rejects(() => service.setMap(project, '../outside.html'), (error) => error.code === 'invalid_input')
    await assert.rejects(() => service.setMap(project, 'docs/map.txt'), (error) => error.code === 'invalid_input')
    await assert.rejects(() => service.setMap(project, 'docs/missing.html'), (error) => error.code === 'not_found')

    await rm(join(dir, 'docs', 'map.html'))
    const missing = await service.state(project)
    assert.equal(missing.map.available, false)
    await assert.rejects(() => service.readMap(project), (error) => error.code === 'not_found')

    await service.clearMap(project)
    const cleared = await service.state(project)
    assert.equal(cleared.map, null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
