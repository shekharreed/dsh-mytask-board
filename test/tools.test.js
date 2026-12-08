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
    if (Array.isArray(value)) {
      lines.push(`${key}:`)
      for (const item of value) lines.push(`  - ${item}`)
    } else {
      lines.push(`${key}: ${value}`)
    }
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
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ['wp'])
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

function detailBoard(design) {
  const snapshot = buildSnapshot([
    { number: 17, title: '[Mission] AL1', state: 'open', body: '- [ ] G1' },
    issue(26, {
      wp: 'AL1-SQL-01',
      parent: '"#18"',
      design: design ?? 'docs/architecture/designs/AL1-SQL-SEAM.md',
      design_section: '"§3, §4.5, §9"',
      clause: 'AL-SQL-16',
      oracle: 'spec',
      depends: ['AL1-SQL-00'],
      owner_gates: ['G1', 'G2'],
      write: ['packages/services/sql/**'],
      dod: ['pnpm check:traceability', 'pnpm verify'],
    }),
  ], { repo: 'o/r', number: 1, title: 'AL1', branch: 'design', gates: {}, fetchedAt: NOW })
  return setMilestoneSnapshot(emptyBoard(), snapshot)
}

test('milestone_status({ wp }): returns the contract, blocking and start commands', async () => {
  const tool = harness(detailBoard()).get('milestone_status')
  const value = await tool.execute({ wp: 'AL1-SQL-01' }, exec)
  assert.equal(value.wp, 'AL1-SQL-01')
  assert.equal(value.number, 26)
  assert.equal(value.milestone, 'o/r#1')
  assert.equal(value.designRef, 'design')
  assert.equal(value.designRefSource, 'mission-branch')
  assert.equal(value.ready, false)
  assert.equal(value.contract.clause, 'AL-SQL-16')
  assert.equal(value.contract.oracle, 'spec')
  assert.deepEqual(value.contract.write, ['packages/services/sql/**'])
  assert.deepEqual(value.contract.dod, ['pnpm check:traceability', 'pnpm verify'])
  assert.deepEqual(value.blocking, ['depends open: AL1-SQL-00', 'owner gates unchecked: G1, G2'])
  assert.match(value.brief, /^# AL1-SQL-01 · issue #26/)
  assert.match(value.brief, /## 写集/)
  assert.match(value.brief, /- \[ \] `pnpm check:traceability`/)
  assert.ok(value.commands.default.includes('git switch -c wp/al1-sql-01 origin/main'))
  // the workspace path in the harness does not exist, so the probe degrades
  assert.equal(value.cp1.status, 'unavailable')
  const text = tool.output.render({ wp: 'AL1-SQL-01' }, value)[0].text
  assert.match(text, /WP AL1-SQL-01 \(#26, open\) in o\/r#1 - blocked/)
  assert.match(text, /clause: AL-SQL-16/)
  assert.match(text, /CP1: unavailable/)
})

test('milestone_status({ wp }): a package without a design reports no-design', async () => {
  const board = setMilestoneSnapshot(emptyBoard(), buildSnapshot([
    issue(22, { wp: 'AL1-A-00a', depends: [], owner_gates: ['G1'] }),
  ], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW }))
  const tool = harness(board).get('milestone_status')
  const value = await tool.execute({ wp: 'AL1-A-00a' }, exec)
  assert.equal(value.cp1.status, 'no-design')
})

test('milestone_status({ wp }): an unknown package is a not_found error', async () => {
  const tool = harness(detailBoard()).get('milestone_status')
  const value = await tool.execute({ wp: 'AL1-NOPE-99' }, exec)
  assert.equal(value.code, 'not_found')
})
