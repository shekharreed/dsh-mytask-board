/** Work-package PR hand-off: pure drafts, links, plan and one-shot creation. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BoardStore } from '../src/host/store.js'
import { TaskBoardService } from '../src/host/service.js'
import { createGitHubPr, githubPr, parseGithubRemote, parseNameStatus, parsePrUrl, runWithInput } from '../src/host/pull-request.js'
import {
  BoardError, clearMilestone, clearMilestonePr, emptyBoard, normalizeBoard, normalizeMilestonePrs,
  setMilestonePr, setMilestoneSession, setMilestoneSnapshot,
} from '../src/core/board.js'
import { buildSnapshot } from '../src/core/milestone.js'
import { buildPrDraft, defaultPrTitle, matchesWritePattern, outsideWriteSet, prKey } from '../src/core/pr.js'

const NOW = '2026-12-25T00:00:00.000Z'

function contract(fields) {
  const lines = ['wp: ' + fields.wp]
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'wp') continue
    if (Array.isArray(value)) {
      lines.push(`${key}:`)
      for (const item of value) lines.push(`  - ${item}`)
    } else lines.push(`${key}: ${value}`)
  }
  return '```yaml\n' + lines.join('\n') + '\n```'
}

function wpIssue(overrides = {}) {
  const fields = {
    clause: 'AL-A-01', oracle: 'spec', design: 'docs/design.md', design_section: '§1',
    write: ['feature.txt'], dod: ['pnpm verify'], ...overrides,
  }
  return {
    number: 22,
    title: `[WP] ${fields.wp ?? 'AL1-A'} · demo`,
    state: 'open',
    body: `## Contract\n\n${contract({ wp: 'AL1-A', ...fields })}`,
  }
}

function oneWorkPackage(overrides = {}) {
  return buildSnapshot([wpIssue(overrides)], {
    repo: 'o/r', number: 1, title: 'AL1', branch: 'b', gates: {}, fetchedAt: NOW,
  })
}

test('PR draft: strips [WP], defaults to Closes, and never ticks DoD', () => {
  assert.equal(defaultPrTitle({ title: '[WP] AL1-A · demo' }, 'AL1-A'), 'AL1-A · demo')
  const draft = buildPrDraft({
    issue: {
      number: 22, wp: 'AL1-A', title: '[WP] AL1-A · demo', dod: ['pnpm verify', 'owner sign-off'],
      design: 'docs/design.md', designSection: '§1',
    },
    isDefaultBase: true,
  })
  assert.match(draft.title, /^AL1-A · demo$/)
  assert.match(draft.body, /^Closes #22\n/)
  assert.match(draft.body, /- \[ \] pnpm verify/)
  assert.match(draft.body, /- \[ \] owner sign-off/)
  assert.doesNotMatch(draft.body, /- \[x\]/)
  const custom = buildPrDraft({ issue: { number: 22, wp: 'AL1-A', title: 'x' }, isDefaultBase: false })
  assert.match(custom.body, /^Refs #22\n/)
  assert.doesNotMatch(custom.body, /Definition of Done/)
})

test('write-set matcher: exact, glob and directory patterns', () => {
  assert.equal(matchesWritePattern('packages/core/events/test/support/property.ts', 'packages/core/events/test/**'), true)
  assert.equal(matchesWritePattern('packages/core/other.ts', 'packages/core/events/test/**'), false)
  assert.equal(matchesWritePattern('docs/status/a.md', 'docs/status/'), true)
  assert.equal(matchesWritePattern('feature.txt', 'feature.txt'), true)
  assert.deepEqual(outsideWriteSet(['feature.txt', 'other.txt', 'other.txt', 'docs/status/a.md'], ['feature.txt', 'docs/status/**']), ['other.txt'])
})

test('board: milestonePrs round-trips, validates junk, and is cleared with its milestone', () => {
  const base = emptyBoard()
  assert.deepEqual(base.milestonePrs, {})
  const snapshot = oneWorkPackage()
  let board = setMilestoneSnapshot(base, snapshot)
  const key = 'o/r#1:AL1-A'
  board = setMilestonePr(board, key, { number: 99, url: 'https://github.com/o/r/pull/99', createdAt: NOW })
  assert.equal(board.revision, 2)
  const normalized = normalizeBoard(JSON.parse(JSON.stringify(board)))
  assert.deepEqual(normalized.milestonePrs[key], { number: 99, url: 'https://github.com/o/r/pull/99', createdAt: NOW })
  assert.deepEqual(normalizeMilestonePrs({ bad: { number: 0, url: 'x' }, nope: null, ok: { number: 3, url: 'https://github.com/o/r/pull/3' } }), {
    ok: { number: 3, url: 'https://github.com/o/r/pull/3', createdAt: '' },
  })
  assert.equal(clearMilestonePr(board, 'missing'), board)
  assert.equal(clearMilestonePr(board, key).milestonePrs[key], undefined)
  const cleared = clearMilestone(board, 'o/r#1')
  assert.deepEqual(cleared.milestonePrs, {})
  assert.deepEqual(cleared.milestones, [])
})

test('host helpers: GitHub remote and PR URL parsing', () => {
  assert.equal(parseGithubRemote('git@github.com:shekharreed/appbase.git'), 'shekharreed/appbase')
  assert.equal(parseGithubRemote('https://github.com/shekharreed/appbase.git'), 'shekharreed/appbase')
  assert.equal(parseGithubRemote('ssh://git@github.com/shekharreed/appbase.git'), 'shekharreed/appbase')
  assert.equal(parseGithubRemote('https://gitlab.com/a/b.git'), null)
  assert.equal(parseGithubRemote('not a remote'), null)
  assert.deepEqual(parsePrUrl('https://github.com/o/r/pull/99'), { repo: 'o/r', number: 99, url: 'https://github.com/o/r/pull/99' })
  assert.equal(parsePrUrl('https://github.com/o/r/issues/99'), null)
  assert.deepEqual(parseNameStatus('M\0a.txt\0R100\0old.txt\0new.txt\0A\0c.txt\0'), [
    { status: 'M', path: 'a.txt' }, { status: 'R', path: 'new.txt', oldPath: 'old.txt' }, { status: 'A', path: 'c.txt' },
  ])
})

async function prFixture(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'task-board-pr-'))
  const store = new BoardStore({ dataDirectory: '.dsh/tasks' })
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com',
    GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
  }
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env })
  git(dir, 'init', '-q', '-b', 'main')
  await writeFile(join(dir, '.gitignore'), '.dsh/\n')
  await writeFile(join(dir, 'a.txt'), 'a')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'init')
  git(dir, 'remote', 'add', 'origin', 'https://github.com/o/r.git')
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  const baseSha = git(dir, 'rev-parse', 'refs/remotes/origin/main').trim()
  const worktree = join(dir, '.dsh', 'worktrees', 'al1-a')
  await mkdir(join(dir, '.dsh', 'worktrees'), { recursive: true })
  git(dir, 'worktree', 'add', '-q', worktree, '-b', 'wp/al1-a', 'main')
  await writeFile(join(worktree, 'feature.txt'), 'feature\n')
  git(worktree, 'add', '-A')
  git(worktree, 'commit', '-q', '-m', 'feat: add feature')
  const headSha = git(worktree, 'rev-parse', 'HEAD').trim()

  const state = {
    auth: { ok: true, message: '' },
    defaultBranch: 'main',
    prs: [],
    remoteSha: null,
    baseRemoteSha: baseSha,
    ancestor: false,
    remoteUrl: 'https://github.com/o/r.git',
    pushes: [],
    creates: [],
    tracks: [],
    refresh: [],
    running: false,
    failCreate: null,
    failPush: null,
    racePr: null,
  }
  const sessionId = 'session-wp'
  const session = { id: sessionId, header: { cwd: worktree, delegationDepth: 0 } }
  const workspace = { id: 'ws-1', path: dir, title: 'test', sessionIds: [sessionId] }
  const ctx = {
    get(name) {
      if (name === 'sessions') return { get: (id) => id === sessionId ? session : undefined }
      if (name === 'workingDirectory') return { get: () => worktree }
      if (name === 'workspaceRegistry') return { list: () => [workspace], get: () => workspace }
      if (name === 'agents') return { get: () => state.running ? { status: 'running' } : undefined }
      if (name === 'forgeSession') return { track: (target, url) => { state.tracks.push([target.id, url]) } }
      return undefined
    },
    logger: { info: () => {} },
  }
  const prHost = {
    authStatus: async () => state.auth,
    repoDefaultBranch: async () => state.defaultBranch,
    listPrsForHead: async () => state.prs,
    listRemoteBases: async () => ['main'],
    remoteHead: async (_cwd, branch) => branch === 'main' ? state.baseRemoteSha : state.remoteSha,
    remoteUrl: async () => state.remoteUrl,
    isAncestor: async () => state.ancestor,
    diffFacts: (cwd, baseRef) => githubPr.diffFacts(cwd, baseRef),
    pushBranch: async (cwd, branch) => {
      if (state.failPush !== null) throw new Error(state.failPush)
      state.pushes.push({ cwd, branch })
    },
    createPr: async (input) => {
      if (state.failCreate !== null) {
        if (state.racePr !== null) state.prs = [state.racePr]
        throw new Error(state.failCreate)
      }
      state.creates.push(input)
      return { number: 99, url: 'https://github.com/o/r/pull/99' }
    },
    refreshBase: async (cwd, branch) => { state.refresh.push({ cwd, branch }) },
  }
  const service = new TaskBoardService({ store, ctx, pullRequest: prHost })
  const project = { workspaceId: 'ws-1', name: 'test', path: dir }
  const snapshot = oneWorkPackage(options.issue ?? {})
  await store.withBoard(dir, service.meta(project), undefined, async (board) => {
    let next = setMilestoneSnapshot(board, snapshot)
    next = setMilestoneSession(next, 'o/r#1:AL1-A', sessionId)
    return { board: next }
  })
  return {
    dir, store, service, project, worktree, sessionId, headSha, baseSha, state, ctx,
    setBlocked: async (overrides) => {
      const board = await store.readBoard(dir, service.meta(project))
      const next = setMilestoneSnapshot(board, oneWorkPackage(overrides))
      await store.withBoard(dir, service.meta(project), undefined, async () => ({ board: next }))
    },
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}

test('prPlan: eligible package has prefill, no warnings, and a planId', async () => {
  const fx = await prFixture()
  try {
    const facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    assert.equal(facts.eligible, true)
    assert.equal(typeof facts.planId, 'string')
    assert.match(facts.planId, /^pr_[0-9a-f]{32}$/)
    assert.equal(facts.base.name, 'main')
    assert.equal(facts.head.sha, fx.headSha)
    assert.equal(facts.push.needed, true)
    assert.equal(facts.commits.count, 1)
    assert.equal(facts.files.changed, 1)
    assert.deepEqual(facts.blocked, [])
    assert.deepEqual(facts.warnings, [])
    assert.match(facts.body, /^Closes #22\n/)
    assert.equal(facts.draft, true)
    assert.equal(facts.issue.number, 22)
    assert.equal(fx.state.pushes.length, 0)
    assert.equal(fx.state.creates.length, 0)
  } finally {
    await fx.cleanup()
  }
})

test('prPlan: blockers are descriptive and no planId is issued', async () => {
  const fx = await prFixture()
  try {
    fx.state.auth = { ok: false, message: 'not logged in' }
    let facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    assert.equal(facts.eligible, false)
    assert.equal(facts.planId, null)
    assert.ok(facts.blocked.some((item) => item.code === 'auth-unavailable'))
    fx.state.auth = { ok: true, message: '' }

    fx.state.prs = [{ number: 7, url: 'https://github.com/o/r/pull/7', state: 'open', isDraft: true, headRefOid: fx.headSha, baseRefName: 'main' }]
    facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    assert.ok(facts.blocked.some((item) => item.code === 'pr-exists'))
    assert.equal(facts.existingPr.number, 7)
    fx.state.prs = []

    await writeFile(join(fx.worktree, 'dirty.txt'), 'dirty')
    facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    assert.ok(facts.blocked.some((item) => item.code === 'dirty'))
    assert.equal(facts.planId, null)
  } finally {
    await fx.cleanup()
  }
})

test('prPlan: outside-write-set is a warning requiring acknowledgement', async () => {
  const fx = await prFixture({ issue: { write: [] } })
  try {
    const facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    assert.equal(facts.eligible, true)
    assert.ok(facts.warnings.some((item) => item.code === 'outside-write-set'))
    assert.deepEqual(facts.files.outsideWriteSet, ['feature.txt'])
    await assert.rejects(
      () => fx.service.milestonePrCreate(fx.project, { wp: 'AL1-A', planId: facts.planId, title: facts.title, body: facts.body }),
      (error) => error instanceof BoardError && error.code === 'invalid_input',
    )
    assert.equal(fx.state.creates.length, 0)
    assert.equal(fx.state.pushes.length, 0, 'a missing acknowledgement writes nothing')
    const created = await fx.service.milestonePrCreate(fx.project, {
      wp: 'AL1-A', planId: facts.planId, title: facts.title, body: facts.body,
      acknowledgedWarnings: ['outside-write-set'],
    })
    assert.equal(created.pr.number, 99)
    assert.equal(fx.state.creates[0].draft, true)
  } finally {
    await fx.cleanup()
  }
})

test('prCreate: happy path pushes, creates a draft, records the link, and tracks the Session', async () => {
  const fx = await prFixture()
  try {
    const facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    const created = await fx.service.milestonePrCreate(fx.project, {
      wp: 'AL1-A', planId: facts.planId, title: 'AL1-A · custom title', body: 'Closes #22\n\n## Summary\nready', draft: true,
    })
    assert.equal(created.created, true)
    assert.equal(created.pr.number, 99)
    assert.equal(created.pr.url, 'https://github.com/o/r/pull/99')
    assert.equal(created.pr.isDraft, true)
    assert.equal(fx.state.pushes.length, 1)
    assert.equal(fx.state.pushes[0].branch, 'wp/al1-a')
    assert.equal(fx.state.creates.length, 1)
    assert.equal(fx.state.creates[0].repo, 'o/r')
    assert.equal(fx.state.creates[0].base, 'main')
    assert.equal(fx.state.creates[0].title, 'AL1-A · custom title')
    assert.equal(fx.state.creates[0].body, 'Closes #22\n\n## Summary\nready')
    assert.deepEqual(fx.state.tracks, [['session-wp', 'https://github.com/o/r/pull/99']])
    const board = await fx.store.readBoard(fx.dir, fx.service.meta(fx.project))
    assert.deepEqual(board.milestonePrs['o/r#1:AL1-A'].number, 99)
    assert.equal(board.milestonePrs['o/r#1:AL1-A'].url, 'https://github.com/o/r/pull/99')

    const again = await fx.service.milestonePrCreate(fx.project, {
      wp: 'AL1-A', planId: facts.planId, title: facts.title, body: facts.body,
    }).then(() => null, (error) => error)
    assert.ok(again instanceof BoardError && again.code === 'conflict')
    assert.equal(fx.state.pushes.length, 1, 'a consumed plan cannot push again')
    assert.equal(fx.state.creates.length, 1)
  } finally {
    await fx.cleanup()
  }
})

test('prCreate: no push when the remote already has the same HEAD', async () => {
  const fx = await prFixture()
  try {
    fx.state.remoteSha = fx.headSha
    const facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    assert.equal(facts.push.needed, false)
    await fx.service.milestonePrCreate(fx.project, {
      wp: 'AL1-A', planId: facts.planId, title: facts.title, body: facts.body, draft: false,
    })
    assert.equal(fx.state.pushes.length, 0)
    assert.equal(fx.state.creates.length, 1)
    assert.equal(fx.state.creates[0].draft, false)
  } finally {
    await fx.cleanup()
  }
})

test('prCreate: revalidation refuses HEAD, base, or dirty drift before any write', async () => {
  const fx = await prFixture()
  try {
    let facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    await writeFile(join(fx.worktree, 'feature.txt'), 'changed\n')
    await assert.rejects(
      () => fx.service.milestonePrCreate(fx.project, { wp: 'AL1-A', planId: facts.planId, title: facts.title, body: facts.body }),
      (error) => error instanceof BoardError && error.code === 'conflict',
    )
    assert.equal(fx.state.pushes.length, 0)
    assert.equal(fx.state.creates.length, 0)

    await writeFile(join(fx.worktree, 'feature.txt'), 'feature\n')
    facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    fx.state.defaultBranch = 'release'
    await assert.rejects(
      () => fx.service.milestonePrCreate(fx.project, { wp: 'AL1-A', planId: facts.planId, title: facts.title, body: facts.body }),
      (error) => error instanceof BoardError && error.code === 'conflict',
    )
    assert.equal(fx.state.creates.length, 0)
  } finally {
    await fx.cleanup()
  }
})

test('prCreate: a push failure is reported and never creates the PR', async () => {
  const fx = await prFixture()
  try {
    fx.state.failPush = 'git push rejected'
    const facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    const error = await fx.service.milestonePrCreate(fx.project, {
      wp: 'AL1-A', planId: facts.planId, title: facts.title, body: facts.body,
    }).then(() => null, (reason) => reason)
    assert.ok(error instanceof BoardError)
    assert.equal(error.code, 'unavailable')
    assert.equal(error.details.stage, 'push')
    assert.equal(fx.state.creates.length, 0)
    const board = await fx.store.readBoard(fx.dir, fx.service.meta(fx.project))
    assert.equal(board.milestonePrs['o/r#1:AL1-A'], undefined)
  } finally {
    await fx.cleanup()
  }
})

test('prCreate: a failed create that still produced a PR reuses the found URL', async () => {
  const fx = await prFixture()
  try {
    fx.state.failCreate = 'gh pr create timed out'
    fx.state.racePr = {
      number: 99, url: 'https://github.com/o/r/pull/99', state: 'open', isDraft: true,
      headRefOid: fx.headSha, baseRefName: 'main',
    }
    const facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    const created = await fx.service.milestonePrCreate(fx.project, {
      wp: 'AL1-A', planId: facts.planId, title: facts.title, body: facts.body,
    })
    assert.equal(created.created, true)
    assert.equal(created.pr.number, 99)
    assert.equal(fx.state.creates.length, 0)
    const board = await fx.store.readBoard(fx.dir, fx.service.meta(fx.project))
    assert.equal(board.milestonePrs['o/r#1:AL1-A'].number, 99)
  } finally {
    await fx.cleanup()
  }
})

test('prCreate: session/tasks state exposes the work package and PR link', async () => {
  const fx = await prFixture()
  try {
    const before = await fx.service.sessionTasks('session-wp')
    assert.equal(before.workPackage.wp, 'AL1-A')
    assert.equal(before.workPackage.milestoneTitle, 'AL1')
    assert.equal(before.workPackage.pr, null)
    assert.equal(before.workPackage.issue.number, 22)
    const facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    await fx.service.milestonePrCreate(fx.project, { wp: 'AL1-A', planId: facts.planId, title: facts.title, body: facts.body })
    const after = await fx.service.sessionTasks('session-wp')
    assert.equal(after.workPackage.pr.number, 99)
    const state = await fx.service.state(fx.project)
    assert.equal(state.milestones[0].wps[0].pr.number, 99)
  } finally {
    await fx.cleanup()
  }
})

test('prPlan: running Session, closed issue, missing worktree and diverged remote block', async () => {
  const fx = await prFixture()
  try {
    fx.state.running = true
    let facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    assert.ok(facts.blocked.some((item) => item.code === 'session-running'))
    fx.state.running = false

    const board = await fx.store.readBoard(fx.dir, fx.service.meta(fx.project))
    board.milestones[0].issues[0].state = 'closed'
    await fx.store.withBoard(fx.dir, fx.service.meta(fx.project), undefined, async () => ({ board: { ...board, revision: board.revision + 1 } }))
    facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    assert.ok(facts.blocked.some((item) => item.code === 'issue-closed'))
    await fx.setBlocked({})
    fx.state.remoteSha = 'f'.repeat(40)
    fx.state.ancestor = false
    facts = await fx.service.milestonePrPlan(fx.project, { wp: 'AL1-A' })
    assert.ok(facts.blocked.some((item) => item.code === 'remote-diverged'))
  } finally {
    await fx.cleanup()
  }
})

test('createGitHubPr: argv is fixed and the body is passed on stdin; auth is read-only', async () => {
  const calls = []
  const fakeExec = async (file, args) => {
    calls.push({ file, args })
    if (args[0] === 'auth') return { stdout: '', stderr: '' }
    throw new Error('unexpected exec in this test')
  }
  const fakeInput = async (file, args, options) => {
    calls.push({ file, args, input: options.input })
    return { stdout: 'https://github.com/o/r/pull/77\n', stderr: '' }
  }
  const gh = createGitHubPr({ exec: fakeExec, withInput: fakeInput })
  assert.equal((await gh.authStatus()).ok, true)
  const result = await gh.createPr({ repo: 'o/r', branch: 'wp/al1-a', base: 'main', title: 'x', body: 'hello', draft: true })
  assert.deepEqual(result, { number: 77, url: 'https://github.com/o/r/pull/77' })
  assert.deepEqual(calls[0].args, ['auth', 'status', '--hostname', 'github.com'])
  const create = calls[1]
  assert.equal(create.file, 'gh')
  assert.deepEqual(create.args, [
    'pr', 'create', '--repo', 'o/r', '--head', 'wp/al1-a', '--base', 'main',
    '--title', 'x', '--body-file', '-', '--draft',
  ])
  assert.equal(create.input, 'hello')
})

test('runWithInput: feeds the child stdin without a shell', async () => {
  const result = await runWithInput(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], { input: 'from-stdin', timeout: 10_000 })
  assert.equal(result.stdout, 'from-stdin')
  await assert.rejects(
    () => runWithInput(process.execPath, ['-e', 'process.exit(3)'], { input: '', timeout: 10_000 }),
    (error) => error.code === 3,
  )
})

test('pr: normalizeBoard adds milestonePrs without changing older board semantics', () => {
  const old = normalizeBoard({ version: 1, tasks: [] })
  assert.deepEqual(old.milestonePrs, {})
  assert.equal(prKey({ repo: 'o/r', number: 1 }, 'AL1-A'), 'o/r#1:AL1-A')
})
