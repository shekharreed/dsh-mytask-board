/** Map HTTP route: HTML headers, CSP sandbox, and HTML errors. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { BoardError } from '../src/core/board.js'
import { registerApi } from '../src/host/api.js'

function harness(service) {
  const routes = new Map()
  const ctx = {
    inject(_deps, callback) {
      callback({
        connection: {
          fetch: {
            register(route) { routes.set(route.path, route); return () => {} },
          },
        },
        effect(disposer) { return disposer() },
      })
    },
    effect(disposer) { return disposer() },
  }
  registerApi(ctx, service)
  return routes
}

const project = { workspaceId: 'ws-1', name: 'test', path: '/tmp/test' }

test('GET /api/task-board/map serves HTML with a sandboxed CSP', async () => {
  const routes = harness({
    resolveById: () => project,
    readMap: async () => ({ path: 'docs/map.html', title: 'map.html', content: '<!doctype html><title>Map</title><p>ok</p>' }),
  })
  const route = routes.get('/api/task-board/map')
  assert.ok(route)
  const response = await route.fetch(new Request('http://localhost/api/task-board/map?workspaceId=ws-1'))
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /^text\/html/)
  const csp = response.headers.get('content-security-policy')
  assert.match(csp, /sandbox allow-scripts/)
  assert.match(csp, /connect-src 'none'/)
  assert.match(await response.text(), /<title>Map<\/title>/)
})

test('GET /api/task-board/map returns an HTML error page for a missing map', async () => {
  const routes = harness({
    resolveById: () => project,
    readMap: async () => { throw new BoardError('not_found', 'no map linked') },
  })
  const route = routes.get('/api/task-board/map')
  const response = await route.fetch(new Request('http://localhost/api/task-board/map?workspaceId=ws-1'))
  assert.equal(response.status, 404)
  const body = await response.text()
  assert.match(body, /项目能力地图不可用/)
  assert.match(body, /no map linked/)
})

test('POST /api/task-board/action dispatches milestone.plan', async () => {
  const calls = []
  const routes = harness({
    resolveById: () => project,
    milestonePlan: async (targetProject, payload, actor, revision) => {
      calls.push({ targetProject, payload, actor, revision })
      return { key: 'o/r#1', cleared: false, orderSource: 'plan', plan: { order: payload.order }, revision: 9 }
    },
  })
  const route = routes.get('/api/task-board/action')
  assert.ok(route)
  const response = await route.fetch(new Request('http://localhost/api/task-board/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      workspaceId: 'ws-1',
      action: 'milestone.plan',
      payload: { repo: 'o/r', number: 1, order: ['AL1-A'] },
      expectedRevision: 4,
    }),
  }))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.ok, true)
  assert.equal(body.key, 'o/r#1')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].actor, 'user')
  assert.equal(calls[0].revision, 4)
  assert.deepEqual(calls[0].payload.order, ['AL1-A'])
})

test('POST /api/task-board/action dispatches session.attach', async () => {
  const calls = []
  const routes = harness({
    resolveById: () => project,
    attachTaskSession: async (targetProject, id) => {
      calls.push({ targetProject, id })
      return { sessionId: 'session-1', attached: true }
    },
  })
  const route = routes.get('/api/task-board/action')
  const response = await route.fetch(new Request('http://localhost/api/task-board/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId: 'ws-1', action: 'session.attach', payload: { id: 'T-0001' } }),
  }))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.ok, true)
  assert.equal(body.attached, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].id, 'T-0001')
})

test('POST /api/task-board/action dispatches milestone.reclaim', async () => {
  const calls = []
  const routes = harness({
    resolveById: () => project,
    milestoneReclaim: async (targetProject, payload) => {
      calls.push({ targetProject, payload })
      return { wp: payload.wp, exists: true, executed: payload.dryRun !== true, blocked: [] }
    },
  })
  const route = routes.get('/api/task-board/action')
  const response = await route.fetch(new Request('http://localhost/api/task-board/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      workspaceId: 'ws-1',
      action: 'milestone.reclaim',
      payload: { wp: 'AL1-A', dryRun: true, allowUnmerged: true, removeBranch: false, expectedPath: '/tmp/wt' },
    }),
  }))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.ok, true)
  assert.equal(body.executed, false)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].payload.wp, 'AL1-A')
  assert.equal(calls[0].payload.dryRun, true)
  assert.equal(calls[0].payload.allowUnmerged, true)
  assert.equal(calls[0].payload.removeBranch, false)
  assert.equal(calls[0].payload.expectedPath, '/tmp/wt')
})

test('POST /api/task-board/action dispatches the two storage actions', async () => {
  const calls = []
  const routes = harness({
    resolveById: () => project,
    milestoneClean: async (_project, payload) => { calls.push(['clean', payload]); return { wp: payload.wp, executed: payload.dryRun !== true } },
    milestoneDrop: async (_project, payload) => { calls.push(['drop', payload]); return { wp: payload.wp, executed: payload.dryRun !== true } },
  })
  const route = routes.get('/api/task-board/action')
  const post = async (body) => route.fetch(new Request('http://localhost/api/task-board/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId: 'ws-1', ...body }),
  }))
  const clean = await (await post({ action: 'milestone.clean', payload: { wp: 'AL1-A', dryRun: true } })).json()
  const drop = await (await post({ action: 'milestone.drop', payload: { wp: 'AL1-A', dryRun: false, expectedPath: '/tmp/wt' } })).json()
  assert.equal(clean.ok, true)
  assert.equal(clean.executed, false)
  assert.equal(drop.ok, true)
  assert.equal(drop.executed, true)
  assert.deepEqual(calls[0], ['clean', { wp: 'AL1-A', dryRun: true }])
  assert.equal(calls[1][1].wp, 'AL1-A')
  assert.equal(calls[1][1].dryRun, false)
  assert.equal(calls[1][1].expectedPath, '/tmp/wt')
})

test('POST /api/task-board/action dispatches worktree.batch plan and run', async () => {
  const calls = []
  const routes = harness({
    resolveById: () => project,
    worktreeBatchPlan: async (_project, payload) => { calls.push(['plan', payload]); return { ok: true, planId: 'b_1', items: [] } },
    worktreeBatchRun: async (_project, payload) => { calls.push(['run', payload]); return { ok: true, executed: true } },
  })
  const route = routes.get('/api/task-board/action')
  const post = async (payload) => (await route.fetch(new Request('http://localhost/api/task-board/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId: 'ws-1', action: 'worktree.batch', payload }),
  }))).json()
  const plan = await post({ op: 'clean', wps: ['AL1-A'], dryRun: true })
  const run = await post({ planId: 'b_1', acknowledgeSessions: false })
  assert.equal(plan.planId, 'b_1')
  assert.equal(run.executed, true)
  assert.equal(calls[0][0], 'plan')
  assert.deepEqual(calls[0][1], { op: 'clean', wps: ['AL1-A'], dryRun: true })
  assert.equal(calls[1][0], 'run')
  assert.equal(calls[1][1].planId, 'b_1')
})

test('POST /api/task-board/action dispatches the two PR actions', async () => {
  const calls = []
  const routes = harness({
    resolveById: () => project,
    milestonePrPlan: async (targetProject, payload) => { calls.push(['plan', targetProject, payload]); return { wp: payload.wp, eligible: true, planId: 'pr_1' } },
    milestonePrCreate: async (targetProject, payload) => { calls.push(['create', targetProject, payload]); return { created: true, wp: payload.wp } },
  })
  const route = routes.get('/api/task-board/action')
  const post = async (body) => await (await route.fetch(new Request('http://localhost/api/task-board/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId: 'ws-1', ...body }),
  }))).json()
  const plan = await post({ action: 'milestone.prPlan', payload: { wp: 'AL1-A', base: 'main' } })
  const create = await post({ action: 'milestone.prCreate', payload: { wp: 'AL1-A', planId: 'pr_1', title: 't', body: 'b' }, expectedRevision: 99 })
  assert.equal(plan.planId, 'pr_1')
  assert.equal(create.created, true)
  assert.equal(calls[0][0], 'plan')
  assert.deepEqual(calls[0][2], { wp: 'AL1-A', base: 'main' })
  assert.equal(calls[1][0], 'create')
  assert.equal(calls[1][2].planId, 'pr_1')
})

test('POST /api/task-board/action maps a PR conflict to 409 CONFLICT', async () => {
  const routes = harness({
    resolveById: () => project,
    milestonePrCreate: async () => { throw new BoardError('conflict', 'the work package changed since the PR plan; review it again') },
  })
  const route = routes.get('/api/task-board/action')
  const response = await route.fetch(new Request('http://localhost/api/task-board/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId: 'ws-1', action: 'milestone.prCreate', payload: { wp: 'AL1-A', planId: 'pr_1', title: 't', body: 'b' } }),
  }))
  assert.equal(response.status, 409)
  const body = await response.json()
  assert.equal(body.ok, false)
  assert.equal(body.error.code, 'CONFLICT')
})
