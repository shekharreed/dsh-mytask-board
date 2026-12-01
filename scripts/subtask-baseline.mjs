#!/usr/bin/env node
/**
 * Baseline measurement for the subtask dogfood signal.
 *
 * Usage: node scripts/subtask-baseline.mjs <board.json> [--since ISO] [--json]
 *
 * Reads one workspace task board and prints aggregate metrics only: no task
 * titles and no document bodies. The same measurements can be run before and
 * after dogfood to judge the success signal in docs/briefs/subtasks.md.
 */

import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const args = process.argv.slice(2)
const boardPath = args.find((arg) => !arg.startsWith('--'))
const asJson = args.includes('--json')
const redact = args.includes('--redact')
const sinceArg = args.find((arg) => arg.startsWith('--since='))
const since = sinceArg === undefined ? undefined : Date.parse(sinceArg.slice('--since='.length))

if (boardPath === undefined) {
  console.error('usage: node scripts/subtask-baseline.mjs <board.json> [--since ISO] [--json]')
  process.exit(2)
}

const board = JSON.parse(await readFile(boardPath, 'utf8'))
const tasks = Array.isArray(board.tasks) ? board.tasks : []
const now = Date.now()
const boardDir = dirname(boardPath)

const statuses = ['todo', 'in_progress', 'blocked', 'review', 'done', 'abandoned']
const active = new Set(['todo', 'in_progress', 'blocked', 'review'])
const median = (values) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}
const days = (milliseconds) => milliseconds === null ? null : Math.round(milliseconds / 86_400_000 * 10) / 10
const formatDays = (value) => value === null ? 'n/a' : (value < 1 ? `${Math.round(value * 24 * 10) / 10}h` : `${value}d`)

const counts = Object.fromEntries(statuses.map((status) => [status, 0]))
let historyEntries = 0
let statusChanges = 0
let blockedTransitions = 0
let everInProgress = 0
let enteringInWindow = 0
let stalled = 0
const statusChangesPerTask = []
const dwells = []
const reviewDwells = []
let everReview = 0
let currentReview = 0
const progressLinesPerTask = []
const noStatusChange = []
const lastActivity = []

for (const task of tasks) {
  counts[task.status] = (counts[task.status] ?? 0) + 1
  const history = Array.isArray(task.history) ? task.history : []
  const changes = history.filter((entry) => entry.kind === 'status' && typeof entry.from === 'string' && typeof entry.to === 'string')
  historyEntries += history.length
  statusChanges += changes.length
  blockedTransitions += changes.filter((entry) => entry.to === 'blocked').length
  statusChangesPerTask.push(changes.length)
  if (changes.length === 0) noStatusChange.push(task.id)
  if (changes.some((entry) => entry.to === 'in_progress')) everInProgress += 1
  if (since === undefined || changes.some((entry) => entry.to === 'in_progress' && Date.parse(entry.at) >= since)) enteringInWindow += 1

  let openedAt
  for (const entry of changes.sort((left, right) => Date.parse(left.at) - Date.parse(right.at))) {
    if (entry.to === 'in_progress') openedAt = Date.parse(entry.at)
    else if (openedAt !== undefined) {
      dwells.push(Date.parse(entry.at) - openedAt)
      openedAt = undefined
    }
  }
  if (openedAt !== undefined && task.status === 'in_progress') dwells.push(now - openedAt)

  if (changes.some((entry) => entry.to === 'review')) everReview += 1
  if (task.status === 'review') currentReview += 1
  let reviewOpenedAt
  for (const entry of changes) {
    if (entry.to === 'review') reviewOpenedAt = Date.parse(entry.at)
    else if (reviewOpenedAt !== undefined) {
      reviewDwells.push(Date.parse(entry.at) - reviewOpenedAt)
      reviewOpenedAt = undefined
    }
  }
  if (reviewOpenedAt !== undefined && task.status === 'review') reviewDwells.push(now - reviewOpenedAt)

  const progress = Array.isArray(task.docs) ? task.docs.find((doc) => doc.kind === 'progress') : undefined
  let lines = 0
  if (progress !== undefined && typeof progress.path === 'string') {
    try {
      const text = await readFile(join(boardDir, progress.path), 'utf8')
      lines = text.split('\n').filter((line) => line.trim().length > 0).length
    } catch {
      lines = 0
    }
  }
  progressLinesPerTask.push({ id: task.id, lines })

  const updated = Date.parse(task.updatedAt)
  if (Number.isFinite(updated)) lastActivity.push(updated)
  if (active.has(task.status) && Number.isFinite(updated) && updated < now - 7 * 86_400_000) stalled += 1
}

const result = {
  generatedAt: new Date(now).toISOString(),
  project: redact ? { name: '(redacted)', workspaceId: '(redacted)' } : { name: board.project?.name ?? '', workspaceId: board.project?.workspaceId ?? '' },
  revision: board.revision ?? null,
  tasks: tasks.length,
  counts,
  history: { entries: historyEntries, statusChanges, blockedTransitions, upkeepRatio: historyEntries === 0 ? null : Math.round(statusChanges / historyEntries * 1000) / 10 },
  statusChangesPerTask: { median: median(statusChangesPerTask), max: statusChangesPerTask.length === 0 ? null : Math.max(...statusChangesPerTask), zero: noStatusChange.length },
  inProgress: { ever: everInProgress, enteringInWindow: enteringInWindow, medianDwellDays: days(median(dwells)) },
  review: { ever: everReview, current: currentReview, medianDwellDays: days(median(reviewDwells)) },
  progress: { totalLines: progressLinesPerTask.reduce((sum, item) => sum + item.lines, 0), max: progressLinesPerTask.reduce((best, item) => item.lines > best.lines ? item : best, { id: null, lines: 0 }) },
  stalledActiveOver7Days: stalled,
  lastActivityAt: lastActivity.length === 0 ? null : new Date(Math.max(...lastActivity)).toISOString(),
  window: { since: since === undefined ? null : new Date(since).toISOString(), until: new Date(now).toISOString() },
}

if (asJson) {
  console.log(JSON.stringify(result, null, 2))
  process.exit(0)
}

const lines = [
  '# Subtask baseline',
  '',
  `Generated: ${result.generatedAt}`,
  `Project: ${result.project.name || '(unnamed)'} (${result.project.workspaceId || 'no workspace id'})`,
  `Board revision: ${result.revision ?? 'unknown'}; last task update: ${result.lastActivityAt ?? 'unknown'}`,
  '',
  '## Tasks',
  '',
  `- Total: **${result.tasks}**`,
  ...statuses.map((status) => `- ${status}: ${counts[status]}`),
  '',
  '## Status upkeep',
  '',
  `- History entries: ${result.history.entries}; status changes: ${result.history.statusChanges} (${result.history.upkeepRatio ?? 'n/a'}%); blocked transitions: ${result.history.blockedTransitions}`,
  `- Status changes per task: median ${result.statusChangesPerTask.median ?? 'n/a'}, max ${result.statusChangesPerTask.max ?? 'n/a'}, tasks with zero: ${result.statusChangesPerTask.zero}`,
  `- Tasks that ever entered \`in_progress\`: ${result.inProgress.ever}`,
  `- Entered \`in_progress\` in the window: ${result.inProgress.enteringInWindow}`,
  `- Median dwell in \`in_progress\`: ${formatDays(result.inProgress.medianDwellDays)}`,
  '',
  '## Narrative',
  '',
  `- Progress lines in total: ${result.progress.totalLines}; largest progress document: ${result.progress.max.id ?? 'n/a'} (${result.progress.max.lines} lines)`,
  `- Ever in \`review\`: ${result.review.ever}; currently in review: ${result.review.current}; median review dwell: ${formatDays(result.review.medianDwellDays)}`,
  `- Active tasks not updated for 7+ days: ${result.stalledActiveOver7Days}`,
  `- Window: ${result.window.since ?? 'all history'} → ${result.window.until}`,
  '',
  '## Reading',
  '',
  '- The success signal needs parents that enter `in_progress`; compare this count with the 10-parent minimum and the six-week window.',
  '- A low status-change share with many progress lines is the per-item-status upkeep risk. Subtask dogfood must show status changes per parent, not only progress volume.',
  '- The visibility check and per-child abandonment/deferral counts require subtasks; they cannot be measured on a pre-subtask board.',
]

console.log(lines.join('\n'))
