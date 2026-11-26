/**
 * Small local replacement for the Host-only atomic write/lock helpers.
 * The shipped `@deepseek-ai/dsh-atomic-write` package is not resolvable from a
 * locally linked profile bundle, so this bundle vendors the same two
 * primitives with the same semantics (temp+rename, `wx` lock, PID takeover).
 * MIT-licensed behavior adapted from `@deepseek-ai/dsh-atomic-write`.
 * @module @local/task-board/atomic
 */

import { randomBytes } from 'node:crypto'
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

/** @param {string} filename @param {string | Uint8Array} content @param {{mode?: number}} [options] */
export async function writeFileAtomic(filename, content, options = {}) {
  const mode = options.mode ?? 0o600
  await mkdir(dirname(filename), { recursive: true, mode: 0o700 })
  const temp = `${filename}.${randomBytes(6).toString('hex')}.tmp`
  try {
    const handle = await open(temp, 'wx', mode)
    try {
      await handle.writeFile(content)
      // fsync before rename: a power loss after rename must not leave a
      // zero-length ledger (same durability rule as the reference plugins).
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temp, filename)
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}

/** @param {string} lockPath */
async function isStale(lockPath) {
  try {
    const text = await readFile(lockPath, 'utf8')
    const pid = Number.parseInt(text.trim(), 10)
    if (!Number.isInteger(pid) || pid <= 0) return true
    try {
      process.kill(pid, 0)
      return false
    } catch (error) {
      return /** @type {NodeJS.ErrnoException} */ (error).code === 'ESRCH'
    }
  } catch {
    return true
  }
}

/**
 * @template T
 * @param {string} filename
 * @param {() => Promise<T>} operation
 * @param {{waitMs?: number, signal?: AbortSignal}} [options]
 * @returns {Promise<T>}
 */
export async function withFileLock(filename, operation, options = {}) {
  const lockPath = `${filename}.lock`
  const deadline = Date.now() + (options.waitMs ?? 2000)
  let delay = 10
  for (;;) {
    options.signal?.throwIfAborted()
    try {
      await writeFile(lockPath, `${process.pid}\n`, { mode: 0o600, flag: 'wx' })
      break
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') throw error
      if (await isStale(lockPath)) {
        await rm(lockPath, { force: true })
        continue
      }
    }
    if (Date.now() >= deadline) throw new Error(`atomic-write: timed out waiting for the writer lock at ${lockPath}`)
    await wait(delay, undefined, { signal: options.signal })
    delay = Math.min(delay * 2, 200)
  }
  try {
    options.signal?.throwIfAborted()
    return await operation()
  } finally {
    await rm(lockPath, { force: true }).catch(() => {})
  }
}
