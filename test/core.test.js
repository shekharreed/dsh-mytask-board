/** Pure board-core tests; run with `node --test test/core.test.js`. */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BoardError, bindSession, captureReport, createTask, docRef, emptyBoard, filterTasks,
  getTask, hashContent, longestPrefix, normalizeBoard, unbindSession, updateTask,
} from '../src/core/board.js'

const NOW = '2026-11-26T03:00:00.000Z'

function session(id = 'session-1', title = '执行会话') {
  return { id, title }
}

function withTask() {
  const board = emptyBoard({ workspaceId: 'ws-1', name: 'demo' })
  const created = createTask(board, { title: '登录接口接入', tags: ['类型:feature'], priority: 'P1' }, { now: NOW })
  return created
}

test('create: defaults todo, sequential id, revision bump', () => {
  const { board, task } = withTask()
  assert.equal(task.id, 'T-0001')
  assert.equal(task.status, 'todo')
  assert.equal(task.session, null)
  assert.deepEqual(task.tags, ['类型:feature'])
  assert.equal(task.priority, 'P1')
  assert.equal(task.origin.kind, 'board')
  assert.equal(board.revision, 1)
  assert.equal(board.nextTaskNumber, 2)
})

test('create: in_progress requires session', () => {
  const board = emptyBoard()
  assert.throws(
    () => createTask(board, { title: 'x', status: 'in_progress' }, { now: NOW }),
    (error) => error instanceof BoardError && error.code === 'invalid_input',
  )
  const created = createTask(board, { title: 'x', status: 'in_progress', session: session() }, { now: NOW })
  assert.equal(created.task.status, 'in_progress')
  assert.equal(created.task.session.id, 'session-1')
})

test('status: AI cannot set done, UI can', () => {
  const { board } = withTask()
  const started = updateTask(board, 'T-0001', { status: 'in_progress', session: session() }, { actor: 'ai', now: NOW })
  assert.throws(
    () => updateTask(started.board, 'T-0001', { status: 'done' }, { actor: 'ai', now: NOW }),
    (error) => error instanceof BoardError && error.code === 'INVALID_TRANSITION',
  )
  const done = updateTask(started.board, 'T-0001', { status: 'done' }, { actor: 'user', now: NOW })
  assert.equal(done.task.status, 'done')
  assert.equal(done.task.history.at(-1).by, 'user')
})

test('status: blocked requires reason; review -> in_progress requires note', () => {
  const { board } = withTask()
  const started = updateTask(board, 'T-0001', { status: 'in_progress', session: session() }, { actor: 'ai', now: NOW })
  assert.throws(
    () => updateTask(started.board, 'T-0001', { status: 'blocked' }, { actor: 'ai', now: NOW }),
    (error) => error instanceof BoardError && error.code === 'invalid_input',
  )
  const review = updateTask(started.board, 'T-0001', { status: 'review' }, { actor: 'ai', now: NOW })
  assert.throws(
    () => updateTask(review.board, 'T-0001', { status: 'in_progress' }, { actor: 'ai', now: NOW }),
    (error) => error instanceof BoardError && error.code === 'invalid_input',
  )
  const back = updateTask(review.board, 'T-0001', { status: 'in_progress', note: '打回' }, { actor: 'ai', now: NOW })
  assert.equal(back.task.status, 'in_progress')
})

test('update: expectedUpdatedAt conflict is recoverable', () => {
  const { board, task } = withTask()
  const updated = updateTask(board, task.id, { title: 'renamed', expectedUpdatedAt: task.updatedAt }, { actor: 'ai', now: NOW })
  assert.equal(updated.task.title, 'renamed')
  assert.throws(
    () => updateTask(updated.board, task.id, { title: 'again', expectedUpdatedAt: task.updatedAt }, { actor: 'ai', now: NOW }),
    (error) => error instanceof BoardError && error.code === 'conflict' && error.details.currentUpdatedAt === updated.task.updatedAt,
  )
})

test('bind: link + start; done reopens; abandoned restores', () => {
  const { board } = withTask()
  const linked = bindSession(board, 'T-0001', session('s1'), { start: true, actor: 'user', now: NOW })
  assert.equal(linked.task.status, 'in_progress')
  assert.equal(linked.task.session.id, 's1')

  const done = updateTask(linked.board, 'T-0001', { status: 'done' }, { actor: 'user', now: NOW })
  const reopened = bindSession(done.board, 'T-0001', session('s2'), { start: true, actor: 'user', now: NOW })
  assert.equal(reopened.task.status, 'in_progress')
  assert.equal(reopened.task.session.id, 's2')

  const abandoned = updateTask(reopened.board, 'T-0001', { status: 'abandoned' }, { actor: 'user', now: NOW })
  const restored = bindSession(abandoned.board, 'T-0001', session('s3'), { start: true, actor: 'user', now: NOW })
  assert.equal(restored.task.status, 'in_progress')
})

test('unbind: in_progress moves to todo and clears session', () => {
  const { board } = withTask()
  const linked = bindSession(board, 'T-0001', session('s1'), { start: true, actor: 'user', now: NOW })
  const unbound = unbindSession(linked.board, 'T-0001', { targetStatus: 'todo', actor: 'user', now: NOW })
  assert.equal(unbound.task.status, 'todo')
  assert.equal(unbound.task.session, null)
})

test('capture: fixed headings, alias, placeholders, MVC', () => {
  const background = [
    '# 背景', '', '## 问题', '', '登录是 mock', '', '## 目标', '', '接入真实鉴权', '',
    '## 约束', '', '无', '', '## 相关引用', '', '无', '',
  ].join('\n')
  const plan = [
    '# 方案', '', '## 已产出的思路', '', '先接 verify', '', '## 选定方案', '', '路由层校验', '',
    '## 备选与取舍', '', 'service 层改动大', '', '## 交互逻辑', '', '登录 -> 校验 -> 会话', '',
    '## 关键决策', '', '401 统一错误码', '', '## 未决问题', '', '- [ ] 过期后跳转方式', '- [x] 已完成项', '',
  ].join('\n')
  const report = captureReport({ background, plan })
  assert.equal(report.mvc, true)
  assert.equal(report.sections.plan.openQuestions, 1)
  assert.equal(report.sections.background.filled, 4)
  assert.deepEqual(report.written.sort(), ['background', 'plan'])

  const alias = captureReport({ background: '问题：登录是 mock\n目标：接入真实鉴权\n', plan: '## 选定方案\nA\n## 未决问题\n- [ ] B\n' })
  assert.equal(alias.mvc, true)

  const placeholder = captureReport({ background: '## 问题\n待补充\n## 目标\n\n', plan: '' })
  assert.equal(placeholder.mvc, false)
  assert.ok(placeholder.sections.background.missing.includes('问题'))
  assert.deepEqual(placeholder.missing, ['plan'])
})

test('paths: longest registered workspace prefix', () => {
  const workspaces = [
    { id: 'a', path: '/home/dev/project' },
    { id: 'b', path: '/home/dev/project/app' },
    { id: 'c', path: '/home/dev/other' },
  ]
  assert.equal(longestPrefix(workspaces, '/home/dev/project/app/src')?.id, 'b')
  assert.equal(longestPrefix(workspaces, '/home/dev/project/app')?.id, 'b')
  assert.equal(longestPrefix(workspaces, '/home/dev/project2')?.id, undefined)
})

test('filter: AND tags, session, query', () => {
  const { board } = withTask()
  const second = createTask(board, { title: '缓存方案', tags: ['类型:feature', '模块:cache'], session: session('s2') }, { now: NOW })
  const tasks = second.board.tasks
  assert.equal(filterTasks(tasks, { tags: ['类型:feature', '模块:cache'] }).length, 1)
  assert.equal(filterTasks(tasks, { tags: ['类型:feature', '模块:cache'], tagMode: 'or' }).length, 2)
  assert.equal(filterTasks(tasks, { session: 'linked' }).length, 1)
  assert.equal(filterTasks(tasks, { query: '缓存' }).length, 1)
})

test('docs: ref hash and path', () => {
  const ref = docRef('T-0007', 'plan', 'hello', NOW)
  assert.equal(ref.path, 'docs/T-0007/plan.md')
  assert.equal(ref.hash, hashContent('hello'))
  assert.equal(ref.bytes, 5)
})

test('normalize: unknown version is rejected', () => {
  assert.throws(
    () => normalizeBoard({ version: 99, tasks: [] }),
    (error) => error instanceof BoardError && error.code === 'BOARD_CORRUPT',
  )
  const board = normalizeBoard({ version: 1, tasks: [{ id: 'T-0001', title: 'x', status: 'todo' }] })
  assert.equal(board.tasks[0].id, 'T-0001')
  assert.equal(getTask(board, 'T-0001').title, 'x')
})
