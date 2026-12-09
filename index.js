/**
 * Host half of the task-board bundle: file store, service, agent tools,
 * shared guidance, and the exact `/api/task-board/*` routes.
 */

import { BoardStore } from './src/host/store.js'
import { TaskBoardService } from './src/host/service.js'
import { registerTools } from './src/host/tools.js'
import { registerApi } from './src/host/api.js'

export const name = 'dsh-mytask-board'

/** Required registries; the board's data services resolve lazily. */
export const inject = ['tools', 'systemPrompt']

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{dataDirectory?: string, generateIndex?: boolean, promptSection?: boolean, turnTail?: boolean}} config
 */
export function apply(ctx, config = {}) {
  const resolved = {
    dataDirectory: typeof config.dataDirectory === 'string' && config.dataDirectory.length > 0 ? config.dataDirectory : '.dsh/tasks',
    generateIndex: config.generateIndex === true,
    promptSection: config.promptSection !== false,
    turnTail: config.turnTail !== false,
    worktreeRoot: typeof config.worktreeRoot === 'string' && config.worktreeRoot.length > 0 ? config.worktreeRoot : '.dsh/worktrees',
  }
  const store = new BoardStore({ dataDirectory: resolved.dataDirectory })
  const service = new TaskBoardService({ store, ctx, config: { worktreeRoot: resolved.worktreeRoot } })
  registerTools(ctx, service, resolved)
  registerApi(ctx, service)

  // A task or milestone Session joins its Workspace only once it actually
  // starts a turn. Until then it stays out of the Workspace registry, because
  // the DSH "New Session" action reuses any blank Session attached there.
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/start') return
    void service.onTurnStart(session)
  })
  ctx.inject(['workspaceRegistry', 'sessionQuery'], () => {
    void service.repairReservedSessions()
  })
}
