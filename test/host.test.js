/** Host store/service integration tests (local modules only). */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BoardStore } from '../src/host/store.js'
import { TaskBoardService } from '../src/host/service.js'
import { BoardError, setMilestoneSession, setMilestoneSnapshot } from '../src/core/board.js'
import { buildSnapshot } from '../src/core/milestone.js'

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
  const directories = new Map()
  const moved = []
  let blank = false
  const headers = new Map([['session-1', { id: 'session-1', cwd: dir, createdAt: Date.now() }]])
  const events = new Map()
  const projections = new Map()
  let logReads = 0
  let failMove = false
  let failDetach = false
  let failAttach = false
  const workspace = {
    id: 'ws-1',
    path: dir,
    title: 'test',
    sessionIds: [],
    async attachSession(id) {
      if (failAttach) throw new Error('attach blocked')
      attached.push(id)
      if (!workspace.sessionIds.includes(id)) workspace.sessionIds.push(id)
    },
    async detachSession(id) {
      if (failDetach) throw new Error('detach blocked')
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
      if (name === 'workingDirectory') {
        return {
          get: (session) => directories.get(session.id) ?? dir,
          set: async (agent, path) => {
            if (failMove) throw new Error('move blocked')
            directories.set(agent.id ?? 'session-1', path)
            moved.push(path)
          },
        }
      }
      if (name === 'sessions') return { get: (id) => id === 'session-1' ? session : created.get(id) }
      if (name === 'sessionQuery') {
        return {
          getListMetadata: () => ({ blank, lastPromptAt: blank ? null : 1 }),
          listSessions: async () => [...headers.values()].map((header) => ({ header })),
          readSession: async (id) => { logReads += 1; return { events: events.get(id) ?? [] } },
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
          async resolveAgent(sessionId) {
            return { agent: { id: sessionId } }
          },
        }
      }
      if (name === 'sessionTitle') {
        return { rename: (target, title) => { renamed.push({ id: target.id, title }); return { title } } }
      }
      if (name === 'sessionProjectionCache') {
        return {
          cachedSnapshot(header, keys) {
            const cwd = projections.get(header.id)
            if (cwd === undefined) return undefined
            const values = {}
            for (const key of keys ?? []) if (key === 'workingDirectory') values.workingDirectory = cwd
            return { asOfSeq: 0, values }
          },
        }
      }
      return undefined
    },
  }
  const renamed = []
  const service = new TaskBoardService({ store, ctx })
  const project = service.resolveForAgent({ session })
  return {
    dir, store, service, project, session, created, attached, detached, requests, renamed, workspace, directories, moved,
    setBlank: (value) => { blank = value },
    setHeader: (id, header) => { headers.set(id, header) },
    setProjection: (id, cwd) => { projections.set(id, cwd) },
    getLogReads: () => logReads,
    setEvents: (id, list) => { events.set(id, list) },
    setFailMove: (value) => { failMove = value },
    setFailDetach: (value) => { failDetach = value },
    setFailAttach: (value) => { failAttach = value },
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


test('milestonePlan: validates, persists and clears a local execution plan', async () => {
  const { dir, store, service, project } = await fixture()
  try {
    const wpIssue = (number, wp, depends = []) => ({
      number,
      title: `[WP] ${wp}`,
      state: 'open',
      body: `\`\`\`yaml\nwp: ${wp}\ndepends: [${depends.join(', ')}]\nclause: AL-A-01\noracle: spec\n\`\`\``,
    })
    const snapshot = buildSnapshot([
      wpIssue(22, 'AL1-A'),
      wpIssue(23, 'AL1-B', ['AL1-A']),
      wpIssue(24, 'AL1-C', ['AL1-B']),
      wpIssue(50, 'AL1-D', ['AL1-C']),
    ], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: '2026-12-08T06:00:00.000Z' })
    await store.withBoard(project.path, service.meta(project), undefined, async (board) => ({ board: setMilestoneSnapshot(board, snapshot) }))
    const auto = await service.state(project)
    assert.equal(auto.milestones.length, 1)
    assert.equal(auto.milestones[0].orderSource, 'derived')
    const order = auto.milestones[0].wps.map((row) => row.wp)

    const applied = await service.milestonePlan(project, { repo: 'o/r', number: 1, order, note: 'AI plan' }, 'ai')
    assert.equal(applied.plan.status, 'applied')
    assert.equal(applied.plan.source, 'agent')
    assert.equal(applied.orderSource, 'plan')
    assert.deepEqual(applied.milestones[0].wps.map((row) => row.wp), order)
    const state = await service.state(project)
    assert.equal(state.milestones[0].plan.note, 'AI plan')

    const bad = [...order]
    const host = bad.indexOf('AL1-D')
    const first = bad.indexOf('AL1-A')
    ;[bad[host], bad[first]] = [bad[first], bad[host]]
    await assert.rejects(
      () => service.milestonePlan(project, { repo: 'o/r', number: 1, order: bad }, 'ai'),
      (error) => error.code === 'invalid_input' && Array.isArray(error.details?.issues),
    )

    const cleared = await service.milestonePlan(project, { repo: 'o/r', number: 1, clear: true }, 'user')
    assert.equal(cleared.plan, null)
    assert.equal(cleared.milestones[0].orderSource, 'derived')
    await assert.rejects(
      () => service.milestonePlan(project, { repo: 'o/r', number: 9, order }, 'ai'),
      (error) => error.code === 'not_found',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a new milestone Session is editable when the panel opens it', async () => {
  const { dir, service, project, attached, detached, created, moved, workspace } = await fixture()
  try {
    const provisioned = await service.provisionMilestoneSession(project, {
      wp: 'AL1-X-01',
      title: '[WP] AL1-X-01 · demo',
      cwd: join(dir, '.dsh', 'worktrees', 'al1-x-01'),
    })
    assert.equal(typeof provisioned.sessionId, 'string')
    assert.ok(moved.includes(join(dir, '.dsh', 'worktrees', 'al1-x-01')), 'the real directory move ran')
    assert.ok(attached.includes(provisioned.sessionId), 'the Session is attached to the Workspace')
    assert.deepEqual(detached, [], 'a Session the panel opens is never detached')
    assert.ok(workspace.sessionIds.includes(provisioned.sessionId))

    // C1: DSH renders a blank non-member composer inert. The board must never
    // hand the panel such a Session.
    const editable = (session) => !(session.blank && !workspace.sessionIds.includes(session.id))
    assert.equal(editable({ id: provisioned.sessionId, blank: true }), true)

    // The first turn keeps it a normal member.
    const session = created.get(provisioned.sessionId)
    assert.ok(session, 'the Session exists in the controller')
    await service.onTurnStart(session)
    assert.ok(workspace.sessionIds.includes(provisioned.sessionId))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('reconcileMilestoneSessions repairs blank bindings and detaches only orphans', async () => {
  const { dir, service, project, workspace, attached, detached, setBlank } = await fixture()
  try {
    const sessionId = 'session-1'
    const worktreeRoot = join(dir, '.dsh', 'worktrees')
    const headers = new Map([[sessionId, { id: sessionId, cwd: join(worktreeRoot, 'al1-x-01') }]])
    const board = { tasks: [], milestoneSessions: { 'o/r#1:AL1-X-01': { sessionId } } }
    await workspace.attachSession(sessionId)
    assert.ok(workspace.sessionIds.includes(sessionId))
    setBlank(true)
    // An older build detached blank bindings; loading the board repairs it,
    // because the panel is about to open that exact Session.
    await workspace.detachSession(sessionId)
    await service.reconcileMilestoneSessions(project, board, headers)
    assert.ok(workspace.sessionIds.includes(sessionId), 'a blank bound milestone Session is re-attached')

    setBlank(false)
    await service.reconcileMilestoneSessions(project, board, headers)
    assert.ok(workspace.sessionIds.includes(sessionId), 'a used bound milestone Session is attached')

    const orphanId = 'session-orphan'
    await workspace.attachSession(orphanId)
    const orphanHeaders = new Map([[orphanId, { id: orphanId, cwd: join(worktreeRoot, 'al1-x-02') }]])
    setBlank(true)
    await service.reconcileMilestoneSessions(project, { tasks: [], milestoneSessions: {} }, orphanHeaders)
    assert.equal(workspace.sessionIds.includes(orphanId), false, 'a blank orphan in a worktree is detached')
    assert.ok(detached.includes(orphanId))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

async function gitify(dir) {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }
  const run = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env })
  run('init', '-q', '-b', 'main')
  await writeFile(join(dir, '.gitignore'), '.dsh/\n')
  await writeFile(join(dir, 'a.txt'), 'a')
  run('add', '-A')
  run('commit', '-q', '-m', 'init')
  run('update-ref', 'refs/remotes/origin/main', 'HEAD')
  return { run, env }
}

/** A repo with one worktree at the configured path and one linked work package. */
async function reclaimFixture(options = {}) {
  const fx = await fixture()
  const git = await gitify(fx.dir)
  const worktree = join(fx.dir, '.dsh', 'worktrees', 'al1-a')
  git.run('worktree', 'add', '-q', worktree, '-b', 'wp/al1-a', 'main')
  if (options.commitInWorktree === true) {
    await writeFile(join(worktree, 'b.txt'), 'b')
    execFileSync('git', ['-C', worktree, 'add', '-A'], { env: git.env })
    execFileSync('git', ['-C', worktree, 'commit', '-q', '-m', 'work in progress'], { env: git.env })
  }
  if (options.dirty === true) await writeFile(join(worktree, 'a.txt'), 'dirty')

  const bound = options.bound ?? 'session-bound'
  await fx.store.withBoard(fx.project.path, fx.service.meta(fx.project), undefined, async (board) => {
    const withSnapshot = setMilestoneSnapshot(board, oneWorkPackage())
    return { board: setMilestoneSession(withSnapshot, 'o/r#1:AL1-A', bound) }
  })
  const old = Date.now() - 6 * 3600e3
  const add = (id, turns) => {
    fx.setHeader(id, { id, cwd: fx.dir, createdAt: old })
    const events = [{ type: 'workspace-root/change', data: { cwd: worktree } }]
    for (let index = 0; index < turns; index += 1) events.push({ type: 'turn/start', data: { turn: index + 1 } })
    fx.setEvents(id, events)
  }
  add('session-bound', options.boundTurns ?? 3)
  add('session-unbound', 16)
  add('session-blank', 0)
  if (options.blankBound === true) {
    await fx.store.withBoard(fx.project.path, fx.service.meta(fx.project), undefined, async (board) => ({
      board: setMilestoneSession(board, 'o/r#1:AL1-A', 'session-blank'),
    }))
  }
  return { ...fx, git, worktree }
}

function closedSnapshot() {
  return buildSnapshot([
    {
      number: 22,
      title: '[WP] AL1-A',
      state: 'closed',
      body: '```yaml\nwp: AL1-A\ndepends: []\nclause: AL-A-01\noracle: spec\n```',
    },
  ], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: '2026-12-08T06:00:00.000Z' })
}

test('closed work packages cannot start, claim a worktree or open a new session', async () => {
  const { dir, store, service, project } = await fixture()
  try {
    await store.withBoard(project.path, service.meta(project), undefined, async (board) => ({ board: setMilestoneSnapshot(board, closedSnapshot()) }))
    const closedError = (error) => error instanceof BoardError && error.code === 'invalid_input' && /已关闭/.test(error.message)
    await assert.rejects(() => service.milestoneStart(project, { wp: 'AL1-A' }), closedError)
    await assert.rejects(() => service.milestoneClaim(project, { wp: 'AL1-A' }), closedError)
    await assert.rejects(() => service.milestoneSession(project, { wp: 'AL1-A' }), closedError)
    const brief = await service.milestoneBrief(project, { wp: 'AL1-A' })
    assert.equal(brief.wp, 'AL1-A')
    assert.match(brief.markdown, /AL1-A/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a closed WP with a bound session opens that session and never creates another', async () => {
  const { dir, store, service, project, session } = await fixture()
  try {
    await store.withBoard(project.path, service.meta(project), undefined, async (board) => {
      const withSnapshot = setMilestoneSnapshot(board, closedSnapshot())
      return { board: setMilestoneSession(withSnapshot, 'o/r#1:AL1-A', session.id) }
    })
    const result = await service.milestoneSession(project, { wp: 'AL1-A' })
    assert.equal(result.sessionId, session.id)
    assert.equal(result.reused, true)
    assert.match(result.markdown, /AL1-A/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('provisionMilestoneSession: a failed move is reported and the Session stays editable', async () => {
  const { dir, service, project, detached, moved, workspace, setFailMove } = await fixture()
  try {
    setFailMove(true)
    const provisioned = await service.provisionMilestoneSession(project, {
      wp: 'AL1-X-02',
      title: '[WP] AL1-X-02 · demo',
      cwd: join(dir, '.dsh', 'worktrees', 'al1-x-02'),
    })
    assert.equal(typeof provisioned.warning, 'string')
    assert.match(provisioned.warning, /could not move/)
    assert.equal(moved.length, 0)
    // The panel opens this Session next: a failed move must not also cost it the
    // Workspace membership that makes the composer editable.
    assert.ok(workspace.sessionIds.includes(provisioned.sessionId))
    assert.deepEqual(detached, [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('provisionMilestoneSession: a failed attach is reported instead of a dead composer', async () => {
  const { dir, service, project, moved, setFailAttach } = await fixture()
  try {
    setFailAttach(true)
    const provisioned = await service.provisionMilestoneSession(project, {
      wp: 'AL1-X-03',
      title: '[WP] AL1-X-03 · demo',
      cwd: join(dir, '.dsh', 'worktrees', 'al1-x-03'),
    })
    assert.equal(typeof provisioned.warning, 'string')
    assert.match(provisioned.warning, /could not attach/)
    assert.ok(moved.includes(join(dir, '.dsh', 'worktrees', 'al1-x-03')))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('state retries the milestone Session reconcile on every board load', async () => {
  const { dir, service, project } = await fixture()
  try {
    let calls = 0
    const original = service.reconcileMilestoneSessions
    service.reconcileMilestoneSessions = async () => { calls += 1 }
    await service.state(project)
    assert.equal(calls, 1)
    service.reconcileMilestoneSessions = original
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('milestoneStart surfaces a failed Session move in warnings', async () => {
  const { dir, store, service, project, setFailMove } = await fixture()
  try {
    const snapshot = buildSnapshot([
      {
        number: 22,
        title: '[WP] AL1-A',
        state: 'open',
        body: '```yaml\nwp: AL1-A\ndepends: []\nclause: AL-A-01\noracle: spec\n```',
      },
    ], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: '2026-12-08T06:00:00.000Z' })
    await store.withBoard(project.path, service.meta(project), undefined, async (board) => ({ board: setMilestoneSnapshot(board, snapshot) }))
    await mkdir(join(dir, '.dsh', 'worktrees', 'al1-a'), { recursive: true })
    setFailMove(true)
    const result = await service.milestoneStart(project, { wp: 'AL1-A', worktree: false })
    assert.ok(result.warnings.some((item) => /could not move/.test(item)), 'the move failure is visible to the panel')
    assert.equal(result.worktree.exists, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('session.attach makes a reserved task Session editable before it is opened', async () => {
  const { dir, service, project, workspace } = await fixture()
  try {
    const created = await service.create(project, { title: 'attach on open' }, 'ai', undefined, { createSession: true })
    const sessionId = created.session.sessionId
    assert.equal(workspace.sessionIds.includes(sessionId), false, 'a dormant task Session starts outside the Workspace')

    const first = await service.attachTaskSession(project, created.task.id)
    assert.equal(first.sessionId, sessionId)
    assert.equal(first.attached, true)
    assert.ok(workspace.sessionIds.includes(sessionId), 'the panel attaches it before opening it')

    // Opening the same task again is a no-op, not a failure.
    const second = await service.attachTaskSession(project, created.task.id)
    assert.equal(second.attached, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a task Session the panel opened survives the next board load', async () => {
  const { dir, service, project, workspace, setBlank } = await fixture()
  try {
    const created = await service.create(project, { title: 'opened task' }, 'ai', undefined, { createSession: true })
    const sessionId = created.session.sessionId
    setBlank(true) // opened by the panel, still empty
    await service.attachTaskSession(project, created.task.id)
    assert.ok(workspace.sessionIds.includes(sessionId))

    // The board reload runs the task reconcile. It must not detach a Session
    // that may be on screen: that would freeze its composer mid-typing.
    await service.state(project)
    assert.ok(workspace.sessionIds.includes(sessionId), 'the Session on screen stays editable')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

function oneWorkPackage() {
  return buildSnapshot([
    {
      number: 22,
      title: '[WP] AL1-A',
      state: 'open',
      body: '```yaml\nwp: AL1-A\ndepends: []\nclause: AL-A-01\noracle: spec\n```',
    },
  ], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: '2026-12-08T06:00:00.000Z' })
}

test('milestone.start reuses a bound Session that is only persisted (cold after a restart)', async () => {
  const { dir, store, service, project, requests, moved, setHeader } = await fixture()
  try {
    await store.withBoard(project.path, service.meta(project), undefined, async (board) => {
      const withSnapshot = setMilestoneSnapshot(board, oneWorkPackage())
      return { board: setMilestoneSession(withSnapshot, 'o/r#1:AL1-A', 'session-cold') }
    })
    // Not in the Agent registry: only the stored header and projection exist.
    setHeader('session-cold', { id: 'session-cold', cwd: dir, createdAt: Date.now() - 3600e3 })
    await mkdir(join(dir, '.dsh', 'worktrees', 'al1-a'), { recursive: true })

    const result = await service.milestoneStart(project, { wp: 'AL1-A', worktree: false })
    assert.equal(result.sessionId, 'session-cold')
    assert.equal(result.sessionReused, true, 'the binding is reused instead of starting over')
    assert.equal(result.sessionMoved, true)
    assert.equal(requests.length, 0, 'no second Session is created')
    assert.ok(moved.includes(join(dir, '.dsh', 'worktrees', 'al1-a')))
    const board = await store.readBoard(project.path, service.meta(project))
    assert.equal(board.milestoneSessions['o/r#1:AL1-A'].sessionId, 'session-cold', 'the binding is untouched')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a bound Session with turns is never abandoned when it cannot be moved', async () => {
  const { dir, store, service, project, requests, setHeader, setEvents, setFailMove } = await fixture()
  try {
    await store.withBoard(project.path, service.meta(project), undefined, async (board) => {
      const withSnapshot = setMilestoneSnapshot(board, oneWorkPackage())
      return { board: setMilestoneSession(withSnapshot, 'o/r#1:AL1-A', 'session-used') }
    })
    setHeader('session-used', { id: 'session-used', cwd: dir, createdAt: Date.now() - 3600e3 })
    setEvents('session-used', [{ type: 'turn/start', data: { turn: 1 } }])
    await mkdir(join(dir, '.dsh', 'worktrees', 'al1-a'), { recursive: true })
    setFailMove(true)

    const result = await service.milestoneStart(project, { wp: 'AL1-A', worktree: false })
    assert.equal(result.sessionId, 'session-used', 'real history wins over a fresh Session')
    assert.equal(result.sessionReused, true)
    assert.ok(result.warnings.some((item) => /could not move/.test(item)), 'the move failure is visible')
    assert.equal(requests.length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a milestone Session title does not repeat the work package id', async () => {
  const { dir, service, project, renamed } = await fixture()
  try {
    const provisioned = await service.provisionMilestoneSession(project, {
      wp: 'AL1-X-01',
      title: '[WP] AL1-X-01 · demo package',
      cwd: join(dir, '.dsh', 'worktrees', 'al1-x-01'),
    })
    assert.equal(typeof provisioned.sessionId, 'string')
    assert.equal(renamed[0].title, 'AL1-X-01 · demo package')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('startup repair detaches stale blank Work-package Sessions no binding owns', async () => {
  const { dir, store, service, project, workspace, setHeader, setEvents, setBlank } = await fixture()
  try {
    await store.withBoard(project.path, service.meta(project), undefined, async (board) => {
      const withSnapshot = setMilestoneSnapshot(board, oneWorkPackage())
      return { board: setMilestoneSession(withSnapshot, 'o/r#1:AL1-A', 'session-bound') }
    })
    const old = Date.now() - 2 * 3600e3
    setBlank(true)
    workspace.sessionIds = ['session-bound', 'session-orphan', 'session-fresh', 'session-user']
    for (const id of ['session-bound', 'session-orphan', 'session-user']) {
      setHeader(id, { id, cwd: dir, createdAt: old })
    }
    setHeader('session-fresh', { id: 'session-fresh', cwd: dir, createdAt: Date.now() })
    setEvents('session-bound', [{ type: 'session/title', data: { title: 'AL1-A · bound' } }])
    setEvents('session-orphan', [{ type: 'session/title', data: { title: 'AL1-A · orphan' } }])
    setEvents('session-fresh', [{ type: 'session/title', data: { title: 'AL1-A · fresh' } }])
    setEvents('session-user', [{ type: 'session/title', data: { title: '随手记' } }])

    await service.repairReservedSessions()

    assert.equal(workspace.sessionIds.includes('session-orphan'), false, 'an unbound blank WP Session is detached')
    assert.ok(workspace.sessionIds.includes('session-bound'), 'a bound Session is kept')
    assert.ok(workspace.sessionIds.includes('session-fresh'), 'a session the panel just opened is kept')
    assert.ok(workspace.sessionIds.includes('session-user'), 'an untitled user session is kept')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})


test('reclaimPlan: reports the worktree and the Sessions inside it without writing', async () => {
  const fx = await reclaimFixture()
  try {
    const before = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    const plan = await fx.service.reclaimPlan(fx.project, { wp: 'AL1-A' })
    assert.equal(plan.exists, true)
    assert.deepEqual(plan.blocked, [])
    assert.equal(plan.plan.worktree.registered, true)
    assert.equal(plan.plan.worktree.clean, true)
    assert.equal(plan.plan.worktree.merged, true)
    const byId = new Map(plan.plan.sessions.map((item) => [item.sessionId, item]))
    assert.equal(byId.size, 3)
    assert.equal(byId.get('session-bound').action, 'move')
    assert.equal(byId.get('session-bound').bound, 'o/r#1:AL1-A')
    assert.equal(byId.get('session-unbound').action, 'move')
    assert.equal(byId.get('session-unbound').turns, 16)
    assert.equal(byId.get('session-blank').action, 'move-detach')
    assert.equal(plan.plan.binding, 'keep')
    assert.equal(plan.plan.branch, 'keep')
    const after = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    assert.equal(after.revision, before.revision, 'a plan writes nothing')
    assert.ok(existsSync(fx.worktree))
    assert.equal(fx.directories.get('session-bound'), undefined, 'a plan moves nothing')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('milestoneReclaim: migrates every Session, then removes the worktree and keeps the branch', async () => {
  const fx = await reclaimFixture()
  try {
    const result = await fx.service.milestoneReclaim(fx.project, { wp: 'AL1-A' })
    assert.equal(result.executed, true, JSON.stringify(result.blocked))
    assert.equal(result.result.worktreeRemoved, true)
    assert.deepEqual([...result.result.moved].sort(), ['session-blank', 'session-bound', 'session-unbound'])
    assert.deepEqual(result.result.detached, ['session-blank'])
    assert.equal(existsSync(fx.worktree), false)
    assert.equal(fx.directories.get('session-bound'), fx.dir)
    assert.equal(fx.directories.get('session-unbound'), fx.dir)
    const board = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    assert.equal(board.milestoneSessions['o/r#1:AL1-A'].sessionId, 'session-bound', 'a used Session keeps its binding')
    assert.ok(fx.git.run('rev-parse', '--verify', '-q', 'refs/heads/wp/al1-a'), 'the branch is kept by default')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('milestoneReclaim: a dirty worktree blocks and nothing is touched', async () => {
  const fx = await reclaimFixture({ dirty: true })
  try {
    const plan = await fx.service.reclaimPlan(fx.project, { wp: 'AL1-A' })
    assert.ok(plan.blocked.some((item) => item.code === 'dirty'))
    const result = await fx.service.milestoneReclaim(fx.project, { wp: 'AL1-A' })
    assert.equal(result.executed, false)
    assert.ok(existsSync(fx.worktree))
    assert.equal(fx.directories.get('session-bound'), undefined)
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('milestoneReclaim: unmerged work needs the explicit override', async () => {
  const fx = await reclaimFixture({ commitInWorktree: true })
  try {
    const plan = await fx.service.reclaimPlan(fx.project, { wp: 'AL1-A' })
    assert.ok(plan.blocked.some((item) => item.code === 'unmerged'))
    assert.equal(plan.plan.worktree.ahead, 1)
    const refused = await fx.service.milestoneReclaim(fx.project, { wp: 'AL1-A' })
    assert.equal(refused.executed, false)
    assert.ok(existsSync(fx.worktree))

    const forced = await fx.service.milestoneReclaim(fx.project, { wp: 'AL1-A', allowUnmerged: true })
    assert.equal(forced.executed, true, JSON.stringify(forced.blocked))
    assert.equal(existsSync(fx.worktree), false)
    assert.ok(fx.git.run('rev-parse', '--verify', '-q', 'refs/heads/wp/al1-a'), 'unmerged commits survive on the branch')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('milestoneReclaim: a blank bound Session is detached and its binding cleared', async () => {
  const fx = await reclaimFixture({ blankBound: true })
  try {
    const plan = await fx.service.reclaimPlan(fx.project, { wp: 'AL1-A' })
    assert.equal(plan.plan.binding, 'clear')
    const result = await fx.service.milestoneReclaim(fx.project, { wp: 'AL1-A' })
    assert.equal(result.executed, true, JSON.stringify(result.blocked))
    assert.equal(result.result.bindingCleared, true)
    const board = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    assert.equal(board.milestoneSessions['o/r#1:AL1-A'], undefined)
    assert.ok(result.result.detached.includes('session-blank'))
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('milestoneReclaim: a failed move stops before the removal', async () => {
  const fx = await reclaimFixture()
  try {
    fx.setFailMove(true)
    const result = await fx.service.milestoneReclaim(fx.project, { wp: 'AL1-A' })
    assert.equal(result.executed, false)
    assert.ok(result.result.failed.length > 0)
    assert.ok(existsSync(fx.worktree), 'nothing is removed when a Session cannot leave')
    const board = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    assert.equal(board.milestoneSessions['o/r#1:AL1-A'].sessionId, 'session-bound')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('milestoneReclaim: removing the branch is opt-in', async () => {
  const fx = await reclaimFixture()
  try {
    const result = await fx.service.milestoneReclaim(fx.project, { wp: 'AL1-A', removeBranch: true })
    assert.equal(result.executed, true, JSON.stringify(result.blocked))
    assert.equal(result.result.branchRemoved, true)
    let kept = true
    try { fx.git.run('rev-parse', '--verify', '-q', 'refs/heads/wp/al1-a') } catch { kept = false }
    assert.equal(kept, false, 'the merged branch is deleted only when asked')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('milestoneReclaim: a second run is a no-op', async () => {
  const fx = await reclaimFixture()
  try {
    const first = await fx.service.milestoneReclaim(fx.project, { wp: 'AL1-A' })
    assert.equal(first.executed, true)
    const before = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    const second = await fx.service.milestoneReclaim(fx.project, { wp: 'AL1-A' })
    assert.equal(second.exists, false)
    assert.equal(second.executed, false)
    const after = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    assert.equal(after.revision, before.revision)
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})


test('reclaimPlan trusts a cached projection and reads no root Session logs', async () => {
  const fx = await reclaimFixture()
  try {
    // A big workspace: 40 Sessions whose working directory is the workspace root.
    for (let index = 0; index < 40; index += 1) {
      const id = `root-${index}`
      fx.setHeader(id, { id, cwd: fx.dir, createdAt: Date.now() - 7_200e3 })
      fx.setProjection(id, fx.dir)
    }
    // The three Sessions inside the worktree are known from their projections.
    for (const id of ['session-bound', 'session-unbound', 'session-blank']) fx.setProjection(id, fx.worktree)
    const before = fx.getLogReads()
    const plan = await fx.service.reclaimPlan(fx.project, { wp: 'AL1-A' })
    const reads = fx.getLogReads() - before
    assert.deepEqual(plan.blocked, [])
    assert.equal(plan.plan.sessions.length, 3)
    assert.ok(reads <= 3, `root Sessions must not be read (${reads} log reads for 43 Sessions)`)
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('milestoneClean: drops ignored files, keeps the checkout, the Sessions and the binding', async () => {
  const fx = await reclaimFixture()
  try {
    await mkdir(join(fx.worktree, '.dsh', 'cache'), { recursive: true })
    await writeFile(join(fx.worktree, '.dsh', 'cache', 'blob.bin'), 'cache')
    const before = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    const plan = await fx.service.milestoneClean(fx.project, { wp: 'AL1-A', dryRun: true })
    assert.deepEqual(plan.blocked, [])
    assert.equal(plan.executed, false)
    assert.ok(existsSync(join(fx.worktree, '.dsh', 'cache', 'blob.bin')), 'a dry run deletes nothing')

    const result = await fx.service.milestoneClean(fx.project, { wp: 'AL1-A' })
    assert.equal(result.executed, true)
    assert.equal(result.cleaned, true)
    assert.equal(existsSync(join(fx.worktree, '.dsh', 'cache')), false, 'the ignored directory is gone')
    assert.ok(existsSync(join(fx.worktree, 'a.txt')), 'the tracked checkout survives')
    const after = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    assert.equal(after.revision, before.revision, 'no board write')
    assert.equal(after.milestoneSessions['o/r#1:AL1-A'].sessionId, 'session-bound')
    assert.equal(fx.directories.get('session-bound'), undefined, 'no Session is moved')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('milestoneDrop: removes the directory and deliberately leaves every Session alone', async () => {
  const fx = await reclaimFixture()
  try {
    const before = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    const plan = await fx.service.milestoneDrop(fx.project, { wp: 'AL1-A', dryRun: true })
    assert.deepEqual(plan.blocked, [])
    assert.equal(plan.executed, false)
    assert.ok(existsSync(fx.worktree))

    const result = await fx.service.milestoneDrop(fx.project, { wp: 'AL1-A', expectedPath: plan.path })
    assert.equal(result.executed, true, JSON.stringify(result.blocked))
    assert.equal(result.removed, true)
    assert.equal(existsSync(fx.worktree), false)
    assert.equal(fx.directories.get('session-bound'), undefined, 'no Session is moved')
    assert.equal(fx.directories.get('session-unbound'), undefined, 'no Session is moved')
    const after = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    assert.equal(after.revision, before.revision, 'no board write')
    assert.equal(after.milestoneSessions['o/r#1:AL1-A'].sessionId, 'session-bound', 'the binding is kept')
    assert.ok(fx.git.run('rev-parse', '--verify', '-q', 'refs/heads/wp/al1-a'), 'the branch is kept')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('storage actions refuse a dirty worktree and leave it in place', async () => {
  const fx = await reclaimFixture({ dirty: true })
  try {
    for (const run of [
      () => fx.service.milestoneClean(fx.project, { wp: 'AL1-A' }),
      () => fx.service.milestoneDrop(fx.project, { wp: 'AL1-A' }),
    ]) {
      const result = await run()
      assert.equal(result.executed, false)
      assert.ok(result.blocked.some((item) => item.code === 'dirty'))
    }
    assert.ok(existsSync(fx.worktree))
    assert.ok(existsSync(join(fx.worktree, 'a.txt')))
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('worktreeBatchPlan: read-only plan with per-item guards', async () => {
  const fx = await reclaimFixture({ dirty: true })
  try {
    const before = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    const blockedPlan = await fx.service.worktreeBatchPlan(fx.project, { op: 'clean', wps: ['AL1-A'] })
    assert.equal(blockedPlan.items.length, 1)
    assert.equal(blockedPlan.items[0].eligible, false)
    assert.ok(blockedPlan.items[0].blocked.some((item) => item.code === 'dirty'))
    assert.equal(blockedPlan.summary.blocked, 1)
    const after = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    assert.equal(after.revision, before.revision, 'a plan writes nothing')
    assert.ok(existsSync(fx.worktree))
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('worktreeBatchPlan: an absent worktree is reported, not executed', async () => {
  const fx = await reclaimFixture()
  try {
    await rm(fx.worktree, { recursive: true, force: true })
    fx.git.run('worktree', 'prune')
    const plan = await fx.service.worktreeBatchPlan(fx.project, { op: 'clean', wps: ['AL1-A'] })
    assert.equal(plan.items[0].exists, false)
    assert.equal(plan.items[0].eligible, false)
    assert.ok(plan.items[0].blocked.some((item) => item.code === 'absent'))
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('worktreeBatchPlan: rejects empty, duplicate, oversized and unknown selections', async () => {
  const fx = await reclaimFixture()
  try {
    await assert.rejects(fx.service.worktreeBatchPlan(fx.project, { op: 'clean', wps: [] }), (e) => e.code === 'invalid_input')
    await assert.rejects(fx.service.worktreeBatchPlan(fx.project, { op: 'clean', wps: ['AL1-A', 'AL1-A'] }), (e) => e.code === 'invalid_input')
    await assert.rejects(fx.service.worktreeBatchPlan(fx.project, { op: 'clean', wps: Array.from({ length: 51 }, (_, i) => `AL1-X-${i}`) }), (e) => e.code === 'invalid_input')
    await assert.rejects(fx.service.worktreeBatchPlan(fx.project, { op: 'clean', wps: ['AL1-NOPE'] }), (e) => e.code === 'invalid_input')
    await assert.rejects(fx.service.worktreeBatchPlan(fx.project, { op: 'nuke', wps: ['AL1-A'] }), (e) => e.code === 'invalid_input')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('worktreeBatchRun: executes eligible items, skips the ineligible, consumes the plan', async () => {
  const fx = await reclaimFixture()
  try {
    await mkdir(join(fx.worktree, '.dsh', 'cache'), { recursive: true })
    await writeFile(join(fx.worktree, '.dsh', 'cache', 'blob.bin'), 'cache')
    const plan = await fx.service.worktreeBatchPlan(fx.project, { op: 'clean', wps: ['AL1-A'] })
    assert.equal(plan.items[0].eligible, true)
    const run = await fx.service.worktreeBatchRun(fx.project, { planId: plan.planId })
    assert.equal(run.executed, true)
    assert.equal(run.results[0].wp, 'AL1-A')
    assert.equal(run.results[0].status, 'done')
    assert.equal(run.results[0].ignoredFiles, plan.items[0].ignoredFiles)
    assert.equal(typeof run.results[0].freedBytes, 'number')
    assert.ok(run.results[0].freedBytes > 0, 'a clean reports the bytes it freed')
    assert.equal(typeof run.summary.freedBytes, 'number')
    assert.equal(existsSync(join(fx.worktree, '.dsh', 'cache')), false)
    assert.ok(existsSync(join(fx.worktree, 'a.txt')))
    await assert.rejects(fx.service.worktreeBatchRun(fx.project, { planId: plan.planId }), (e) => e.code === 'conflict')
    await assert.rejects(fx.service.worktreeBatchRun(fx.project, { planId: 'b_nope' }), (e) => e.code === 'conflict')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('worktreeBatchRun: identity drift aborts the whole batch before any write', async () => {
  const fx = await reclaimFixture()
  try {
    await mkdir(join(fx.worktree, '.dsh', 'cache'), { recursive: true })
    await writeFile(join(fx.worktree, '.dsh', 'cache', 'marker.bin'), 'keep me')
    const plan = await fx.service.worktreeBatchPlan(fx.project, { op: 'clean', wps: ['AL1-A'] })
    assert.equal(plan.items[0].eligible, true)
    // Replace the directory with a new one at the same path: same name, new inode.
    await rm(fx.worktree, { recursive: true, force: true })
    await mkdir(fx.worktree, { recursive: true })
    await writeFile(join(fx.worktree, 'replacement.txt'), 'x')
    await assert.rejects(
      fx.service.worktreeBatchRun(fx.project, { planId: plan.planId }),
      (error) => error.code === 'conflict' && /nothing was done/.test(error.message),
    )
    assert.ok(existsSync(join(fx.worktree, 'replacement.txt')), 'nothing is removed when identity drifts')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('worktreeBatchRun: refuses a concurrent batch and a drop without the acknowledgement', async () => {
  const fx = await reclaimFixture()
  try {
    const drop = await fx.service.worktreeBatchPlan(fx.project, { op: 'drop', wps: ['AL1-A'] })
    assert.equal(drop.items[0].sessionsAtRisk >= 1, true, 'the drop plan counts the Sessions at risk')
    await assert.rejects(fx.service.worktreeBatchRun(fx.project, { planId: drop.planId }), (e) => e.code === 'invalid_input')
    fx.service._batchRunning = true
    await assert.rejects(fx.service.worktreeBatchRun(fx.project, { planId: drop.planId, acknowledgeSessions: true }), (e) => e.code === 'conflict')
    fx.service._batchRunning = false
    const run = await fx.service.worktreeBatchRun(fx.project, { planId: drop.planId, acknowledgeSessions: true })
    assert.equal(run.executed, true)
    assert.equal(run.results[0].status, 'done')
    assert.ok(run.results[0].freedBytes > 0, 'a drop reports the bytes it freed')
    assert.equal(existsSync(fx.worktree), false)
    assert.equal(fx.directories.get('session-bound'), undefined, 'no Session is migrated')
    const board = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    assert.equal(board.milestoneSessions['o/r#1:AL1-A'].sessionId, 'session-bound')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})

test('worktreeBatchRun: reclaim migrates the Sessions, then removes the worktree', async () => {
  const fx = await reclaimFixture()
  try {
    const plan = await fx.service.worktreeBatchPlan(fx.project, { op: 'reclaim', wps: ['AL1-A'] })
    assert.deepEqual(plan.items[0].blocked, [])
    assert.equal(plan.items[0].eligible, true)
    assert.equal(plan.items[0].sessionsAtRisk, 3, 'two used Sessions and one blank one')
    const run = await fx.service.worktreeBatchRun(fx.project, { planId: plan.planId })
    assert.equal(run.executed, true)
    assert.equal(run.results[0].wp, 'AL1-A')
    assert.equal(run.results[0].status, 'done')
    assert.equal(run.results[0].moved, 3)
    assert.ok(run.results[0].freedBytes > 0, 'a reclaim reports the bytes it freed')
    assert.equal(existsSync(fx.worktree), false)
    assert.equal(fx.directories.get('session-bound'), fx.dir, 'the bound Session moved to the workspace root')
    assert.equal(fx.directories.get('session-unbound'), fx.dir, 'the unbound used Session moved too')
    const board = await fx.store.readBoard(fx.project.path, fx.service.meta(fx.project))
    assert.equal(board.milestoneSessions['o/r#1:AL1-A'].sessionId, 'session-bound', 'the binding is kept')
    assert.ok(fx.git.run('rev-parse', '--verify', '-q', 'refs/heads/wp/al1-a'), 'the branch is kept')
  } finally {
    await rm(fx.dir, { recursive: true, force: true })
  }
})
