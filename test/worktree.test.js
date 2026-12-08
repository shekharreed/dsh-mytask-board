/** Worktree creation against a throwaway repository (the only module that writes git). */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorktree } from '../src/host/worktree.js'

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
