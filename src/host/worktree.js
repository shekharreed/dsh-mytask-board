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
import { lstat, readdir, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { BoardError } from '../core/board.js'

const run = promisify(execFile)
const TIMEOUT_MS = 120_000
const MAX_BUFFER = 8 * 1024 * 1024
const SAFE_REF = /^[A-Za-z0-9._/-]+$/
const SAFE_BRANCH = /^wp\/[a-z0-9-]+$/
const DEFAULT_BASE = 'origin/main'
const MAX_SAMPLE = 10
const MEASURE_MAX_ENTRIES = 200_000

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


/**
 * Parse the block format of `git worktree list --porcelain`. Pure, so the
 * parser is testable without a repository.
 * @param {string} text
 * @returns {Array<{path: string, head: string | null, branch: string | null, detached: boolean, locked: boolean, prunable: boolean}>}
 */
export function parseWorktreeList(text) {
  const entries = []
  let current
  const push = () => {
    if (current !== undefined) entries.push(current)
    current = undefined
  }
  for (const raw of String(text).split('\n')) {
    const line = raw.trimEnd()
    if (line === '') { push(); continue }
    const space = line.indexOf(' ')
    const key = space === -1 ? line : line.slice(0, space)
    const value = space === -1 ? '' : line.slice(space + 1)
    if (key === 'worktree') {
      push()
      current = { path: value, head: null, branch: null, detached: false, locked: false, prunable: false }
      continue
    }
    if (current === undefined) continue
    if (key === 'HEAD') current.head = value
    else if (key === 'branch') {
      const ref = /^refs\/heads\/(.+)$/.exec(value)
      current.branch = ref === null ? value : ref[1]
      current.detached = false
    } else if (key === 'detached') current.detached = true
    else if (key === 'locked') current.locked = true
    else if (key === 'prunable') current.prunable = true
  }
  push()
  return entries
}

/** @param {string} value @returns {Promise<string>} */
async function canonicalPath(value) {
  try { return await realpath(value) } catch { return resolve(value) }
}

/**
 * Read-only inspection of one worktree. Dirty and unmerged are not errors —
 * only a git failure (timeout, missing binary) throws.
 * @param {{repoPath: string, worktreePath: string, base?: string}} input
 */
export async function inspectWorktree(input) {
  const repoPath = input.repoPath
  const worktreePath = input.worktreePath
  const base = typeof input.base === 'string' && input.base !== '' ? input.base : DEFAULT_BASE

  const list = parseWorktreeList(await git(repoPath, ['worktree', 'list', '--porcelain']))
  const target = await canonicalPath(worktreePath)
  let entry
  for (const candidate of list) {
    if (await canonicalPath(candidate.path) === target) { entry = candidate; break }
  }
  const registered = entry !== undefined

  const status = await gitOrNull(worktreePath, ['status', '--porcelain'])
  const statusOk = status !== null
  const dirtyLines = (status ?? '').split('\n').filter((line) => line !== '')

  const abbrev = registered ? undefined : await gitOrNull(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const detached = entry !== undefined ? entry.detached : (abbrev === null || abbrev === undefined || abbrev.trim() === 'HEAD')
  const branch = detached
    ? null
    : (entry?.branch ?? (typeof abbrev === 'string' ? abbrev.trim() : null))
  const sha = entry?.head ?? (await gitOrNull(worktreePath, ['rev-parse', 'HEAD']))?.trim() ?? null

  const toplevelRaw = (await gitOrNull(worktreePath, ['rev-parse', '--show-toplevel']))?.trim() ?? null
  const toplevel = toplevelRaw === null ? null : await canonicalPath(toplevelRaw)

  const baseSha = (await gitOrNull(repoPath, ['rev-parse', '--verify', base]))?.trim() ?? null
  let ahead = null
  let merged = null
  let unmergedSample = []
  if (baseSha !== null && sha !== null) {
    const counted = await gitOrNull(repoPath, ['rev-list', '--count', `${base}..${sha}`])
    if (counted !== null) {
      ahead = Number(counted.trim())
      merged = Number.isFinite(ahead) ? ahead === 0 : null
    }
    if (merged === false) {
      const log = await gitOrNull(repoPath, ['log', '--oneline', `-${MAX_SAMPLE}`, `${base}..${sha}`])
      unmergedSample = (log ?? '').split('\n').filter((line) => line !== '')
    }
  }

  let ignoredFiles = null
  const ignored = await gitOrNull(worktreePath, ['status', '--porcelain', '--ignored=matching'])
  if (ignored !== null) ignoredFiles = ignored.split('\n').filter((line) => line.startsWith('!!')).length

  return {
    registered,
    statusOk,
    clean: statusOk && dirtyLines.length === 0,
    dirtyCount: dirtyLines.length,
    dirtySample: dirtyLines.slice(0, MAX_SAMPLE),
    head: { detached, branch, sha },
    toplevel,
    base: { ref: base, sha: baseSha },
    ahead,
    merged,
    unmergedSample,
    ignoredFiles,
    locked: entry?.locked === true,
    prunable: entry?.prunable === true,
  }
}

/**
 * Delete ignored and untracked files inside one worktree (dependencies, build
 * output), leaving the checkout itself valid. Refuses a dirty tree so nothing
 * that is still tracked or intentionally untracked is thrown away.
 * @param {{repoPath: string, worktreePath: string}} input
 */
export async function cleanWorktree(input) {
  const info = await inspectWorktree({ repoPath: input.repoPath, worktreePath: input.worktreePath })
  if (info.registered !== true) throw new BoardError('invalid_input', `${input.worktreePath} is not a registered worktree`)
  if (info.statusOk !== true) throw new BoardError('unavailable', `cannot read the status of ${input.worktreePath}`)
  if (info.clean !== true) throw new BoardError('invalid_input', `${info.dirtyCount} uncommitted change(s); commit or remove them first`)
  await git(input.worktreePath, ['clean', '-xdf'])
  return { cleaned: true, ignoredFiles: info.ignoredFiles }
}

/**
 * Remove one worktree. Never forces: a dirty or unregistered worktree is
 * refused, and the branch is left alone.
 * @param {{repoPath: string, worktreePath: string}} input
 */
export async function removeWorktree(input) {
  const info = await inspectWorktree({ repoPath: input.repoPath, worktreePath: input.worktreePath })
  if (info.registered !== true) throw new BoardError('invalid_input', `${input.worktreePath} is not a registered worktree`)
  await git(input.repoPath, ['worktree', 'remove', input.worktreePath])
  return { removed: true }
}

/**
 * Delete a merged work-package branch. Uses `git branch -d` (never `-D`), so an
 * unmerged branch is refused by git itself.
 * @param {{repoPath: string, branch: string}} input
 */
export async function deleteMergedBranch(input) {
  if (typeof input.branch !== 'string' || !SAFE_BRANCH.test(input.branch)) {
    throw new BoardError('invalid_input', `invalid branch name ${String(input.branch)}`)
  }
  await git(input.repoPath, ['branch', '-d', input.branch])
  return { deleted: true }
}

/**
 * Prune worktree metadata for directories that are already gone.
 * @param {{repoPath: string}} input
 */
export async function pruneWorktrees(input) {
  await git(input.repoPath, ['worktree', 'prune'])
  return { pruned: true }
}


/**
 * Total size of the regular files under one directory, without following
 * symlinks. Bounded: a tree larger than the entry cap reports `complete:false`
 * instead of stalling the request.
 * @param {string} root
 * @returns {Promise<{bytes: number, entries: number, complete: boolean}>}
 */
export async function measureDirectory(root) {
  let bytes = 0
  let entries = 0
  let complete = true
  const walk = async (dir) => {
    let dirents
    try { dirents = await readdir(dir, { withFileTypes: true }) } catch { complete = false; return }
    for (const dirent of dirents) {
      entries += 1
      if (entries > MEASURE_MAX_ENTRIES) { complete = false; return }
      const full = join(dir, dirent.name)
      if (dirent.isSymbolicLink()) continue
      if (dirent.isDirectory()) { await walk(full); continue }
      try { bytes += (await lstat(full)).size } catch { complete = false }
    }
  }
  await walk(root)
  return { bytes, entries, complete }
}

/**
 * Bytes `git clean -xdf` would delete in one worktree, measured from git's own
 * dry-run listing so it follows the same ignore rules the action will use.
 * @param {{worktreePath: string}} input
 * @returns {Promise<{bytes: number, entries: number, complete: boolean}>}
 */
export async function measureCleanable(input) {
  const output = await gitOrNull(input.worktreePath, ['clean', '-ndx'])
  if (output === null) return { bytes: 0, entries: 0, complete: false }
  let bytes = 0
  let entries = 0
  let complete = true
  for (const raw of output.split('\n')) {
    const line = raw.trim()
    if (line === '' || !line.startsWith('Would remove ')) continue
    let rel = line.slice('Would remove '.length)
    if (rel.startsWith('"') && rel.endsWith('"')) rel = rel.slice(1, -1).replace(/\\"/g, '"')
    const full = join(input.worktreePath, rel)
    try {
      const info = await lstat(full)
      if (info.isDirectory()) {
        const sub = await measureDirectory(full)
        bytes += sub.bytes
        entries += sub.entries
        if (sub.complete !== true) complete = false
      } else {
        bytes += info.size
        entries += 1
      }
    } catch {
      complete = false
    }
    if (entries > MEASURE_MAX_ENTRIES) { complete = false; break }
  }
  return { bytes, entries, complete }
}
