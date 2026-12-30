# CHANGELOG

面向用户的变更记录。每个版本的**发版说明**（含头等事、兼容矩阵与已知问题）在
`docs/release-notes-<version>.md`；本文件只记一行一条的变更，按版本倒序。

变更分类：**Added** / **Changed** / **Fixed** / **Removed** / **Docs** / **Internal**。

> 本文件随包发布（`package.json` → `files`），发版说明也在包里（`docs/release-notes-*.md`）；
> 指向 `docs/decisions/`、`docs/plans/`、`docs/checkpoints.md` 的链接是**仓库内**文档，只有 GitHub 上可读。

---

---

## 0.9.4-rc.2 — 未发布预发布候选（2026-12-30，`DUAL-RC2-METADATA-CANDIDATES-20261230-01`）

> 本分支基于 `release/relay-0.9.4-rc1` exact head `006ae0d5…` 新建独立候选 branch 与 Draft PR（target
> unchanged `release/relay-0.9.4-rc1`，不改 main / PR #144 / PR #145 / PR #146），package identity 为
> `0.9.4-rc.2`（**未发布 prerelease，非 Stable**；不 tag / 不 GitHub Release / 不 npm publish / 不改 dist-tag /
> 不合并 / 不切生产）。本候选在既有高兼容性 `0.9.4-rc.2` 候选之上做 MITNC-1.1 许可定向收口
> （`DUAL-RC2-LICENSE-CLOSEOUT-20261230-01`），无 `src/` / `lib/` 运行行为变更；旧已发布 `0.9.4-rc.1`
> 物理包 SHA-256 `fbeffef0…dfda5`、前预许可 `0.9.4-rc.2` 物理包 SHA-256 `8cd08d4c…b5a5a` 及其
> MITNC-1.0 LICENSE 字节 `3604cc73…a474101` 保留为历史记录，不覆盖旧包、不撤销/改写已发布副本 grants。

### Changed

- **许可对齐 MITNC-1.1**：根目录 `LICENSE` 采用上游
  [MITNC-1.1](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE) 正文（`the-shop/mitnc` v1.1
  commit `8dea1970…f198`，blob `93d2763e…810d`），仅将版权行改为 `Copyright (c) 2026 cyjyyd`；
  LF 无 CR，SHA-256 `b3f6965611adca5d0259a542200cd12ecae6f49902a32ceea4d4e6ba01d2acdc`。
  README 双语 License 段改为 MIT + No Capture（MITNC-1.1）；active license gate 锁定精确 raw LF
  digest 并保留旧 MITNC-1.0 历史常量。已发布 tag、npm 产物与 dist-tag 不改写；已按 MITNC-1.0
  发布的副本仍适用其当时附带的许可文本。本条不发布新版本，不改 `latest` / `next`。
- **版本身份**：`package.json` 与 `package-lock.json` 根版本由 `0.9.4-rc.1` 更新为 `0.9.4-rc.2`。
- **精确兼容声明**：`dsh.compatibility.dsh`、`dshReleases` 与 15 个 `@deepseek-ai/dsh-*` peer 追加精确
  `0.4.0-rc.2`（保留 `0.3.0-rc.1..rc.5` 与 `0.4.0-rc.1` 七条精确窗口；旧 0.2.2 仍为 `incompatible` 退役；
  Cordis peer `4.2.0 || 4.2.1 || 4.3.0` 不变）；无 broad semver、无 alpha。
- **CI / 验证**：保留 `0.4.0-rc.2` Linux+Windows `rc2-target` legs 与全部旧 legs；候选 tarball pin
  绑定本次许可收口后独立构建的 `0.9.4-rc.2` 新 pack SHA-256；旧已发布 `0.9.4-rc.1` 与前预许可
  `0.9.4-rc.2` 候选 SHA-256 保留为显式历史常量（不得替代新候选 pin）。
- **文档**：README 中英同步 `0.9.4-rc.2` 未发布状态、七条精确窗口、MITNC-1.1 License 段与 `0.4.0-rc.2`
  支持行；`docs/release.md` 记录当前许可；历史 MITNC-1.0 发布说明与旧 artifact hashes 保留历史，不批量替换。

## 0.9.4-rc.1 — 未发布预发布候选（2026-12-27，`RELAY-094RC1-LEGACY-SUNSET-CANDIDATE-01`）

> 本分支是 **未发布** 的 **prerelease 候选** `0.9.4-rc.1`（**prerelease 非 Stable**；package identity
> `0.9.4-rc.1`；基于 PR #143 exact head `998a147d…` 新建独立 branch 与 Draft PR，base `main` `5809504a…`；
> 不覆盖/不重写 PR #143，不合并/不 tag/不 Release/不 npm publish/不改 dist-tag/不转 ready/不切生产；
> 正式候选冻结或 prerelease 发布由 Owner 另行裁决）。前一 Stable `0.9.3`（2026-12-26；`latest` = `0.9.3`、
> `next` = `0.9.3-rc.2`）与原完整 0.9.4 候选（PR #143）、旧包、历史失败证据原样保留；registry 不改、不 deprecate。
> 若未来获 Owner 另行批准发布本 prerelease，只发布到 `next`，`latest` 保持 `0.9.3`；本单无发布授权。

### Removed

- **退役 `0.2.2-rc.1..5` 正向支持**：从 `dsh.compatibility.dsh`、全部 15 个 `@deepseek-ai/dsh-*` peer 窗口与
  Linux/Windows CI 正向矩阵摘除；`dshReleases` 中 `0.2.2-rc.1`..`0.2.2-rc.5` 保留显式 `incompatible`（不沉默接受）。
  5 个退役 RC 仅做兼容性负向准入（不使用 force/legacy，不跑退役 Host 完整生命周期/首存诊断）。`0.2.2` 用户继续
  显式固定已发布 `dsh-ssh-tui@0.9.3`（不承诺维护/安全更新）。**不是 bug 修复；旧 first-save 风险仍 OPEN**。

### Changed

- **保留支持**：`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5` 与精确 `0.4.0-rc.1`
  全部保留（六条精确并集与 `dshReleases` `compatible`）；根 peer `@deepseek-ai/cordis` 为
  `4.2.0 || 4.2.1 || 4.3.0`（按 0.3.0-rc.1/rc.2 的 `4.2.0`、rc.3/rc.4/rc.5 的 `4.2.1` 与 `0.4.0-rc.1` 的
  `4.3.0` 保留；仅 0.2.2 专用的 `4.1.0` 移出）。
- **版本与默认开发线**：`package.json` / `package-lock.json` 根版本统一为 `0.9.4-rc.1`；默认开发线由
  `0.2.2-rc.5` 调整为 `0.3.0-rc.5`（默认 Linux leg 继续跑全量探针；Windows ConPTY 覆盖 0.3.0-rc.1..rc.5 五条，
  精确 `0.4.0-rc.1` 由 Linux+Windows `rc1-target` 覆盖；CI 23→13 leg，保留 characterization 与 target 门禁）。
- **严格安装验证器**：保持在 PR #143 head `998a147` 的 fail-closed 行为（同一 normalized tgz、expected SHA
  fail-closed、真实安装 identity 与全文件 hash、单 Cordis、Host identity、profile 隔离/dump-config），仅把
  exact candidate SHA pin 更新为新候选物理包 SHA-256 并扩展到六个 retained Host 双端。
- **文档**：README 中英同步 prerelease 非 Stable、0.2.2 退役与 `dsh-ssh-tui@0.9.3` 固定指引、六条 retained
  并集与五条 0.3.0 CI 矩阵；历史 0.9.2/0.9.3 读回、旧 release notes 与旧失败记录保留为历史。产品 `src/` / `lib/`
  运行时代码不改（除必要 metadata/docs 外与 Stable 0.9.3 及原完整 0.9.4 逐字节一致）。

## 0.9.4 — 未发布兼容候选（2026-12-27，`DSH-040RC1-DUAL-METADATA-CANDIDATE-01`）

> 本分支为 **未发布** 的元数据兼容候选 `0.9.4`（Draft PR，base `main` `5809504a…`；不合并/不 tag/
> 不 Release/不 npm publish/不改 dist-tag/不切生产；正式候选冻结与发布由 Owner 另行裁决）。
> 前一版本 `0.9.3` 已于 2026-12-26 发布为 Stable（npm `latest` = `0.9.3`、`next` = `0.9.3-rc.2`）。
> 本候选仅新增**精确** `@deepseek-ai/dsh@0.4.0-rc.1` 目标，不扩大到任何其它 `0.4.x`；不改
> `src/` / `lib/` 运行行为、默认值、持久化、协议或旧兼容窗口。

### Changed

- **版本身份**：`package.json` 与 `package-lock.json` 根版本（含 `packages[""].version`）由
  `0.9.3` 同步为 `0.9.4`。
- **精确兼容声明**：`dsh.compatibility.dsh`、`dshReleases` 与全部 15 个 `@deepseek-ai/dsh-*`
  peer 追加 `0.4.0-rc.1`（保留既有 10 条精确 Host 范围）；根 peer `@deepseek-ai/cordis` 追加
  `4.3.0`（保留 `4.1.0 || 4.2.0 || 4.2.1`）。`package-lock.json` 根 peer 记账同步，依赖树与
  普通 dev/build pin 保持不变。
- **文档**：README 中英同步 2026-12-27 状态、`0.4.0-rc.1` 兼容表行、十一条精确并集与 Cordis
  `4.3.0`；旧日期读回保留为历史快照。`docs/release-notes-0.9.3.md` 保留为已发布历史记录。
- **验证**：新增 `0.4.0-rc.1` 精确目标 CI/元数据验证；严格 packed 真实 Host、单 Cordis /
  manifest parity 与既有旧窗口 gate 保持；Linux 与既有 Actions Windows 定向结果与未测边界见
  交付报告与证据索引。

## 0.9.3 — 未发布正式候选（2026-12-26，`RELAY-093-STABLE-FREEZE-01`）

> 本隔离分支 `release/relay-0.9.3` 基于 exact RC.2 `4eccccfa73356b821ee59cd7f9e2a3e5342e6eb9` /
> tree `3fbfee7017a4152d06e885c49c40826c81ed3644`，只做发布版本身份/文档/断言收口：tracked
> package identity 统一为 `0.9.3`（**未发布正式候选**；不是已发布预发布 `0.9.3-rc.2` /
> `0.9.3-rc.1`，也不是旧未发布开发候选 `0.9.3-dev.rc5.1`；不创建 tag / GitHub Release / npm
> 版本，不改 dist-tag，不合并 `main`，不切生产；正式发布交 Owner 另行裁决）。**通道现状
> （2026-12-26 只读读回）**：npm `latest` = `0.9.2`（已发布 Stable，2026-12-21）、`next` =
> `0.9.3-rc.2`（2026-12-24 已发布预发布，npm 与 GitHub Pre-release release id `496010593` /
> asset `934067801`，与冻结 rc.2 tarball byte-identical）；`0.9.3-rc.1` 已于 2026-12-23 发布为
> 历史预发布（release id `494046022` / asset `925925371`）；`0.9.3` 尚未发布（registry E404、
> 无 `v0.9.3` tag/Release）。相对 exact RC.2 不改 `src/`/`lib/` 运行行为、默认值、持久化/
> 兼容/权限、依赖范围或 CI 矩阵；十条精确 Host（`0.2.2-rc.1..rc.5` + `0.3.0-rc.1..rc.5`）、
> Cordis `4.1.0 || 4.2.0 || 4.2.1` 与 MITNC-1.0 保持，不开放 `0.4.0-alpha.1` / 新 prerelease。

### Changed

- **版本身份**：`package.json` 与 `package-lock.json` 根版本（含 `packages[""].version`）由
  `0.9.3-rc.2` 统一为 `0.9.3`；不改依赖树或依赖范围。
- **文档与身份断言**：README 中英、`CHANGELOG`、`docs/release.md`、`docs/windows.md`、
  `docs/session-recovery.md`、新增正式候选发行说明 `docs/release-notes-0.9.3.md`（历史 rc.1
  准备说明保留为 `docs/release-notes-0.9.3-rc.1.md`）与 `tests/rc1-release-identity.test.mjs`
  同步发布身份与真实边界。
- **如实边界**：Linux strict rc.5 普通 stdout 同形 marker 不冒充 job（generic/unknown），实际
  `timeout→background` promotion（真实 `job/registered`）与 replay 通过 packed 真实 Host 探针；
  Windows 自动 ConPTY 由 CI 覆盖而非真人实测；真实人测对应早期冻结 dev RC.1 入口、不是 exact
  RC.2；历史「首存/Escape」仍 `OPEN` 未根因关闭；真实用户通知 `NOT_MEASURED`；OAuth 在 rc.2
  实际 TUI 的本地 mock 双协议 PASS 不是实际订阅比较。

## 0.9.3-rc.2 — 未发布预发布候选（2026-12-24，`RELAY-093-RC2-REVIEW-FIX-01`）

> **历史发布记录**：该候选后于 2026-12-24 发布为 npm `next` 与 GitHub Pre-release（release id `496010593` / asset `934067801`）；下列 2026-12-24 冻结时描述保留为历史。
>
> 本隔离分支 `release/relay-0.9.3-rc2` 的 tracked package identity 为
> `0.9.3-rc.2`（未发布 RC 冻结候选；**不是**已发布 `0.9.3-rc.1`，也不是旧未发布
> 开发候选 `0.9.3-dev.rc5.1`；不代表 PR #138，不创建 tag/GitHub Release/npm 版本，
> 不改 dist-tag，不合并 `main`，不切生产）。**通道现状（2026-12-24 只读读回）**：
> npm `latest` = `0.9.2`（已发布 Stable）、`next` = `0.9.3-rc.1`（已发布历史预发布）；
> `0.9.3-rc.2` 尚未发布（无 registry 条目）。

### Fixed

- **foreground promotion 文本误判**：`isPromotedForegroundResult` 不再仅凭结果尾部文本
  认定后台任务。只有当同一次 tool call 的持久化 `job/registered` 身份与结果尾部 marker
  的 job id 一致、且该 job 尚未在结果前 `job/settled` 时，才显示 background；普通成功
  命令输出同形文本或来源未证实 marker 保守显示 generic，不伪造 background/exit code；
  普通失败/信号与显式 `run_in_background` 语义保留；rc.4 与既有九条 Host 行为不变。
- **Host 版本双路径冲突**：`resolveHostDshVersion` 保留 checkout/dev 插件树路径；仅当
  `argv[1]` 是运行中 `@deepseek-ai/dsh` 包内声明的 CLI bin 时才作为可信 CLI 来源；
  双根一致时采用该版本，出现混合 family 冲突、缺失、损坏或不可信来源时 fail-closed
  返回 `unknown`，不误激活 rc.5 定向呈现；路径统一经 `pathToFileURL` 处理。

### Docs/Internal

- README 中英、`docs/release.md`、`docs/windows.md`、`docs/session-recovery.md` 与新增
  `docs/release-notes-0.9.3-rc.2.md` 明确区分已发布 `latest`=`0.9.2` /
  `next`=`0.9.3-rc.1` 与本地未发布 `0.9.3-rc.2`，并限定已验/未验/回滚边界；
  历史 rc.1 与 dev.rc5.1 证据不混用。

## 0.9.3-dev.rc5.1 — 未发布开发候选（2026-12-24，`RELAY-093-RC5-COMPAT-01`）

> 本隔离分支 `release/relay-0.9.3-rc5` 的 tracked package identity 为
> `0.9.3-dev.rc5.1`（未发布 dev candidate；**不是**已发布 `0.9.3-rc.1`，
> 不代表 PR #138，不创建 tag/GitHub Release/npm 版本，不改 dist-tag）。
> **当前实测（2026-12-24 只读读回）**：npm `latest` = `0.9.2`、`next` =
> `0.9.3-rc.1`；`0.9.3-rc.1` 已保留为历史预发布，本候选不修改它或发布。
> `0.9.3-dev.rc5.1` 未发布（无 registry 条目）。

- **Added**：精确兼容窗口新增第 10 条 Host `0.3.0-rc.5`
  （`@deepseek-ai/dsh@0.3.0-rc.5` 官方 tarball 5,862,840 B，SHA-256
  `ddae093c…b247d7`；Cordis 4.2.1 单一 copy；schemastery 3.20.1），并增加
  Linux/Windows ConPTY 两条 CI leg 与 characterization 针对 0.3.0-rc.5 的
  rc.4 differential。
- **Changed**：rc.5 允许 PowerShell 省略 `description`；Relay 仅对精确
  `0.3.0-rc.5` Host 把省略 description 的 pwsh 结果与 foreground timeout
  promoted 结果识别为 shell/background 语义，保留已准入 9 条 Host 的原行为。
- **Docs/Internal**：README/README.en/windows 同步未发布开发候选身份、
  十条精确 Host 并集与未发布声明；既有 rc.1 冻结件/发布件/PR #138 不改。

## 0.9.3-rc.1 — 未发布预发布候选（2026-12-23，`RELAY-093-RC1-PREP-01`）

> 本单只做已验收冻结开发候选 `0.9.3` 的唯一版本化收口：tracked package identity 统一为
> **`0.9.3-rc.1`（未发布预发布候选）**；**不创建 tag / GitHub Release / npm 版本，不改
> dist-tag，不合并 `main`，不切生产**。已发布 Stable 仍为 `0.9.2`；2026-12-23 只读实测
> `latest` = `next` = `0.9.2`，2026-12-21 历史读回为 `latest` = `0.9.2`、`next` = `0.9.2-rc.1`；
> `0.9.3-rc.1` 尚未发布（registry E404）。若经 Owner 另行批准发布，拟将 `0.9.3-rc.1` 只发布
> 到 `next`，`latest` 保留 `0.9.2`。此前未发布开发候选身份 `0.9.3` 从未发布；`0.9.2` 历史
> 发布记录、标签、工件与旧 Windows 手工候选 tarball 保持原样。精确新 SHA/tree、RC tarball
> 与 19-leg CI 证据见 `.dispatch/RELAY-093-RC1-PREP-01-REPORT.md` 与 Draft PR #138。

### Changed

- **版本身份**：`package.json` 与 `package-lock.json` 根版本（含 `packages[""].version`）由未发布
  开发候选 `0.9.3` 统一为 `0.9.3-rc.1`；不改源码/运行逻辑、依赖树、Host 兼容窗口、
  `dshReleases`、peer 列表、CI matrix 或发布脚本语义。
- **文档与验收记录**：README 中英、`docs/release.md`、`docs/release-notes-0.9.3.md` 与
  `docs/windows.md` 同步 2026-12-23 当前读回（`latest` = `next` = `0.9.2`）、2026-12-21
  历史读回（`next` = `0.9.2-rc.1`）、拟用 `next` 渠道与验收边界。
- **验收继承与边界**：2026-12-23 Owner 在 Windows Terminal 经 SSH 到 Linux Host
  `0.3.0-rc.4` 上对冻结 dev `0.9.3` artifact 完成核心 1–6 PASS（同一长任务约 1m28s、断开
  22s、小范围）；Linux 隔离 mock 160/160。该结果属于冻结 dev `0.9.3` artifact 的字节，
  **不冒充** `0.9.3-rc.1` RC bytes 已真人测试；原生 ConPTY、IME 与真人额外通知项仍为
  `NOT_MEASURED`。版本/文档/identity-only 收口继承已验收冻结候选，不要求 Owner 重测。
- **OPEN 不改写**：Windows 首存间歇继续登记 `OPEN`（最终 CI 未复现，不宣称根因已修）；
  Escape timer 等旧异常证据单独保留。

## 0.9.3 开发线 — 候选冻结收口（未发布，2026-12-22，`RELAY-093-F4-F5`）

> 本开发分支只做 F4/F5 收口：可选后台生命周期通知 + 缺省覆盖 + 文档/兼容矩阵/候选冻结准备。
> tracked package identity 统一为 **`0.9.3`（未发布开发候选）**；**不创建 tag / GitHub Release /
> npm 版本，不改 dist-tag，不合并 `main`，不切生产**。已发布 Stable 仍为 `0.9.2`，npm
> `latest` = `0.9.2`、`next` = `0.9.2-rc.1` 保持不变；`0.9.2` 历史发布记录与旧 Windows 手工候选
> tarball 保持原样。精确候选 SHA/tree、pack tarball hash+文件数、各 leg/run 与失败日志见
> `.dispatch/RELAY-093-F4-F5-REPORT.md` 与 Draft PR #138。该历史段的 tracked identity
> 后于 2026-12-23 统一为 `0.9.3-rc.1`（见顶部；仍未发布）。

### Added

- **F4 可选生命周期通知**：扩展现有 `/notify`（保留提问等待 marker、旧 question 通知与
  `mail`/`smtp`/`local` 目标语义），新增三类默认关闭、需显式 opt-in 的事件：
  `/notify events completed failed waiting` 开启后台回合完成 / 回合失败 / 等待用户（别名
  `error`、`waiting-user`，支持逗号分隔）；`/notify events` 查看；`/notify events off`
  关闭三类开关；`/notify off` 关闭目标与事件开关。事件由 F1 只读 `host-status` 生命周期模型
  驱动，区分单个 turn 与 task/Host 状态；仅在无人接入的后台路径通知；同 turn/同状态只通知
  一次，状态轮询、重复事件、断线重连与历史重放均不重发（重连后可继续通知后续新事实）。
- **最小脱敏载荷**：生命周期消息与子进程环境只携带稳定标识/枚举状态/时间/计数（event、
  session id、turn 编号、task/turn 状态、白名单 outcome、ISO 观测时间、turn 起止时间、
  pending questions/subagents 计数、resume 命令）；不含提示词、提问原文、工具参数、错误文本、
  完整路径、凭据/密钥或私有日志。显式开启 `waiting` 事件时，等待中的提问由该最小事件承担而非
  旧提问正文；未开启时旧 question 通知正文保持原语义。
- **失败可观测且不阻塞**：通知后端保留用户配置的 shell 命令（无内置 Slack/邮件服务、无公网
  入口、无自动审批、无第二 session writer）；发送异步、10s 超时终止；子进程启动失败、超时、
  非 0 退出或 stdin 失败只记录到 Host stderr 并在 `/notify` 状态显示最近结果，不影响回合结果、
  UI 或连接。
- **配置 schema/迁移兼容**：`src/index.ts` 与 `src/i18n/index.ts` 两个 settings schema 补齐
  `notify`、`notifySmtpUser`、`notifySmtpPassword` 与 `notifyTurnCompleted` / `notifyTurnFailed` /
  `notifyWaitingUser` live fields，旧 `settings.yaml` 的 `ssh-tui` 段落可导入；缺失事件字段
  保持未设置/关闭，不强制改写旧配置。
- **测试覆盖**：新增 `tests/notify-lifecycle.test.mjs`（9 tests / 223 asserts）覆盖默认关闭、旧配置迁移、
  显式开启、完成/失败/waiting 触发、重复事件/轮询/重连/重放去重、最小脱敏载荷中英、后端
  失败/超时/退出码、fake spawn 旧 question 环境认证/transport 继承与显式 SMTP 覆盖、新
  lifecycle 剥离旧 question/lifecycle payload 且保留 transport 回退、凭据不输出、窄屏 44 列
  与中英交互、legacy question 保留与 opt-in waiting 通道、
  通知失败不影响回合；`tests/helpers.test.mjs` 补 system reminder followup 抛错回滚专项
  （撤销 queued notice、`plan.nudged=false`、`planNudgePending=false`、错误可见、可重试）。

### Fixed

- **旧 question 通知环境兼容修复（REVIEW1，评论 `7954072451`）**：恢复基线 `...process.env`
  继承语义——未显式传入 settings SMTP 时继续继承已配置的 `DSH_TUI_NOTIFY_SMTP_USER` /
  `DSH_TUI_NOTIFY_SMTP_PASSWORD`，旧自定义命令依赖的同前缀 transport 参数也继续传入，仅覆盖
  本次提问事实（`SESSION` / `COUNT` / `QUESTION` / `WAITED_MS` / `RESUME` / `SUBJECT`）与显式
  SMTP；生命周期入口仅剥离已知旧 question/lifecycle payload 字段（如 `QUESTION` / `COUNT` /
  `WAITED_MS` 等）防止串线，仍保留既有 transport/SMTP 回退与显式 SMTP 覆盖。新增 fake spawn
  用例覆盖旧环境认证值保留（F4 默认关闭）、显式当次 SMTP 优先、新 lifecycle 不继承旧
  question payload/计数、凭据不进入消息/参数/主题；文档明确支持边界。

### Changed

- **版本身份**：`package.json` 与 `package-lock.json` 根版本 `0.9.2` → `0.9.3`（未发布开发候选）；
  Host 声明窗口、根 peer、`dshReleases` 与 CI 矩阵保持九条精确 Host 并集与 19 legs 不变；
  不发布、不打 tag、不改 `latest`/`next` dist-tag。
- **文档与验收边界**：README 中英、`docs/release.md`、`docs/session-recovery.md`、
  `docs/remote-ops.md`、`docs/windows.md` 与新增 `docs/release-notes-0.9.3.md` 同步 F4/F5
  范围、精确 Host/peer/Cordis 矩阵、状态与通知条款，以及 **Windows Terminal 经 SSH 到远端**
  与 **本机原生 Windows ConPTY** 的验收边界；保留真实 `--picker-enter` Picker Enter probe
  （不以 direct resume 或 `stepPicker` 逻辑覆盖替代）；真人 Windows Terminal SSH 长任务验收
  仍为 `NOT_MEASURED`。
- **OPEN 既有问题不改写**：Windows 首存间歇（rc.4 artifact `17539394800`、rc.2/rc.4 job
  `157662228613`、rc.5 job `157674094398`）继续登记 OPEN，不声称已修或已证实 HMR 根因；
  Escape timer 等旧异常保留单独证据。

### Internal

- 本地默认线全量 `npm test`：**2211 tests / 2196 pass / 0 fail / 15 skipped**（F4 后，exit 0）；
  `npm run typecheck`、`npm run freeze` exit 0。rc.4 隔离线、严格 pack/unmodified-host、真实
  PTY 探针与 full 19-leg Linux+Windows ConPTY CI 的精确候选结果记录在最终交付报告与 PR #138。
- 本历史段（0.9.3 F1–F3）所述 package identity 在 F5 收口时统一为未发布候选 `0.9.3`；
  `0.9.2` 已发布身份/标签/npm 历史不变。

## 0.9.3 开发线 — 只读会话状态（未发布，2026-12-22，`RELAY-093-F1-F2-F3`）

> 本开发分支只做 F1–F3 的纯只读会话状态与展示；当时 package identity 仍为 `0.9.2`
> （已发布 Stable；F5 起统一为未发布开发候选 `0.9.3`，后于 2026-12-23 统一为 `0.9.3-rc.1`，见顶部），不创建 tag / GitHub
> Release / npm 版本，不改 dist-tag，不合并 `main`；当时不包含 F4 通知、F5 全量收口或
> 0.10 外部 API。

### Added

- **F1 只读状态基座**：新增 `host-status` typed model 与只读探测函数
  （`probeSessionStatus` / `probeAttachedHostStatus` / `queryHostStatus`）。严格区分
  已验证且可达的 live Host、仅历史、待确认；live Host 内记录任务状态与回合状态
  （`running` / `busy-detached` / `waiting-user` / `idle` / `failed` / `ended` /
  `unknown`）及回合开始/结束时间；`lastActivity` / `pendingQuestions` / `subagents`
  仅在 Host 提供时显示，旧 Host 缺能力、不健康或未核实明确为 `unknown`，不伪造进度
  百分比。新增只读显示帧 `FRAME_STATUS_QUERY=13` / `FRAME_STATUS_REPLY=14`（协议 v1，
  增量兼容；不 claim display、不改变生命周期）。观察路径不调用会 unlink stale
  lock/socket 的 `inspectLiveHost`，不写文件、不清锁、不接管、不唤醒模型。
- **F2 Picker 状态徽标**：在原有四种恢复状态（可重新接入 / 已占用 / 仅可回读历史 /
  待确认）与接管/确认动作之外，增加独立有界双语徽标（`忙 · 已断线`、`等待用户`、
  `仅历史`、`待确认`、`状态未知` 等）。不改变排序/筛选/分页/按键/原恢复提示/动作
  语义，不把历史当在线；窄屏截断/列对齐与 ASCII fallback 保持。
- **F3 `/status` 详情**：复用 F1 快照（不读全量 transcript、不另起判定），在既有
  `/status` 报告后追加双语的已验证任务/回合状态、回合开始时间、耗时、最近活动、
  待答问题、活动子代理、状态判定/来源/身份/健康/协议/观测时间。旧 Host/缺字段准确
  显示未知，不显示假 0 或假百分比。

### Internal

- 新增 `tests/host-status.test.mjs`（8 tests）、`tests/picker-status.test.mjs`（4 tests）、
  `tests/status-detail.test.mjs`（4 tests），覆盖真/假活 Host、pid reuse、未知/过期、
  读取不改 lock/socket、旧 Host 缺能力、并发/断连恢复、Picker 同活 Host busy 断线重连
  与窄屏/ASCII、`/status` 多状态/旧 Host/双语/窄屏。
- `scripts/tui-mock-probe.mjs --busy` 真实 PTY 探针在断开后先用独立真实 Picker 窗口断言
  `忙 · 已断线` 与原恢复文案；重连窗口继续走既有 `--resume=<id>` 直连并断言接回同一 Host
  pid；重连后打开 `/status` 断言运行中任务/回合、开始时间、耗时与状态来源。busy 场景使用
  `/disconnect continue` 让长回合真正继续。
- `scripts/tui-mock-probe.mjs --picker-enter` 独立短真实 PTY/ConPTY 场景：关窗后从真实
  Picker 发送 Enter，断言实际选择并接回同一 Host 身份（同 pid、lock attached、workspace
  与重连通知）；用仅诊断用的 `DSH_TUI_PICKER_TRACE` 区分首键未送达与进程收到未处理，
  仅在真实 Picker 仍可交互时受控重注入并保留首次结果。CI Linux/Windows 隔离探针均运行。
  Launcher 侧新增 `keepRawForHandoff`：Picker → relay 交接不再在 Windows ConPTY 上
  做一次 cooked/raw 往返（规避 libuv 控制台读取取消触发的 `setRawMode EPIPE`），退出路径
  仍负责还原终端；默认调用方保持原有恢复契约。
- `tests/diagnostics-spool-lifecycle.test.mjs` 并发 reclaim 夹具改为受控双 barrier：先等
  所有 contender 到达 admission 调用，再在 winner 持锁于 go 时等其余 contender 留下
  durable refusal；并用真实 `acquire:linked` / `release:owner-checked` 时间窗口断言
  不重叠进入（不降原有互斥/安全断言）。
- 本地默认线 `npm test`：**2203 tests / 2188 pass / 0 fail / 15 skipped**（exit 0）；
  `npm run typecheck`、`npm run freeze`、`node scripts/tui-mock-probe.mjs --busy` 与
  `--picker-enter` exit 0。Windows ConPTY 真机/CI 结论仍以精确 SHA 的 CI 结果为准
  （本地不冒充 Windows 通过）。

### Docs

- `README.md` / `README.en.md`、`docs/session-recovery.md`、`docs/release.md` 同步只读状态
  基座、Picker 徽标与 `/status` 详情行为、旧 Host fallback 及验证边界。

## 0.9.3 开发线 — C0 兼容补丁（未发布，2026-12-22）

> 本开发分支只做 `0.3.0-rc.4` 兼容准备；当时 package identity 仍为 `0.9.2`（已发布
> Stable；F5 起统一为未发布候选 `0.9.3`，见顶部），不创建 tag / GitHub Release / npm
> 版本，不改 dist-tag，不合并 `main`。

### Added

- **Host 覆盖**：声明窗口在已发布 `0.9.2` 的八条精确 Host 基础上新增第 9 条
  `@deepseek-ai/dsh@0.3.0-rc.4`（上游 tag `dsh-v0.3.0-rc.4`，commit
  `22a53e17f6b4c38096bfa655da76c46f2f9887b3`，npm `0.3.0-rc.4`，Node
  `^24.22.3 || >=26.13.1`）；`dsh.compatibility.dsh`、`dshReleases`、根 peer 与
  `package-lock.json` 根 peer 同步为**九条精确并集**，默认开发线仍为 `0.2.2-rc.5`。
- **CI**：Linux 九条 + Windows ConPTY 九条 + `rc5-characterization` = **19 legs**；
  `scripts/ci-pin-line.mjs` 新增 rc.4 表项（Cordis 4.2.1 / plugin 1.2.1 / timer 1.3.1 /
  `schemastery` 3.20.1，来自 rc.4 自身 published peers）；packed-artifact smoke 与
  unmodified-pack 门覆盖 rc.4。
- **Bash 可选 description**：0.3.0-rc.4 允许 Bash 省略 `description`。插件 tool-card 在
  该情况下继续显示 `$ command`；结果无 description 时仅当 recorded result `cwd` 为绝对路径
  才按一次性命令解析退出码，否则走通用结果且不推断退出状态；后台 Bash 结果为任务确认
  （不按退出码处理）；显式非法 description 等走通用兜底。新增
  `tests/tool-card-bash-description.test.mjs` 结构/渲染断言，保留既有卡片行为。

### Docs

- README 中英文、`docs/release.md`、`docs/session-recovery.md`、`docs/windows.md` 同步九条
  声明窗口与 rc.4 验证边界；历史 `0.9.2` 发布记录仍为八条 Host。
- 本 C0 仅在隔离工作区/隔离 `DSH_HOME` 验证；不改变 `/root/.dsh`、生产入口或发布状态。

## 0.9.2 — 稳定版（2026-12-21）

发版说明：[docs/release-notes-0.9.2.md](docs/release-notes-0.9.2.md)。

`0.9.2` 于 2026-12-21 从已发布的 `0.9.2-rc.1` 转正，Stable 来源为
`release/relay-0.9.2-stable`（冻结功能树基线 `ab32a81ae7aba3296e8f346df8dc1720e7ca7aac`，
不是 `main`）。产品运行时代码、依赖、兼容窗口（八条精确 Host）与 CI 矩阵不变；只改版本、
MITNC-1.0 许可与发布材料。发布门槛为精确稳定 SHA 的完整 CI 17/17（Linux 8 + Windows 8 + `rc5-characterization`）全绿；通过后仅发布已验 tgz 到 npm `latest`，建 annotated tag
`v0.9.2` 与 GitHub 正式 Release（附同一 tgz）。发布读回与独立字节校验见交付回执与
`.dispatch/RELAY-092-STABLE-RESUME-REPORT.md`，独立字节读回完成前保持 HOLD。

### Changed

- **版本身份**：`package.json` 与 `package-lock.json` 根版本 `0.9.2-rc.1` → `0.9.2`；
  `dsh.compatibility.dsh`、根 peer 与 `dshReleases` 保持八条精确 Host 并集不变，不新增
  Host（窗口之外的未准入版本一律 `NOT_ADMITTED`）。
- **许可继承 MITNC-1.0**：`LICENSE` 逐字节替换为 `origin/main:LICENSE`（#131 / #132）；
  `package.json` / `package-lock.json` 根 `license` → `SEE LICENSE IN LICENSE`；README
  双语 License 段同步，保留此前授予的 MIT 与第三方条款。
- **发布材料**：新增 `docs/release-notes-0.9.2.md`；`docs/release.md` 顶部记录稳定版发布；
  README 双语与 `docs/windows.md` / `docs/session-recovery.md` 更新当前 Stable=`0.9.2`、
  `0.9.2-rc.1` 为已发布预发布历史、`latest` = `0.9.2` 且 `next` 保留 `0.9.2-rc.1`；
  quickstart 固定 `dsh-ssh-tui@0.9.2`。

### Docs

- `0.9.2-rc.1` 于 2026-12-20 已发布为 GitHub Pre-release 与 npm `next`（`latest` 当时保持
  `0.9.1`），保留为已发布预发布历史，不重打/覆盖；旧 `0.9.2` 开发候选留存包保持原样。

## 0.9.2-rc.1 — 已发布预发布 / 历史（2026-12-20）

> `0.9.2-rc.1` 于 2026-12-20 发布为 GitHub Pre-release 与 npm dist-tag `next`（`latest`
> 当时保持 `0.9.1`），随后由 2026-12-21 的 `0.9.2` Stable 转正。以下保留 RC 准备阶段
> 记录（当时时间点的未发布/拟上 `next` 描述为历史）；已发布工件、tag 与 Release 不改写。
> 完整状态定义与 Host 验证边界见 [docs/session-recovery.md](docs/session-recovery.md)；
> RC 发版准备说明见 [docs/release-notes-0.9.2-rc.1.md](docs/release-notes-0.9.2-rc.1.md)。

### Added

- **会话恢复体验**：Picker 区分「可重新接入」「仅可回读历史」「待确认」；恢复启动状态分别
  显示重新接入仍在运行的 Host 或回读可用历史。
- **待确认状态**：身份或健康状态未核实时不猜成可接回，也不自动把历史变成新的活动会话；
  可达通道需明确确认后才接入，无应答 zombie 不提供接入也不新起 Host。

### Fixed

- **断链探针的持久历史证据**：`scripts/tui-drop-probe.mjs` 之前用 `/status` 报告里的
  会话 ID 充当“恢复后的转录”，但 `/status` 自 B2.1 起是仅显示的 Screen 报告，会话日志
  里没有该 ID，窗口 B 因而会合法地恢复空日志并超时。探针改为在窗口 A 通过本机 loopback
  mock 完成一条带唯一 `WITNESS-<uuid>` 文本的真实回合，断开前解码会话日志确认该文本已
  落盘，空闲 Host 退出后再次确认日志仍在，窗口 B 核对同一会话 ID、视口可见该内容、
  composer 可继续输入，并保留 Host 崩溃自动重接与 `/exit` 断言；同时单独输出原始流、
  终端视口、解码后的历史文本与状态证据。`scripts/tui-mock-probe.mjs --busy` 另列断言第二个
  窗口仍接回同一存活 Host 的 pid（锁状态回到 `attached`）。
- **Windows 会话恢复测试夹具**：`tests/session-recovery.test.mjs` 的过期锁用例不再在
  Windows 上向 `\\.\pipe\...` 写残留 socket 文件；身份不符用例改用平台原生输入
  （Windows 以早于活进程创建的 `startedAt` 触发创建时间探查的 mismatch，POSIX 保留
  `bootId`/`pidStart` 不符）。断言保持不变。
- **系统提示词卡片**：宿主以 `form: 'snapshot'` 提交的 `<system-reminder>` 消息
  （`runtime-context`、`time-context`、`latest-reminder`、`todo-reminder` 及旧格式
  `plugin` 包装）改由提示词注入分类路由到默认折叠的提示词卡片，不再作为展开的 system
  行写入主对话流；正文仅在主动展开卡片时显示，折叠后恢复，历史回读与 SSH 重连重绘结果
  一致。普通用户/模型/工具消息和无提醒的上下文快照保持原样。
- **恢复启动状态文案**：Picker 选择活 Host 时显示
  `正在重新接入仍在运行的 Host（会话 …）…` 并在首帧前擦除；仅历史回读新起 Host 不再误打
  “正在重新接入”文案，保留“正在回读可用历史（仅历史…）…”状态。
- **`/doctor` 模块副本扫描边界**：`findScopeCopies` 到 anchor 的安装/项目根即停止，不再把
  工作区内临时目录上方的无关 checkout `node_modules` 当成一份 `dsh-scope`；忽略不存在的
  anchor。
- **测试环境敏感性**：深 `DSH_HOME` 实际监听测试改用可控相对短根，不再要求 `TMPDIR`
  极短或不在仓库内；新增安装边界、主动退出/无锁历史行、attached 探针无回答待确认与三态
  文案回归测试。

### Changed

- **版本身份**：`package.json` 与 lockfile 根版本统一为 `0.9.2-rc.1`（2026-12-18 的
  `0.9.2` 是未发布开发候选，从未发布）；不改 `dsh.compatibility` / `dshReleases` / peer
  范围 / CI matrix / 产品运行时代码。这是版本与发布材料准备，不是冻结或发布。
- **发布材料（未发布）**：新增 `docs/release-notes-0.9.2-rc.1.md` 与 `docs/release.md`
  顶部待发布条目，写明拟用 npm `next`、发布/读回/回退步骤和剩余门槛；未创建 tag /
  GitHub Release / npm 版本，未改 dist-tag。
- **Host 覆盖（2026-12-17 兼容补丁）**：声明窗口扩为**八条精确 Host**，新增
  `@deepseek-ai/dsh@0.3.0-rc.3`（上游 tag `dsh-v0.3.0-rc.3`，Node `^24.22.3 || >=26.13.1`）；
  该 RC 把根依赖补丁位抬到 Cordis 4.2.1 / plugin 1.2.1 / timer 1.3.1 / `schemastery` 3.20.1。
  `dsh.compatibility.dsh`、`dshReleases` 与全部 `@deepseek-ai/dsh-*` peer 精确枚举同步加入
  `|| 0.3.0-rc.3`，CI 新增 Linux 与 Windows ConPTY 的 `0.3.0-rc.3` leg，pin 表与冒烟门覆盖
  该线。声明兼容不等于所有平台或组合已实测；验证边界见
  [docs/session-recovery.md](docs/session-recovery.md)。
- **Host 覆盖（2026-12-16 兼容补丁）**：声明窗口扩为**七条精确 Host**，新增
  `@deepseek-ai/dsh@0.3.0-rc.2`（上游 tag `dsh-v0.3.0-rc.2`，Node `^24.22.3 || >=26.13.1`）；
  `dsh.compatibility.dsh`、`dshReleases` 与全部 `@deepseek-ai/dsh-*` peer 精确枚举同步加入
  `|| 0.3.0-rc.2`，CI 新增 Linux 与 Windows ConPTY 的 `0.3.0-rc.2` leg。
- **锁检查**：`session-lock` 暴露身份（verified/mismatch/unverifiable）与健康
  （reachable/unreachable）判定，zombie 进入 Picker 的待确认行而不是被当成普通历史；
  `listAttachableHosts` 的窄契约保持不变。
- **诊断**：`/diag` 继续保留 live/zombie/stale/free 与 pid reused / pid unverified 语义，
  并填入真实身份判定而非恒写 verified。
- **Host 验证边界**：除本地 Linux 安装/启动/恢复三态的实际验证记录外（含 `0.3.0-rc.3` 的
  提示词卡片折叠与恢复三态 PTY 实测），其余 Linux 线与全部 Windows ConPTY 明确标为待验证；
  不把 Linux/mock 结果算作真机 Windows。

## 0.9.1 — 稳定版（2026-12-15）

**`0.9.1` 于 2026-12-15 从已发布的 `0.9.1-rc.3` 转正**：源码基线与 rc.3 相同
（`57b682267a64a7b6705df263bf4d87577329d3c8`），产品代码不变，只把 package/lock 根版本
改为 `0.9.1` 并更新发版说明与状态文档；不包含 `0.9.2` 或任何产品运行时改动。正式 tag
`v0.9.1`（tag object `d566d749c4e6b4a5ec68fdc4f56cfb7b7ecb7f3c`，peel 到
`7133e6164f68f6d01f424321fb870c470b0a20bb`）、GitHub Release（release id `483055605`，
2026-12-15T10:40:50Z，非 prerelease）与 npm `dsh-ssh-tui@0.9.1`
（2026-12-15T10:45:36.308Z，shasum `fd502142165795b736dfdf214afe267930505a84`，
integrity `sha512-Y6y9K9d5kzcl/4uDBsCCF7XImjQ9A3ZttCmfhVF02q45RDeTGkL8Vll+pPkLLcs0DjXLKaSwS53HUg4S/A35PQ==`）
已发布；发布读回（2026-12-15）：`latest` = `0.9.1`，`next` = `0.9.1`。`0.9.0` 是上一
Stable（九条 Host），`0.9.1-rc.1` / `rc.2` / `rc.3` 是已发布预发布历史；当前未发布
RC 为 `0.9.2-rc.1`（此前未发布开发候选 `0.9.2` 从未发布）。发布后独立 registry/asset
字节读回仍为 HOLD；执行层回单不是独立字节验证。

### Changed

- **版本身份**：`package.json` 与 lockfile 根版本从 `0.9.1-rc.3` 改为 `0.9.1`；
  `dsh.compatibility.dsh`、根 peer 与 `dshReleases` 保持精确六 Host 并集不变：
  `0.2.2-rc.1` / `0.2.2-rc.2` / `0.2.2-rc.3` / `0.2.2-rc.4` / `0.2.2-rc.5` /
  `0.3.0-rc.1`。
- **已发布范围**：六条 Host 保留 qualified technical admission（`EVIDENCE_LIMITED`）。

### Docs

- `README.md` / `README.en.md` / `docs/windows.md`：当前已发布 Stable 更新为 `0.9.1`
  （2026-12-15），`0.9.0` / `0.8.6` / `0.9.0-rc.1` 标为历史，`0.9.1-rc.1` / `rc.2` /
  `rc.3` 标为已发布预发布历史，当前未发布 RC `0.9.2-rc.1` 标为未发布候选；quickstart
  固定 `dsh-ssh-tui@0.9.1`。
- `docs/release.md`：记录 `0.9.1` 稳定转正与 `0.9.1-rc.3` 已发布，当前未发布 RC 为
  `0.9.2-rc.1`。

## 0.9.1-rc.3 — 已发布预发布 / 历史（2026-12-13）

发版说明：[docs/release-notes-0.9.1-rc.3.md](docs/release-notes-0.9.1-rc.3.md)。

`0.9.1-rc.3` 是为兼容上游最新线而做的候选：声明窗口收到**六条精确 Host**，并新增
`0.3.0-rc.1`。**冻结于 2026-12-13，冻结时尚未发布**；package identity 为 `0.9.1-rc.3`，
发布通道为 GitHub Pre-release 与 npm dist-tag `next`，`latest` 保持 `0.9.0`。

发布回执（读回）：`0.9.1-rc.3` 已于 2026-12-13 作为 GitHub Pre-release 发布，并作为
npm `next`；tag `v0.9.1-rc.3`（tag object `c069ed5754789dc9890162f62a713194448ef31e`）
peel 到 `57b682267a64a7b6705df263bf4d87577329d3c8`；npm shasum
`dcbed25611a993b49122da05febd6f49efac3289`、integrity
`sha512-l2qbNmbm1qBT4PbIpVVgI8FUWDb4cOrYTCfC0BL0JVVgm97mGqS9uX2HmRe5AJxiGVzKLrpQ2lk+Zdw/ofqx6A==`。
以下冻结文本原样保留。

### Changed

- **Host 窗口（六条）**：新增 `0.3.0-rc.1`；保留 `0.2.2-rc.1` / `0.2.2-rc.2` /
  `0.2.2-rc.3` / `0.2.2-rc.4` / `0.2.2-rc.5`。
- **摘除 `0.2.1` 及更早**：`0.2.0-rc.1` / `0.2.0-rc.2` / `0.2.1-rc.2` / `0.2.1-rc.5` 不再声明；
  `dshReleases` 对它们明确表态 `incompatible`，仍给出确定性拒绝而不是沉默。
- **默认开发线**：提交的 manifest 与锁改钉 `0.2.2-rc.5`（上游 `latest`），默认 Linux leg
  跑全量探针；`0.3.0-rc.1` 有自己的 Linux 与 Windows ConPTY leg。
- **根依赖随线**：0.2.2 线 cordis 4.1 / plugin 1.1 / timer 1.2；0.3.0 线 cordis 4.2 /
  plugin 1.2 / timer 1.3，且该线把 `schemastery` 移到 3.20。
- **CI 矩阵**：Linux 六条 Host 线 + Windows ConPTY 六条 + `rc5-characterization`；
  packed-artifact smoke 跑默认线与最新线两条。

### Fixed

- **0.3.0 线的兼容缺口**：上游在 0.3.0 移除了声明式 agent 启动列表（`Config.agents`）
  及其配套（`CONFIGURED_AGENT_IDENTITIES_KEY`、`LauncherAgentIdentity` 类型、
  `agent-loop/config-start-failed` 事件）。启动行改为特性探测：键存在才 provide，缺失就
  交给本插件自己的 `ctx.agents.create/resume` 路径；启动失败通知改由 `listenHostEvent`
  按事件名订阅，0.3.0 上不再有该事件、失败的创建以 rejected promise 返回。

### Internal

- **引脚表重写**：`scripts/ci-pin-line.mjs` 的 `LINES` 现在是六条，删除 0.2.0/0.2.1 的根依赖
  表，新增 `0.3.0-rc.1` 表项；`DEFAULT_LINE` 为 `0.2.2-rc.5`。
- **测试同步**：窗口并集、矩阵、根依赖表、`dshReleases` 判定与发版身份断言随六条窗口更新；
  `collectDoctor` 的相容性读取改用新窗口取样。

## 0.9.1-rc.2 — 发布候选（冻结于 2026-12-10）

发版说明：[docs/release-notes-0.9.1-rc.2.md](docs/release-notes-0.9.1-rc.2.md)。

`0.9.1-rc.2` 是 `0.9.1-rc.1` 的收口候选，**冻结于 2026-12-10，冻结时尚未发布**；
package identity 为 `0.9.1-rc.2`。预期通道为 GitHub prerelease 与 npm dist-tag
`next`，`latest` 保持 `0.9.0`；发布后的实际通道与读回以对应 Release 单为准，发布产物
不因发布结果回写。相对 rc.1：不改运行时产品逻辑；收口 Esc 时序、探针生命周期登记、严格安全
凭证、EPERM 清理硬门禁与脱敏诊断，并保留 RC1 来源归属记录；Windows 打包冒烟与
Admission / launcher 根因仍为 `ROOT_CAUSE_OPEN`。

> **冻结时状态（2026-12-10）**：B2 首保存修复尚未合并；Windows packed-artifact smoke 根因
> 开放；rc.2 未发布。以下段落在冻结后补入，均标注日期，不改写上述冻结事实。

> **2026-12-11 后冻结更新**：PR #127 合并为 `3643d6d`（修复源 `cd28dc1`），B2 首保存修复
> 关闭（`HIGH_CONFIDENCE`，受控 EPIPE 复现 + 真实历史会话验证 + 远端完整 CI）；
> packed-artifact smoke 修复后通过；post-merge CI `48740874060` 16/16 PASS。
> 远程诊断 admission 路径的残余风险（`SPOOL_FAILED` → 单次上传标记 blocked）仍为
> `INCONCLUSIVE`，Owner 裁定为本次 RC 非发布阻断项，详见发版说明。

### Changed

- **版本身份**：`package.json` 与 lockfile 根版本 `0.9.1-rc.1` → `0.9.1-rc.2`；
  九 Host 并集、根 peer 窗口与 `dshReleases` 不变。

### Fixed

- **完成列表的 Esc 时序**：`P6` / `N6` 不再用固定 `tick(140)` 赌 Esc 释放，改为有界
  状态等待；新增延迟调度器下的 RED/GREEN 与“事件永不到达”负控。产品侧 30 ms guard /
  60 ms hold 契约未改。
- **探针自持子进程的 teardown**：`stopOwnedChild` 观察后 kill 并等待退出事件（5 s 上界），
  超时如实上报而不是静默通过；三处 teardown 调用点改为 `await`，凭据恢复与临时 Home
  清理因此在子进程真正退出之后才发生。
- **Headless Host 首保存的输出归属（后冻结补入，PR #127）**：已连接 Relay 时保存帧只经
  DisplayHost 送达 Relay；Headless Host 不再回退写本地 stdout，因此本地 stdout 已关闭时
  不再触发 EPIPE/hangup，首保存后工作区与历史会话留在原处。显式 `/exit`、`goodbye`、
  Host 退出码与 Session Lock 语义未改。修复源 `cd28dc1a`，合并提交 `3643d6d6`；
  Post-merge CI `48740874060` 16/16 PASS。原始 CI 的 stdout 错误事件仍未被直接捕获，
  此处不把它写成已观测确认的因果链。

### Internal

- **探针生命周期正向登记（R3）**：子进程 spawn 成功即登记为“未确认退出”，只有退出
  事件能解除；spawn / 事件绑定 / 初始化 / teardown 异常会把合同标为不可证明，空台账
  不再生成安全凭证。覆盖 setup probe 三处子进程调用点。
- **严格安全凭证解析（R3）**：schema、字段存在性、类型与状态一致性缺一不可；缺失
  字段、`unrecordable` 非空却声明 safe、`unconfirmed` 类型错误均不授权清理；迟到退出
  不能洗掉未确认 teardown。
- **EPERM 清理硬门禁与脱敏诊断（R2）**：主 Probe 成功但外层清理失败时门禁非零、保留
  原始退出码，并写 `.ci-diagnostics` 脱敏附件（目标固定为 `<probe-home>`、持有者
  `UNKNOWN`、只记录 errno / 错误类）；安全清理只接受正向凭证。
- **范围声明**：以上均为测试与探针（`scripts/**`、`tests/**`）收口，不新增用户功能、
  不修改 `src/**` 产品运行时、不改矩阵 / 超时 / 锁身份 / 精确数量断言。

### Docs

- **RC1 来源归属更正记录**：`0.9.1-rc.1` 的 cut 提交作者曾误用映射到第三方账号的
  noreply 地址，已改写为 `DSH <dsh@local>`（树与提交消息不变，`main` 由 `527cf89`
  指向 `c14e01a`，tag 重建）；RC1 的历史证据、CI 结论与 npm 工件不被重写。
- **npm `gitHead` 不一致保留披露**：`0.9.1-rc.1` 的 npm 工件 `gitHead`
  `7d8bb62681ad0e798bef36cef9df23d98423aa2b` 与 RC1 源码不同，问题仍未解决，不在本候选
  中伪装修复。

---

## 0.9.1-rc.1 — 已发布预发布 / 历史（2026-12-07）

发版说明：[docs/release-notes-0.9.1-rc.1.md](docs/release-notes-0.9.1-rc.1.md)。

`0.9.1-rc.1` 已于 2026-12-07 发布为 GitHub Pre-release（release id `471935812`），
并作为 npm dist-tag `next`；`latest` 保持 `0.9.0`。以下保留发布准备阶段的记录，
不重写已发布工件与历史证据。本候选不改运行时源码，只更新版本身份、发布材料与回归测试。

发布回执（读回）：tag object `4a4def4f9dba5a562c7fe08625cefa529daecab9` 指向 commit
`c14e01a79d2379a3b7d7163d81877243769012cc`；npm `0.9.1-rc.1` shasum
`88bfe939a183a5dffb8889b9860526c50d3b2184`、306 files。

### Changed

- **版本身份**：`package.json` 与 lockfile 根版本从 `0.9.0` 改为 `0.9.1-rc.1`；
  `dsh.compatibility.dsh`、根 peer 与 `dshReleases` 保持精确九 Host 并集不变。
- **Windows CI**：`test-windows (0.2.2-rc.2)` 在 run `47739481451` 已绿；本地隔离
  Win10 19045 复现结论为 `ORIGINAL_RED_NOT_REPRODUCED / ENV_COMPATIBILITY`，
  不声称已修复全部 Windows 兼容问题；Windows 红根因排查推迟到冻结期。

## 0.9.0 — 稳定版（2026-11-26）

发版说明：[docs/release-notes-0.9.0.md](docs/release-notes-0.9.0.md)。

**`0.9.0` 已于 2026-11-26 发布为 Stable**：annotated tag `v0.9.0`
（tag object `f9fbbb8fa0470b086c76e1058f2149f2fa8e4faf`，peel 到
`8f85ab4a0563c9366c8469d4ffaf7697563cfc36`）；GitHub Release id `458821277`
（2026-11-26T01:01:54Z，非 draft、非 prerelease、latest，唯一精确 asset
`dsh-ssh-tui-0.9.0.tgz`，1,638,517 B）；npm `dsh-ssh-tui@0.9.0`
（2026-11-26T01:05:32.535Z，gitHead 同上，shasum `4ca0edd5ccecfbbbdf8fbcbe4f7cce1836b705a6`）。
发布读回时 `latest` / `next` 均为 `0.9.0`；这是 2026-11-26 的读回，不是永久指针承诺。
最终独立 registry/asset 字节读回仍为 HOLD；执行层回执不是独立字节验证。
主分支 CI 首跑 attempt 1 在 rc.5 Linux packed wizard 上 RED，attempt 2 16/16 通过；
根因 `INCONCLUSIVE` / `NOT_REPRODUCED`，不写成已修复，也不代表所有组合已实测。

相对 0.8.6，本版本来自 0.9.0 主线，内容与 0.9.0-rc.1 冻结候选一致；只把候选身份转正，
未新增用户功能，未改运行时源码。九条 Host 的准入仍带既有 `EVIDENCE_LIMITED` 限制。

### Changed

- **版本身份**：`package.json` 与 lockfile 根版本从 `0.9.0-rc.1` 改为 `0.9.0`；
  `dsh.compatibility.dsh`、根 peer 与 `dshReleases` 保持精确九 Host 并集不变：
  `0.2.0-rc.1` / `0.2.0-rc.2` / `0.2.1-rc.2` / `0.2.1-rc.5` / `0.2.2-rc.1` /
  `0.2.2-rc.2` / `0.2.2-rc.3` / `0.2.2-rc.4` / `0.2.2-rc.5`。
- **已发布范围的有限技术准入**：九 Host 保留 qualified technical admission
  （`EVIDENCE_LIMITED`），不等于所有终端/平台组合已实测。`0.8.6` / 七个冻结 Host
  是历史 Stable，`0.9.0-rc.1` 是历史预发布。

### Docs

- `docs/release-notes-0.9.0.md`：记录 0.9.0 的 GitHub/npm 发布读回、精确 tag/asset、
  九 Host pin、qualified admission、Windows Server（含 2025）不支持、Windows 10 有界实测 /
  Windows 11 `NOT_MEASURED` 与 Search/credential 警告；同时保留独立字节读回 HOLD 和
  主分支 CI 首红/重跑 `INCONCLUSIVE`。
- `docs/release-notes-0.9.0-rc.1.md` 保持已发布预发布/历史身份，保留当时的中英双语 Windows
  Server disclosure 原文，并指向已发布的 0.9.0 发版说明。
- `README.md` / `README.en.md`：当前已发布 Stable 为 `0.9.0`（2026-11-26）；`0.8.6` 与
  `0.9.0-rc.1` 标为历史，`0.9.1` 标为未发布开发线；Windows Server 声明跟随已发布 `0.9.0`；
  保留九 Linux / 六 ConPTY / characterization 矩阵。

### Known limitations

- 主分支 CI attempt 1 的 rc.5 Linux packed wizard RED 仍为 `INCONCLUSIVE` /
  `NOT_REPRODUCED`；attempt 2 的 16/16 不表示所有组合已测，也不把该 RED 改写成 fixed。
- 上游 rc.4/rc.5 source-to-artifact 仅 `EVIDENCE_LIMITED`，不是完整 npm `gitHead` /
  attestation 或 `FULL_PASS`；既有 qualified Owner exceptions 原样保留。
- rc.5 Windows 尾换行 flake 仍为 `INCONCLUSIVE`；真机 Windows 11、IME、所有桌面终端
  组合与 Windows-side H11 为 `NOT_MEASURED`，ConPTY 覆盖不等于这些通过。
- 明确排除：PR #49 / #50 / #73 historical Reader、`/search` V09、Picker / F2、
  archive / restore / delete / reset、AgentTeam deep。

## 0.9.0-rc.1 — 已发布预发布 / 历史（2026-11-24）

历史发版说明：[docs/release-notes-0.9.0-rc.1.md](docs/release-notes-0.9.0-rc.1.md)。

**`0.9.0-rc.1` 已于 2026-11-24 作为 GitHub prerelease 与 npm dist-tag `next` 发布**
（`latest` 保持 `0.8.6`）。以下内容保留冻结候选当时的变更记录；已发布 `0.9.0` Stable
见上一节。本准备单不改写 rc.1 的已发布事实，也不把 rc.1 的历史 RED 改写为 GREEN。

### Added

- **W6B `/terminal`**：Terminal Doctor 快照屏，报告当前 attach 已知的终端能力、证据年龄
  与 `MEASURED` / `STALE` / `CONFIGURED` / `INFERRED` / `UNMEASURED` 状态；不含 W6C
  主动重新探测。
- **TITLE.G1 `/rename`**：只重命名当前会话标题，写回 Host title 服务并刷新本地元数据；
  覆盖持久化、Unicode 与中断/重连语义；不含归档或历史会话批量操作。
- **cache-only `/context`**：Overview + Composition 两层视图，20/40/80 列分级与 18 cell
  有界回退；只读一次 `sessionProjectionCache` 的 `cachedSnapshot`，不读事件日志、投影
  注册表或历史正文；STALE / UNKNOWN / `routeUnverified` 与 `modelSelection.lastUsed`
  provenance 如实展示。

### Changed

- **版本身份**：`package.json` 与 lockfile 根版本改为 `0.9.0-rc.1`；`dsh.compatibility.dsh`
  与根 peer 保持精确九 Host 并集，`dshReleases` 九个版本均为 `compatible`：
  `0.2.0-rc.1` / `0.2.0-rc.2` / `0.2.1-rc.2` / `0.2.1-rc.5` / `0.2.2-rc.1` /
  `0.2.2-rc.2` / `0.2.2-rc.3` / `0.2.2-rc.4` / `0.2.2-rc.5`。
- **候选范围有限技术准入**：九 Host 仅获 candidate-only qualified technical admission
  （`EVIDENCE_LIMITED`），**不是**已公开发布的 Host 支持，也不是 `0.9.0` 已发布声明。
  已发布 Stable 仍是 `0.8.6` / 七个冻结 Host。

### Docs

- `README.md` / `README.en.md`：把 rc.4/rc.5 的 `COMPAT_ADMISSION_PENDING` 更正为
  `0.9.0-rc.1` 候选范围内的有限技术准入；保留 0.8.6 Stable 的七 Host 声明。
- **Windows Server 排除**：中英双语披露“Windows Server 系列（含 Server 2025）不在
  0.9.0-rc.1 支持范围”，保留历史 question-wait 双换行 CI RED 与独立 D5 审计链接；
  根因未明、不保证 Server 兼容性，也不把该 RED 改写为 GREEN。
- 新增 `docs/rc1-candidate-evidence.md`，记录 source、本地验证、CI、双包、升级/回滚与
  未验证限制；`docs/release-notes-0.9.0-rc.1.md` 随包发布。

### Known limitations

- 主分支 CI attempt 1 的 rc.5 Linux packed wizard RED 仍为 `INCONCLUSIVE` /
  `NOT_REPRODUCED`；attempt 2 的 16/16 不表示所有组合已测，也不把该 RED 改写成 fixed。
- 上游 rc.4/rc.5 source-to-artifact 仅 `EVIDENCE_LIMITED`，不是完整 npm `gitHead` /
  attestation 或 `FULL_PASS`；既有 qualified Owner exceptions 原样保留。
- rc.5 Windows 尾换行 flake 仍为 `INCONCLUSIVE`；真机 Windows 11、IME、所有桌面终端
  组合与 Windows-side H11 为 `NOT_MEASURED`，ConPTY 覆盖不等于这些通过。
- 明确排除：PR #49 / #50 / #73 historical Reader、`/search` V09、Picker / F2、
  archive / restore / delete / reset、AgentTeam deep。

## 0.8.5 — 稳定版

发版说明：[docs/release-notes-0.8.5.md](docs/release-notes-0.8.5.md)。

**这是 0.8.5 的稳定版发布材料。** 精确 tag、GitHub Release、npm 工件与发布后读回记录在 Release 和 #65 G3 收据中；包内文档不写死实时 `latest` 或未来的 Actions run ID。
支持 `0.2.1-rc.5` + `0.2.2-rc.1`；旧 `0.2.0-rc.1/rc.2`、`0.2.1-rc.2` 在新矩阵验收和退役裁决前继续保留。
Node 要求提升为 `>=24.9.0`。来源/provenance Gate 独立记录，不改写为 PASS。

### Fixed

- Setup / Screen-confirmation 的 Alt 抢占与 promise 遗弃。
- `InputReader.stop()` 的 active paste、held prefix、partial UTF-8 残留。
- 新 paste 的 owner 归属与 Search C0 控制字节。
- 0.2.2 模型选择 API 桥接与 Host 拒绝回滚；未知 `installModelSelection` arity 改为 fail-closed。
- `/setup` 默认选择先持久化再切换 Host；settings 写入失败时保留原路由。
- POSIX 重连探针的 `kill(pid, 0)` / `onExit` 竞态；历史 `got no exit event` 归类为 TEST_FLAKE，产品退出码 200/200 为 0。

## 0.8.5-rc.1 — 2026-11-03（预发布）

候选说明：[docs/release-notes-0.8.5-rc.1.md](docs/release-notes-0.8.5-rc.1.md)。

**该预发布已于 2026-11-03 发布**：annotated tag `v0.8.5-rc.1`、GitHub prerelease 与 npm `next` 均为 `0.8.5-rc.1`。历史收据保留在本文件和对应发版说明中，不再标记为 `UNRELEASED`。

RC 阶段的 Windows 人工验收不以 ConPTY 模拟替代；`0.2.1-rc.5` 在该 RC 按方案 B 披露为 EXPERIMENTAL；0.8.5 稳定版已另行完成双 RC 验收并纳入精确支持范围。

### Added

- **W-4 Composer-owned Completion**：统一命令补全状态、更新与输入归属，绘制不再查询命令列表。
- **W-5 本地 Search Screen**：框模式 `/find` 使用搜索字段、命中列表和只读预览；仅搜索当前可见工作区，不是历史全文搜索。

### Fixed

- **Relay 当前连接归属**：被替换的旧 Relay 不能继续向 Host 注入输入、尺寸、RTT、metrics 或 probe 回答（W6B.F0）。
- **Esc / 粘贴尾部**：丢失结束标记后 Esc 不再被等待 2 秒并当作文本吞掉；迟到的 `[201~` 被消费、固定期限释放不完整片段；detach 时清理计时器，允许重连复用 Reader（PR #34）。
- **长会话回放**：R2 限制无关 plan 投影、R3 优化 canonical 问题投影、R4.A 避免普通工具结果反复扫描子代理卡；保留原会话与卡片语义。

### Known limitations / Deferred

- 极慢分片的粘贴结束标记与 Esc 字节不可完全消歧：已触发的 Esc 不能撤回。
- 超长会话冷恢复仍约 11 秒；本地 Host/`agents.resume` C1 因风险与收益不成比例而 NO-GO。
- W6B Terminal Doctor 快照、W6C 主动探测和 W-7 picker 重构均未纳入。
- RC 阶段默认正式支持仍是 DSH `0.2.1-rc.2` 与两条 `0.2.0` RC，`0.2.1-rc.5` 仅 EXPERIMENTAL；0.8.5 稳定版随后完成了双新 RC 的独立验收并纳入精确支持范围。
- RC 候选的旧收据不充当稳定版 PASS；0.8.5 稳定版使用新的 docs-only 候选工件与独立验收收据。

## 0.8.4 — 2026-10-24（稳定版）

发版说明：[`docs/release-notes-0.8.4.md`](docs/release-notes-0.8.4.md)。

**`0.8.4-rc.2` 观察期结束后的稳定转正。** 产品代码与 RC.2 相同；稳定版只把包版本改为
`0.8.4` 并更新发布材料。RC.2 已作为候选发布到 npm `next`，正式版发布后 `latest` 与 `next`
都指向 `0.8.4`。兼容范围未变；本线不包含 `main` 上的 W-4 Completion 或 W-5 Search Screen。
RC.2 的 tarball 哈希、测试和人工验收收据保留为历史，不作为 `0.8.4` 稳定 tarball 的哈希。

### Fixed

- **FI1 — 首次安装的 Agent Plane 自动补齐**：首次向导保存后、以及旧/不完整 profile 启动时，
  只补缺失的工具行；写入前保留备份，不覆盖已存在的行，重复执行保持幂等。若行已写入但当前进程
  尚未组合它们，会明确提示重启，而不是把“已保存”误报成“已生效”。
- **WIN-CI1.H3 — RTT 探针的 drain 不再吞掉按住的 Esc**：liveness/RTT 探针在输入过滤器仍扣着
  可能是光标应答开头的单字节时，不再 `reset()` 丢弃它，而是重新安排释放；若后续应答到达则合并为
  应答，若没有到达则按原本的 hold 规则交还为键入。切开的应答仍不会被当成 Esc。
- **APPR.BP1 — AI Reviewer 传递真实授权 Session**：Reviewer 的 `GenerateOptions` 增加授权 Agent 的
  `sessionId`；同一 Session 的复核共享身份，不同 Session / 子 Agent 不共享。Reviewer prompt、
  400-token budget、15 秒 deadline、reasoning effort、授权策略、缓存与 fail-closed 均未变。
- **DOC.R1 — `/doctor` 路由清单纳入已注册 Adapter**：`doctorRouting()` 合并
  `llm-pi-ai.providers` 与 `ctx.llm.listProviders()`，已注册的 `deepseek-official` 不再被误报为
  “不在已配置路由里”；第三方 Provider 缺失、非法模型和子代理不同族仍会告警。注册/配置只表示
  路由存在，不表示网络或 API 调用成功；官方模型目录的实时校验仍为 **OPEN**。

### Docs

- 修正稳定候选说明：不再把 0.8.4 写成 RC.1 的无变化转正，也不再复用 RC.1 的测试数、tarball
  文件数、哈希或升级冒烟收据。RC.2 必须生成并绑定自己的收据。


## 0.8.4-rc.2 — Input, First-install & Diagnostics Fix Candidate

发版说明：[`docs/release-notes-0.8.4-rc.2.md`](docs/release-notes-0.8.4-rc.2.md)。

**相对于已发布的 0.8.4-rc.1，本候选包含 FI1、WIN-CI1.H3、APPR.BP1、DOC.R1 四项维护修复。**
候选使用与 `release/0.8.4` 相同的产品源代码，仅在隔离分支更新版本号、锁文件和材料。
没有合入 W-4/W-5，也没有纳入 PR #8 的 InputReader 调整或 PR #9 的诊断插桩。

### Fixed

- **首次安装代理平面**：只补齐缺失的 `tool-ask-user` / `present` 组合行，先备份、提示重启，冷启动与重复运行幂等。
- **RTT/存活探测丢 Esc**：`TerminalInputPump.drain()` 不再通过 `filter.reset()` 静默丢弃已暂存的输入。
- **审批 Reviewer Session**：直接模型调用携带请求授权的 Agent Session ID，保留 400-token、15 秒、fail-closed 等现行限制。
- **官方 Provider 诊断误报**：`/doctor` 将已注册 Adapter 与 `llm-pi-ai.providers` 配置合并去重；网络可用性与官方模型目录校验不在本轮承诺内。

### Release Gate

- `0.8.4-rc.2` 只允许在独立发布授权后使用 npm `next`，不得改动 `latest`。
- 必须在候选精确 SHA 上通过四条 CI；真实 npm tarball、从 `0.8.4-rc.1` 和 `0.8.3` 的升级冒烟、Windows Terminal/conhost 人工 H-1～H-11 均须重新取证。
- 本 CHANGELOG 条目不是 tag、GitHub Release 或 npm 发布回执；最终 Gate 未通过前不得发布。

## 0.8.4-rc.1 — 2026-10-17（候选版，只上 `next`）

发版说明：[`docs/release-notes-0.8.4-rc.1.md`](docs/release-notes-0.8.4-rc.1.md)。
**输入归属 + 发布安全门的候选版。** 与 0.8.3 相比**有 runtime 行为变化**（下列 Fixed / Changed）；
发布准备这一轮只为兼容加了一处垫片（见 Changed 的第三条），没有别的 runtime 改动。`latest` 仍为 `0.8.3`。

### Fixed

- **粘贴的结束标记被切成两半，键盘从此"失灵"**：`ESC[201~` 的尾半截 `ESC[20` 与"半个光标应答"同形，
  输入过滤器会先扣住它、30ms 后当打字放行；后半截 `1~` 到达时已经没有开头，Reader 于是永远停在"粘贴中"——
  此后每个键都被当作粘贴内容：Esc 关不掉对话框，`/exit` 也退不出去。两处一起修：过滤器不再扣留粘贴流量，
  Reader 把切开的标记留到下一读补齐（200ms 仍不齐才当内容放行）。0.8.3 及更早同样存在（同样是跨 read 的
  粘贴状态），本版由新的粘贴探针在 CI 上撞出来。
- **合并 read 丢键**：一次 read 里的多个键（两次方向键、`PgUp` 连按、改绑键 + 文本、`text\r`）此前只会被
  整段匹配、失败即整段丢弃。现在 Reader 分帧、每个单元各判一次归属，一次 read 与多次 read 终态相同。
- **Screen 的 read 边界**：关闭 Screen 的那个字符之后的同一单元剩余部分不再落到它背后的 Composer。
- **Surface 编辑键归属**：`Home`/`End`/`Delete` 归 Surface，编辑**借来的字段**；无字段时消费掉。
- **借用字段的终端光标**：绘制取正在绘制的字段的列号，而不是隐藏草稿的。
- **非 BMP 字符输入崩溃**：输入 `🚀` / `𠮷` 曾抛 `RangeError`（按 UTF-16 长度判定"一段文本"导致自我递归）；
  改为按**码点**判定，多字符单元仍逐码点重新判定。同一根因的借用字段 grapheme 编辑一并修复。
- **跨 Owner 状态写入**：借用字段的退格/Delete/Ctrl+U/Ctrl+K/**粘贴**不再结束 Composer 的历史浏览、
  不再覆盖它的 `historyDraft`；Surface 内 `Alt+f`/`Alt+F`/`Alt+/` 不再把 `/find ` 写进隐藏草稿。
- **反馈行位置**：回执不再随消息长度/窗口宽度在底栏两行之间漂移，恒在身份行；状态行只留仪表。

### Changed

- **兼容窗口**：新增 `0.2.1-rc.2`，整族 devDeps 与族 root pins 随之前移（cordis 4.0.5、include 1.0.10、
  loader 1.0.6、group 1.0.5），默认线改为它。窗口因此变成
  `>=0.2.0-rc.1 <0.2.1 || >=0.2.1-rc.2 <0.2.2`（两个 comparator 是 node-semver 的 prerelease 规则，
  不是笔误）。
- **摘除 `0.1.7` 线**：`dshReleases` 的 `0.1.7-rc.1` / `0.1.7-rc.2` 改为 `incompatible`，对应的两条 CI 腿
  删除。原因是范围判断：0.2.1-rc.2 移动了族的 root pins，并把 subagent 的 `drainContinuableChildren`
  改名为 `drainChildren`（签名不变、旧名在新宿主上消失），同时面向两代 seam 要在类型面上各写一份分支；
  0.2.0 的两个 rc 仍在窗口内、仍各有一条腿。
- **跨线兼容垫片**：`/subagents kill` 改走 `src/dsh-compat.ts` 的 `drainChildSubagents()`，按宿主实际拥有
  的方法名调用；这是本版唯一为兼容而改的 runtime 代码。
- `dsh-invariants` 没有 0.2.1-rc.2 发布，作为该线的**唯一 per-line 例外**钉在 `0.2.0-rc.2`。

### Internal

- `src/input-reader.ts`（新）与 `src/input-router.ts`（新）：`handleInputText` = Reader → Router → owner；
  归属判定集中在 Router（`dispatchers 1` / `routers 1` / `deadScreenGate 0`）。
- 共享执行体 `composerUnit` 经必要性审核后**保留**（`KEEP_SHARED_WITH_INVARIANTS`，S-1…S-6，AD-20 §19）；
  **未做 executor split**。
- Ctrl+L 的重绘归属经审核后保留双 Painter（`KEEP_DUAL`，AD-22 §10），证据 `tests/ctrl-l-repaint.test.mjs`。

### Tests

- 输入参考轨迹 **72 → 109 条**（只追加、0 条改写）；归属矩阵扩到 options question / filtering picker；
  新增 `surface-state-isolation`、`unicode-input-safety`、`ctrl-l-repaint`、`borrowed-field-caret` 等专项。
- `scripts/input-freeze-audit.mjs` 新增 `composer history` 写入类与 `historyGuards` 检查（注释剥离后判定）。
- **`scripts/tui-paste-probe.mjs`（新，真 PTY，CI 默认腿 + Windows）**：单行粘贴进 Composer、多行粘贴
  只插入不提交、Ctrl+U 清空、4 kB 粘贴不崩、粘贴在 Screen / picker 后面不漏也不落进 Composer、
  粘贴里的 `\x1bq` 保持字面不关 Screen、**结束标记跨 read 切开后 Esc 仍然生效**；关掉 paste 分帧即判红。
- `tui-unmeasured-probe` 的竞态修复：应答链路上 link chip 本来就是**两帧**（引导帧 `○○○○ 未测` → 测量帧
  `●●●● 7ms`），探针此前取第一帧并断言测量值，于是在慢机器上误报。现在按本 leg 关心的状态等待并打印
  这一跳；反向验证（把 `probed` 强制 false）仍判红。

### Release Hardening

- **首次安装向导**成为 CI 阻塞门（默认腿 + `test-windows`）：真实 PTY/ConPTY、未配置 home、**括号粘贴
  API Key**（掩码、原始字节不含密钥）、保存后无需按键返回工作区、二次启动不再进向导、resumed 首启保存。
- **发布产物冒烟**（`scripts/artifact-smoke.mjs`）：`npm pack` → 包内清单 → 用 **tarball**（不是 `link:`）
  装进仓库外的临时 home → 解析路径证明 → 在安装产物上跑向导与工作区探针。
- **升级冒烟基础设施**（`scripts/upgrade-smoke.mjs`）：同版本互换会明确拒绝，真正的升级是 bump 后的必跑项。

---

## 0.8.3 — 2026-10-13（`latest` + `next`）

发版说明：[`docs/release-notes-0.8.3.md`](docs/release-notes-0.8.3.md)。
**紧急修复**：三个缺陷都是 0.8.2 把首启向导改成 Screen 时引入的，全部在"首次安装 / `/setup`"这条路上。

### Fixed

- **首启向导 / `/setup` 的粘贴**：终端粘贴（Ctrl+V / Cmd+V / 右键，即括号粘贴）此前落到 Screen
  *背后*的工作区草稿里——向导字段一个字都收不到，读者只能手敲 API Key。现在粘贴归字段所有：字段步骤
  直接落进字段（行尾换行折叠掉，多行按分隔拼接成一行），没有字段的步骤（模型多选、确认）不接收，
  两种情况下草稿都不再被改写。
- **走完向导没有退回工作区**：保存成功后 Screen 仍然占着屏，要随便按一个键才退得出去（那个键的兜底
  才是真正的退场）。现在**保存本身就是退场**，与 Esc 对称；保存失败则**保留向导与错误**（此前错误写在
  一个立刻被丢弃的状态上：Screen 留着、错误没了、填好的答案也没了）。完成语改为转写行，回到工作区
  仍可读到。
- **一次读取里的多个按键**：`text\r` 这样的读取会收下文字却丢掉回车，步骤停住不动。现在按 composer
  一直以来的规则拆开（转义序列完整、CRLF 一个回车、控制字节各自成键、可打印文本连成一段）。
- **Screen 打开时的 composer 编辑键**：`Enter` / `Backspace` / `Ctrl+H` / `Ctrl+U` / `Ctrl+K` /
  `Ctrl+A` / `Ctrl+E` / `Ctrl+R` / `Ctrl+T` 不再作用于 `/diag`、`/status`、diff 全览等 Screen 背后
  那个看不见的草稿（此前 `Enter` 会把草稿当消息发出去，`Ctrl+U` / `Ctrl+K` 会清空或截断它）。
- **Screen 里的 `Ctrl+L`**：任意 Screen（不只是向导）都能整屏重画，用于清理花屏的终端；此前只有向导认这个键。

---

## 0.8.2 — 2026-10-05（`latest` + `next`）

发版说明：[`docs/release-notes-0.8.2.md`](docs/release-notes-0.8.2.md)；候选版说明保留在
[`docs/release-notes-0.8.2-rc.1.md`](docs/release-notes-0.8.2-rc.1.md)。
本版由 **0.8.2-rc.1**（2026-10-04，只上 `next`）沉淀一周后转正，**内容与候选版相同**，
下列变更即候选版以来累积的全部变更。

> `dsh-ssh-tui` is now presented as DSH Relay. The npm package name and the install command
> have not changed. —— `dsh-ssh-tui` 现在以 DSH Relay 为产品名展示；包名与安装命令没有变化。

B2（"what deserves to exist"）的六个阶段 B2.1 – B2.6 已完成并通过最终审计，本节汇总用户能看到的
部分。详细证据与冻结记录见 [`docs/checkpoints.md`](docs/checkpoints.md) 与
[`docs/decisions/b2-architecture-decisions.md`](docs/decisions/b2-architecture-decisions.md) §20。

### Added

- **报告是 Screen**：`/status`、`/help`、`/doctor`、`/subagents`、`/diag` 等报告不再写进转写、
  不再改变历史窗口，翻页只重画正文区，Esc 回到原处。
- **计划 artifact 投影**：计划模式下的待办与评审从会话日志折叠出来；一份计划一行引用、一个 dock、
  一个评审 Surface，resume 后身份一致。
- **工具卡片的审批状态**：卡片自己拥有 `waiting / approved / rejected / unknown`（以及来源：
  live / policy / durable / inferred）；不再有独立的审批行。
- **首启向导是 Screen**：9 步向导不再是"借工作区 composer 的对话框"，中途 detach/reattach 不丢步骤，
  也不再清空读者已经打了一半的草稿。
- **`npm run freeze`**：一条命令跑完 B2 的八条冻结不变量与七条退役路径扫描（CI 在 Linux 与
  Windows 两条腿上各跑一次）。
- **`npm run bench`**：五个动作（流式 delta / 等待时钟 / 报告翻页 / 菜单移动 / 向导打字）的性能基线，
  并断言这五个动作都不整屏重画。

### Changed

- **反馈分流**：控制面的确认去页脚（echo，最低优先级，直到下一次输入），警告/失败去身份行（notice），
  只有会改变历史的事实才进转写（[`docs/checkpoints.md`](docs/checkpoints.md) B2.3b）。
- **`/copy` 语法**：`/copy` 或 `/copy reply` 复制模型最后一条回复（默认）；`/copy highlight` 复制焦点卡片；
  `/copy error` 复制最新的错误/诊断行。复制键保留"取不到焦点就退回回复"的语义。
- **工作区在方向键后的停留**：resume 进来不再从窗口中间开始滚动，直接停在最新内容。

### Fixed

- **工具卡内容有多行代码时会窜到输入区**。`bash` 的摘要就是命令行原文，所以 heredoc 会带着换行进入
  卡片标题行；而单行裁剪器（`truncateToWidth`）保留 LF/CR，于是一"行"里含多个换行 —— 终端会因此换行，
  而按绝对行号定位的帧随后把下面每一行都写错位，卡片内容落到输入框和页脚上，还会出现两段文字拼在同一行。
  实测：31 行的一帧里有 11 行含裸换行；修复后为 0。
- **Windows Terminal 下输入法的预输入字符不再在处理中卡片那一行的最右边闪烁**。终端把 IME 预输入画在
  光标处，而写一行会把光标留在该行文本末尾；跑一轮时实时区域每 tick 重画、且位于输入框上方，于是光标停在
  处理中卡片上、预输入就闪在那里。现在除光标自己所在行外，每写一行都把光标交还输入框。
- **命令提示不再一直占着位置**：确认（"已复制 412 字"）与警告（命令失败）显示 6 秒后自动让位、恢复原来的
  遥测行（提交仍会立即清掉）；**"将在下个步骤生效"的排队提示例外** —— 它显示到那条消息真正被提交为止，
  因为它是"你有话在排队"的唯一标记。
- **全新安装不再跳过配置向导**。前端拉起后台 Host 时永远带 `--resume=<id>`（连它刚生成的新 id 也带），
  而首启判定把 `resume` 当成"这台机器配置过"，于是**新机器永远不会自动出现向导**，也没有任何提示。
  判定现在只看凭据存不存在。
- **裸 400 现在会说明它是什么**：网关拒收的是请求本身（不是 key），并给出这一族的上游记录与绕法
  （`/effort off` 或换 messages 风味路线）；**不自动重试**（实测这类失败成串出现，重发由读者决定）。
- 流式输出不再每个 tick 整屏重画（B2.2：live 区是投影，不是转写行）。
- 高亮的工具卡片不再把内容画进相邻卡片；处理中卡片遇到长内容不再折断成一行。
- 计划卡不再吃掉输入法的预输入字符（dock 高度不得超过工作区一半，光标行永远在屏）。
- resume 的历史回放不再逐帧重画（20k 事件从 51 帧 / 1.2 s 降到一次重建）。
- 部分命令执行后没有任何提示（页脚放不下的确认现在退到身份行显示）。
- 待办未收尾的提醒不再伪装成一条"计划转写引用"（B2 最终审计：`plan-row` → `plan-notice`）。
- **resume 进入时不再有一段黑屏（1–3 秒）**：前端先在备用屏打出"正在载入历史会话…"，relay 接入时
  宿主又写了一次 `?1049h` —— 终端已在备用屏时这个序列会**清屏**，而回放期间按 B2.4 不合成任何帧，
  于是读者面对的是一块空白，直到日志重建完（实测 20k 事件：9.1 s 清屏、12.6 s 首帧，中间 3.5 s 全黑）。
  这条"进屏"序列现在搭在第一帧上发出，与它要清出来的内容同一个 tick；没有东西要等的 reattach 行为不变。
  （上一版试过相反的做法 —— 加载期间由宿主补画一行 —— 结果写进了 relay 的测速窗口，那版已回退。）
- **思考卡片的文字不再发白**：`reasoning` 角色是 `2;3`，只有属性 —— "暗"完全靠 faint，不实现 faint 的
  终端（报告的 256 色终端）就退回**默认前景色**，与旁边的回复一样亮。四个调色板现在各自给出 muted 颜色
  （default `90`，catppuccin / gruvbox 用各自 `md-muted` 的色，mono 仍然只用属性），属性保留给支持的终端。
- **状态行不再把"绘制节奏"当成"链路延迟"**：终端不回 `CSI 6n` 时（现场 `/diag`：Linux + xterm-256color
  + SSH，`探测 未知`），这一格显示的是**回退的绘制节奏** 160ms，读者无法分辨它和真实延迟。现在改为
  `SSH ○○○○ 未测` / `n/a`；测到过的链路照旧显示测量值，绘制节奏仍留在 `/diag` 那一行（写明是"绘制"）。
- **`q` / `Q` 真的能关掉报告**：`inspectClosesOn` 一直声明接受它们（"全屏报告理应响应 q"），
  但可打印字符的提示分支在它之前返回，于是这两个键只会打印"这是报告视图，按 Esc 返回"。

### Docs

- [`docs/release.md`](docs/release.md) 新增"发布前人工门槛"：Windows 实机清单、fresh-home 首启探针命令、
  以及 `npm run freeze` / `npm run bench` 两条发版自检。
- [`docs/decisions/b2-architecture-decisions.md`](docs/decisions/b2-architecture-decisions.md) §20 记录 B2 冻结：
  八条不变量、七条退役路径、以及"表示的分类必须与它包裹的行一致"这条规则。

### Internal

- **链路验收补齐"带历史的 resume"**：`scripts/tui-rtt-probe.mjs` 现在有两个阶段——新会话（先慢后快的
  链路）与**带历史的 resume**（探针自己写一份 20k 事件的持久化日志，回放期间不合成帧）。后者同时断言
  三件事：读者画面上出现过加载行之后**不得再变空**、转写落地、chip 落在真实测量值而不是 `○○○○ 160ms`
  占位。两条断言都做过变异校验（改回"接入即写"报 4 秒黑屏；关掉 RTT 应用报 chip 停在占位）。
- **`verify-batch.mjs` 不再把 SKIP 说成 PASS**：有步骤跳过时收尾为 `RESULT: INCOMPLETE`（exit 2），
  与 `FAIL`（exit 1）分开；`link` 已加入验收步骤表（`--only link` 可单跑）。
- 表示管线：每条转写行都带 durability / class / destination；审计对未分类行、未知 destination、
  live 源行与重复 primary 表示各自计数，四个数字都必须为 0。
- 退役并在 CI 上禁止复活：`dedicated` Surface 角色、onboarding 的对话框渲染路径、
  `upsertPlanRow`（计划行的第二个写入者）、`ask_user_question` 的通用工具卡。
- **Windows 实机轮（2026-10-03）修掉五处探针缺陷，产品代码未改**：`verify-batch` 在 Windows 上
  因 `spawn('npm')` 必然 `ENOENT`（改用 `$npm_execpath`）；`tui-route-probe` 的 `/tmp` 字面量
  （改 `os.tmpdir()`）与目录符号链接（Windows 改 junction）；`footer-windows-probe` 补了**未测量
  链路**档案并逐格断言时长槽（`未测` 而非 `160ms`）；`tui-mock-probe` 的鼠标坐标改由真实终端网格
  给出（此前从字节流解析 `ESC[<row>;1H`，ConPTY 下拼出伪行，拖选看起来偏了两格——**是探针缺陷，
  不是选择缺陷**）。
- **新增 `scripts/tui-unmeasured-probe.mjs`**（管道父进程，进 `verify-batch` 与 CI）：ConPTY 自己回
  `CSI 6n`，所以"终端不回 DSR"这一格在 Windows 本机摸不到，而这个形状正是读者报过两次的那个。两条腿
  分别断言 `SSH ○○○○ 未测`（绘制节奏只留在 `/diag`）与 `SSH ●●●● <n>ms`。
- **ConPTY 盲区改为显式 `SKIP:`**（不再是"读错就判红"）：`tui-cut-probe` 的静默半场、
  `tui-rtt-probe` 的慢链路半场、`tui-setup-probe`/`--line-mode` 的字节形状检查。SKIP 仍收尾
  `INCOMPLETE`。真实 home 未配置时（会进配置向导）同样 `SKIP:` 而不是超时报红；
  `verify-batch --home <dir>` 可把读 profile 的三步指向自建 home。

### 已知问题

- **0.8.2-rc.1 → 0.8.2 无代码变更**：转正只改版本号与发版材料，包内 `lib/` 与候选版逐字节相同
  （候选版沉淀期间未收到新的回归报告）。
- Windows / ConPTY **实机人工验收已完成**（2026-10-03，维护者逐条走过 12 项清单，结论见
  [`docs/checkpoints.md`](docs/checkpoints.md)「Windows 实机轮」）：可自动化的部分由 `verify-batch --home
  <dir>` 覆盖（12 PASS · 2 SKIP · 0 FAIL），**没有自动化、只能人眼的两目（输入法组合、多行中文粘贴）
  已确认通过**。两处 `SKIP` 是覆盖边界、不是通过：ConPTY 自己回 `CSI 6n`，"慢链路"与"静默但没断连"
  这两个形状它扮演不了（这两个形状在 Linux 腿上真跑）。
- fresh-home 首启有两条探针覆盖（`scripts/tui-setup-probe.mjs` 断言向导自动出现 + 第二次启动不再出现；
  `scripts/probe-onboarding.mjs` 供工作区探针识别"这是首启"并 `SKIP:` 而不是误报），命令在
  [`docs/release.md`](docs/release.md)。只读 pnpm store 的沙箱建不出 home，那是环境限制，不是覆盖缺口。
- ~~`scripts/tui-drop-probe.mjs` 约 1/7 概率因自身的 `/status` 重试竞态误报~~ —— **本版已修**：
  改为一次请求在飞、按每次请求的输出判定、并按"当前是否真有 Screen"决定关闭，连跑 20 次无失败。
- 打包：`npm pack --dry-run` 实测 **243 个文件 / 1.4 MB（tarball）/ 解包 4.2 MB**，CHANGELOG 随包发布；
  无凭据、无 home、无 sqlite、无 scratch。

---

## 0.8.1 — 2026-09-30（`latest` + `next`）

发版说明：[`docs/release-notes-0.8.1.md`](docs/release-notes-0.8.1.md)。

### Fixed

- 没有终端的进程（桌面版 Electron-as-Node、管道、cron）不再抛错退出，而是保持惰性：不取锁、
  不装定时器、不查更新，记一行说明，退出码 0。

### Added

- `DSH_TUI_DISPLAY=stdio`（或 `--display stdio`）：宿主自带终端控件时可以把 TUI 当子进程用，
  画面走 stdout、按键走 stdin、尺寸由 `CSI 8 ; rows ; cols t` 报告。

---

## 0.8.0 — 2026-09-29（`next`，随后提升为 `latest`）

发版说明：[`docs/release-notes-0.8.0.md`](docs/release-notes-0.8.0.md)。基线切到上游 `0.2.0-rc` 线
（桌面版 Harness 的基线），兼容窗口与 CI 腿随之上移。
