# 0.9.3-rc.1 — 未发布预发布候选（2026-12-23，`RELAY-093-RC1-PREP-01`）

> **RC CANDIDATE — NOT_RELEASE / NOT_PUBLISHED / PENDING_OWNER_AUTHORIZATION.** 本文件是
> `release/relay-0.9.3-dev` 的 0.9.3-rc.1 发布件准备说明，不是发布公告，也不是冻结/发布
> 回执。`0.9.3-rc.1` 尚未发布（registry E404）；**不创建 tag、不创建 GitHub Release、不执行
> npm publish、不修改 `latest`/`next` dist-tag、不合并 `main`、不切生产 profile**。任何发布
> 事务都需 Owner 另行授权，并由单独发布单在精确 RC SHA/tree 上重新核对 CI、tarball、
> tag/Release 与 registry/asset 字节读回。

## 版本身份与当前/历史状态

- 分支：`release/relay-0.9.3-dev`（Draft PR #138，**DO NOT MERGE**，base `main`）。
- tracked package identity：`0.9.3-rc.1`（`package.json` 与 `package-lock.json` 根版本，含
  `packages[""].version`）。此前 2026-12-22 的 `0.9.3`（未发布开发候选）身份从未发布；本
  候选只由已验收冻结开发候选做版本/文档/identity-only 收口。
- 新 RC 精确 SHA/tree 与 RC tarball 哈希/文件数/字节记录在
  `.dispatch/RELAY-093-RC1-PREP-01-REPORT.md` 与 PR #138（本文件不自引用新 SHA）。冻结开发
  候选基线仍是 `3cdd3acfffc7a190fd699a877e6d98e40c3ce99c` / tree
  `67189ac28a927afbfcea0e5d1f343167425fc72d`；冻结 dev 0.9.3 artifact 原件保持
  `318 files / 1,861,079 B / SHA-256 9a05caa5cc7b8ea1b54b64dc7b0fed2deda30a5cfe9fc11e012efa504a2c6c18`
  （未改名/未重打为 RC，不以相同 hash 冒充不同版本）。
- **当前实测（2026-12-23 只读读回）**：`dsh-ssh-tui` `latest` = `next` = `0.9.2`；
  `0.9.3-rc.1` 尚未发布（registry E404）。
- **历史读回（2026-12-21）**：`latest` = `0.9.2`、`next` = `0.9.2-rc.1`；`0.9.2-rc.1` 已于
  2026-12-20 发布为 GitHub Pre-release + npm `next`，并随 2026-12-21 `0.9.2` Stable 转正保留
  为已发布预发布历史。已发布 Stable 仍为 `0.9.2`（2026-12-21）；`0.9.1` / `0.9.0` /
  `0.9.1-rc.1` / `rc.2` / `rc.3` / `0.9.2-rc.1` 的历史发布事实与工件不改写。
- **未来拟渠道（只写文档/命令，本单不执行）**：若 Owner 另行批准发布，拟将 `0.9.3-rc.1`
  只发布到 `next`，`latest` 保留 `0.9.2`；不得把 RC 提升到 `latest`。

## 范围与兼容声明

- 本候选只做版本元数据、发布记录文档与 identity oracle 的版本化收口；**不改** `src/`
  运行逻辑、依赖树、Host 兼容窗口、`dsh.compatibility` / `dshReleases` / peer 列表、CI
  workflow/scope 或 package scripts 语义；行为完全继承已验收冻结 dev `0.9.3` 候选。
- 许可证继承 `LICENSE` 的 MITNC-1.0（`SEE LICENSE IN LICENSE`，LICENSE 字节不变）。
- 声明窗口仍是九条精确 Host 并集（不是无界 semver）：

```text
0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1 || 0.3.0-rc.2 || 0.3.0-rc.3 || 0.3.0-rc.4
```

- 根 peer `@deepseek-ai/cordis` 为 `4.1.0 || 4.2.0 || 4.2.1`；15 个 `@deepseek-ai/dsh-*`
  peer 与 `dsh.compatibility.dsh` 同为九条精确并集，`dshReleases` 对九条 `compatible`、其余
  25 条历史线显式 `incompatible`。默认开发线仍为 `0.2.2-rc.5`；窗口外（如 0.3.0 alpha 或
  未声明 rc）为 `NOT_ADMITTED`，不得用 `--force` / `--legacy-peer-deps` 绕过 peer 解析。
- CI 矩阵保持 Linux 九条 + Windows ConPTY 九条 + `rc5-characterization` = 19 legs
  （与冻结开发候选一致）。

## 2026-12-23 Owner 验收（冻结 dev 0.9.3 artifact；RC bytes 未真人测试）

- 2026-12-23 10:31 CST Owner 在 Windows Terminal 经 SSH 到 Linux Host `0.3.0-rc.4` 上，
  对冻结 dev `0.9.3` artifact 完成核心 1–6 PASS（**scoped Owner PASS**）：同一长任务约 1m28s、
  断开 22s、小范围（Picker 显示同一会话「忙 · 已断线、可重新接入」并接回同一 Host；
  Owner **未报告调用 `/disconnect`**，实际是关闭 SSH 窗口、continue policy 使任务在 Host
  后台继续；`/status` 与实际完成时间一致，`/exit` 后仅历史由 Owner 确认）；Linux 隔离
  mock 160/160 独立通过。
- **这不是 RC 包字节的真人测试**：上述结果属于冻结 dev `0.9.3` artifact 字节；
  **RC bytes（`dsh-ssh-tui-0.9.3-rc.1.tgz`）尚未真人测试**。本候选只有版本/文档/
  identity-only 差异，行为继承已验收冻结 dev 候选，不要求 Owner 重测；但文档不把 RC
  bytes 写成已真人测试，也不以冻结 dev artifact 的结果冒充 RC bytes 结果。
- 原生 ConPTY 与特定 Windows 11/IME 组合仍为 `NOT_MEASURED`。
- 真人额外通知项（`/notify events` 三类事件真人流程）仍为 `NOT_MEASURED`；Owner 未明确
  执行额外通知项，不要求补测；Linux 隔离 mock 160/160 属于独立 mock 证据，不等同真人通知
  验收。Windows 11、特定终端/IME 组合仍不是全部覆盖。
- 既有 Windows 首存间歇继续登记 `OPEN`（rc.4 artifact `17539394800`、rc.2/rc.4 job
  `157662228613`、rc.5 job `157674094398`、run 51079737260 attempt 1 artifact
  `17554644953`）；最终 CI 未复现，不宣称根因已修。Escape timer 120ms 偶发等旧异常保留
  单独失败证据。
- 支持范围仍是 Windows 10 / Windows 11 桌面版（Windows Terminal 或 conhost）；**Windows Server 不在 `0.9.3-rc.1` 支持范围**（含 Server 2025）。所有验证保持
  `EVIDENCE_LIMITED` / `NOT_MEASURED` / `NOT_ADMITTED` 边界。

## 拟发布门槛、渠道、tag/Release 与回退锚点（只写在案，本单不执行）

1. **待 Owner 另行授权**：本准备单不创建 tag、不创建 GitHub Release、不执行 `npm publish`、
   不改 dist-tag、不合并 PR。
2. **精确 RC SHA 的完整 19-leg Linux + Windows ConPTY CI 19/19 success**（Linux 九条 +
   Windows ConPTY 九条 + `rc5-characterization`，保留 CI-PERF 与既有门禁）是发布硬门槛；
   红项保留证据并停，不自动 rerun、不静默降门槛。精确 RC SHA/tree、attempt 与各 leg 日志
   记录在 `.dispatch/RELAY-093-RC1-PREP-01-REPORT.md` 与 PR #138；本文件不预写尚未产生的
   新 SHA 结果。
3. **拟发布顺序（不执行）**：确认 exact checkout cwd、`git rev-parse HEAD` 与拟 tag 目标
   一致；只从该精确 SHA 发布，不从其它分支发布、不 repack。annotated tag `v0.9.3-rc.1`
   指向该精确 SHA 并普通 push → GitHub **Pre-release**（`--prerelease`，notes 用本文件，
   附件上传获批 RC 原始 tarball）→ `npm publish <获批的 dsh-ssh-tui-0.9.3-rc.1.tgz> --tag next`
   （仅 `next`；`latest` 保留 `0.9.2`，不得把 RC 发布到 `latest`）。
4. **读回与回退**：读回 npm dist-tags 应为 `latest` = `0.9.2`、`next` = `0.9.3-rc.1`；下载
   registry tarball 与本地原件逐字节比较并记录哈希，独立字节读回完成前保持 HOLD。回退
   锚点：`npm dist-tag add dsh-ssh-tui@0.9.2 next`（已发布 `0.9.2`）；`latest` 始终未动；
   不删历史预发布；`npm unpublish` 仅在 Owner 另行明确批准后使用（同版本 24 小时内不可
   重用）。

## 历史冻结材料（2026-12-22，`RELAY-093-F4-F5`）

> 以下保留 2026-12-22 开发候选冻结说明作为历史记录；当时 tracked package identity 为
> `0.9.3`（未发布开发候选），后于 2026-12-23 统一为 `0.9.3-rc.1`（见顶部）。历史段落的
> “未发布 / NOT_MEASURED / OPEN”等状态属于各自时间点，不读作 RC 准备后的当前结论。

## 身份与来源

- 分支：`release/relay-0.9.3-dev`（Draft PR #138，**DO NOT MERGE**，base `main`）。
- 精确候选 SHA/tree：以历史 2026-12-22 交付报告 `.dispatch/RELAY-093-F4-F5-REPORT.md` 与
  PR #138 head 为准（本文件不写自引用 SHA）。
- tracked package identity：`0.9.3`（未发布开发候选）；许可证继承 `LICENSE` 的 MITNC-1.0
  （`SEE LICENSE IN LICENSE`，LICENSE 字节不变）。
- 范围来源：本分支的 C0 兼容补丁（`RELAY-093-PREP-C0-CIPERF`）、F1–F3 只读状态
  （`RELAY-093-F1-F2-F3`）与 F4–F5 收口（`RELAY-093-F4-F5`）。不包含 0.10 外部 API。

## 本候选内容

- **C0 / `0.3.0-rc.4`**：声明窗口新增第 9 条精确 Host `@deepseek-ai/dsh@0.3.0-rc.4`（上游
  tag `dsh-v0.3.0-rc.4`，commit `22a53e17f6b4c38096bfa655da76c46f2f9887b3`；Host engines
  `^24.22.3 || >=26.13.1`），补 Bash 省略 `description` 的 tool-card/结果语义；CI 矩阵扩为
  Linux 九条 + Windows ConPTY 九条 + `rc5-characterization` = 19 legs。
- **F1 只读 Host 状态基座**：`src/host-status.ts` typed model 与只读探测
  （`probeSessionStatus` / `probeAttachedHostStatus` / `queryHostStatus`），
  `FRAME_STATUS_QUERY=13` / `FRAME_STATUS_REPLY=14`（协议 v1，增量兼容；不 claim display、
  不踢 relay、不写文件/不清锁/不接管/不唤醒模型）；顶层 `live`/`history`/`pending`，live 内
  区分 task 与 turn 状态；旧 Host 缺能力/不健康/未核实明确为 `unknown`，不伪造进度百分比。
- **F2 Picker 状态徽标**：在既有恢复状态/接管确认/排序筛选分页按键外增加有界双语徽标
  （`忙 · 已断线` / `等待用户` / `仅历史` / `待确认` / `状态未知` 等），不把历史当在线。
- **F3 `/status` 详情**：复用 F1 本地快照追加任务/回合状态、开始时间、耗时、最近活动、
  待答问题、活动子代理、来源/身份/健康/协议/观测时间（legacy 另列证据时间）；旧 Host/缺
  字段准确显示 `未知`。
- **F4 可选生命周期通知**：扩展现有 `/notify`，新增默认关闭、显式 opt-in 的
  `completed` / `failed` / `waiting` 三类后台事件（`/notify events completed failed
  waiting`；`/notify events off`；`/notify off` 清目标与开关；别名 `error`、`waiting-user`）。
  - 复用 F1 只读生命周期模型，区分单个 turn 与 task/Host 状态；仅后台（无显示接入）触发；
    同 turn/同状态只通知一次，状态轮询、重复事件、断线重连与历史重放不重发；重连后继续通知
    后续新事实。
  - 最小脱敏载荷：仅稳定标识/枚举状态/时间/计数（event、session id、turn 编号、task/turn
    状态、白名单 outcome、ISO 时间、turn 起止时间、pending/subagents 计数、resume 命令）；
    不发送提示词、提问原文、工具参数、错误文本、完整路径、凭据/密钥或私有日志。SMTP 凭据
    仅经既有环境变量交给用户配置的后端；无内置 Slack/邮件服务、无公网入口、无自动审批、
    无第二 session writer。
  - 异步发送、10 秒超时；启动失败/超时/非 0 退出/stdin 失败只记录 Host stderr 并在
    `/notify` 状态显示最近结果，不影响回合结果、UI 或连接。
  - 保留既有 `.waiting` marker、旧 question 通知与 `mail`/`smtp`/`local` 语义；旧配置迁移后
    缺事件字段保持关闭，不强制改写。显式开启 `waiting` 时，等待中的提问由最小脱敏 waiting
    事件承担而非旧提问正文；未开启时旧正文照旧。
  - 旧 question 通知保留既有环境兼容（继承已配置 `DSH_TUI_NOTIFY_SMTP_USER/PASSWORD` 与其它
    同前缀 transport 参数，仅覆盖本次提问事实与显式 SMTP）；新 lifecycle 入口仅剥离已知旧
    question/lifecycle payload 字段，仍保留用户已配置 transport/SMTP 回退与显式覆盖，支持
    边界见 `docs/remote-ops.md`（REVIEW1 评论 `7954072451` 最小修正）。
  - 两个 settings schema 补齐 `notify` / `notifySmtpUser` / `notifySmtpPassword` /
    `notifyTurnCompleted` / `notifyTurnFailed` / `notifyWaitingUser`，确保旧
    `settings.yaml` 的 `ssh-tui:` 段落可导入。
- **F4 followup rollback 覆盖**：补 system reminder followup 抛错时回滚的专项测试
  （撤销 queued notice、`plan.nudged=false`、`planNudgePending=false`、错误可见、下一回合
  可重试成功）；实现原已存在，未扩大改动。
- **F5 文档与边界**：README 中英、`docs/release.md`、`CHANGELOG.md`、
  `docs/remote-ops.md`、`docs/session-recovery.md`、`docs/windows.md` 同步版本身份、精确
  Host/peer/Cordis 矩阵、状态与通知条款、Windows Terminal SSH vs 原生 ConPTY 验收边界与
  真人 Windows Terminal SSH 长任务验收清单；真实 Picker Enter probe
  （`node scripts/tui-mock-probe.mjs --picker-enter`）保留在 Linux/Windows 隔离探针 lane，
  不以 direct `--resume` 或 `stepPicker` 逻辑覆盖替代（真实 Picker Enter 在 Windows ConPTY
  交接保留 raw mode，避免 `setRawMode EPIPE`）。

## 精确兼容矩阵（Host / Node / Cordis / peer）

声明的 Host 精确并集（不是无界 semver）：

```text
0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1 || 0.3.0-rc.2 || 0.3.0-rc.3 || 0.3.0-rc.4
```

| Host 精确版本 | Host Node engines | Cordis 根 | plugin include/loader/group | timer | `schemastery` | 状态 |
|---|---|---|---|---|---|---|
| `0.2.2-rc.1` | `>=24.9.0` | `4.1.0` | `1.1.0` | `1.2.0` | `3.19.0` | 兼容（已发布 `0.9.2` 历史范围） |
| `0.2.2-rc.2` | `>=24.9.0` | `4.1.0` | `1.1.0` | `1.2.0` | `3.19.0` | 兼容（同上） |
| `0.2.2-rc.3` | `>=24.9.0` | `4.1.0` | `1.1.0` | `1.2.0` | `3.19.0` | 兼容（同上） |
| `0.2.2-rc.4` | `>=24.9.0` | `4.1.0` | `1.1.0` | `1.2.0` | `3.19.0` | 兼容（同上） |
| `0.2.2-rc.5` | `>=24.9.0` | `4.1.0` | `1.1.0` | `1.2.0` | `3.19.0` | 兼容 + 默认开发线（manifest/lock） |
| `0.3.0-rc.1` | `^24.22.3 || >=26.13.1` | `4.2.0` | `1.2.0` | `1.3.0` | `3.20.0` | 兼容（已发布范围） |
| `0.3.0-rc.2` | `^24.22.3 || >=26.13.1` | `4.2.0` | `1.2.0` | `1.3.0` | `3.20.0` | 兼容（已发布范围） |
| `0.3.0-rc.3` | `^24.22.3 || >=26.13.1` | `4.2.1` | `1.2.1` | `1.3.1` | `3.20.1` | 兼容（已发布范围） |
| `0.3.0-rc.4` | `^24.22.3 || >=26.13.1` | `4.2.1` | `1.2.1` | `1.3.1` | `3.20.1` | 兼容（本开发候选新增，未发布） |

- 根 peer `@deepseek-ai/cordis`：`4.1.0 || 4.2.0 || 4.2.1`。
- 15 个 `@deepseek-ai/dsh-*` peer（`dsh-agent`、`dsh-agent-default-model`、`dsh-agent-loop`、
  `dsh-agent-preset`、`dsh-agent-preset-registry`、`dsh-cmdline`、`dsh-commands`、
  `dsh-credentials`、`dsh-llm`、`dsh-session`、`dsh-session-persistence`、`dsh-settings`、
  `dsh-subagent`、`dsh-user-approval`、`dsh-user-questions`）与 `dsh.compatibility.dsh` 同为
  九条精确并集；`dshReleases` 对九条 `compatible`，其余 25 条历史线显式 `incompatible`；
  profile 仅 `tui`。
- 默认开发线依赖：`@deepseek-ai/schemastery 3.19.0`、`commander ^14.0.0 || ^15.0.0`；
  packed unmodified-host 门校验单一 Cordis 副本（`copies=1`）。
- 窗口之外（如 0.2.3 alpha 或未列出的 0.3.0 rc）为 `NOT_ADMITTED`；不得用 `--force` /
  `--legacy-peer-deps` 绕过 peer 解析。

## 验证范围与门槛

按本候选冻结规则，以下验证必须在**最终精确候选 SHA** 上完成，Linux 本地结果不冒充 Windows
CI 通过：

- `npm run typecheck`、`npm run freeze`；
- 默认线全量 `npm test` 与 rc.4 隔离线全量 `npm test`；
- 严格 `npm pack`（`scripts/artifact-smoke.mjs`）与 `scripts/packed-unmodified-host.mjs`
  单 Cordis / unmodified host 门（默认线 + rc.4）；
- 真实 PTY probes：`tui-mock-probe.mjs --busy`、`--picker-enter`（真实 Picker Enter）、
  `--crash`/drop probe 等；
- 完整 **19-leg Linux + Windows ConPTY CI**（Linux 九条 + Windows ConPTY 九条 +
  `rc5-characterization`，保留 CI-PERF 与既有门禁）；Windows 结论只以实际 `test-windows`
  leg 为准；
- 本次 0.9.3-rc.1 RC 准备的精确候选 SHA/tree、pack tarball hash + 文件数、各 leg/run、
  失败日志与已验证范围记录在本次 RC 准备最终报告
  `.dispatch/RELAY-093-RC1-PREP-01-REPORT.md` 与 PR #138；历史 2026-12-22 的 F4–F5
  交付报告 `.dispatch/RELAY-093-F4-F5-REPORT.md` 仅保留为历史证据。本文件不预写尚未产生
  的 CI/哈希结论。

## Windows 验收边界与 OPEN 问题

- **原生 ConPTY CI**：`test-windows` 九条 leg 在 GitHub Windows runner 的原生 ConPTY 上
  运行单元套件、packed-artifact smoke、unmodified-pack 单 Cordis、真实 PTY probes（含
  `--busy` 与 `--picker-enter` 真实 Picker Enter 接回同一 Host）。该 runner 是测试基础
  设施，不构成 Windows Server 支持，也不替代真机 Windows Terminal 验收。
- **Windows Terminal 经 SSH 到远端 Linux Host**：远端走 Linux PTY + SSH relay，Windows
  Terminal 只承担客户端终端能力；不经过本机 ConPTY/隐藏 PowerShell/Host 命名管道。
  **2026-12-23 10:31 CST（scoped Owner PASS）**：Owner 在 Windows Terminal 经 SSH 上对
  冻结 dev `0.9.3` artifact 完成核心 1–6 PASS（**scoped Owner PASS**；小范围；22s 断开、同次
  长任务约 1m28s；Linux 隔离 mock 160/160）；**RC 自身字节（`dsh-ssh-tui-0.9.3-rc.1.tgz`）未真人测试**，
  原生 ConPTY、IME 与真人额外通知项仍为 `NOT_MEASURED`。**历史版本文字**：2026-12-22
  冻结材料曾将该路径真机长任务记为 `NOT_MEASURED`，属于当时时间点，不读作本次 RC 准备
  后的当前结论；清单见 `docs/windows.md` 与本 RC 准备最终报告。
- 支持范围仍是 Windows 10 / Windows 11 桌面版（Windows Terminal 或 conhost）；真机
  Windows 11、特定终端/IME 组合为 `NOT_MEASURED`；Windows Server 系列（含 Server 2025）
  不在本候选支持范围。
- **OPEN（既有问题，不声称已修）**：Windows 首存间歇（rc.4 artifact `17539394800`、rc.2/rc.4
  job `157662228613`、rc.5 job `157674094398`）；Escape timer 120ms 偶发等旧异常保留单独
  失败证据。本候选不声称证实或修复 HMR 根因。

## 非目标与停止线

- 不发布：不创建 tag / GitHub Release / npm 版本，不执行 npm publish / dist-tag add，不改
  `latest`/`next`；不合并 `main`，不切生产/改生产 profile，不触碰旧工作区/冻结件。
- 不内置 Slack/邮件服务、不新增公网入口、不新增自动审批、不新增第二 session writer、不
  使用额外付费/provider fallback；不开发 0.10 外部 API 或 F4/F5 之外未见工单。
- 最终停在 **`STOP_READY_FOR_RC1_RELEASE_OWNER_REVIEW`**；后续发布/合并由 Owner 另行授权。
