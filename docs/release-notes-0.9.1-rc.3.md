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

- Node.js 最低版本 `>=24.9.0`（两条线都是）。
- 六条精确 Host 之外（例如 `0.3.0` 的 alpha、或尚未声明的 rc）一律 **NOT_ADMITTED**：
  不要因为「更新」就替换 Host，也不要用 `--force` / `--legacy-peer-deps` 绕过 peer 解析。
- 上游 provenance 的 `EVIDENCE_LIMITED` 状态不变：`0.2.2` 各 rc 与 `0.3.0-rc.1` 在声明
  范围内的准入是有限的，不等于所有终端/平台组合都已实测。

> **⚠️ Windows Server 不在 `0.9.1-rc.3` 支持范围。**
> Windows Server 系列（含 Server 2025）不在本候选支持范围；历史 Windows Server 2025
> question-wait 双换行 CI RED 记录保留，服务端兼容性不作承诺。
>
> **Windows Server family (including Server 2025) is outside the supported scope of
> `0.9.1-rc.3`.** The historical Windows Server 2025 question-wait double-newline CI RED is
> kept as history; Server compatibility is not guaranteed.

## 验证状态（本准备单）

- 本地：`npm run build` / `npx tsc --noEmit` 通过（默认线 `0.2.2-rc.5`）；引脚、矩阵、
  `dshReleases`、根依赖与发版身份相关的定向测试通过；title 两套在默认线 **5/5**。
- `0.3.0-rc.1` 线：另建工作树按本轮引脚表安装（无 ERESOLVE），`tsc --noEmit` 通过；
  `title-rename-service.test.mjs` 已移植到该线的 `sessionData → prepare → enter → announce`
  建会话路径，**4/4 通过**（两条线共用一份夹具，按解析到的 store 包判断所在线）。
- **一处显式 skip**：`title-rename-e2e.test.mjs` 在 0.3.0 上标记跳过，理由写在跳过消息里 ——
  该用例建立在「先经 store 建会话、再 attach 一个持久化 writer handle」的 0.2.x 握手上，
  而 0.3.0 由数据服务自行发布会话（再 `prepare` 会得到 `SessionAlreadyExistsError`）。
  移植它需要按 0.3.0 的发布/写句柄模型重写该夹具；**这是本轮唯一未收口项**，且是显式可见
  的 skip，不是静默通过（title 域本身的契约由 `title-rename-service` 在该线覆盖）。
- **本轮完整 CI 尚未运行**：按准备单要求，先交审核，通过后才跑 CI 并进入发布流程。
  本文件不写任何本轮 CI 结论，也不把「本地通过」当作远端通过。

## 与前两个候选的关系

- `0.9.1-rc.1`（2026-12-07 发布）与 `0.9.1-rc.2`（2026-12-12 发布）的发版说明原样保留为
  历史；`rc.2` 的冻结文本、后冻结更新与其 CI 结论不被本文件改写。
- `rc.2` 关闭的项（B2 首保存、spool admission 两阶段根因、question-wait 读取器一致性）
  在本候选继续有效，本轮不重新讨论。
