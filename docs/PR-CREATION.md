# 工作包 PR 交付 — 详细技术方案

> 状态：**已实施（P1/P2 核心路径）**。基线：`feat/milestone-tab` @ `b5f7c94`。
> 产品结论：**手动确认的一键创建 PR**。入口在 Milestone WP 卡片和绑定该 WP 的 Session 面板；不自动开 PR。
> 运行环境事实：DSH 0.3.0-rc.5，Change requests & worktrees bundle 已启用；`gh` 已用于 milestone sync。

## 0. 一句话

**两个入口 → 只读 `milestone.prPlan`（预检 + 预填）→ 同一个确认面板 → 一次确认 → 服务端复检 → push 分支 → `gh pr create` → 记录 PR 链接 → 交给 DSH forge 面板。**

这不是一个“检测到完成就自动开 PR”的功能。自动执行、自动 commit、force push、rebase、merge 都不在范围内。

## 1. 决策摘要

1. **只有用户点击可以写 GitHub。** 不注册 agent 写工具；不监听 goal complete；Agent 无法触发创建。
2. **入口只有两个。** Milestone WP 卡片和绑定的 Session 面板；两处都只打开同一个确认面板，不各做一套流程。
3. **先计划，后执行。** `milestone.prPlan` 只读，返回可编辑的标题/正文和逐项预检结果；`milestone.prCreate` 用服务端一次性 planId 执行，并在写之前重新核对世界。
4. **默认 Draft PR。** 用户可以在面板里取消勾选，但默认是草稿；插件不会自动 mark ready、merge 或删除分支。
5. **不自动 commit。** 工作区必须干净；未提交改动只阻挡，不替用户提交。不 force push；不自动 rebase/merge。
6. **PR 链接是本地指针，不是状态副本。** `board.json` 只存 `{ number, url, createdAt }`；PR 状态、checks、review 仍由 GitHub / DSH forge 面板显示。
7. **复用 DSH forge。** 创建成功后，若 `forgeSession` 可用，best-effort 调用 `track(session, url)`，让 DSH 原生 Change requests 面板直接显示这条 PR；插件不再造 PR 详情页。

## 2. 范围变化与现状

当前 `milestone.start` 到“worktree + Session + brief”为止，代码中没有任何创建 PR 的逻辑。Goal complete 只是 Session 内的 Agent 行为，插件不会监听它。

当前插件把“写 GitHub”列为 non-goal。本方案是有边界的例外：

- **允许**：`git push` 当前 WP 分支，`gh pr create` 创建 PR；
- **仍然不允许**：写 issue、标签、review 评论，关闭/重开 issue，自动 merge，自动删除分支。

DSH 0.3.0-rc.5 的 forge 能力已经提供：

- `ctx.forge` provider registry（GitHub / GitLab）；
- `ctx.forgeSession`（Session 与 change request 的绑定）；对 Session 内 bash 里执行的 `gh pr create` 会自动发现；
- Forge 面板：checks、diff、review、merge 等 UI；
- Changes 面板里的原生 **Create change request** 按钮。

最后这个按钮**只是**向当前 Session 输入框插入一句 `为本会话的变更创建变更请求`，用户还要发送，然后依赖 Agent 自己执行 `gh`。它没有 WP 上下文、没有预检、没有可确认的标题/正文/base 预览，不是本方案里的一键创建。本方案保留它不管，但在 WP 绑定 Session 中增加一个明确归属“工作包”的入口。

DSH 0.3.0-rc.5 的 `forge` service **没有**创建 change request 的 API，所以创建由本插件的 host action 完成；详情与审查继续看 DSH 面板。

## 3. 术语与事实源

- **key**：`${milestoneKey(snapshot)}:${wp}`，例如 `shekharreed/appbase#1:AL1-EXIT-01`。与 `milestoneSessions` 使用同一套 key。
- **branch**：`row.branch`，即 `wp/${workPackageSlug(wp)}`，例如 `wp/al1-exit-01`。
- **base**：PR 的目标分支名，例如 `main`；不是 issue 的 `designRef`（设计分支）。设计分支在开工时最多被合入 worktree，绝不能当成 PR base。
- **PR link**：本地 `milestonePrs[key]`，只含编号、URL、创建时间。
- **plan**：`milestone.prPlan` 产生的一次性内存快照 + token；不落盘，不跨进程。

事实源：

| 事实 | 来源 |
|---|---|
| issue / WP 契约 / DoD / write[] / issue 状态 | `board.milestones` 中的 GitHub 快照（同步后） |
| 当前 head、分支、干净、提交数、diff | worktree 的真实 git 状态 |
| PR 是否存在、是否 Draft、URL | GitHub（`gh pr list` / `gh pr create`） |
| PR 的后续状态 / checks / review | GitHub；展示交给 DSH forge 面板 |
| 本地 PR 指针 | `board.milestonePrs` |

## 4. 数据模型

### 4.1 `board.json` 新增 `milestonePrs`

```json
{
  "milestonePrs": {
    "shekharreed/appbase#1:AL1-EXIT-01": {
      "number": 99,
      "url": "https://github.com/shekharreed/appbase/pull/99",
      "createdAt": "2026-12-24T12:39:30.000Z"
    }
  }
}
```

- 可选字段；旧 board 缺失时 normalize 为 `{}`。**不 bump `BOARD_VERSION`**。
- `normalizeMilestonePrs(value)`：与 `normalizeMilestoneSessions` 同样宽容；非对象、无有效 `number`（正整数）或无字符串 `url` 的条目直接丢弃，绝不因糟数据把 board 读坏。
- `url` 只接受本仓库 GitHub PR URL 的形状（`https://github.com/<owner>/<name>/pull/<number>`）；`https` 必须是字面量。更多 provider 是后续事项。
- 不存 title、headSha、Draft、state、checks、review。**这些是 PR 的当前状态，不是可缓存的本地事实。**
- `setMilestonePr(board, key, { number, url, createdAt })` / `clearMilestonePr(board, key)`：与 session 写入一样 bump `revision`。
- `milestone.clear` 移除该 milestone 前缀的 PR links（和它移除 plan 一样）；不改变现有 session 绑定行为。
- normalizeBoard 中新增 `milestonePrs: normalizeMilestonePrs(raw.milestonePrs)`；emptyBoard 初始化为 `{}`。

### 4.2 投影

`TaskBoardService.projected()` 为每个 WP row 附带：

```js
pr: board.milestonePrs[`${milestoneKey}:${wp}`] ?? null
```

不给 `milestoneView()` 增加 PR 依赖；它是纯 issue 派生层。`state` 的 GET 路径**不访问网络**；未记录的 PR 不主动发现。

`GET /api/task-board/session?sessionId=...` 的既有响应增加一个可选 `workPackage`（供 Session 面板）：

```json
{
  "workPackage": {
    "key": "shekharreed/appbase#1:AL1-EXIT-01",
    "wp": "AL1-EXIT-01",
    "milestone": "shekharreed/appbase#1",
    "milestoneTitle": "AL1",
    "issue": { "number": 51, "state": "open", "title": "…" },
    "branch": "wp/al1-exit-01",
    "pr": { "number": 99, "url": "…" }
  }
}
```

没有绑定时为 `null`；在服务端从 `milestoneSessions` 反向查 sessionId，而不是从目录名猜。

## 5. 模块边界

| 文件 | 责任 |
|---|---|
| `src/core/pr.js`（新） | 纯函数：PR key、默认标题、正文模板、write-set 匹配、plan 结果的纯校验。无 Host import。 |
| `src/core/board.js` | `normalizeMilestonePrs` / `setMilestonePr` / `clearMilestonePr`，emptyBoard / normalizeBoard / clearMilestone 接入。 |
| `src/host/pull-request.js`（新） | 固定 argv 的 git/gh 读操作和写操作：采集事实、ls-remote、push、`gh pr create`、`gh pr list`、`gh auth status`。 |
| `src/host/service.js` | `milestonePrPlan()` / `milestonePrCreate()` 的编排、内存 plan、预检、锁、链接落盘、forgeSession.track。 |
| `src/host/api.js` | `/api/task-board/action` 的 `milestone.prPlan` / `milestone.prCreate` case。 |
| `src/host/worktree.js` | 复用现有 `inspectWorktree`、`lockWorktree` 语义；不复制 worktree 规则。 |
| `client.js` | `PrDialog` 共享组件、WP 卡片入口、Session 面板 section、i18n keys。 |
| `test/pr.test.js`（新）等 | 见 §11。 |

不新增运行时依赖。`gh` 是既有依赖（milestone sync 已需要），v1 只支持 GitHub 托管、`github.com` host；其他 remote 在 plan 阶段 `remote-mismatch` 阻挡。

## 6. `milestone.prPlan` — 只读计划

### 6.1 请求

```jsonc
{
  "action": "milestone.prPlan",
  "workspaceId": "…",
  "payload": {
    "wp": "AL1-EXIT-01",
    "base": "main",          // 可选；默认仓库 default branch
    "refreshBase": false     // 可选；显式刷新 local remote-tracking refs
  }
}
```

- `wp` 必须能在已链接 milestone 中找到，否则 `not_found`（与其它 milestone action 一致）。
- `base` 必须先过 safe-ref（`^[A-Za-z0-9._/-]+$`、无 `..`、不以 `-` 开头）。
- `refreshBase:true` 只做 `git fetch --no-tags origin refs/heads/<base>:refs/remotes/origin/<base>` 更新 remote-tracking ref；不 checkout、不 merge、不动工作区。这是 plan 唯一的副作用，由用户点“刷新基线”显式触发。

### 6.2 响应骨架

```jsonc
{
  "wp": "AL1-EXIT-01",
  "milestoneKey": "shekharreed/appbase#1",
  "issue": { "number": 51, "state": "open", "title": "[WP] AL1-EXIT-01 · …" },
  "sessionId": "session-50aa2cce…",
  "worktree": { "path": "/…/.dsh/worktrees/al1-exit-01", "relPath": ".dsh/worktrees/al1-exit-01" },
  "branch": "wp/al1-exit-01",
  "base": { "name": "main", "default": true, "ref": "origin/main", "sha": "…", "stale": false },
  "bases": ["main", "release"],
  "head": { "sha": "…", "detached": false },
  "push": { "needed": true, "remoteSha": null },
  "commits": { "count": 3, "sample": [{ "sha": "…", "subject": "…" }] },
  "files": {
    "changed": 12, "additions": 123, "deletions": 45,
    "sample": [{ "status": "M", "path": "docs/…" }],
    "outsideWriteSet": ["scripts/…"]
  },
  "blocked": [],
  "warnings": [{ "code": "outside-write-set", "message": "1 changed file is outside write[]" }],
  "existingPr": null,
  "eligible": true,
  "title": "AL1-EXIT-01 · …",
  "body": "Closes #51\n\n## Summary\n…",
  "draft": true,
  "planId": "pr_…",
  "expiresAt": "2026-12-25T…Z"
}
```

- 有 blocker 时 `eligible:false`、`planId:null`；仍返回 blocker、warnings 与可行部分（例如可能没有 head）。
- `push.needed` 只是预检时对远端分支的判断，供按钮文案用；`prCreate` 会在锁内重新核对，不信任该布尔值。
- `blocked[]` / `warnings[]` 元素结构 `{ code, message, details? }`，code 是稳定契约。
- `commits.sample` 最多 30 条；`files.sample` 最多 50 条；`bases` 最多 100 条。`outsideWriteSet` 最多列 50 条并给总数。
- 只有 `blocked.length === 0` 才发 `planId`；`expiresAt` 为 ISO 时间（TTL 15 分钟，见 §7.3）。
- **不把 plan 的 `blocked` 变成 HTTP error。** 计划本身成功，自带“不能创建”的原因；只有参数错误（无此 wp、wp 为空）才是 4xx。

### 6.3 预检：blocker（任一即禁止创建）

| code | 判定 |
|---|---|
| `issue-closed` | `issue.state === 'closed'` |
| `no-session` | `board.milestoneSessions[key]` 不存在 |
| `session-missing` | `sessions.get(sessionId)` 不存在 |
| `session-running` | `agents.get(sessionId)?.status === 'running'` |
| `worktree-missing` | `worktreePathFor(project, slug).path` 不存在 |
| `not-a-worktree` | `inspectWorktree().registered !== true` / `toplevel` 不匹配 |
| `worktree-unreadable` | `inspectWorktree` 失败，或 `statusOk !== true` |
| `session-outside-worktree` | `sessionDirectory(sessionId)` 不在该 worktree（realpath 前缀或相等） |
| `branch-mismatch` | HEAD detached，或 `head.branch !== row.branch` |
| `dirty` | `git status --porcelain=v1 --untracked-files=all` 非空（ignored 不算） |
| `no-commits` | `rev-list --count <baseRef>..HEAD` 为 0，或无 merge-base |
| `base-unresolved` | 仓库 default branch 取不到，或本地没有 `refs/remotes/origin/<base>` |
| `remote-mismatch` | `git remote get-url origin` 解析出的 `owner/name` 与 `snapshot.repo` 不一致 |
| `remote-diverged` | 远端已有该分支，但远端 sha 既不是本地 HEAD，也不是本地 HEAD 的祖先（不能 fast-forward 推） |
| `auth-unavailable` | `gh auth status --hostname github.com` 非 0，或找不到 `gh` |
| `pr-exists` | GitHub 上此 head branch 已有 PR（返回 `existingPr` 与链接，不发放 planId） |

`pr-exists` 是 blocker，但 UI 把它显示成 **查看 PR**，不是错误。

### 6.4 预检：warning（必须显式确认）

| code | 判定 | 要求 |
|---|---|---|
| `outside-write-set` | 变更文件路径不匹配 `issue.write[]` 的任一条 pattern（`path.matchesGlob`，POSIX 路径）；路径先规范化 | 面板有确认框，`prCreate` 必须收齐 `acknowledgedWarnings` |
| `base-stale` | `git ls-remote origin refs/heads/<base>` 与本地 `origin/<base>` sha 不同 | 提示可刷新；刷新后重新 plan |

warning 不阻挡，但 `prCreate` 会按当前事实重算 warnings：缺少必需确认 → `invalid_input`；确认之后当前集合又变了 → `conflict`（“确认后状态又变了，请重新检查”）。

### 6.5 判定顺序

1. `findWorkPackage` → key / issue / row。
2. 基础资格：issue 状态、session 绑定、Session 存在与空闲。
3. 路径与 git：worktree 存在、已注册、Session cwd 一致；再查 branch / dirty / base / commits / remote / diff。
4. GitHub：auth、default branch、head PR 查询、remote branch sha。
5. 纯函数生成 title/body、write-set 警告。
6. 只有无 blocker 才生成内存 plan 并返回 planId。

所有 git 读命令都要带 `-C <worktree>`（不是源检出）；gh 命令带显式 `--repo`，不依赖当前目录的 remote。

### 6.6 `existingPr`

`gh pr list --repo <repo> --head <branch> --state all --limit 20 --json number,url,state,isDraft,headRefOid,baseRefName` 的结果：

- 有 OPEN：作为 `existingPr` 返回，阻止创建；UI 改显 `查看 PR #N`。
- 有 MERGED：同样展示并阻挡；“已完成”提示。
- 有 CLOSED 未合并：同样返回；是否允许再开新 PR 不在 v1（需要用户先在 GitHub 处理）。

`milestonePrs` 有本地记录但 live lookup 失败时，不能宣称“已有 PR 可用”；本地链接照常展示，但 plan 因 `auth-unavailable` 不能创建。

## 7. `milestone.prCreate` — 一次确认后的写入

### 7.1 请求与响应

```jsonc
{
  "action": "milestone.prCreate",
  "workspaceId": "…",
  "payload": {
    "wp": "AL1-EXIT-01",
    "planId": "pr_…",
    "title": "AL1-EXIT-01 · …",
    "body": "Closes #51\n…",
    "draft": true,
    "acknowledgedWarnings": ["outside-write-set"]
  }
}
```

```jsonc
{
  "ok": true, "created": true, "wp": "AL1-EXIT-01",
  "pr": { "number": 99, "url": "https://github.com/…/pull/99", "isDraft": true },
  "sessionId": "session-50aa2cce…",
  "revision": 12,
  "warnings": []          // link 已保存但 forge track 失败等，用 warning 说明
}
```

字段约束（服务端校验，不信任客户端）：

- `title`：trim 后 1–256 字符。
- `body`：原文 ≤ 64 KiB UTF-8；允许空正文但 UI 默认不空。
- `draft`：`true` 是默认；只有显式 `false` 才创建 Ready PR。缺省按 `true` 处理。
- `base` 不在 create payload 里；改 base 必须重新 `prPlan`，不能绕过预检。
- `acknowledgedWarnings`：字符串数组，必须覆盖 live 重新计算的 warnings code 集合；没有 warnings 时可省略。

### 7.2 执行顺序

1. 校验 `wp`/`planId`/title/body；`prunePrPlans()`。
2. 查 plan：存在、workspaceId 相同、未过期、未消费。**立即标记 consumed**。
3. 取 `lockWorktree(worktreePath)`（与 reclaim/创建 worktree 同一把 per-path 锁；避免中途被回收）。
4. 重读 board，重新 `findWorkPackage`，再跑一遍 §6.3 的 live preflight；blocker 必须为空。
5. 核对 plan 指纹：head sha、base name/sha、sessionId、worktree realpath、issue number、warnings 集合必须与 plan 一致；不一致 → `conflict`，不做任何 git/gh 写。
6. live `gh pr list --head <branch>`：若已有 PR，返回 `conflict` 带 `details.pr`（UI 显示链接并刷新），不 push。
7. 若远端分支：
   - 不存在 → 需要 push；
   - 等于本地 HEAD → 跳过 push；
   - 是本地 HEAD 的祖先（已 push 的旧提交）→ 需要 push（fast-forward）；
   - 其他 → 在第 4 步已被 `remote-diverged` 阻挡。
8. 需要时执行：
   `git -C <worktree> push --set-upstream origin refs/heads/<branch>:refs/heads/<branch>`
   **绝不** `--force` / `--force-with-lease` / 删除远端分支。
9. 执行：
   `gh pr create --repo <repo> --head <branch> --base <base> --title <title> --body-file - [--draft]`
   body 通过 stdin 传入；所有参数是 argv 数组，**不经过 shell**。绝不 `--fill`（它可能引入未经确认的正文）、不带 `--auto-merge` 之类参数。
10. 从 stdout 解析第一个本仓库 PR URL（`/pull/<n>`），得到 `number`/`url`；必要时 `gh pr view <url> --json number,url,state,isDraft,headRefOid` 复核。
11. `withBoard` 写 `milestonePrs[key]`（不传 expectedRevision；这是刚确认成功的事实，不能因 UI 旧 revision 丢掉这个写入）。失败不抹掉刚创建 PR 的成功：返回 success + `link-not-saved` warning。
12. 若 `ctx.get('forgeSession')` 和 Session 对象可用：`forgeSession.track(session, url)`；失败仅 warning `forge-track-failed`。不依赖 forge 是否启用。
13. 返回 `created:true`、pr、当前 revision、warnings。

### 7.3 幂等与失败

- **重复点击**：同一 `planId` 第二次使用 409；UI 在提交期间禁用按钮。若第一次实际成功，重新 plan 会查到 `existingPr` 并显示 `查看 PR`。
- **并发同 WP**：`lockWorktree` 串行化；后到者会在拿到锁后重读“已有 PR”。
- **plan 过期**：TTL 15 分钟，最多同时 20 个；`prunePrPlans()` 在每次 plan/create 调用时清理旧项。过期/已消费/别的 workspace → `conflict`（“计划已失效，请重新检查”）。
- **确认后世界变化**：任何 blocker 新增、head/base/session/worktree 变化或新 warning → `conflict` 带 `details`；**零写入**，UI 自动重新 plan。
- **push 失败**：`unavailable`，details `{ stage: 'push' }`；没有 PR、没有 board 写入。
- **push 成功但 `gh pr create` 失败**：`unavailable`，details `{ stage: 'create', pushed: true }`；不自动回滚（回滚需要强推，违背原则）。UI 显示“分支已推送，PR 未创建”，再次 plan 时分支已在远端（`same`）便不会再 push，只创建 PR。
- **`gh pr create` 超时但其实已创建**：重试前一定重新 `prPlan` 用 `gh pr list --head` 查；有 PR 就显示链接，不会创建第二个。
- **`gh pr create` 报已存在**：catch 后重新 lookup；命中则返回 `conflict` `details.pr` 或 `reused` 语义；绝不重复创建。
- **链接写入失败**：PR 已成功，`ok:true` + warning；之后 plan 仍可从 GitHub 查到。**成功不能被一次本地写盘失败改写成失败。**
- **UI 不发送 expectedRevision 来约束 create**：`withBoard` 保存链接时取最新 board。PR 已经创建的事实不能被一个过期 UI revision 拒绝。

### 7.4 错误码映射

沿用现有 `BoardError` / API 映射：

- `invalid_input` → 400：缺 wp/planId、title 超长、body 太大、`acknowledgedWarnings` 缺；
- `not_found` → 404：wp 不在已链接 milestone；
- `conflict` → 409：plan 过期/消费/跨 workspace、world drift、已有 PR、warnings 变化；
- `unavailable` → 502：gh 缺失/失败、git push 失败、timeout；
- `details.stage` 区分 `push` / `create`，`details.pushed` 表明是否已经 push。

## 8. PR 标题与正文

放在 `src/core/pr.js` 的纯函数 `buildPrDraft({ snapshot, issue, row, baseName, isDefaultBase })`；无 I/O、可单测。

**标题**：`issue.title` 去掉 `[WP] ` 前缀，与 Session 标题的 `workPackageTitleBody` 同规则；例如

```text
AL1-EXIT-01 · AL1 decision report: Go/Pivot/Kill for H1 and H2 with run evidence
```

**正文**（默认）：

```md
Closes #51

## Summary

<!-- 1–3 句：改了什么、为什么。 -->

## Verification

<!-- 只列真实执行过的命令与结果；不要替用户打勾。 -->

## Definition of Done

- [ ] pnpm check:docs
- [ ] pnpm verify
- [ ] owner sign-off on

## Design and scope

- WP: AL1-EXIT-01
- Design: docs/architecture/plans/ARCH-LOOP-EXECUTION-PLAN.md · §14
```

- 默认 base 是仓库 default branch 时首行 `Closes #N`；自定义 base 时用 `Refs #N`，避免合并后误以为 issue 会被自动关闭。
- DoD 项来自契约 `issue.dod[]`，全部初始为未勾选；`write[]` 不铺满正文（太长），但在预检里与 changed files 比对并警告。
- 不根据提交信息自动写“已通过测试”之类的断言；`Summary` 与 `Verification` 留给用户编辑。
- 没有 `dod` 时省掉 `Definition of Done` 段；没有 design 时省掉对应行。
- 正文默认长 ≤ 64 KiB；超长时在 plan 中给 `body-truncated` warning，UI 展示截断说明，用户可删减。
- 不自动沿用仓库 `.github/PULL_REQUEST_TEMPLATE.md`（v1 不做；模板叠加是后续增强）。
- 不写入任何 HTML/远端可执行内容；纯文本 md，展示时按文本处理。

## 9. 客户端设计

### 9.1 共享组件与状态

新增一个共享 `PrDialog`（client.js；`__test` 暴露给渲染测试），不新增独立顶层面板。两个入口都持有 `{ wp }` 并打开它：

```text
idle → planning → blocked
                ↘ ready → creating → created
                              ↘ error（可重新 plan）
```

- 打开时先调用 `milestone.prPlan`；loading 期间显示“检查中…”。
- `blocked`：显示 blocker 列表与“为什么还不能创建”，不显示可点的确认按钮。
- `ready`：显示 base（可切换，切换即重新 plan）、目标分支、head sha、commit / 文件摘要、warnings（有则必须勾选确认）、标题输入框、正文 textarea、`Draft PR` 复选框（默认 checked）。
- 提交按钮文案根据是否已推送：`推送并创建草稿 PR` / `创建草稿 PR`；提交中禁用并显示“正在创建…”，期间不能关闭（避免误以为取消）。
- 成功：在同处显示 PR #N 链接和 `查看 PR`，同时通知列表/面板 reload；若 response 有 warnings（link 未保存 / forge track 失败）照实显示，不报失败。
- 409 `conflict`：toast + 自动重新 `prPlan`；用户重新看事实后再点。
- 任何错误不自动重放 write；按钮可重新点前必须先刷新 plan。
- 同一时刻只允许一个 PrDialog 在流程中；组件内 `busy` guard 防双提交。

### 9.2 Milestone 卡片入口

在现有 `cardOf` 的底部操作区加：

```text
[继续] [创建 PR…] [▾ 更多]
```

- **直接显示条件（便宜、无需新的 git 探测）：**
  `wp.state !== 'closed' && bound !== undefined && worktree.exists === true && wp.pr == null`
  这只是“候选态”，不代表预检已过；点击后由 `prPlan` 给出真实 blocker。
- `▾ 更多` 里的 `创建 PR…`：对非 closed WP 始终保留；点击同一个 `prPlan`。这样没有 worktree/session 的 WP 也能看到“为什么不能创建”。
- 有 `wp.pr` 时，行内/操作区改为 `PR #99` + `查看 PR`，不再显示创建入口。
- 行内增加一行 `PR：未记录`（或 `PR #99`）。未记录的 PR 不能断言“未创建”，因为可能是用户在插件外创建的。
- **不要**为“可提交 PR”新增人工状态字段；可见按钮只由上述派生事实决定。
- 主按钮仍是 `开工` / `继续` / `查看会话`，PR 是次要入口；不从默认顺序中挪走主按钮。closed WP 的更多菜单不改，保留查看会话 / 复制 brief。
- 不往每条 WP 上直接放“确认创建”按钮；卡片只开确认面板。

### 9.3 Session 面板入口

在 `conversation.session.panel.section` 注册一个新 section：

- `id: task-board-work-package`，`order: 50`（环境 section 为 0，forge change-requests 为 100），label `工作包` / `Work package`。
- 仅当 `/api/task-board/session` 的 `workPackage != null` 时显示（即该 Session 确实在 `milestoneSessions` 里绑定到了 WP）；不凭 cwd 猜、不在 subagent Session 显示。
- 注册时沿用现有 slot 写法，以 `inject: (sessionId) => ({ ctx, t, sessionId })` 注入；section 自己读取 `/api/task-board/session`，不新增顶层 tab。
- 内容：

```text
工作包
AL1-EXIT-01 · #51 · AL1
wp/al1-exit-01 → main · 3 commits ahead · clean
[创建 PR…]
```

- 无 PR：按钮 `创建 PR…`（打开同一个 PrDialog）；有 PR：`查看 PR`。
- closed WP：不提供创建，只显示 issue 状态与 PR 链接。
- 这个 section 不替代 DSH forge 的 Change requests section；原生 `创建变更请求` 按钮继续存在但仍是通用 prompt，不合并到本流程。文案带“工作包”上下文以示区别。
- 不在 header utility、composer、turn tail 再增加入口。

### 9.4 客户端数据

- `MilestoneTab` 的 `data.milestones[].wps[].pr` 已由 state 返回；无需额外每次请求。
- Session 面板复用已有 `/api/task-board/session`（已包含 `project`、`worktree`），扩展 `workPackage` 和 `pr`；现有 TaskChip / WorktreeDirChip 不受影响。
- 所有标签加进 `client.js` 内嵌的 `DICT.en` / `DICT.zh`（现有的 milestone 文案也在其中，不放 `locale/*.json`）。
- 链接用 `window.open(url, '_blank', 'noopener')`（同现有 map 链接做法）；不把 URL 拼进 HTML。
- `onReload` / session load 成功后刷新；不依赖轮询获取 PR 状态（状态在 DSH forge 面板看）。

## 10. 安全与边界

- **新外部写入的边界**：新增的是“用户点击后的分支 push + PR create”。不写 issue、不做 review、不 merge、不删分支。
- **固定 argv，无 shell**：git/gh 全部 `execFile` 参数数组；title/body 正文只能通过 stdin（`--body-file -`），不能拼到 shell 或 URL。
- **服务端重算路径**：不接受客户端传 worktree path / branch / repo / base sha；全部从 board + `worktreePathFor` 重算并用 realpath 确认。
- **worktree 身份**：按现有 `inspectWorktree` 校验 registered、toplevel、head sha/branch、clean；发现任何变化就 conflict，不写。
- **不 force**：push 只做 fast-forward；`remote-diverged` 时停止并让用户自己处理。
- **不绕过 plan**：`prCreate` 必须带有效 planId；title/body 只影响显示文本，不改变目标坐标。base 只能通过重新 plan 改。
- **Token 与容量**：plan 内存 TTL 15 分钟、最多 20 个、一次性；`prunePrPlans()` 常态清理；响应带上限（§6.2）。
- **权限**：沿用 `/api/task-board/action` 的 owner-authenticated 入口；没有新增公开路由。`prCreate` 只由 UI 的 HTTP action 调用，v1 不注册任何 agent tool。
- **对外依赖**：仅 GitHub.com + 已登录 `gh` + origin 与已链接 repo 完全一致。fork / 其他 host / 不同 owner 一律 block，避免推到用户没确认的仓库。
- **PR 状态不缓存**：`milestonePrs` 只存指针；不渲染 check 结论、不自动 merge、不自动 mark ready。PR title/body 是用户可改文本。
- **不自动 commit**：dirty 是 blocker；不能用 reset/checkout 消掉未提交修改。
- **泄露边界**：plan 响应只包含契约/标题/路径等已在 board 的数据；不返回 git 环境变量、凭证、gh token。

## 11. 测试计划

### 11.1 纯函数 / 数据模型

| # | 用例 | 断言 |
|---|---|---|
| C1 | `normalizeBoard` 无 `milestonePrs` | 归一为 `{}`，旧 board 可读；空 board 也有该字段 |
| C2 | 糟的 PR record | 非正整数 number/非 URL/非对象被丢弃，不把 board 读坏 |
| C3 | `setMilestonePr` / `clearMilestonePr` | revision +1、幂等语义、clear 只清对应 key |
| C4 | `buildPrDraft` 默认 base | 标题去 `[WP]`、首行 `Closes #N`、DoD 全部 `[ ]` |
| C5 | 自定义 base | 首行 `Refs #N` 而非 `Closes` |
| C6 | DoD / design 缺失 | 对应段落省略，不生成空标题 |
| C7 | write-set 匹配 | exact、`**`、`*`、POSIX 路径；`outsideWriteSet` 去重且样本有 cap |
| C8 | 正文超限 | 默认正文被截断并带 warning，用户可编辑 final |

### 11.2 Host（临时 git repo；假 gh 可执行文件）

| # | 用例 | 断言 |
|---|---|---|
| H1 | plan 的每个 blocker | 每个 code 至少一个 fixture：closed / no session / session running / worktree missing / dirty / branch mismatch / no commits / base unresolved / remote mismatch / auth missing / pr exists |
| H2 | 正常 plan | 只读：board revision、分支、工作区不变；有 planId、warnings、预填 title/body；没有网络外的写 |
| H3 | warning ack | 没有 ack 时 create 400；带齐才允许；新 warning 出现 → 409 |
| H4 | happy path | push 用 `refs/heads/<branch>` 和 `--set-upstream`，无 force；`gh pr create` 带 repo/head/base/draft/`--body-file -`，body 来自 stdin；返回 url/number；写 `milestonePrs`，revision 更新 |
| H5 | 已推送同一 HEAD | 不重复 push，只 create |
| H6 | 已有 open PR | plan blocked `pr-exists`，不发放 planId；create 不复用旧 planId |
| H7 | plan 过期 / 已消费 / 错 workspace | 409，无任何写入 |
| H8 | drift | plan 后改 HEAD / dirty / base sha / sessionId / worktree → create 409 且无 push/gh create |
| H9 | push 成功、gh create 失败 | 502 details stage=create,pushed=true；无 board 链接；不影响分支；再次 plan 不重复 push |
| H10 | gh create 超时但 PR 已存在 | 重新 lookup 命中，不重复创建；返回可展示的链接（或 conflict details.pr） |
| H11 | 并发两个 create 同一 WP | 一把 per-worktree 锁 + 二次重查，最多成功创建一个 PR |
| H12 | `forgeSession.track` / 链接写入失败 | 成功仍返回 PR URL，仅 warning；不把成功改写为失败 |
| H13 | 安全 | 参数含 shell 元字符/prefix `-`/`..` 不进入 argv 注入；只接受 GitHub repo 与安全 branch/base |

### 11.3 API / Client

| # | 用例 | 断言 |
|---|---|---|
| A1 | `milestone.prPlan` / `milestone.prCreate` 路由 | 参数与响应存在；400 / 404 / 409 / 502 映射正确 |
| A2 | `/api/task-board/session` | 绑定 Session 有 `workPackage`，未绑定 null；原字段不丢 |
| U1 | Milestone 卡片 | `pr==null` 且 candidate 时显示 `创建 PR…`；有 pr 则显示 `查看 PR`；closed 无创建 |
| U2 | Session 面板 | 仅 bound session 显示 section；位置在 environment 后、forge 前（order 50）；未绑定不显示 |
| U3 | 两个入口 | 打开同一个 PrDialog；标题/正文/base 一致 |
| U4 | 对话框状态 | loading/blocked/ready/creating/created；blocked 时无确认按钮，creating 防双击，冲突时重新 plan |
| U5 | 文案 | en / zh 所有新 key 存在，无硬编码仅中文键 |
| U6 | 成功刷新 | 成功后卡片从 `创建 PR…` 变 `PR #N` / `查看 PR`，Session section 同步 |
| U7 | status | GET state 不调用 gh/git 网络（没有额外 network calls） |

Host 测试使用临时 bare remote + 临时 repo，`git worktree add` 由测试构造；`gh` 用可注入的 runner 或 PATH 上的 fake cli，**不访问真实 GitHub**。需要验证 fake runner 记录的 argv 与 stdin，而不是只断言结果。

## 12. 分期与验收

**P1（已实施）— 计划和预览**

- `src/core/pr.js`、`milestone.prPlan`、`PrDialog` 的只读预览（标题/正文/base/blockers）、Milestone 入口。
- 用户不点确认也能复制 PR 文案；不改 GitHub。
- 验收：任何 blocker 都能被看懂；不创建 plan 时不产生任何外部写入。

**P2（已实施）— 执行和两个入口**

- `milestone.prCreate`（push + create）、plan token、link 保存与 revision、幂等/失败路径。
- Session 面板 section 与 `/api/task-board/session` 的 `workPackage` 扩展。
- 成功接 `forgeSession.track`；DSH forge 面板能看到新 PR。
- 验收：实现“从 WP 卡片或 Session 面板，点两次完成创建”，失败不重复、不 force、不自动 merge。

**落地记录（2026-12-26）**

- 数据：`normalizeMilestonePrs` / `setMilestonePr` / `clearMilestonePr`，projected 的 WP row 增加 `pr`，`/api/task-board/session` 增加 `workPackage`。
- 纯函数：`src/core/pr.js`（默认标题/正文、write-set 匹配、64 KiB 截断）。
- Host：`src/host/pull-request.js` 的 git/gh 固定 argv 调用；`TaskBoardService.milestonePrPlan` / `milestonePrCreate`（plan TTL、复检、锁、push、create、link、forgeSession.track）。
- Client：共享 `PrDialog`、WP 卡片入口、Session 面板 `conversation.session.panel.section`（order 50）的「工作包」section。
- 测试：`test/pr.test.js` 覆盖 plan 预检、one-shot、drift、push/create 失败、create 重查回收；`api.test.js` / `client-render.test.js` / `client-smoke.test.js` 覆盖路由、入口和文案。
- 实现补充：blocker 多一个 `worktree-unreadable`；`prCreate` 在 `gh pr create` 失败后会按 head 再查一次，命中已有 open PR 就复用其 URL；`prCreate` 的 title/body 大小、warnings 的确认集合都由服务端再校验。
- 尚未做（明确不属于本次）：P3 的自动准备、GitLab/GHE、PR 模板、checks 摘要进入 WP 行。WP 卡片只显示本地链接，不缓存 PR 状态。

**P3（后续）— 增强**

- 若 DSH 后续提供 provider-neutral 的 create API，可替换 `gh` 调用层；
- GitLab / GHE；PR 模板；cheap candidate 精确化；可选“完成后自动准备但不提交”；
- 自动 PR 仍默认关闭，需要单独产品决定。

## 13. 未决问题

1. **自动化的边界**：是否要在 goal complete 后自动弹出“PR 已准备”通知？建议先等 P1/P2 的真实使用数据；即使做也只是准备，不自动提交。
2. **是否需要 agent 的只读 plan tool**：v1 不注册；若要做，也只能让 Agent 看到 blocker/预填，不允许调用 create。
3. **已经 CLOSED 但未合并的旧 PR**：是否允许同一个 `wp/<slug>` 再开新 PR？v1 选择 block + 链旧 PR，交用户处理。
4. **PR 状态展示在卡片上**：v1 只显示本地链接；是否引入 forge 的 checks 摘要进 WP 行（会有额外读取）需要另行决定。
5. **非默认 base 的合并策略**：`Refs #N` 不会自动关 issue；是否要求默认 base 才能创建，或允许自由选 base？本设计允许选，但非默认 base 用 `Refs`。
6. **`refreshBase` 的 fetch 语义**：它只更新 remote-tracking ref，不写工作区。是否需要在 UI 显示“刚才 fetch 了”？当前 UI 只在 stale 警告旁提供按钮。
7. **PR 正文是否由模型润色**：v1 纯模板预填；模型生成 Summary 会引入非确定性/泄漏/额外成本，这个需要单独评审。
