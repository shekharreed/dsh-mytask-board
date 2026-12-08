/** Agent-tool wiring tests for the milestone tool (no Host process needed). */
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerTools } from '../src/host/tools.js'
import { emptyBoard, setMilestoneSnapshot } from '../src/core/board.js'
import { buildSnapshot } from '../src/core/milestone.js'

const NOW = '2026-12-08T06:00:00.000Z'

function contract(fields) {
  const lines = [`wp: ${fields.wp}`]
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'wp') continue
    lines.push(`${key}: ${Array.isArray(value) ? `[${value.join(', ')}]` : value}`)
  }
  return `\`\`\`yaml\n${lines.join('\n')}\n\`\`\``
}

function issue(number, fields, state = 'open') {
  return { number, title: `[WP] ${fields.wp}`, state, body: contract({ clause: 'AL-A-01', oracle: 'spec', ...fields }) }
}

function linkedBoard() {
  const snapshot = buildSnapshot([
    { number: 17, title: '[Mission] AL1', state: 'open', body: '- [ ] G1' },
    issue(22, { wp: 'AL1-A-00a', depends: [], owner_gates: ['G1'] }),
    issue(23, { wp: 'AL1-A-01', depends: ['AL1-A-00a'] }),
  ], { repo: 'o/r', number: 1, title: 'AL1', branch: 'design', gates: {}, fetchedAt: NOW })
  return setMilestoneSnapshot(emptyBoard(), snapshot)
}

function harness(board) {
  const tools = new Map()
  const ctx = {
    tools: { register: (definition) => tools.set(definition.name, definition), get: (name) => tools.get(name) },
    systemPrompt: { section: () => {} },
  }
  registerTools(ctx, { resolveForAgent: () => ({ workspaceId: 'ws-1', name: 'demo', path: '/tmp/demo' }), board: async () => board }, { promptSection: false })
  return tools
}

const exec = { agent: { session: { id: 'session-1', header: { cwd: '/tmp/demo', delegationDepth: 0 } } } }

test('milestone_status: registered with a closed input schema', () => {
  const tools = harness(emptyBoard())
  const tool = tools.get('milestone_status')
  assert.ok(tool, 'tool is registered')
  assert.equal(tool.parameters.type, 'object')
  assert.equal(tool.parameters.additionalProperties, false)
  assert.deepEqual(tool.parameters.properties, {})
})

test('milestone_status: unlinked workspace explains how to link', async () => {
  const tool = harness(emptyBoard()).get('milestone_status')
  const value = await tool.execute({}, exec)
  assert.equal(value.linked, false)
  assert.deepEqual(value.milestones, [])
  const text = tool.output.render({}, value)[0].text
  assert.match(text, /No milestone is linked/)
})

test('milestone_status: reports gates, block reasons and branch', async () => {
  const tool = harness(linkedBoard()).get('milestone_status')
  const value = await tool.execute({}, exec)
  assert.equal(value.linked, true)
  assert.equal(value.milestones.length, 1)
  const row = value.milestones[0]
  assert.equal(row.key, 'o/r#1')
  assert.equal(row.repo, 'o/r')
  assert.equal(row.branch, 'design')
  assert.equal(row.totals.wps, 2)
  assert.equal(row.totals.ready, 0)
  const text = tool.output.render({}, value)[0].text
  assert.match(text, /Milestone o\/r#1 AL1/)
  assert.match(text, /wps=2 ready=0 blocked=2/)
  assert.match(text, /gates: G1-/)
  assert.match(text, /design branch: design/)
  assert.match(text, /AL1-A-00a \(owner gates unchecked: G1\)/)
  assert.match(text, /AL1-A-01 \(depends open: AL1-A-00a\)/)
})
