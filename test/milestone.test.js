/** Pure milestone-domain tests; run with `node --test test/milestone.test.js`. */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildSnapshot, claimPlan, contractBlock, workBrief, designAnchor, designBody, designDrift, designRefFrom, milestoneView, normalizeMilestone, parseContract, parseIssue, parseMission, validatePlan,
} from '../src/core/milestone.js'
import { clearMilestone, clearMilestonePlan, clearMilestoneSession, emptyBoard, normalizeBoard, normalizeMilestonePlans, normalizeMilestoneSessions, setMilestonePlan, setMilestoneSession, setMilestoneSnapshot } from '../src/core/board.js'

const NOW = '2026-12-08T06:00:00.000Z'

function contract(fields) {
  const lines = ['wp: ' + fields.wp]
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'wp') continue
    if (Array.isArray(value)) {
      lines.push(`${key}:`)
      for (const item of value) lines.push(`  - ${item}`)
    } else {
      lines.push(`${key}: ${value}`)
    }
  }
  return '```yaml\n' + lines.join('\n') + '\n```'
}

function issue(number, fields, state = 'open') {
  // Defaults keep a fixture contract valid; omit them explicitly to test the rules.
  const full = { clause: 'AL-A-01', oracle: 'spec', ...fields }
  return { number, title: `[WP] ${full.wp} · demo`, state, body: `## Background\n\n- prose size: 9d, depends: AL1-FAKE-99\n\n## Execution Contract\n\n${contract(full)}` }
}

test('contractBlock: takes the last fenced yaml that declares wp', () => {
  const body = '```yaml\nfoo: 1\n```\n' + contract({ wp: 'AL1-A-01' })
  assert.match(contractBlock(body), /wp: AL1-A-01/)
  assert.equal(contractBlock('no fences here'), null)
  assert.equal(contractBlock(undefined), null)
})

test('parseContract: inline depends, lowercase suffix, comments stripped', () => {
  const block = [
    'wp: AL1-SQL-00a',
    'design: "docs/architecture/designs/AL1-SQL-SEAM.md"',
    'design_section: "§4, §13"',
    'clause: N/A',
    'oracle: spec',
    'owner_gates: [G1, G3]',
    'depends: [AL1-SQL-01, AL1-API-05]',
    'write:',
    '  - packages/core/**      # [gen] note',
    '  - docs/STATUS.md',
    'dod:',
    '  - pnpm verify',
  ].join('\n')
  const parsed = parseContract(block)
  assert.equal(parsed.wp, 'AL1-SQL-00a')
  assert.deepEqual(parsed.depends, ['AL1-SQL-01', 'AL1-API-05'])
  assert.deepEqual(parsed.gates, ['G1', 'G3'])
  assert.deepEqual(parsed.write, ['packages/core/**', 'docs/STATUS.md'])
  assert.deepEqual(parsed.dod, ['pnpm verify'])
  assert.equal(parsed.design, 'docs/architecture/designs/AL1-SQL-SEAM.md')
})

test('parseContract: a lowercase suffix never collapses into the parent id', () => {
  const parsed = parseContract('wp: AL1-SQL-00b\ndepends: [AL1-SQL-00a]')
  assert.equal(parsed.wp, 'AL1-SQL-00b')
  assert.deepEqual(parsed.depends, ['AL1-SQL-00a'])
})

test('parseMission: branch and gate checklist', () => {
  const body = '- [x] G1 approve\n- [ ] G3 dirs\n\n```yaml\nbranch: "claude/x"\n```'
  const facts = parseMission(body)
  assert.equal(facts.branch, 'claude/x')
  assert.deepEqual(facts.gates, { G1: true, G3: false })
})

test('parseIssue: unparsable contracts become explicit errors', () => {
  assert.equal(parseIssue({ number: 1, title: '[WP] x', state: 'open', body: 'no contract' }).error, 'no Execution Contract block')
  const empty = parseIssue({ number: 2, title: '[WP] x', state: 'open', body: '```yaml\nfoo: 1\n```' })
  assert.equal(empty.error, 'no Execution Contract block')
})

test('buildSnapshot: mission facts fill branch and gates', () => {
  const issues = [
    { number: 17, title: '[Mission] AL1', state: 'open', body: '- [ ] G1\nbranch: claude/design' },
    issue(22, { wp: 'AL1-A-00a', depends: [], owner_gates: ['G1'] }),
  ]
  const snapshot = buildSnapshot(issues, { repo: 'o/r', number: 1, title: 'AL1', branch: '', gates: {}, fetchedAt: NOW })
  assert.equal(snapshot.repo, 'o/r')
  assert.equal(snapshot.branch, 'claude/design')
  assert.deepEqual(snapshot.gates, { G1: false })
  assert.equal(snapshot.issues.filter((item) => item.wp !== '').length, 1)
})

test('view: blocks on open depends and unchecked gates, leaves nothing READY', () => {
  const issues = [
    { number: 17, title: '[Mission] AL1', state: 'open', body: '- [ ] G1\nbranch: b' },
    issue(22, { wp: 'AL1-A-00a', depends: [], owner_gates: ['G1'] }),
    issue(23, { wp: 'AL1-A-01', depends: ['AL1-A-00a'] }),
  ]
  const view = milestoneView(buildSnapshot(issues, { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW }), { now: NOW })
  assert.equal(view.totals.wps, 2)
  assert.equal(view.totals.ready, 0)
  const byWp = new Map(view.wps.map((row) => [row.wp, row]))
  assert.deepEqual(byWp.get('AL1-A-00a').reasons, ['owner gates unchecked: G1'])
  assert.deepEqual(byWp.get('AL1-A-01').reasons, ['depends open: AL1-A-00a'])
})

test('view: a closed dependency and a checked gate make a WP ready', () => {
  const issues = [
    { number: 17, title: '[Mission] AL1', state: 'open', body: '- [x] G1' },
    issue(22, { wp: 'AL1-A-00a', depends: [], owner_gates: ['G1'] }),
    issue(23, { wp: 'AL1-A-01', depends: ['AL1-A-00a'] }, 'closed'),
  ]
  const view = milestoneView(buildSnapshot(issues, { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: { G1: true }, fetchedAt: NOW }), { now: NOW })
  assert.deepEqual(view.ready, ['AL1-A-00a'])
  assert.equal(view.totals.closed, 1)
  assert.equal(view.totals.blocked, 0)
})

test('view: critical path follows depends, not input order', () => {
  const issues = [
    issue(30, { wp: 'AL1-A-03', depends: ['AL1-A-02'] }),
    issue(22, { wp: 'AL1-A-01', depends: [] }),
    issue(29, { wp: 'AL1-A-02', depends: ['AL1-A-01'] }),
  ]
  const view = milestoneView(buildSnapshot(issues, { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW }), { now: NOW })
  assert.deepEqual(view.criticalPath, ['AL1-A-01', 'AL1-A-02', 'AL1-A-03'])
})

test('view: collisions ignore generated paths and dependency-related pairs', () => {
  const issues = [
    issue(40, { wp: 'AL1-A-01', depends: [], write: ['packages/x/src/a.ts', 'docs/STATUS.md'] }),
    issue(41, { wp: 'AL1-A-02', depends: [], write: ['packages/x/src/a.ts'] }),
    issue(42, { wp: 'AL1-A-03', depends: ['AL1-A-01'], write: ['packages/x/**'] }),
    issue(43, { wp: 'AL1-A-04', depends: [], write: ['docs/STATUS.md', 'docs/status/**'] }),
  ]
  const view = milestoneView(buildSnapshot(issues, { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW }), { now: NOW })
  const pairs = view.collisions.map((item) => `${item.a}|${item.b}`)
  // A-01|A-02: same file. A-02|A-03: A-03 writes the whole `packages/x/**` prefix,
  // which covers A-02's file, and the two are not related by `depends`.
  // A-01|A-03 is skipped (A-03 depends on A-01). Generated paths never collide.
  assert.deepEqual(pairs, ['AL1-A-01|AL1-A-02', 'AL1-A-02|AL1-A-03'])
  assert.deepEqual(view.collisions[0].files, ['packages/x/src/a.ts'])
  assert.deepEqual(view.collisions[1].files, ['packages/x/src/a.ts'])
})

test('parseIssue: non-work-package rows without a contract are not defects', () => {
  assert.equal(parseIssue({ number: 17, title: '[Mission] AL1', state: 'open', body: 'no contract' }).error, '')
  assert.equal(parseIssue({ number: 18, title: '[Epic] AL1-SQL', state: 'open', body: 'x' }).error, '')
  assert.equal(parseIssue({ number: 52, title: '[BUG-P1] perf', state: 'open', body: 'x' }).error, '')
  assert.equal(parseIssue({ number: 22, title: '[WP] broken', state: 'open', body: 'x' }).error, 'no Execution Contract block')
})

test('view: stale flag and broken rows are surfaced', () => {
  const stale = milestoneView(buildSnapshot([issue(22, { wp: 'AL1-A-01' })], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW }), { now: '2026-12-08T09:00:00.000Z' })
  assert.equal(stale.stale, true)
  const broken = buildSnapshot([{ number: 9, title: '[WP] broken', state: 'open', body: 'none' }], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW })
  assert.equal(broken.issues[0].error, 'no Execution Contract block')
  assert.equal(milestoneView(broken, { now: NOW }).totals.broken, 1)
})

test('view: exposes non-WP issues as a sorted read-only list outside the WP graph', () => {
  const snapshot = buildSnapshot([
    { number: 100, title: '[BUG-P1] crash', state: 'open', body: 'no contract' },
    { number: 54, title: '[Closeout] document', state: 'closed', body: 'shipped' },
    { number: 17, title: '[Mission] AL1', state: 'open', body: 'mission notes' },
    issue(22, { wp: 'AL1-A-01' }, 'closed'),
    { number: 53, title: '[WP] missing contract', state: 'open', body: 'not a contract' },
  ], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW })
  const view = milestoneView(snapshot, { now: NOW })

  assert.deepEqual(view.otherIssues, [
    { number: 17, title: '[Mission] AL1', state: 'open' },
    { number: 54, title: '[Closeout] document', state: 'closed' },
    { number: 100, title: '[BUG-P1] crash', state: 'open' },
  ])
  assert.deepEqual(Object.keys(view.otherIssues[0]).sort(), ['number', 'state', 'title'])
  assert.deepEqual(view.broken.map((item) => item.number), [53])
  assert.equal(view.totals.issues, 5)
  assert.equal(view.totals.wps, 1)
  assert.equal(view.totals.other, 3)
  assert.equal(view.totals.broken, 1)
  assert.equal(view.totals.closed, 1, 'only closed WPs count toward completion')
  assert.equal(view.totals.wps + view.totals.other + view.totals.broken, view.totals.issues)
  assert.equal(view.wps.some((row) => [17, 54, 100].includes(row.number)), false)
})

test('normalizeMilestone: corrupt cache degrades to null, junk rows are filtered', () => {
  assert.equal(normalizeMilestone(null), null)
  assert.equal(normalizeMilestone({}), null)
  assert.equal(normalizeMilestone({ repo: '' }), null)
  const normalized = normalizeMilestone({ repo: 'o/r', issues: [{ number: 1, wp: 'AL1-A-01', depends: ['x', 2], write: 'nope' }, null] })
  assert.equal(normalized.issues.length, 1)
  assert.deepEqual(normalized.issues[0].depends, ['x'])
  assert.deepEqual(normalized.issues[0].write, [])
})

test('board: snapshot round-trips through normalizeBoard and bumps revision', () => {
  const snapshot = buildSnapshot([issue(22, { wp: 'AL1-A-01' })], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: { G1: false }, fetchedAt: NOW })
  const next = setMilestoneSnapshot(emptyBoard(), snapshot)
  assert.equal(next.revision, 1)
  const reloaded = normalizeBoard(JSON.parse(JSON.stringify(next)))
  assert.equal(reloaded.milestones.length, 1)
  assert.equal(reloaded.milestones[0].repo, 'o/r')
  assert.equal(reloaded.milestones[0].issues[0].wp, 'AL1-A-01')
  const cleared = clearMilestone(reloaded)
  assert.deepEqual(cleared.milestones, [])
  assert.equal(cleared.revision, 2)
})

test('board: an invalid snapshot is rejected instead of silently dropped', () => {
  assert.throws(() => setMilestoneSnapshot(emptyBoard(), { repo: '' }), (error) => error.code === 'invalid_input')
})

test('claimPlan: branch, base and annotations for the default checkout', () => {
  const plan = claimPlan({ wp: 'AL1-SQL-00a', design: 'docs/architecture/designs/AL1-SQL-SEAM.md', designSection: '§4', clause: 'N/A', oracle: 'spec' })
  assert.equal(plan.branch, 'wp/al1-sql-00a')
  assert.equal(plan.base, 'origin/main')
  assert.deepEqual(plan.commands, [
    'git fetch origin',
    'git switch -c wp/al1-sql-00a origin/main',
    '# design: docs/architecture/designs/AL1-SQL-SEAM.md \u00b7 §4',
    '# clause: N/A \u00b7 oracle: spec',
  ])
  assert.match(plan.text, /git switch -c/)
})

test('claimPlan: optional worktree variant never emits a second branch creation', () => {
  const plan = claimPlan({ wp: 'AL1-API-05' }, { base: 'origin/release', worktree: true })
  assert.equal(plan.branch, 'wp/al1-api-05')
  assert.deepEqual(plan.commands, [
    'git fetch origin',
    'git worktree add ../wt-al1-api-05 -b wp/al1-api-05 origin/release',
    'cd ../wt-al1-api-05',
  ])
})

test('claimPlan: rejects an empty work package id', () => {
  assert.throws(() => claimPlan({ wp: '' }), /requires a work package id/)
})

test('view: every row carries both claim command variants', () => {
  const issues = [issue(26, { wp: 'AL1-SQL-01', design: 'docs/architecture/designs/AL1-SQL-SEAM.md', designSection: '§3' })]
  const view = milestoneView(buildSnapshot(issues, { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW }), { now: NOW })
  const row = view.wps[0]
  assert.equal(row.branch, 'wp/al1-sql-01')
  assert.ok(row.commands.includes('git switch -c wp/al1-sql-01 origin/main'))
  assert.ok(row.worktreeCommands.includes('git worktree add ../wt-al1-sql-01 -b wp/al1-sql-01 origin/main'))
  assert.ok(row.commands.some((line) => line.startsWith('# design:')))
})

test('registry: two milestones coexist, upsert by key, remove one or all', () => {
  const one = buildSnapshot([issue(22, { wp: 'AL1-A-01' })], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW })
  const two = buildSnapshot([issue(30, { wp: 'AL2-B-01' })], { repo: 'o/r', number: 2, title: 'AL2', branch: 'b', gates: {}, fetchedAt: NOW })
  const a = setMilestoneSnapshot(emptyBoard(), one)
  const b = setMilestoneSnapshot(a, two)
  assert.equal(b.milestones.length, 2)
  assert.equal(milestoneView(b.milestones[0]).number, 2, 'newest first')
  // re-syncing the older one moves it to the front instead of duplicating
  const again = setMilestoneSnapshot(b, { ...one, fetchedAt: '2026-12-08T07:00:00.000Z' })
  assert.equal(again.milestones.length, 2)
  assert.equal(again.milestones[0].number, 1)
  const oneGone = clearMilestone(again, 'o/r#1')
  assert.deepEqual(oneGone.milestones.map((item) => item.number), [2])
  const allGone = clearMilestone(again)
  assert.deepEqual(allGone.milestones, [])
})

test('registry: legacy single snapshot still normalizes into the array', () => {
  const snapshot = buildSnapshot([issue(22, { wp: 'AL1-A-01' })], { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW })
  const legacy = normalizeBoard({ version: 1, milestone: snapshot })
  assert.equal(legacy.milestones.length, 1)
  assert.equal(legacy.milestones[0].number, 1)
})

test('view: parents, groups, dependency layers and critical flags', () => {
  const issues = [
    { number: 18, title: '[Epic] AL1-SQL', state: 'open', body: 'x' },
    { number: 19, title: '[Epic] AL1-API', state: 'open', body: 'x' },
    issue(22, { wp: 'AL1-A-01', parent: '"#18"', depends: [] }),
    issue(23, { wp: 'AL1-A-02', parent: '"#18"', depends: ['AL1-A-01'] }),
    issue(24, { wp: 'AL1-B-01', parent: '"#19"', depends: [] }),
  ]
  const view = milestoneView(buildSnapshot(issues, { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW }), { now: NOW })
  const byWp = new Map(view.wps.map((row) => [row.wp, row]))
  assert.equal(byWp.get('AL1-A-01').parent, 18)
  assert.equal(byWp.get('AL1-A-01').layer, 1)
  assert.equal(byWp.get('AL1-A-02').layer, 2)
  assert.equal(byWp.get('AL1-B-01').layer, 1)
  assert.equal(byWp.get('AL1-A-01').critical, true)
  assert.equal(byWp.get('AL1-B-01').critical, false)
  assert.deepEqual(view.groups.map((group) => group.parent), [18, 19])
  assert.equal(view.groups[0].title, '[Epic] AL1-SQL')
  assert.deepEqual(view.groups[0].wps, ['AL1-A-01', 'AL1-A-02'])
  assert.equal(view.groups[1].ready + view.groups[1].blocked, 1)
})

test('designAnchor / designBody / designDrift classify a reviewed design', () => {
  const reviewed = '# Design\n\n## 3. Contract\n\nbody\n'
  const withReview = `${reviewed}\n## 14. 评审记录\n\n\`\`\`json\n{"doc_rev": "docs/architecture/designs/X.md@f809241509fa38cbba5ef552b74b549bdd384bbb"}\n\`\`\`\n`
  assert.equal(designAnchor(withReview), 'f809241509fa38cbba5ef552b74b549bdd384bbb')
  assert.equal(designBody(withReview), reviewed)
  // review block alone appended after the review: still the reviewed body
  assert.equal(designDrift(withReview, reviewed), 'none')
  // body edited after review: the anchor is still there, the body moved
  const driftedBody = withReview.replace('body\n', 'body\n> extra line\n')
  assert.equal(designAnchor(driftedBody), 'f809241509fa38cbba5ef552b74b549bdd384bbb')
  assert.equal(designDrift(driftedBody, reviewed), 'body')
  // no anchor at all (plans)
  assert.equal(designDrift('# Plan\n', null), 'unpinned')
  // anchor commit unavailable locally
  assert.equal(designDrift(withReview, null), 'missing')
})

test('designRefFrom: issue link wins, then mission branch, then origin/main', () => {
  const path = 'docs/architecture/designs/AL1-SQL-SEAM.md'
  const body = `Design: [\`${path}\`](https://github.com/o/r/blob/claude/branch-45f982/${path})`
  assert.deepEqual(designRefFrom(body, path, 'mission-branch'), { ref: 'claude/branch-45f982', source: 'issue-link' })
  assert.deepEqual(designRefFrom('no link here', path, 'mission-branch'), { ref: 'mission-branch', source: 'mission-branch' })
  assert.deepEqual(designRefFrom('', path, ''), { ref: 'origin/main', source: 'default' })
  // a link for a different path must not be used
  assert.deepEqual(designRefFrom(`https://github.com/o/r/blob/claude/x/docs/other.md`, path, 'mission-branch'), { ref: 'mission-branch', source: 'mission-branch' })
})

test('parseIssue records the derived design ref and its source', () => {
  const path = 'docs/architecture/designs/AL1-SQL-SEAM.md'
  const body = `${contract({ wp: 'AL1-A-01', design: path })}\n\nDesign: [x](https://github.com/o/r/blob/claude/b45/${path})`
  const parsed = parseIssue({ number: 1, title: '[WP] AL1-A-01', state: 'open', body }, {})
  assert.equal(parsed.designRef, 'claude/b45')
  assert.equal(parsed.designRefSource, 'issue-link')
})

test('view: merge commands appear only when the ref is not the base', () => {
  const path = 'docs/architecture/designs/AL1-SQL-SEAM.md'
  const withRef = issue(26, { wp: 'AL1-SQL-01', design: path })
  withRef.body += `\n\nDesign: [x](https://github.com/o/r/blob/claude/b45/${path})`
  const noRef = issue(27, { wp: 'AL1-SQL-02', design: path })
  const view = milestoneView(buildSnapshot([withRef, noRef], { repo: 'o/r', number: 1, title: 'AL1', branch: '', gates: {}, fetchedAt: NOW }), { now: NOW })
  const byWp = new Map(view.wps.map((row) => [row.wp, row]))
  assert.deepEqual(byWp.get('AL1-SQL-01').mergeCommands, ['git merge --no-ff origin/claude/b45 --no-edit'])
  assert.deepEqual(byWp.get('AL1-SQL-02').mergeCommands, [])
  assert.equal(byWp.get('AL1-SQL-02').designRefSource, 'default')
})

test('claimPlan: mergeDesign inserts the merge after the branch creation', () => {
  const plan = claimPlan({ wp: 'AL1-SQL-01', designRef: 'claude/b45' }, { mergeDesign: true })
  assert.deepEqual(plan.commands, [
    'git fetch origin',
    'git switch -c wp/al1-sql-01 origin/main',
    'git merge --no-ff origin/claude/b45 --no-edit',
  ])
  // the base itself is never merged into itself
  const same = claimPlan({ wp: 'AL1-A-01', designRef: 'origin/main' }, { mergeDesign: true })
  assert.equal(same.commands.includes('git merge --no-ff origin/main --no-edit'), false)
})

test('workBrief: composes design, contract, commands, write scope, DoD and stop conditions', () => {
  const issues = [
    issue(22, { wp: 'AL1-A-00a', design: 'docs/architecture/designs/AL1-SQL-SEAM.md', design_section: '"§4, §13"', clause: 'N/A', oracle: 'spec', owner_gates: ['G1', 'G3'] }),
    issue(23, { wp: 'AL1-A-01', depends: ['AL1-A-00a'] }),
  ]
  const view = milestoneView(buildSnapshot(issues, { repo: 'o/r', number: 1, title: 'AL1', branch: 'claude/x', gates: { G1: false, G3: false }, fetchedAt: NOW }), { now: NOW })
  const row = view.wps.find((item) => item.wp === 'AL1-A-00a')
  const brief = workBrief({ ...row, milestone: 'o/r#1', write: ['packages/x/**', 'docs/STATUS.md'], dod: ['pnpm check', 'pnpm verify'] }, { worktree: true })
  assert.match(brief, /^# AL1-A-00a · issue #22/)
  assert.match(brief, /## 设计/)
  assert.match(brief, /docs\/architecture\/designs\/AL1-SQL-SEAM\.md/)
  assert.match(brief, /小节：§4, §13/)
  assert.match(brief, /基线：`claude\/x`（mission-branch）/)
  assert.match(brief, /G1（未勾选）、G3（未勾选）/)
  assert.match(brief, /git worktree add ..\/wt-al1-a-00a/)
  assert.match(brief, /- `packages\/x\/\*\*`/)
  assert.match(brief, /- \[ \] `pnpm verify`/)
  assert.match(brief, /## 停止条件/)
  assert.match(brief, /放宽规则/)
})

test('workBrief: marks open dependencies instead of listing them as satisfied', () => {
  const issues = [
    issue(22, { wp: 'AL1-A-00a' }),
    issue(23, { wp: 'AL1-A-01', depends: ['AL1-A-00a'] }),
  ]
  const view = milestoneView(buildSnapshot(issues, { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW }), { now: NOW })
  const brief = workBrief({ ...view.wps.find((item) => item.wp === 'AL1-A-01'), write: [], dod: [] })
  assert.match(brief, /depends：AL1-A-00a（未闭合）/)
  assert.match(brief, /owner gates：无/)
})

test('session bindings: normalize junk, upsert, clear, round-trip', () => {
  assert.deepEqual(normalizeMilestoneSessions(null), {})
  assert.deepEqual(Object.keys(normalizeMilestoneSessions({ a: { sessionId: 's1' }, b: { nope: 1 }, '': {} })), ['a'])

  const key = 'o/r#1:AL1-A-01'
  const first = setMilestoneSession(emptyBoard(), key, 'session-1', { now: NOW })
  assert.equal(first.revision, 1)
  assert.equal(first.milestoneSessions[key].sessionId, 'session-1')
  assert.equal(first.milestoneSessions[key].createdAt, NOW)

  const second = setMilestoneSession(first, key, 'session-2', { now: NOW })
  assert.equal(second.revision, 2)
  assert.equal(Object.keys(second.milestoneSessions).length, 1, 'upsert, not append')
  assert.equal(second.milestoneSessions[key].sessionId, 'session-2')

  const cleared = clearMilestoneSession(second, key)
  assert.deepEqual(cleared.milestoneSessions, {})
  assert.equal(cleared.revision, 3)
  assert.equal(clearMilestoneSession(cleared, 'missing'), cleared)

  assert.equal(normalizeBoard(JSON.parse(JSON.stringify(second))).milestoneSessions[key].sessionId, 'session-2')
})

test('session bindings: a key and a sessionId are both required', () => {
  assert.throws(() => setMilestoneSession(emptyBoard(), '', 's1'), (error) => error.code === 'invalid_input')
  assert.throws(() => setMilestoneSession(emptyBoard(), 'k', ''), (error) => error.code === 'invalid_input')
})

test('workBrief: an existing worktree replaces the command block', () => {
  const row = { wp: 'AL1-A-01', number: 22, title: 't', state: 'open', layer: 1, design: 'd.md', designSection: '§1', designRef: 'claude/x', designRefSource: 'issue-link', clause: 'C', oracle: 'spec', depends: [], openDeps: [], gates: [], gatesUnchecked: [], critical: false, write: ['w'], dod: ['pnpm check'] }
  const brief = workBrief(row, { worktree: true, worktreeState: { path: '/abs/.dsh/worktrees/al1-a-01', relPath: '.dsh/worktrees/al1-a-01', exists: true } })
  assert.match(brief, /## 工作区/)
  assert.match(brief, /无需 cd/)
  assert.equal(brief.includes('git worktree add'), false)
  assert.equal(brief.includes('## 开工命令'), false)
})

test('workBrief: a failed worktree keeps the commands and explains why', () => {
  const row = { wp: 'AL1-A-01', number: 22, title: 't', state: 'open', layer: 1, design: 'd.md', designSection: '§1', designRef: 'claude/x', designRefSource: 'issue-link', clause: 'C', oracle: 'spec', depends: [], openDeps: [], gates: [], gatesUnchecked: [], critical: false, write: [], dod: [] }
  const brief = workBrief(row, { worktree: true, worktreeState: { path: '/x', relPath: 'x', exists: false, error: 'branch-exists' } })
  assert.match(brief, /## 开工命令/)
  assert.match(brief, /## 工作区创建失败/)
  assert.match(brief, /branch-exists/)
})

test('view: a snapshot without a derived design ref is flagged', () => {
  // A board synced before design-ref derivation stores the path with no ref.
  const snapshot = normalizeMilestone({
    repo: 'o/r', number: 1, title: 'AL1', branch: '', gates: {}, fetchedAt: NOW,
    issues: [
      { number: 26, wp: 'AL1-SQL-01', design: 'docs/x.md', designRef: 'claude/b45' },
      { number: 27, wp: 'AL1-SQL-02', design: 'docs/x.md' },
      { number: 28, wp: 'AL1-SQL-03' },
    ],
  })
  const view = milestoneView(snapshot, { now: NOW })
  const byWp = new Map(view.wps.map((row) => [row.wp, row]))
  assert.equal(byWp.get('AL1-SQL-01').designRefUnknown, false)
  assert.equal(byWp.get('AL1-SQL-02').designRefUnknown, true)
  assert.equal(byWp.get('AL1-SQL-03').designRefUnknown, false, 'no design means nothing to derive')
})


function meta(overrides = {}) {
  return { repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW, ...overrides }
}

function lateDependencyIssues() {
  return [
    issue(22, { wp: 'AL1-A', depends: [] }),
    issue(23, { wp: 'AL1-B', depends: ['AL1-A'] }),
    issue(24, { wp: 'AL1-C', depends: ['AL1-B'] }),
    issue(50, { wp: 'AL1-D', depends: ['AL1-C'] }),
    issue(51, { wp: 'AL1-E', depends: ['AL1-C'] }),
    issue(52, { wp: 'AL1-F', depends: ['AL1-C'] }),
    issue(25, { wp: 'AL1-HOST', depends: ['AL1-D', 'AL1-E', 'AL1-F'] }),
  ]
}

test('view: execution order follows depends, not issue creation order', () => {
  const view = milestoneView(buildSnapshot(lateDependencyIssues(), meta()), { now: NOW })
  const position = new Map(view.wps.map((row, index) => [row.wp, index]))
  assert.deepEqual(view.wps.slice(0, 3).map((row) => row.wp), ['AL1-A', 'AL1-B', 'AL1-C'])
  for (const dep of ['AL1-D', 'AL1-E', 'AL1-F']) assert.ok(position.get(dep) < position.get('AL1-HOST'))
  assert.deepEqual(view.wps.map((row) => row.wp).at(-1), 'AL1-HOST', 'HOST must land after its late dependencies')
  assert.deepEqual(view.criticalPath, ['AL1-A', 'AL1-B', 'AL1-C', 'AL1-D', 'AL1-HOST'])
  assert.deepEqual(view.derivedOrder, view.wps.map((row) => row.wp))
})

test('view: a plan is applied, and an invalid plan falls back to derived', () => {
  const snapshot = buildSnapshot(lateDependencyIssues(), meta())
  const auto = milestoneView(snapshot, { now: NOW })
  const order = auto.wps.map((row) => row.wp)
  const planned = milestoneView(snapshot, { now: NOW, plan: { order, source: 'agent', updatedAt: NOW, note: 'ok' } })
  assert.equal(planned.orderSource, 'plan')
  assert.equal(planned.plan.status, 'applied')
  assert.deepEqual(planned.wps.map((row) => row.wp), order)
  assert.deepEqual(planned.wps.map((row) => row.order), order.map((_, index) => index + 1))

  // A custom valid order: D/E/F are independent within their layer.
  const swapped = [...order]
  const d = swapped.indexOf('AL1-D')
  const e = swapped.indexOf('AL1-E')
  ;[swapped[d], swapped[e]] = [swapped[e], swapped[d]]
  const custom = milestoneView(snapshot, { now: NOW, plan: { order: swapped, source: 'user', updatedAt: NOW } })
  assert.equal(custom.orderSource, 'plan')
  assert.ok(custom.wps.findIndex((row) => row.wp === 'AL1-E') < custom.wps.findIndex((row) => row.wp === 'AL1-D'))

  const bad = [...order]
  const host = bad.indexOf('AL1-HOST')
  const late = bad.indexOf('AL1-D')
  ;[bad[host], bad[late]] = [bad[late], bad[host]]
  const invalid = milestoneView(snapshot, { now: NOW, plan: { order: bad, source: 'user', updatedAt: NOW } })
  assert.equal(invalid.orderSource, 'derived')
  assert.equal(invalid.plan.status, 'invalid')
  assert.ok(invalid.plan.issues.some((issueItem) => issueItem.code === 'violation'))
  assert.deepEqual(invalid.wps.map((row) => row.wp), order, 'falls back to the derived order')

  // A sync that adds a WP makes the stored full order incomplete; the plan is
  // kept for editing, but the view falls back to the derived order.
  const extended = buildSnapshot([
    ...lateDependencyIssues(),
    issue(60, { wp: 'AL1-NEW', depends: ['AL1-HOST'] }),
  ], meta())
  const afterSync = milestoneView(extended, { now: NOW, plan: { order, source: 'agent', updatedAt: NOW } })
  assert.equal(afterSync.orderSource, 'derived')
  assert.equal(afterSync.plan.status, 'invalid')
  assert.ok(afterSync.plan.issues.some((issueItem) => issueItem.code === 'missing'))
  assert.equal(afterSync.plan.order.length, order.length, 'the stored plan is not silently rewritten')
})

test('plan validation: missing, unknown, duplicate, cycle, external', () => {
  const snapshot = buildSnapshot(lateDependencyIssues(), meta())
  const view = milestoneView(snapshot, { now: NOW })
  const order = view.wps.map((row) => row.wp)
  assert.deepEqual(validatePlan(order, view.wps), [])
  const missing = validatePlan(order.slice(1), view.wps).map((item) => item.code)
  assert.ok(missing.includes('missing'))
  const unknown = validatePlan([...order, 'AL1-NOPE'], view.wps).map((item) => item.code)
  assert.ok(unknown.includes('unknown'))
  const duplicate = validatePlan([...order, order[0]], view.wps).map((item) => item.code)
  assert.ok(duplicate.includes('duplicate'))
  const hostFirst = ['AL1-HOST', ...order.filter((wp) => wp !== 'AL1-HOST')]
  const violations = validatePlan(hostFirst, view.wps).filter((item) => item.code === 'violation')
  assert.equal(violations.length, 3, 'D/E/F all must precede HOST')

  const cyclic = milestoneView(buildSnapshot([
    issue(1, { wp: 'AL1-X', depends: ['AL1-Y'] }),
    issue(2, { wp: 'AL1-Y', depends: ['AL1-X'] }),
  ], meta()), { now: NOW })
  assert.equal(cyclic.wps.every((row) => row.cycle === true), true)
  assert.deepEqual(cyclic.criticalPath, [])
  assert.equal(validatePlan(['AL1-X', 'AL1-Y'], cyclic.wps)[0].code, 'cycle')

  const external = milestoneView(buildSnapshot([
    issue(1, { wp: 'AL1-A', depends: ['AL1-MISSING'] }),
  ], meta()), { now: NOW })
  assert.deepEqual(external.wps[0].externalDeps, ['AL1-MISSING'])
  assert.equal(external.wps[0].ready, false)
  assert.deepEqual(validatePlan(['AL1-A'], external.wps), [], 'external deps are not edges in this milestone')
})

test('critical path: deterministic when two chains have the same length', () => {
  const diamond = [
    issue(1, { wp: 'AL1-A', depends: [] }),
    issue(2, { wp: 'AL1-B', depends: ['AL1-A'] }),
    issue(3, { wp: 'AL1-C', depends: ['AL1-A'] }),
    issue(4, { wp: 'AL1-D', depends: ['AL1-B', 'AL1-C'] }),
  ]
  const one = milestoneView(buildSnapshot(diamond, meta()), { now: NOW }).criticalPath
  const reversed = [diamond[0], diamond[2], diamond[1], diamond[3]]
  const two = milestoneView(buildSnapshot(reversed, meta()), { now: NOW }).criticalPath
  assert.deepEqual(one, two)
  assert.deepEqual(one, ['AL1-A', 'AL1-B', 'AL1-D'])
})

test('board: milestone plans persist, normalize, clear with the snapshot', () => {
  const snapshot = buildSnapshot(lateDependencyIssues(), meta())
  const key = `${snapshot.repo}#${snapshot.number}`
  const board = setMilestoneSnapshot(emptyBoard(), snapshot)
  const order = ['AL1-A', 'AL1-B', 'AL1-C', 'AL1-D', 'AL1-E', 'AL1-F', 'AL1-HOST']
  const planned = setMilestonePlan(board, key, order, { source: 'agent', note: 'why', now: NOW })
  assert.equal(planned.revision, board.revision + 1)
  assert.deepEqual(planned.milestonePlans[key].order, order)
  assert.equal(planned.milestonePlans[key].source, 'agent')
  assert.equal(planned.milestonePlans[key].updatedAt, NOW)
  const normalized = normalizeBoard(JSON.parse(JSON.stringify(planned)))
  assert.deepEqual(normalized.milestonePlans[key].order, order)
  assert.equal(normalized.milestonePlans[key].note, 'why')

  const resynced = setMilestoneSnapshot(planned, snapshot)
  assert.ok(resynced.milestonePlans[key], 'sync keeps the plan')

  const cleared = clearMilestonePlan(planned, key)
  assert.deepEqual(cleared.milestonePlans, {})
  const removed = clearMilestone(planned, key)
  assert.deepEqual(removed.milestonePlans, {})
  assert.deepEqual(removed.milestones, [])
  assert.deepEqual(normalizeMilestonePlans({ bad: null, '': { order: ['A'] }, 'o/r#1': { order: ['AL1-A'], note: 1, source: 'robot' } }), {
    'o/r#1': { version: 1, order: ['AL1-A'], note: '', source: '', updatedAt: '' },
  })
})
