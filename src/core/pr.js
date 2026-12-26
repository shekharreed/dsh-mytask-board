/**
 * Pure helpers for the work-package PR hand-off: identity, title/body draft,
 * and the (advisory) write-set comparison. No filesystem, network, or Host
 * imports so the plain Node test suite can load it directly.
 * @module dsh-mytask-board/pr
 */

import { matchesGlob } from 'node:path'
import { milestoneKey } from './milestone.js'

export const MAX_PR_TITLE = 256
export const MAX_PR_BODY = 64 * 1024
export const MAX_PR_COMMITS = 30
export const MAX_PR_FILES = 50
export const MAX_PR_BASES = 100
export const MAX_PR_OUTSIDE = 50

/** @param {{repo: string, number: number}} snapshot @param {string} wp */
export function prKey(snapshot, wp) {
  return `${milestoneKey(snapshot)}:${wp}`
}

/** @param {string} value */
function normalPath(value) {
  return String(value).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
}

/**
 * Does one repo-relative file path match one write[] entry? A directory entry
 * (`dir/`) covers everything below it. `*` / `**` follow Node's path.matchesGlob
 * syntax; the contract's own examples use `**`.
 * @param {string} path
 * @param {string} pattern
 */
export function matchesWritePattern(path, pattern) {
  const file = normalPath(path)
  if (file === '') return false
  let wildcard = normalPath(pattern)
  if (wildcard === '') return false
  if (String(pattern).trim().endsWith('/')) wildcard = `${wildcard}/**`
  try {
    return matchesGlob(file, wildcard)
  } catch {
    return file === wildcard
  }
}

/**
 * Changed paths not covered by the issue's write[] contract. Advisory only:
 * callers show a warning and require an explicit acknowledgement, never block.
 * @param {string[]} paths
 * @param {string[] | undefined} write
 * @returns {string[]}
 */
export function outsideWriteSet(paths, write) {
  const patterns = Array.isArray(write) ? write.filter((item) => typeof item === 'string' && item.trim() !== '') : []
  const seen = new Set()
  const out = []
  for (const raw of paths) {
    const path = normalPath(raw)
    if (path === '' || seen.has(path)) continue
    seen.add(path)
    if (patterns.some((pattern) => matchesWritePattern(path, pattern))) continue
    out.push(path)
  }
  return out
}

/**
 * The PR title starts from the issue title with the `[WP]` marker removed,
 * matching the Session title rule. Always returns a non-empty string.
 * @param {{title?: string}} issue @param {string} wp
 */
export function defaultPrTitle(issue, wp) {
  const title = String(issue?.title ?? '').replace(/^\[WP\]\s*/, '').trim()
  return (title === '' ? wp : title).slice(0, MAX_PR_TITLE)
}

/**
 * Clip UTF-8 text on a character boundary. The API route has a 256 KiB body
 * cap, so the default body is kept below 64 KiB; the user still edits the text.
 * @param {string} text @param {number} maxBytes
 */
export function clipUtf8(text, maxBytes) {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text
  let out = ''
  let bytes = 0
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8')
    if (bytes + size > maxBytes) break
    out += char
    bytes += size
  }
  return out
}

/**
 * Default, editable PR title/body built only from facts already in the
 * snapshot. Every DoD item starts unchecked: the template never claims a
 * verification result on the author's behalf.
 * @param {{ snapshot?: any, issue: any, baseName?: string, isDefaultBase?: boolean }} input
 */
export function buildPrDraft(input) {
  const issue = input.issue ?? {}
  const title = defaultPrTitle(issue, String(issue.wp ?? ''))
  const isDefaultBase = input.isDefaultBase !== false
  const lines = [
    `${isDefaultBase ? 'Closes' : 'Refs'} #${issue.number ?? '?'}`,
    '',
    '## Summary',
    '',
    '<!-- What changed and why, in 1-3 bullets. -->',
    '',
    '## Verification',
    '',
    '<!-- List only commands actually run and their results. Do not tick on the author\'s behalf. -->',
  ]
  const dod = Array.isArray(issue.dod) ? issue.dod.filter((item) => typeof item === 'string' && item.trim() !== '') : []
  if (dod.length > 0) {
    lines.push('', '## Definition of Done', '')
    for (const item of dod) lines.push(`- [ ] ${item}`)
  }
  if (typeof issue.design === 'string' && issue.design !== '') {
    lines.push('', '## Design and scope', '', `- WP: ${issue.wp ?? ''}`, `- Design: ${issue.design}${issue.designSection ? ` · ${issue.designSection}` : ''}`)
  }
  const full = `${lines.join('\n')}\n`
  const body = clipUtf8(full, MAX_PR_BODY)
  return { title, body, bodyTruncated: body !== full }
}
