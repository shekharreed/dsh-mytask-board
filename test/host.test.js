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
  const renamed = []
  const ctx = {
    get(name) {
      if (name === 'workspaceRegistry') {
        return {
          list: () => [{ id: 'ws-1', path: dir, title: 'test' }],
          get: (id) => id === 'ws-1' ? { id: 'ws-1', path: dir, title: 'test' } : undefined,
          resolveByPath: async () => ({ attachSession: async (id) => { attached.push(id) } }),
        }
      }
      if (name === 'workingDirectory') return { get: () => dir }
      if (name === 'sessions') return { get: (id) => id === 'session-1' ? session : created.get(id) }
      if (name === 'sessionController') {
        return {
          async create(request) {
            const id = request.sessionId ?? 'session-new'
            created.set(id, { id, seq: 0, header: { cwd: dir, delegationDepth: 0 } })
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
  const service = new TaskBoardService({ store, ctx })
  const project = service.resolveForAgent({ session })
  return { dir, store, service, project, session, created, attached, renamed }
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
  const { dir, service, project, created, attached, renamed } = await fixture()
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
    assert.deepEqual(attached, [result.session.sessionId])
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
