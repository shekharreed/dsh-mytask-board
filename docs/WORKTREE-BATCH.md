# 工作区批量处理 — 安全设计与流程

> 目标：一次选择多个工作包，对它们执行**存储类动作**（清理目录内容 / 彻底删除目录）。
> 原则：**批量只是编排，不是批量的逻辑**；每一项都走单项目前那条已经验证过的路径。
> 状态：设计稿（未实施）。基线：`feat/milestone-tab` @ `6e0df28`。

## 0. 一句话

**选一次 → 服务端出计划（只读、带指纹）→ 一次确认 → 先做全量身份校验 → 再逐项串行执行 → 逐项结果。**
任何"世界和计划不一致"的情况都倾向于**不动手**，而不是"尽量做完"。

## 1. 威胁模型：批量会出什么事

| # | 事故 | 后果 | 本设计的防线 |
|---|---|---|---|
| T1 | 选中的不是用户以为的那些 | 删错目录 | 计划里逐项列出路径；客户端返回的只有 wp，路径由服务端重算 |
| T2 | 计划之后世界变了（目录被重建/换成软链/被 rm） | 删到别的东西 | 执行前**全量身份校验**：realpath 必须与计划一致，任何一项不一致 → 整批中止，零写入 |
| T3 | 计划后某项变脏 | 丢失未提交工作 | 逐项重新检查；脏项**跳过**并报告（不执行、不 force） |
| T4 | 客户端伪造/path 注入 | 删任意目录 | 请求只接受 wp id；路径一律 `worktreePathFor` + realpath + 根校验，绝不接受客户端路径 |
| T5 | 重复提交/双击 | 二次执行 | 计划一次性消费（planId 用后作废）+ 按钮 busy 保护 |
| T6 | 两个批次并发 | 交错执行、结果错乱 | 每个 workspace 一个批次锁；每项再拿 per-path 锁 |
| T7 | drop 把会话 cwd 弄悬空 | 会话不可用 | 计划阶段列出受影响会话数；确认时必须额外勾选；无法枚举时降级为"风险未知"并要求更强确认 |
| T8 | 执行到一半进程重启 | 部分完成、状态不明 | 每项独立且幂等；重启后 planId 失效，重做计划；结果面板以服务端返回为准 |
| T9 | 单项 git 失败拖垮整批 | 其余项未执行 | 默认"失败即记、继续下一项"；只有**系统级**错误（如 git 不可用）才中止剩余项 |
| T10 | 一次选太多 | 请求超时、用户以为卡死 | 上限 50 项；UI 显示进度文案；文档给出耗时量级 |

## 2. 安全原则（实现与测试都以此为准）

- **P1 只读计划**：`dryRun` 期间不写 board、不改 git、不删文件、不迁移会话。
- **P2 服务端是唯一真相**：计划对象保存在服务端内存（TTL 10 分钟、一次性），执行请求只带 `planId` 与确认位；不信任客户端回传的路径或列表。
- **P3 身份先于动作**：执行前对所有项做一次身份校验（路径存在、registered、realpath 与计划相同）。**任一项身份不符 → 整批中止，零写入。**
- **P4 资格逐项复检**：身份通过后，逐项重新跑守卫（registered / statusOk / clean）；资格变化（例如刚变脏）只影响该项，标记 `skipped` 并继续。
- **P5 永不 force**：不向 git 传 `--force`；脏项一律拒绝。
- **P6 单项逻辑单点**：批量调用现有的 `milestoneClean` / `milestoneDrop`，不复制守卫与 git 调用。
- **P7 每项幂等**：clean 重跑是 noop；drop 重跑是 `already-absent`；重试就是重新计划。
- **P8 结果逐项、无"整体成功"的假象**：返回值永远是 `results[]` + `summary`，`executed` 只表示"批次跑过"。

## 3. 适用范围与分期

| 阶段 | 动作 | 说明 |
|---|---|---|
| P1 | **批量 clean**（已实施） | 不碰会话、不碰绑定、可逆（重装依赖），风险最低、收益最大（约占单目录 90% 体积） |
| P2 | **批量 drop**（已实施） | 删目录、不做会话迁移；需要"受影响会话"清单与双重确认 |
| P3 | **批量 reclaim**（已实施） | 逐项复用 `milestoneReclaim`：迁移会话 → 删除目录 → 清空白绑定；迁移失败该项 `failed`，其余继续 |

P1 不实现 drop/reclaim 的批量入口（单项目录里仍保留，行为不变）。

## 4. 数据模型

### 4.1 计划对象（服务端内存）

```js
{
  planId: 'b_7f3c9a…',        // 随机 128-bit，十六进制
  workspaceId,                  // 计划归属的工作区
  op: 'clean' | 'drop',
  createdAt: 1797…,             // ms
  consumed: false,              // 一次性
  items: [{
    wp, milestoneKey,
    path, relPath,              // 绝对路径（已 realpath）与相对路径
    identity: { dev, ino } | { sha } , // 见 §6.2
    eligible,                   // 计划时是否可执行
    blocked: [{ code, message, details? }],
    ignoredFiles, merged, ahead,
    sessionsAtRisk: number | null,   // 仅 drop；null 表示未能枚举
  }],
}
```

- 计划**不落盘**：进程重启后 planId 自然失效，客户端重新计划（安全侧）。
- 内存上限：最多同时保留 20 个计划，超出按最旧淘汰；每个计划最长 10 分钟。
- 计划与 `workspaceId` 绑定，跨工作区使用视为 `conflict`。

### 4.2 指纹与身份

- 计划里保存每项的 `identity`：`realpath` 的 `dev:ino` **加** git 身份（`HEAD` sha、分支名、`rev-parse --show-toplevel`）。
- 为什么不能只用 inode：目录删除后立刻重建，文件系统**可能复用同一个 inode**（实现时实测踩到过），所以必须叠加"这个目录里还是同一个 checkout"的证据。
- 执行前的身份校验 = 重新 `lstat` + `realpath` + `inspectWorktree`，与计划比对（inode、HEAD、分支、top-level 全等）；目录被删除/替换/变成软链都算不一致。

## 5. API 契约

### 5.1 计划（只读）

```jsonc
POST /api/task-board/action
{ "action": "worktree.batch",
  "payload": { "op": "clean", "wps": ["AL1-SQL-00a", "AL1-SQL-03"], "dryRun": true } }
```

返回：

```jsonc
{ "ok": true, "planId": "b_7f3c9a…", "op": "clean",
  "items": [
    { "wp": "AL1-SQL-00a", "path": "/…/al1-sql-00a", "relPath": ".dsh/worktrees/al1-sql-00a",
      "eligible": true, "blocked": [], "ignoredFiles": 146, "merged": true, "ahead": 0 },
    { "wp": "AL1-SQL-03", "path": "…", "relPath": "…",
      "eligible": false, "blocked": [{ "code": "dirty", "message": "13 uncommitted change(s)" }] }
  ],
  "items": [ { "wp": "AL1-SQL-00a", "bytes": 438829056, "bytesComplete": true } ],
  "summary": { "total": 2, "eligible": 1, "blocked": 1, "ignoredFiles": 146, "bytes": 438829056 } }
```

### 5.2 执行

```jsonc
{ "action": "worktree.batch",
  "payload": { "planId": "b_7f3c9a…", "dryRun": false,
               "stopOnError": false,                  // 默认 false
               "acknowledgeSessions": true } }        // 仅 drop 必填；clean 忽略
```

返回：

```jsonc
{ "ok": true, "executed": true, "op": "clean",
  "results": [
    { "wp": "AL1-SQL-00a", "status": "done", "ignoredFiles": 146 },
    { "wp": "AL1-SQL-03", "status": "skipped", "blocked": [{ "code": "dirty" }] },
    { "wp": "AL1-SQL-05", "status": "failed", "error": "git clean failed: …" }
  ],
  "results": [ { "wp": "AL1-SQL-00a", "status": "done", "freedBytes": 438829056 } ],
  "summary": { "done": 1, "skipped": 1, "failed": 1, "freedBytes": 438829056 } }
```

`status` 取值：`done` | `noop`（clean 后 0 个忽略文件）| `skipped`（资格不符，未动）| `failed`（执行报错）| `already-absent`（drop 时目录已不在）。

### 5.3 校验与错误码

| 情况 | 错误/结果 |
|---|---|
| `wps` 为空、不是数组、有重复 | `invalid_input` |
| `wps.length > 50` | `invalid_input`（"一次最多 50 项"） |
| op 不是 clean/drop | `invalid_input` |
| 计划时 wp 不存在 | `invalid_input`（整批拒绝：选择已过期，请刷新） |
| `planId` 不存在 / 已消费 / 超过 TTL / 属于别的 workspace | `conflict`（"计划已失效，请重新生成"） |
| 身份校验失败（任一项） | `conflict`，带 `details: [{wp, reason}]`，**整批零写入** |
| drop 未带 `acknowledgeSessions` | `invalid_input` |
| 另一个批次正在执行 | `conflict`（"已有批次在执行"） |

## 6. 执行算法（服务端）

### 6.1 计划阶段

```
1. 校验请求形状（数组、去重、≤50、op 合法）
2. board = await this.board(project)
3. for each wp (按 wp 排序，保证确定性):
     { issue, key, spot, target } = await this.worktreeTarget(project, wp)
        - wp 不存在 → 整批 invalid_input
     info = await inspectWorktree(target)          // target === null → exists:false
     blocked = 与单项一致的守卫（not-registered / unreadable / dirty / no-base…）
     sessionsAtRisk = op === 'drop' ? await this.sessionsAtRisk(target, budget) : undefined
     identity = 存在时记录 realpath 的 dev:ino
4. 生成 planId，存入内存（TTL 10 分钟），返回 items + summary
```

`sessionsAtRisk`（仅 drop）：

```
- 复用 sessionsInDirectory（live → 投影 → 日志），每批共享 header 缓存与日志读取预算 500；
- 预算耗尽 → sessionsAtRisk = null（风险未知）；
- 计划里同时返回前 3 个 sessionId 供 UI 展示。
```

### 6.2 执行阶段（严格顺序，安全关键）

```
1. 形状校验：planId 存在、未消费、未过期、workspace 匹配、ack 完整
2. 读取计划；若 consumed → conflict
3. 取批次锁（每 workspace 一个）；已有批次 → conflict
4. 【身份校验】遍历计划中的所有项：
     - 目录当前 realpath 的 dev:ino == 计划中的 identity
     - 仍是 registered worktree
     任一不符 → 释放锁，返回 conflict + details，**不消费计划、零写入**
5. 标记 consumed = true（一次性；即使随后部分失败也不再可用）
6. for each item（计划顺序）:
     - 若计划时本身就 ineligible → status = skipped（不重新执行）
     - 取 per-path 锁
     - 重新跑该项守卫（registered/statusOk/clean）:
         资格变化 → skipped + 原因
     - op === 'clean' → await this.milestoneClean(project, { wp })
       op === 'drop'  → await this.milestoneDrop(project, { wp, expectedPath: path })
     - 记录 status / ignoredFiles / error
     - stopOnError 且该项 failed → 其余项 status = skipped(reason='aborted')
       系统级错误（git 不可用、超时）→ 无论 stopOnError 都中止剩余项
7. 汇总 summary，写审计日志，返回
```

**为什么先全量身份校验**：批量最危险的失败是"第一个删对了，第五个删错了"。先把所有项的"是不是同一个目录"验完，才允许动第一个；这条规则让"身份漂移"变成整批拒绝，而不是部分破坏。

**残余窗口（必须承认）**：身份校验与逐项执行之间仍有毫秒级窗口。关闭它的手段是三层叠加：① 身份校验紧贴循环、且在批次锁内；② 单项方法内部重新 `worktreeTarget` + `realpath` 根校验；③ `removeWorktree` 再查一次 registered，且从不 force。UI 侧无法在这个窗口里把路径换掉（只有同一用户在文件系统上手动操作才可能），列为已知残余风险。

**为什么资格复检只跳过不中止**：目录变脏是常见且无害的变化（例如用户刚改了一行），它不该让另外 11 个干净目录白跑；被跳过项在结果里明确列出。

## 7. 并发与锁

| 锁 | 粒度 | 属主 | 作用 |
|---|---|---|---|
| `batchLock` | 每 workspace | 批量 | 同一时刻只允许一个批次执行 |
| `lockWorktree(path)` | 每路径 | **单项方法**（`milestoneClean` / `milestoneDrop` / `milestoneReclaim`） | 与单项操作、批次、其它批次互斥 |
| 计划对象 | planId | 批量 | 一次性消费，防重放 |

- **批量不自己拿 per-path 锁**，否则与单项方法内部的锁重入会死锁（`lockWorktree` 不可重入）。批量只拿 `batchLock`，把路径级互斥交给被调用的单项方法。
- 这要求 `milestoneClean` 也加上 `lockWorktree`（当前只有 drop 有）——实现时补齐，并补一条并发测试。
- 单项操作（clean/drop/reclaim）不阻塞批次启动，但同一路径会排队；不同路径互不影响。
- 批量执行期间，UI 的单项按钮不禁用（服务端有锁）；但推荐 UI 也置灰，减少困惑。

## 8. 部分失败、重试与幂等

- 结果永远逐项；`summary` 只做计数。
- **重试 = 对失败项重新生成计划**（不是复用旧计划）：旧计划已消费，新计划会重新检查世界状态。
- 幂等：
  - clean 重跑 → `noop`（`ignoredFiles: 0`）；
  - drop 重跑 → `already-absent`（不计失败）；
  - 计划阶段对已不存在的目录 → `eligible:false, blocked:[{code:'absent'}]`（不当作错误）。
- 不能保证批次原子性，也不承诺；文档与 UI 都按"逐项"表述。

## 9. UI：选择、确认、结果

### 9.1 选择模型

- `selected: Set<string>`，键为 `${milestoneKey}:${wp}`。
- 只有 `worktree.exists === true` 的行可勾；`blocked` 行勾选后仍可在计划里看到原因（计划会标 ineligible）。
- 切换工作区、切换 tab、改变筛选条件 → **清空选择**（避免"看不见的选中"）。
- 上限 50：达到上限后其余 checkbox 禁用并提示。
- 工具栏：`已选 3 · 可执行 2 · 146 个忽略文件`，按钮 `全选可执行`、`清空`。

### 9.2 确认闸门

- 点 `批量清理` → 先请求计划（`dryRun:true`）→ 弹出确认面板：
  - 顶部：`清理 3 个目录内容（2 个可执行、1 个跳过）`；
  - 入口：WP 行左侧 checkbox（仅 `worktree.exists` 可勾）+ 列表顶部工具栏（有选中时才出现）；
- 逐项：路径、忽略文件数、blocked 原因；
  - 主按钮 `确认清理 2 项`，`eligible === 0` 时禁用；
  - 执行中：按钮 spinner、面板不可关闭、禁止二次提交。
- drop 额外闸门：
  - 每项显示 `受影响会话：N`（`null` 时显示"未知"）；
  - 顶部红字警告；
  - 必须勾选 `我确认这些会话将失去工作目录` 才可执行（`acknowledgeSessions:true`）；
  - `sessionsAtRisk === null` 的项还要求勾选 `接受风险未知`。

### 9.3 结果面板

- 逐项状态（done / noop / skipped / failed / already-absent）+ 原因。
- `重试失败项`：收集 status 为 failed 的 wp，重新走计划→确认（不自动重试）。
- 关闭后刷新 `/state`。

## 10. 审计与可观测性

每条批次写两条日志（无敏感信息）：

```
task-board: batch plan <planId> op=clean items=3 eligible=2 blocked=1
task-board: batch run  <planId> op=clean done=2 skipped=1 failed=0 durationMs=4821
```

- 失败项额外一条 warn，带 code 与 wp。
- 计划与结果不落盘；需要复盘时以日志 + `/state` 为准。

## 11. 测试矩阵（必须逐条通过）

| # | 用例 | 断言 |
|---|---|---|
| B1 | 计划阶段 | 零写入：board revision 不变、工作树文件不变、无锁 |
| B2 | planId 伪造/过期/已消费/跨 workspace | `conflict`，零写入 |
| B3 | wps 重复 / 空 / >50 / op 非法 | `invalid_input` |
| B4 | 混合资格（干净 + 脏 + 未注册） | 脏项 `skipped`，干净项 `done`，summary 正确 |
| B5 | **身份漂移**：计划后把某个目录删除再原路径重建（inode 可能被复用）、换成软链 | 整批 `conflict`，**任何一项都未执行**（断言 git/index 与文件系统均未变） |
| B6 | 计划后某项变脏 | 该项 `skipped`，其余 `done` |
| B7 | 单项 git 失败（桩） | 该项 `failed`，其余继续 |
| B8 | `stopOnError:true` | 首败后其余 `skipped(aborted)` |
| B9 | 并发两个批次 | 第二个 `conflict`，无交错副作用 |
| B10 | clean 两次 | 第二次 `noop` |
| B11 | drop 两次 | 第二次 `already-absent` |
| B12 | drop 未带 `acknowledgeSessions` | `invalid_input` |
| B13 | drop 计划含会话清单 | `sessionsAtRisk` 正确；预算耗尽时为 `null` 且执行被要求额外确认 |
| B14 | 批量执行中单项 clean 与单项 drop 并发（同路径） | 串行、无冲突 |
| B15 | 客户端：切换筛选清空选择、超上限禁用、二次提交被禁 | render 测试断言 |
| B16 | 计划顺序稳定 | 相同输入两次计划的 items 顺序一致（按 wp 排序） |

## 12. 不可逆性与"已知损失"

| 动作 | 丢失什么 | 能否恢复 |
|---|---|---|
| clean | 忽略文件（`node_modules`、构建产物） | 重装/重建即可 |
| clean | 未跟踪但非忽略的文件 | **不能**（所以守卫要求 `status --porcelain` 为空） |
| drop | 工作树里的所有文件（含未跟踪） | 受跟踪内容可从分支恢复；未跟踪内容丢失（同上，守卫已挡） |
| drop | 会话的 cwd（设计如此） | 会话日志在；cwd 需人工/后续开工修复 |
| 任一 | 分支与已提交内容 | **不会丢**（从不删分支、从不 force） |

## 13. 分期与开关

| 阶段 | 交付 | 开关 |
|---|---|---|
| P1（已完成） | `worktree.batch` plan/execute，op `clean`；UI checkbox + 工具栏 + 确认 + 结果 | 常量 `BATCH_MAX_ITEMS = 50` |
| P2（已完成） | op `drop`：会话清单、双重确认 | 需 `acknowledgeSessions` |
| P3（已完成） | op `reclaim`：逐项迁移；迁移失败该项 `failed`，其余继续 | 无额外开关 |

## 14. 未决问题

1. **取消执行**：P1 不支持（上限 50 保证有界）。是否需要在 P2 加 `batch.cancel`（只能阻止尚未开始的项）？
2. **进度**：是否需要流式进度（SSE/轮询）？P1 用 spinner + 上限兜底。
3. **计划持久化**：进程重启后计划失效，用户需重新确认。可接受（安全侧），除非要做"执行到一半恢复"。
4. **批量 drop 是否要求"全部已合并"**：当前不要求（分支保留即安全），但 UI 会对未合并项标红。是否升级为硬闸门？
5. **选择跨刷新保留**：当前清空，是否要记住（风险：看不见的选中）。
