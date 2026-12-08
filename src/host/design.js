/**
 * Read-only CP1 probes: does the design exist in this checkout, and is the
 * reviewed revision still the one on disk?
 *
 * Fixed argv, no shell, read-only git commands only (`rev-parse`, `show`).
 * Nothing here writes to the repository.
 * @module dsh-mytask-board/design
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { BoardError } from '../core/board.js'
import { designAnchor, designDrift } from '../core/milestone.js'

const run = promisify(execFile)
const TIMEOUT_MS = 15_000
const MAX_BUFFER = 8 * 1024 * 1024
const SAFE_REF = /^[A-Za-z0-9._/-]+$/

/** @param {string} value */
function safeRef(value) {
  return SAFE_REF.test(value) && !value.includes('..') && !value.startsWith('-')
}

/** @param {string} value */
function safePath(value) {
  return SAFE_REF.test(value) && !value.startsWith('/') && !value.split('/').includes('..')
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
 * Probe one ref: deduplicated by path, so a milestone with 29 packages over four
 * documents costs a handful of git calls.
 * @param {string} cwd
 * @param {string} ref
 * @param {string[]} designs
 */
async function probeRef(cwd, ref, designs) {
  // A branch name taken from a GitHub URL is usually only a remote-tracking ref
  // locally, so try the requested form first and then its origin/ counterpart.
  const candidates = ref.startsWith('origin/') ? [ref, ref.slice('origin/'.length)] : [ref, `origin/${ref}`]
  let resolved = null
  let usedRef = ref
  for (const candidate of candidates) {
    const out = await gitOrNull(cwd, ['rev-parse', '--verify', '-q', `${candidate}^{commit}`])
    if (out !== null) { resolved = out; usedRef = candidate; break }
  }
  if (resolved === null) return { resolved: '', usedRef: ref, files: {}, error: `cannot resolve ${ref} (tried ${candidates.join(', ')})` }
  const files = {}
  for (const path of designs) {
    const atBase = await gitOrNull(cwd, ['show', `${usedRef}:${path}`])
    if (atBase === null) {
      files[path] = { exists: false, rev: '', anchor: '', status: 'absent' }
      continue
    }
    const rev = (await gitOrNull(cwd, ['rev-parse', `${usedRef}:${path}`]))?.trim() ?? ''
    const anchor = designAnchor(atBase)
    if (anchor === '') {
      files[path] = { exists: true, rev: rev.slice(0, 12), anchor: '', status: 'unpinned' }
      continue
    }
    const atAnchor = await gitOrNull(cwd, ['show', `${anchor}:${path}`])
    files[path] = { exists: true, rev: rev.slice(0, 12), anchor: anchor.slice(0, 12), status: designDrift(atBase, atAnchor) }
  }
  return { resolved: resolved.trim().slice(0, 12), usedRef, files }
}

/**
 * Probe every (ref, design) group. Each ref is independent: one unresolvable
 * ref degrades that group, never the whole check.
 * @param {{cwd: string, groups: {ref: string, designs: string[]}[]}} input
 */
export async function checkDesignRefs(input) {
  const cwd = input.cwd
  const refs = {}
  for (const group of input.groups) {
    const ref = typeof group.ref === 'string' && group.ref.trim() !== '' ? group.ref.trim() : 'origin/main'
    if (!safeRef(ref)) {
      refs[ref] = { resolved: '', files: {}, error: `invalid ref ${ref}` }
      continue
    }
    const designs = [...new Set(group.designs)].filter((path) => typeof path === 'string' && safePath(path)).sort()
    refs[ref] = await probeRef(cwd, ref, designs)
  }
  return { checkedAt: new Date().toISOString(), refs }
}
