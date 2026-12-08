/**
 * Read-only GitHub milestone fetch for the board.
 *
 * Fixed argv, no shell, no execution of issue text: the snapshot is data only.
 * The snapshot is a cache; GitHub stays the single source of truth.
 * @module dsh-mytask-board/milestone-host
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { BoardError } from '../core/board.js'
import { buildSnapshot } from '../core/milestone.js'

const run = promisify(execFile)
const REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
const TIMEOUT_MS = 20_000
const MAX_BUFFER = 16 * 1024 * 1024

/** @param {string[]} args */
async function gh(args) {
  try {
    const { stdout } = await run('gh', args, { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER })
    return JSON.parse(stdout)
  } catch (error) {
    const failure = /** @type {{stderr?: string, code?: string, killed?: boolean}} */ (error)
    if (failure.killed === true) throw new BoardError('unavailable', `gh ${args[0]} timed out after ${TIMEOUT_MS} ms`)
    const stderr = typeof failure.stderr === 'string' ? failure.stderr.trim() : ''
    const reason = stderr === '' ? String(failure.code ?? error) : stderr.split('\n').slice(-2).join(' ')
    throw new BoardError('unavailable', `gh ${args[0]} failed: ${reason}`)
  }
}

/**
 * Read one milestone and its issues into a snapshot. A milestone with no issue
 * is valid (an empty board section), but an unreachable repository is an error.
 * @param {{repo?: unknown, number?: unknown}} input
 */
export async function fetchMilestone(input) {
  const repo = typeof input.repo === 'string' ? input.repo.trim() : ''
  const number = Number(input.number)
  if (!REPO.test(repo)) throw new BoardError('invalid_input', 'repo must look like owner/name')
  if (!Number.isInteger(number) || number <= 0) throw new BoardError('invalid_input', 'milestone number must be a positive integer')

  const meta = await gh(['api', `repos/${repo}/milestones/${number}`])
  const issues = await gh(['api', `repos/${repo}/issues?milestone=${number}&state=all&per_page=100`, '--paginate'])
  const list = Array.isArray(issues) ? issues : []
  return buildSnapshot(
    list.filter((item) => item !== null && typeof item === 'object' && item.pull_request === undefined),
    {
      repo,
      number,
      title: typeof meta?.title === 'string' ? meta.title : '',
      branch: '',
      gates: {},
      fetchedAt: new Date().toISOString(),
    },
  )
}
