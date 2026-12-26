/**
 * Model-facing task tools and the shared guidance section.
 * @module dsh-mytask-board/tools
 */

import { BoardError, countByStatus, MAX_TITLE, STATUSES, taskSummary } from '../core/board.js'
import { milestoneView, workBrief } from '../core/milestone.js'
import { checkDesignRefs } from './design.js'

/** Local `defineTool`: convert the per-property DSL to one JSON Schema root. */
function defineTool(options) {
  const properties = {}
  const required = []
  for (const [name, spec] of Object.entries(options.parameters ?? {})) {
    const { required: isRequired, ...rest } = spec
    properties[name] = rest
    if (isRequired === true) required.push(name)
  }
  return {
    ...options,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties,
      ...(required.length === 0 ? {} : { required }),
    },
  }
}

const TOOL_ERRORS = [
  'not_found', 'conflict', 'invalid_transition', 'invalid_input',
  'no_project', 'subagent_session', 'doc_too_large', 'board_corrupt', 'unavailable', 'internal_error',
]

function errorSchema() {
  return {
    type: 'object',
    additionalProperties: true,
    required: ['code', 'message'],
    properties: {
      code: { type: 'string', enum: TOOL_ERRORS },
      message: { type: 'string' },
    },
  }
}

const TASK_OBJECT = { type: 'object', additionalProperties: true }

const MILESTONE_ROW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['key', 'repo', 'number', 'title', 'fetchedAt', 'stale', 'totals', 'gates', 'ready', 'criticalPath', 'collisions', 'blocked', 'otherIssues'],
  properties: {
    key: { type: 'string' },
    repo: { type: 'string' },
    number: { type: 'integer' },
    title: { type: 'string' },
    branch: { type: 'string' },
    fetchedAt: { type: 'string' },
    stale: { type: 'boolean' },
    totals: {
      type: 'object',
      additionalProperties: false,
      required: ['issues', 'wps', 'ready', 'blocked', 'closed', 'other', 'broken'],
      properties: {
        issues: { type: 'integer' }, wps: { type: 'integer' }, ready: { type: 'integer' }, blocked: { type: 'integer' },
        closed: { type: 'integer' }, other: { type: 'integer' }, broken: { type: 'integer' },
      },
    },
    gates: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['id', 'checked'], properties: { id: { type: 'string' }, checked: { type: 'boolean' } } },
    },
    ready: { type: 'array', items: { type: 'string' } },
    criticalPath: { type: 'array', items: { type: 'string' } },
    collisions: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['a', 'b'], properties: { a: { type: 'string' }, b: { type: 'string' } } },
    },
    blocked: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['wp', 'number', 'reasons'],
        properties: {
          wp: { type: 'string' }, number: { type: 'integer' }, order: { type: 'integer' },
          reasons: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    otherIssues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['number', 'title', 'state'],
        properties: {
          number: { type: 'integer' },
          title: { type: 'string' },
          state: { type: 'string' },
        },
      },
    },
    wps: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['wp', 'number', 'title', 'state', 'layer', 'order', 'depends', 'blocks', 'openDeps', 'gatesUnchecked', 'externalDeps', 'ready', 'cycle'],
        properties: {
          wp: { type: 'string' }, number: { type: 'integer' }, title: { type: 'string' }, state: { type: 'string' },
          layer: { type: 'integer' }, order: { type: 'integer' },
          depends: { type: 'array', items: { type: 'string' } },
          blocks: { type: 'array', items: { type: 'string' } },
          openDeps: { type: 'array', items: { type: 'string' } },
          gatesUnchecked: { type: 'array', items: { type: 'string' } },
          externalDeps: { type: 'array', items: { type: 'string' } },
          ready: { type: 'boolean' }, cycle: { type: 'boolean' },
        },
      },
    },
    orderSource: { type: 'string', enum: ['plan', 'derived'] },
    plan: {
      oneOf: [
        { type: 'null' },
        {
          type: 'object',
          additionalProperties: false,
          required: ['status', 'source', 'updatedAt', 'note', 'issues'],
          properties: {
            status: { type: 'string', enum: ['applied', 'invalid'] },
            source: { type: 'string' }, updatedAt: { type: 'string' }, note: { type: 'string' },
            issues: {
              type: 'array',
              items: {
                type: 'object', additionalProperties: true, required: ['code', 'message'],
                properties: { code: { type: 'string' }, message: { type: 'string' }, wps: { type: 'array', items: { type: 'string' } } },
              },
            },
          },
        },
      ],
    },
  },
}

const MILESTONE_STATUS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['linked', 'milestones'],
  properties: {
    linked: { type: 'boolean' },
    hint: { type: 'string' },
    milestones: { type: 'array', items: MILESTONE_ROW_SCHEMA },
  },
}

const MILESTONE_PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ok', 'key', 'cleared', 'orderSource', 'order', 'revision'],
  properties: {
    ok: { type: 'boolean' },
    key: { type: 'string' },
    cleared: { type: 'boolean' },
    orderSource: { type: 'string', enum: ['plan', 'derived'] },
    order: { type: 'array', items: { type: 'string' } },
    revision: { type: 'integer' },
    note: { type: 'string' },
  },
}

const MILESTONE_SYNC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ok', 'key', 'fetchedAt', 'stale', 'ready', 'blocked', 'revision'],
  properties: {
    ok: { type: 'boolean' },
    key: { type: 'string' },
    fetchedAt: { type: 'string' },
    stale: { type: 'boolean' },
    ready: { type: 'array', items: { type: 'string' } },
    blocked: { type: 'integer' },
    revision: { type: 'integer' },
  },
}

/** Render one milestone block; reasons first, because that is the answer. */
function milestoneRowText(row) {
  const totals = row.totals
  const parts = [
    `Milestone ${row.repo}#${row.number} ${row.title}${row.stale === true ? ' [stale]' : ''} - fetched ${row.fetchedAt}`,
    `  wps=${totals.wps} ready=${totals.ready} blocked=${totals.blocked} closed=${totals.closed} other=${totals.other} broken=${totals.broken}`,
    `  gates: ${row.gates.map((gate) => `${gate.id}${gate.checked ? 'x' : '-'}`).join(' ')}`,
  ]
  if (row.branch) parts.push(`  design branch: ${row.branch}`)
  if (row.plan !== null && row.plan !== undefined) {
    parts.push(`  plan: ${row.plan.status} (${row.plan.source || 'unknown'}, ${row.plan.updatedAt || '-'})${row.plan.note ? ` - ${row.plan.note}` : ''}`)
    if (row.plan.status === 'invalid' && Array.isArray(row.plan.issues)) {
      parts.push(`  plan issues: ${row.plan.issues.map((issue) => issue.message).join('; ')}`)
    }
  } else {
    parts.push('  plan: none (derived order)')
  }
  if (row.criticalPath.length > 0) parts.push(`  critical path (${row.criticalPath.length}): ${row.criticalPath.join(' -> ')}`)
  if (Array.isArray(row.wps) && row.wps.length > 0) {
    parts.push(`  execution: ${row.wps.slice(0, 8).map((item) => `#${item.order} ${item.wp}${item.ready ? ' [ready]' : ''}`).join(' -> ')}${row.wps.length > 8 ? ' -> ...' : ''}`)
  }
  if (Array.isArray(row.otherIssues) && row.otherIssues.length > 0) {
    const listed = row.otherIssues.slice(0, 8)
      .map((item) => `#${item.number}${item.title ? ` ${item.title}` : ''} [${item.state}]`)
      .join('; ')
    parts.push(`  other issues (${row.otherIssues.length}): ${listed}${row.otherIssues.length > 8 ? '; ...' : ''}`)
  }
  if (row.collisions.length > 0) parts.push(`  write conflicts: ${row.collisions.map((item) => `${item.a} x ${item.b}`).join(', ')}`)
  if (row.ready.length > 0) parts.push(`  ready: ${row.ready.join(', ')}`)
  if (row.blocked.length > 0) {
    parts.push(`  blocked: ${row.blocked.slice(0, 8).map((item) => `${item.order === undefined ? '' : `#${item.order} `}${item.wp} (${item.reasons.join('; ')})`).join(' | ')}`)
    if (row.blocked.length > 8) parts.push(`  ... ${row.blocked.length - 8} more blocked`)
  }
  return parts.join('\n')
}

/** Render every linked milestone, or explain how to link one. */
function milestoneText(value) {
  if (value.linked !== true) return value.hint ?? 'No milestone is linked for this workspace.'
  return (value.milestones ?? []).map(milestoneRowText).join('\n\n')
}



/** CP1 for one design file; a checkout problem degrades to status "unavailable". */
async function cp1Of(cwd, design, ref) {
  if (typeof design !== 'string' || design === '') return { status: 'no-design' }
  try {
    const result = await checkDesignRefs({ cwd, groups: [{ ref: typeof ref === 'string' && ref !== '' ? ref : 'origin/main', designs: [design] }] })
    const group = result.refs[ref] ?? result.refs[Object.keys(result.refs)[0]]
    if (group === undefined || typeof group.error === 'string') {
      return { status: 'unavailable', message: group?.error ?? 'design probe returned nothing' }
    }
    const info = group.files[design] ?? { status: 'absent' }
    return { status: info.status, base: ref, resolved: group.resolved, rev: info.rev ?? '', anchor: info.anchor ?? '' }
  } catch (error) {
    return { status: 'unavailable', message: error instanceof BoardError ? error.message : String(error) }
  }
}

const MILESTONE_CONTRACT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['design', 'designSection', 'clause', 'oracle', 'size', 'depends', 'gates', 'write', 'dod'],
  properties: {
    design: { type: 'string' },
    designSection: { type: 'string' },
    clause: { type: 'string' },
    oracle: { type: 'string' },
    size: { type: 'string' },
    depends: { type: 'array', items: { type: 'string' } },
    gates: { type: 'array', items: { type: 'string' } },
    write: { type: 'array', items: { type: 'string' } },
    dod: { type: 'array', items: { type: 'string' } },
  },
}

const MILESTONE_CP1_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status'],
  properties: {
    status: { type: 'string', enum: ['none', 'body', 'absent', 'unpinned', 'missing', 'unavailable', 'no-design'] },
    base: { type: 'string' },
    resolved: { type: 'string' },
    rev: { type: 'string' },
    anchor: { type: 'string' },
    message: { type: 'string' },
  },
}

const MILESTONE_DETAIL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['linked', 'milestone', 'wp', 'number', 'title', 'state', 'ready', 'blocking', 'designRef', 'designRefSource', 'contract', 'brief', 'commands', 'cp1'],
  properties: {
    linked: { type: 'boolean' },
    milestone: { type: 'string' },
    wp: { type: 'string' },
    number: { type: 'integer' },
    title: { type: 'string' },
    state: { type: 'string' },
    ready: { type: 'boolean' },
    blocking: { type: 'array', items: { type: 'string' } },
    designRef: { type: 'string' },
    designRefSource: { type: 'string' },
    contract: MILESTONE_CONTRACT_SCHEMA,
    brief: { type: 'string' },
    commands: {
      type: 'object',
      additionalProperties: false,
      required: ['default', 'worktree'],
      properties: {
        default: { type: 'array', items: { type: 'string' } },
        worktree: { type: 'array', items: { type: 'string' } },
      },
    },
    cp1: MILESTONE_CP1_SCHEMA,
  },
}

/** Render one work package: contract first, then the two checkpoints. */
function milestoneDetailText(value) {
  const contract = value.contract
  const parts = [
    `WP ${value.wp} (#${value.number}, ${value.state}) in ${value.milestone} - ${value.ready ? 'READY' : 'blocked'}`,
    `  design: ${contract.design}${contract.designSection ? ` \u00b7 ${contract.designSection}` : ''}`,
    `  clause: ${contract.clause} \u00b7 oracle: ${contract.oracle}${contract.size ? ` \u00b7 size: ${contract.size}` : ''}`,
    `  design ref: ${value.designRef || '(none)'}${value.designRefSource ? ` (${value.designRefSource})` : ''}`,
    `  depends: ${contract.depends.join(', ') || 'none'} \u00b7 owner gates: ${contract.gates.join(', ') || 'none'}`,
  ]
  if (value.blocking.length > 0) parts.push(`  blocked: ${value.blocking.join('; ')}`)
  const cp1 = value.cp1
  parts.push(`  CP1: ${cp1.status}${cp1.base ? ` (${cp1.base} @ ${cp1.resolved}${cp1.rev ? `, rev ${cp1.rev}` : ''}${cp1.anchor ? `, anchor ${cp1.anchor}` : ''})` : ''}${cp1.message ? ` - ${cp1.message}` : ''}`)
  parts.push(`  write (${contract.write.length}): ${contract.write.slice(0, 10).join(', ')}${contract.write.length > 10 ? ` (+${contract.write.length - 10})` : ''}`)
  parts.push('  dod:')
  for (const entry of contract.dod) parts.push(`    - ${entry}`)
  parts.push(`  start: ${value.commands.default.join(' && ')}`)
  if (typeof value.brief === 'string' && value.brief !== '') parts.push('', value.brief)
  return parts.join('\n')
}

const TASK_LIST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['tasks', 'total', 'shown', 'hasMore', 'counts'],
  properties: {
    tasks: { type: 'array', items: TASK_OBJECT },
    total: { type: 'integer' },
    shown: { type: 'integer' },
    hasMore: { type: 'boolean' },
    counts: { type: 'object', additionalProperties: true },
  },
}
const TASK_VIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['task', 'capture'],
  properties: {
    task: TASK_OBJECT,
    capture: { type: 'object', additionalProperties: true },
    recentProgress: { type: 'array', items: { type: 'string' } },
  },
}
const TASK_CREATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['task', 'capture'],
  properties: {
    task: TASK_OBJECT,
    capture: { type: 'object', additionalProperties: true },
    session: { type: 'object', additionalProperties: true },
    sessionError: { type: 'string' },
  },
}
const TASK_UPDATE_SCHEMA = TASK_CREATE_SCHEMA
const TASK_DOC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'path', 'updatedAt', 'hash', 'bytes'],
  properties: {
    kind: { type: 'string' },
    title: { type: 'string' },
    path: { type: 'string' },
    updatedAt: { type: 'string' },
    hash: { type: 'string' },
    bytes: { type: 'integer' },
    capture: { type: 'object', additionalProperties: true },
  },
}

function output(success, render) {
  return { schema: { oneOf: [success, errorSchema()] }, render }
}

/** Several success shapes plus the shared error shape. */
function outputOneOf(successes, render) {
  return { schema: { oneOf: [...successes, errorSchema()] }, render }
}

function errorText(value) {
  const parts = [`${value.code}: ${value.message}`]
  if (typeof value.current === 'string') parts.push(`current=${value.current}`)
  if (Array.isArray(value.allowed)) parts.push(`allowed=${value.allowed.join(',')}`)
  if (typeof value.currentUpdatedAt === 'string') parts.push(`currentUpdatedAt=${value.currentUpdatedAt}`)
  if (typeof value.currentHash === 'string' && value.currentHash.length > 0) parts.push(`currentHash=${value.currentHash}`)
  if (typeof value.cwd === 'string' && value.cwd.length > 0) parts.push(`cwd=${value.cwd}`)
  if (Array.isArray(value.issues) && value.issues.length > 0) {
    parts.push(`issues=${value.issues.map((issue) => issue.message ?? issue.code ?? String(issue)).join('; ')}`)
  }
  return parts.join('; ')
}

function errorOf(error) {
  if (error instanceof BoardError) {
    const code = error.code === 'INVALID_TRANSITION' ? 'invalid_transition'
      : error.code === 'BOARD_CORRUPT' ? 'board_corrupt'
        : error.code === 'REVISION_CONFLICT' ? 'conflict'
          : error.code
    if (TOOL_ERRORS.includes(code)) return { code, message: error.message, ...(error.details ?? {}) }
  }
  if (error instanceof Error && error.message.includes('timed out waiting for the writer lock')) {
    return { code: 'conflict', message: 'The board is busy; retry the operation.' }
  }
  return { code: 'internal_error', message: 'The task board operation failed.' }
}

function isSubagent(agent) {
  const header = agent?.session?.header
  return header?.origin === 'subagent' || header?.parentSession !== undefined || (header?.delegationDepth ?? 0) > 0
}

async function runForCaller(exec, codes, operation, options = {}) {
  const agent = exec.agent
  if (agent === undefined) return { code: 'internal_error', message: 'The task board requires a calling Session.' }
  if (options.allowSubagent !== true && isSubagent(agent)) {
    return { code: 'subagent_session', message: 'A delegated subagent cannot modify project tasks; ask the parent agent.' }
  }
  try {
    return await operation(agent)
  } catch (error) {
    const mapped = errorOf(error)
    if (codes.includes(mapped.code)) return mapped
    return { code: 'internal_error', message: 'The task board operation failed.' }
  }
}

function present(title, kind, rawInput) {
  return { card: 'generic', title, kind, ...(rawInput === undefined ? {} : { rawInput }) }
}

const CREATE_DESCRIPTION = [
  'Create one project task and provision a dedicated execution Session in the same Workspace; the calling Session is recorded only as origin. Use only when the user asks to track a work item; never create proactively or in bulk.',
  'Fill `background` from the discussion: problem, goal, constraints, references.',
  'Fill `plan` from the discussion: approach already produced, chosen approach, alternatives, interaction logic, decisions, open questions.',
  'Use these exact markdown headings — background: `## 问题`, `## 目标`, `## 约束`, `## 相关引用`; plan: `## 已产出的思路`, `## 选定方案`, `## 备选与取舍`, `## 交互逻辑`, `## 关键决策`, `## 未决问题`.',
  'Write only what the discussion supports; put unknowns under 未决问题, never invent. Omit a section you cannot fill; the UI reports it as incomplete.',
  'The default is a new dedicated Session; pass session=current only when the user explicitly wants this conversation to be the execution Session. Before creating, call task_list when a similar open task may already exist. A delegated subagent cannot create tasks.',
].join(' ')

const UPDATE_DESCRIPTION = [
  'Update one project task by id. Status changes follow the allowed transitions; a rejected transition returns the current state and allowed targets.',
  'Pass expectedUpdatedAt from the latest task_view result to avoid overwriting a concurrent change.',
  'Use session=new to provision a dedicated execution Session for an existing task (the caller remains origin).',
  'This tool cannot set done; submit review and let the user confirm completion in the board.',
].join(' ')

const DOC_DESCRIPTION = [
  'Write one task document. `background` and `plan` use write; `progress` is append-only.',
  'write replaces an existing document and requires expectedHash. Content is markdown, at most 64 KiB.',
  'Use the exact section headings from task_create. Do not paste whole conversations.',
].join(' ')

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {import('./service.js').TaskBoardService} service
 * @param {{promptSection?: boolean}} config
 */
export function registerTools(ctx, service, config = {}) {
  const promptText = '项目任务看板（`task_*`）只用于登记可跟踪的项目工作项：不是定时提醒（用 `schedule_*`），不是会话内步骤（用 `todo_write`）。用户明确要求登记时，用 `task_create` 一次写入从讨论提炼的 `background`/`plan`；不确定的写进「未决问题」，不要编造；默认创建独立执行会话（当前会话只作来源会话）；只有用户明确要求时才用当前会话执行；如可能已有同类任务，先 `task_list` 查重。后续用 `task_update` / `task_doc`。你最多把任务推进到 `review`；`done` 必须由用户在看板确认；`blocked` 必须写原因。如果创建任务前的讨论已不在当前上下文中，先用会话搜索/读取工具回看；仍拿不到的部分写进「未决问题」或标「待补」，不要凭推断补全。'
  if (config.promptSection !== false) {
    ctx.systemPrompt.section({
      name: 'tool:task-board',
      order: 2550,
      text: ({ scope }) => ctx.tools.get('task_create', scope) === undefined ? '' : promptText,
    })
  }

  ctx.tools.register(defineTool({
    name: 'task_list',
    description: 'List project tasks, most recently updated first. Filters combine with AND for tags and OR for statuses. Returns at most limit items plus total/shown/hasMore.',
    parameters: {
      statuses: { type: 'array', items: { type: 'string', enum: STATUSES } },
      tags: { type: 'array', items: { type: 'string' } },
      query: { type: 'string', description: 'Case-insensitive substring of title, id, or description.' },
      session: { type: 'string', enum: ['any', 'linked', 'unlinked'] },
      limit: { type: 'integer' },
      offset: { type: 'integer' },
    },
    output: output(TASK_LIST_SCHEMA, (args, value) => [{
      type: 'text',
      text: value.code === undefined
        ? `Tasks: ${value.shown}/${value.total} shown. ${value.tasks.map((task) => `${task.id} [${task.status}] ${task.title} (updatedAt=${task.updatedAt})`).join('; ') || 'none'}`
        : errorText(value),
    }]),
    isConcurrencySafe: () => true,
    execute(args, exec) {
      return runForCaller(exec, TOOL_ERRORS, async (agent) => {
        const project = service.resolveForAgent(agent)
        const board = await service.board(project)
        const captures = await service.store.captureMap(project.path, board)
        const limit = Math.min(Math.max(typeof args.limit === 'number' ? args.limit : 20, 1), 50)
        const offset = Math.max(typeof args.offset === 'number' ? args.offset : 0, 0)
        const filtered = board.tasks
          .filter((task) => args.statuses === undefined || args.statuses.includes(task.status))
          .filter((task) => args.tags === undefined || args.tags.every((tag) => task.tags.includes(tag)))
          .filter((task) => args.query === undefined || `${task.id}\n${task.title}\n${task.description}`.toLowerCase().includes(args.query.toLowerCase()))
          .filter((task) => args.session === 'linked' ? task.session !== null
            : args.session === 'unlinked' ? task.session === null : true)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        const page = filtered.slice(offset, offset + limit)
        return {
          tasks: page.map((task) => taskSummary(task, captures.get(task.id))),
          total: filtered.length,
          shown: page.length,
          hasMore: offset + page.length < filtered.length,
          counts: countByStatus(board),
        }
      }, { allowSubagent: true })
    },
    presentCall: (args) => present('List tasks', 'read', args.query ?? args.session),
  }))

  ctx.tools.register(defineTool({
    name: 'task_view',
    description: 'View one project task by id: fields, tags, execution/origin Session, document index, and the last progress entries. Call this before updating when you need current values or updatedAt.',
    parameters: { id: { type: 'string', required: true } },
    output: output(TASK_VIEW_SCHEMA, (args, value) => [{
      type: 'text',
      text: value.code === undefined
        ? `${value.task.id} [${value.task.status}] ${value.task.title}; updatedAt=${value.task.updatedAt}; session=${value.task.session ? `${value.task.session.id} (${value.task.session.title ?? ''})` : 'none'}; docs: ${value.task.docs.map((doc) => `${doc.kind}(hash=${doc.hash})`).join(', ') || 'none'}; capture mvc=${value.capture.mvc}`
        : errorText(value),
    }]),
    isConcurrencySafe: () => true,
    execute(args, exec) {
      return runForCaller(exec, TOOL_ERRORS, async (agent) => {
        const project = service.resolveForAgent(agent)
        const detail = await service.detail(project, args.id)
        let recentProgress = []
        try {
          const doc = await service.readDoc(project, args.id, 'progress')
          recentProgress = doc.content.split(/\r?\n/).filter((line) => line.trim().length > 0).slice(-5)
        } catch {
          recentProgress = []
        }
        return { task: detail.task, capture: detail.capture, recentProgress }
      }, { allowSubagent: true })
    },
    presentCall: (args) => present('View task', 'read', args.id),
  }))

  ctx.tools.register(defineTool({
    name: 'task_create',
    description: CREATE_DESCRIPTION,
    parameters: {
      title: { type: 'string', required: true, description: `Imperative title, at most ${MAX_TITLE} characters.` },
      description: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
      priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'none'] },
      status: { type: 'string', enum: ['todo', 'in_progress'], description: 'Defaults to todo. in_progress starts the task after the execution Session is linked (dedicated by default, or the current Session when explicitly requested).' },
      session: { type: 'string', enum: ['new', 'current'], description: 'Defaults to new: create a dedicated execution Session. Use current only when the user explicitly wants this conversation to execute the task.' },
      background: { type: 'string', description: 'Markdown with the fixed background headings.' },
      plan: { type: 'string', description: 'Markdown with the fixed plan headings.' },
    },
    output: output(TASK_CREATE_SCHEMA, (args, value) => [{
      type: 'text',
      text: value.code === undefined
        ? `Created ${value.task.id} [${value.task.status}] ${value.task.title}. updatedAt=${value.task.updatedAt}; session=${value.session ? `${value.session.sessionId} (${value.session.title})` : value.sessionError ? `error: ${value.sessionError}` : 'none'}; docs: ${value.task.docs.map((doc) => `${doc.kind}(hash=${doc.hash})`).join(', ') || 'none'}; capture missing: ${value.capture.missing.join(', ') || 'none'}; mvc=${value.capture.mvc}`
        : errorText(value),
    }]),
    execute(args, exec) {
      return runForCaller(exec, TOOL_ERRORS, async (agent) => {
        const project = service.resolveForAgent(agent)
        const useCurrent = args.session === 'current'
        const session = useCurrent ? { id: agent.session.id } : null
        const origin = {
          kind: 'session',
          sessionId: agent.session.id,
          seq: typeof agent.session.seq === 'number' ? agent.session.seq : undefined,
          at: new Date().toISOString(),
        }
        const input = {
          title: args.title,
          description: args.description,
          tags: args.tags,
          priority: args.priority === 'none' ? null : args.priority,
          status: args.status ?? 'todo',
          session,
          origin,
          background: args.background,
          plan: args.plan,
        }
        const agentPreset = ctx.get('agentPresets')?.composedPreset?.(agent.ctx)
        return service.create(project, input, 'ai', undefined, {
          createSession: !useCurrent,
          agentPreset: typeof agentPreset === 'string' ? agentPreset : undefined,
        })
      })
    },
    presentCall: (args) => present(`Create task: ${args.title}`, 'other'),
  }))

  ctx.tools.register(defineTool({
    name: 'task_update',
    description: UPDATE_DESCRIPTION,
    parameters: {
      id: { type: 'string', required: true },
      expectedUpdatedAt: { type: 'string', required: true, description: 'updatedAt from the latest task_view result.' },
      status: { type: 'string', enum: ['todo', 'in_progress', 'blocked', 'review', 'abandoned'], description: 'done is user-only; submit review instead.' },
      title: { type: 'string' },
      description: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Full replacement when present.' },
      priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'none'] },
      blockedReason: { type: 'string', description: 'Required when status is blocked.' },
      session: { type: 'string', enum: ['new', 'current', 'none'], description: 'new provisions a dedicated execution Session; current links the caller Session; none unlinks when the status allows it.' },
      note: { type: 'string', description: 'Required when moving review back to in_progress.' },
    },
    output: output(TASK_UPDATE_SCHEMA, (args, value) => [{
      type: 'text',
      text: value.code === undefined
        ? `${value.task.id} -> [${value.task.status}] ${value.task.title}; updatedAt=${value.task.updatedAt}${value.session ? `; session=${value.session.sessionId} (${value.session.title})` : ''}${value.sessionError ? `; sessionError=${value.sessionError}` : ''}`
        : errorText(value),
    }]),
    execute(args, exec) {
      return runForCaller(exec, TOOL_ERRORS, async (agent) => {
        const project = service.resolveForAgent(agent)
        if (args.session === 'new') {
          const current = await service.detail(project, args.id)
          if (current.task.updatedAt !== args.expectedUpdatedAt) {
            throw new BoardError('conflict', 'task changed; call task_view and retry', {
              id: args.id,
              currentUpdatedAt: current.task.updatedAt,
            })
          }
          const agentPreset = ctx.get('agentPresets')?.composedPreset?.(agent.ctx)
          return service.provisionForTask(project, args.id, {
            start: args.status === 'in_progress',
            agentPreset: typeof agentPreset === 'string' ? agentPreset : undefined,
            actor: 'ai',
          })
        }
        const patch = {
          expectedUpdatedAt: args.expectedUpdatedAt,
          status: args.status,
          title: args.title,
          description: args.description,
          tags: args.tags,
          priority: args.priority === 'none' ? null : args.priority,
          blockedReason: args.blockedReason,
          note: args.note,
        }
        if (args.session === 'current') patch.session = { id: agent.session.id }
        if (args.session === 'none') patch.session = null
        return service.update(project, args.id, patch, 'ai')
      })
    },
    presentCall: (args) => present(`Update task ${args.id}`, 'other', args.id),
  }))

  ctx.tools.register(defineTool({
    name: 'task_doc',
    description: DOC_DESCRIPTION,
    parameters: {
      id: { type: 'string', required: true },
      kind: { type: 'string', required: true, enum: ['background', 'plan', 'progress'] },
      action: { type: 'string', required: true, enum: ['write', 'append'] },
      content: { type: 'string', required: true, description: 'Markdown, at most 64 KiB; do not paste whole conversations.' },
      expectedHash: { type: 'string', description: 'docs[].hash from task_view; required to replace an existing background/plan.' },
    },
    output: output(TASK_DOC_SCHEMA, (args, value) => [{
      type: 'text',
      text: value.code === undefined
        ? `Wrote ${value.path} (${value.bytes} bytes, hash=${value.hash})`
        : errorText(value),
    }]),
    execute(args, exec) {
      return runForCaller(exec, TOOL_ERRORS, async (agent) => {
        const project = service.resolveForAgent(agent)
        return service.writeDoc(project, args.id, {
          kind: args.kind,
          action: args.action,
          content: args.content,
          expectedHash: args.expectedHash,
          actor: 'ai',
        })
      })
    },
    presentCall: (args) => present(`Write ${args.kind} ${args.id}`, 'other', args.id),
  }))

  ctx.tools.register(defineTool({
    name: 'milestone_status',
    description: [
      'Read the milestone snapshot cached for this workspace and report what can start: work packages, block reasons, owner gates, critical path and write-set conflicts.',
      'Read-only. GitHub stays the source of truth; refresh the cache with `milestone_sync` (or the board Milestone tab Sync button), then read this tool.',
      'Use it before asking the user "what next" or before telling them a work package can begin.',
      'Issues without a `wp:` contract are returned as `otherIssues` for awareness only; they never affect readiness, the dependency graph or completion totals.',
      'Pass `wp` to get one package\'s full contract (design section, clause, write scope, DoD), block reasons, start commands and CP1 status in a single call; `base` selects the ref for the CP1 probe (default origin/main).',
    ].join(' '),
    parameters: {
      wp: { type: 'string', description: 'Work package id such as AL1-SQL-01. Returns that package contract (design, clause, write, dod), its block reasons, start commands and CP1 status instead of the milestone summary.' },
    },
    output: outputOneOf([MILESTONE_STATUS_SCHEMA, MILESTONE_DETAIL_SCHEMA], (args, value) => [{
      type: 'text',
      text: value.code !== undefined
        ? errorText(value)
        : value.wp === undefined ? milestoneText(value) : milestoneDetailText(value),
    }]),
    isConcurrencySafe: () => true,
    execute(args, exec) {
      return runForCaller(exec, TOOL_ERRORS, async (agent) => {
        const project = service.resolveForAgent(agent)
        const board = await service.board(project)
        const wanted = typeof args.wp === 'string' ? args.wp.trim() : ''
        if (wanted !== '') {
          for (const snapshot of board.milestones) {
            const issue = snapshot.issues.find((item) => item.wp === wanted)
            if (issue === undefined) continue
            const view = milestoneView(snapshot)
            const row = view.wps.find((item) => item.wp === wanted)
            return {
              linked: true,
              milestone: `${snapshot.repo}#${snapshot.number}`,
              wp: wanted,
              number: issue.number,
              title: issue.title,
              state: issue.state,
              ready: row?.ready === true,
              blocking: row?.reasons ?? [],
              contract: {
                design: issue.design,
                designSection: issue.designSection,
                clause: issue.clause,
                oracle: issue.oracle,
                size: issue.size,
                depends: issue.depends,
                gates: issue.gates,
                write: issue.write,
                dod: issue.dod,
              },
              designRef: issue.designRef ?? '',
              designRefSource: issue.designRefSource ?? '',
              commands: { default: row?.commands ?? [], worktree: row?.worktreeCommands ?? [] },
              brief: row === undefined
                ? ''
                : workBrief({ ...row, milestone: `${snapshot.repo}#${snapshot.number}`, write: issue.write, dod: issue.dod }),
              cp1: await cp1Of(project.path, issue.design, issue.designRef),
            }
          }
          throw new BoardError('not_found', `no work package ${wanted} in any linked milestone`)
        }
        const views = service.milestoneViews(board)
        if (views.length === 0) {
          return {
            linked: false,
            milestones: [],
            hint: 'No milestone is linked for this workspace. Ask the user to link one in the Milestone tab (owner/repo + number, then Sync).',
          }
        }
        return {
          linked: true,
          milestones: views.map((view) => ({
            key: `${view.repo}#${view.number}`,
            repo: view.repo,
            number: view.number,
            title: view.title,
            branch: view.branch,
            fetchedAt: view.fetchedAt,
            stale: view.stale,
            totals: {
              issues: view.totals.issues,
              wps: view.totals.wps,
              ready: view.totals.ready,
              blocked: view.totals.blocked,
              closed: view.totals.closed,
              other: view.totals.other,
              broken: view.totals.broken,
            },
            gates: view.gates,
            ready: view.ready,
            criticalPath: view.criticalPath,
            collisions: view.collisions.map((item) => ({ a: item.a, b: item.b })),
            otherIssues: view.otherIssues.map((item) => ({
              number: item.number,
              title: item.title,
              state: item.state,
            })),
            orderSource: view.orderSource,
            plan: view.plan === null ? null : {
              status: view.plan.status,
              source: view.plan.source,
              updatedAt: view.plan.updatedAt,
              note: view.plan.note,
              issues: view.plan.issues,
            },
            wps: view.wps.map((row) => ({
              wp: row.wp,
              number: row.number,
              title: row.title,
              state: row.state,
              layer: row.layer,
              order: row.order,
              depends: row.depends,
              blocks: row.blocks,
              openDeps: row.openDeps,
              gatesUnchecked: row.gatesUnchecked,
              externalDeps: row.externalDeps,
              ready: row.ready,
              cycle: row.cycle,
            })),
            blocked: view.wps
              .filter((row) => row.ready !== true && row.state !== 'closed')
              .map((row) => ({ wp: row.wp, number: row.number, order: row.order, reasons: row.reasons })),
          })),
        }
      }, { allowSubagent: true })
    },
    presentCall: () => present('Milestone status', 'read'),
  }))

  ctx.tools.register(defineTool({
    name: 'milestone_sync',
    description: [
      'Refresh the local milestone snapshot from GitHub: the same operation as the board Milestone tab Sync button. It re-reads the milestone, its issues and owner gates, then writes the local cache used by `milestone_status`. GitHub stays the source of truth and is not modified.',
      'Pass `repo` and `number` to sync one linked milestone; omit both when exactly one milestone is linked. Use it after an issue closes, a PR merges, or owner gates change, then call `milestone_status` for the refreshed readiness.',
    ].join(' '),
    parameters: {
      repo: { type: 'string', description: 'Milestone repository owner/name. Provide together with number, or omit both when one milestone is linked.' },
      number: { type: 'integer', description: 'Milestone number. Provide together with repo.' },
    },
    output: output(MILESTONE_SYNC_SCHEMA, (args, value) => [{
      type: 'text',
      text: value.code !== undefined
        ? errorText(value)
        : `Synced ${value.key}: fetchedAt=${value.fetchedAt}, stale=${value.stale}, ready=${value.ready.join(', ') || 'none'}, blocked=${value.blocked}, revision=${value.revision}. Call milestone_status for the full graph.`,
    }]),
    execute(args, exec) {
      return runForCaller(exec, TOOL_ERRORS, async (agent) => {
        const project = service.resolveForAgent(agent)
        const board = await service.board(project)
        const repo = typeof args.repo === 'string' ? args.repo.trim() : ''
        const number = Number.isInteger(args.number) ? args.number : undefined
        if ((repo === '') !== (number === undefined)) {
          throw new BoardError('invalid_input', 'repo and number must be provided together')
        }
        let target
        if (repo !== '' && number !== undefined) {
          target = { repo, number }
        } else {
          if (board.milestones.length === 0) {
            throw new BoardError('invalid_input', 'No milestone is linked for this workspace; link one in the Milestone tab first.')
          }
          if (board.milestones.length > 1) {
            const linked = board.milestones.map((item) => `${item.repo}#${item.number}`).sort().join(', ')
            throw new BoardError('invalid_input', `Multiple milestones are linked (${linked}); pass repo and number.`)
          }
          target = { repo: board.milestones[0].repo, number: board.milestones[0].number }
        }
        const result = await service.milestoneSync(project, target, 'ai')
        const key = `${target.repo}#${target.number}`
        const view = result.milestones.find((item) => item.key === key) ?? result.milestones[0]
        return {
          ok: true,
          key,
          fetchedAt: typeof view?.fetchedAt === 'string' ? view.fetchedAt : '',
          stale: view?.stale === true,
          ready: Array.isArray(view?.ready) ? view.ready : [],
          blocked: typeof view?.totals?.blocked === 'number' ? view.totals.blocked : 0,
          revision: result.revision,
        }
      })
    },
    presentCall: (args) => present('Sync milestone', 'write',
      args.repo === undefined ? 'linked' : `${args.repo}#${args.number}`),
  }))

  ctx.tools.register(defineTool({
    name: 'milestone_plan',
    description: [
      'Set or clear the local execution order for one linked milestone. The order is a complete permutation of that milestone\'s work packages: every WP exactly once, every known dependency before its dependent. The board rejects unknown/duplicate/missing WPs, dependency-order violations and dependency cycles with a readable issue list.',
      'Read `milestone_status` first: its `wps` array carries each WP\'s depends/blocks/ready/gates, which is the graph to analyze. Call this tool once with the resulting order and a short `note`; the UI then displays that order and keeps it across syncs while the WP set and depends remain valid.',
      'This writes only board-local planning state (`board.json`); GitHub and issue state are untouched. Use `clear: true` to return to the automatic dependency order. Omit repo/number when exactly one milestone is linked.',
    ].join(' '),
    parameters: {
      repo: { type: 'string', description: 'Milestone repository owner/name. Omit when one milestone is linked.' },
      number: { type: 'integer', description: 'Milestone number. Omit when one milestone is linked.' },
      order: { type: 'array', items: { type: 'string' }, description: 'Complete WP order: every work package exactly once, respecting depends.' },
      note: { type: 'string', description: 'Short rationale shown in the board next to the plan.' },
      clear: { type: 'boolean', description: 'Remove the stored plan and return to the automatic order.' },
    },
    output: output(MILESTONE_PLAN_SCHEMA, (args, value) => [{
      type: 'text',
      text: value.code !== undefined
        ? errorText(value)
        : `${value.cleared ? 'Cleared' : 'Applied'} execution plan for ${value.key}: ${value.order.length} WPs, orderSource=${value.orderSource}, revision=${value.revision}${value.note ? `; note=${value.note}` : ''}`,
    }]),
    execute(args, exec) {
      return runForCaller(exec, TOOL_ERRORS, async (agent) => {
        const project = service.resolveForAgent(agent)
        const result = await service.milestonePlan(project, {
          repo: args.repo,
          number: args.number,
          order: args.order,
          note: args.note,
          clear: args.clear === true,
        }, 'ai')
        return {
          ok: true,
          key: result.key,
          cleared: result.cleared === true,
          orderSource: result.orderSource,
          order: result.plan?.order ?? [],
          revision: result.revision,
          note: result.plan?.note ?? '',
        }
      })
    },
    presentCall: (args) => present(args.clear === true ? 'Clear milestone plan' : 'Set milestone plan', 'write',
      args.repo === undefined ? undefined : `${args.repo}#${args.number}`),
  }))

}
