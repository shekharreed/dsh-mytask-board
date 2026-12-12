# 工作区回收（显式）— 设计与评估

> 目标：把"开工时建出来的 worktree"变成可**显式回收**的资源。
> 原则：**不自动删除**；只有用户点、且全部守卫通过才动手；默认不删分支、永不加 `--force`。
> 状态：**已实施（P1–P3）**。基线：`feat/milestone-tab` @ `0a946c3`；实现提交见 `git log -- docs/WORKTREE-RECLAIM.md`。

## 0. 一句话

回收 = **先把会话搬离目录 → 再删工作树 → 分支默认保留**。任何一步的前置条件不成立就整体拒绝，且拒绝时不产生任何写入。

## 1. 目标与非目标

**目标**

1. 用户能对一个已完成（分支已合并）的工作包执行「回收工作区」，一次点击完成：迁移会话 → 删目录 → 复核。
2. 回收是幂等的：重复点不会二次破坏；目录已不存在时返回 `exists:false`，不再动其他东西。
3. 回收前能看到**准确的影响面**（dry-run）：会删哪个目录、分支是否已合并、哪些会话会被搬走、忽略文件会不会丢。
4. 失败可收住：迁移失败 → 不删目录；删除失败 → 目录和分支保持原样，只报告 git 的原始 stderr。

**非目标**

- 不做定时/自动回收，不做"issue 关闭后自动删"。
- 不 `--force`，不删除未推送的提交（分支默认保留，提交永远不因回收丢失）。
- 不碰源检出与其他目录：只允许 `<workspace>/<worktreeRoot>/<slug>`。
- 不修改 `board.json` 的 schema；唯一的 board 写入是"清掉指向空白会话的绑定"（见 §6）。
- 不删除会话本身（会话历史一条都不动）。

## 2. 事实基线（本次实测，非推断）

### 2.1 git 语义（在 `/tmp/wt-exp` 临时仓库实测）

| # | 操作 | 结果 |
|---|---|---|
| 1 | `git branch -d` 删除仍被 worktree 检出的分支 | 拒绝：`Cannot delete branch 'wp/clean' checked out at '…'` |
| 2 | `git worktree remove` 遇到 dirty（修改/未跟踪） | 拒绝：`fatal: … contains modified or untracked files, use --force to delete it` |
| 3 | `git worktree remove` 干净目录 | 成功；**分支保留** |
| 4 | 删除后 `git branch -d wp/clean` | 成功（已合并） |
| 5 | **干净但未合并**的 worktree `remove` | **成功**；分支与其提交仍在（可用 `worktree add` 恢复） |
| 6 | `git branch -d` 未合并分支 | 拒绝：`not fully merged`，要 `-D` |
| 7 | worktree 嵌套在另一个 worktree 内（`.dsh/worktrees/*` 正是这种） | add/remove 都成功 |
| 8 | **有进程 cwd 在目录里时 `remove`** | **仍然成功**，目录被删、进程留在已删除目录 |
| 9 | `remove` 一个未注册路径 | `fatal: … is not a working tree` |
| 10 | `git worktree list --porcelain` | `worktree <abs path>` / `HEAD <sha>` / `branch refs/heads/<name>`，可解析 |

**结论**：#5 与 #8 决定了设计必须自己把关——git 不会替我们挡住"未合并"和"会话还在里面"。

### 2.2 当前 appbase-cordis 的真实状态（只读评估脚本输出）

`.gitignore:20` 已忽略 `.dsh/`，工作区 `git status` 干净；`origin/main = a0bff0fb`（2026-12-10 03:57 Merge PR #69）。

| worktree | 注册 | 干净 | 领先 origin/main | 分支已合并 | 忽略文件 | 内部会话数 | 绑定会话 |
|---|---|---|---|---|---|---|---|
| `al1-sql-00` | ✅ | ✅ | 0 | ✅ | 133 | 1 | ⚠️ `bf9959f6` |
| `al1-sql-00a` | ✅ | ✅ | 0 | ✅ | 131 | **4** | ⚠️ `26d8f096`(12 轮) |
| `al1-sql-00b` | ✅ | ✅ | 0 | ✅ | 132 | 2 | ⚠️ `c3b55b42`(3 轮) |
| `al1-sql-01` | ✅ | ✅ | 0 | ✅ | 133 | 1 | ⚠️ `2c7c…` |
| `al1-sql-02` | ✅ | ✅ | 0 | ✅ | 134 | 1 | ⚠️ `4ea7…` |
| `al1-sql-03` | ✅ | ✅ | 0 | ✅ | 0 | 1 | ⚠️ `3c81…` |

**关键发现（决定了 §6）**：6 个工作树里**每一个**都有会话的 cwd 在里面，且不只有绑定会话——

- `al1-sql-00a` 内有 4 个 user 会话：`26d8f096`（绑定，12 轮）、`ed244626`（**未绑定，16 轮**）、`558aea9f`/`b37f3692`（空白）。
- 因此"只搬绑定会话"不够；**所有 cwd 在目录内的非空白会话都必须搬走**，否则它们会留下指向已删除目录的 cwd（DSH 的 bash/file 工具会 ENOENT）。

## 3. 不变量（实现与测试都以此为准）

- **I1 路径封闭**：目标必须满足 `realpath(path).startsWith(realpath(<workspace>/<worktreeRoot>) + '/')`，且自身不是符号链接（`lstat`），且不是工作区根、不是源检出（`/home/devbox/project/appbase`）。
- **I2 永不 force**：任何情况下不向 git 传 `--force`；dirty 就是拒绝。
- **I3 无悬空 cwd**：删除前，目录内所有会话的 cwd 必须已不在该目录内（迁移或已被 DSH 回落到别处）。
- **I4 分支默认保留**：删除分支是独立 opt-in，且必须 `git branch -d`（非 `-D`），失败不重试。
- **I5 dry-run 零副作用**：不写 board、不动 git、不 `resolveAgent`（不激活冷会话）、不删文件。
- **I6 只写一处 board**：仅当"绑定会话是空白"时清除该绑定；其余路径零 board 写入。

## 4. 状态与判定

```
ABSENT     路径不存在             → 返回 exists:false（幂等，不报错）
PRESENT    worktree 存在
  ├─ BLOCKED   任一守卫失败        → 返回 plan + blocked[]，不执行
  └─ READY     全部守卫通过        → 可执行（dryRun 亦然）
```

`/state` 的行里可附带 `reclaim: { exists, clean, merged, sessions: n, blocked: [] }` 作为按钮可用性的**提示**；但执行时服务端必须**重算**（见 §10）。

## 5. 守卫（逐条：判定命令 → 失败语义）

| # | 守卫 | 判定 | 失败时 |
|---|---|---|---|
| G1 | 路径合法 | 见 I1；`worktreePathFor(project, slug)` 计算，再做 realpath + lstat | 抛 `invalid_input`（不是"blocked"，因为这是参数错误） |
| G2 | 已注册 | `git -C <workspace> worktree list --porcelain` 中存在该路径（realpath 比较） | blocked `not-registered`（目录可能是手工残留，需人工判断） |
| G3 | 干净 | `git -C <path> status --porcelain` 输出为空 | blocked `dirty`（附前 5 条路径，提示先提交或 stash） |
| G4 | 已合并 | `git -C <path> rev-parse --abbrev-ref HEAD` 得分支（detached 时为 `HEAD`）；`git -C <workspace> rev-list --count origin/main..<ref>` === 0（`<ref>` 为分支名或 `HEAD`） | blocked `unmerged`（附 `unmergedSample`，最多 10 条 oneline）；除非 `allowUnmerged:true` |
| G5 | 无运行中会话 | 优先 `ctx.get('agents')?.get(id)?.status === 'running'`；该服务不可用时降级为 `sessions.get(id)` 是否已加载，并在 plan 标注 `runningDetection: 'partial'` | blocked `session-running`（附会话 id） |
| G6 | 会话可迁移 | `sessionController.resolveAgent` 与 `workingDirectory.set` 可用 | blocked `unavailable`（本部署不支持迁移，删除会导致悬空 cwd） |
| G7 | 非 git / 无 origin/main | `git rev-parse --show-toplevel`、`--verify origin/main` | blocked `no-base`（无法判断是否已合并） |

G3/G4/G5 的检查全部只读；`git worktree list`、`status`、`rev-list` 都是固定 argv、无 shell、有超时（沿用 `worktree.js` 的 `git()` 封装）。

## 6. 会话处置（核心）

对目录内**每一个**会话（来源：`sessionQuery.listSessions()` + `sessionCwdFor(id, header)`，与 `reconcileMilestoneSessions` 同一套探测），按下表决定：

| 会话形态 | 动作 | 说明 |
|---|---|---|
| 绑定 + 有轮次 | **move 到工作区根** | 保留绑定；关闭的 WP 行「查看会话」仍可打开，cwd 合法 |
| 绑定 + 空白 | **move 到根**，删树后 **detach + 清绑定** | 没有内容可保留；避免它在根目录成为 New Session 候选（C2）。detach/清绑定放在删树之后，删树失败时不会留下不可逆的绑定变更 |
| 未绑定 + 有轮次 | **move 到根** | 例如 `ed244626`（16 轮），必须保住可用性 |
| 未绑定 + 空白 | **move 到根**，删树后若仍是成员则 detach | 空白会话不迁移就只剩悬空 cwd，迁移后按孤儿规则处理 |
| subagent 会话 | 不动 | 历史子会话，隐藏且不再运行；若其 cwd 在内，只在 plan 里列出计数 |

**顺序理由**：实测 #8 证明"进程 cwd 在里面时 `remove` 仍会成功"，所以迁移必须在删除之前完成并复核。

`move` 的实现沿用现有 `moveSession`（`resolveAgent` → `workingDirectory.set`），失败即整体中止（G6）。迁移会向会话日志追加一条 `workspace-root/change` 与"工作目录已变更"的 inbox 提示——这是可见且可审计的副作用，接受。

迁移后的会话仍绑定在 `board.json` 上；若该 WP 以后重新打开并再次「开工」，`milestoneStart` 的 `reuseBoundSession` 会把它从工作区根再移进新建的 worktree（冷会话也支持），不需要人工介入。

## 7. 执行序列

```
1. reclaimPlan()              全量只读；blocked 非空 → 直接返回（零写入）
2. 拿 per-path 互斥锁          与 milestoneStart / milestoneClaim 共用
3. 执行前复核                 inspectWorktree 再跑一次；路径/干净/注册任何变化 → 中止
4. 迁移会话（逐个 move）       目录内所有会话搬回工作区根；任一失败 → 中止，不删目录
5. git worktree remove <path> 无 --force
6. 清理空白会话               detach；绑定的清绑定（唯一 board 写入，带 expectedRevision）
7. （可选）git branch -d      仅 removeBranch && 已合并
8. git worktree prune         幂等
9. 复核：路径不存在、会话 cwd 已不在其内、绑定状态符合 plan
10. 释放锁，返回 result
```

**为什么把"清绑定"放在删树之后**：删树是唯一不可逆的步骤。把它放在清绑定之前，意味着任何删树失败都不会留下"绑定已清、目录还在"的半状态——最坏也只是"会话已搬出、绑定还在"，可重试。

**回滚语义**

| 失败点 | 状态 | 处理 |
|---|---|---|
| 第 1–3 步 | 无任何写入 | 返回 blocked / 冲突 |
| 第 4 步（迁移中途） | 已迁移的会话在根，目录与绑定未动 | 中止，报告已迁移列表；不自动搬回（搬回会再产生一次目录切换） |
| 第 5 步（remove 失败） | 会话已全部在根；目录、绑定、分支都在 | 报告 git 的 stderr；可原地重试 |
| 第 6 步（detach/清绑定失败） | 目录已删 | 目录删除是主要目标；报告未清理的会话，下次 `state` 的孤儿清理会接手 |
| 第 7 步（branch -d 失败） | 目录已删，分支保留 | 默认安全（分支保留就是默认行为），只报告 |

## 8. API

新增动作 `milestone.reclaim`（只允许 `actor: 'user'` 路径调用；agent 工具不暴露）。

```jsonc
// request
{ "action": "milestone.reclaim",
  "payload": { "wp": "AL1-SQL-00a",
               "dryRun": true,          // 默认 false；客户端永远先跑一次 true
               "removeBranch": false,   // 默认 false
               "allowUnmerged": false,  // 默认 false
               "expectedPath": "/…/.dsh/worktrees/al1-sql-00a" } } // 执行时必填，见 §17.6

// response（dryRun 与 blocked 都走同一结构）
{ "ok": true,
  "wp": "AL1-SQL-00a",
  "path": "/…/.dsh/worktrees/al1-sql-00a",
  "relPath": ".dsh/worktrees/al1-sql-00a",
  "exists": true,
  "plan": {
    "worktree": { "registered": true, "clean": true, "ignoredFiles": 131,
                  "branch": "wp/al1-sql-00a", "detached": false,
                  "base": "origin/main", "baseSha": "a0bff0fb",
                  "ahead": 0, "merged": true, "unmergedSample": [] },
    "sessions": [ { "sessionId": "session-…", "bound": true, "turns": 12, "action": "move" },
                  { "sessionId": "session-…", "bound": false, "turns": 16, "action": "move" },
                  { "sessionId": "session-…", "bound": false, "turns": 0, "action": "move-detach" } ],
    "binding": "keep",            // keep | clear
    "branch": "keep"              // keep | delete
  },
  "blocked": [ { "code": "dirty", "message": "3 paths changed", "details": [" M a.ts"] } ],
  "bytes": 438829056,           // 计划时测得的目录大小（walk 上限 20 万项）
  "executed": false,
  "result": null                 // 执行后：{ worktreeRemoved, sessionsMoved, sessionsDetached,
                                 //            bindingCleared, branchRemoved, pruned, freedBytes }
}
```

**错误码**（沿用现有 `BoardError`）

- `not_found`：`wp` 不在任何已关联里程碑里。
- `invalid_input`：路径逃逸 / 不是 worktree 根下 / 符号链接。
- `unavailable`：git 不可用、超时、`remove` 失败（附 git 的 stderr 首行）。
- 守卫失败**不抛错**，走 `blocked[]`，便于 UI 逐条展示。

## 9. UI

- **入口**：只要该 WP 的 `worktree.exists === true`，`▾ 更多` 里就有 `回收工作区…`（不放在主按钮上，避免误触）。未完成/未合并也可以点开——先看 dry-run 计划与阻塞原因，确认按钮保持禁用。细节见 §17.7。
- **确认面板**：点击后先 `dryRun`，展示
  - 路径与分支（含 `ahead=N`、`merged ✅/❌`、`base origin/main @ a0bff0fb`）
  - "将删除 N 个忽略文件（如 node_modules）"
  - "将迁移 K 个会话到工作区根：…（含未绑定的 16 轮会话 ×1）"
  - "将清除空白会话的绑定"（如有）
  - 主按钮 `确认回收`，blocked 时禁用并逐条显示原因
  - 未合并时额外一个勾选："仍要回收（分支与提交保留）"——勾选后才传 `allowUnmerged`
  - 次级勾选：`回收后删除分支 wp/…`（默认不勾）
- **成功后**：toast + 刷新 `/state`；该行的事实行显示 `工作区：已回收`；`▾ 更多` 的回收项消失。
- **失败后**：红色错误条显示 `blocked.code + message`；不刷新（避免掩盖现场）。

## 10. 并发与 TOCTOU

- `milestone.reclaim` 与 `milestone.start` / `milestone.claim` 共用 **per-path 互斥**（`Map<absPath, Promise>` 串行队列）。
- 执行前**重算 plan**（第 1 步即执行前快照），任何守卫在 dryRun 之后变为失败 → 中止并返回新 plan。
- 不做跨进程锁：同一 workspace 的看板操作都经由同一个 Host 进程。

## 11. 副作用清单（精确到"写什么"）

| 对象 | 变化 | 可逆性 |
|---|---|---|
| `<path>` 目录 | 删除（含其中所有忽略文件，如 `node_modules`） | 可从分支重建（`git worktree add`），但忽略文件需重装 |
| git worktree 元数据 | 删除 + `prune` | 不可逆，但分支/提交不受影响 |
| 分支 `wp/<slug>` | **默认保留**；opt-in 时 `git branch -d` | `-d` 只删已合并的 |
| 会话日志 | 追加 `workspace-root/change`（迁移时） | 历史追加，不可撤销 |
| 会话成员资格 | 空白会话被 detach | 可再 attach |
| `board.json` | 仅在"绑定会话空白"时删除该 binding（revision+1） | 可用会话 id 重新绑定 |
| 其他 worktree / 源检出 / `.git` 配置 | **不触碰** | — |
| 网络 | **不请求**（不 fetch、不调 GitHub） | — |

## 12. 测试计划

| 层 | 用例 |
|---|---|
| `test/worktree.test.js` | 在临时 repo 上跑真实 git：dirty 拒绝、未合并拒绝/override 通过、非注册路径拒绝、路径逃逸拒绝、`--force` 不被使用（断言 argv） |
| `test/host.test.js` | dryRun 零写入（mock 记录 git/board 调用）；执行时"绑定已用→move""绑定空白→detach+清绑定""未绑定已用→move"；迁移失败→不删；`remove` 失败→目录与绑定保持；重复调用幂等 |
| `scripts/e2e-milestone.mjs` | 真 repo：start 建树 → `allowUnmerged` 回收 → 断言目录消失、**分支仍在**、会话 cwd 已离开、绑定仍在；再跑一次断言 `exists:false` 且无写入 |
| 真实数据 dry-run | 只读跑 §2.2 的 6 个目录，断言 plan 与人工评估一致（本设计已跑过一遍） |

## 13. 风险登记

| 风险 | 影响 | 缓解 |
|---|---|---|
| 删除忽略文件（`node_modules`） | 重建 worktree 需重新安装 | plan 显示数量；文档写明 |
| `origin/main` 过期导致误判"已合并" | 删除未合并的**工作树**（分支仍在） | plan 显示 `baseSha` 与最后提交时间；建议先 `git fetch`；提供 override 而非默认 |
| 冷会话被激活（`resolveAgent`） | 启动一个 agent 实例 | 仅对目录内会话，且是用户显式动作；plan 里列出 |
| 迁移部分失败 | 会话 cwd 与目录不一致 | 中止在删除之前；报告哪些已迁移 |
| 会话 cwd 探测不到（projection 缺失） | 漏迁移，留下悬空 cwd | 探测顺序：live → `workingDirectory` 投影 → `readSession` 日志里最后一条 `workspace-root/change`；三者都拿不到时把该会话标 `unknown` 并 **blocked**，不猜 |
| 路径被符号链接替换 | 误删别处 | realpath + lstat 双重校验，符号链接直接拒绝 |
| 与其他看板操作竞争 | 删到一半被 start 重建 | per-path 互斥 + 执行前重算 plan |
| `git clean -xdf` 删掉 `.dsh/worktrees` | 目录消失但 worktree 元数据残留 | 与本功能无关；文档提示 `git worktree prune` |
| 旧位置 `../wt-<slug>`（早期版本建的） | 本动作看不到也删不到 | 不在范围内（`START-WORK-FLOW.md` §2.4 已声明不迁移）；需要时人工处理 |
| worktree 处于 detached HEAD | 无法用分支名做合并判断 | G4 用 `origin/main..HEAD`；`branch` 记 null，`removeBranch` 不适用 |
| WP 已从里程碑中消失（重新 sync 后不在快照里） | 该目录无法通过本动作回收 | 明确列为限制：本动作以 WP 为入口；这类残留需人工 `git worktree remove` + `git worktree prune` |

## 14. 当前的回收评估（用本方案的守卫跑真实数据）

全部 6 个目录：**注册 ✅、干净 ✅、已合并 ✅**，且每个目录里都有会话 cwd（共 10 个会话，7 个有轮次、3 个空白）。逐个的处置计划：

| worktree | 迁移（有轮次） | 清理（空白） | 说明 |
|---|---|---|---|
| `al1-sql-00` | `bf9959f6`（4 轮，绑定） | — | |
| `al1-sql-00a` | `ed244626`（**16 轮，未绑定**）、`26d8f096`（12 轮，绑定） | `558aea9f`、`b37f3692` | 未绑定的 16 轮会话是必须迁移的典型 |
| `al1-sql-00b` | `c3b55b42`（3 轮，绑定） | `6ed35e03`（最初卡住的那个） | 空白会话只需 detach |
| `al1-sql-01` | `2c7c305c`（2 轮，绑定） | — | |
| `al1-sql-02` | `4ea7047e`（1 轮，绑定） | — | 12-10 已合入 |
| `al1-sql-03` | `3c8126fb`（1 轮，绑定） | — | |

- 合计：**7 个会话迁移到工作区根 + 3 个空白会话 detach**；没有 `allowUnmerged` 需求（6/6 已合并）。
- 预计副作用：删除 6 个目录、约 760 个忽略文件（133+131+132+133+134+0）；6 个分支默认保留；board 只在空白绑定场景写一次。
- 若只回收其中一部分：每个目录互不影响，可逐个执行。

## 15. 已定决策（六条全部采纳建议）

| # | 决策 | 结论 | 落地位置 |
|---|---|---|---|
| 1 | 未合并是否允许回收 | **默认禁止**；只有勾选 `仍要回收` 才传 `allowUnmerged:true`，且分支/提交必须保留 | §5 G4、§8 payload、§9 UI、§17.3 |
| 2 | 是否删分支 | **默认不删**；`removeBranch:true` 且 G4 通过才执行 `git branch -d`（永不 `-D`） | §7 第 7 步、§17.1 |
| 3 | 未绑定但有轮次的会话 | **迁移到工作区根**（保住可用性），不留在原地 | §6、§17.2 |
| 4 | 空白绑定会话 | 迁移到根后 **detach + 清绑定**；不归档 | §6、§7 第 6 步、§17.4 |
| 5 | 是否记录"已回收" | **不记录**；`/state` 按目录存在与否现算 | §4、§11 |
| 6 | subagent 历史会话 | **不处理**，只在 plan 里计数 | §6、§17.2 |

## 16. 与现有代码的接口（实施清单）

| 位置 | 需要新增 / 复用 | 说明 |
|---|---|---|
| `src/host/worktree.js` | 新增 `inspectWorktree({repoPath, worktreePath})` | 只读：注册状态（`worktree list --porcelain`）、`status --porcelain`、HEAD、ahead、忽略文件数 |
| | 新增 `removeWorktree({repoPath, worktreePath})` | 固定 argv `git worktree remove <path>`，**无 force**，复用现有 `git()` 的超时/错误封装 |
| | 新增 `deleteMergedBranch({repoPath, branch})` / `pruneWorktrees({repoPath})` | `git branch -d` / `git worktree prune` |
| `src/host/service.js` | 新增 `reclaimPlan(project, wp)` | 纯只读：G1–G7 + §6 会话计划 |
| | 新增 `milestoneReclaim(project, input)` | plan → 迁移 → 删树 → 复核 |
| | 复用 `worktreePathFor` / `worktreeRootFor` / `sessionCwdFor` / `sessionBlank` / `moveSession` / `sessionHeaders` / `sessionHeaderFor` / `reserveSession` / `ensureMilestoneMember` | 已有能力足够，不需要新依赖 |
| `src/core/board.js` | 复用 `clearMilestoneSession(board, key)` | 空白绑定会话的唯一 board 写入 |
| `src/host/api.js` | 新增 `case 'milestone.reclaim'` | 与 `milestone.start` 同一条 action 路由 |
| `client.js` | 里程碑行 `▾ 更多` 增加项 + dry-run 面板 | 复用现有 `apiAction` / `ActionButton` / toast 机制 |

## 17. 实现细节

### 17.1 `src/host/worktree.js`（唯一写 git 的模块；固定 argv、无 shell、无 force）

新增常量与纯函数：

```js
const BASE_REF = 'origin/main'
const MAX_SAMPLE = 10

/**
 * 解析 `git worktree list --porcelain`，不启 git 也能测。
 * @param {string} text
 * @returns {Array<{path: string, head: string|null, branch: string|null, detached: boolean}>}
 */
export function parseWorktreeList(text)
```

解析规则：记录之间空行分隔；`worktree <path>`、`HEAD <sha>`、`branch refs/heads/<name>`，含 `detached` 行时 `branch:null, detached:true`。

```js
/**
 * 只读探测一个 worktree。dirty / unmerged 不是错误，只有 git 不可用才抛错。
 * @returns {Promise<{registered:boolean, clean:boolean, dirtyCount:number, dirtySample:string[],
 *   head:{detached:boolean, branch:string|null, sha:string|null},
 *   base:{ref:string, sha:string|null}, ahead:number|null, merged:boolean|null,
 *   unmergedSample:string[], ignoredFiles:number|null}>}
 */
export async function inspectWorktree({ repoPath, worktreePath, base = BASE_REF })
```

执行顺序（全部只读）：

1. `git(repoPath, ['worktree', 'list', '--porcelain'])` → `parseWorktreeList`；用 `realpath` 两边比较（目录已消失时退化为字符串比较）。
2. 不在列表 → `registered:false`，其余字段尽量填，便于 UI 解释"目录在但不是注册工作树"。
3. `gitOrNull(worktreePath, ['status', '--porcelain'])` → `dirtyCount` 与 `dirtySample`（前 10 行）。
4. `gitOrNull(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD'])`；结果 `'HEAD'` 视为 detached。
5. `head.sha` 取 porcelain 的 `HEAD <sha>`（不依赖目录可读）。
6. `base.sha`：`gitOrNull(repoPath, ['rev-parse', '--verify', base])`；拿不到 → `merged:null`（G7 会 block）。
7. `ahead`：`gitOrNull(repoPath, ['rev-list', '--count', `${base}..${sha}`])`——**用 sha 不用分支名**，detached 与"分支被移动"都不会误判。
8. `merged = ahead === 0`。
9. `unmergedSample`：`gitOrNull(repoPath, ['log', '--oneline', '-10', `${base}..${sha}`])` 按行。
10. `ignoredFiles`：`gitOrNull(worktreePath, ['status', '--porcelain', '--ignored=matching'])` 中 `!!` 行计数；失败/超时 → `null`（表示未统计，**不阻塞**）。
11. 任何 git 超时 → `BoardError('unavailable', …)`（沿用 `git()` 的 120s 超时与 `maxBuffer`）。

```js
export async function removeWorktree({ repoPath, worktreePath })
```

1. 重新 `git worktree list --porcelain` 确认仍注册（防 TOCTOU）；未注册 → `BoardError('invalid_input', '… is not a registered worktree')`。
2. `git(repoPath, ['worktree', 'remove', worktreePath])`——**argv 中永远没有 `--force`**（单测会记录并断言）。
3. 返回 `{ removed: true }`；git 报错原样抛 `unavailable`（取 stderr 首行）。

```js
export async function deleteMergedBranch({ repoPath, branch })  // SAFE_BRANCH 校验 → git branch -d
export async function pruneWorktrees({ repoPath })              // git worktree prune
```

### 17.2 service：会话枚举 `sessionsInDirectory`

```js
/**
 * @returns {Promise<{inside: Array<{sessionId, header, cwd, bound: string|null,
 *   blank: boolean, turns: number, subagent: boolean}>,
 *   unknown: string[], partial: boolean}>}
 */
async sessionsInDirectory(project, board, dirPath)
```

算法：

1. `headers = await this.sessionHeaders()`；从 `board.milestoneSessions` 反查 `boundBySession`。
2. 逐个会话求"当前 cwd"，顺序：`sessionDirectory(id)`（live）→ `projectionCache.cachedSnapshot(header, ['workingDirectory'])` → 会话日志里最后一条 `workspace-root/change` → `header.cwd`。
3. **已知的 cwd 即权威**：live 或投影有值就直接用，不再读日志（投影与日志折的是同一批 `workspace-root/change` 事件）。只有 live 与投影都没有的会话才读日志；日志读取做请求内缓存（`Map<sessionId, {cwd, turns}>`），总数上限 `MAX_SESSION_LOGS = 200`，超过 → `blocked: too-many-sessions`（防御性，正常永不触发）。
4. 只保留 `cwd === dirPath || cwd.startsWith(dirPath + '/')` 的会话。
5. `turns` 从同一份日志缓存取（`turn/start` 计数）；`blank = turns === 0`。
6. **绑定会话**如果 cwd 无法确定（live/投影/日志都失败）→ 记入 `unknown`，由 plan 转成 `blocked: session-unknown`；未绑定会话的 unknown 只记 `partial:true`（不阻塞，见 §13 风险表）。
7. `origin === 'subagent'` 的会话单独计数，**不迁移**。

### 17.3 `reclaimPlan(project, input)`（只读）

```js
const board = await this.board(project)
const { issue } = findWorkPackage(board, wp)                 // 未知 → not_found
const spot = this.worktreePathFor(project, workPackageSlug(issue.wp))  // 已做根目录/`..` 校验
if (!existsSync(spot.path)) return { exists: false, plan: null, blocked: [] }
if (lstatSync(spot.path).isSymbolicLink()) throw BoardError('invalid_input', …)
const real = await realpath(spot.path)
const rootReal = await realpath(this.worktreeRootFor(project).abs)
if (!real.startsWith(rootReal + sep)) throw BoardError('invalid_input', …)
const info = await inspectWorktree({ repoPath: project.path, worktreePath: spot.path })
const { inside, unknown } = await this.sessionsInDirectory(project, board, spot.path)
```

阻塞项按顺序聚合（全部只读，不短路——UI 要一次看到所有原因）：

| code | 触发 | 附带的细节 |
|---|---|---|
| `not-registered` | `info.registered === false` | 目录存在但不是注册工作树 |
| `dirty` | `info.dirtyCount > 0` | `dirtySample` |
| `unmerged` | `!allowUnmerged && info.merged === false` | `ahead`、`unmergedSample` |
| `session-running` | 目录内任一 live 会话 `status === 'running'` | 会话 id 列表 |
| `session-unknown` | 绑定会话 cwd 无法确定 | 会话 id |
| `no-migration` | 需要迁移但 `resolveAgent`/`workingDirectory.set` 不可用 | — |
| `no-base` | `info.base.sha === null` | base ref |
| `too-many-sessions` | 日志读取超限 | 上限 |

plan 结构（与 §8 的响应一致）：

```js
{ path, relPath, exists: true,
  plan: { worktree: info, sessions: [{sessionId, bound, turns, action}],
          binding: blankBound ? 'clear' : 'keep', branch: removeBranch && info.merged ? 'delete' : 'keep' },
  blocked: [...] }
```

`action` 取值：`move`（有轮次，迁移到工作区根并保留绑定）、`move-detach`（空白，迁移到根后摘成员、清绑定）、`leave`（subagent，不迁移）。执行器对所有非 `leave` 的项先迁移，删树后只对 `move-detach` 做 detach/清绑定。

### 17.4 `milestoneReclaim(project, input)`（执行）

```js
const plan = await this.reclaimPlan(project, input)
if (!plan.exists || plan.blocked.length > 0) return { ...plan, executed: false, result: null }
if (input.dryRun === true) return { ...plan, executed: false, result: null }
const release = await this.lockWorktree(plan.path)
try {
  const fresh = await inspectWorktree(...)               // 执行前复核（第 3 步）
  if (!fresh.registered || fresh.dirtyCount > 0) return { ...plan, executed: false, blocked: [recheck] }

  const moved = [], failed = []
  for (const s of plan.plan.sessions.filter(x => x.action !== 'leave')) {
    if (await this.moveSession(s.sessionId, project.path)) moved.push(s.sessionId)
    else failed.push(s.sessionId)
  }
  if (failed.length > 0) return { ...plan, executed: false, result: { moved, failed } }  // 不删

  await removeWorktree({ repoPath: project.path, worktreePath: plan.path })              // 唯一不可逆

  const detached = []
  for (const s of plan.plan.sessions.filter(x => x.action === 'move-detach')) {
    if (await this.detachFromWorkspace(project, s.sessionId)) detached.push(s.sessionId)
  }
  if (plan.plan.binding === 'clear') await this.clearBinding(project, key)               // 唯一 board 写入
  let branchRemoved = false
  if (plan.plan.branch === 'delete') { try { await deleteMergedBranch(...); branchRemoved = true } catch (e) { notes.push(...) } }
  await pruneWorktrees({ repoPath: project.path })
  return { ...plan, executed: true, result: { worktreeRemoved: true, moved, detached, bindingCleared, branchRemoved, notes } }
} finally { release() }
```

两个辅助方法：

- `moveSession(id, path)`：现有实现（`resolveAgent` → `workingDirectory.set`），追加 `this._openSessions.delete(id)`（目录已变，旧"面板打开过"的标记不再有意义）。
- `detachFromWorkspace(project, id)`：`workspace.detachSession(id)` + `_reservedSessions.delete` + `_openSessions.delete`；失败只记 warning（§7 第 6 步语义：目录已删，孤儿清理会接手）。

### 17.5 per-path 互斥锁

```js
async lockWorktree(path) {
  const map = this._worktreeLocks ?? (this._worktreeLocks = new Map())
  const previous = map.get(path) ?? Promise.resolve()
  let release
  const current = new Promise((resolve) => { release = resolve })
  map.set(path, previous.then(() => current))
  await previous
  return () => { release(); if (map.get(path) === current) map.delete(path) }
}
```

`milestoneStart` 与 `milestoneClaim` 在"创建 worktree → 绑定写库"这段用同一把锁（键为 `spot.path`），避免"回收正在跑时开工重建"。锁只在进程内；同一 workspace 只有一个 Host 进程（§10）。

### 17.6 API 契约补充

- 执行（`dryRun:false`）必须带 `expectedPath`，服务端 `realpath` 后比较；不一致 → `invalid_input`（"工作区在计划之后发生变化，请重新打开对话框"）。
- 阻塞不抛错：HTTP 200 + `blocked[]`；`invalid_input` / `not_found` / `unavailable` 走现有错误映射（400/404/503）。
- 路由：`src/host/api.js` 的 action switch 加 `case 'milestone.reclaim'`，与 `milestone.start` 同一入口。

### 17.7 客户端（`client.js` 的 `MilestoneTab`）

入口放在行内 `▾ 更多` 菜单（与 `复制命令` 同级）；只要 `wp.worktree.exists === true` 就显示，点了先跑 dry-run——**即使被阻塞也打开面板**，让用户看到原因。

状态：`const [reclaim, setReclaim] = useState({ open:false, loading:false, plan:null, error:'', busy:false, unmergedAck:false, removeBranch:false })`。

交互：

1. `openReclaim(wp)` → `apiAction(workspaceId, 'milestone.reclaim', { wp, dryRun: true })`。
2. 面板渲染：路径、`branch`、`ahead`、`base`、`ignoredFiles`、会话表（`id.slice(0,8)` + 绑定 + 轮次 + 动作）、`blocked[]` 逐条。
3. `确认回收` 按钮：`blocked.length > 0` 或（`unmerged` 且未勾 `unmergedAck`）时禁用。
4. 勾选项：`仍要回收（分支与提交保留）`（仅未合并时出现）、`回收后删除分支 wp/…`（仅已合并且有分支时出现）。
5. 提交：`apiAction(ws, 'milestone.reclaim', { wp, expectedPath: plan.path, allowUnmerged: unmergedAck, removeBranch, dryRun: false })`。
6. 成功：`setToast(t('milestoneReclaimDone'))` + `await load()`；失败：面板内红字显示 `blocked`/错误，不关闭。

新增 i18n key（zh / en 各一份）：

| key | zh | en |
|---|---|---|
| `milestoneReclaim` | 回收工作区… | Reclaim worktree… |
| `milestoneReclaimPath` | 路径 | Path |
| `milestoneReclaimMerged` | 已并入 {base} | Merged into {base} |
| `milestoneReclaimUnmerged` | 分支还有 {n} 个未合并提交 | {n} unmerged commit(s) |
| `milestoneReclaimSessions` | 将迁移 {moved} 个会话、清理 {blank} 个空白会话 | Moves {moved} session(s), clears {blank} blank one(s) |
| `milestoneReclaimIgnored` | 将删除 {n} 个忽略文件 | Removes {n} ignored file(s) |
| `milestoneReclaimForce` | 仍要回收（分支与提交保留） | Reclaim anyway (branch and commits kept) |
| `milestoneReclaimBranch` | 回收后删除分支 {branch} | Delete branch {branch} after reclaim |
| `milestoneReclaimConfirm` | 确认回收 | Reclaim |
| `milestoneReclaimDone` | 工作区已回收 | Worktree reclaimed |
| `milestoneReclaimBlocked` | 无法回收 | Cannot reclaim |

### 17.8 日志（便于事后审计）

```
task-board: reclaimed worktree <relPath> (branch <b> kept|deleted, moved N, detached M)
task-board: reclaim blocked for <wp>: <codes>
task-board: reclaim stopped at <step>; <error>
task-board: could not detach <id> after reclaim; the orphan cleanup retries
```

### 17.9 测试矩阵（逐条，含断言点）

```
test/worktree.test.js
  parseWorktreeList       普通 / detached / 多块 / 空输出
  inspectWorktree         clean+merged；dirty（dirtyCount、sample）；unmerged（ahead、sample）；
                          not-registered；目录缺失；base 不可解析 → merged:null
  removeWorktree          成功；dirty 抛 unavailable 且目录仍在；argv 不含 --force（断言）
  deleteMergedBranch      已合并成功；未合并失败且分支仍在
  pruneWorktrees          幂等

test/host.test.js
  reclaimPlan             dry-run 零写入（不调 removeWorktree、不调 withBoard）
  reclaimPlan             dirty / unmerged / session-running 各自 blocked 且零写入
  milestoneReclaim        绑定已用 → move 到根，绑定保留
  milestoneReclaim        绑定空白 → move + detach + 清绑定（board revision+1、键消失）
  milestoneReclaim        未绑定 16 轮 → 也 move 到根
  milestoneReclaim        move 失败 → 不调 removeWorktree，目录与绑定不动
  milestoneReclaim        removeWorktree 抛错 → 会话已迁移、绑定未清
  milestoneReclaim        重复执行 → exists:false 且零写入
  锁                      并发两次 reclaim：第二次排队并看到 exists:false

scripts/e2e-milestone.mjs
  start 建树 → allowUnmerged 回收 → 目录消失、分支仍在、会话 cwd 在根、绑定保留
  再次回收 → exists:false、无 git 变更
```

## 18. 代价与收益（评估）

| 项 | 量 |
|---|---|
| 新增代码 | `worktree.js`：`parseWorktreeList` + `inspectWorktree` + `removeWorktree` + `deleteMergedBranch` + `pruneWorktrees`（约 120 行）；`service`：`sessionsInDirectory` + `reclaimPlan` + `milestoneReclaim` + `detachFromWorkspace` + `lockWorktree`（约 220 行）；1 个 API case；1 个 UI 菜单项 + 确认面板 + 11 个 i18n key |
| 新增测试 | `test/worktree.test.js` 6 条（真实 git 的临时 repo）、`test/host.test.js` 9 条、`scripts/e2e-milestone.mjs` 2 条（见 §17.9） |
| 新增依赖 | 无（复用 `execFile` 封装、`moveSession`、`clearMilestoneSession`） |
| 每次回收的动作 | ≤ 10 次 git 只读 + 1 次 `worktree remove` + N×2 次会话迁移调用 |
| 收益 | 单次回收可释放一个 worktree（含约 130 个忽略文件）；消除"已合并分支的工作树长期堆积"；把"会话 cwd 指向已删目录"这类问题从**事后故障**变成**事前守卫** |

最坏情况下（会话迁移失败）它什么都不删——这是本方案"可靠、无副作用"的核心：**删除是最后一步，且前面每一步都可独立审计**。

## 19. 实施拆分

| 阶段 | 内容 | 验收 |
|---|---|---|
| P1 核心 | `src/host/worktree.js` 增 §17.1 的 5 个导出；`service` 增 §17.2–17.5；`api.js` 分发；`test/worktree.test.js` + `test/host.test.js` | `npm test` 全绿，§17.9 的 worktree/host 用例逐条通过 |
| P2 UI | §17.7 的菜单项、计划面板、blocked 列表、两个勾选、11 个 i18n key | `test/client-render.test.js` 断言入口随 `worktree.exists` 出现、确认按钮随 `blocked`/`unmerged` 禁用 |
| P3 端到端 | `scripts/e2e-milestone.mjs` 两条用例（§17.9）+ 真实数据只读 dry-run 断言 + CHANGELOG/README | `npm run e2e:milestone` 新增用例通过；对 appbase-cordis 的 6 个目录跑 dry-run，结果与 §14 一致 |

> 本方案不改变"开工"链路；回收是它的逆操作，且只能由用户显式触发。
