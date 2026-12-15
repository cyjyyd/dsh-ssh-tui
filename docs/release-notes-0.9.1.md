# 0.9.1 — 已发布 Stable（2026-12-15）

> **PUBLISHED STABLE — 2026-12-15.** `0.9.1` 从已发布的 `0.9.1-rc.3` 转正；源码基线与
> rc.3 相同（`57b682267a64a7b6705df263bf4d87577329d3c8`，tree
> `cc9c4fcbe287cb4101f7aec2a51c4172f0af10f4`），产品代码不变，只改版本身份、lock 根版本、
> 发版说明与仓库内状态文档/版本钉死测试。正式 tag `v0.9.1`、GitHub Release 与 npm `latest`
> 在同一发布事务中创建；精确的 tag object、release id、tarball SHA-256 / SRI / shasum 与
> dist-tags 读回记录在发布回单中（包内文档不能自引用发布后的哈希）。

`0.9.1` 不是 `0.9.0` 的重新打包，也不是新功能版本：它是 `0.9.1-rc.3` 观察后的稳定转正。
相对 `0.9.0`，它兼容上游最新线 `0.3.0-rc.1`，并把 `0.2.1` 及更早的兼容声明确定性摘除。

## 当前发布状态

| 对象 | 状态 |
|---|---|
| 当前 Stable | `0.9.1`（2026-12-15；GitHub Release 与 npm `latest` / `next`，六条精确 Host） |
| 上一 Stable / 历史 | `0.9.0`（2026-11-26，九条精确 Host；GitHub Release 与 npm 历史版本） |
| 更早 Stable / 历史 | `0.8.6`（七个冻结 Host）、`0.9.0-rc.1`（2026-11-24）均为历史 |
| 已发布预发布 / 历史 | `0.9.1-rc.1`（2026-12-07）、`0.9.1-rc.2`（2026-12-12）、`0.9.1-rc.3`（2026-12-13）；保留在 npm，不回写其工件 |
| 未来开发线 | `0.9.2` — **尚未发布**；无 tag / Release / npm 版本，本版本不包含任何 0.9.2 改动 |

发布读回（2026-12-15）：npm `latest` = `0.9.1`，`next` = `0.9.1`；RC 版本
`0.9.1-rc.1` / `0.9.1-rc.2` / `0.9.1-rc.3` 仍保留在 registry，不被覆盖或 unpublish。
这是 2026-12-15 的读回快照，不是永久指针承诺。发布后独立在 registry 上重新下载的字节读回
仍为 HOLD，不能把执行层发布回单当作独立字节验证。

## 为什么是 0.9.1

`0.9.1-rc.3` 只做两件事：**兼容上游最新线**，以及**把 `0.2.1` 及更早的兼容摘掉**。
运行时产品逻辑除 `0.3.0` 兼容那一处特性探测外没有改动；稳定转正不再新增任何用户功能，
不修改 `src/**`。

- **新增** `0.3.0-rc.1`：上游最新线（npm `next`）。Cordis 4.2 / plugin 1.2 / timer 1.3，
  该线把 `schemastery` 移到 `3.20`。
- **保留** `0.2.2-rc.1` … `0.2.2-rc.5`（上游 `latest` 是 `0.2.2-rc.5`）。
- **摘除** `0.2.1` 及更早：`0.2.0-rc.1` / `0.2.0-rc.2` / `0.2.1-rc.2` / `0.2.1-rc.5`
  不再声明支持。`package.json` 的 `dshReleases` 对它们明确写 `incompatible`，因此仍装在
  这些 Host 上的用户会被启动器**确定性拒绝**并提示升级，而不是静默加载一个没有验证过的
  组合。
- **默认开发线**是 `0.2.2-rc.5`：提交的 `package.json` 与 `package-lock.json` 安装它，
  默认 Linux leg 跑全量探针；`0.3.0-rc.1` 有自己的 Linux 与 Windows ConPTY leg。

rc.2 关闭的项（B2 首保存、spool admission 两阶段根因、question-wait 读取器一致性）以及
rc.3 的 `fix(diagnostics): finish a failed lock release before the next acquisition` 修复
在本版本继续有效。

## 兼容范围：六条精确 Host

Node.js 最低版本为 `>=24.9.0`。声明窗口是精确并集，不是无界 semver：

```text
0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1
```

| Host pin | 0.9.1 状态 | 证据性质 |
|---|---|---|
| `0.2.2-rc.1` | 已发布范围有限技术准入 | Linux 全量腿 + Windows ConPTY 腿 |
| `0.2.2-rc.2` | 已发布范围有限技术准入 | Linux + Windows ConPTY；上游来源 `EVIDENCE_LIMITED` |
| `0.2.2-rc.3` | 已发布范围有限技术准入 | Linux + Windows ConPTY；上游来源 `EVIDENCE_LIMITED` |
| `0.2.2-rc.4` | 已发布范围有限技术准入 | Linux + Windows ConPTY + rc.4/rc.5 characterization；上游来源 `EVIDENCE_LIMITED` |
| `0.2.2-rc.5` | 已发布范围有限技术准入；默认开发线 | 提交的 manifest/lock 安装它，默认 Linux leg 跑全量探针与打包冒烟；上游来源 `EVIDENCE_LIMITED` |
| `0.3.0-rc.1` | 已发布范围有限技术准入 | Linux + Windows ConPTY + 打包冒烟；上游来源 `EVIDENCE_LIMITED` |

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
  范围内的准入是有限的，不等于所有终端/平台组合都已实测；#42 的 provenance Gate 状态不因
  本次发布改写。执行层发布不生成或声称完整上游 attestation / `FULL_PASS`。
- **退役账本完整**：`dshReleases` 对每个已发布的 `0.2.1` 版本（`rc.1`…`rc.5` 与
  `alpha.1`…`alpha.5`）以及 `0.2.2` / `0.3.0` 的 alpha 都给出显式 `incompatible`，
  `0.2.0` 的两个 rc 同样如此；不存在「已发布但没有裁决」的版本。
- **Windows Server 系列（含 Server 2025）不在 0.9.1 支持范围。历史 Windows Server 2025 question-wait 双换行 CI RED 仍保留，根因未明；不保证 Server 兼容性。**
- **Windows Server family (including Server 2025) is outside the supported scope of 0.9.1. The historical Windows Server 2025 question-wait double-newline CI RED remains, with root cause unknown; Server compatibility is not guaranteed.**
- 原始 RED：[Actions 44881356855 / job 136777141174](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/44881356855/job/136777141174)。
  独立 bounded D5 审计：[PR #89 comment 7090676703](https://github.com/cyjyyd/dsh-ssh-tui/pull/89#issuecomment-7090676703)。
- **支持的桌面 Windows 范围**：Windows 10 / Windows 11 桌面版，使用 Windows Terminal 或
  conhost。Windows 10 仅在既有 CI / 真机范围内做**有界实测**，不等于所有 Windows 10
  配置通过。CI 在 GitHub Windows runner 的 ConPTY 上覆盖六条 Host 线；该 runner 是测试
  基础设施，不构成对 Windows Server 的支持。真机 Windows 11、特定终端/IME 组合仍为
  `NOT_MEASURED`，本版本不声称“所有桌面 Windows 组合都已通过”。

## Search 出口、计费与 credential 警告

`0.2.2-rc.5` 的 DeepSeek 模型路由（`deepseek-official` / `deepseek-account`）默认走
**Messages Search**；其他路由或没有模型请求时可选择 **Search API**。
`llm-deepseek.baseURL` 只是模型网关，**不会自动约束搜索端点**。legacy Messages Search
使用独立的 `web-search-deepseek.baseURL` / `DEEPSEEK_SEARCH_BASE_URL`（官方默认
`https://api.deepseek.com/anthropic/v1/messages`）和对应密钥；Search API 则使用其自身
来源（source）的 origin 与 key，不继承模型网关。

搜索请求可能被上游单独计费，但 Relay 的 token 统计只汇总对话 turn 的 usage；辅助搜索
请求事件不携带 usage，也不进入 `/status` 的 Relay totals。默认 provider / API /
credential outlet 的既有警告继续保留：不要把真实生产 credential 写入测试或仓库；
相关测试只使用 fake key、loopback/mock HTTP 和 `fetch` tripwire，**不会向真实官方或
网关发起请求**。

## 验证与证据状态

- **源码 CI（适用已验范围）**：`57b682267a64a7b6705df263bf4d87577329d3c8`
  （`v0.9.1-rc.3` peeled，也是 `release/0.9.1` 的基线）的 main push CI
  run [`49121933227`](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/49121933227)
  **13/13 jobs success**：Linux 六条 Host 线 + Windows ConPTY 六条 +
  `rc5-characterization`。默认线 `0.2.2-rc.5` 与 `0.3.0-rc.1` 的打包冒烟均在跑。
- **精确发布提交**：稳定转正提交只改版本号、lock 根版本、发版说明与文档/版本钉死测试，
  不修改 `src/**` 或 CI 定义。最终 exact HEAD 上本地执行 build / typecheck / 全套测试 /
  `freeze` / `bench`、规范 `npm pack` 清单检查、`artifact-smoke.mjs` 安装冒烟与
  `upgrade-smoke.mjs --from 0.9.0 --pack`；具体结果与 tarball 哈希记录在发布回单。
- **发布事务**：先推送 annotated tag `v0.9.1`（指向该 exact release commit）并创建
  GitHub Release（非 prerelease），再执行 `npm publish --tag latest --registry
  https://registry.npmjs.org/`，随后把 `next` 同步到 `0.9.1` 并读回 registry。
- **历史事实保留**：`0.9.1-rc.1` / `rc.2` / `rc.3` 的 tag、Release 与 npm 工件保持
  不可变；`0.9.0` 及更早版本的发布证据不被改写。发布后禁止 repack 已发布 tarball。

## 明确排除（不在本版本范围）

- **0.9.2**：任何 0.9.2 改动、版本号或发布材料都不进入本版本。
- **Historical Context Reader**：PR #49 / #50 / #73 的只读历史 Reader；不会读取冷同步
  历史或历史正文。
- **`/search` V09**：不包含 V09 搜索能力。
- **Picker / F2**：不包含 Picker 重构或 F2 行为变更。
- **Archive / Restore / Delete / Reset**（archive / restore / delete / reset）：不包含会话归档、恢复、删除、重置。
- **AgentTeam deep**：不包含 AgentTeam 深层集成。

这些排除项是版本边界，不是“以后自动包含”的承诺。

## 已知限制

- 上游 `0.2.2-rc.4` / `rc.5` 与 `0.3.0-rc.1` 的 source-to-artifact 证据为
  `EVIDENCE_LIMITED`，不是完整 attestation / `FULL_PASS`；qualified Owner exceptions
  原样保留。
- `rc.5` 的 Windows 尾换行 flake 仍记 `INCONCLUSIVE`，不写成已修复。
- Windows Server 系列（含 Server 2025）不在支持范围；真机 Windows 11、IME、所有桌面
  终端组合、Windows-side H11 等未在本版本全部重测，标为 `NOT_MEASURED`。
- 独立 registry/asset 字节读回仍为 HOLD；发布后从 registry 重新下载的字节比对由执行层
  完成并记录在发布回单中，不构成独立 reviewer 验证。
