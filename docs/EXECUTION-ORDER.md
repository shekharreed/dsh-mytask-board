# Milestone 执行顺序与依赖视图 · 设计复核

- Status: proposed（方案，未实现）
- Date: 2026-12-09
- Scope: Milestone 页签的排序与呈现。不改 `board.json`、不写 GitHub、不改顶层 `tasks` 看板。
- 目标：让看板回答三个问题——**先做谁、为什么现在不能做、做完解锁谁**；并让 UI 与 `milestone_status` 工具使用同一套顺序。

> **Superseded for the plan view:** the editable local plan in [EXECUTION-PLAN.md](EXECUTION-PLAN.md) is now the primary ordering (AI/user writes it once). This document's derived order, waves and critical path remain the **automatic fallback**; the UI sections that assume the derived order is the default plan view are superseded.

## 0. 结论

1. **数据是对的**：`depends`、`gates`、`blocked` 都由 issue 契约派生；问题在视图排序模型。
2. **排序模型是目录式的**：核心按 issue 编号输出（[milestone.js:539](../src/core/milestone.js#L539)），UI 按 Epic 分组、组内按 `layer` 再按编号（[client.js:831](../client.js#L831)）。跨 Epic 看就是编号目录，不是执行顺序。
3. **关键路径已有，但没有作为主轴**：`criticalPath` 只出现在摘要文字和 `关键路径` badge 里（[client.js:703](../client.js#L703)），不参与排序；依赖只以一句 `depends open: …` 出现（[client.js:777](../client.js#L777)），没有依赖/解锁清单。
4. **方案**：核心派生稳定的 `order`；新增「执行顺序」视图（默认），按依赖层分 wave 展示；每卡显示依赖 / 解锁 / 阻塞 chips；关键路径做顶部条；保留「按 Epic」。
5. **复核后对上一版的修正**（重要，见 §2.3）：
   - `ready` **不进排序键**，否则门禁一勾、依赖一关，所有序号都会跳；「先能做谁」改由顶部「现在可开工」条和筛选回答。
   - **补一个直接「同步」按钮**：现在同步藏在「+ 关联里程碑」表单里，缓存过期时用户找不到；这是本次交互必须一起修的。
   - 已完成 WP 默认隐藏/折叠，避免执行队列被 done 卡淹没。
   - 多里程碑**不合并执行顺序**，按里程碑分别排；「全部」保留摘要。
   - 公开字段保持精简：只加 `order` / `blocks` / `externalDeps` / `cycle`，不加 `waves` / `blockedBy` / `criticalRank`。
   - 客户端对旧 host 缺失字段做防御；`milestone_status` 工具 schema 同步更新。
   - 关键路径用 `depends` 推导并标注来源；**不解析 #17 正文的自然语言**。

## 1. 证据

### 1.1 缓存实测

数据源：`/home/devbox/project/appbase-cordis/.dsh/tasks/board.json`，`shekharreed/appbase#1`。

| 项 | 值 |
|---|---|
| 快照时间 | `2026-12-08T13:38:00.032Z`（复核时约 17 小时前，`stale=true`） |
| issue 数 | 35（29 个 WP、6 个 other、0 broken） |
| 当前 gates | G1–G7 **全部 false** |
| 当前 ready | 0 / 29 |
| 阻塞构成 | 28 个有未完成依赖；9 个有未勾选 owner gate；可重叠（SQL-00a 只被门禁阻塞，没有依赖） |
| 当前 `criticalPath` | 17 个 WP（最长链） |
| #17 正文 gates | 当前 G1–G7 已全部 `[x]`（只读核对，与缓存不一致） |
| 同步后预期 | 按当前 29 WP 计算，ready = 1（`AL1-SQL-00a`） |

> 结论：**“全部 blocked”里只有 1 个是门禁缓存直接造成的**——SQL-00a 没有依赖，只因缓存里 G1/G3 未勾选；同步后它就是唯一可开工项。其余 28 个被未完成依赖挡住，同步不会让它们变绿。排序逻辑不受影响，但 UI 必须把 stale/门禁状态和「同步」做成显眼的主路径，否则新顺序会被误读成“还是不能开工”。

### 1.2 当前排序的实际效果

以缓存为例：

- Mission 组（parent 17）按 layer 排：SQL-00a(L1) → SQL-00b(L2) → SQL-00(L3) → **HOST-01(L15)** → EXIT-01(L17)。
- HOST-01（#25）在组内就是第 4 个，但它的 depends 是 `API-04, API-05, EVT-05, SQL-03, SQL-06`。
- 跨组看，SQL/EVT/TBL/API 四个 Epic 依次展开，读起来是目录，不是“先做谁”。
- 文档 [MILESTONE-TAB.md](MILESTONE-TAB.md) 里“可开工优先”“what comes first reads top-down”的承诺，实际代码没有完整兑现。

### 1.3 #17 的路径 vs 派生链

#17 正文的关键路径是**阶段摘要**（含并行分支和区间）：

```
SQL-00a → SQL-00b → SQL-00 → SQL-01 → {SQL-02, SQL-03 并行}
→ SQL-06 → SQL-04 → TBL-01 → TBL-02..05（EVT-01 在 TBL-01 后）
→ API-01..04 和 API-05 → HOST-01 → API-06
```

按缓存 `depends` 推导的最长链是 17 个：

```
SQL-00a → SQL-00b → SQL-00 → SQL-01 → SQL-02 → SQL-06 → SQL-04
→ EVT-01 → TBL-02 → TBL-03 → TBL-04 → API-02 → API-03 → API-04
→ HOST-01 → API-06 → EXIT-01
```

差异来源：

- #17 是叙述，允许 `{SQL-02, SQL-03}`、`TBL-02..05` 这种并行/区间；不是逐卡链。
- 派生链在等长分支中选一条（SQL-02 而非 SQL-03；TBL-04 而非 TBL-05）。
- 派生链包含收尾门 `EXIT-01`；#17 正文把它写在 Exit gate 段落，不在路径里。
- `TBL-01` 的 depends 只有 `SQL-00`，所以 L4 就能开始；#17 正文把它放在 SQL-04 之后，是叙事顺序，不是依赖约束。

#17 正文自己写了：**"Each WP's exact `depends` list is in its issue."** 因此：

- **排序以逐卡 `depends` 为准**；
- 关键路径条展示 `depends` 推导链，并标注来源；
- 如果确实要严格展示 #17 正文那条，建议给 mission 的 YAML 加结构化 `critical_path:` 字段（P2），而不是解析自然语言。

### 1.4 当前同步入口的问题

同步表单只在 `formOpen || milestones.length === 0` 时渲染（[client.js:868](../client.js#L868)），而已链接里程碑时默认 `formOpen=false`；用户要先点「+ 关联里程碑」才能看到「同步」。同时 `onSync` 不带目标（[client.js:1403](../client.js#L1403)），多里程碑时无法可靠同步“当前选中的那个”。

这直接放大了 §1.1 的问题：缓存过期、门禁全 false，但用户没有显眼的刷新动作。

## 2. 数据与排序

### 2.1 公开字段（只加这些）

| 字段 | 类型 | 含义 | 消费方 |
|---|---|---|---|
| `order` | `number` | 本里程碑内的稳定阅读序号，1..N | UI、tool |
| `blocks` | `string[]` | 直接后继（已知 WP，去重，按 issue 号稳定排序） | UI、tool |
| `externalDeps` | `string[]` | `depends` 中不在本里程碑的 WP | UI、tool |
| `cycle` | `boolean` | 该 WP 在环中或依赖了环上的 WP | UI、tool |

不加：

- `waves`：客户端按 `layer` 分组即可。
- `blockedBy`：用现有 `openDeps` / `gatesUnchecked` / `clause` / `externalDeps` / `cycle` 组合。
- `criticalRank`：`criticalPath` 的数组下标客户端可算；排序用的 rank 只在核心内部。

现有字段保持：`layer`、`critical`、`ready`、`depends`、`openDeps`、`gatesUnchecked`、`reasons`、`criticalPath`。

### 2.2 不变量

1. `order` 在单个 milestone 内唯一，1..N。
2. DAG 内，任何已知依赖 `d → w` 都满足 `order(d) < order(w)`。
3. 同层（`layer` 相同）内，关键路径成员排在非成员之前。
4. `ready = openDeps.length === 0 && gatesUnchecked.length === 0 && clause !== '' && state !== 'closed' && !cycle`。
5. `blocks` 与 `depends` 互为反向边；只包含本里程碑内的已知 WP。
6. `criticalPath` 每条边都是真实 `depends` 边；确定性 tie-break。
7. 环和外部依赖不参与 `order` 的边，但会阻塞 `ready` 并在 UI 标注。

### 2.3 排序算法（稳定结构序）

```
known = wps with known wp id
edges = d -> w for each depends in known
blocks = reverse(edges), deduped, sorted by issue number
cycles = Kahn 未消化的节点（标记 cycle）
criticalPath = 确定性最长链（只走 DAG 部分）
rank[wp] = index in criticalPath, else Infinity

sort rows by:
  1. layer asc            // 依赖深度，leaf=1
  2. rank asc             // 同层先关键路径
  3. blocks.length desc   // 同层先解锁多的
  4. number asc           // 最后稳定 tie-break
assign order = 1..N
```

实现细节：非关键路径的 `rank` 用 `Number.MAX_SAFE_INTEGER`（不要用 `Infinity` 直接相减，`Infinity - Infinity` 是 `NaN`，比较器会失效）；两者都非关键路径时落到 `blocks.length` / `number`。

**为什么 `ready` 不参与排序**：

- 门禁勾选、依赖关闭会改变 `ready`；如果它参与排序，已完成/新解锁会让所有序号跳动，用户无法引用“第 27 位”。
- `order` 是“计划顺序”，`ready` 是“当前状态”。状态用徽标、顶部「现在可开工」条和筛选表达，不用行号表达。
- 这同时解决文档“可开工优先”和“稳定顺序”的矛盾：可开工是一个**视图/条**，不是排序键。

**为什么 `blocks.length` 参与**：同层内没有依赖约束，解锁多的 WP 更值得先做；它是结构量，不随门禁变化。

**为什么保留 `layer` 主序**：它给出一条真正的拓扑阅读顺序，也让 wave 并行可见；如果按 `rank` 全局排，会跨层跳跃，反而看不出“先做谁”。

**同层可并行**：`order` 是阅读/参考序号，不是严格串行调度。UI 的 wave 标题要写「同层可并行」。

### 2.4 关键路径确定性

当前 [criticalPathOf](../src/core/milestone.js#L408) 只按链长排序；等长时取 `depends` 数组顺序（再退到最终 `wps` 顺序）的第一条。对**同一快照**它是确定的，但语义上任意：实测同一个菱形，D 的 depends 写成 `[B, C]` 选 `A→B→D`，写成 `[C, B]` 选 `A→C→D`。换一次 issue 的依赖列举顺序就可能换一条关键路径，跨快照不可复现。

改为规范 tie-break：

- 每个节点取“到该节点的最长链”；等长时按（链长, 末端 issue 号, 整条链的 WP id 序列字典序）比较。
- 最终在所有链中取同一个比较器的最大值。
- 用 `visiting` 检测回边；环节点标记 `cycle`，不参与最长链。
- 结果必须与输入顺序无关；测试覆盖菱形等长分支和打乱输入的快照。

### 2.5 边界

| 场景 | 行为 |
|---|---|
| 依赖成环 | Kahn 剩余节点标 `cycle=true`；`order` 放在无环节点之后；UI 顶部红色提示；不栈溢出 |
| 外部依赖 | 不进边、不影响 layer；进 `externalDeps`；`openDeps` 继续包含，`ready=false` |
| 重复 depends | 去重后再建边和 chips |
| 自依赖 | 视为环 |
| 已关闭 WP | 参与 layer/criticalPath；`ready=false`；默认不渲染在“执行顺序”的开放区（见 §3.4） |
| 多个里程碑 | 每个 view 独立计算 `order`；不跨里程碑合并 |
| 上限 | 现有 `MAX_ISSUES` / 8 个里程碑不变；29 个节点规模无性能问题 |

### 2.6 关键路径的口径

- 文档和 UI 用「关键路径（按 depends 推导的最长链）」。
- 它衡量的是**结点数**，不是工期；没有 duration 数据，不能声称时间关键路径。
- 若 #17 要作为权威路径：在 mission YAML 加 `critical_path: [...]`，同步时存结构化字段，UI 可同时显示「mission path」；排序仍以 depends 为准。P2。

## 3. 交互

### 3.1 线框

```
┌ AL1 · shekharreed/appbase#1 ─────────────────────────────────────────────┐
│ 缓存 2026-12-08 21:38 (+08) ⚠ 已过期          [同步] [检查设计]          │
│ 29 WP · 完成 0 · 可开工 0 · 有依赖未完成 28 · 有门禁未勾选 9             │
│ G1☐ G2☐ G3☐ G4☐ G5☐ G6☐ G7☐   ← 缓存全未勾选；若已在 GitHub 勾选，点同步 │
│ 现在可开工：无。第一个阻塞：SQL-00a（门禁 G1 G3）；同步后再看。          │
│ 关键路径（按 depends 推导，17 项）                                       │
│ SQL-00a → SQL-00b → SQL-00 → SQL-01 → SQL-02 → SQL-06 → … → EXIT-01      │
├ [执行顺序] [按 Epic]   [全部] [可开工] [被阻塞] [只看关键路径]  🔍       │
├ L1 ─ 1 项 · 可开工 0 ────────────────────────────────────────────────────┤
│ 01  AL1-SQL-00a  #22  CP  L1   依赖 无 · 解锁 2（SQL-00b, SQL-00）        │
│     SQL gate glue…        门禁 G1☐ G3☐            [开工]  [更多]         │
├ L2 ─ 1 项 · 可开工 0 ────────────────────────────────────────────────────┤
│ 02  AL1-SQL-00b  #23  CP  L2   依赖 SQL-00a○ · 解锁 1（SQL-00）           │
…
├ L15 ─ 1 项 ──────────────────────────────────────────────────────────────┤
│ 27  AL1-HOST-01  #25  CP  L15  依赖 API-04○ API-05○ EVT-05○ SQL-03○ SQL-06○
│                                解锁 1（API-06）                           │
```

### 3.2 顶部信息层级

1. 里程碑标题、repo#number、stale、fetchedAt。
2. **计数**：可开工 / 有依赖未完成 / 有门禁未勾选（可重叠，标签写“涉及”）。不要用互斥口径误导。
3. **门禁条**：G1…G7 勾选状态；全未勾选时给“同步”按钮和一句解释。
4. **现在可开工**：`view.ready` 前几个；没有时显示第一个阻塞项和原因。
5. **关键路径条**：按 `criticalPath` 顺序，横向滚动；P0 只读，P1 点击定位。
6. 视图切换、筛选、搜索、计数 `shown / total`。

### 3.3 卡片

保留现有信息与主操作，重排层级：

- 第一行：`order`、WP、`#issue`、`CP`、`L{layer}`、状态。
- 第二行：标题。
- 第三行：`依赖` chips；`解锁` chips（最多 3 + `+N`）。
- 第四行：阻塞 chips（依赖未完成 / 门禁 / 契约缺失 / 外部依赖 / 环）；可开工显示绿色“可开工”。
- 第五行：设计路径、CP1 结果、worktree/session 事实；默认折叠到“更多”，避免 29 张卡太长。
- 操作：开工/继续（保留）、更多（保留）。

**Start 与 blocked**：不硬拦截（看板是决策辅助，不是调度器）；阻塞原因就在按钮上方。是否改成确认框，单独决策（§6）。

### 3.4 视图与状态

- 默认「执行顺序」；「按 Epic」保留旧分组（owner 视角）。
- 执行顺序按 **milestone** 分别渲染；「全部」模式保留摘要卡 + 每个里程碑自己的 waves，不合并成一条跨仓库序列。
- 已完成 WP：默认隐藏，提供「显示已完成」；或在 wave 内折叠。执行队列不应从 done 开始。
- 筛选：全部 / 可开工 / 被阻塞 / 只看关键路径；搜索。筛选后保留原 `order`，允许序号有空洞。
- 折叠状态：Epic 分组键和 wave 键必须加前缀（`group:` / `wave:`），否则 parent=18 和 layer=18 会撞 key。
- 依赖/解锁 chip：P0 只读展示；P1 点击定位。P1 的规则：目标被筛选或折叠时，先清筛选/展开目标 wave，再滚动；目标不可见时给 toast，不假装滚动。
- 关键路径条：`criticalPath` 顺序；P0 只读；P1 点击同 chip 规则。

### 3.5 同步

- 摘要卡/工具条增加**直接“同步”**，传 `{repo, number}`；表单保留用于“新增/更换关联”。
- `onSync` 改成带目标参数；`syncMilestone(target)` 使用目标而不是全局 `msRepo/msNumber`。
- stale 或 gates 全未勾选时，把同步放在顶部第一屏；同步成功后 `load()` 刷新顺序/ready。

### 3.6 窄屏与可访问性

- wave 标题与 chips 换行；关键路径条横向滚动；卡片主操作始终可见。
- chips 是 button；`aria-label` 带状态（“依赖 AL1-SQL-00，未完成”）。
- 颜色之外有 `CP`、`✓`、`○`、`?` 文本。
- 滚动/高亮尊重 `prefers-reduced-motion`。
- 环、外部依赖、缓存过期都有文本说明，不只靠颜色。

## 4. 协议与兼容

- **API**：`GET /api/task-board/state` 的 `milestones[].wps[]` 增加上述字段；additive，无新路由、无新存储、无迁移。
- **board.json**：不新增持久字段；`order`/`blocks`/`externalDeps`/`cycle` 全部读时派生。
- **工具**：`milestone_status` 摘要的 `blocked` 列表按 `order` 输出，并增加可选 `order` / `depends` / `blocks`；`MILESTONE_ROW_SCHEMA` 同步加属性。文本增加 `next`（第一个 ready；没有则第一个阻塞+原因）。旧字段不删。
- **客户端防御**：`wp.blocks ?? []`、`wp.externalDeps ?? []`、`wp.order ?? 位置`、`wp.cycle === true`；旧 host / 旧页面不会崩。
- **i18n**：新增 key 同时写 en/zh；其他 locale 继续走 en 回退。
- **依赖**：不新增 npm 包；`engines.dsh` 不变；core 保持无框架。
- **版本**：`board.json` 无 schema 变更；可在 CHANGELOG 记录行为变化（`wps` 顺序、tool blocked 顺序）。

## 5. 价值与验收

### 5.1 用户能在 10 秒内回答

- 现在能做谁？（顶部「现在可开工」/ 可开工筛选）
- 为什么 HOST-01 现在不能做？（5 个依赖 chips；它本身没有 owner gate）
- 做完 SQL-01 解锁谁？（解锁 chips）
- 整体先做谁？（wave 顺序 + 关键路径条）

### 5.2 验收标准

1. 缓存中的 AL1：任意已知依赖都排在依赖者之前。
2. HOST-01 排在 27（或至少 5 个前置之后），不再是第 4 个。
3. 第一张是 SQL-00a；关键路径 17 个且多次计算一致。
4. Sync 后 ready 从 0 变 1，SQL-00a；UI 顶部直接显示。
5. 「按 Epic」行为不回归；执行顺序默认；顺序记忆可持久化。
6. 环、外部依赖、已完成、空里程碑、多里程碑均有明确 UI。
7. `node --check client.js`、`npm run check` 全绿。

### 5.3 非目标

- 不做调度器/工期估算；不强制按顺序开工。
- 不写 GitHub；不持久化每个 WP 的执行状态。
- 不在 P0 画完整 SVG 依赖图。
- 不改顶层 tasks 的排序（它们没有 depends 字段）。

## 6. 风险与未决

| 风险/问题 | 处理 |
|---|---|
| #17 正文路径与派生链不同 | 排序用 depends；UI 标注“按 depends 推导”；要精确路径就加结构化 mission 字段（P2） |
| “先能做谁”是否要把 ready 放最上面 | 推荐稳定结构序 + 顶部 now 条；动态 ready-first 会让序号跳动，作为备选 |
| 29 张卡的信息密度 | 次要事实折叠；依赖/解锁用 chips；wave 折叠 |
| 同步按钮改签名 | 表单和摘要都传目标；测试覆盖 |
| 工具 blocked 顺序变化 | 文档 + CHANGELOG；schema additive |
| blocked 仍可开工 | 保持 advisory；是否确认框单独决定 |
| 多里程碑「全部」太长 | 每里程碑摘要 + 自己的 waves；不合并顺序 |
| 依赖图是否 P0 | 推荐 P2；先 chips + waves |

## 7. 分阶段与测试

### P0

- 核心：确定性关键路径 + 环保护；`order`/`blocks`/`externalDeps`/`cycle`；`wps` 按 order 输出。
- UI：执行顺序默认、wave、依赖/解锁 chips、关键路径条、门禁/stale 横幅、直接同步。
- 测试：AL1 依赖 fixture（HOST-01 回归）、所有依赖先后、等长链确定性、环、外部依赖；客户端渲染 wave/chips；API state 字段。

### P1

- chip 点击定位（清筛选/展开 wave）、只看关键路径、顺序记忆、`milestone_status` 的 order/next、已完成折叠/显示。

### P2

- SVG 依赖图；mission 结构化 `critical_path`；更细的 near-critical 标记。

### 测试矩阵

| 层 | 用例 |
|---|---|
| core | 依赖先后、HOST-01、等长链、环、外部依赖、重复依赖、closed、多里程碑 |
| API | `/state` 带新字段；旧字段不变 |
| tool | blocked 按 order；schema 接受新字段；文本 next |
| client | 渲染 wave/chips/横幅；旧行缺字段不崩；筛选/折叠键不冲突 |
| e2e | sync → 顺序 → ready 变化；现有 e2e 不回归 |

## 8. 改动清单

- [src/core/milestone.js](../src/core/milestone.js)：排序、关键路径、反向边、边界。
- [client.js](../client.js)：MilestoneTab 执行顺序视图、chips、条、横幅、同步、i18n。
- [src/host/tools.js](../src/host/tools.js)：order/next + schema（P0/P1）。
- [test/milestone.test.js](../test/milestone.test.js)、[test/client-render.test.js](../test/client-render.test.js)、[test/tools.test.js](../test/tools.test.js)：新测试与 fixture。
- [docs/MILESTONE-TAB.md](MILESTONE-TAB.md)：派生规则 + UI 说明；[CHANGELOG.md](../CHANGELOG.md)：行为变化。
