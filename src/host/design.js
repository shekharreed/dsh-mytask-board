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
 * Probe every distinct design path once. Deduplicated because 29 work packages
 * usually share four design documents.
 * @param {{cwd: string, base?: string, designs: string[]}} input
 */
export async function checkDesigns(input) {
  const base = typeof input.base === 'string' && input.base.trim() !== '' ? input.base.trim() : 'origin/main'
  if (!safeRef(base)) throw new BoardError('invalid_input', `base must be a ref such as origin/main (got ${base})`)
  const cwd = input.cwd

  const resolved = await gitOrNull(cwd, ['rev-parse', '--verify', '-q', `${base}^{commit}`])
  if (resolved === null) {
    throw new BoardError('unavailable', `cannot resolve ${base} in this checkout; fetch it or pass a ref that exists`)
  }

  const designs = [...new Set(input.designs)].filter((path) => typeof path === 'string' && safePath(path)).sort()
  const files = {}
  for (const path of designs) {
    const atBase = await gitOrNull(cwd, ['show', `${base}:${path}`])
    if (atBase === null) {
      files[path] = { exists: false, rev: '', anchor: '', status: 'absent' }
      continue
    }
    const rev = (await gitOrNull(cwd, ['rev-parse', `${base}:${path}`]))?.trim() ?? ''
    const anchor = designAnchor(atBase)
    if (anchor === '') {
      files[path] = { exists: true, rev: rev.slice(0, 12), anchor: '', status: 'unpinned' }
      continue
    }
    const atAnchor = await gitOrNull(cwd, ['show', `${anchor}:${path}`])
    files[path] = {
      exists: true,
      rev: rev.slice(0, 12),
      anchor: anchor.slice(0, 12),
      status: designDrift(atBase, atAnchor),
    }
  }

  return { base, resolved: resolved.trim().slice(0, 12), checkedAt: new Date().toISOString(), files }
}
