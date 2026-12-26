/** Agent-tool wiring tests for the milestone tool (no Host process needed). */
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerTools } from '../src/host/tools.js'
import { BoardError, emptyBoard, setMilestonePlan, setMilestoneSnapshot } from '../src/core/board.js'
import { buildSnapshot, milestoneKey, milestoneView } from '../src/core/milestone.js'

const NOW = '2026-12-08T06:00:00.000Z'

/** Small JSON Schema checker for the subset used by this module's output schemas. */
function schemaErrors(schema, value, path = '$') {
  if (schema === undefined || schema === true) return []
  if (schema === false) return [`${path}: not allowed`]
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return [`${path}: not in enum`]
  if (schema.oneOf !== undefined) {
    const matches = schema.oneOf.filter((branch) => schemaErrors(branch, value, path).length === 0)
    return matches.length === 1 ? [] : [`${path}: expected exactly one oneOf branch, got ${matches.length}`]
  }
  const types = schema.type === undefined ? [] : (Array.isArray(schema.type) ? schema.type : [schema.type])
  const hasType = (type) => type === 'integer' ? Number.isInteger(value)
    : type === 'number' ? typeof value === 'number' && Number.isFinite(value)
      : type === 'array' ? Array.isArray(value)
        : type === 'null' ? value === null
          : type === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value)
            : typeof value === type
  if (types.length > 0 && !types.some(hasType)) return [`${path}: expected ${types.join('|')}`]

  const errors = []
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) errors.push(`${path}.${key}: required`)
    }
    const properties = schema.properties ?? {}
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(properties, key)) errors.push(`${path}.${key}: unexpected property`)
      }
    }
    for (const [key, child] of Object.entries(properties)) {
      if (Object.hasOwn(value, key)) errors.push(...schemaErrors(child, value[key], `${path}.${key}`))
    }
  }
  if (Array.isArray(value) && schema.items !== undefined) {
    value.forEach((entry, index) => errors.push(...schemaErrors(schema.items, entry, `${path}[${index}]`)))
  }
  return errors
}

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

function harness(board, extra = {}) {
  const tools = new Map()
  const ctx = {
    tools: { register: (definition) => tools.set(definition.name, definition), get: (name) => tools.get(name) },
    systemPrompt: { section: () => {} },
  }
  registerTools(ctx, {
    resolveForAgent: () => ({ workspaceId: 'ws-1', name: 'demo', path: '/tmp/demo' }),
    board: async () => board,
    milestoneViews: (value) => value.milestones.map((item) => milestoneView(item, { plan: (value.milestonePlans ?? {})[milestoneKey(item)] ?? null })),
    ...extra,
  }, { promptSection: false })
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
  assert.equal(row.orderSource, 'derived')
  assert.equal(row.plan, null)
  assert.equal(row.wps.length, 2)
  assert.deepEqual(row.wps.map((wp) => wp.wp), ['AL1-A-00a', 'AL1-A-01'])
  assert.deepEqual(row.wps[1].depends, ['AL1-A-00a'])
  assert.deepEqual(row.wps[0].blocks, ['AL1-A-01'])
  const text = tool.output.render({}, value)[0].text
  assert.match(text, /Milestone o\/r#1 AL1/)
  assert.match(text, /wps=2 ready=0 blocked=2/)
  assert.match(text, /gates: G1-/)
  assert.match(text, /design branch: design/)
  assert.match(text, /AL1-A-00a \(owner gates unchecked: G1\)/)
  assert.match(text, /AL1-A-01 \(depends open: AL1-A-00a\)/)
})

test('milestone_status: returns otherIssues and satisfies the declared output schema', async () => {
  const snapshot = buildSnapshot([
    { number: 100, title: '[Closeout] notes', state: 'closed', body: 'no contract' },
    { number: 83, title: '[BUG-P1] crash', state: 'open', body: 'no contract' },
    issue(22, { wp: 'AL1-A-01' }),
  ], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW })
  const tool = harness(setMilestoneSnapshot(emptyBoard(), snapshot)).get('milestone_status')
  const value = await tool.execute({}, exec)

  assert.deepEqual(schemaErrors(tool.output.schema, value), [])
  const row = value.milestones[0]
  assert.equal(row.totals.issues, 3)
  assert.equal(row.totals.wps, 1)
  assert.equal(row.totals.other, 2)
  assert.equal(row.totals.closed, 0, 'a closed non-WP issue is not a completed WP')
  assert.deepEqual(row.otherIssues, [
    { number: 83, title: '[BUG-P1] crash', state: 'open' },
    { number: 100, title: '[Closeout] notes', state: 'closed' },
  ])
  assert.equal(row.wps.length, 1)

  const text = tool.output.render({}, value)[0].text
  assert.match(text, /wps=1 ready=1 blocked=0 closed=0 other=2 broken=0/)
  assert.match(text, /other issues \(2\): #83 \[BUG-P1\] crash \[open\]; #100 \[Closeout\] notes \[closed\]/)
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


test('milestone_plan: registered with a closed schema and writes through the service', async () => {
  const calls = []
  const tools = harness(linkedBoard(), {
    milestonePlan: async (project, input, actor) => {
      calls.push({ project, input, actor })
      return {
        key: 'o/r#1',
        cleared: input.clear === true,
        orderSource: input.clear === true ? 'derived' : 'plan',
        plan: input.clear === true ? null : { order: input.order, note: input.note ?? '' },
        revision: 7,
      }
    },
  })
  const tool = tools.get('milestone_plan')
  assert.ok(tool, 'tool is registered')
  assert.equal(tool.parameters.type, 'object')
  assert.equal(tool.parameters.additionalProperties, false)
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ['clear', 'note', 'number', 'order', 'repo'])

  const value = await tool.execute({ repo: 'o/r', number: 1, order: ['AL1-A-00a', 'AL1-A-01'], note: 'AI plan' }, exec)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].actor, 'ai')
  assert.deepEqual(calls[0].input.order, ['AL1-A-00a', 'AL1-A-01'])
  assert.equal(calls[0].input.note, 'AI plan')
  assert.equal(value.ok, true)
  assert.equal(value.key, 'o/r#1')
  assert.equal(value.orderSource, 'plan')
  assert.equal(value.revision, 7)
  assert.deepEqual(value.order, ['AL1-A-00a', 'AL1-A-01'])
  const text = tool.output.render({}, value)[0].text
  assert.match(text, /Applied execution plan for o\/r#1/)

  const cleared = await tool.execute({ repo: 'o/r', number: 1, clear: true }, exec)
  assert.equal(calls[1].input.clear, true)
  assert.equal(cleared.cleared, true)
  assert.equal(cleared.orderSource, 'derived')
})


test('milestone_status: reports a stored plan and its applied order', async () => {
  const board = setMilestonePlan(linkedBoard(), 'o/r#1', ['AL1-A-00a', 'AL1-A-01'], { source: 'agent', note: 'test plan', now: NOW })
  const tool = harness(board).get('milestone_status')
  const value = await tool.execute({}, exec)
  const row = value.milestones[0]
  assert.equal(row.orderSource, 'plan')
  assert.equal(row.plan.status, 'applied')
  assert.equal(row.plan.note, 'test plan')
  assert.deepEqual(row.wps.map((wp) => wp.wp), ['AL1-A-00a', 'AL1-A-01'])
  assert.deepEqual(row.wps.map((wp) => wp.order), [1, 2])
  const text = tool.output.render({}, value)[0].text
  assert.match(text, /plan: applied \(agent/)
  assert.match(text, /execution: #1 AL1-A-00a -> #2 AL1-A-01/)
})

test('milestone_sync: registered write tool with a closed input schema', () => {
  const tools = harness(linkedBoard())
  const tool = tools.get('milestone_sync')
  assert.ok(tool, 'tool is registered')
  assert.equal(tool.parameters.type, 'object')
  assert.equal(tool.parameters.additionalProperties, false)
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ['number', 'repo'])
  assert.match(tools.get('milestone_status').description, /milestone_sync/)
})

test('milestone_sync: refreshes the only linked milestone through the same service', async () => {
  const board = linkedBoard()
  const calls = []
  const tools = harness(board, {
    milestoneSync: async (project, target, actor) => {
      calls.push({ target, actor })
      return { milestones: board.milestones.map((item) => milestoneView(item)), revision: 9 }
    },
  })
  const tool = tools.get('milestone_sync')
  assert.ok(tool)
  const value = await tool.execute({}, exec)
  assert.equal(value.ok, true)
  assert.equal(value.key, 'o/r#1')
  assert.equal(value.revision, 9)
  assert.deepEqual(calls, [{ target: { repo: 'o/r', number: 1 }, actor: 'ai' }])
  const text = tool.output.render({}, value)[0].text
  assert.match(text, /Synced o\/r#1/)
  assert.match(text, /revision=9/)
})

test('milestone_sync: explicit repo and number select one milestone', async () => {
  const board = linkedBoard()
  const calls = []
  const tools = harness(board, {
    milestoneSync: async (project, target) => {
      calls.push(target)
      return { milestones: board.milestones.map((item) => milestoneView(item)), revision: 10 }
    },
  })
  const value = await tools.get('milestone_sync').execute({ repo: 'o/r', number: 1 }, exec)
  assert.equal(value.ok, true)
  assert.deepEqual(calls, [{ repo: 'o/r', number: 1 }])
})

test('milestone_sync: unlinked and multi-linked workspaces require a choice', async () => {
  const unlinked = await harness(emptyBoard()).get('milestone_sync').execute({}, exec)
  assert.equal(unlinked.code, 'invalid_input')
  assert.match(unlinked.message, /No milestone is linked/)

  const second = buildSnapshot([
    issue(24, { wp: 'AL1-A-02' }),
  ], { repo: 'o/r', number: 2, title: 'AL2', branch: 'design', gates: {}, fetchedAt: NOW })
  const board = setMilestoneSnapshot(linkedBoard(), second)
  const multi = await harness(board).get('milestone_sync').execute({}, exec)
  assert.equal(multi.code, 'invalid_input')
  assert.match(multi.message, /Multiple milestones are linked/)
  assert.match(multi.message, /o\/r#1, o\/r#2/)

  const half = await harness(linkedBoard()).get('milestone_sync').execute({ repo: 'o/r' }, exec)
  assert.equal(half.code, 'invalid_input')
  assert.match(half.message, /together/)
})

test('milestone_sync: a gh failure surfaces unavailable instead of internal_error', async () => {
  const tools = harness(linkedBoard(), {
    milestoneSync: async () => { throw new BoardError('unavailable', 'gh api failed: rate limited') },
  })
  const tool = tools.get('milestone_sync')
  const value = await tool.execute({}, exec)
  assert.equal(value.code, 'unavailable')
  assert.match(tool.output.render({}, value)[0].text, /unavailable: gh api failed/)
})
