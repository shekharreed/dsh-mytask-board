# Start Work Flow — 落地方案

> 目标：把「准备工作包」从**三个互不知情的按钮**变成**一条幂等、状态自洽的链**。
> 状态：待实施。基线：`feat/milestone-tab` @ `0a62f83`。

## 0. 目标与非目标

**目标**

1. 一次点击完成：建工作区（如需要）→ 建/复用会话 → 注入「知道工作区状态」的简报 → 打开会话。
2. 任何时刻，面板显示的事实与磁盘、`board.json` 一致，不靠本地记忆。
3. 重复点击幂等：不重复建 worktree、不重复建会话、不覆盖非空草稿。
4. 失败可半途收住：工作区建失败仍然能开会话，并把失败原因写进简报和界面。

**非目标**

- 不自动 `git switch` 用户的当前检出（只建 worktree）。
- 不把工作包状态写进本地（GitHub 仍是唯一真相）。
- 不做「自动执行整个 DoD」——那是会话内的事。

## 1. 术语与状态

每个工作包有三个**互相独立**的事实：

| 事实 | 来源 | 可写 | 说明 |
|---|---|---|---|
| 工作区是否存在 | 文件系统（`existsSync`） | 插件（`git worktree add`） | 路径可确定，不需要持久化 |
| 会话绑定 | `board.json` → `milestoneSessions` | 插件 | `repo#n:wp → { sessionId, createdAt }` |
| 简报文本 | 派生（`workBrief`） | 无 | 必须感知前两项 |

派生状态机（不落盘）：

```
IDLE     工作区不存在、无会话绑定
WORKTREE 工作区存在、无会话绑定
SESSION  有会话绑定（工作区可能仍不存在）
```

主按钮的行为完全由这个状态决定。

## 2. 数据与存储

### 2.1 不新增 claim 记录（决策）

**不**在 `board.json` 里记录「谁在什么时候建了哪个 worktree」。理由：

- 路径由约定确定（`<worktreeRoot>/<slug>`），可由 `slug` 重算；
- 「存在与否」是文件系统事实，复制到 json 只会产生第二份真相；
- 已存在的 `../wt-*` 与未来路径并存时，记录反而会给出过期信息。

因此 `board.json` 的 schema **不变**：仍是 `milestones[]` + `milestoneSessions{}`。

### 2.2 新增配置：`worktreeRoot`

放在插件配置（`cordis.patch.yml` 的 `config`），**不**放 `board.json`：

```yaml
- insert:
    - id: task-board
      config:
        worktreeRoot: .dsh/worktrees   # 默认
```

校验（服务端启动与每次使用时都校验）：

- 必须是**相对路径**，不允许 `..`、不允许绝对路径；
- `resolve(project.path, worktreeRoot)` 必须仍在 `project.path` 之内；
- 目录不存在时由创建流程 `mkdir -p`。

### 2.3 为什么默认 `.dsh/worktrees/<slug>`

| 候选 | git status | 会话 cwd 是否在工作区内 | 结论 |
|---|---|---|---|
| `../wt-<slug>`（当前命令） | 干净 | ❌ 工作区外 | 有沙箱/工作区归属风险 |
| `<workspace>/.dsh/worktrees/<slug>` | 干净（`.dsh/` 已在 `.gitignore:20`） | ✅ | **采用** |
| 其它仓库内目录 | 会变 untracked | ✅ | 污染，不采用 |

代价：`git clean -xdf` 会删掉被忽略的 `.dsh/worktrees`。写进文档与风险表。

### 2.4 迁移

- 旧 `board.json` 无需迁移（无 schema 变更）。
- 旧位置（`../wt-<slug>`）建过的 worktree **不再被识别**。列入「已知限制」；不做自动搬迁。

## 3. 查询与派生

### 3.1 `/state` 增加工作区状态

`service.projected()` 在生成每个视图行后补一项：

```js
{
  ...row,
  worktree: { path: '/abs/.../.dsh/worktrees/al1-sql-00a', relPath: '.dsh/worktrees/al1-sql-00a', exists: true }
}
```

实现要点：

- `milestoneView`（core）保持**纯函数**，不碰 fs；
- 由 service 在 `projected()` 里对每个 WP 做一次 `existsSync`；
- 规模：AL1 29 行 ≈ 29 次 stat，量级可忽略；如未来里程碑变多，加 5 秒 `Map` 缓存（键 = path）。

### 3.2 会话状态

`milestoneSessions` 已有；`projected()` 已返回。前端用 `key = repo#n:wp` 查表即可。

### 3.3 简报中的工作区事实

`workBrief` 不接受调用方传入的布尔值——**由服务端探测后注入**，避免「前端以为建好了」这类漂移。

## 4. 服务端编排

### 4.1 新方法 `milestoneStart`

```
milestone.start({
  wp: 'AL1-SQL-01',
  worktree?: boolean = true,
  mergeDesign?: boolean = false,
  base?: string = 'origin/main'
})
→ {
  ok: true,
  wp, milestone: 'owner/repo#n',
  sessionId, sessionReused: boolean, sessionCwd: string,
  worktree: {
    path, relPath, exists, created: boolean,
    reason?: 'branch-exists' | 'path-exists',
    error?: string
  },
  brief: string,
  warnings: string[]
}
```

步骤与失败策略：

| 步 | 动作 | 失败时 |
|---|---|---|
| 1 | 定位工作包（跨已关联里程碑） | `not_found`，整体失败 |
| 2a | 探测设计文件是否在基线中（CP1，只读） | 探测失败按「不存在」处理，仍可继续 |
| 2b | 若 `worktree && !exists`：`createWorktree`（设计不在基线时自动 `mergeRef`） | **不中断**：写 `worktree.error` / `reason`，继续 |
| 3 | 复用存活绑定，否则 `provisionMilestoneSession`（`cwd` = 工作区路径或 `project.path`） | `unavailable`，整体失败（工作区可能已建好，返回值里说明） |
| 4 | 绑定写库（`withBoard`） | 冲突时重读一次再写 |
| 5 | `workBrief(row, { worktree })` | 不可失败（纯函数） |

### 4.2 会话 cwd

**关键改动**：会话创建时把 `cwd` 指向工作区（若存在），否则指向 `project.path`。

- 工作区在 `<workspace>/.dsh/worktrees/…` 内 → `longestPrefix(workspaces, cwd)` 仍归属同一工作区，`resolveForAgent` 不受影响；
- agent 开局就在正确的树里，简报里不需要 `cd`。

### 4.3 幂等矩阵

| 点击前状态 | 点击「开工」的结果 |
|---|---|
| IDLE | 建 worktree → 建会话 → 打开 |
| WORKTREE | 跳过创建 → 建会话 → 打开（worktree.created=false） |
| SESSION（工作区不存在） | 按 `worktree` 开关决定是否建 → 复用会话 → 打开 |
| 两者都在 | 复用会话 → 打开；不产生任何写 |

### 4.4 并发

- 前端：主按钮 in-flight 期间 `disabled`；
- 服务端：绑定写入走 `withBoard` 的 revision 校验；若两次 start 并发，后写者覆盖绑定，先建的多余会话成为孤儿（不自动关闭）。
- 明确列为**已知限制**：单用户场景可接受；将来可在步骤 3 前二次读库降低窗口。

### 4.5 保留既有动作

次级菜单继续调用 `milestone.brief` / `milestone.session` / `milestone.claim`（都不改签名，行为不变）。

## 5. 简报感知（关键修复）

`workBrief(row, { worktree })`：

**worktree 存在**

```
## 工作区
- 已创建：.dsh/worktrees/al1-sql-00a
- 分支：wp/al1-sql-00a（基于 origin/main）
- 会话的工作目录已指向此处，无需 cd
```

**worktree 不存在** → 保留现有「## 开工命令」段。

**worktree.error** → 追加一段：

```
## 工作区创建失败
- 原因：branch-exists
- 请手动执行下面的命令
```

`milestone.brief` 也改为服务端探测（不接受前端传的布尔值），保证单次调用与一键链路口径一致。

## 6. 交互流程（已收敛）

### 6.1 收敛原则

7 个控件里只有 1 个是主路径。收敛后每行只有 **1 个按钮 + 2 行事实**：

| 类别 | 原来 | 收敛后 |
|---|---|---|
| 主路径 | 创建工作区 + 开工简报 + 打开会话（3 个按钮） | 1 个主按钮 |
| 变体 | 「使用独立 worktree」勾选框 | 进菜单（只开会话） |
| 变体 | 「先合并设计分支」勾选框 | **删除**，由 start 自动判断 |
| 诊断 | 收起命令 / 命令块 / 复制 / 开工简报 | 进菜单，行内只留一行摘要 |

### 6.2 每行外观

```
AL1-SQL-00a  #22  open  medium  L1  关键路径
[WP] AL1-SQL-00a · Mission gate glue for AL1 package locations
owner gates unchecked: G1, G3

工作区：未创建 · 会话：未绑定
将创建 .dsh/worktrees/al1-sql-00a（分支 wp/al1-sql-00a）
[ 开工 ▾ ]
```

- 摘要行描述**将发生什么**（会不会写仓库、写到哪）；工作区已存在时该行消失，状态行显示路径。
- 有设计分支 merge 时，摘要追加 `· 合入设计分支 origin/<ref>`，让人知道分支内容来源。

### 6.3 主按钮状态机

| 状态 | 标签 | 是否写仓库 | 行为 |
|---|---|---|---|
| 工作区不存在 | **开工** | 是 | `milestone.start({ worktree: true })` |
| 工作区存在、无会话 | **开工** | 否 | 同上，跳过创建 |
| 有会话绑定 | **继续** | 否 | 打开已有会话；草稿非空则不覆盖 |
| in-flight | 准备中… | — | 禁用 |

### 6.4 菜单（▾ 更多）

```
▾ 更多
  ├ 只开会话（不建工作区）   → milestone.session
  ├ 只建工作区              → milestone.claim
  ├ 复制开工简报            → milestone.brief + 剪贴板
  └ 复制命令                → 本地 composeCommands
```

菜单是**文字**标签，不用裸图标：29 行的目录里可发现性优先。

### 6.5 自动决策：不再有「先合并设计分支」勾选

`milestone.start` 自己判断，规则只有一条：

```
设计文件在基线中存在 → 不 merge
设计文件在基线中不存在 → merge origin/<designRef>
```

判断复用 CP1 探针（2–3 次只读 git），因此不需要用户点击「检查设计」也不必传任何开关。这样既少一个决策点，也避免「勾错导致分支内容不对」。

### 6.6 失败与加载态

- 主按钮 in-flight：禁用 + 文案「准备中…」；
- 工作区失败（`branch-exists` / `path-exists` / 非 git 仓库）：会话**仍然打开**，摘要行改为红字「工作区创建失败：<原因>」，简报改写为手动命令；
- 会话失败：行内红字，工作区状态照实显示；
- 打开会话后不覆盖非空草稿（`whenDraftExists: 'keep'`）。

## 7. 路径与安全

| 项 | 规则 |
|---|---|
| worktree 路径 | `<workspace>/<worktreeRoot>/<slug>`，默认 `.dsh/worktrees` |
| 分支 | `wp/<slug>`，`slug` 来自 WP id 归一化（`[a-z0-9-]`） |
| git 命令 | 固定 argv，无 shell；只 `worktree add` / `merge --no-ff` |
| 绝不执行 | `switch` / `reset` / `clean` / `checkout`（源检出） |
| 已存在 | 分支存在 → `branch-exists`；路径存在 → `path-exists`；都不覆盖 |
| 引用校验 | base / mergeRef 必须匹配 `^[A-Za-z0-9._/-]+$` 且不含 `..`、不以 `-` 开头 |

## 8. 测试计划

| 层 | 用例 |
|---|---|
| core | `workBrief` 三态（存在 / 不存在 / 失败）；`claimPlan` 路径变更 |
| service | start 的四种幂等组合；工作区失败仍返回会话；会话 cwd 正确；绑定写入 |
| HTTP | `milestone.start` 200 与参数校验；未知 action 400 |
| UI 渲染 | 主按钮标签随 `worktree.exists` / `milestoneSessions` 变化；状态行文本 |
| core | 自动 merge 决策：设计在基线 → 不 merge；不在 → merge |
| e2e | 扩展 `scripts/e2e-milestone.mjs`：连续两次 start 断言幂等；断言 brief 不含 `git worktree add`；断言会话 cwd 指向工作区；断言源检出未移动 |

## 9. 分期实施

| 阶段 | 内容 | 验收 |
|---|---|---|
| P1 | `worktreeRoot` 配置 + `milestone.start` + `workBrief` 感知 + 会话 cwd | `npm run e2e:milestone` 全绿，含新增断言 |
| P2 | `/state` 带 `worktree` 状态；面板主按钮 + 次级菜单 + 状态行 | `client-render` 断言通过，手动点一次 |
| P3 | 文档（`MILESTONE-TAB.md` §4/§5）、CHANGELOG、版本 0.4.0 | `npm test` + 文档一致 |

## 10. 风险与未决

1. **会话 cwd 在子目录时的工作区归属**：依赖 `longestPrefix` 归到父工作区；P1 完成后用一次真实 start 验证（session 的 workspaceId 应等于项目）。
2. **`git clean -xdf`** 会删除被忽略的 `.dsh/worktrees`：文档写明；可选在 start 时检测目录缺失并提示重建。
3. **并发 start** 可能产生孤儿会话：已知限制，暂不自动回收。
4. **旧 worktree 位置**（`../wt-*`）不再识别：不做迁移，只在文档说明。
5. **简报语言**：当前中文；若将来要英文，需与 DICT 一样做成可切换。
