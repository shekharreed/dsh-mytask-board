# Milestone 执行计划（本地可编辑）· 设计复核

- Status: **P0 implemented** (2026-12-09); P1/P2 pending (see §9)
- Date: 2026-12-09
- Scope: Milestone 页签的**可编辑执行顺序**、AI 写入接口、依赖关联与呈现。
- 前置阅读：[EXECUTION-ORDER.md](EXECUTION-ORDER.md) 里的缓存证据、依赖派生和自动顺序算法。那份文档里的「派生顺序 / waves」在本方案中降级为**自动兜底**；本方案的核心是**本地计划（plan）**。

## 0. 实现状态（P0，2026-12-09）

已落地：

- `board.milestonePlans`：normalize / set / clear；sync 保留；unlink 清理；manifest 索引。
- core：`validatePlan`、`milestoneView({ plan })`、`orderSource`、`plan`、`derivedOrder`、`blocks`、`externalDeps`、`cycle`；自动顺序与确定性关键路径。
- host：`milestone.plan` action、`milestone_plan` tool、`milestone_status` 全图 + plan；`projected` 传 plan。
- client：执行计划（平铺）/按依赖自动/按 Epic 三种视图、计划 header/来源/时间/理由、无效回退横幅、P0 文本域编辑器、恢复自动、依赖/解锁/阻塞 chips、直接同步、已完成开关。
- 测试：`npm run check` 100+ 个全绿；用 appbase-cordis 的真实缓存验证过「HOST-01 在 5 个依赖之后（第 27）」和「HOST-01 提前时返回 5 条 violation」。

未做（P1/P2）：拖拽编辑器、本地 `after` 约束、chip 点击定位、SVG 依赖图、mission 结构化 `critical_path`、`milestone_status({wp})` 的计划位置。

## 0.1 结论

需求从「看板自己排」变成「看板支持改，AI 排一次，之后保持不动」。因此模型要拆成两层：

| 层 | 角色 | 是否可变 | 来源 |
|---|---|---|---|
| **本地执行计划 `plan`** | 看板实际显示的顺序 | 可编辑，AI/人写入一次后不自动重排 | `board.json`，本地决策 |
| **自动派发顺序** | 没有 plan 或 plan 失效时的兜底 | 每次读时重算 | GitHub issue 的 `depends` |

关键决策：

- **D1** 计划是**完整的 WP 全序**（每个 WP 恰好一次），存在 `board.milestonePlans[repo#number]`；不是派生字段，不被 sync 覆盖。
- **D2** AI 通过 `milestone_status`（读全图）+ `milestone_plan`（写全序）工作；UI 通过 `milestone.plan` action 编辑；两者共用同一校验。
- **D3** 计划必须尊重 GitHub 的 `depends`：校验全序的拓扑性；违反即拒绝。**不新建第二套 authoritative depends**，`blocked/ready` 仍只由 issue 的 depends + gates 决定。
- **D4** 计划有效时，UI 默认显示**计划全序（平铺）**；不能再按 layer 分组，否则会篡改用户/AI 排好的顺序。`按依赖自动` 视图才使用 waves；`按 Epic` 保留。
- **D5** 计划**不自动重排**。sync 后仍有效就继续用；无效（新增/删除 WP、depends 变化导致违例）就回退到自动顺序并显式提示，保留旧 plan 供编辑/重排。
- **D6** 依赖关联：P0 只读 GitHub depends + 展示/校验；P1 可在 plan 里加**仅用于排序的本地约束**（`after`），不改 `blocked`，UI 标注「本地约束」。
- **D7** 计划带 `source`（agent/user）、`updatedAt`、`note`，UI 显示来源和理由；支持「恢复自动顺序」。
- **D8** 不改 GitHub、不改 issue 状态、不加 npm 依赖；`milestone_status` / `milestone_plan` 的 schema 做 additive 更新。

## 1. 需求与边界

### 1.1 用户要什么

- 「排序部分支持修改即可」：顺序是**可编辑的决策**，不是每次自动推导。
- 「能关联依赖关系」：看板要能表达/校验 WP 之间的依赖，AI 才能据此分析。
- 「类似提供一个机制/接口」：AI 能读取依赖图并写入顺序。
- 「一般排好后就不需要动了」：写入后稳定，不被 sync/状态变化自动打乱。

### 1.2 本方案怎么满足

- **读**：`milestone_status` 返回该里程碑全部 WP 的 `depends/blocks/state/gates/ready/plan`。
- **写**：`milestone_plan` 接收完整顺序；服务端校验后写入 `board.json`。
- **显示**：计划有效时，milestone 页签默认按计划全序平铺；每卡保留依赖/解锁 chips。
- **稳定**：计划不重算；sync 只做有效性校验；失效时 fallback 并提示，不静默改写。
- **编辑**：P0 提供「编辑顺序」文本域（每行一个 WP）+ 保存/取消/恢复自动；P1 再升级拖拽/上下移动。
- **依赖**：P0 只读 GitHub depends；P1 可加「本地排序约束」，仅影响 planning，不影响 blocked。

### 1.3 非目标

- 不写 GitHub（不改 issue、不评论、不关单）。
- 不自动重排用户/AI 的计划；不做调度器/工期估算。
- P0 不做本地依赖覆盖（`blocked` 的第二套来源）。
- 不改顶层 tasks 看板（它们没有 depends）。

## 2. 数据模型

### 2.1 `board.json` 新字段

```json
{
  "milestonePlans": {
    "shekharreed/appbase#1": {
      "version": 1,
      "order": ["AL1-SQL-00a", "AL1-SQL-00b", "AL1-SQL-00", "..."],
      "note": "AI: critical path first; TBL-01 can start after SQL-00; EVT runs alongside TBL.",
      "source": "agent",
      "updatedAt": "2026-12-09T06:55:00.000Z"
    }
  }
}
```

- key 与 `milestoneSessions` 一致：`repo#number`。
- `order`：**完整** WP 列表，每个 WP 恰好一次；包含 closed WP（UI 可隐藏，但计划要覆盖全集）。
- `note`：≤ 2000 字符，AI 的排序理由，UI 可展开查看。
- `source`：`agent` | `user`。
- `version`：1，给未来迁移用。
- 这是**本地计划**，不是 issue 状态；sync 不会覆盖它。

### 2.2 核心/存储 helper

- `emptyBoard()`：`milestonePlans: {}`。
- `normalizeBoard()`：`milestonePlans: normalizeMilestonePlans(raw.milestonePlans)`。
- `normalizeMilestonePlans(value)`：只做形状归一（key、order 字符串数组、note/source/updatedAt、version）；**保留无效 order 的原文**（重复/未知/缺项也保留），供编辑器修复。上限 `MAX_MILESTONES` / `MAX_ISSUES`。
- `setMilestonePlan(board, key, order, {source, note, now})`：revision+1，写入；调用前由 service 校验。
- `clearMilestonePlan(board, key)`：删除；revision+1。
- `clearMilestone(board, key)`：删除快照时**同时删除 plan**（避免孤儿）；`setMilestoneSnapshot` 不动 plan（sync 保留）。

### 2.3 计划的校验（服务端，P0）

在 `withBoard` 锁内读取最新 snapshot，用 `milestoneView(snapshot)` 得到 WP 集合和已知 depends，再校验：

| 检查 | 不通过 |
|---|---|
| `order` 是数组且非空 | `invalid_input: order is required` |
| 长度 == WP 总数 | missing / extra |
| 每个 id 在本 milestone 的 WP 集合内 | `unknown: AL1-X` |
| 无重复 | `duplicate: AL1-X` |
| 每个 WP 恰好一次 | missing |
| 对每条已知 `depends d → w`，`index(d) < index(w)` | `violation: d must precede w` |
| 依赖图无环 | `cycle: A -> B -> A`；无合法全序 |
| 外部依赖（dep 不在本 milestone） | 不参与排序校验；UI 标注 external，`blocked` 仍成立 |

校验函数放 core（纯函数），service/action/tool 共用。错误用 `BoardError('invalid_input', ..., { issues })`，tool 返回可读 issues，AI 可据此修正。

### 2.4 `milestoneView` 应用计划

签名增加 `options.plan`：

```js
milestoneView(snapshot, { plan })
```

返回增加：

```js
{
  orderSource: 'plan' | 'derived',
  plan: {
    source, updatedAt, note,
    status: 'applied' | 'invalid' | 'none',
    order: [...],        // 存储原文；无效时编辑器用
    issues: [{ code, message, wps? }]
  },
  wps: [...]             // 按 applied order 输出
}
```

- 无 plan：`orderSource='derived'`，`plan.status='none'`，走 [EXECUTION-ORDER.md](EXECUTION-ORDER.md) 的稳定结构序。
- plan 有效：`orderSource='plan'`，`wps` 按 plan 顺序，每行 `order` = plan 位置 + 1。
- plan 无效：`orderSource='derived'`，`wps` 按自动顺序；`plan.status='invalid'`，`plan.order` 保留，`issues` 可读。
- 计划不改变 `layer/critical/blocks/ready/reasons`；这些仍由 depends/gates 派生。
- `plan` 是每个 milestone view 的元数据；`projected` 从 `board.milestonePlans[milestoneKey]` 取。

### 2.5 sync 后的行为

| 变化 | 计划 | UI |
|---|---|---|
| 无变化 | 继续 applied | 顺序不变 |
| state/gates/closed 变化 | 继续 applied | 顺序不变；ready/blocked 更新 |
| 新增 WP | invalid（缺项） | 回退自动；提示「计划需更新：新增 N 个 WP」；编辑器可补 |
| 删除 WP | invalid（未知项） | 回退自动；提示；编辑器可清理 |
| depends 变化但顺序仍合法 | applied | 顺序不变 |
| depends 变化造成违例 | invalid | 回退自动；提示违例；需重排 |
| 整个 milestone 被 clear | plan 删除 | — |

原则：**不静默改计划**。失效就 fallback + 提示，旧计划保留，人工/AI 决定是否重排。

## 3. 接口

### 3.1 读：`milestone_status` 补全依赖图

当前 summary 只列 blocked，AI 无法规划全序。summary 每个 milestone 增加：

```json
{
  "wps": [
    { "wp": "AL1-SQL-00a", "number": 22, "state": "open", "layer": 1,
      "order": 1, "depends": [], "blocks": ["AL1-SQL-00b", "AL1-SQL-00"],
      "openDeps": [], "gatesUnchecked": ["G1", "G3"], "ready": false,
      "externalDeps": [], "cycle": false }
  ],
  "plan": { "status": "applied|invalid|none", "source": "...", "updatedAt": "...", "note": "..." },
  "orderSource": "plan|derived"
}
```

- `blocked` 列表保留，但按 applied order 输出。
- 这样 AI 一次读就能看到完整 DAG、ready、gates 和当前计划。

### 3.2 写：`milestone_plan` 工具

参数：

| 参数 | 类型 | 说明 |
|---|---|---|
| `repo` | string? | 省略且只有一个 linked milestone 时取它 |
| `number` | integer? | 同上 |
| `order` | string[] | 完整 WP 顺序；`clear` 时省略 |
| `note` | string? | 排序理由，UI 显示 |
| `clear` | boolean? | 清除计划，回到自动顺序 |

行为：

1. 解析 milestone；未链接 → `not_found`。
2. `clear`：删除 plan，返回自动视图。
3. 否则在 `withBoard` 锁内用当前 snapshot 校验；不通过 → `invalid_input` + `issues`。
4. 通过 → `setMilestonePlan(source: 'agent')`；返回 `{ key, plan, orderSource, issues: [], revision }` 和摘要文本。
5. 工具描述要写清楚：「先读 `milestone_status`；order 必须包含每个 WP 一次；已应用的计划在 sync 后保持，除非 WP 集合/depends 失效」。

### 3.3 HTTP action：`milestone.plan`

- UI 编辑器使用，`source: 'user'`。
- payload：`{ repo, number, order, note, clear?, expectedRevision? }`。
- 校验/写入与工具共用 service 方法；冲突返回 `REVISION_CONFLICT`。
- 成功返回更新后的 views + revision。

### 3.4 AI 工作流（写进工具描述/docs）

```
1. milestone_status({})            // 全图 + 当前 plan
2. 分析：depends 拓扑、critical path、blocks/unlocks、ready、gates、size
3. milestone_plan({ repo, number, order: [...], note: "..." })
4. 若返回 invalid_input(issues)，修正后重试
5. 成功后 UI 立即使用该顺序；之后只有数据变化导致失效才需要重排
```

### 3.5 依赖关联的接口

- P0：`depends` 只从 GitHub 快照读；UI 展示；`milestone_plan` 校验。
- P1：plan 加 `constraints: [{ before, after }]`（仅排序约束），tool/action 可写；`milestoneView` 在计划校验里额外检查这些边；UI 标「本地约束（不改 GitHub）」。`blocked/ready` 仍只看 GitHub depends。
- 不提供「本地覆盖 depends 并影响 blocked」的接口：那会让看板出现第二套权威依赖，和现有设计冲突。

## 4. UI

### 4.1 视图与默认

- 有有效 plan：默认「执行计划」，**平铺**按 plan 顺序；不再按 layer 分组。
- 无 plan：默认「按依赖自动」，使用 [EXECUTION-ORDER.md](EXECUTION-ORDER.md) 的 waves + 稳定结构序。
- 另有「按 Epic」保留 owner 视角。
- 切换顺序视图可记忆（`dsh.task-board.milestone-order`，值 `plan|auto|epic`；无效值回 auto）。

### 4.2 线框（计划有效时）

```
┌ AL1 · shekharreed/appbase#1 ─────────────────────────────────────────────┐
│ 缓存 2026-12-08 21:38 ⚠ 已过期       [同步] [检查设计]                    │
│ 执行计划：AI · 2026-12-09 14:55 · 29 项        [编辑顺序] [恢复自动]      │
│ 理由：critical path first; TBL-01 after SQL-00; ...（可展开）             │
│ 现在可开工：AL1-SQL-00a（按计划顺序）                                     │
├ [执行计划] [按依赖自动] [按 Epic]   [全部] [可开工] [被阻塞] 🔍           │
├ 01  AL1-SQL-00a  #22  CP  L1   依赖 无 · 解锁 2     门禁 G1☐ G3☐ [开工]  │
├ 02  AL1-SQL-00b  #23  CP  L2   依赖 SQL-00a○ · 解锁 1              [开工]  │
├ 03  AL1-SQL-00    #24  CP  L3   依赖 SQL-00a○ SQL-00b○ · 解锁 5    [开工]  │
├ …                                                                         │
├ 16  AL1-TBL-01   #32       L4   依赖 SQL-00○ · 解锁 5                [开工]  │
├ …                                                                         │
├ 27  AL1-HOST-01  #25  CP  L15  依赖 API-04○ API-05○ … · 解锁 1       [开工]  │
└ 计划顺序是 AI/人排的；同层可并行仅作 layer 提示，不改变显示顺序。
```

计划无效时：

```
⚠ 执行计划已失效：新增 1 个 WP；AL1-SQL-06 依赖 AL1-SQL-03，但计划把它排在前面
   [编辑顺序] [恢复自动] [复制重排提示词]
当前显示：按依赖自动
```

### 4.3 计划编辑器（P0）

- 「编辑顺序」打开面板：
  - 文本域：每行一个 WP id，按计划顺序；预填 `plan.order`（无效时也填），或自动顺序。
  - `note` 输入框（可选）。
  - 实时本地校验：缺失/未知/重复/依赖违例；服务端保存时再权威校验。
  - 按钮：保存（`milestone.plan`，source=user）、取消、用自动顺序填充、恢复自动（clear）。
  - 保存失败显示 `issues`，不关闭面板。
- P1：上下移动/拖拽列表、依赖冲突高亮、从剪贴板导入、复制「让 AI 重排」提示词。

### 4.4 计划元信息

- `source: agent` → 「AI 排序」；`user` → 「手动排序」；无 plan → 「自动顺序」。
- `updatedAt`、`note`（可展开）、`orderSource`。
- 「恢复自动」清 plan；确认后执行。
- 计划失效的 `issues` 展示在顶部；不隐藏旧计划。

### 4.5 依赖/解锁/阻塞

保留 [EXECUTION-ORDER.md](EXECUTION-ORDER.md) 的设计：

- 每卡依赖 chips（✓/○/?）、解锁 chips（直接后继）。
- 阻塞 chips：依赖未完成 / 门禁 / 契约缺失 / 外部依赖 / 环。
- 计划编辑器的违例提示复用同一依赖数据。
- P1 的「本地约束」用不同颜色/标签，且不参与 blocked。

### 4.6 同步与门禁

- 直接「同步」按钮（不再藏在「+ 关联里程碑」表单里）；`onSync(target)` 传 `{repo, number}`。
- stale / 门禁全未勾选时置顶提示；同步后刷新 plan 校验和 ready。
- 这解决「缓存过期 → ready=0 → 新顺序被误读成不能开工」。

### 4.7 已完成、多里程碑、窄屏

- 计划含 closed WP；影响域默认隐藏，提供「显示已完成」；计划序号保留。
- 多里程碑：每个 milestone 单独 plan/order；「全部」保留摘要 + 各自的计划/自动视图，不合并。
- 窄屏：计划平铺；关键路径/依赖条横向滚动；主操作可见。
- 可访问性：编辑器/按钮键盘可达；违例有文本；颜色之外有 `✓/○/?`。

## 5. 依赖关系怎么「关联」

| 需求解释 | 方案 |
|---|---|
| 只是要看到/展示依赖（AI 据此排） | P0：`depends` 从快照读，UI chips + tool 全图；计划校验 |
| 要新增 GitHub 里没有的依赖，用来约束顺序 | P1：plan 的 `constraints`（`after`），只影响计划校验/排序；UI 标「本地约束」 |
| 要改 GitHub 的 depends / blocked | 非目标：写 issue 是另一个决定；看板不提供第二套 blocked |

推荐 P0 + P1 可选。先让 AI 基于真实 depends 排；确实需要本地额外约束时再加。

## 6. 协议与兼容

- **board schema**：`milestonePlans` additive；`normalizeBoard` 必须显式加入，否则会被丢弃；`BOARD_VERSION` 仍 1；旧 board 无字段 → `{}`。
- **state**：每个 milestone view 增加 `orderSource` / `plan`；行增加 `order`（已有）；additive。
- **action/tool**：`milestone.plan` / `milestone_plan` 新增；`milestone_status` schema 增加 `wps` / `plan` / `orderSource`；`blocked` 顺序变为 applied order（文档记录）。
- **兼容**：旧 client 忽略新字段；新 client + 旧 host 时 plan 元数据缺失 → 隐藏 plan UI、用自动顺序，不崩；新 plan 功能要求 host 同步更新。
- **并发**：`withBoard` 锁内校验+写入；UI 传 `expectedRevision`；tool 不传时按最新 board 写（只改 plan 键，其他字段保留）。
- **i18n**：新增 key 同时写 en/zh；其他 locale 回退 en。
- **无新依赖**：core 纯函数；host 用现有 store/connection；client 纯 React。
- **安全**：order 只接受字符串，写前对 snapshot 校验；UI 以文本渲染；无 GitHub 写。

## 7. 价值与验收

### 7.1 价值

- 顺序是**一次决策**，不是每次读时猜；AI 排好后稳定。
- 依赖关系可见、可校验；计划不可能把 HOST-01 排到它的 5 个依赖之前。
- 人可以改、可以恢复自动；AI 的理由（note/source/time）留在看板上。
- 自动顺序和关键路径仍在：没有 plan 时可用，有 plan 时作为 insight。
- 不再需要「从上往下读行序」这种错误读法。

### 7.2 验收

1. `milestone_plan` 写入合法全序 → UI 按该顺序平铺；顺序与自动顺序不同也能生效。
2. 写入 HOST-01 在第 4 位的顺序 → 返回 `invalid_input`，列出 5 条 violation；不写 board。
3. 再次 sync（WP 集合不变）→ 计划仍 applied，顺序不变。
4. sync 新增一个 WP → 计划 invalid；UI 回退自动并提示，旧计划保留可编辑。
5. 「恢复自动」→ plan 删除，回到自动顺序。
6. `milestone_status` 能看到全部 WP 的 depends/blocks/plan；AI 一次读 + 一次写完成。
7. 依赖 chips / 解锁 chips / 阻塞 chips 与 `blocked` 一致。
8. `node --check`、`npm run check` 全绿；现有 e2e 不回归。

## 8. 风险与待确认

| 风险 | 处理 |
|---|---|
| 计划失效后用户以为被自动改了 | 不静默改；显式 invalid 横幅 + 旧计划保留；fallback 明确标注 |
| 新增 WP 需要重排 | 全序要求；提示「计划需更新」；P1 可做「自动补到末尾」但不推荐（可能违背依赖） |
| 计划是平铺，失去并行分组 | layer/CP 徽标保留；自动视图仍可看 waves；note 可写并行建议 |
| 本地约束变成第二套依赖 | P1 限定 ordering-only，不参与 blocked；UI 标注 |
| 工具写 board 与「read-only milestone」的直觉冲突 | 只写本地 plan，不写 GitHub/issue；文档/tool description 明确 |
| 编辑器 P0 用文本域是否够 | 够用于 AI 粘贴/人工微调；P1 再拖拽 |
| 多里程碑的 plan 冲突 | key 隔离；「全部」不合并顺序 |

## 9. 阶段与测试

### P0

- board：`milestonePlans` + normalize + set/clear + clearMilestone 清理。
- core：`validatePlan` / `milestoneView({ plan })` / `orderSource` / `plan` 元数据。
- host：`milestone_plan` tool；`milestone.plan` action；`milestone_status` 全图/plan；`projected` 传 plan。
- client：计划视图平铺、计划徽标、无效横幅、P0 文本域编辑器、恢复自动、直接同步、依赖/解锁 chips。
- tests：合法/非法全序、HOST-01 回归、sync 保持/失效、clear、tool/action、客户端渲染。

### P1

- 拖拽/上下移动；本地 `after` 约束；点 chip 定位；复制重排提示词；已完成折叠；`milestone_status({wp})` 显示计划位置。

### P2

- 完整 SVG 依赖图；mission 结构化 `critical_path`；计划版本/多计划对比。

## 10. 改动清单

- [src/core/board.js](../src/core/board.js)：`milestonePlans` schema/helpers；`clearMilestone`。
- [src/core/milestone.js](../src/core/milestone.js)：`validatePlan`；`milestoneView({ plan })`；`orderSource`；自动顺序作为 fallback。
- [src/host/service.js](../src/host/service.js)：`milestonePlan`；`projected` 传 plan；`milestone_status`/sync 返回。
- [src/host/api.js](../src/host/api.js)：`milestone.plan` action。
- [src/host/tools.js](../src/host/tools.js)：`milestone_plan`；`milestone_status` 全图/plan schema/text。
- [client.js](../client.js)：计划视图/编辑器/横幅/元信息/直接同步；i18n。
- 测试：`test/core.test.js`、`test/milestone.test.js`、`test/tools.test.js`、`test/client-render.test.js`，新增 AL1 顺序 fixture。
- 文档：[MILESTONE-TAB.md](MILESTONE-TAB.md)、[EXECUTION-ORDER.md](EXECUTION-ORDER.md)（标注本方案取代其 plan-view 部分）、[CHANGELOG.md](../CHANGELOG.md)。
