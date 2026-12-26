/**
 * GitHub PR facts and writes for the work-package hand-off.
 *
 * Fixed argv, no shell: git and gh receive arrays only. The PR body goes over
 * gh's stdin (`--body-file -`). Nothing here reads issue text as a command.
 * @module dsh-mytask-board/pull-request
 */

import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { BoardError } from '../core/board.js'

const runFile = promisify(execFile)
const GIT_TIMEOUT_MS = 120_000
const GH_TIMEOUT_MS = 60_000
const MAX_BUFFER = 16 * 1024 * 1024
const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/

/** @param {unknown} error */
function errorText(error) {
  const failure = /** @type {{stderr?: unknown, message?: unknown}} */ (error ?? {})
  const stderr = typeof failure.stderr === 'string' ? failure.stderr.trim() : ''
  if (stderr !== '') return stderr.split('\n').slice(-2).join(' ').slice(0, 1000)
  return typeof failure.message === 'string' ? failure.message : String(error)
}

/**
 * Parse a git remote URL into `owner/name` when it is a GitHub.com repository.
 * Supports https, ssh URL and scp-like strings; anything else returns null.
 * @param {unknown} url
 */
export function parseGithubRemote(url) {
  const raw = String(url ?? '').trim()
  if (raw === '') return null
  let host = ''
  let path = ''
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
      const parsed = new URL(raw)
      host = parsed.hostname.toLowerCase()
      path = parsed.pathname.replace(/^\/+/, '')
    } else {
      const match = /^(?:[^@\s]+@)?([^:/\s]+):(.+)$/.exec(raw)
      if (match === null) return null
      host = match[1].toLowerCase()
      path = match[2]
    }
  } catch {
    return null
  }
  if (host !== 'github.com') return null
  path = path.replace(/\/+$/, '').replace(/\.git$/i, '')
  if (!REPO_RE.test(path)) return null
  return path
}

/**
 * Extract a GitHub PR number from its canonical URL. Returns null for another
 * host or a different shape.
 * @param {unknown} url
 */
export function parsePrUrl(url) {
  const match = /^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/pull\/(\d+)(?:[/?#].*)?$/.exec(String(url ?? '').trim())
  if (match === null) return null
  return { repo: `${match[1]}/${match[2]}`, number: Number(match[3]), url: `https://github.com/${match[1]}/${match[2]}/pull/${match[3]}` }
}

/**
 * Parse `git diff --name-status -z` stdout. Status is reduced to its first
 * letter (R100 → R); renames/copies keep their old path.
 * @param {string} text
 * @returns {Array<{status: string, path: string, oldPath?: string}>}
 */
export function parseNameStatus(text) {
  const parts = String(text ?? '').split('\0')
  const out = []
  let index = 0
  while (index < parts.length) {
    const status = parts[index++]
    if (status === '') continue
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldPath = parts[index++]
      const path = parts[index++]
      if (typeof path === 'string' && path !== '') out.push({ status: status[0], path, ...(typeof oldPath === 'string' ? { oldPath } : {}) })
    } else {
      const path = parts[index++]
      if (typeof path === 'string' && path !== '') out.push({ status: status[0], path })
    }
  }
  return out
}

/** @param {string} text */
function countNumstat(text) {
  let additions = 0
  let deletions = 0
  for (const part of String(text ?? '').split('\0')) {
    const match = /^(\d+|-)\t(\d+|-)\t/.exec(part)
    if (match === null) continue
    additions += match[1] === '-' ? 0 : Number(match[1])
    deletions += match[2] === '-' ? 0 : Number(match[2])
  }
  return { additions, deletions }
}

/**
 * Run a command and feed input on stdin. `execFile` does not accept `input`,
 * so this small spawn wrapper owns the pipe and the timeout. It never uses a
 * shell.
 * @param {string} file @param {string[]} args
 * @param {{input?: string, timeout?: number, cwd?: string, env?: NodeJS.ProcessEnv}} [options]
 * @returns {Promise<{stdout: string, stderr: string}>}
 */
export function runWithInput(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error !== undefined) reject(error)
      else resolve({ stdout, stderr })
    }
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, options.timeout ?? GH_TIMEOUT_MS)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      if (stdout.length > MAX_BUFFER) child.kill('SIGKILL')
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
      if (stderr.length > MAX_BUFFER) child.kill('SIGKILL')
    })
    child.on('error', (error) => finish(error))
    child.on('close', (code) => {
      if (timedOut) {
        const error = new Error(`${file} timed out after ${options.timeout ?? GH_TIMEOUT_MS} ms`)
        error.killed = true
        finish(error)
        return
      }
      if (code === 0) {
        finish()
        return
      }
      const error = new Error(`${file} exited with code ${code}`)
      Object.assign(error, { code, stdout, stderr })
      finish(error)
    })
    child.stdin.on('error', () => { /* the child may exit before reading stdin */ })
    child.stdin.end(options.input ?? '')
  })
}

/**
 * @param {{exec?: typeof runFile, withInput?: typeof runWithInput}} [deps]
 */
export function createGitHubPr(deps = {}) {
  const exec = deps.exec ?? runFile
  const withInput = deps.withInput ?? runWithInput

  /** @param {string} cwd @param {string[]} args */
  async function git(cwd, args) {
    try {
      const { stdout } = await exec('git', ['-C', cwd, ...args], {
        timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER, encoding: 'utf8',
      })
      return stdout
    } catch (error) {
      throw new BoardError('unavailable', `git ${args[0] ?? ''} failed: ${errorText(error)}`)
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

  /** @param {string[]} args */
  async function gh(args) {
    try {
      const { stdout } = await exec('gh', args, {
        timeout: GH_TIMEOUT_MS, maxBuffer: MAX_BUFFER, encoding: 'utf8',
      })
      return stdout
    } catch (error) {
      throw new BoardError('unavailable', `gh ${args.slice(0, 3).join(' ')} failed: ${errorText(error)}`)
    }
  }

  /** @param {string[]} args */
  async function ghJson(args) {
    const stdout = await gh(args)
    try {
      return JSON.parse(stdout)
    } catch {
      throw new BoardError('unavailable', `gh ${args.slice(0, 3).join(' ')} returned invalid JSON`)
    }
  }

  return {
    /**
     * @param {string} [host]
     * @returns {Promise<{ok: boolean, message: string}>}
     */
    async authStatus(host = 'github.com') {
      try {
        await exec('gh', ['auth', 'status', '--hostname', host], {
          timeout: GH_TIMEOUT_MS, maxBuffer: MAX_BUFFER, encoding: 'utf8',
        })
        return { ok: true, message: '' }
      } catch (error) {
        const message = errorText(error)
        return { ok: false, message }
      }
    },

    /** @param {string} repo @returns {Promise<string>} */
    async repoDefaultBranch(repo) {
      const stdout = await gh(['api', `repos/${repo}`, '--jq', '.default_branch'])
      return stdout.trim()
    },

    /**
     * @param {string} repo @param {string} branch
     * @returns {Promise<Array<{number: number, url: string, state: string, isDraft: boolean, headRefOid: string, baseRefName: string}>>}
     */
    async listPrsForHead(repo, branch) {
      const list = await ghJson([
        'pr', 'list', '--repo', repo, '--head', branch, '--state', 'all', '--limit', '20',
        '--json', 'number,url,state,isDraft,headRefOid,baseRefName',
      ])
      if (!Array.isArray(list)) return []
      return list
        .filter((entry) => entry !== null && typeof entry === 'object'
          && Number.isInteger(entry.number) && typeof entry.url === 'string')
        .map((entry) => ({
          number: entry.number,
          url: entry.url,
          state: typeof entry.state === 'string' ? entry.state.toLowerCase() : '',
          isDraft: entry.isDraft === true,
          headRefOid: typeof entry.headRefOid === 'string' ? entry.headRefOid : '',
          baseRefName: typeof entry.baseRefName === 'string' ? entry.baseRefName : '',
        }))
    },

    /** @param {string} cwd @returns {Promise<string[]>} */
    async listRemoteBases(cwd) {
      const stdout = await git(cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin'])
      return [...new Set(String(stdout).split('\n').map((line) => line.trim())
        .filter((line) => line.startsWith('origin/') && line !== 'origin/HEAD')
        .map((line) => line.slice('origin/'.length)))]
    },

    /** @param {string} cwd @param {string} branch */
    async refreshBase(cwd, branch) {
      await git(cwd, ['fetch', '--no-tags', 'origin', `refs/heads/${branch}:refs/remotes/origin/${branch}`])
    },

    /** @param {string} cwd @param {string} branch @returns {Promise<string|null>} */
    async remoteHead(cwd, branch) {
      const stdout = await git(cwd, ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`])
      const line = String(stdout).split('\n').find((item) => item.trim() !== '')
      if (line === undefined) return null
      const sha = line.split(/\s+/)[0] ?? ''
      return sha === '' ? null : sha
    },

    /** @param {string} cwd @returns {Promise<string|null>} */
    async remoteUrl(cwd) {
      const stdout = await gitOrNull(cwd, ['remote', 'get-url', 'origin'])
      const url = typeof stdout === 'string' ? stdout.trim() : ''
      return url === '' ? null : url
    },

    /** @param {string} cwd @param {string} ancestor @param {string} descendant @returns {Promise<boolean>} */
    async isAncestor(cwd, ancestor, descendant) {
      const stdout = await gitOrNull(cwd, ['merge-base', '--is-ancestor', ancestor, descendant])
      return stdout !== null
    },

    /**
     * Facts derived from base...HEAD, all via read-only git.
     * @param {string} cwd @param {string} baseRef
     */
    async diffFacts(cwd, baseRef) {
      const mergeBase = (await gitOrNull(cwd, ['merge-base', baseRef, 'HEAD']))?.trim() ?? ''
      if (mergeBase === '') return null
      const [aheadRaw, behindRaw, log, names, numstat] = await Promise.all([
        git(cwd, ['rev-list', '--count', `${baseRef}..HEAD`]),
        git(cwd, ['rev-list', '--count', `HEAD..${baseRef}`]),
        git(cwd, ['log', '--max-count=30', '--format=%H%x00%s', `${baseRef}..HEAD`]),
        git(cwd, ['diff', '--name-status', '-z', `${baseRef}...HEAD`]),
        git(cwd, ['diff', '--numstat', '-z', `${baseRef}...HEAD`]),
      ])
      const commits = String(log).split('\n').filter((line) => line !== '').map((line) => {
        const [sha, subject] = line.split('\0')
        return { sha, subject: subject ?? '' }
      })
      const files = parseNameStatus(names)
      return {
        mergeBase,
        ahead: Number(aheadRaw.trim()),
        behind: Number(behindRaw.trim()),
        commits,
        files,
        ...countNumstat(numstat),
      }
    },

    /** @param {string} cwd @param {string} branch */
    async pushBranch(cwd, branch) {
      await git(cwd, ['push', '--set-upstream', 'origin', `refs/heads/${branch}:refs/heads/${branch}`])
    },

    /**
     * @param {{repo: string, branch: string, base: string, title: string, body: string, draft: boolean}} input
     * @returns {Promise<{number: number, url: string}>}
     */
    async createPr(input) {
      const args = [
        'pr', 'create', '--repo', input.repo, '--head', input.branch, '--base', input.base,
        '--title', input.title, '--body-file', '-',
      ]
      if (input.draft === true) args.push('--draft')
      let result
      try {
        result = await withInput('gh', args, { input: input.body, timeout: GH_TIMEOUT_MS })
      } catch (error) {
        throw new BoardError('unavailable', `gh pr create failed: ${errorText(error)}`, { stage: 'create' })
      }
      const urls = [...String(result.stdout).matchAll(/https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/pull\/\d+/g)].map((match) => match[0])
      const parsed = urls.map(parsePrUrl).find((item) => item !== null && item.repo.toLowerCase() === input.repo.toLowerCase())
      if (parsed === undefined || parsed === null) {
        throw new BoardError('unavailable', 'gh pr create returned no pull request URL', { stage: 'create' })
      }
      return { number: parsed.number, url: parsed.url }
    },
  }
}

export const githubPr = createGitHubPr()
