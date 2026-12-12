/** Worktree creation against a throwaway repository (the only module that writes git). */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanWorktree, createWorktree, deleteMergedBranch, inspectWorktree, measureCleanable, measureDirectory, parseWorktreeList, pruneWorktrees, removeWorktree } from '../src/host/worktree.js'

async function repoFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'wt-test-'))
  const repo = join(dir, 'repo')
  await mkdir(repo)
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env })
  git('init', '-q', '-b', 'main')
  await writeFile(join(repo, 'a.txt'), 'a')
  git('add', '-A')
  git('commit', '-q', '-m', 'init')
  return { dir, repo, git, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

test('createWorktree: creates the branch and checkout, then reports the existing one', async () => {
  const fixture = await repoFixture()
  try {
    const path = join(fixture.dir, 'wt-al1-a-01')
    const first = await createWorktree({ repoPath: fixture.repo, worktreePath: path, branch: 'wp/al1-a-01', base: 'main' })
    assert.equal(first.created, true)
    assert.equal(first.branch, 'wp/al1-a-01')
    assert.ok(existsSync(join(path, 'a.txt')), 'the worktree has the repository content')

    const second = await createWorktree({ repoPath: fixture.repo, worktreePath: path, branch: 'wp/al1-a-01', base: 'main' })
    assert.equal(second.created, false)
    assert.equal(second.reason, 'branch-exists')
  } finally {
    await fixture.cleanup()
  }
})

test('createWorktree: an occupied path is reported instead of overwritten', async () => {
  const fixture = await repoFixture()
  try {
    const path = join(fixture.dir, 'taken')
    await mkdir(path)
    const result = await createWorktree({ repoPath: fixture.repo, worktreePath: path, branch: 'wp/al1-a-02', base: 'main' })
    assert.equal(result.created, false)
    assert.equal(result.reason, 'path-exists')
  } finally {
    await fixture.cleanup()
  }
})

test('createWorktree: rejects bad input before touching git', async () => {
  const fixture = await repoFixture()
  try {
    await assert.rejects(
      createWorktree({ repoPath: fixture.repo, worktreePath: join(fixture.dir, 'x'), branch: 'nope', base: 'main' }),
      (error) => error.code === 'invalid_input',
    )
    await assert.rejects(
      createWorktree({ repoPath: fixture.repo, worktreePath: join(fixture.dir, 'y'), branch: 'wp/ok', base: 'no-such-ref' }),
      (error) => error.code === 'unavailable',
    )
    const notRepo = await mkdtemp(join(tmpdir(), 'wt-plain-'))
    try {
      await assert.rejects(
        createWorktree({ repoPath: notRepo, worktreePath: join(fixture.dir, 'z'), branch: 'wp/ok2', base: 'main' }),
        (error) => error.code === 'unavailable',
      )
    } finally {
      await rm(notRepo, { recursive: true, force: true })
    }
  } finally {
    await fixture.cleanup()
  }
})

test('createWorktree: never moves the current checkout', async () => {
  const fixture = await repoFixture()
  try {
    const before = fixture.git('rev-parse', '--abbrev-ref', 'HEAD').trim()
    await createWorktree({ repoPath: fixture.repo, worktreePath: join(fixture.dir, 'wt-iso'), branch: 'wp/al1-a-03', base: 'main' })
    const after = fixture.git('rev-parse', '--abbrev-ref', 'HEAD').trim()
    assert.equal(after, before, 'the source checkout stays on its branch')
  } finally {
    await fixture.cleanup()
  }
})


test('parseWorktreeList: reads the porcelain block format', () => {
  const text = [
    'worktree /repo/main',
    'HEAD 1111111111111111111111111111111111111111',
    'branch refs/heads/main',
    '',
    'worktree /repo/detached',
    'HEAD 2222222222222222222222222222222222222222',
    'detached',
    '',
  ].join('\n')
  const entries = parseWorktreeList(text)
  assert.equal(entries.length, 2)
  assert.equal(entries[0].path, '/repo/main')
  assert.equal(entries[0].branch, 'main')
  assert.equal(entries[0].detached, false)
  assert.equal(entries[1].branch, null)
  assert.equal(entries[1].detached, true)
  assert.equal(entries[1].head, '2222222222222222222222222222222222222222')
  assert.deepEqual(parseWorktreeList(''), [])
})

test('inspectWorktree: clean and merged reads as reclaimable', async () => {
  const fixture = await repoFixture()
  try {
    const path = join(fixture.dir, 'wt-inspect')
    fixture.git('worktree', 'add', '-q', path, '-b', 'wp/inspect', 'main')
    const info = await inspectWorktree({ repoPath: fixture.repo, worktreePath: path, base: 'main' })
    assert.equal(info.registered, true)
    assert.equal(info.statusOk, true)
    assert.equal(info.clean, true)
    assert.equal(info.dirtyCount, 0)
    assert.equal(info.head.branch, 'wp/inspect')
    assert.equal(info.head.detached, false)
    assert.equal(info.base.sha?.length, 40)
    assert.equal(info.ahead, 0)
    assert.equal(info.merged, true)
    assert.deepEqual(info.unmergedSample, [])
  } finally {
    await fixture.cleanup()
  }
})

test('inspectWorktree: dirty worktrees report the changed paths', async () => {
  const fixture = await repoFixture()
  try {
    const path = join(fixture.dir, 'wt-dirty')
    fixture.git('worktree', 'add', '-q', path, '-b', 'wp/dirty', 'main')
    await writeFile(join(path, 'a.txt'), 'changed')
    const info = await inspectWorktree({ repoPath: fixture.repo, worktreePath: path, base: 'main' })
    assert.equal(info.clean, false)
    assert.equal(info.dirtyCount, 1)
    assert.match(info.dirtySample[0], /a\.txt/)
  } finally {
    await fixture.cleanup()
  }
})

test('inspectWorktree: unmerged branches report the commits', async () => {
  const fixture = await repoFixture()
  try {
    const path = join(fixture.dir, 'wt-unmerged')
    fixture.git('worktree', 'add', '-q', path, '-b', 'wp/unmerged', 'main')
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }
    await writeFile(join(path, 'b.txt'), 'b')
    execFileSync('git', ['-C', path, 'add', '-A'], { env })
    execFileSync('git', ['-C', path, 'commit', '-q', '-m', 'unmerged work'], { env })
    const info = await inspectWorktree({ repoPath: fixture.repo, worktreePath: path, base: 'main' })
    assert.equal(info.clean, true)
    assert.equal(info.merged, false)
    assert.ok(info.ahead >= 1)
    assert.ok(info.unmergedSample.some((line) => /unmerged work/.test(line)))
  } finally {
    await fixture.cleanup()
  }
})

test('removeWorktree: removes a clean worktree, keeps the branch, and refuses a dirty one', async () => {
  const fixture = await repoFixture()
  try {
    const clean = join(fixture.dir, 'wt-remove')
    fixture.git('worktree', 'add', '-q', clean, '-b', 'wp/remove', 'main')
    const removed = await removeWorktree({ repoPath: fixture.repo, worktreePath: clean })
    assert.equal(removed.removed, true)
    assert.equal(existsSync(clean), false)
    assert.ok(fixture.git('rev-parse', '--verify', '-q', 'refs/heads/wp/remove'), 'the branch survives removal')

    const dirty = join(fixture.dir, 'wt-dirty-remove')
    fixture.git('worktree', 'add', '-q', dirty, '-b', 'wp/dirty-remove', 'main')
    await writeFile(join(dirty, 'a.txt'), 'dirty')
    await assert.rejects(
      removeWorktree({ repoPath: fixture.repo, worktreePath: dirty }),
      // Git itself refuses without --force; that is the proof the flag is absent.
      (error) => error.code === 'unavailable' && /modified or untracked/.test(error.message),
    )
    assert.equal(existsSync(dirty), true, 'a dirty worktree is never forced away')
  } finally {
    await fixture.cleanup()
  }
})

test('deleteMergedBranch: deletes only merged branches', async () => {
  const fixture = await repoFixture()
  try {
    const merged = join(fixture.dir, 'wt-merged')
    fixture.git('worktree', 'add', '-q', merged, '-b', 'wp/merged', 'main')
    await removeWorktree({ repoPath: fixture.repo, worktreePath: merged })
    const deleted = await deleteMergedBranch({ repoPath: fixture.repo, branch: 'wp/merged' })
    assert.equal(deleted.deleted, true)

    const unmerged = join(fixture.dir, 'wt-keep')
    fixture.git('worktree', 'add', '-q', unmerged, '-b', 'wp/keep', 'main')
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }
    await writeFile(join(unmerged, 'c.txt'), 'c')
    execFileSync('git', ['-C', unmerged, 'add', '-A'], { env })
    execFileSync('git', ['-C', unmerged, 'commit', '-q', '-m', 'keep me'], { env })
    await removeWorktree({ repoPath: fixture.repo, worktreePath: unmerged })
    await assert.rejects(
      deleteMergedBranch({ repoPath: fixture.repo, branch: 'wp/keep' }),
      (error) => error.code === 'unavailable',
    )
    assert.ok(fixture.git('rev-parse', '--verify', '-q', 'refs/heads/wp/keep'), 'an unmerged branch is kept')
    await assert.rejects(
      deleteMergedBranch({ repoPath: fixture.repo, branch: 'main' }),
      (error) => error.code === 'invalid_input',
    )
  } finally {
    await fixture.cleanup()
  }
})

test('pruneWorktrees: is idempotent', async () => {
  const fixture = await repoFixture()
  try {
    assert.equal((await pruneWorktrees({ repoPath: fixture.repo })).pruned, true)
    assert.equal((await pruneWorktrees({ repoPath: fixture.repo })).pruned, true)
  } finally {
    await fixture.cleanup()
  }
})


test('cleanWorktree: removes ignored files but keeps the checkout and refuses a dirty tree', async () => {
  const fixture = await repoFixture()
  try {
    await writeFile(join(fixture.repo, '.gitignore'), 'node_modules/\n')
    fixture.git('add', '.gitignore')
    fixture.git('commit', '-q', '-m', 'ignore deps')
    const path = join(fixture.dir, 'wt-clean-work')
    fixture.git('worktree', 'add', '-q', path, '-b', 'wp/clean-work', 'main')
    await mkdir(join(path, 'node_modules'))
    await writeFile(join(path, 'node_modules', 'dep.js'), 'x')

    const result = await cleanWorktree({ repoPath: fixture.repo, worktreePath: path })
    assert.equal(result.cleaned, true)
    assert.equal(existsSync(join(path, 'node_modules')), false, 'the ignored dependency directory is gone')
    assert.ok(existsSync(join(path, 'a.txt')), 'the tracked checkout survives')
    assert.ok(existsSync(join(path, '.git')), 'the worktree stays linked to the repository')

    await writeFile(join(path, 'a.txt'), 'changed')
    await assert.rejects(
      cleanWorktree({ repoPath: fixture.repo, worktreePath: path }),
      (error) => error.code === 'invalid_input' && /uncommitted/.test(error.message),
    )
  } finally {
    await fixture.cleanup()
  }
})


test('measurement: reports the bytes a clean or a drop would free', async () => {
  const fixture = await repoFixture()
  try {
    await writeFile(join(fixture.repo, '.gitignore'), 'node_modules/\n')
    fixture.git('add', '.gitignore')
    fixture.git('commit', '-q', '-m', 'ignore deps')
    const path = join(fixture.dir, 'wt-measure')
    fixture.git('worktree', 'add', '-q', path, '-b', 'wp/measure', 'main')
    await mkdir(join(path, 'node_modules'))
    await writeFile(join(path, 'node_modules', 'big.bin'), Buffer.alloc(4096))

    const whole = await measureDirectory(path)
    assert.ok(whole.bytes >= 4096, `directory bytes ${whole.bytes}`)
    assert.equal(whole.complete, true)

    const cleanable = await measureCleanable({ worktreePath: path })
    assert.ok(cleanable.bytes >= 4096, `cleanable bytes ${cleanable.bytes}`)
    assert.equal(cleanable.complete, true)
  } finally {
    await fixture.cleanup()
  }
})
