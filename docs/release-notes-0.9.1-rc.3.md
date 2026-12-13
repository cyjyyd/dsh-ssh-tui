# 0.9.1-rc.3 — 发布候选（冻结于 2026-12-13）

> **RELEASE CANDIDATE — NOT_RELEASE.** 本文档写于 2026-12-13 候选冻结，是发布准备材料，
> 不是发布回执；冻结时尚未发布，也尚未跑本轮的完整 CI。本准备单不创建 tag、不创建 GitHub
> Release、不执行 `npm publish`、不修改 dist-tags、不合并 PR。发布事务（tag
> `v0.9.1-rc.3`、GitHub Pre-release、npm `next`）由单独授权的发布单执行；`latest` 保持
> `0.9.0`。发布后的实际通道与读回以 registry 与 Release 页为准。

## 为什么有这个候选

上游在 `0.3.0-rc.1` 上做了一次 minor 迁移，同时我们自己的 Host 窗口里还挂着两条已经不再
维护的旧线。`0.9.1-rc.3` 只做两件事：**兼容上游最新线**，以及**把 `0.2.1` 及更早的兼容
摘掉**。运行时产品逻辑除下面 §0.3.0 兼容那一处特性探测外没有改动。

## Host 窗口（六条精确并集）

```text
0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1
```

- **新增** `0.3.0-rc.1`：上游最新线（npm `next`）。Node `>=24.9.0`，Cordis 4.2 / plugin
  1.2 / timer 1.3，该线把 `schemastery` 移到 `3.20`。
- **保留** `0.2.2-rc.1` … `0.2.2-rc.5`（上游 `latest` 是 `0.2.2-rc.5`）。
- **摘除** `0.2.1` 及更早：`0.2.0-rc.1` / `0.2.0-rc.2` / `0.2.1-rc.2` / `0.2.1-rc.5`
  不再声明支持。`package.json` 的 `dshReleases` 对它们明确写 `incompatible`，因此仍装在
  这些 Host 上的用户会被启动器**确定性拒绝**并提示升级，而不是静默加载一个没有验证过的
  组合。
- **默认开发线**是 `0.2.2-rc.5`：提交的 `package.json` 与 `package-lock.json` 安装它，
  默认 Linux leg 跑全量探针；`0.3.0-rc.1` 有自己的 Linux 与 Windows ConPTY leg。

## 0.3.0 的兼容缺口与修法

0.3.0 删除了**声明式 agent 启动列表**（`Config.agents`，上游注释写明「改用
`ctx.agents` 创建与恢复」），连带删掉了：

- `CONFIGURED_AGENT_IDENTITIES_KEY`（本插件启动行用它把 launcher 声明的 identity 交给
  Host 的 agent loop）；
- `LauncherAgentIdentity` 类型；
- `agent-loop/config-start-failed` 事件。

修法是特性探测，而不是分叉：

- 启动行改用**模块命名空间查找**取那个 key。静态命名导入一个已不存在的导出在 ESM 里是
  运行期 `SyntaxError`，不只是类型错误；找不到 key 时这一行什么都不 provide —— 因为
  0.3.0 上本来就没有「声明式」这回事，`main` agent 由本插件自己的
  `ctx.agents.create()` / `resume()` 创建与恢复，那条路径在两条线上都在用。
- 类型改为本文件内的结构声明（就是这一行用到的全部契约）。
- 启动失败通知改由已有的 `listenHostEvent(ctx, name, handler)` 按事件名订阅：没有该事件的
  Host 永远不会调用它，0.3.0 上创建失败会以 rejected promise 返回给已经在 await 的调用方。

## 兼容性声明与边界

- **Node.js 要求按 Host 区分，不要把两条线写成同一个下限**：
  - 本插件自身 `engines.node` 仍是 `>=24.9.0`（它在旧 Host 上的运行下限）。
  - Host `0.2.2-rc.5` 要求 Node `>=24.9.0`。
  - Host `0.3.0-rc.1` 要求 Node **`^24.22.3 || >=26.13.1`** —— 装这条 Host 必须满足
    Host 自己的 engines；Node 24.9.0 不满足它。
- 六条精确 Host 之外（例如 `0.3.0` 的 alpha、或尚未声明的 rc）一律 **NOT_ADMITTED**：
  不要因为「更新」就替换 Host，也不要用 `--force` / `--legacy-peer-deps` 绕过 peer 解析。
- 上游 provenance 的 `EVIDENCE_LIMITED` 状态不变：`0.2.2` 各 rc 与 `0.3.0-rc.1` 在声明
  范围内的准入是有限的，不等于所有终端/平台组合都已实测。
- **退役账本完整**：`dshReleases` 现在对每个已发布的 `0.2.1` 版本（`rc.1`…`rc.5` 与
  `alpha.1`…`alpha.5`）以及 `0.2.2` / `0.3.0` 的 alpha 都给出显式 `incompatible`，
  `0.2.0` 的两个 rc 同样如此；不存在「已发布但没有裁决」的版本。

> **⚠️ Windows Server 不在 `0.9.1-rc.3` 支持范围。**
> Windows Server 系列（含 Server 2025）不在本候选支持范围；历史 Windows Server 2025
> question-wait 双换行 CI RED 记录保留，服务端兼容性不作承诺。
>
> **Windows Server family (including Server 2025) is outside the supported scope of
> `0.9.1-rc.3`.** The historical Windows Server 2025 question-wait double-newline CI RED is
> kept as history; Server compatibility is not guaranteed.

## 验证状态（本准备单）

- **远端 CI（已核验）**：两次完整运行都是 **13/13 jobs success**
  （Linux 六条 Host 线 + Windows ConPTY 六条 + `rc5-characterization`）——
  run [`49086279548`](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/49086279548)
  attempt 1（head `77bddf5`），以及退役账本 / Node 说明 / E2E 移植之后的
  run [`49098205030`](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/49098205030)
  attempt 1（head `515cc9c`）。两次运行的 `0.3.0-rc.1` Linux 与 Windows leg 均通过。
  合并后 `main` 上的 push CI 由发布单单独记录，不在本文件里预先断言。
- **该轮 leg 覆盖范围**（按 job 实测）：默认线 `0.2.2-rc.5` 跑全量探针（含首启向导、粘贴、
  打包冒烟）；`0.3.0-rc.1` 跑同一套探针与打包冒烟；Linux 0.3.0 上 `Paste`、`Cut-link`、
  `Link-quality`、`Reply-copy` 四个单列探针按条件只在默认线执行，Windows 0.3.0 走自己的
  ConPTY 探针（粘贴、断线重连、窗口关闭、打包冒烟均有执行记录）。
- **title E2E 已移植并在两线真实通过**（不再有 skip）：
  `title-rename-e2e.test.mjs` 在 0.3.0 上走
  `sessionData.create → prepare → enter → announce`，由数据对象自身的 `flush`/`close`
  负责持久化与收尾，重开断言走 `sessionData.open(id, { mode: 'read' })`；两次重命名都在
  真实 Composer 上完成，并在关闭后从存储读回 `['Initial title', '端到端 🚀', '第二个标题']`
  的完整顺序，picker 索引在两次之间被真实失效。0.2.2 线保持原 writer 语义。
  该用例**不再需要「重开写句柄」这一步**：0.3.0 的写开会在重开数据里结算未完成的 turn，
  append 屏障随即报 seq mismatch（实测），那一步属于 store 自己的 resume 路径，不属于重命名。
- 本地：`npm run build` / `npx tsc --noEmit` 通过（默认线 `0.2.2-rc.5`）；title 两套在默认线
  与 0.3.0 线都通过（各 5/5、5/5）。
- **合并后 `main` push CI**：run
  [`49119525394`](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/49119525394)
  的 13 个 job 全部完成，其中 `test-windows (0.2.2-rc.5)` 因 **admission 锁释放的瞬时失败**
  红过一次（`retirement respects the bounded verified-lock timeout and preserves the
  original`：释放要先拿 transition 锁，拿不到就静默留下仍指向本进程活 owner 记录的
  canonical 链接，下一次获取于是等满 2 s 并 fail-closed）。该缺陷已定点修复——释放改为
  **有界重试**，并在同一路径的下一次获取前**补做未完成的释放**（只由持有者补做自己的
  释放，不改变任何存活判定），附带一条确定性回归用例；修复与本候选一并进入 `main`。
- **下一轮 HEAD 需要重跑完整 CI**：本轮 CI 结论对应 head `77bddf5`；退役账本、Node 说明与
  E2E 移植都会改变 HEAD，合并前必须在新 HEAD 上重新跑那 13 个 job。

## 与前两个候选的关系

- `0.9.1-rc.1`（2026-12-07 发布）与 `0.9.1-rc.2`（2026-12-12 发布）的发版说明原样保留为
  历史；`rc.2` 的冻结文本、后冻结更新与其 CI 结论不被本文件改写。
- `rc.2` 关闭的项（B2 首保存、spool admission 两阶段根因、question-wait 读取器一致性）
  在本候选继续有效，本轮不重新讨论。
