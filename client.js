/**
 * Client half: Tasks main panel, sidebar entry, conversation task chip, and
 * the post-turn retention row. Plain JS + React from the browser module table.
 */
window.__ModuleLoader__.load({
  id: 'dsh-mytask-board',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useState } = React

    const API = '/api/task-board'
    const STATUSES = ['todo', 'in_progress', 'blocked', 'review', 'done']
    const ACTIVE = new Set(['todo', 'in_progress', 'blocked', 'review'])
    const BACKGROUND_TEMPLATE = '# 背景\n\n## 问题\n\n## 目标\n\n## 约束\n\n## 相关引用\n'
    const PLAN_TEMPLATE = '# 方案\n\n## 已产出的思路\n\n## 选定方案\n\n## 备选与取舍\n\n## 交互逻辑\n\n## 关键决策\n\n## 未决问题\n'

    const STATUS_COLOR = {
      todo: 'var(--dsw-alias-state-idle-primary)',
      in_progress: 'var(--dsw-alias-brand-primary)',
      blocked: 'var(--dsw-alias-state-error-primary)',
      review: 'var(--dsw-alias-state-warn-primary)',
      done: 'var(--dsw-alias-state-success-primary)',
      abandoned: 'var(--dsw-alias-label-secondary)',
    }

    const DICT = {
      en: {
        panel: 'Tasks', title: 'Task board', refresh: 'Refresh', newTask: 'New task', search: 'Search tasks', tags: 'Tags', sort: 'Sort', sortManual: 'Manual', sortUpdated: 'Updated', sortCreated: 'Created', sortPriority: 'Priority', clear: 'Clear', createOnly: 'Create', createAndStart: 'Create and open', independentSession: 'Dedicated session', boardTab: 'Board', mapTab: 'Capability map', mapTitle: 'Project capability map', mapEmptyTitle: 'Link a project capability map', mapEmptyHint: 'Optional. Link an HTML file inside this project, for example docs/architecture/parity/capability-map.html. The file is shown sandboxed and cannot access board data.', mapPathLabel: 'HTML path', mapPathPlaceholder: 'docs/architecture/parity/capability-map.html', mapLink: 'Link', mapChange: 'Change', mapUnlink: 'Unlink', mapReload: 'Reload', mapOpenNew: 'Open in new tab', mapUnavailable: 'The linked capability map is unavailable.', mapPathRequired: 'Enter an HTML path.', mapLinkHint: 'Relative to the project root; .html/.htm only; max 5 MiB.', mapSandbox: 'Sandboxed preview', titleLabel: 'Title', descriptionLabel: 'Description', tagsLabel: 'Tags (comma separated)', priorityLabel: 'Priority', backgroundLabel: 'Background draft', planLabel: 'Plan draft', cancel: 'Cancel', empty: 'No tasks yet. Ask the agent in a conversation to list something as a task.',
        loading: 'Loading tasks…', error: 'Could not load the task board.', retry: 'Retry', all: 'All', stale: 'Stale', review: 'Review',
        noWorkspace: 'Open a workspace to use the task board.', workspace: 'Workspace', openSession: 'Open session', newSession: 'New session',
        noSession: 'No session', sessionUnavailable: 'Session unavailable', source: 'Source', boardSource: 'Created in the board',
        docs: 'Documents', overview: 'Overview', progress: 'Progress', background: 'Background', plan: 'Plan',
        capture: 'Capture', captureIncomplete: 'Draft incomplete', captureReady: 'Draft ready', noDocs: 'No documents',
        start: 'Start', submitReview: 'Submit for review', approve: 'Approve', reject: 'Send back', block: 'Mark blocked',
        openTask: 'Open task', statusUpdated: 'Status updated', taskChanged: 'The task changed elsewhere; refreshed — try again.',
        unblock: 'Unblock', done: 'Done', reopen: 'Reopen', abandon: 'Abandon', restore: 'Restore', addProgress: 'Add progress',
        save: 'Save', saved: 'Saved', saving: 'Saving…', saveFailed: 'Save failed', reload: 'Reload', close: 'Close',
        unbind: 'Unlink session', bindFailed: 'Could not create the session.', actionFailed: 'Action failed.',
        statusTodo: 'To do', statusInProgress: 'In progress', statusBlocked: 'Blocked', statusReview: 'Review', statusDone: 'Done', statusAbandoned: 'Abandoned',
        blockedReason: 'Why is this blocked?', rejectReason: 'Why are you sending it back?', notLinked: 'No session linked',
        createdByAi: 'AI', createdByUser: 'User', staleHint: 'Not updated in 7 days', docMissing: 'Not created yet', append: 'Append',
        conflict: 'This document changed elsewhere. Reload before saving.', readOnly: 'This deployment cannot reach the task board API.',
        milestoneTab: 'Milestone', milestoneEmpty: 'No milestone linked', milestoneEmptyHint: 'Enter owner/repo and a milestone number, then Sync. Issues stay on GitHub; this board only caches a snapshot.',
        milestoneRepo: 'Repository (owner/name)', milestoneNumber: 'Milestone number', milestoneSync: 'Sync', milestoneClear: 'Unlink', milestoneSynced: 'Milestone snapshot refreshed.',
        milestoneFetched: 'Fetched', milestoneStale: 'stale', milestoneWps: 'work packages', milestoneReady: 'ready', milestoneBlocked: 'blocked', milestoneClosed: 'done',
        milestoneBroken: 'unparsable contracts', milestoneGates: 'Owner gates', milestoneBranch: 'Design branch', milestoneCritical: 'Critical path', milestoneCollisions: 'Write conflicts',
        milestoneOtherIssues: 'Other issues (non-WP)', milestoneOtherCount: 'other issues', milestoneOtherHint: 'No wp: contract; not counted as work packages and excluded from dependencies, readiness and completion.', milestoneIssueOpen: 'open', milestoneIssueClosed: 'closed', milestoneAllDoneHidden: 'All {n} work packages are closed and hidden by the Show done toggle.',
        milestoneAdd: 'Link milestone', milestoneSearch: 'Search work packages', milestoneEmptyFilter: 'Nothing matches this filter.', milestoneBrief: 'Work brief', milestoneWorktreeLabel: 'Worktree', milestoneSessionLabel: 'Session', milestoneWorktreeNone: 'not created', milestoneSessionNone: 'not bound', milestoneSessionBound: 'bound', milestoneWillCreate: 'Will create', milestoneBranchOf: 'branch', milestoneWorktreeFailed: 'Worktree failed', milestoneStart: 'Start', milestoneContinue: 'Continue', milestonePreparing: 'Preparing…', milestoneNeedsResync: 'This snapshot predates design-branch derivation — sync again before starting.', worktreeDir: 'Worktree directory', milestoneSessionOpened: 'Session opened', milestoneSessionReused: 'reused', milestoneMore: 'More', milestoneLess: 'Less', milestoneMenuSession: 'Session only', milestoneMenuClaim: 'Worktree only', milestoneMenuBrief: 'Copy brief', milestoneMenuCommands: 'Copy commands', milestoneStartSession: 'Start session', milestoneViewSession: 'View session', milestoneCreateWorktree: 'Create worktree', milestoneWorktreeCreated: 'Worktree created:', milestoneWorktreeExists: 'Worktree already there:', milestoneOpenSession: 'Open session', milestoneRefAuto: 'base derived from each issue', milestoneCp1Unavailable: 'ref unreachable', milestoneMergeDesign: 'Merge design branch', milestoneCheckDesign: 'Check design', milestoneDesignBase: 'Base', milestoneCheckedAt: 'checked', milestoneCp1Ok: 'design ok', milestoneCp1Absent: 'design not in base', milestoneCp1Drift: 'design changed', milestoneCp1Unpinned: 'no review anchor', milestoneCp1AnchorMissing: 'anchor unreachable', milestoneClaim: 'Start commands', milestoneHideCommands: 'Hide commands', milestoneWorktreeOption: 'Use an isolated worktree', milestoneCopy: 'Copy', milestoneCopied: 'Copied', milestonePlanTitle: 'Execution plan', milestonePlanStored: 'Saved plan', milestoneAutoTitle: 'Automatic dependency order', milestonePlanAi: 'AI', milestonePlanHuman: 'Manual', milestonePlanNone: 'No plan yet; showing the automatic dependency order.', milestonePlanInvalid: 'Plan is no longer valid; showing the automatic order', milestonePlanStale: 'Plan needs updating', milestoneEditOrder: 'Edit order', milestoneRestoreAuto: 'Use automatic order', milestoneFillAuto: 'Fill with automatic order', milestoneSavePlan: 'Save order', milestonePlanSaved: 'Execution plan saved.', milestonePlanCleared: 'Automatic order restored.', milestonePlanSaveFailed: 'Could not save the order.', milestonePlanEmpty: 'The order is empty.', milestonePlanUnknown: 'Unknown WP', milestonePlanDuplicate: 'Duplicate WP', milestonePlanMissing: 'Missing WP', milestonePlanViolation: 'Dependency order violation', milestonePlanNote: 'Why this order (optional)', milestonePlanHint: 'One WP per line, in execution order. The board rejects unknown/duplicate/missing WPs and dependency violations.', milestoneDepends: 'Depends', milestoneUnlocks: 'Unlocks', milestoneNoDepends: 'none', milestoneNoUnlocks: 'none', milestoneExternal: 'external', milestoneCycle: 'dependency cycle', milestoneNow: 'Start here', milestoneNoReady: 'Nothing ready', milestonePlanView: 'Plan', milestoneAutoView: 'Auto order', milestoneEpicView: 'By Epic', milestoneDepBlocked: 'dependency-blocked', milestoneGateBlocked: 'gate-blocked', milestoneStaleHint: 'The cache is stale; sync before relying on gates.', milestoneGateHint: 'If the gates are already checked on GitHub, sync the cache first.', milestonePlanOrderLabel: 'Order', milestoneShowDone: 'Show done', 'milestoneReclaim': 'Reclaim worktree…', milestoneReclaimPath: 'Path', milestoneReclaimMerged: 'Merged into {base}', milestoneReclaimUnmerged: '{n} unmerged commit(s)', milestoneReclaimSessions: 'Moves {moved} session(s), clears {blank} blank one(s)', milestoneReclaimIgnored: 'Removes {n} ignored file(s)', milestoneReclaimForce: 'Reclaim anyway (branch and commits kept)', milestoneReclaimBranch: 'Delete branch {branch} after reclaim', milestoneReclaimConfirm: 'Reclaim', milestoneReclaimDone: 'Worktree reclaimed', milestoneReclaimBlocked: 'Cannot reclaim', 'milestoneClean': 'Clean contents', milestoneCleanHint: 'Deletes ignored files such as node_modules; the checkout, the branch and every Session stay.', milestoneDrop: 'Delete worktree directory', milestoneDropWarn: 'No Session is migrated: their working directory will point at a path that no longer exists.', milestoneStorageDone: 'Done', milestoneStorageIgnored: 'Will delete {n} ignored file(s)', 'milestoneBatchSelected': 'Selected {n}', milestoneBatchClean: 'Batch clean', milestoneBatchDrop: 'Batch drop', milestoneBatchConfirm: 'Clean {n} item(s)', milestoneBatchConfirmDrop: 'Drop {n} item(s)', milestoneBatchAck: 'I understand these Sessions will lose their working directory', milestoneBatchTitle: 'Batch', milestoneBatchDone: 'Batch finished', milestoneBatchSessions: 'Sessions at risk: {n}', milestoneBatchClear: 'Clear', milestoneBatchLimit: 'At most 50 items', milestoneBatchEligible: 'eligible {n}', 'milestoneBatchReclaim': 'Batch reclaim', milestoneBatchConfirmReclaim: 'Reclaim {n} item(s)', milestoneBatchReclaimWarn: 'Moves the Sessions out first, then removes the worktree; the binding and the branch stay.', 'milestoneBytesWillFree': 'About {size} to free', milestoneBytesFreed: 'Freed {size}', milestoneNoClause: 'contract missing', milestonePrCreate: 'Create PR…', milestonePrView: 'View PR', milestonePrLabel: 'PR', milestonePrNone: 'not recorded', milestonePrTitle: 'Create pull request', milestonePrChecking: 'Checking the pull request plan…', milestonePrBlocked: 'Cannot create a PR yet', milestonePrBase: 'Base branch', milestonePrRefreshBase: 'Refresh base', milestonePrDraft: 'Create as a draft PR', milestonePrTitleLabel: 'PR title', milestonePrBodyLabel: 'PR body', milestonePrWarnings: 'Warnings — confirm each one', milestonePrSubmitPushDraft: 'Push and create draft PR', milestonePrSubmitDraft: 'Create draft PR', milestonePrSubmitPush: 'Push and create PR', milestonePrSubmit: 'Create PR', milestonePrSubmitting: 'Creating PR…', milestonePrConflict: 'The work package changed since the plan; checked again.', milestonePrCreated: 'PR #{number} created', milestonePrOpen: 'Open PR', milestonePrMeta: '{branch} → {base} · {commits} commit(s) · {files} file(s)', milestonePrPushNeeded: 'The branch will be pushed to origin.', milestonePrRetry: 'Check again', milestonePrSection: 'Work package', milestonePrCommits: 'Commits', milestonePrFiles: 'Changed files',
      },
      zh: {
        panel: '任务', title: '任务看板', refresh: '刷新', newTask: '新建任务', search: '搜索任务', tags: '标签', sort: '排序', sortManual: '手动', sortUpdated: '更新', sortCreated: '创建', sortPriority: '优先级', clear: '清除', createOnly: '创建', createAndStart: '创建并打开', independentSession: '独立会话', boardTab: '看板', mapTab: '项目能力地图', mapTitle: '项目能力地图', mapEmptyTitle: '关联项目能力地图', mapEmptyHint: '可选。关联项目内的一个 HTML 文件，例如 docs/architecture/parity/capability-map.html。文件在沙箱中展示，不能访问看板数据。', mapPathLabel: 'HTML 路径', mapPathPlaceholder: 'docs/architecture/parity/capability-map.html', mapLink: '关联', mapChange: '更换', mapUnlink: '解除关联', mapReload: '重新加载', mapOpenNew: '新标签页打开', mapUnavailable: '关联的能力地图不可用。', mapPathRequired: '请填写 HTML 路径。', mapLinkHint: '相对项目根目录；仅 .html/.htm；最大 5 MiB。', mapSandbox: '沙箱预览', titleLabel: '标题', descriptionLabel: '描述', tagsLabel: '标签（逗号分隔）', priorityLabel: '优先级', backgroundLabel: '初始背景', planLabel: '初始方案', cancel: '取消', empty: '还没有任务。在对话里让 AI 把要做的事列为任务。',
        loading: '正在加载任务…', error: '无法加载任务看板。', retry: '重试', all: '全部', stale: '停滞', review: '待验收',
        noWorkspace: '打开一个工作区后使用任务看板。', workspace: '工作区', openSession: '打开会话', newSession: '开新会话',
        noSession: '无会话', sessionUnavailable: '会话不可用', source: '来源', boardSource: '看板新建',
        docs: '文档', overview: '概览', progress: '进展', background: '背景', plan: '方案',
        capture: '初稿', captureIncomplete: '初稿待补全', captureReady: '初稿齐全', noDocs: '无文档',
        start: '开始', submitReview: '提交验收', approve: '通过验收', reject: '打回', block: '标记受阻',
        openTask: '打开任务', statusUpdated: '状态已更新', taskChanged: '任务已在别处变更，已刷新，请重试。',
        unblock: '解除受阻', done: '完成', reopen: '重开', abandon: '废弃', restore: '恢复', addProgress: '记进展',
        save: '保存', saved: '已保存', saving: '保存中…', saveFailed: '保存失败', reload: '重新加载', close: '关闭',
        unbind: '解除关联', bindFailed: '无法创建会话。', actionFailed: '操作失败。',
        statusTodo: '待开始', statusInProgress: '进行中', statusBlocked: '受阻', statusReview: '待验收', statusDone: '完成', statusAbandoned: '已废弃',
        blockedReason: '为什么受阻？', rejectReason: '打回原因？', notLinked: '未关联会话',
        createdByAi: 'AI', createdByUser: '用户', staleHint: '超过 7 天未更新', docMissing: '尚未创建', append: '追加',
        conflict: '文档已在别处修改。请重新加载后再保存。', readOnly: '当前部署无法连接任务看板接口。',
        milestoneTab: '里程碑', milestoneEmpty: '尚未关联里程碑', milestoneEmptyHint: '填写 owner/repo 与里程碑编号后点击同步。issue 仍以 GitHub 为准，这里只缓存快照。',
        milestoneRepo: '仓库（owner/name）', milestoneNumber: '里程碑编号', milestoneSync: '同步', milestoneClear: '取消关联', milestoneSynced: '里程碑快照已刷新。',
        milestoneFetched: '抓取于', milestoneStale: '已过期', milestoneWps: '工作包', milestoneReady: '可开工', milestoneBlocked: '阻塞', milestoneClosed: '已完成',
        milestoneBroken: '契约不可解析', milestoneGates: 'Owner gates', milestoneBranch: '设计分支', milestoneCritical: '关键路径', milestoneCollisions: '写集冲突',
        milestoneOtherIssues: '其他 issue（非 WP）', milestoneOtherCount: '其他 issue', milestoneOtherHint: '没有 wp: 合同，不算工作包，不参与依赖、就绪度与完成度。', milestoneIssueOpen: '待处理', milestoneIssueClosed: '已关闭', milestoneAllDoneHidden: '{n} 个工作包均已完成，当前已被“显示已完成”筛选隐藏。',
        milestoneAdd: '关联里程碑', milestoneSearch: '搜索工作包或标题', milestoneEmptyFilter: '当前筛选没有匹配项。', milestoneBrief: '开工简报', milestoneWorktreeLabel: '工作区', milestoneSessionLabel: '会话', milestoneWorktreeNone: '未创建', milestoneSessionNone: '未绑定', milestoneSessionBound: '已绑定', milestoneWillCreate: '将创建', milestoneBranchOf: '分支', milestoneWorktreeFailed: '工作区创建失败', milestoneStart: '开工', milestoneContinue: '继续', milestonePreparing: '准备中…', milestoneNeedsResync: '当前快照早于“设计分支自动派生”，请重新同步后再开工。', worktreeDir: '工作区目录', milestoneSessionOpened: '会话已打开', milestoneSessionReused: '复用已有会话', milestoneMore: '更多', milestoneLess: '收起', milestoneMenuSession: '只开会话', milestoneMenuClaim: '只建工作区', milestoneMenuBrief: '复制开工简报', milestoneMenuCommands: '复制命令', milestoneStartSession: '开工会话', milestoneViewSession: '查看会话', milestoneCreateWorktree: '创建工作区', milestoneWorktreeCreated: '已创建工作区：', milestoneWorktreeExists: '工作区已存在：', milestoneOpenSession: '打开会话', milestoneRefAuto: '基线按 issue 自动派生', milestoneCp1Unavailable: '基线不可达', milestoneMergeDesign: '先合并设计分支', milestoneCheckDesign: '检查设计', milestoneDesignBase: '基线', milestoneCheckedAt: '已检查', milestoneCp1Ok: '设计正常', milestoneCp1Absent: '设计未落地', milestoneCp1Drift: '设计已变更', milestoneCp1Unpinned: '无评审锚点', milestoneCp1AnchorMissing: '锚点不可达', milestoneClaim: '准备开工', milestoneHideCommands: '收起命令', milestoneWorktreeOption: '使用独立 worktree', milestoneCopy: '复制', milestoneCopied: '已复制', milestonePlanTitle: '执行计划', milestonePlanStored: '已保存计划', milestoneAutoTitle: '按依赖自动排序', milestonePlanAi: 'AI', milestonePlanHuman: '手动', milestonePlanNone: '还没有执行计划，当前按依赖自动排序。', milestonePlanInvalid: '计划已失效，当前按依赖自动排序', milestonePlanStale: '计划需要更新', milestoneEditOrder: '编辑顺序', milestoneRestoreAuto: '恢复自动顺序', milestoneFillAuto: '填入自动顺序', milestoneSavePlan: '保存顺序', milestonePlanSaved: '执行计划已保存。', milestonePlanCleared: '已恢复自动顺序。', milestonePlanSaveFailed: '保存顺序失败。', milestonePlanEmpty: '顺序为空。', milestonePlanUnknown: '未知 WP', milestonePlanDuplicate: '重复的 WP', milestonePlanMissing: '缺少 WP', milestonePlanViolation: '依赖顺序冲突', milestonePlanNote: '排序理由（可选）', milestonePlanHint: '每行一个 WP，按执行顺序。看板会拒绝未知/重复/缺失的 WP 和依赖顺序冲突。', milestoneDepends: '依赖', milestoneUnlocks: '解锁', milestoneNoDepends: '无', milestoneNoUnlocks: '无', milestoneExternal: '外部', milestoneCycle: '依赖成环', milestoneNow: '现在可开工', milestoneNoReady: '暂无可开工', milestonePlanView: '执行计划', milestoneAutoView: '按依赖自动', milestoneEpicView: '按 Epic', milestoneDepBlocked: '有依赖未完成', milestoneGateBlocked: '有门禁未勾选', milestoneStaleHint: '缓存已过期；先同步再判断门禁。', milestoneGateHint: '如果 GitHub 上已勾选门禁，先同步缓存。', milestonePlanOrderLabel: '顺序', milestoneShowDone: '显示已完成', 'milestoneReclaim': '回收工作区…', milestoneReclaimPath: '路径', milestoneReclaimMerged: '已并入 {base}', milestoneReclaimUnmerged: '还有 {n} 个未合并提交', milestoneReclaimSessions: '将迁移 {moved} 个会话、清理 {blank} 个空白会话', milestoneReclaimIgnored: '将删除 {n} 个忽略文件', milestoneReclaimForce: '仍要回收（分支与提交保留）', milestoneReclaimBranch: '回收后删除分支 {branch}', milestoneReclaimConfirm: '确认回收', milestoneReclaimDone: '工作区已回收', milestoneReclaimBlocked: '无法回收', 'milestoneClean': '清理目录内容', milestoneCleanHint: '删除 node_modules 等忽略文件；工作树、分支与会话都保留。', milestoneDrop: '彻底删除工作目录', milestoneDropWarn: '不迁移任何会话：相关会话的工作目录将指向一个不存在的路径。', milestoneStorageDone: '已处理', milestoneStorageIgnored: '将删除 {n} 个忽略文件', 'milestoneBatchSelected': '已选 {n}', milestoneBatchClean: '批量清理', milestoneBatchDrop: '批量删除', milestoneBatchConfirm: '确认清理 {n} 项', milestoneBatchConfirmDrop: '确认删除 {n} 项', milestoneBatchAck: '我确认这些会话将失去工作目录', milestoneBatchTitle: '批量', milestoneBatchDone: '批量处理完成', milestoneBatchSessions: '受影响会话：{n}', milestoneBatchClear: '清空', milestoneBatchLimit: '最多 50 项', milestoneBatchEligible: '可执行 {n}', 'milestoneBatchReclaim': '批量回收', milestoneBatchConfirmReclaim: '确认回收 {n} 项', milestoneBatchReclaimWarn: '会先把会话迁移到工作区根，再删除工作目录；绑定与分支保留。', 'milestoneBytesWillFree': '预计释放 {size}', milestoneBytesFreed: '释放 {size}', milestoneNoClause: '契约缺失', milestonePrCreate: '创建 PR…', milestonePrView: '查看 PR', milestonePrLabel: 'PR', milestonePrNone: '未记录', milestonePrTitle: '创建 PR', milestonePrChecking: '正在检查 PR 计划…', milestonePrBlocked: '还不能创建 PR', milestonePrBase: '目标分支', milestonePrRefreshBase: '刷新基线', milestonePrDraft: '创建为草稿 PR', milestonePrTitleLabel: 'PR 标题', milestonePrBodyLabel: 'PR 正文', milestonePrWarnings: '警告 — 请逐项确认', milestonePrSubmitPushDraft: '推送并创建草稿 PR', milestonePrSubmitDraft: '创建草稿 PR', milestonePrSubmitPush: '推送并创建 PR', milestonePrSubmit: '创建 PR', milestonePrSubmitting: '正在创建 PR…', milestonePrConflict: '工作包在计划后发生了变化，已重新检查。', milestonePrCreated: 'PR #{number} 已创建', milestonePrOpen: '打开 PR', milestonePrMeta: '{branch} → {base} · {commits} 个提交 · {files} 个文件', milestonePrPushNeeded: '将把分支推送到 origin。', milestonePrRetry: '重新检查', milestonePrSection: '工作包', milestonePrCommits: '提交', milestonePrFiles: '改动文件',
      },
    }

    const navigation = { pending: null, pendingWorkspace: null, listeners: new Set() }
    const WORKSPACE_KEY = 'dsh.task-board.workspaceId'

    function readStoredWorkspace() {
      try { return window.localStorage.getItem(WORKSPACE_KEY) } catch { return null }
    }

    function rememberWorkspace(id) {
      try {
        if (typeof id === 'string' && id.length > 0) window.localStorage.setItem(WORKSPACE_KEY, id)
      } catch {
        // Persistence is a convenience; a blocked localStorage must not break the panel.
      }
    }

    const VIEW_KEY = 'dsh.task-board.view'
    const VIEWS = ['board', 'map', 'milestone']

    function readStoredView() {
      try {
        const stored = window.localStorage.getItem(VIEW_KEY)
        return VIEWS.includes(stored) ? stored : 'board'
      } catch {
        return 'board'
      }
    }

    function rememberView(view) {
      try {
        if (VIEWS.includes(view)) window.localStorage.setItem(VIEW_KEY, view)
      } catch {
        // Persistence is a convenience; a blocked localStorage must not break the tab bar.
      }
    }

    const MILESTONE_MODE_KEY = 'dsh.task-board.milestone-order'
    const MILESTONE_MODES = ['plan', 'auto', 'epic']

    function readStoredMilestoneMode() {
      try {
        const stored = window.localStorage.getItem(MILESTONE_MODE_KEY)
        return MILESTONE_MODES.includes(stored) ? stored : null
      } catch {
        return null
      }
    }

    function rememberMilestoneMode(mode) {
      try {
        if (MILESTONE_MODES.includes(mode)) window.localStorage.setItem(MILESTONE_MODE_KEY, mode)
      } catch {
        // Same contract as the tab memory: storage is optional.
      }
    }

    function selectWorkspace(id, setWorkspaceId, setSelectedId) {
      setWorkspaceId(id)
      rememberWorkspace(id)
      setSelectedId(null)
    }

    function requestOpenTask(ctx, id, workspaceId) {
      navigation.pending = id
      if (workspaceId) navigation.pendingWorkspace = workspaceId
      const layout = ctx.get('layout')
      layout?.selectPanel?.('tasks')
      for (const fn of navigation.listeners) fn(id, workspaceId)
    }

    const BRIEF_STATUS = {
      todo: '待开始', in_progress: '进行中', blocked: '受阻', review: '待验收', done: '完成', abandoned: '已废弃',
    }
    const BRIEF_DOC_SPECS = [
      { kind: 'background', label: '背景', headings: ['问题', '目标', '约束', '相关引用'] },
      { kind: 'plan', label: '方案', headings: ['已产出的思路', '选定方案', '备选与取舍', '交互逻辑', '关键决策', '未决问题'] },
    ]
    const BRIEF_SECTION_LIMIT = 700

    function briefClip(value, limit) {
      const text = String(value ?? '').trim()
      if (text.length <= limit) return text
      return `${text.slice(0, limit).trimEnd()}\n…（已截断，完整内容见任务文档）`
    }

    function parseTaskDocSections(markdown) {
      const sections = new Map()
      let heading = null
      for (const line of String(markdown ?? '').split(/\r?\n/)) {
        const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line)
        if (match) {
          heading = match[2].trim()
          if (!sections.has(heading)) sections.set(heading, [])
          continue
        }
        if (heading !== null) sections.get(heading).push(line)
      }
      const result = {}
      for (const [name, lines] of sections) result[name] = lines.join('\n').trim()
      return result
    }

    function taskDocPaths(task, docs = {}) {
      const kinds = new Set((Array.isArray(task.docs) ? task.docs : []).map((ref) => ref.kind))
      for (const kind of ['background', 'plan']) {
        if (typeof docs[kind] === 'string' && docs[kind].trim().length > 0) kinds.add(kind)
      }
      return ['background', 'plan'].filter((kind) => kinds.has(kind))
        .map((kind) => `- ${kind === 'background' ? '背景' : '方案'}：.dsh/tasks/docs/${task.id}/${kind}.md`)
    }

    function buildTaskBrief(task, docs = {}) {
      const lines = ['# 任务简报', '', `任务：${task.id} · ${task.title}`]
      const meta = [`状态：${BRIEF_STATUS[task.status] ?? task.status}`]
      if (task.priority) meta.push(`优先级：${task.priority}`)
      if (Array.isArray(task.tags) && task.tags.length > 0) meta.push(`标签：${task.tags.join('、')}`)
      if (task.originKind === 'session') meta.push('来源：对话')
      else if (task.originKind === 'board') meta.push('来源：看板')
      lines.push(meta.join(' · '))
      if (typeof task.description === 'string' && task.description.trim().length > 0) {
        lines.push('', `描述：${briefClip(task.description, 600)}`)
      }
      if (task.status === 'review') {
        lines.push('', '注意：任务处于待验收；继续修改前先说明原因，不要自行 done。')
      } else if (task.status === 'blocked') {
        lines.push('', '注意：任务处于受阻；先确认阻塞原因是否已解除。')
      }
      const paths = taskDocPaths(task, docs)
      if (paths.length > 0) {
        lines.push('', '完整任务文档（相对工作区根目录）：', ...paths)
      }
      const missing = []
      let hasSection = false
      for (const spec of BRIEF_DOC_SPECS) {
        const content = docs[spec.kind]
        if (typeof content !== 'string' || content.trim().length === 0) {
          missing.push(`${spec.label}：整份未写`)
          continue
        }
        const sections = parseTaskDocSections(content)
        const rendered = []
        for (const heading of spec.headings) {
          const text = sections[heading]
          if (typeof text === 'string' && text.trim().length > 0) {
            rendered.push(`### ${heading}`, briefClip(text, BRIEF_SECTION_LIMIT))
          } else {
            missing.push(`${spec.label}：${heading}`)
          }
        }
        if (rendered.length > 0) {
          hasSection = true
          lines.push('', `## ${spec.label}`, ...rendered)
        } else {
          hasSection = true
          lines.push('', `## ${spec.label}（原文摘录）`, briefClip(content, BRIEF_SECTION_LIMIT * 2))
        }
      }
      if (!hasSection) {
        lines.push('', '## 文档状态')
        lines.push('任务尚未写背景/方案文档。不要臆造目标或约束；先根据标题和描述复述目标，信息不足时先向用户确认。需要时用 task_doc 补 background/plan。')
      }
      if (hasSection && missing.length > 0) {
        lines.push('', '## 待补（信息性，不阻塞开始；缺失处不要臆造）')
        for (const item of missing.slice(0, 10)) lines.push(`- ${item}`)
      }
      lines.push('', '## 执行要求')
      lines.push('1. 先读上面的任务资料（需要时读完整文档），用 2–3 句话复述目标、约束和未决问题。')
      lines.push('2. 给出 3–6 步的下一步计划，再开始执行；不要扩大范围。')
      lines.push('3. 需要用户决策或缺失信息时先问，不要自行假设。')
      const completion = task.status === 'review'
        ? '继续修改完成后重新提交 review，不要自行 done，done 由用户验收。'
        : task.status === 'blocked'
          ? '解除阻塞后按正常流程继续；完成后推进到 review，不要自行 done，done 由用户验收。'
          : '完成后用 task_update 推进到 review，不要自行 done，done 由用户验收。'
      lines.push(`4. 执行中把关键进展用 task_doc 追加到 progress.md；${completion}`)
      return lines.join('\n')
    }

    async function fetchTaskDocs(workspaceId, task) {
      if (!workspaceId) return {}
      const refs = Array.isArray(task.docs) ? task.docs : null
      const kinds = refs === null
        ? ['background', 'plan']
        : refs.map((ref) => ref.kind).filter((kind) => kind === 'background' || kind === 'plan')
      if (kinds.length === 0) return {}
      const unique = [...new Set(kinds)]
      const entries = await Promise.all(unique.map(async (kind) => {
        try {
          const doc = await apiGet('/doc', { workspaceId, taskId: task.id, kind })
          return [kind, typeof doc.content === 'string' ? doc.content : null]
        } catch {
          return [kind, null]
        }
      }))
      return Object.fromEntries(entries)
    }

    async function openSessionWithBrief(ctx, task, workspaceId) {
      const sessionId = task?.session?.id
      if (!sessionId) return false
      // A task Session is provisioned outside Workspace membership so DSH's New
      // Session cannot reuse it while it sits blank. It must be a member before
      // it is opened: a blank Session that belongs to no Workspace renders an
      // inert composer, and the first turn that would attach it never starts.
      if (typeof workspaceId === 'string' && workspaceId !== '' && typeof task?.id === 'string') {
        try {
          await apiAction(workspaceId, 'session.attach', { id: task.id })
        } catch { /* opening matters more than the attach reply */ }
      }
      const ui = ctx.get('uiWorkspace')
      const sessions = ctx.get('sessions')
      const conversation = ctx.get('conversation')
      if (sessions?.using && conversation?.input?.requestDraftInitialization) {
        try {
          await sessions.using(sessionId, { source: 'taskBoard' }, async (ref) => {
            const blank = ref.binding.session.getSnapshot?.().blank
            const briefable = task.status !== 'done' && task.status !== 'abandoned'
            if (blank !== false && briefable) {
              const docs = await fetchTaskDocs(workspaceId, task)
              conversation.input.requestDraftInitialization(ref.binding, {
                prompt: buildTaskBrief(task, docs),
                whenDraftExists: 'keep',
              })
            }
            ui?.openSession?.(sessionId)
          })
          return true
        } catch {
          // Fall through to a plain open; a brief is a convenience, not a requirement.
        }
      }
      ui?.openSession?.(sessionId)
      return true
    }

    class ApiError extends Error {
      constructor(error) {
        super(error?.message ?? 'Task board request failed')
        this.code = error?.code ?? 'INTERNAL'
        this.details = error?.details
      }
    }

    async function apiGet(path, params = {}) {
      const url = new URL(API + path, window.location.origin)
      for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
      const response = await fetch(url, { credentials: 'same-origin', headers: { accept: 'application/json' } })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.ok !== true) throw new ApiError(body?.error ?? { code: 'INTERNAL', message: `HTTP ${response.status}` })
      return body
    }

    async function apiAction(workspaceId, action, payload, expectedRevision) {
      const response = await fetch(API + '/action', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ workspaceId, action, payload, ...(expectedRevision === undefined ? {} : { expectedRevision }) }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.ok !== true) throw new ApiError(body?.error ?? { code: 'INTERNAL', message: `HTTP ${response.status}` })
      return body
    }

    function statusText(t, status) {
      return t(`status${status.replace(/(^|_)([a-z])/g, (_, __, c) => c.toUpperCase())}`)
    }

    function captureText(t, capture) {
      if (!capture || capture.written.length === 0) return t('noDocs')
      const b = capture.sections.background
      const p = capture.sections.plan
      const prefix = capture.mvc ? t('captureReady') : t('captureIncomplete')
      return `${prefix} · ${t('background')} ${b.filled}/${b.total} · ${t('plan')} ${p.filled}/${p.total}`
    }

    function tagHue(tag) {
      let hash = 0
      for (let i = 0; i < tag.length; i += 1) hash = (hash * 31 + tag.charCodeAt(i)) >>> 0
      return hash % 360
    }

    function Tag({ label }) {
      return h('span', {
        style: {
          display: 'inline-block', padding: '1px 6px', borderRadius: '9999px', fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)', lineHeight: '18px',
          color: 'var(--dsw-alias-label-primary)',
          background: `color-mix(in oklab, hsl(${tagHue(label)} 60% 50%) 14%, var(--dsw-alias-bg-layer-1))`,
          border: '1px solid var(--dsw-alias-border-l1)',
          whiteSpace: 'nowrap',
        },
      }, label)
    }

    function Icon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true, style: { display: 'block' } },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M9 4v16M15 4v16', stroke: 'currentColor', strokeWidth: 1.3, opacity: 0.6 }))
    }

    function SessionChip({ ctx, t, task }) {
      if (!task.session) return h('span', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' } }, t('noSession'))
      return h('button', {
        type: 'button',
        title: task.session.title ?? task.session.id,
        onClick: (event) => { event.stopPropagation(); ctx.get('uiWorkspace')?.openSession?.(task.session.id) },
        style: {
          display: 'inline-flex', alignItems: 'center', gap: '4px', maxWidth: '160px', overflow: 'hidden',
          padding: '0', border: 'none', background: 'transparent', color: 'var(--dsw-alias-label-secondary)',
          fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', cursor: 'pointer', whiteSpace: 'nowrap',
        },
      }, h('span', { style: { width: '6px', height: '6px', borderRadius: '50%', background: 'var(--dsw-alias-state-success-primary)', flex: 'none' } }), task.session.title ?? task.session.id)
    }

    function Card({ ctx, t, task, selected, onClick }) {
      const docCount = task.docs?.length ?? 0
      const capture = task.capture
      return h('div', {
        role: 'button',
        tabIndex: 0,
        onClick,
        onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick() } },
        style: {
          padding: '10px 12px', marginBottom: '8px', borderRadius: '8px', cursor: 'pointer',
          background: selected ? 'var(--dsw-alias-bg-layer-2)' : 'var(--dsw-alias-bg-layer-1)',
          border: `1px solid ${selected ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)'}`,
          boxShadow: selected ? '0 0 0 1px var(--dsw-alias-brand-primary)' : 'none',
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' } },
        h('span', { style: { fontSize: 'var(--dsh-code-font-size, 11px)', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary)', fontFamily: 'var(--dsh-code-font-family, monospace)' } }, task.id),
        task.priority ? h('span', { style: { fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)', color: 'var(--dsw-alias-state-warn-primary)' } }, task.priority) : null),
      h('div', { style: { fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '22px', fontWeight: 500, color: 'var(--dsw-alias-label-primary)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, task.title),
      (task.tags?.length ?? 0) > 0 ? h('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '6px' } }, task.tags.slice(0, 2).map((tag) => h(Tag, { key: tag, label: tag })), task.tags.length > 2 ? h('span', { style: { fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)', color: 'var(--dsw-alias-label-tertiary)' } }, `+${task.tags.length - 2}`) : null) : null,
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px', flexWrap: 'wrap' } },
        h(SessionChip, { ctx, t, task }),
        h('span', { style: { fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)', color: capture?.mvc ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-state-warn-primary)' } }, captureText(t, capture)),
        docCount > 0 ? h('span', { style: { fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)', color: 'var(--dsw-alias-label-tertiary)' } }, `· ${docCount} ${t('docs')}`) : null))
    }

    function ActionButton({ children, onClick, disabled, primary, danger }) {
      return h('button', {
        type: 'button', disabled, onClick,
        style: {
          padding: '4px 10px', borderRadius: '6px', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', cursor: disabled ? 'not-allowed' : 'pointer',
          border: `1px solid ${primary ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)'}`,
          background: primary ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-bg-layer-1)',
          color: primary ? 'var(--dsw-alias-label-on-primary, #fff)' : danger ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)',
          opacity: disabled ? 0.55 : 1,
        },
      }, children)
    }

    function CreateDialog({ t, busy, onClose, onCreate }) {
      const [title, setTitle] = useState('')
      const [description, setDescription] = useState('')
      const [tags, setTags] = useState('')
      const [priority, setPriority] = useState('')
      const [background, setBackground] = useState(BACKGROUND_TEMPLATE)
      const [plan, setPlan] = useState(PLAN_TEMPLATE)
      const submit = (start) => {
        if (title.trim().length === 0) return
        onCreate({
          title: title.trim(),
          description: description.trim(),
          tags: tags.split(/[,，\s]+/).map((tag) => tag.trim()).filter((tag) => tag.length > 0),
          priority: priority || undefined,
          background: background.trim().length > 0 ? background : undefined,
          plan: plan.trim().length > 0 ? plan : undefined,
          start,
        })
      }
      const inputStyle = { width: '100%', boxSizing: 'border-box', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '22px' }
      return h('div', { style: { position: 'fixed', inset: 0, zIndex: 1100, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.35)' }, onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() } },
        h('div', { role: 'dialog', 'aria-label': t('newTask'), style: { width: 'min(520px, 100vw)', maxHeight: '100vh', overflow: 'auto', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', padding: '16px 18px', boxSizing: 'border-box', boxShadow: '0 18px 48px rgba(0,0,0,0.28)' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' } },
            h('h2', { style: { margin: 0, fontSize: '16px', lineHeight: '24px', fontWeight: 500, flex: '1' } }, t('newTask')),
            h('button', { type: 'button', onClick: onClose, 'aria-label': t('cancel'), style: { border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', borderRadius: '6px', padding: '2px 8px', cursor: 'pointer' } }, '×')),
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            h('label', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' } }, t('titleLabel'), h('input', { value: title, autoFocus: true, onChange: (event) => setTitle(event.target.value), maxLength: 60, style: { ...inputStyle, marginTop: '3px' } })),
            h('label', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' } }, t('descriptionLabel'), h('textarea', { value: description, onChange: (event) => setDescription(event.target.value), rows: 2, style: { ...inputStyle, marginTop: '3px', resize: 'vertical' } })),
            h('div', { style: { display: 'flex', gap: '8px' } },
              h('label', { style: { flex: '1', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' } }, t('tagsLabel'), h('input', { value: tags, onChange: (event) => setTags(event.target.value), style: { ...inputStyle, marginTop: '3px' } })),
              h('label', { style: { width: '110px', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' } }, t('priorityLabel'), h('select', { value: priority, onChange: (event) => setPriority(event.target.value), style: { ...inputStyle, marginTop: '3px' } }, h('option', { value: '' }, '—'), ['P0', 'P1', 'P2'].map((value) => h('option', { key: value, value }, value))))),
            h('label', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' } }, t('backgroundLabel'), h('textarea', { value: background, onChange: (event) => setBackground(event.target.value), rows: 5, style: { ...inputStyle, marginTop: '3px', resize: 'vertical', fontFamily: 'var(--dsh-code-font-family, monospace)' } })),
            h('label', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' } }, t('planLabel'), h('textarea', { value: plan, onChange: (event) => setPlan(event.target.value), rows: 5, style: { ...inputStyle, marginTop: '3px', resize: 'vertical', fontFamily: 'var(--dsh-code-font-family, monospace)' } }))),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '6px', marginTop: '14px' } },
            h(ActionButton, { onClick: onClose }, t('cancel')),
            h(ActionButton, { disabled: busy || title.trim().length === 0, onClick: () => submit(false) }, t('createOnly')),
            h(ActionButton, { primary: true, disabled: busy || title.trim().length === 0, onClick: () => submit(true) }, t('createAndStart')))))
    }

    function DocEditor({ t, kind, doc, onSave, onReload }) {
      const [value, setValue] = useState(doc?.content ?? '')
      const [dirty, setDirty] = useState(false)
      const [state, setState] = useState('idle')
      const [conflict, setConflict] = useState(false)
      const save = async () => {
        if (!dirty) return
        setState('saving')
        const result = await onSave(kind, value, doc?.hash)
        setState(result.ok ? 'saved' : 'error')
        setConflict(result.code === 'CONFLICT')
        if (result.ok) setDirty(false)
      }
      useEffect(() => {
        if (!dirty) return undefined
        const timer = setTimeout(() => { void save() }, 800)
        return () => clearTimeout(timer)
      }, [value, dirty])
      useEffect(() => {
        if (!dirty) setValue(doc?.content ?? '')
      }, [doc?.content, dirty])
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', minHeight: '200px' } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
          h('span', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' } },
            state === 'saving' ? t('saving') : state === 'saved' ? t('saved') : state === 'error' ? t('saveFailed') : doc ? '' : t('docMissing')),
          h('span', { style: { flex: '1' } }),
          conflict ? h(ActionButton, { onClick: () => { setValue(doc?.content ?? ''); setDirty(false); setState('idle'); setConflict(false); onReload?.() } }, t('reload')) : null,
          h(ActionButton, { onClick: () => { void save() }, disabled: !dirty }, t('save'))),
        conflict ? h('div', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-state-error-primary)' } }, t('conflict')) : null,
        h('textarea', {
          value,
          onChange: (event) => { setValue(event.target.value); setDirty(true); setConflict(false) },
          spellCheck: false,
          style: {
            flex: '1', minHeight: '240px', resize: 'vertical', padding: '10px', borderRadius: '6px',
            border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)',
            color: 'var(--dsw-alias-label-primary)', fontFamily: 'var(--dsh-code-font-family, monospace)',
            fontSize: 'var(--dsh-code-font-size, 11px)', lineHeight: 'calc(19px + var(--dsh-code-font-delta, 0px))',
          },
        }))
    }

    function ProgressEditor({ t, doc, onAppend }) {
      const [value, setValue] = useState('')
      const [busy, setBusy] = useState(false)
      const append = async () => {
        if (value.trim().length === 0) return
        setBusy(true)
        const result = await onAppend(value)
        setBusy(false)
        if (result.ok) setValue('')
      }
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('pre', { style: { margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 'var(--dsh-code-font-size, 11px)', lineHeight: 'calc(19px + var(--dsh-code-font-delta, 0px))', color: 'var(--dsw-alias-label-secondary)', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '6px', padding: '10px', maxHeight: '300px', overflow: 'auto' } }, doc?.content ?? t('docMissing')),
        h('div', { style: { display: 'flex', gap: '6px' } },
          h('input', {
            value, onChange: (event) => setValue(event.target.value), placeholder: t('progress'),
            style: { flex: '1', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '22px' },
          }),
          h(ActionButton, { onClick: () => { void append() }, disabled: busy || value.trim().length === 0 }, t('addProgress'))))
    }

    function Detail(props) {
      const { ctx, t, task, docs, busy, onClose, onStatus, onStart, onNewSession, onOpenSession, onUnbind, onSaveDoc, onAppendProgress } = props
      const [tab, setTab] = useState('overview')
      const [docKind, setDocKind] = useState('background')
      const closeRef = React.useRef(null)
      useEffect(() => {
        closeRef.current?.focus?.()
        const onKey = (event) => { if (event.key === 'Escape') onClose() }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [onClose])
      const ask = (message) => {
        const value = window.prompt(message, '')
        if (value === null) return null
        return value.trim()
      }
      const actions = []
      if (task.status === 'todo') {
        actions.push(h(ActionButton, { key: 'start', primary: true, onClick: () => onStart(task) }, t('start')))
        actions.push(h(ActionButton, { key: 'done', onClick: () => onStatus(task, 'done') }, t('done')))
      } else if (task.status === 'in_progress') {
        actions.push(h(ActionButton, { key: 'review', primary: true, onClick: () => onStatus(task, 'review') }, t('submitReview')))
        actions.push(h(ActionButton, { key: 'block', onClick: () => { const reason = ask(t('blockedReason')); if (reason) onStatus(task, 'blocked', reason) } }, t('block')))
        actions.push(h(ActionButton, { key: 'done', onClick: () => onStatus(task, 'done') }, t('done')))
      } else if (task.status === 'blocked') {
        actions.push(h(ActionButton, { key: 'unblock', primary: true, onClick: () => onStart(task) }, t('unblock')))
      } else if (task.status === 'review') {
        actions.push(h(ActionButton, { key: 'approve', primary: true, onClick: () => onStatus(task, 'done') }, t('approve')))
        actions.push(h(ActionButton, { key: 'reject', danger: true, onClick: () => { const note = ask(t('rejectReason')); if (note) onStatus(task, 'in_progress', note) } }, t('reject')))
      } else if (task.status === 'done') {
        actions.push(h(ActionButton, { key: 'reopen', onClick: () => onStatus(task, 'in_progress') }, t('reopen')))
      } else {
        actions.push(h(ActionButton, { key: 'restore', onClick: () => onStatus(task, 'todo') }, t('restore')))
      }
      actions.push(h(ActionButton, { key: 'abandon', danger: true, onClick: () => onStatus(task, 'abandoned') }, t('abandon')))

      const source = task.origin?.kind === 'session'
        ? `${t('source')}: ${task.origin.title ?? task.origin.sessionId}`
        : `${t('source')}: ${t('boardSource')}`

      return h('div', {
        style: { position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', justifyContent: 'flex-end', background: 'rgba(0,0,0,0.35)' },
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() },
      }, h('div', {
        role: 'dialog', 'aria-label': task.title,
        style: {
          width: 'min(480px, 100vw)', height: '100%', overflow: 'auto', background: 'var(--dsw-alias-bg-base)',
          color: 'var(--dsw-alias-label-primary)', borderLeft: '1px solid var(--dsw-alias-border-l1)', padding: '18px 20px',
          boxSizing: 'border-box', boxShadow: '-12px 0 32px rgba(0,0,0,0.18)',
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' } },
        h('button', { ref: closeRef, type: 'button', onClick: onClose, 'aria-label': t('close'), style: { border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', borderRadius: '6px', padding: '3px 8px', cursor: 'pointer' } }, '←'),
        h('span', { style: { fontSize: 'var(--dsh-code-font-size, 11px)', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary)', fontFamily: 'var(--dsh-code-font-family, monospace)' } }, task.id),
        h('h2', { style: { margin: 0, fontSize: '20px', lineHeight: '28px', fontWeight: 500, flex: '1' } }, task.title)),
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '12px', flexWrap: 'wrap' } },
        h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: STATUS_COLOR[task.status] } },
          h('span', { style: { width: '7px', height: '7px', borderRadius: '50%', background: STATUS_COLOR[task.status] } }), statusText(t, task.status)),
        (task.tags ?? []).map((tag) => h(Tag, { key: tag, label: tag })),
        task.priority ? h('span', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-state-warn-primary)' } }, task.priority) : null),
      h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '14px' } }, actions),
      h('div', { style: { border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', padding: '10px 12px', marginBottom: '12px', background: 'var(--dsw-alias-bg-layer-1)' } },
        h('div', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-tertiary)', marginBottom: '4px' } }, t('capture')),
        h('div', { style: { fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '22px', color: 'var(--dsw-alias-label-primary)' } }, captureText(t, task.capture)),
        h('div', { style: { fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)', marginTop: '4px' } }, source)),
      h('div', { style: { border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', padding: '10px 12px', marginBottom: '12px' } },
        h('div', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-tertiary)', marginBottom: '4px' } }, t('noSession')),
        task.session
          ? h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
            h('span', { style: { fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '22px' } }, task.session.title ?? task.session.id),
            h(ActionButton, { onClick: () => onOpenSession(task) }, t('openSession')),
            h(ActionButton, { onClick: () => onUnbind(task) }, t('unbind')))
          : h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, h(ActionButton, { primary: true, onClick: () => onNewSession(task) }, t('newSession')))),
      h('div', { style: { display: 'flex', gap: '4px', marginBottom: '10px', borderBottom: '1px solid var(--dsw-alias-border-l1)' } },
        ['overview', 'docs'].map((item) => h('button', {
          key: item, type: 'button', onClick: () => setTab(item),
          style: { border: 'none', background: 'transparent', color: tab === item ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)', padding: '6px 10px', cursor: 'pointer', borderBottom: tab === item ? '2px solid var(--dsw-alias-brand-primary)' : '2px solid transparent', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '16px', fontWeight: 500 },
        }, t(item)))),
      tab === 'overview'
        ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
          h('div', { style: { fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '22px', color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'pre-wrap' } }, task.description || '—'))
        : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
          h('div', { style: { display: 'flex', gap: '4px' } }, ['background', 'plan', 'progress'].map((kind) => h('button', {
            key: kind, type: 'button', onClick: () => setDocKind(kind),
            style: { border: '1px solid var(--dsw-alias-border-l1)', background: docKind === kind ? 'var(--dsw-alias-bg-layer-2)' : 'transparent', color: 'var(--dsw-alias-label-primary)', borderRadius: '6px', padding: '3px 8px', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '18px', cursor: 'pointer' },
          }, t(kind)))),
          docKind === 'progress'
            ? h(ProgressEditor, { t, doc: docs.progress, onAppend: (value) => onAppendProgress(task, value) })
            : h(DocEditor, { key: `${task.id}:${docKind}`, t, kind: docKind, doc: docs[docKind], onSave: (kind, value, hash) => onSaveDoc(task, kind, value, hash), onReload: () => {} })),
      ))
    }

    function Column({ t, ctx, column, selectedId, onSelect }) {
      return h('div', { style: { flex: '1 1 0', minWidth: '180px', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', padding: '8px' } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' } },
          h('span', { style: { width: '7px', height: '7px', borderRadius: '50%', background: STATUS_COLOR[column.status] } }),
          h('span', { style: { fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '22px', fontWeight: 500 } }, statusText(t, column.status)),
          h('span', { style: { fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)', color: 'var(--dsw-alias-label-tertiary)' } }, column.tasks.length)),
        column.tasks.map((task) => h(Card, { key: task.id, ctx, t, task, selected: task.id === selectedId, onClick: () => onSelect(task.id) })))
    }

    function formatBytes(value) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return ''
      if (value < 1024) return `${value} B`
      const units = ['KB', 'MB', 'GB', 'TB']
      let size = value / 1024
      let index = 0
      while (size >= 1024 && index < units.length - 1) { size /= 1024; index += 1 }
      return `${size >= 10 ? Math.round(size) : size.toFixed(1)} ${units[index]}`
    }

    /**
     * One shared confirm surface for both PR entry points. It is the only
     * place a user can make the GitHub write; the cards/section merely open it.
     */
    function PrDialog(props) {
      const { t, workspaceId, wp, onClose, onReload } = props
      const wpId = typeof wp === 'string' ? wp : (wp?.wp ?? '')
      const [plan, setPlan] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [title, setTitle] = useState('')
      const [body, setBody] = useState('')
      const [draft, setDraft] = useState(true)
      const [acked, setAcked] = useState([])
      const [busy, setBusy] = useState(false)
      const [created, setCreated] = useState(null)
      const [copied, setCopied] = useState(false)

      const loadPlan = useCallback(async (options = {}) => {
        if (!workspaceId || wpId === '') { setLoading(false); return }
        setLoading(true)
        setError('')
        setCreated(null)
        setCopied(false)
        try {
          const payload = { wp: wpId }
          if (typeof options.base === 'string' && options.base !== '') payload.base = options.base
          if (options.refreshBase === true) payload.refreshBase = true
          const next = await apiAction(workspaceId, 'milestone.prPlan', payload)
          setPlan(next)
          setTitle(typeof next.title === 'string' ? next.title : '')
          setBody(typeof next.body === 'string' ? next.body : '')
          setDraft(next.draft !== false)
          setAcked([])
        } catch (reason) {
          setPlan(null)
          setError(reason?.message ?? t('actionFailed'))
        } finally {
          setLoading(false)
        }
      }, [workspaceId, wpId])
      useEffect(() => { void loadPlan() }, [loadPlan])

      const dialogCard = {
        width: 'min(760px, 100vw)', maxHeight: '100vh', overflow: 'auto',
        background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
        border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px',
        padding: '16px 18px', boxSizing: 'border-box', boxShadow: '0 18px 48px rgba(0,0,0,0.28)',
      }
      const inputStyle = {
        width: '100%', boxSizing: 'border-box', padding: '6px 8px', borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '22px',
      }
      const smallText = { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' }
      const dangerText = { ...smallText, color: 'var(--dsw-alias-state-error-primary)' }
      const warnings = Array.isArray(plan?.warnings) ? plan.warnings : []
      const ackedAll = warnings.every((item) => acked.includes(item.code))
      const toggleAck = (code) => setAcked((current) => current.includes(code) ? current.filter((item) => item !== code) : [...current, code])
      const openUrl = (url) => { try { window.open(url, '_blank', 'noopener') } catch { /* popup blocked; the URL is visible */ } }
      const copyDraft = async () => {
        try {
          await navigator.clipboard.writeText(`${title}\n\n${body}`)
          setCopied(true)
        } catch {
          setCopied(false)
        }
      }
      const close = () => { if (!busy) onClose?.() }
      const submit = async () => {
        if (busy || plan === null || typeof plan.planId !== 'string' || title.trim() === '' || !ackedAll) return
        setBusy(true)
        setError('')
        try {
          const result = await apiAction(workspaceId, 'milestone.prCreate', {
            wp: wpId, planId: plan.planId, title: title.trim(), body, draft,
            acknowledgedWarnings: warnings.map((item) => item.code).filter((code) => acked.includes(code)),
          })
          setCreated(result)
          if (typeof onReload === 'function') onReload()
        } catch (reason) {
          if (reason?.code === 'CONFLICT') {
            await loadPlan({ base: plan.base?.name })
            setError(t('milestonePrConflict'))
          } else {
            setError(reason?.message ?? t('actionFailed'))
          }
        } finally {
          setBusy(false)
        }
      }

      const header = h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' } },
        h('div', { style: { flex: '1' } },
          h('h2', { style: { margin: 0, fontSize: '16px', lineHeight: '24px', fontWeight: 500 } }, t('milestonePrTitle')),
          h('div', { style: smallText }, `${wpId}${wp?.number ? ` · #${wp.number}` : ''}`)),
        h('button', {
          type: 'button', onClick: close, disabled: busy, 'aria-label': t('close'),
          style: { border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', borderRadius: '6px', padding: '2px 8px', cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.55 : 1 },
        }, '×'))
      const overlay = (content) => h('div', {
        style: { position: 'fixed', inset: 0, zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.35)', padding: '16px' },
        onMouseDown: (event) => { if (event.target === event.currentTarget) close() },
      }, h('div', { role: 'dialog', 'aria-label': t('milestonePrTitle'), style: dialogCard }, header, content))

      if (loading) return overlay(h('div', { style: smallText }, t('milestonePrChecking')))
      if (created !== null) {
        return overlay(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
          h('div', { style: { fontWeight: 600 } }, t('milestonePrCreated').replace('{number}', String(created.pr?.number ?? ''))),
          h('div', { style: { ...smallText, wordBreak: 'break-all' } }, created.pr?.url ?? ''),
          (created.warnings ?? []).map((item) => h('div', { key: item.code, style: dangerText }, `${item.code}: ${item.message}`)),
          h('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end', marginTop: '6px' } },
            h(ActionButton, { primary: true, onClick: () => openUrl(created.pr?.url ?? '') }, t('milestonePrOpen')),
            h(ActionButton, { onClick: onClose }, t('close')))))
      }
      if (plan === null) {
        return overlay(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
          h('div', { style: dangerText, role: 'alert' }, error === '' ? t('actionFailed') : error),
          h('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end' } },
            h(ActionButton, { onClick: () => { void loadPlan() } }, t('milestonePrRetry')),
            h(ActionButton, { onClick: onClose }, t('close')))))
      }

      if (Array.isArray(plan.blocked) && plan.blocked.length > 0) {
        return overlay(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
          h('div', { style: { fontWeight: 600 } }, t('milestonePrBlocked')),
          plan.blocked.map((item) => h('div', { key: item.code, style: dangerText }, `${item.code}: ${item.message}`)),
          plan.existingPr ? h('div', null, h(ActionButton, { primary: true, onClick: () => openUrl(plan.existingPr.url) }, `${t('milestonePrView')} #${plan.existingPr.number}`)) : null,
          h('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end', marginTop: '6px' } },
            h(ActionButton, { onClick: () => { void loadPlan({ base: plan.base?.name }) } }, t('milestonePrRetry')),
            h(ActionButton, { onClick: onClose }, t('close')))))
      }

      const warningView = warnings.length === 0 ? null : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
        h('div', { style: { ...smallText, fontWeight: 600, color: 'var(--dsw-alias-state-warn-primary)' } }, t('milestonePrWarnings')),
        warnings.map((item) => h('label', { key: item.code, style: { ...smallText, display: 'flex', gap: '6px', alignItems: 'flex-start' } },
          h('input', { type: 'checkbox', checked: acked.includes(item.code), onChange: () => toggleAck(item.code), 'aria-label': item.message }),
          h('span', null, `${item.code}: ${item.message}`))),
        plan.files?.outsideWriteSet?.length > 0 ? h('div', { style: smallText }, plan.files.outsideWriteSet.join(', ')) : null)
      const baseLabel = h('label', { style: smallText }, `${t('milestonePrBase')} `,
        h('select', {
          value: plan.base?.name ?? '', disabled: busy,
          onChange: (event) => { void loadPlan({ base: event.target.value }) },
          style: { ...inputStyle, width: 'auto', display: 'inline-block' },
        }, (plan.bases ?? []).map((name) => h('option', { key: name, value: name }, name))))
      const submitLabel = busy ? t('milestonePrSubmitting') : (plan.push?.needed === true
        ? (draft ? t('milestonePrSubmitPushDraft') : t('milestonePrSubmitPush'))
        : (draft ? t('milestonePrSubmitDraft') : t('milestonePrSubmit')))
      const metaLine = t('milestonePrMeta')
        .replace('{branch}', plan.branch ?? '').replace('{base}', plan.base?.name ?? '')
        .replace('{commits}', String(plan.commits?.count ?? 0)).replace('{files}', String(plan.files?.changed ?? 0))
      const changesView = h('details', { style: smallText },
        h('summary', { style: { cursor: 'pointer' } }, `${t('milestonePrCommits')} (${plan.commits?.count ?? 0}) · ${t('milestonePrFiles')} (${plan.files?.changed ?? 0})`),
        h('div', { style: { maxHeight: '120px', overflow: 'auto', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', marginTop: '4px' } },
          ...(plan.commits?.sample ?? []).map((item) => h('div', { key: item.sha }, `${String(item.sha).slice(0, 7)} ${item.subject ?? ''}`)),
          ...(plan.files?.sample ?? []).map((item) => h('div', { key: `file:${item.path}` }, `${item.status} ${item.path}`))),
        plan.files?.outsideWriteSetTotal > plan.files?.outsideWriteSet?.length
          ? h('div', { style: smallText }, `+${plan.files.outsideWriteSetTotal - plan.files.outsideWriteSet.length}`)
          : null)
      return overlay(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        error === '' ? null : h('div', { style: dangerText, role: 'alert' }, error),
        h('div', { style: smallText }, metaLine),
        changesView,
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
          baseLabel,
          plan.base?.stale === true ? h(ActionButton, { disabled: busy, onClick: () => { void loadPlan({ base: plan.base?.name, refreshBase: true }) } }, t('milestonePrRefreshBase')) : null),
        plan.push?.needed === true ? h('div', { style: smallText }, t('milestonePrPushNeeded')) : null,
        warningView,
        h('label', { style: smallText }, t('milestonePrTitleLabel'),
          h('input', { value: title, maxLength: 256, disabled: busy, onChange: (event) => setTitle(event.target.value), style: { ...inputStyle, marginTop: '3px' } })),
        h('label', { style: smallText }, t('milestonePrBodyLabel'),
          h('textarea', { value: body, rows: 14, disabled: busy, onChange: (event) => setBody(event.target.value), spellCheck: false, style: { ...inputStyle, marginTop: '3px', resize: 'vertical', fontFamily: 'var(--dsh-code-font-family, monospace)', fontSize: 'var(--dsh-code-font-size, 11px)', lineHeight: '18px' } })),
        h('label', { style: smallText },
          h('input', { type: 'checkbox', checked: draft, disabled: busy, onChange: (event) => setDraft(event.target.checked) }),
          ` ${t('milestonePrDraft')}`),
        h('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end', marginTop: '4px' } },
          h(ActionButton, { onClick: () => { void copyDraft() }, disabled: busy }, copied ? t('milestoneCopied') : t('milestoneCopy')),
          h(ActionButton, { onClick: onClose, disabled: busy }, t('cancel')),
          h(ActionButton, { primary: true, disabled: busy || title.trim() === '' || !ackedAll, onClick: () => { void submit() } }, submitLabel))))
    }

    function MilestoneTab(props) {
      const { t, milestones, repo, number, busy, error, designCheck, designBusy, designError, milestoneSessions, onRepo, onNumber, onSync, onClear, onCheckDesign, onBrief, onOpenSession, onClaim, onStart, onPlan, showDone: initialShowDone, workspaceId, onReload, onToast } = props
      const [selected, setSelected] = useState('')
      const [filter, setFilter] = useState('all')
      const [search, setSearch] = useState('')
      const [formOpen, setFormOpen] = useState(false)
      const [copied, setCopied] = useState('')
      const [collapsed, setCollapsed] = useState([])
      const [busyWp, setBusyWp] = useState('')
      const [menuWp, setMenuWp] = useState('')
      const [showDone, setShowDone] = useState(() => initialShowDone === true)
      const [orderMode, setOrderMode] = useState(() => {
        // A valid plan is the board's primary decision; only fall back to the
        // remembered mode when there is no plan to show.
        if (milestones.some((item) => item.plan?.status === 'applied')) return 'plan'
        return readStoredMilestoneMode() ?? 'auto'
      })
      const [editor, setEditor] = useState(null)
      const [planBusy, setPlanBusy] = useState(false)
      const [planError, setPlanError] = useState('')
      const [reclaim, setReclaim] = useState(null)
      const [storage, setStorage] = useState(null)
      const [batchSelected, setBatchSelected] = useState([])
      const [batch, setBatch] = useState(null)
      const [prWp, setPrWp] = useState(null)
      useEffect(() => { rememberMilestoneMode(orderMode) }, [orderMode])
      useEffect(() => { setBatchSelected([]) }, [workspaceId, filter, search, orderMode])
      useEffect(() => { setPrWp(null) }, [workspaceId])

      const card = { background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', padding: '12px 14px' }
      const small = { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' }
      const row = { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }
      const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
      const field = { flex: '0 0 240px', padding: '5px 9px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '20px', fontFamily: mono }
      const chip = (on) => ({ border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '9999px', padding: '2px 10px', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', cursor: 'pointer', background: on ? 'var(--dsw-alias-bg-layer-2)' : 'transparent', color: on ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)' })

      const keyOf = (item) => `${item.repo}#${item.number}`
      const byKey = new Map(milestones.map((item) => [keyOf(item), item]))
      const active = selected === '' ? null : byKey.get(selected) ?? null
      const scoped = active === null ? milestones : [active]

      const cp1Of = (wp) => {
        if (designCheck === null || !wp.design) return null
        const group = designCheck.refs?.[wp.designRef]
        if (group !== undefined && typeof group.error === 'string') return { label: t('milestoneCp1Unavailable'), tone: 'muted' }
        const info = group?.files?.[wp.design]
        if (info === undefined) return null
        if (info.exists !== true) return { label: t('milestoneCp1Absent'), tone: 'error' }
        if (info.status === 'body') return { label: t('milestoneCp1Drift'), tone: 'error' }
        if (info.status === 'missing') return { label: t('milestoneCp1AnchorMissing'), tone: 'error' }
        if (info.status === 'unpinned') return { label: t('milestoneCp1Unpinned'), tone: 'muted' }
        return { label: t('milestoneCp1Ok'), tone: 'ok' }
      }

      const copyCommands = async (wp) => {
        const lines = [...(wp.worktreeCommands ?? wp.commands ?? []), ...(wp.mergeCommands ?? [])]
        try {
          await navigator.clipboard.writeText(lines.join('\n'))
          setCopied(`cmd:${wp.wp}`)
        } catch {
          setCopied('')
        }
      }
      const copyBrief = async (wp) => {
        try {
          const markdown = await onBrief(wp)
          if (typeof markdown !== 'string' || markdown === '') return
          await navigator.clipboard.writeText(markdown)
          setCopied(`brief:${wp.wp}`)
        } catch {
          setCopied('')
        }
      }
      const runStart = async (wp) => {
        if (busyWp !== '') return
        setBusyWp(wp.wp)
        try {
          await onStart(wp)
        } finally {
          setBusyWp('')
        }
      }

      const form = h('div', { style: { ...card, marginBottom: '10px' } },
        h('div', { style: row },
          h('input', { value: repo, onChange: (event) => onRepo(event.target.value), placeholder: 'owner/repo', 'aria-label': t('milestoneRepo'), spellCheck: false, style: field }),
          h('input', { value: number, onChange: (event) => onNumber(event.target.value), placeholder: '1', 'aria-label': t('milestoneNumber'), inputMode: 'numeric', style: { ...field, flex: '0 0 84px' } }),
          h(ActionButton, { primary: true, onClick: () => onSync(), disabled: busy }, busy ? t('saving') : t('milestoneSync')),
          active !== null ? h(ActionButton, { onClick: () => onClear({ repo: active.repo, number: active.number }), disabled: busy }, t('milestoneRemove')) : null),
        error ? h('div', { style: { ...small, marginTop: '6px', color: 'var(--dsw-alias-state-error-primary)' } }, error) : null)

      if (milestones.length === 0) {
        return h('div', { style: { flex: '1', overflow: 'auto', padding: '12px 14px 18px' } }, form,
          h('div', { style: { ...card, textAlign: 'center' } },
            h('div', { style: { fontSize: 'var(--dsh-content-font-size, 14px)', marginBottom: '6px' } }, t('milestoneEmpty')),
            h('div', { style: small }, t('milestoneEmptyHint'))))
      }

      const allOther = milestones.reduce((sum, item) => sum + item.totals.other, 0)
      const selector = h('div', { style: { ...row, marginBottom: '10px' } },
        h('button', { type: 'button', 'aria-pressed': selected === '', onClick: () => setSelected(''), style: chip(selected === '') },
          `${t('milestoneAll')} ${milestones.reduce((sum, item) => sum + item.totals.wps, 0)} ${t('milestoneWps')}${allOther > 0 ? ` \u00b7 ${allOther} ${t('milestoneOtherCount')}` : ''}`),
        milestones.map((item) => h('button', {
          key: keyOf(item), type: 'button', 'aria-pressed': selected === keyOf(item),
          onClick: () => setSelected(keyOf(item)), style: chip(selected === keyOf(item)),
        }, `${item.title || keyOf(item)} · ${item.totals.wps} ${t('milestoneWps')}${item.totals.other > 0 ? ` · ${item.totals.other} ${t('milestoneOtherCount')}` : ''}`, item.stale ? ' \u25cf' : '')),
        h('button', { type: 'button', onClick: () => setFormOpen(!formOpen), style: chip(formOpen) }, `+ ${t('milestoneAdd')}`))

      const summaryOf = (item) => h('div', { key: keyOf(item), style: { ...card, marginBottom: '8px' } },
        h('div', { style: row },
          h('span', { style: { fontWeight: 600 } }, `${item.title || keyOf(item)}`),
          h('span', { style: { ...small, fontFamily: mono } }, `${item.repo}#${item.number}`),
          item.stale ? h('span', { style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } }, t('milestoneStale')) : null),
        h('div', { style: { ...small, marginTop: '4px' } },
          `${t('milestoneFetched')} ${item.fetchedAt || '-'}${item.branch ? ` \u00b7 ${t('milestoneBranch')} ${item.branch}` : ''}`),
        h('div', { style: { ...row, marginTop: '6px', ...small } },
          h('span', null, `${t('milestoneWps')} ${item.totals.wps}`),
          h('span', null, `${t('milestoneReady')} ${item.totals.ready}`),
          h('span', null, `${t('milestoneBlocked')} ${item.totals.blocked}`),
          h('span', null, `${t('milestoneClosed')} ${item.totals.closed}`),
          h('span', null, `${t('milestoneOtherCount')} ${item.totals.other}`),
          item.totals.broken > 0 ? h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, `${t('milestoneBroken')} ${item.totals.broken}`) : null),
        h('div', { style: { ...small, marginTop: '4px' } },
          `${t('milestoneGates')} ${item.gates.map((gate) => `${gate.id}${gate.checked ? '\u2714' : '\u2610'}`).join(' ')}`),
        item.criticalPath.length > 0
          ? h('div', { style: { ...small, marginTop: '4px' } }, `${t('milestoneCritical')} ${item.criticalPath.join(' \u2192 ')}`)
          : null,
        item.collisions.length > 0
          ? h('div', { style: { ...small, marginTop: '4px', color: 'var(--dsw-alias-state-error-primary)' } },
            `${t('milestoneCollisions')} ${item.collisions.map((pair) => `${pair.a} \u00d7 ${pair.b}`).join(' \u00b7 ')}`)
          : null,
        item.broken.length > 0
          ? h('div', { style: { ...small, marginTop: '4px', color: 'var(--dsw-alias-state-error-primary)' } },
            item.broken.map((entry) => `#${entry.number} ${entry.error}`).join(' \u00b7 '))
          : null)

      const compactOf = (item) => h('button', {
        key: keyOf(item), type: 'button', onClick: () => setSelected(keyOf(item)),
        style: { ...card, marginBottom: '6px', display: 'block', width: '100%', textAlign: 'left', cursor: 'pointer', padding: '10px 14px' },
      },
        h('div', { style: row },
          h('span', { style: { fontWeight: 600 } }, item.title || keyOf(item)),
          h('span', { style: { ...small, fontFamily: mono } }, `${item.repo}#${item.number}`),
          item.stale ? h('span', { style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } }, t('milestoneStale')) : null),
        h('div', { style: { ...row, marginTop: '4px', ...small } },
          h('span', null, `${t('milestoneWps')} ${item.totals.wps}`),
          h('span', null, `${t('milestoneReady')} ${item.totals.ready}`),
          h('span', null, `${t('milestoneBlocked')} ${item.totals.blocked}`),
          h('span', null, `${t('milestoneClosed')} ${item.totals.closed}`),
          h('span', null, `${t('milestoneOtherCount')} ${item.totals.other}`),
          item.totals.broken > 0 ? h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, `${t('milestoneBroken')} ${item.totals.broken}`) : null,
          h('span', { fontFamily: mono }, item.gates.map((gate) => `${gate.id}${gate.checked ? '\u2714' : '\u2610'}`).join(' '))))

      const query = search.trim().toLowerCase()
      const matches = (wp) => {
        if (!showDone && wp.state === 'closed') return false
        const byFilter = filter === 'all' ? true : filter === 'ready' ? wp.ready : (!wp.ready && wp.state !== 'closed')
        if (!byFilter) return false
        return query === '' || `${wp.wp}\n${wp.title}`.toLowerCase().includes(query)
      }

      const rows = []
      for (const item of scoped) {
        for (const wp of item.wps) rows.push({ ...wp, milestoneKey: keyOf(item), milestone: item.title || keyOf(item) })
      }
      const rowOf = new Map(rows.map((wp) => [`${wp.milestoneKey}:${wp.wp}`, wp]))
      const shown = rows.filter(matches)

      const planSourceOf = (plan) => plan?.source === 'agent' ? t('milestonePlanAi')
        : plan?.source === 'user' ? t('milestonePlanHuman') : ''

      const depStateOf = (wp, dep) => {
        const target = rowOf.get(`${wp.milestoneKey}:${dep}`)
        if (target === undefined) return { glyph: '?', label: t('milestoneExternal'), tone: 'muted' }
        if (target.state === 'closed') return { glyph: '\u2713', label: t('milestoneClosed'), tone: 'ok' }
        return { glyph: '\u25cb', label: target.state, tone: 'open' }
      }

      const depChip = (wp, dep) => {
        const state = depStateOf(wp, dep)
        return h('span', {
          key: `dep:${wp.wp}:${dep}`, title: `${dep} \u00b7 ${state.label}`,
          style: { ...small, display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '0 6px', borderRadius: '9999px', border: '1px solid var(--dsw-alias-border-l1)', fontFamily: mono, fontSize: '11px', lineHeight: '18px' },
        }, `${state.glyph} ${dep}`)
      }

      const unlockChip = (wp, id) => {
        const target = rowOf.get(`${wp.milestoneKey}:${id}`)
        const glyph = target === undefined ? '?' : target.state === 'closed' ? '\u2713' : '\u25cb'
        return h('span', {
          key: `unlock:${wp.wp}:${id}`, title: `${id}${target === undefined ? ` \u00b7 ${t('milestoneExternal')}` : ''}`,
          style: { ...small, display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '0 6px', borderRadius: '9999px', border: '1px solid var(--dsw-alias-border-l1)', fontFamily: mono, fontSize: '11px', lineHeight: '18px' },
        }, `${glyph} ${id}`)
      }

      const blockerChips = (wp) => {
        if (wp.ready) return [h('span', { key: 'ready', style: { ...small, color: 'var(--dsw-alias-state-success-primary)' } }, t('milestoneReady'))]
        const chips = []
        const openDeps = wp.openDeps ?? []
        const gatesUnchecked = wp.gatesUnchecked ?? []
        if (openDeps.length > 0) chips.push(h('span', { key: 'deps', style: { ...small, color: 'var(--dsw-alias-state-warn-primary)' } }, `${t('milestoneDepBlocked')}: ${openDeps.join(', ')}`))
        if (gatesUnchecked.length > 0) chips.push(h('span', { key: 'gates', style: { ...small, color: 'var(--dsw-alias-state-warn-primary)' } }, `${t('milestoneGateBlocked')}: ${gatesUnchecked.join(' ')}`))
        if (wp.clause === '') chips.push(h('span', { key: 'clause', style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } }, t('milestoneNoClause')))
        if (wp.cycle === true) chips.push(h('span', { key: 'cycle', style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } }, t('milestoneCycle')))
        return chips
      }

      const validateLocal = (item, order) => {
        const issues = []
        const known = new Map(item.wps.map((wp) => [wp.wp, wp]))
        if (order.length === 0) issues.push({ code: 'empty', message: t('milestonePlanEmpty') })
        const cycles = item.wps.filter((wp) => wp.cycle === true).map((wp) => wp.wp)
        if (cycles.length > 0) issues.push({ code: 'cycle', message: `${t('milestoneCycle')}: ${cycles.join(', ')}` })
        const seen = new Set()
        for (const id of order) {
          if (!known.has(id)) { issues.push({ code: 'unknown', message: `${t('milestonePlanUnknown')}: ${id}` }); continue }
          if (seen.has(id)) issues.push({ code: 'duplicate', message: `${t('milestonePlanDuplicate')}: ${id}` })
          seen.add(id)
        }
        const missing = [...known.keys()].filter((id) => !seen.has(id))
        if (missing.length > 0) issues.push({ code: 'missing', message: `${t('milestonePlanMissing')}: ${missing.join(', ')}` })
        const index = new Map(order.map((id, position) => [id, position]))
        for (const wp of item.wps) {
          for (const dep of wp.depends) {
            if (!known.has(dep)) continue
            const from = index.get(dep)
            const to = index.get(wp.wp)
            if (from !== undefined && to !== undefined && from > to) {
              issues.push({ code: 'violation', message: `${t('milestonePlanViolation')}: ${dep} \u2192 ${wp.wp}` })
            }
          }
        }
        return issues
      }

      const openEditor = (item) => {
        const source = item.plan?.order?.length ? item.plan.order : (item.derivedOrder ?? item.wps.map((wp) => wp.wp))
        setEditor({ key: keyOf(item), order: source.join('\n'), note: item.plan?.note ?? '', issues: [] })
        setPlanError('')
      }

      const savePlan = async () => {
        if (editor === null || planBusy) return
        const item = byKey.get(editor.key)
        if (item === undefined) { setEditor(null); return }
        const order = editor.order.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '')
        const issues = validateLocal(item, order)
        if (issues.length > 0) { setEditor({ ...editor, issues }); return }
        setPlanBusy(true)
        setPlanError('')
        try {
          await onPlan({ repo: item.repo, number: item.number, order, note: editor.note.trim() })
          setEditor(null)
          setOrderMode('plan')
        } catch (reason) {
          const remote = reason?.details?.issues
          if (Array.isArray(remote) && remote.length > 0) setEditor((current) => current === null ? current : { ...current, issues: remote })
          setPlanError(reason?.message ?? t('milestonePlanSaveFailed'))
        } finally {
          setPlanBusy(false)
        }
      }

      const restoreAuto = async (item) => {
        if (planBusy) return
        setPlanBusy(true)
        setPlanError('')
        try {
          await onPlan({ repo: item.repo, number: item.number, clear: true })
          setEditor(null)
          setOrderMode('auto')
        } catch (reason) {
          setPlanError(reason?.message ?? t('milestonePlanSaveFailed'))
        } finally {
          setPlanBusy(false)
        }
      }

      const planHeaderOf = (item) => {
        const plan = item.plan ?? null
        const applied = plan?.status === 'applied'
        const showingPlan = applied && orderMode !== 'auto'
        const warnings = []
        if (item.stale) warnings.push(h('div', { key: 'stale', style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } }, t('milestoneStaleHint')))
        if (item.gates.length > 0 && item.gates.every((gate) => gate.checked !== true)) {
          warnings.push(h('div', { key: 'gates', style: { ...small, color: 'var(--dsw-alias-state-warn-primary)' } }, t('milestoneGateHint')))
        }
        const orderedRows = orderMode === 'auto'
          ? (item.derivedOrder ?? item.wps.map((wp) => wp.wp)).map((id) => rowOf.get(`${keyOf(item)}:${id}`)).filter((wp) => wp !== undefined)
          : item.wps
        const first = orderedRows.find((wp) => wp.ready)
          ?? orderedRows.find((wp) => wp.state !== 'closed')
          ?? orderedRows[0]
        return h('div', { key: `plan:${keyOf(item)}`, style: { ...card, marginBottom: '8px' } },
          h('div', { style: row },
            h('span', { style: { fontWeight: 600 } }, showingPlan ? t('milestonePlanTitle') : t('milestoneAutoTitle')),
            plan !== null
              ? h('span', { style: { ...small, color: 'var(--dsw-alias-label-tertiary)' } },
                `${showingPlan ? '' : `${t('milestonePlanStored')} \u00b7 `}${planSourceOf(plan)} \u00b7 ${plan.updatedAt || '-'}`)
              : null,
            active === null ? h('span', { style: { ...small, fontFamily: mono, color: 'var(--dsw-alias-label-tertiary)' } }, keyOf(item)) : null,
            h('span', { style: { flex: '1' } }),
            applied && orderMode === 'auto' ? h(ActionButton, { onClick: () => setOrderMode('plan') }, t('milestonePlanView')) : null,
            h(ActionButton, { onClick: () => onSync({ repo: item.repo, number: item.number }), disabled: busy }, t('milestoneSync')),
            h(ActionButton, { onClick: () => openEditor(item), disabled: planBusy }, t('milestoneEditOrder')),
            plan !== null ? h(ActionButton, { onClick: () => { void restoreAuto(item) }, disabled: planBusy }, t('milestoneRestoreAuto')) : null),
          plan === null ? h('div', { style: { ...small, marginTop: '4px' } }, t('milestonePlanNone')) : null,
          plan?.note ? h('div', { style: { ...small, marginTop: '2px' } }, plan.note) : null,
          plan?.status === 'invalid'
            ? h('div', { style: { ...small, marginTop: '4px', color: 'var(--dsw-alias-state-error-primary)' } },
              `${t('milestonePlanInvalid')}: ${(plan.issues ?? []).map((issue) => issue.message).join(' \u00b7 ')}`)
            : null,
          first === undefined ? null : h('div', { style: { ...small, marginTop: '4px', color: first.ready ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-label-secondary)' } },
            first.ready ? `${t('milestoneNow')}: ${first.wp}` : `${t('milestoneNoReady')}: ${first.wp} \u00b7 ${(first.reasons ?? []).join(' \u00b7 ')}`),
          ...warnings)
      }

      const editorItem = editor === null ? null : byKey.get(editor.key) ?? null
      const editorPanel = editor === null || editorItem === null ? null : h('div', { style: { ...card, marginBottom: '10px' } },
        h('div', { style: { fontWeight: 600 } }, `${t('milestoneEditOrder')} \u00b7 ${editorItem.title || keyOf(editorItem)}`),
        h('div', { style: { ...small, marginTop: '4px' } }, t('milestonePlanHint')),
        h('textarea', {
          value: editor.order, rows: 12, spellCheck: false, 'aria-label': t('milestoneEditOrder'),
          onChange: (event) => setEditor((current) => current === null ? current : { ...current, order: event.target.value, issues: [] }),
          style: { boxSizing: 'border-box', width: '100%', marginTop: '8px', padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontFamily: mono, fontSize: '12px', lineHeight: '20px', resize: 'vertical' },
        }),
        h('input', {
          value: editor.note, placeholder: t('milestonePlanNote'), 'aria-label': t('milestonePlanNote'),
          onChange: (event) => setEditor((current) => current === null ? current : { ...current, note: event.target.value }),
          style: { boxSizing: 'border-box', width: '100%', marginTop: '6px', padding: '5px 9px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '20px' },
        }),
        editor.issues.length > 0
          ? h('div', { style: { ...small, marginTop: '6px', color: 'var(--dsw-alias-state-error-primary)' } }, editor.issues.map((issue) => issue.message).join(' \u00b7 '))
          : null,
        planError ? h('div', { style: { ...small, marginTop: '6px', color: 'var(--dsw-alias-state-error-primary)' } }, planError) : null,
        h('div', { style: { ...row, marginTop: '8px' } },
          h(ActionButton, { primary: true, onClick: () => { void savePlan() }, disabled: planBusy }, planBusy ? t('saving') : t('milestoneSavePlan')),
          h(ActionButton, { onClick: () => { setEditor(null); setPlanError('') }, disabled: planBusy }, t('cancel')),
          h(ActionButton, {
            onClick: () => setEditor((current) => current === null ? current : { ...current, order: (editorItem.derivedOrder ?? editorItem.wps.map((wp) => wp.wp)).join('\n'), issues: [] }),
            disabled: planBusy,
          }, t('milestoneFillAuto')),
          editorItem.plan !== null
            ? h(ActionButton, { onClick: () => { void restoreAuto(editorItem) }, disabled: planBusy }, t('milestoneRestoreAuto'))
            : null))

      const openReclaim = async (wp) => {
        setMenuWp('')
        setReclaim({ wp: wp.wp, plan: null, busy: true, error: '', unmerged: false, removeBranch: false })
        try {
          const body = await apiAction(workspaceId, 'milestone.reclaim', { wp: wp.wp, dryRun: true })
          setReclaim((current) => (current === null || current.wp !== wp.wp ? current : { ...current, plan: body, busy: false }))
        } catch (reason) {
          setReclaim((current) => (current === null ? current : { ...current, busy: false, error: reason?.message ?? t('actionFailed') }))
        }
      }
      const runReclaim = async () => {
        if (reclaim === null || reclaim.plan === null) return
        setReclaim((current) => (current === null ? current : { ...current, busy: true, error: '' }))
        try {
          const body = await apiAction(workspaceId, 'milestone.reclaim', {
            wp: reclaim.wp,
            dryRun: false,
            expectedPath: reclaim.plan.path,
            allowUnmerged: reclaim.unmerged === true,
            removeBranch: reclaim.removeBranch === true,
          })
          if (body.executed !== true) {
            setReclaim((current) => (current === null ? current : { ...current, busy: false, plan: body, error: body.blocked?.[0]?.message ?? '' }))
            return
          }
          setReclaim(null)
          if (typeof onToast === 'function') onToast(t('milestoneReclaimDone'))
          if (typeof onReload === 'function') onReload()
        } catch (reason) {
          setReclaim((current) => (current === null ? current : { ...current, busy: false, error: reason?.message ?? t('actionFailed') }))
        }
      }
      const reclaimView = reclaim === null ? null : (() => {
        const plan = reclaim.plan
        const wt = plan?.plan?.worktree ?? null
        const sessions = plan?.plan?.sessions ?? []
        const blocked = plan?.blocked ?? []
        const movable = sessions.filter((item) => item.action !== 'leave')
        const blankish = sessions.filter((item) => item.action === 'move-detach')
        const unmerged = blocked.some((item) => item.code === 'unmerged')
        const canRun = reclaim.busy !== true && plan !== null && blocked.length === 0 && (!unmerged || reclaim.unmerged === true)
        return h('div', { style: { position: 'fixed', inset: '0', background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: '16px' } },
          h('div', { style: { ...card, width: 'min(640px, 96vw)', maxHeight: '86vh', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' } },
            h('div', { style: { fontWeight: 600, fontSize: '15px' } }, `${t('milestoneReclaim')} · ${reclaim.wp}`),
            plan === null ? h('div', { style: small }, t('saving')) : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
              h('div', { style: { ...small, fontFamily: mono } }, `${t('milestoneReclaimPath')}: ${plan.path}`),
              typeof plan.bytes === 'number' && plan.bytes > 0
                ? h('div', { style: small }, t('milestoneBytesWillFree').replace('{size}', formatBytes(plan.bytes))) : null,
              wt === null ? null : h('div', { style: small },
                `${wt.head.branch ?? '(detached)'} · ${wt.merged === true ? t('milestoneReclaimMerged').replace('{base}', wt.base.ref) : t('milestoneReclaimUnmerged').replace('{n}', String(wt.ahead ?? '?'))}`),
              wt === null || wt.ignoredFiles === null ? null : h('div', { style: small }, t('milestoneReclaimIgnored').replace('{n}', String(wt.ignoredFiles))),
              h('div', { style: small }, t('milestoneReclaimSessions').replace('{moved}', String(movable.length)).replace('{blank}', String(blankish.length))),
              sessions.length === 0 ? null : h('div', { style: { ...small, fontFamily: mono, display: 'flex', flexDirection: 'column', gap: '1px' } },
                sessions.map((item) => h('div', { key: item.sessionId }, `${item.sessionId.slice(0, 12)} · ${item.bound === null ? '-' : 'bound'} · ${item.turns} · ${item.action}`)))),
            blocked.length === 0 ? null : h('div', { style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } },
              `${t('milestoneReclaimBlocked')}: ${blocked.map((item) => `${item.code}${item.message ? ` (${item.message})` : ''}`).join('; ')}`),
            reclaim.error === '' ? null : h('div', { style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } }, reclaim.error),
            !unmerged ? null : h('label', { style: { ...row, ...small } },
              h('input', { type: 'checkbox', checked: reclaim.unmerged === true, onChange: (event) => setReclaim((current) => (current === null ? current : { ...current, unmerged: event.target.checked })) }),
              t('milestoneReclaimForce')),
            wt === null || wt.head.branch === null || wt.merged !== true ? null : h('label', { style: { ...row, ...small } },
              h('input', { type: 'checkbox', checked: reclaim.removeBranch === true, onChange: (event) => setReclaim((current) => (current === null ? current : { ...current, removeBranch: event.target.checked })) }),
              t('milestoneReclaimBranch').replace('{branch}', wt.head.branch)),
          h('div', { style: { ...row, justifyContent: 'flex-end', marginTop: '4px' } },
            h(ActionButton, { onClick: () => setReclaim(null), disabled: reclaim.busy === true }, t('cancel')),
            h(ActionButton, { primary: true, onClick: () => { void runReclaim() }, disabled: !canRun }, reclaim.busy === true ? t('saving') : t('milestoneReclaimConfirm')))))
      })()

      const openStorage = async (wp, mode) => {
        setMenuWp('')
        setStorage({ wp: wp.wp, mode, plan: null, busy: true, error: '' })
        try {
          const action = mode === 'clean' ? 'milestone.clean' : 'milestone.drop'
          const body = await apiAction(workspaceId, action, { wp: wp.wp, dryRun: true })
          setStorage((current) => (current === null || current.wp !== wp.wp || current.mode !== mode ? current : { ...current, plan: body, busy: false }))
        } catch (reason) {
          setStorage((current) => (current === null ? current : { ...current, busy: false, error: reason?.message ?? t('actionFailed') }))
        }
      }
      const runStorage = async () => {
        if (storage === null || storage.plan === null) return
        setStorage((current) => (current === null ? current : { ...current, busy: true, error: '' }))
        try {
          const action = storage.mode === 'clean' ? 'milestone.clean' : 'milestone.drop'
          const body = await apiAction(workspaceId, action, { wp: storage.wp, dryRun: false, expectedPath: storage.plan.path })
          if (body.executed !== true) {
            setStorage((current) => (current === null ? current : { ...current, busy: false, plan: body, error: body.blocked?.[0]?.message ?? '' }))
            return
          }
          setStorage(null)
          if (typeof onToast === 'function') onToast(t('milestoneStorageDone'))
          if (typeof onReload === 'function') onReload()
        } catch (reason) {
          setStorage((current) => (current === null ? current : { ...current, busy: false, error: reason?.message ?? t('actionFailed') }))
        }
      }
      const storageView = storage === null ? null : (() => {
        const plan = storage.plan
        const blocked = plan?.blocked ?? []
        const canRun = storage.busy !== true && plan !== null && blocked.length === 0
        const title = storage.mode === 'clean' ? t('milestoneClean') : t('milestoneDrop')
        return h('div', { style: { position: 'fixed', inset: '0', background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: '16px' } },
          h('div', { style: { ...card, width: 'min(560px, 96vw)', maxHeight: '80vh', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' } },
            h('div', { style: { fontWeight: 600, fontSize: '15px' } }, `${title} · ${storage.wp}`),
            plan === null ? h('div', { style: small }, t('saving')) : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
              h('div', { style: { ...small, fontFamily: mono } }, plan.path),
              plan.ignoredFiles === null || plan.ignoredFiles === undefined ? null
                : h('div', { style: small }, t('milestoneStorageIgnored').replace('{n}', String(plan.ignoredFiles))),
              typeof plan.bytes === 'number' && plan.bytes > 0
                ? h('div', { style: small }, t('milestoneBytesWillFree').replace('{size}', formatBytes(plan.bytes))) : null,
              h('div', { style: small }, storage.mode === 'clean' ? t('milestoneCleanHint') : t('milestoneDropWarn')),
              storage.mode === 'drop'
                ? h('div', { style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } }, t('milestoneDropWarn'))
                : null),
            blocked.length === 0 ? null : h('div', { style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } },
              `${t('milestoneReclaimBlocked')}: ${blocked.map((item) => `${item.code}${item.message ? ` (${item.message})` : ''}`).join('; ')}`),
            storage.error === '' ? null : h('div', { style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } }, storage.error),
            h('div', { style: { ...row, justifyContent: 'flex-end', marginTop: '4px' } },
              h(ActionButton, { onClick: () => setStorage(null), disabled: storage.busy === true }, t('cancel')),
              h(ActionButton, { primary: true, onClick: () => { void runStorage() }, disabled: !canRun }, storage.busy === true ? t('saving') : title)))) 
      })()

      const toggleBatchSelected = (wp) => {
        setBatchSelected((current) => {
          if (current.includes(wp)) return current.filter((item) => item !== wp)
          if (current.length >= 50) return current
          return [...current, wp]
        })
      }
      const openBatch = async (op) => {
        if (batchSelected.length === 0) return
        setBatch({ op, plan: null, busy: true, error: '', ack: false, results: null })
        try {
          const body = await apiAction(workspaceId, 'worktree.batch', { op, wps: batchSelected, dryRun: true })
          setBatch((current) => (current === null ? current : { ...current, plan: body, busy: false }))
        } catch (reason) {
          setBatch((current) => (current === null ? current : { ...current, busy: false, error: reason?.message ?? t('actionFailed') }))
        }
      }
      const runBatch = async () => {
        if (batch === null || batch.plan === null) return
        setBatch((current) => (current === null ? current : { ...current, busy: true, error: '' }))
        try {
          const body = await apiAction(workspaceId, 'worktree.batch', {
            planId: batch.plan.planId,
            acknowledgeSessions: batch.op === 'drop' && batch.ack === true,
          })
          setBatch((current) => (current === null ? current : { ...current, busy: false, results: body }))
          if (typeof onToast === 'function') onToast(t('milestoneBatchDone'))
          if (typeof onReload === 'function') onReload()
          setBatchSelected([])
        } catch (reason) {
          setBatch((current) => (current === null ? current : { ...current, busy: false, error: reason?.message ?? t('actionFailed') }))
        }
      }
      const batchView = batch === null ? null : (() => {
        const plan = batch.plan
        const items = plan?.items ?? []
        const eligible = items.filter((item) => item.eligible === true)
        const blocked = items.filter((item) => item.eligible !== true)
        const results = batch.results
        const needsAck = batch.op === 'drop'
        const canRun = batch.busy !== true && plan !== null && results === null && eligible.length > 0 && (!needsAck || batch.ack === true)
        return h('div', { style: { position: 'fixed', inset: '0', background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: '16px' } },
          h('div', { style: { ...card, width: 'min(680px, 96vw)', maxHeight: '86vh', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' } },
            h('div', { style: { fontWeight: 600, fontSize: '15px' } }, `${t('milestoneBatchTitle')} · ${batch.op === 'clean' ? t('milestoneBatchClean') : batch.op === 'reclaim' ? t('milestoneBatchReclaim') : t('milestoneBatchDrop')}`),
            plan === null ? h('div', { style: small }, t('saving')) : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
              h('div', { style: small }, t('milestoneBatchEligible').replace('{n}', String(eligible.length))),
              typeof plan.summary?.bytes === 'number' && plan.summary.bytes > 0
                ? h('div', { style: small }, t('milestoneBytesWillFree').replace('{size}', formatBytes(plan.summary.bytes))) : null,
              items.map((item) => h('div', { key: item.wp, style: { ...small, display: 'flex', gap: '8px', flexWrap: 'wrap' } },
                h('span', { style: { fontFamily: mono, minWidth: '110px' } }, item.wp),
                h('span', { style: { color: item.eligible ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)' } },
                  item.eligible ? (item.ignoredFiles === null ? 'ok' : `${item.ignoredFiles}`) : item.blocked.map((b) => b.code).join(',')),
                needsAck && item.sessionsAtRisk !== null && item.sessionsAtRisk !== undefined
                  ? h('span', null, t('milestoneBatchSessions').replace('{n}', String(item.sessionsAtRisk))) : null)),
              batch.op === 'reclaim' ? h('div', { style: small }, t('milestoneBatchReclaimWarn')) : null,
              needsAck ? h('div', { style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } }, t('milestoneDropWarn')) : null,
              needsAck ? h('label', { style: { ...small, display: 'flex', gap: '6px', alignItems: 'center', color: 'var(--dsw-alias-state-error-primary)' } },
                h('input', { type: 'checkbox', checked: batch.ack === true, onChange: (event) => setBatch((current) => (current === null ? current : { ...current, ack: event.target.checked })) }),
                t('milestoneBatchAck')) : null),
            batch.error === '' ? null : h('div', { style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } }, batch.error),
            results === null ? null : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
              typeof results.summary?.freedBytes === 'number' && results.summary.freedBytes > 0
                ? h('div', { style: { ...small, fontWeight: 600 } }, t('milestoneBytesFreed').replace('{size}', formatBytes(results.summary.freedBytes))) : null,
              (results.results ?? []).map((item) => h('div', { key: item.wp, style: { ...small, fontFamily: mono } },
                `${item.wp} · ${item.status}${typeof item.freedBytes === 'number' && item.freedBytes > 0 ? ` · ${t('milestoneBytesFreed').replace('{size}', formatBytes(item.freedBytes))}` : ''}${item.error ? ` · ${item.error}` : ''}`))),
            h('div', { style: { ...row, justifyContent: 'flex-end', marginTop: '4px' } },
              h(ActionButton, { onClick: () => setBatch(null), disabled: batch.busy === true }, results === null ? t('cancel') : t('close')),
              results !== null ? null : h(ActionButton, {
                primary: true, disabled: !canRun, onClick: () => { void runBatch() },
              }, batch.busy === true ? t('saving') : (batch.op === 'clean' ? t('milestoneBatchConfirm') : batch.op === 'reclaim' ? t('milestoneBatchConfirmReclaim') : t('milestoneBatchConfirmDrop')).replace('{n}', String(eligible.length))))))
      })()

      const cp1Of_row = (wp) => cp1Of(wp)
      const doneBadge = {
        display: 'inline-flex', alignItems: 'center', padding: '0 6px', borderRadius: '9999px',
        border: '1px solid var(--dsw-alias-state-success-primary)',
        color: 'var(--dsw-alias-state-success-primary)', fontSize: '11px', lineHeight: '18px', fontWeight: 500,
      }
      const cardOf = (wp, displayOrder, indent) => {
        const bound = (milestoneSessions ?? {})[`${wp.milestoneKey}:${wp.wp}`]
        const closed = wp.state === 'closed'
        const worktreeState = wp.worktree ?? { exists: false, relPath: '', path: '' }
        const pr = wp.pr ?? null
        const prCandidate = pr === null && !closed && bound !== undefined && worktreeState.exists === true
        const prLine = h('div', { style: { ...small, marginTop: '2px' } },
          `${t('milestonePrLabel')}：`,
          pr === null
            ? t('milestonePrNone')
            : h('a', { href: pr.url, target: '_blank', rel: 'noopener noreferrer', style: { color: 'var(--dsw-alias-brand-primary)' } }, `#${pr.number}`))
        return h('div', {
        key: `${wp.milestoneKey}:${wp.wp}`,
        style: {
          ...card,
          marginBottom: '6px',
          marginLeft: indent ? `${Math.min(wp.layer - 1, 6) * 14}px` : '0px',
          opacity: closed ? 0.78 : 1,
          borderLeft: `3px solid ${closed ? 'var(--dsw-alias-state-success-primary)' : wp.critical ? 'var(--dsw-alias-brand-primary)' : wp.ready ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-border-l1)'}`,
        },
      },
        h('div', { style: row },
          h('input', {
            type: 'checkbox',
            'aria-label': wp.wp,
            checked: batchSelected.includes(wp.wp),
            disabled: worktreeState.exists !== true || (!batchSelected.includes(wp.wp) && batchSelected.length >= 50),
            title: worktreeState.exists !== true ? t('milestoneWorktreeNone')
              : (batchSelected.length >= 50 && !batchSelected.includes(wp.wp) ? t('milestoneBatchLimit') : ''),
            onChange: () => toggleBatchSelected(wp.wp),
            style: { margin: '0 2px 0 0' },
          }),
          h('span', { style: { ...small, fontFamily: mono, color: 'var(--dsw-alias-label-tertiary)' } }, `#${displayOrder ?? wp.order ?? '?'}`),
          h('span', { style: { fontWeight: 500, fontFamily: mono } }, wp.wp),
          h('span', { style: small }, `#${wp.number}`),
          closed ? h('span', { style: doneBadge }, t('milestoneClosed')) : h('span', { style: small }, wp.state),
          wp.size ? h('span', { style: small }, wp.size) : null,
          h('span', { style: { ...small, fontFamily: mono } }, wp.cycle === true ? t('milestoneCycle') : `L${wp.layer}`),
          (() => {
            const cp1 = cp1Of_row(wp)
            return cp1 === null ? null : h('span', {
              style: {
                ...small,
                color: cp1.tone === 'error' ? 'var(--dsw-alias-state-error-primary)'
                  : cp1.tone === 'ok' ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-tertiary)',
              },
            }, cp1.label)
          })(),
          wp.critical ? h('span', { style: { ...small, color: 'var(--dsw-alias-brand-primary)' } }, t('milestoneCritical')) : null,
          wp.ready ? h('span', { style: { ...small, color: 'var(--dsw-alias-brand-primary)' } }, t('milestoneReady')) : null),
        wp.title ? h('div', { style: { ...small, marginTop: '2px' } }, wp.title) : null,
        wp.design ? h('div', { style: { ...small, marginTop: '2px', fontFamily: mono } }, `${wp.design}${wp.designSection ? ` \u00b7 ${wp.designSection}` : ''}`) : null,
        h('div', { style: { ...row, marginTop: '4px', gap: '4px' } },
          h('span', { style: { ...small, color: 'var(--dsw-alias-label-tertiary)' } }, `${t('milestoneDepends')}:`),
          (wp.depends ?? []).length === 0 ? h('span', { style: small }, t('milestoneNoDepends')) : (wp.depends ?? []).map((dep) => depChip(wp, dep)),
          h('span', { style: { ...small, color: 'var(--dsw-alias-label-tertiary)', marginLeft: '6px' } }, `${t('milestoneUnlocks')}:`),
          (wp.blocks ?? []).length === 0 ? h('span', { style: small }, t('milestoneNoUnlocks')) : (wp.blocks ?? []).map((id) => unlockChip(wp, id))),
        h('div', { style: { ...row, marginTop: '4px' } }, blockerChips(wp)),
        h('div', { style: { ...small, marginTop: '6px' } },
          `${t('milestoneWorktreeLabel')}：${worktreeState.exists === true ? (worktreeState.relPath || worktreeState.path) : t('milestoneWorktreeNone')} · ${t('milestoneSessionLabel')}：${bound === undefined ? t('milestoneSessionNone') : t('milestoneSessionBound')}`),
        worktreeState.exists !== true && (worktreeState.relPath ?? '') !== ''
          ? h('div', { style: { ...small, marginTop: '2px' } }, `${t('milestoneWillCreate')} ${worktreeState.relPath}（${t('milestoneBranchOf')} ${wp.branch}）`)
          : null,
        typeof worktreeState.error === 'string' && worktreeState.error !== ''
          ? h('div', { style: { ...small, marginTop: '2px', color: 'var(--dsw-alias-state-error-primary)' } }, `${t('milestoneWorktreeFailed')}：${worktreeState.error}`)
          : null,
        prLine,
        h('div', { style: { ...row, marginTop: '6px' } },
          closed
            ? (bound === undefined
                ? h(ActionButton, { primary: true, onClick: () => { void copyBrief(wp) } }, t('milestoneMenuBrief'))
                : h(ActionButton, { primary: true, onClick: () => { void openMilestoneSession(wp) } }, t('milestoneViewSession')))
            : h(ActionButton, { primary: true, disabled: busyWp === wp.wp, onClick: () => { void runStart(wp) } },
                busyWp === wp.wp ? t('milestonePreparing') : bound === undefined ? t('milestoneStart') : t('milestoneContinue')),
          pr !== null
            ? h(ActionButton, { onClick: () => window.open(pr.url, '_blank', 'noopener') }, t('milestonePrView'))
            : prCandidate ? h(ActionButton, { onClick: () => setPrWp(wp) }, t('milestonePrCreate')) : null,
          h(ActionButton, { onClick: () => setMenuWp(menuWp === wp.wp ? '' : wp.wp) }, menuWp === wp.wp ? t('milestoneLess') : `\u25be ${t('milestoneMore')}`)),
        menuWp === wp.wp
          ? h('div', { style: { ...card, marginTop: '6px', padding: '8px 10px' } },
            h('div', { style: { ...row } },
              closed
                ? (bound === undefined ? null : h(ActionButton, { onClick: () => { setMenuWp(''); onOpenSession(wp) } }, t('milestoneViewSession')))
                : h(ActionButton, { onClick: () => { setMenuWp(''); onOpenSession(wp) } }, t('milestoneMenuSession')),
              closed ? null : h(ActionButton, { onClick: () => { setMenuWp(''); onClaim(wp) } }, t('milestoneMenuClaim')),
              h(ActionButton, { onClick: () => { void copyBrief(wp) } }, copied === `brief:${wp.wp}` ? t('milestoneCopied') : t('milestoneMenuBrief')),
              closed ? null : h(ActionButton, { onClick: () => { void copyCommands(wp) } }, copied === `cmd:${wp.wp}` ? t('milestoneCopied') : t('milestoneMenuCommands')),
              worktreeState.exists === true ? h(ActionButton, { onClick: () => { void openReclaim(wp) } }, t('milestoneReclaim')) : null,
              worktreeState.exists === true ? h(ActionButton, { onClick: () => { void openStorage(wp, 'clean') } }, t('milestoneClean')) : null,
              worktreeState.exists === true ? h(ActionButton, { onClick: () => { void openStorage(wp, 'drop') } }, t('milestoneDrop')) : null,
              pr !== null
                ? h(ActionButton, { onClick: () => window.open(pr.url, '_blank', 'noopener') }, t('milestonePrView'))
                : (!closed ? h(ActionButton, { onClick: () => { setMenuWp(''); setPrWp(wp) } }, t('milestonePrCreate')) : null)))
          : null)
      }

      const checkedRefs = Object.entries(designCheck?.refs ?? {})
      const refSummary = checkedRefs
        .map(([ref, group]) => `${ref}${typeof group.error === 'string' ? ' (unreachable)' : group.resolved ? ` @ ${group.resolved}` : ''}`)
        .join(' \u00b7 ')
      const cp1Row = h('div', { style: { ...row, margin: '8px 0' } },
        h(ActionButton, { onClick: onCheckDesign, disabled: designBusy }, designBusy ? t('saving') : t('milestoneCheckDesign')),
        h('span', { style: small }, t('milestoneRefAuto')),
        designError ? h('span', { style: { ...small, color: 'var(--dsw-alias-state-error-primary)' } }, designError) : null,
        designCheck !== null && designError === ''
          ? h('span', { style: small }, `${t('milestoneCheckedAt')} ${designCheck.checkedAt}${refSummary ? ` \u00b7 ${refSummary}` : ''}`)
          : null)

      const errorLine = error ? h('div', { style: { ...small, margin: '6px 0', color: 'var(--dsw-alias-state-error-primary)' } }, error) : null
      const needsResync = milestones.some((item) => item.wps.some((wp) => wp.designRefUnknown === true))
      const resyncHint = needsResync
        ? h('div', { style: { ...small, margin: '6px 0', color: 'var(--dsw-alias-state-error-primary)' } }, t('milestoneNeedsResync'))
        : null
      const batchBar = batchSelected.length === 0 ? null : h('div', {
        style: { ...row, margin: '0 0 8px', padding: '6px 10px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-1)' },
      },
        h('span', { style: small }, t('milestoneBatchSelected').replace('{n}', String(batchSelected.length))),
        h(ActionButton, { onClick: () => { void openBatch('clean') } }, t('milestoneBatchClean')),
        h(ActionButton, { onClick: () => { void openBatch('reclaim') } }, t('milestoneBatchReclaim')),
        h(ActionButton, { onClick: () => { void openBatch('drop') } }, t('milestoneBatchDrop')),
        h(ActionButton, { onClick: () => setBatchSelected([]) }, t('milestoneBatchClear')))

      const toolbar = h('div', { style: { ...row, margin: '10px 0 8px' } },
        [['plan', t('milestonePlanView')], ['auto', t('milestoneAutoView')], ['epic', t('milestoneEpicView')]].map(([id, label]) => h('button', {
          key: `mode:${id}`, type: 'button', 'aria-pressed': orderMode === id, onClick: () => setOrderMode(id), style: chip(orderMode === id),
        }, label)),
        h('span', { style: { ...small, color: 'var(--dsw-alias-label-tertiary)' } }, '\u00b7'),
        [['all', t('milestoneAll')], ['ready', t('milestoneReady')], ['blocked', t('milestoneBlocked')]].map(([id, label]) => h('button', {
          key: id, type: 'button', 'aria-pressed': filter === id, onClick: () => setFilter(id), style: chip(filter === id),
        }, label)),
        h('button', { type: 'button', 'aria-pressed': showDone, onClick: () => setShowDone(!showDone), style: chip(showDone) }, t('milestoneShowDone')),
        h('input', {
          value: search, onChange: (event) => setSearch(event.target.value), placeholder: t('milestoneSearch'), 'aria-label': t('milestoneSearch'),
          style: { flex: '1 1 200px', maxWidth: '320px', padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '18px' },
        }),
        h('span', { style: small }, `${shown.length} / ${rows.length}`))

      const sectionHeader = {
        ...row, width: '100%', padding: '6px 10px', borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l1)',
        cursor: 'pointer', justifyContent: 'flex-start', textAlign: 'left', font: 'inherit',
        color: 'var(--dsw-alias-label-primary)',
      }

      const epicBodyOf = (item) => {
        const sections = []
        for (const group of item.groups ?? []) {
          const groupKey = `group:${keyOf(item)}:${group.parent}`
          const members = group.wps
            .map((id) => rowOf.get(`${keyOf(item)}:${id}`))
            .filter((wp) => wp !== undefined && matches(wp))
            .sort((a, b) => (a.layer === b.layer ? a.number - b.number : a.layer - b.layer))
          if (members.length === 0) continue
          const isCollapsed = collapsed.includes(groupKey)
          sections.push(h('div', { key: groupKey, style: { marginBottom: '10px' } },
            h('button', {
              type: 'button',
              'aria-expanded': !isCollapsed,
              onClick: () => setCollapsed((current) => (current.includes(groupKey) ? current.filter((key) => key !== groupKey) : [...current, groupKey])),
              style: sectionHeader,
            },
              h('span', { style: { fontFamily: mono, width: '12px' } }, isCollapsed ? '\u25b8' : '\u25be'),
              active === null ? h('span', { style: { ...small, border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '4px', padding: '0 5px' } }, item.title || keyOf(item)) : null,
              h('span', { style: { fontWeight: 600 } }, (group.title || `#${group.parent}`).replace(/^\[(Epic|Mission)\]\s*/, '')),
              h('span', { style: small }, filter === 'all'
                ? `${members.length} \u00b7 ${t('milestoneReady')} ${group.ready} \u00b7 ${t('milestoneBlocked')} ${group.blocked}`
                : `${members.length}`)),
            isCollapsed ? null : h('div', { style: { marginTop: '6px' } }, members.map((wp) => cardOf(wp, wp.order, true)))))
        }
        return sections.length > 0 ? sections : h('div', { style: { ...card, textAlign: 'center' } }, t('milestoneEmptyFilter'))
      }

      const autoBodyOf = (item) => {
        const derived = (item.derivedOrder ?? item.wps.map((wp) => wp.wp))
          .map((id) => rowOf.get(`${keyOf(item)}:${id}`))
          .filter((wp) => wp !== undefined)
        const position = new Map(derived.map((wp, index) => [wp.wp, index + 1]))
        const waves = []
        const cycleRows = []
        for (const wp of derived) {
          if (!matches(wp)) continue
          if (wp.cycle === true) { cycleRows.push(wp); continue }
          let wave = waves.find((entry) => entry.layer === wp.layer)
          if (wave === undefined) { wave = { layer: wp.layer, rows: [] }; waves.push(wave) }
          wave.rows.push(wp)
        }
        const blocks = []
        for (const wave of waves) {
          const waveKey = `wave:${keyOf(item)}:${wave.layer}`
          const isCollapsed = collapsed.includes(waveKey)
          const ready = wave.rows.filter((wp) => wp.ready).length
          const critical = wave.rows.filter((wp) => wp.critical).length
          blocks.push(h('div', { key: waveKey, style: { marginBottom: '10px' } },
            h('button', {
              type: 'button',
              'aria-expanded': !isCollapsed,
              onClick: () => setCollapsed((current) => (current.includes(waveKey) ? current.filter((key) => key !== waveKey) : [...current, waveKey])),
              style: sectionHeader,
            },
              h('span', { style: { fontFamily: mono, width: '12px' } }, isCollapsed ? '\u25b8' : '\u25be'),
              active === null ? h('span', { style: { ...small, border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '4px', padding: '0 5px' } }, item.title || keyOf(item)) : null,
              h('span', { style: { fontWeight: 600 } }, `L${wave.layer}`),
              h('span', { style: small }, `${wave.rows.length} \u00b7 ${t('milestoneReady')} ${ready}${critical > 0 ? ` \u00b7 ${t('milestoneCritical')} ${critical}` : ''}`)),
            isCollapsed ? null : h('div', { style: { marginTop: '6px' } }, wave.rows.map((wp) => cardOf(wp, position.get(wp.wp), false)))))
        }
        if (cycleRows.length > 0) {
          const cycleKey = `wave:${keyOf(item)}:cycle`
          const isCollapsed = collapsed.includes(cycleKey)
          blocks.push(h('div', { key: cycleKey, style: { marginBottom: '10px' } },
            h('button', {
              type: 'button',
              'aria-expanded': !isCollapsed,
              onClick: () => setCollapsed((current) => (current.includes(cycleKey) ? current.filter((key) => key !== cycleKey) : [...current, cycleKey])),
              style: sectionHeader,
            },
              h('span', { style: { fontFamily: mono, width: '12px' } }, isCollapsed ? '\u25b8' : '\u25be'),
              h('span', { style: { fontWeight: 600, color: 'var(--dsw-alias-state-error-primary)' } }, t('milestoneCycle')),
              h('span', { style: small }, String(cycleRows.length))),
            isCollapsed ? null : h('div', { style: { marginTop: '6px' } }, cycleRows.map((wp) => cardOf(wp, position.get(wp.wp), false)))))
        }
        return blocks.length > 0 ? blocks : h('div', { style: { ...card, textAlign: 'center' } }, t('milestoneEmptyFilter'))
      }

      const planBodyOf = (item) => {
        const visible = item.wps
          .map((wp) => rowOf.get(`${keyOf(item)}:${wp.wp}`))
          .filter((wp) => wp !== undefined && matches(wp))
        return visible.length > 0
          ? h('div', null, visible.map((wp) => cardOf(wp, wp.order, false)))
          : h('div', { style: { ...card, textAlign: 'center' } }, t('milestoneEmptyFilter'))
      }

      const bodyOf = (item) => {
        if (orderMode === 'epic') return epicBodyOf(item)
        if (orderMode === 'auto') return autoBodyOf(item)
        return item.plan?.status === 'applied' ? planBodyOf(item) : autoBodyOf(item)
      }

      const otherIssuesOf = (item) => {
        const issues = Array.isArray(item.otherIssues) ? item.otherIssues : []
        if (issues.length === 0) return null
        const listKey = `other:${keyOf(item)}`
        const isCollapsed = collapsed.includes(listKey)
        return h('section', {
          'aria-label': t('milestoneOtherIssues'),
          style: { marginTop: '12px' },
        },
          h('button', {
            type: 'button', 'aria-expanded': !isCollapsed,
            onClick: () => setCollapsed((current) => (current.includes(listKey) ? current.filter((key) => key !== listKey) : [...current, listKey])),
            style: sectionHeader,
          },
            h('span', { style: { fontFamily: mono, width: '12px' } }, isCollapsed ? '\u25b8' : '\u25be'),
            h('span', { style: { fontWeight: 600 } }, t('milestoneOtherIssues')),
            h('span', { style: small }, String(issues.length))),
          h('div', { style: { ...small, margin: '4px 2px 0' } }, t('milestoneOtherHint')),
          isCollapsed ? null : h('div', { style: { ...card, marginTop: '6px', padding: '4px 14px' } },
            issues.map((entry, index) => h('div', {
              key: `other:${keyOf(item)}:${entry.number}`,
              style: { ...row, flexWrap: 'nowrap', alignItems: 'baseline', gap: '8px', padding: '5px 0', borderTop: index === 0 ? 'none' : '1px solid var(--dsw-alias-border-l1)' },
            },
              h('a', {
                href: `https://github.com/${item.repo}/issues/${entry.number}`,
                target: '_blank', rel: 'noopener noreferrer',
                style: { fontFamily: mono, fontSize: '12px', color: 'var(--dsw-alias-brand-primary)', textDecoration: 'none', flex: '0 0 auto' },
              }, `#${entry.number}`),
              h('span', {
                style: { flex: '1', minWidth: 0, overflowWrap: 'anywhere', color: entry.state === 'closed' ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-label-primary)' },
              }, entry.title || `#${entry.number}`),
              h('span', { style: { ...small, flex: '0 0 auto', fontFamily: mono } },
                entry.state === 'closed' ? t('milestoneIssueClosed') : entry.state === 'open' ? t('milestoneIssueOpen') : entry.state))))
        )
      }

      const allDoneHidden = shown.length === 0 && !showDone && filter === 'all' && query === '' && rows.length > 0
        && rows.every((wp) => wp.state === 'closed')
        ? h('div', { style: { ...card, marginBottom: '8px', ...small } },
          t('milestoneAllDoneHidden').replace('{n}', String(rows.length)))
        : null

      return h('div', { style: { flex: '1', overflow: 'auto', padding: '12px 14px 18px' } },
        reclaimView,
        storageView,
        batchView,
        selector,
        formOpen || milestones.length === 0 ? form : null,
        editorPanel,
        active === null ? scoped.map(compactOf) : scoped.map(summaryOf),
        errorLine,
        resyncHint,
        toolbar,
        allDoneHidden,
        batchBar,
        cp1Row,
        scoped.map((item) => h('div', { key: `body:${keyOf(item)}` }, planHeaderOf(item), bodyOf(item), otherIssuesOf(item))),
        prWp === null ? null : h(PrDialog, {
          key: `${prWp.milestoneKey}:${prWp.wp}`,
          t, workspaceId, wp: prWp, onClose: () => setPrWp(null), onReload: onReload ?? (() => {}),
        }))
    }

    function BoardPanel(props) {
      const { ctx, t } = props
      const workspaces = props.useWorkspaces((state) => state.items) ?? []
      const [workspaceId, setWorkspaceId] = useState(() => navigation.pendingWorkspace ?? readStoredWorkspace() ?? null)
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState('')
      const [filter, setFilter] = useState('all')
      const [selectedId, setSelectedId] = useState(navigation.pending ?? null)
      const [docs, setDocs] = useState({})
      const [busy, setBusy] = useState(false)
      const [toast, setToast] = useState('')
      const [createOpen, setCreateOpen] = useState(false)
      const [search, setSearch] = useState('')
      const [selectedTags, setSelectedTags] = useState([])
      const [sort, setSort] = useState('manual')
      const [view, setView] = useState(() => navigation.pending !== null ? 'board' : readStoredView())
      const [mapEditing, setMapEditing] = useState(false)
      const [mapPath, setMapPath] = useState('')
      const [mapError, setMapError] = useState('')
      const [mapReload, setMapReload] = useState(0)
      const [msRepo, setMsRepo] = useState('')
      const [msNumber, setMsNumber] = useState('')
      const [msBusy, setMsBusy] = useState(false)
      const [msError, setMsError] = useState('')
      const [designCheck, setDesignCheck] = useState(null)
      const [designBusy, setDesignBusy] = useState(false)
      const [designError, setDesignError] = useState('')

      useEffect(() => {
        if (workspaces.length === 0) return
        if (workspaceId && workspaces.some((workspace) => workspace.workspaceId === workspaceId)) return
        const stored = readStoredWorkspace()
        const candidate = stored && workspaces.some((workspace) => workspace.workspaceId === stored)
          ? stored
          : workspaces[0].workspaceId
        setWorkspaceId(candidate)
        rememberWorkspace(candidate)
      }, [workspaces, workspaceId])
      // Safety net: every accepted selection is remembered, even if a future
      // control forgets the explicit remember call.
      useEffect(() => { if (workspaceId) rememberWorkspace(workspaceId) }, [workspaceId])
      useEffect(() => { rememberView(view) }, [view])
      useEffect(() => {
        setMapEditing(false)
        setMapPath('')
        setMapError('')
        setMapReload((current) => current + 1)
      }, [workspaceId])
      useEffect(() => {
        if (navigation.pending) { setView('board'); setSelectedId(navigation.pending); navigation.pending = null }
        if (navigation.pendingWorkspace) { setWorkspaceId(navigation.pendingWorkspace); rememberWorkspace(navigation.pendingWorkspace); navigation.pendingWorkspace = null }
        const fn = (id, ws) => { setView('board'); if (ws) { setWorkspaceId(ws); rememberWorkspace(ws) } setSelectedId(id) }
        navigation.listeners.add(fn)
        return () => navigation.listeners.delete(fn)
      }, [])
      useEffect(() => { if (toast) { const timer = setTimeout(() => setToast(''), 3500); return () => clearTimeout(timer) } return undefined }, [toast])

      const load = useCallback(async () => {
        if (!workspaceId) return
        setLoading(true)
        try {
          const body = await apiGet('/state', { workspaceId })
          setData(body)
          setError('')
          setSelectedId((current) => current && body.tasks.some((task) => task.id === current) ? current : null)
        } catch (reason) {
          setError(reason?.message ?? String(reason))
        } finally {
          setLoading(false)
        }
      }, [workspaceId])

      useEffect(() => { void load() }, [load])
      useEffect(() => {
        const onFocus = () => { void load() }
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [load])

      const selected = data?.tasks?.find((task) => task.id === selectedId) ?? null
      const projectMap = data?.map ?? null
      const mapSrc = projectMap && projectMap.available !== false
        ? `${API}/map?workspaceId=${encodeURIComponent(workspaceId ?? '')}&v=${encodeURIComponent(projectMap.updatedAt || '')}&r=${mapReload}`
        : null
      const linkProjectMap = async () => {
        const path = mapPath.trim()
        if (path.length === 0) { setMapError(t('mapPathRequired')); return }
        setMapError('')
        const result = await run('map.set', { path })
        if (result.ok) {
          setMapEditing(false)
          setMapPath('')
          setMapReload((current) => current + 1)
        } else {
          setMapError(result.error?.message ?? t('actionFailed'))
        }
      }
      const unlinkProjectMap = async () => {
        setMapError('')
        const result = await run('map.clear', {})
        if (result.ok) {
          setMapEditing(false)
          setMapPath('')
          setMapReload((current) => current + 1)
        } else {
          setMapError(result.error?.message ?? t('actionFailed'))
        }
      }
      const startMapEdit = () => {
        setMapPath(projectMap?.path ?? '')
        setMapEditing(true)
        setMapError('')
      }
      useEffect(() => {
        if (!selected) { setDocs({}); return undefined }
        let cancelled = false
        const kinds = ['background', 'plan', 'progress']
        Promise.all(kinds.map(async (kind) => {
          try {
            const body = await apiGet('/doc', { workspaceId, taskId: selected.id, kind })
            return [kind, { content: body.content, hash: body.hash, updatedAt: body.updatedAt, bytes: body.bytes }]
          } catch {
            return [kind, null]
          }
        })).then((entries) => { if (!cancelled) setDocs(Object.fromEntries(entries)) })
        return () => { cancelled = true }
      }, [selectedId, data?.revision, workspaceId])

      const run = async (action, payload) => {
        setBusy(true)
        try {
          const body = await apiAction(workspaceId, action, payload, data?.revision)
          setToast(t('saved'))
          await load()
          return { ok: true, result: body.result }
        } catch (reason) {
          setToast(reason?.message ?? t('actionFailed'))
          if (reason?.code === 'REVISION_CONFLICT') await load()
          return { ok: false, code: reason?.code, error: reason }
        } finally {
          setBusy(false)
        }
      }

      const statusAction = (task, to, note) => run('task.status', { id: task.id, to, note, expectedUpdatedAt: task.updatedAt })
      const startTask = async (task) => {
        if (task.session) return statusAction(task, 'in_progress', 'start')
        return newSession(task, true)
      }
      const newSession = async (task, start = false) => {
        setBusy(true)
        try {
          const body = await apiAction(workspaceId, 'session.provision', { id: task.id, start }, data?.revision)
          const result = body.result
          if (result.sessionError) throw new Error(result.sessionError)
          setToast(t('newSession'))
          await load()
          if (result.session) await openSessionWithBrief(ctx, result.task, workspaceId)
          return { ok: true }
        } catch (reason) {
          setToast(reason?.message ?? t('bindFailed'))
          return { ok: false }
        } finally {
          setBusy(false)
        }
      }
      const openSession = (task) => { if (task.session) void openSessionWithBrief(ctx, task, workspaceId) }
      const unbind = (task) => run('session.unbind', { id: task.id, targetStatus: task.status === 'in_progress' ? 'todo' : undefined })
      const saveDoc = async (task, kind, content, hash) => {
        setBusy(true)
        try {
          const body = await apiAction(workspaceId, 'doc.write', { id: task.id, kind, content, expectedHash: hash }, data?.revision)
          setDocs((current) => ({ ...current, [kind]: { content, hash: body.result.hash, updatedAt: body.result.updatedAt, bytes: body.result.bytes } }))
          setToast(t('saved'))
          void load()
          return { ok: true }
        } catch (reason) {
          setToast(reason?.message ?? t('saveFailed'))
          return { ok: false, code: reason?.code }
        } finally {
          setBusy(false)
        }
      }
      const appendProgress = async (task, content) => {
        setBusy(true)
        try {
          const body = await apiAction(workspaceId, 'doc.append', { id: task.id, kind: 'progress', content }, data?.revision)
          setDocs((current) => ({ ...current, progress: { content: body.result.content ?? current.progress?.content, hash: body.result.hash, updatedAt: body.result.updatedAt } }))
          setToast(t('saved'))
          const refreshed = await apiGet('/doc', { workspaceId, taskId: task.id, kind: 'progress' }).catch(() => null)
          if (refreshed) setDocs((current) => ({ ...current, progress: { content: refreshed.content, hash: refreshed.hash, updatedAt: refreshed.updatedAt, bytes: refreshed.bytes } }))
          void load()
          return { ok: true }
        } catch (reason) {
          setToast(reason?.message ?? t('saveFailed'))
          return { ok: false }
        } finally {
          setBusy(false)
        }
      }

      const createTask = async (input) => {
        setBusy(true)
        try {
          const body = await apiAction(workspaceId, 'task.create', {
            title: input.title,
            description: input.description,
            tags: input.tags,
            priority: input.priority,
            background: input.background,
            plan: input.plan,
            createSession: true,
          }, data?.revision)
          const result = body.result
          const task = result.task
          setCreateOpen(false)
          await load()
          setSelectedId(task.id)
          if (result.sessionError) {
            setToast(result.sessionError)
          } else {
            setToast(t('saved'))
            if (input.start && result.session) await openSessionWithBrief(ctx, task, workspaceId)
          }
        } catch (reason) {
          setToast(reason?.message ?? t('actionFailed'))
        } finally {
          setBusy(false)
        }
      }

      const allTags = useMemo(() => {
        const tags = new Set()
        for (const task of data?.tasks ?? []) for (const tag of task.tags ?? []) tags.add(tag)
        return [...tags].sort()
      }, [data])

      const visible = useMemo(() => {
        let tasks = data?.tasks ?? []
        if (filter === 'stale') {
          const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000
          tasks = tasks.filter((task) => ACTIVE.has(task.status) && Date.parse(task.updatedAt) < cutoff)
        } else if (filter === 'review') {
          tasks = tasks.filter((task) => task.status === 'review')
        } else if (filter === 'abandoned') {
          tasks = tasks.filter((task) => task.status === 'abandoned')
        }
        if (search.trim().length > 0) {
          const query = search.trim().toLowerCase()
          tasks = tasks.filter((task) => `${task.id}\n${task.title}\n${task.description}`.toLowerCase().includes(query))
        }
        if (selectedTags.length > 0) tasks = tasks.filter((task) => selectedTags.every((tag) => (task.tags ?? []).includes(tag)))
        const priorityOrder = { P0: 0, P1: 1, P2: 2 }
        if (sort === 'updated') tasks = [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        else if (sort === 'created') tasks = [...tasks].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
        else if (sort === 'priority') tasks = [...tasks].sort((a, b) => (priorityOrder[a.priority] ?? 9) - (priorityOrder[b.priority] ?? 9))
        else tasks = [...tasks].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        return tasks
      }, [data, filter, search, selectedTags, sort])

      const columns = filter === 'abandoned'
        ? [{ status: 'abandoned', tasks: visible.filter((task) => task.status === 'abandoned') }]
        : STATUSES.map((status) => ({ status, tasks: visible.filter((task) => task.status === status) }))
      const counts = data?.counts ?? {}

      if (!workspaceId && workspaces.length === 0) {
        return h('div', { style: { padding: '32px', color: 'var(--dsw-alias-label-secondary)', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: 1.6 } }, h('h1', { style: { fontSize: '20px', lineHeight: '28px', fontWeight: 500, color: 'var(--dsw-alias-label-primary)' } }, t('title')), t('noWorkspace'))
      }

      const header = h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '14px 18px 8px', flexWrap: 'wrap' } },
        h('h1', { style: { margin: 0, fontSize: '20px', lineHeight: '28px', fontWeight: 500 } }, t('title')),
        h('span', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-tertiary)' } }, data?.project?.name ?? ''),
        h('span', { style: { flex: '1' } }),
        h('select', {
          value: workspaceId ?? '', onChange: (event) => selectWorkspace(event.target.value, setWorkspaceId, setSelectedId),
          'aria-label': t('workspace'),
          style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', padding: '3px 6px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)' },
        }, workspaces.map((workspace) => h('option', { key: workspace.workspaceId, value: workspace.workspaceId }, workspace.title ?? workspace.path ?? workspace.workspaceId))),
        view === 'board' ? h(ActionButton, { primary: true, onClick: () => setCreateOpen(true) }, `+ ${t('newTask')}`) : null,
        h(ActionButton, { onClick: () => { void load(); setMapReload((current) => current + 1) }, disabled: loading }, t('refresh')))

      const tabBar = h('div', { style: { display: 'flex', gap: '4px', padding: '0 18px 8px', borderBottom: '1px solid var(--dsw-alias-border-l1)' } },
        [['board', t('boardTab')], ['map', t('mapTab')], ['milestone', t('milestoneTab')]].map(([id, label]) => h('button', {
          key: id, type: 'button',
          onClick: () => { setView(id); setSelectedId(null); setCreateOpen(false); setMapError('') },
          'aria-pressed': view === id,
          style: { border: 'none', background: 'transparent', padding: '6px 10px', cursor: 'pointer', color: view === id ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)', borderBottom: view === id ? '2px solid var(--dsw-alias-brand-primary)' : '2px solid transparent', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px' },
        }, label)))

      const mapCardStyle = { maxWidth: '760px', width: '100%', margin: '8px auto 0', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-1)', padding: '18px' }
      const mapForm = h('div', { style: mapCardStyle },
        h('div', { style: { fontSize: '16px', fontWeight: 600, marginBottom: '6px' } }, t('mapEmptyTitle')),
        h('div', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)' } }, t('mapEmptyHint')),
        h('div', { style: { display: 'flex', gap: '8px', marginTop: '14px', flexWrap: 'wrap', alignItems: 'center' } },
          h('input', {
            value: mapPath, onChange: (event) => setMapPath(event.target.value), placeholder: t('mapPathPlaceholder'), 'aria-label': t('mapPathLabel'), spellCheck: false,
            style: { flex: '1 1 320px', padding: '6px 9px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '20px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
          }),
          h(ActionButton, { primary: true, onClick: () => { void linkProjectMap() }, disabled: busy }, t('mapLink')),
          projectMap ? h(ActionButton, { onClick: () => { setMapEditing(false); setMapPath(''); setMapError('') } }, t('cancel')) : null),
        h('div', { style: { fontSize: '11px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)', marginTop: '8px' } }, t('mapLinkHint')),
        mapError ? h('div', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-state-error-primary)', marginTop: '8px' } }, mapError) : null)

      const mapUnavailable = projectMap && projectMap.available === false
        ? h('div', { style: mapCardStyle },
          h('div', { style: { fontSize: '16px', fontWeight: 600, marginBottom: '6px' } }, t('mapUnavailable')),
          h('code', { style: { display: 'block', fontSize: '12px', marginBottom: '6px', wordBreak: 'break-all' } }, projectMap.path),
          h('div', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)' } }, projectMap.error ?? ''),
          h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px', flexWrap: 'wrap' } },
            h(ActionButton, { primary: true, onClick: startMapEdit }, t('mapChange')),
            h(ActionButton, { onClick: () => { void unlinkProjectMap() }, disabled: busy }, t('mapUnlink'))))
        : null

      const mapPanel = h('div', { style: { flex: '1', minHeight: 0, display: 'flex', flexDirection: 'column', padding: '12px 18px 18px' } },
        loading && data === null
          ? h('div', { style: { padding: '24px', fontSize: 'var(--dsh-content-font-size, 14px)', color: 'var(--dsw-alias-label-secondary)' } }, t('loading'))
          : mapUnavailable
            ?? (projectMap && !mapEditing
              ? h('div', { style: { display: 'flex', flexDirection: 'column', flex: '1', minHeight: 0, gap: '8px' } },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                  h('span', { style: { flex: '1 1 280px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, projectMap.path),
                  h(ActionButton, { onClick: () => setMapReload((current) => current + 1) }, t('mapReload')),
                  h(ActionButton, { onClick: () => { if (mapSrc) window.open(mapSrc, '_blank', 'noopener') } }, t('mapOpenNew')),
                  h(ActionButton, { onClick: startMapEdit }, t('mapChange')),
                  h(ActionButton, { onClick: () => { void unlinkProjectMap() }, disabled: busy }, t('mapUnlink'))),
                h('div', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)' } }, t('mapSandbox')),
                h('iframe', {
                  key: `${projectMap.path}:${projectMap.updatedAt}:${mapReload}`,
                  src: mapSrc ?? '',
                  title: t('mapTitle'),
                  sandbox: 'allow-scripts',
                  referrerPolicy: 'no-referrer',
                  style: { flex: '1', minHeight: 0, width: '100%', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', background: '#fff' },
                }))
              : mapForm))

      const filters = h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', padding: '0 18px 10px', flexWrap: 'wrap' } },
        ['all', 'stale', 'review', 'abandoned'].map((item) => h('button', {
          key: item, type: 'button', onClick: () => setFilter(item),
          style: { border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '9999px', padding: '2px 10px', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '22px', cursor: 'pointer', background: filter === item ? 'var(--dsw-alias-bg-layer-2)' : 'transparent', color: 'var(--dsw-alias-label-primary)' },
        }, item === 'abandoned' ? t('statusAbandoned') : t(item))),
        h('input', {
          value: search, onChange: (event) => setSearch(event.target.value), placeholder: t('search'), 'aria-label': t('search'),
          style: { width: '160px', padding: '3px 8px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: '20px' },
        }),
        h('select', {
          value: sort, onChange: (event) => setSort(event.target.value), 'aria-label': t('sort'),
          style: { padding: '3px 6px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px' },
        }, h('option', { value: 'manual' }, t('sortManual')), h('option', { value: 'updated' }, t('sortUpdated')), h('option', { value: 'created' }, t('sortCreated')), h('option', { value: 'priority' }, t('sortPriority'))),
        allTags.slice(0, 12).map((tag) => h('button', {
          key: tag, type: 'button', onClick: () => setSelectedTags((current) => current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag]),
          style: { border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '9999px', padding: '2px 8px', fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)', lineHeight: '18px', cursor: 'pointer', background: selectedTags.includes(tag) ? 'var(--dsw-alias-bg-layer-2)' : 'transparent', color: 'var(--dsw-alias-label-secondary)' },
        }, tag)),
        selectedTags.length > 0 ? h(ActionButton, { onClick: () => setSelectedTags([]) }, t('clear')) : null,
        h('span', { style: { fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' } }, `${Object.values(counts).reduce((sum, n) => sum + n, 0)} ${t('panel')}`),
        error ? h('span', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-state-error-primary)' } }, error) : null)

      const board = loading && data === null
        ? h('div', { style: { padding: '24px', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)' } }, t('loading'))
        : (data?.tasks?.length ?? 0) === 0
          ? h('div', { style: { padding: '48px 32px', textAlign: 'center', color: 'var(--dsw-alias-label-secondary)' } }, h('div', { style: { fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: 1.6, marginBottom: '10px' } }, t('empty')), h(ActionButton, { primary: true, onClick: () => setCreateOpen(true) }, `+ ${t('newTask')}`))
          : h('div', { style: { flex: '1', overflow: 'auto', padding: '0 14px 18px' } },
            h('div', { style: { display: 'flex', gap: '10px', alignItems: 'flex-start', minHeight: '100%' } },
              columns.map((column) => h(Column, { key: column.status, t, ctx, column, selectedId, onSelect: setSelectedId }))))

      const toastView = toast ? h('div', { style: { position: 'absolute', bottom: '18px', left: '50%', transform: 'translateX(-50%)', background: 'var(--dsw-alias-bg-overlay)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', padding: '6px 12px', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', zIndex: 20, boxShadow: '0 6px 20px rgba(0,0,0,0.18)' } }, toast) : null

      const createView = createOpen ? h(CreateDialog, { t, busy, onClose: () => setCreateOpen(false), onCreate: createTask }) : null

      const detailView = selected ? h(Detail, {
        ctx, t, task: selected, docs, busy,
        onClose: () => setSelectedId(null),
        onStatus: (task, to, note) => { void statusAction(task, to, note) },
        onStart: (task) => { void startTask(task) },
        onNewSession: (task) => { void newSession(task) },
        onOpenSession: openSession,
        onUnbind: (task) => { void unbind(task) },
        onSaveDoc: saveDoc,
        onAppendProgress: appendProgress,
      }) : null

      const milestones = data?.milestones ?? []
      useEffect(() => {
        if (milestones.length === 0) return
        const first = milestones[0]
        setMsRepo((current) => (current === '' ? first.repo : current))
        setMsNumber((current) => (current === '' ? String(first.number) : current))
      }, [milestones])

      const syncMilestone = async (target) => {
        if (!workspaceId || msBusy) return
        const repoValue = typeof target?.repo === 'string' && target.repo !== '' ? target.repo : msRepo.trim()
        const numberValue = Number.isInteger(target?.number) ? target.number : Number(msNumber)
        if (repoValue === '' || !Number.isInteger(numberValue) || numberValue <= 0) { setMsError(t('actionFailed')); return }
        setMsBusy(true)
        setMsError('')
        try {
          await apiAction(workspaceId, 'milestone.sync', { repo: repoValue, number: numberValue }, data?.revision)
          await load()
          setToast(t('milestoneSynced'))
        } catch (reason) {
          setMsError(reason?.message ?? t('actionFailed'))
        } finally {
          setMsBusy(false)
        }
      }
      const planMilestone = async (target) => {
        if (!workspaceId) throw new Error(t('actionFailed'))
        const body = await apiAction(workspaceId, 'milestone.plan', target, data?.revision)
        await load()
        setToast(t(target?.clear === true ? 'milestonePlanCleared' : 'milestonePlanSaved'))
        return body
      }
      const clearMilestoneView = async (target) => {
        if (!workspaceId || msBusy) return
        setMsBusy(true)
        setMsError('')
        try {
          await apiAction(workspaceId, 'milestone.clear', target ?? {}, data?.revision)
          await load()
        } catch (reason) {
          setMsError(reason?.message ?? t('actionFailed'))
        } finally {
          setMsBusy(false)
        }
      }
      const checkDesign = async () => {
        if (!workspaceId || designBusy) return
        setDesignBusy(true)
        setDesignError('')
        try {
          const body = await apiAction(workspaceId, 'milestone.checkDesign', {})
          setDesignCheck({ checkedAt: body.checkedAt, refs: body.refs ?? {} })
        } catch (reason) {
          setDesignCheck(null)
          setDesignError(reason?.message ?? t('actionFailed'))
        } finally {
          setDesignBusy(false)
        }
      }

      const briefFor = async (wp) => {
        if (!workspaceId) return ''
        try {
          const body = await apiAction(workspaceId, 'milestone.brief', { wp: wp.wp })
          return typeof body.markdown === 'string' ? body.markdown : ''
        } catch (reason) {
          setMsError(reason?.message ?? t('actionFailed'))
          return ''
        }
      }

      const openMilestoneSession = async (wp) => {
        if (!workspaceId) return
        setMsError('')
        try {
          const body = await apiAction(workspaceId, 'milestone.session', { wp: wp.wp })
          if (typeof body.warning === 'string' && body.warning !== '') setMsError(body.warning)
          const sessionId = body.sessionId
          if (typeof sessionId !== 'string') throw new Error(t('saveFailed'))
          const sessions = ctx.get('sessions')
          const conversation = ctx.get('conversation')
          const ui = ctx.get('uiWorkspace')
          if (sessions?.using && conversation?.input?.requestDraftInitialization) {
            await sessions.using(sessionId, { source: 'taskBoard' }, async (ref) => {
              const blank = ref.binding.session.getSnapshot?.().blank
              if (blank !== false && typeof body.markdown === 'string' && body.markdown !== '') {
                conversation.input.requestDraftInitialization(ref.binding, { prompt: body.markdown, whenDraftExists: 'keep' })
              }
              ui?.openSession?.(sessionId)
            })
          } else {
            ui?.openSession?.(sessionId)
          }
          await load()
        } catch (reason) {
          setMsError(reason?.message ?? t('actionFailed'))
        }
      }

      const claimWorktree = async (wp) => {
        if (!workspaceId) return
        setMsError('')
        try {
          const body = await apiAction(workspaceId, 'milestone.claim', { wp: wp.wp, worktree: true })
          const suffix = typeof body.path === 'string' ? ` ${body.path}` : ''
          setToast(`${body.created === false ? t('milestoneWorktreeExists') : t('milestoneWorktreeCreated')}${suffix}`)
          await load()
        } catch (reason) {
          setMsError(reason?.message ?? t('actionFailed'))
        }
      }

      const startWork = async (wp) => {
        if (!workspaceId) return
        setMsError('')
        try {
          const body = await apiAction(workspaceId, 'milestone.start', { wp: wp.wp })
          const warnings = Array.isArray(body.warnings) ? body.warnings.filter((item) => typeof item === 'string' && item !== '') : []
          if (typeof body.worktree?.error === 'string' && body.worktree.error !== '') {
            setMsError(`${t('milestoneWorktreeFailed')}：${body.worktree.error}`)
          } else {
            setMsError(warnings.join('；'))
          }
          setToast(`${t('milestoneSessionOpened')}${body.sessionReused === true ? ` · ${t('milestoneSessionReused')}` : ''}`)
          const sessionId = body.sessionId
          const sessions = ctx.get('sessions')
          const conversation = ctx.get('conversation')
          const ui = ctx.get('uiWorkspace')
          if (typeof sessionId === 'string') {
            let opened = false
            if (sessions?.using && conversation?.input?.requestDraftInitialization) {
              try {
                await sessions.using(sessionId, { source: 'taskBoard' }, async (ref) => {
                  const blank = ref.binding.session.getSnapshot?.().blank
                  if (blank !== false && typeof body.brief === 'string' && body.brief !== '') {
                    conversation.input.requestDraftInitialization(ref.binding, { prompt: body.brief, whenDraftExists: 'keep' })
                  }
                  ui?.openSession?.(sessionId)
                  opened = true
                })
              } catch {
                // Opening the session matters more than seeding its draft.
              }
            }
            if (!opened) ui?.openSession?.(sessionId)
          }
          await load()
        } catch (reason) {
          setMsError(reason?.message ?? t('actionFailed'))
        }
      }

      const milestonePanel = h(MilestoneTab, {
        t, milestones, repo: msRepo, number: msNumber, busy: msBusy, error: msError,
        workspaceId, onReload: () => { void load() }, onToast: (text) => setToast(text),
        designCheck, designBusy, designError, milestoneSessions: data?.milestoneSessions ?? {},
        onRepo: setMsRepo, onNumber: setMsNumber,
        onSync: (target) => { void syncMilestone(target) }, onClear: (target) => { void clearMilestoneView(target) },
        onPlan: planMilestone,
        onCheckDesign: () => { void checkDesign() },
        onBrief: briefFor,
        onOpenSession: (wp) => { void openMilestoneSession(wp) },
        onClaim: (wp) => { void claimWorktree(wp) },
        onStart: (wp) => startWork(wp),
      })

      return h('div', { style: { position: 'relative', height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', boxSizing: 'border-box', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: 1.6 } }, header, tabBar, view === 'board' ? filters : null, view === 'board' ? board : view === 'map' ? mapPanel : milestonePanel, toastView, createView, detailView)
    }

    function TaskChip(props) {
      const { ctx, t, sessionId } = props
      const [state, setState] = useState({ tasks: [], project: null })
      const load = useCallback(async () => {
        if (!sessionId) return
        try {
          const body = await apiGet('/session', { sessionId })
          setState({ tasks: body.tasks ?? [], project: body.project ?? null })
        } catch {
          setState({ tasks: [], project: null })
        }
      }, [sessionId])
      useEffect(() => { void load() }, [load])
      useEffect(() => {
        const onFocus = () => { void load() }
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [load])
      if (state.tasks.length === 0) return null
      const active = state.tasks.find((task) => ACTIVE.has(task.status)) ?? state.tasks[0]
      const originWithSession = active.relation === 'origin' && active.session
      return h('button', {
        type: 'button',
        onClick: () => {
          if (originWithSession) void openSessionWithBrief(ctx, active, state.project?.workspaceId)
          else requestOpenTask(ctx, active.id, state.project?.workspaceId)
        },
        title: active.title,
        style: { display: 'inline-flex', alignItems: 'center', gap: '6px', height: '28px', boxSizing: 'border-box', maxWidth: '220px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', borderRadius: '9999px', padding: '0 10px', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', cursor: 'pointer' },
      },
      h(Icon, { size: 16 }),
      h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, originWithSession ? `${active.id} · ${t('independentSession')}` : `${active.id} · ${statusText(t, active.status)}`),
      state.tasks.length > 1 ? h('span', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, `+${state.tasks.length - 1}`) : null)
    }

    /**
     * The Session header shows the branch; this shows the directory that branch
     * lives in, so a worktree is visible without opening the board.
     */
    function WorktreeDirChip(props) {
      const { t, sessionId } = props
      const [worktree, setWorktree] = useState(null)
      const load = useCallback(async () => {
        if (!sessionId) { setWorktree(null); return }
        try {
          const body = await apiGet('/session', { sessionId })
          setWorktree(body.worktree ?? null)
        } catch {
          setWorktree(null)
        }
      }, [sessionId])
      useEffect(() => { void load() }, [load])
      useEffect(() => {
        const onFocus = () => { void load() }
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [load])
      if (worktree === null) return null
      return h('span', {
        title: `${t('worktreeDir')} ${worktree.path}`,
        style: { display: 'inline-flex', alignItems: 'center', gap: '6px', height: '28px', boxSizing: 'border-box', maxWidth: '260px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-secondary)', borderRadius: '9999px', padding: '0 10px', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
      },
      h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `\u2302 ${worktree.relPath}`))
    }

    /**
     * Session-panel section for the work package this Session is bound to.
     * It is hidden for every Session without a milestoneSessions binding.
     */
    function WorkPackageSection(props) {
      const { t, sessionId } = props
      const [state, setState] = useState(null)
      const [open, setOpen] = useState(false)
      const load = useCallback(async () => {
        if (!sessionId) { setState(null); return }
        try {
          setState(await apiGet('/session', { sessionId }))
        } catch {
          setState(null)
        }
      }, [sessionId])
      useEffect(() => { void load() }, [load])
      useEffect(() => {
        const onFocus = () => { void load() }
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [load])
      const wp = state?.workPackage ?? null
      if (wp === null) return null
      const pr = wp.pr ?? null
      const workspaceId = state?.project?.workspaceId
      const smallText = { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' }
      const openPr = () => { try { window.open(pr.url, '_blank', 'noopener') } catch { /* popup blocked */ } }
      const closed = wp.issue?.state === 'closed'
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '4px 0', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px' } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
          h('span', { style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontWeight: 500 } }, wp.wp),
          h('span', { style: smallText }, `#${wp.issue.number}`),
          h('span', { style: smallText }, wp.milestoneTitle || wp.milestone)),
        h('div', { style: smallText }, `${wp.branch} · ${wp.issue.state}${pr ? ` · PR #${pr.number}` : ''}`),
        pr !== null
          ? h(ActionButton, { onClick: openPr }, t('milestonePrView'))
          : (closed ? null : h(ActionButton, { primary: true, disabled: !workspaceId, onClick: () => setOpen(true) }, t('milestonePrCreate'))),
        open && workspaceId !== undefined
          ? h(PrDialog, {
              key: wp.key, t, workspaceId, wp: { wp: wp.wp, number: wp.issue.number },
              onClose: () => setOpen(false), onReload: () => { void load() },
            })
          : null)
    }

    /**
     * Always-on entry from the Session header to the board panel. The task chip
     * above is contextual (only when the Session already has tasks); this one is
     * the stable navigation path, so a Session with no task still reaches the board.
     */
    function BoardJump(props) {
      const { ctx, t } = props
      const open = () => {
        try {
          ctx.get('layout')?.selectPanel?.('tasks')
        } catch {
          // The board panel is not registered in this deployment; keep the header usable.
        }
      }
      return h('button', {
        type: 'button', title: t('title'), 'aria-label': t('title'), onClick: open,
        style: { display: 'inline-flex', alignItems: 'center', gap: '6px', height: '28px', boxSizing: 'border-box', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', borderRadius: '9999px', padding: '0 10px', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', cursor: 'pointer', whiteSpace: 'nowrap' },
      },
      h(Icon, { size: 16 }),
      h('span', null, t('panel')))
    }

    /** Status → the actions the turn-tail row offers. Mirrors the card menu. */
    const TURN_TAIL_ACTIONS = {
      todo: [{ key: 'start', label: 'start', action: 'start' }],
      in_progress: [
        { key: 'progress', label: 'addProgress', action: 'open' },
        { key: 'review', label: 'submitReview', action: 'status', to: 'review' },
      ],
      blocked: [
        { key: 'unblock', label: 'unblock', action: 'status', to: 'in_progress' },
        { key: 'progress', label: 'addProgress', action: 'open' },
      ],
      review: [
        { key: 'approve', label: 'approve', action: 'status', to: 'done' },
        { key: 'reject', label: 'reject', action: 'reject', danger: true },
      ],
    }

    function TurnTailAction({ children, onClick, disabled, danger, subtle }) {
      return h('button', {
        type: 'button', disabled, onClick,
        style: {
          border: 'none', background: 'transparent', padding: '0 1px', cursor: disabled ? 'not-allowed' : 'pointer',
          color: danger ? 'var(--dsw-alias-state-error-primary)' : subtle ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-brand-primary)',
          fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', opacity: disabled ? 0.55 : 1,
        },
      }, children)
    }

    function TaskTurnTail(props) {
      const { ctx, t, sessionId } = props
      const [state, setState] = useState({ tasks: [], project: null })
      const [notice, setNotice] = useState(null)
      const [busy, setBusy] = useState(false)
      const load = useCallback(async () => {
        if (!sessionId) return
        try {
          const body = await apiGet('/session', { sessionId })
          setState({ tasks: body.tasks ?? [], project: body.project ?? null })
        } catch {
          setState({ tasks: [], project: null })
        }
      }, [sessionId])
      useEffect(() => { void load() }, [load])
      useEffect(() => {
        const onFocus = () => { void load() }
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [load])
      if (state.tasks.length === 0) return null
      const task = state.tasks.find((item) => ACTIVE.has(item.status)) ?? state.tasks[0]
      const workspaceId = state.project?.workspaceId
      const say = (text, tone = 'ok') => setNotice({ text, tone })
      const runStatus = async (to, note) => {
        if (busy || !workspaceId) return
        setBusy(true)
        setNotice(null)
        try {
          await apiAction(workspaceId, 'task.status', {
            id: task.id, to, ...(note === undefined ? {} : { note }), expectedUpdatedAt: task.updatedAt,
          })
          say(t('statusUpdated'))
          await load()
        } catch (reason) {
          if (reason?.code === 'CONFLICT' || reason?.code === 'REVISION_CONFLICT') say(t('taskChanged'), 'error')
          else say(reason?.message ?? t('actionFailed'), 'error')
          await load()
        } finally {
          setBusy(false)
        }
      }
      const startTask = async () => {
        if (busy || !workspaceId) return
        if (task.session) { await runStatus('in_progress'); return }
        setBusy(true)
        setNotice(null)
        try {
          const body = await apiAction(workspaceId, 'session.provision', { id: task.id, start: true })
          if (body.result?.sessionError) throw new Error(body.result.sessionError)
          say(t('statusUpdated'))
          await load()
        } catch (reason) {
          say(reason?.message ?? t('actionFailed'), 'error')
        } finally {
          setBusy(false)
        }
      }
      const rejectTask = async () => {
        if (busy) return
        const value = window.prompt(t('rejectReason'), '')
        if (value === null) return
        const note = value.trim()
        if (note.length === 0) return
        await runStatus('in_progress', note)
      }
      const openTask = () => requestOpenTask(ctx, task.id, workspaceId)
      const actionFor = (spec) => {
        if (spec.action === 'open') return openTask
        if (spec.action === 'start') return () => { void startTask() }
        if (spec.action === 'reject') return () => { void rejectTask() }
        return () => { void runStatus(spec.to) }
      }
      const actions = (TURN_TAIL_ACTIONS[task.status] ?? []).map((spec) => h(TurnTailAction, {
        key: spec.key, disabled: busy, danger: spec.danger === true, onClick: actionFor(spec),
      }, t(spec.label)))
      actions.push(h(TurnTailAction, { key: 'open', subtle: true, onClick: openTask }, t('openTask')))
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', minHeight: '28px', boxSizing: 'border-box', padding: '4px 2px', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' } },
        h(Icon, { size: 16 }),
        h('span', { style: { color: 'var(--dsw-alias-label-primary)' } }, `${task.id} · ${statusText(t, task.status)}`),
        ...actions,
        task.relation === 'origin' && task.session ? h(TurnTailAction, { key: 'session', subtle: true, onClick: () => { void openSessionWithBrief(ctx, task, workspaceId) } }, t('independentSession')) : null,
        notice ? h('span', { role: 'status', 'aria-live': 'polite', style: { color: notice.tone === 'error' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-tertiary)' } }, notice.text) : null)
    }

    return {
      inject: ['slots', 'locale'],
      __test: { buildTaskBrief, parseTaskDocSections, fetchTaskDocs, openSessionWithBrief, readStoredWorkspace, rememberWorkspace, readStoredView, rememberView, selectWorkspace, MilestoneTab,
        turnTailActions: (status) => TURN_TAIL_ACTIONS[status] ?? [], BoardJump, WorktreeDirChip, WorkPackageSection, PrDialog },
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('taskBoard', { en: DICT.en, zh: DICT.zh, ja: DICT.en, es: DICT.en, fr: DICT.en, de: DICT.en, ru: DICT.en, pt: DICT.en }), 'task-board: locale')
        const t = ctx.locale.bind('taskBoard')
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: 'tasks', locale: 'taskBoard',
          inject: () => ({ ctx, t }),
        }, BoardPanel))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'tasks', order: 20, locale: 'taskBoard',
          label: () => t('panel'),
        }, Icon))
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities', id: 'task-board-jump', order: -6, locale: 'taskBoard',
          inject: () => ({ ctx, t }),
        }, BoardJump))
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities', id: 'task-board-chip', order: -4, locale: 'taskBoard',
          inject: (sessionId) => ({ ctx, t, sessionId }),
        }, TaskChip))
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities', id: 'worktree-dir-chip', order: -3, locale: 'taskBoard',
          inject: (sessionId) => ({ t, sessionId }),
        }, WorktreeDirChip))
        ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({
          name: 'conversation.session.panel.section', id: 'task-board-work-package', order: 50, locale: 'taskBoard',
          label: () => t('milestonePrSection'),
          inject: (sessionId) => ({ t, sessionId }),
        }, WorkPackageSection))
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail', id: 'task-board-turn-tail', order: 30, locale: 'taskBoard',
          inject: (sessionId) => ({ ctx, t, sessionId }),
        }, TaskTurnTail))
      },
    }
  },
})
