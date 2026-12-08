/**
 * The only module that writes to a checkout.
 *
 * Scope is deliberately narrow: it creates a new worktree for a work package and
 * never switches, resets or cleans the user's current checkout. Every command is
 * fixed argv, no shell.
 * @module dsh-mytask-board/worktree
 */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { BoardError } from '../core/board.js'

const run = promisify(execFile)
const TIMEOUT_MS = 120_000
const MAX_BUFFER = 8 * 1024 * 1024
const SAFE_REF = /^[A-Za-z0-9._/-]+$/
const SAFE_BRANCH = /^wp\/[a-z0-9-]+$/

/** @param {string} value */
function safeRef(value) {
  return SAFE_REF.test(value) && !value.includes('..') && !value.startsWith('-')
}

/** @param {string} cwd @param {string[]} args */
async function git(cwd, args) {
  try {
    const { stdout } = await run('git', ['-C', cwd, ...args], { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER })
    return stdout
  } catch (error) {
    const failure = /** @type {{stderr?: string, code?: string, killed?: boolean}} */ (error)
    if (failure.killed === true) throw new BoardError('unavailable', `git ${args[0]} timed out after ${TIMEOUT_MS} ms`)
    const stderr = typeof failure.stderr === 'string' ? failure.stderr.trim() : ''
    throw new BoardError('unavailable', `git ${args[0]} failed: ${stderr === '' ? String(failure.code ?? error) : stderr.split('\n')[0]}`)
  }
}

/** @param {string} cwd @param {string[]} args */
async function gitOrNull(cwd, args) {
  try {
    return await git(cwd, args)
  } catch {
    return null
  }
}

/**
 * Create the worktree for one work package.
 *
 * Idempotent by inspection: an existing branch or path is reported instead of
 * being overwritten. The optional merge brings the design branch in so the
 * worktree is self-contained when the design is not on the base yet.
 * @param {{repoPath: string, worktreePath: string, branch: string, base?: string, mergeRef?: string}} input
 */
export async function createWorktree(input) {
  const repoPath = input.repoPath
  const worktreePath = input.worktreePath
  const branch = input.branch
  const base = typeof input.base === 'string' && input.base !== '' ? input.base : 'origin/main'
  const mergeRef = typeof input.mergeRef === 'string' && input.mergeRef !== '' ? input.mergeRef : undefined

  if (!SAFE_BRANCH.test(branch)) throw new BoardError('invalid_input', `invalid branch name ${branch}`)
  if (!safeRef(base)) throw new BoardError('invalid_input', `invalid base ref ${base}`)
  if (mergeRef !== undefined && !safeRef(mergeRef)) throw new BoardError('invalid_input', `invalid merge ref ${mergeRef}`)

  if (await gitOrNull(repoPath, ['rev-parse', '--show-toplevel']) === null) {
    throw new BoardError('unavailable', `${repoPath} is not a git checkout`)
  }
  if (await gitOrNull(repoPath, ['rev-parse', '--verify', '-q', base]) === null) {
    throw new BoardError('unavailable', `cannot resolve ${base} in this checkout`)
  }
  if (await gitOrNull(repoPath, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]) !== null) {
    return { created: false, branch, path: worktreePath, reason: 'branch-exists' }
  }
  if (existsSync(worktreePath)) {
    return { created: false, branch, path: worktreePath, reason: 'path-exists' }
  }

  await git(repoPath, ['worktree', 'add', worktreePath, '-b', branch, base])
  if (mergeRef !== undefined) await git(worktreePath, ['merge', '--no-ff', mergeRef, '--no-edit'])
  return { created: true, branch, path: worktreePath, merged: mergeRef !== undefined }
}
