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
