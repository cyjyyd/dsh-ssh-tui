# 发版流程（硬性规则）

> **当前许可（2026-12-30，`DUAL-RC2-LICENSE-CLOSEOUT-20261230-01`）**：本候选工作树原创内容许可更新为 MITNC-1.1（MIT + No Capture）。
> `LICENSE` 采用上游 v1.1 正文，仅替换版权行为 `Copyright (c) 2026 cyjyyd`；SHA-256
> `b3f6965611adca5d0259a542200cd12ecae6f49902a32ceea4d4e6ba01d2acdc`。已发布 tag、npm
> 产物与 dist-tag 不改写；已按 MITNC-1.0 发布的副本仍适用其当时附带的许可文本。本条不发布、
> 不改 `latest` / `next`。前一预许可 `0.9.4-rc.2` 候选包 SHA-256 `8cd08d4c…b5a5a` 与旧已发布
> `0.9.4-rc.1` `fbeffef0…dfda5` 保留为历史记录。

> **0.9.4-rc.1 精简候选（2026-12-27，`RELAY-094RC1-LEGACY-SUNSET-CANDIDATE-01`，未发布 prerelease / NOT_PUBLISHED）**：
> 本独立候选基于 PR #143 exact head `998a147d…` 新建 branch 与 Draft PR，**不改 PR #143 与原物理候选 `0.9.4`**；
> package identity 为 `0.9.4-rc.1`（**prerelease 非 Stable**）。**不发布**：不 tag / 不 GitHub Release / 不 npm publish /
> 不改 dist-tag / 不合并 main / 不转 ready / 不切生产；若未来获 Owner 另行批准，只发布到 `next`，`latest` 保持
> `0.9.3`（已发布 Stable，2026-12-26）。本候选保留 `0.3.0-rc.1..5` 与 `0.4.0-rc.1` 全部支持，**退役
> `0.2.2-rc.1..5`**（`dshReleases` 显式 `incompatible`；移出兼容范围/15 个 peer/CI 正向矩阵；0.2.2 用户显式固定
> 已发布 `dsh-ssh-tui@0.9.3`，不承诺维护/安全更新）。registry 不改、不 deprecate；旧 first-save 风险仍 OPEN。

> 本文件是**规则**，不是建议。任何自动化助手、脚本或维护者在发版前都必须先读它。

> **0.9.3 正式候选冻结（2026-12-26，`RELAY-093-STABLE-FREEZE-01`，本地未发布 / NOT_PUBLISHED）**：
> 本单基于 exact RC.2 `4eccccfa73356b821ee59cd7f9e2a3e5342e6eb9` / tree
> `3fbfee7017a4152d06e885c49c40826c81ed3644` 另建独立分支 `release/relay-0.9.3` 与新 Draft PR，
> 只做正式 `0.9.3` 发布身份/文档/断言收口，冻结未发布 `dsh-ssh-tui@0.9.3` 本地候选；不改
> 运行行为、默认值、持久化/兼容/权限、依赖范围或 CI 矩阵。**不发布**：不创建 tag / GitHub
> Release / npm 版本，不执行 `npm publish`、不改 `latest`/`next` dist-tag、不合并 `main`、
> 不切生产、不改 PR #138 / #139 / #140 或旧冻结件；正式发布交 Owner 另行裁决。
> **当前实测（2026-12-26 只读读回）**：npm `latest` = `0.9.2`（已发布 Stable）、`next` =
> `0.9.3-rc.2`（2026-12-24 已发布预发布，GitHub Pre-release release id `496010593` / asset
> `934067801`）；本地 `0.9.3` 尚未发布（registry E404，无 `v0.9.3` tag/Release）。
> 已发布预发布 `0.9.3-rc.2` / `0.9.3-rc.1`（2026-12-23 发布，release id `494046022` / asset
> `925925371`）与历史预发布 `0.9.1-rc.1` / `rc.2` / `rc.3` / `0.9.2-rc.1` 保留，不覆盖、
> 不 unpublish。发版说明见 [release-notes-0.9.3.md](release-notes-0.9.3.md)。
> 十条精确 Host（`0.2.2-rc.1..rc.5` + `0.3.0-rc.1..rc.5`）与 Cordis
> `4.1.0 || 4.2.0 || 4.2.1` 保持，不开放 `0.4.0-alpha.1` / 新 prerelease；LICENSE MITNC-1.0
> 保持。回退边界仍为已发布 `0.9.2`，任何未来发布或回退需 Owner 明确授权，本单不执行。

> **历史准备记录 — 0.9.3-rc.2 定向复核修复候选冻结（2026-12-24，`RELAY-093-RC2-REVIEW-FIX-01`，本地未发布 / NOT_PUBLISHED；该候选后于 2026-12-24 发布为 npm `next` 与 GitHub Pre-release，见顶部 0.9.3 条目）**：
> 本单只在 exact PR #139 基线 `246c211c678fdaf39ff67af538ac111070f12079` 上另建独立分支
> `release/relay-0.9.3-rc2` 与 Draft PR，做两项定向复核修复（foreground promotion 文本误判、
> Host 版本双路径冲突），准备未发布 `0.9.3-rc.2` 本地冻结件。**不发布**：不创建 tag / GitHub
> Release / npm 版本，不执行 `npm publish`、不改 `latest`/`next` dist-tag、不合并 `main`、
> 不切生产、不改 PR #138 或旧冻结件。**当前实测（2026-12-24）**：npm `latest` = `0.9.2`、
> `next` = `0.9.3-rc.1`；本地 `0.9.3-rc.2` 尚未发布（无 registry 条目），不与已发布
> `0.9.3-rc.1` 或旧未发布 `0.9.3-dev.rc5.1` 混用。发版说明见
> [release-notes-0.9.3-rc.2.md](release-notes-0.9.3-rc.2.md)；精确 HEAD/tree/pack/CI 与
> 未测项以本单最终报告和 Draft PR 为准。回滚边界：本候选未改变任何已发布版本、dist-tag、
> production profile；若未来经 Owner 另行批准发布，只可从精确冻结件与独立读回记录执行，
> 撤回/回退锚点仍是已发布 `0.9.2`，且需 Owner 明确授权，本单不执行。

> **0.9.3-rc.1 发布候选准备（2026-12-23，`RELAY-093-RC1-PREP-01`，待发布 / NOT_RELEASE / NOT_PUBLISHED）**：
> Owner 2026-12-23 10:38 CST 批准准备 0.9.3-rc.1 发布件（**不是发布或合并授权**）。本单只做
> 已验收冻结开发候选 `0.9.3` 的唯一版本化收口：tracked package identity / lock 根版本为
> `0.9.3-rc.1`；此前未发布开发候选 `0.9.3` 从未发布。**当前实测（2026-12-23 只读读回）**：npm `latest` = `next` = `0.9.2`；`0.9.3-rc.1` 尚未发布（registry E404）。**历史读回（2026-12-21）**：`latest` = `0.9.2`、`next` = `0.9.2-rc.1`。已发布 Stable 仍为 `0.9.2`（2026-12-21），`0.9.2-rc.1` 等历史预发布与 `0.9.1` / `0.9.0` 历史事实不变。发版说明草稿见 [release-notes-0.9.3.md](release-notes-0.9.3.md)。
>
> **状态**：未打 tag、未创建 GitHub Release、未执行 `npm publish`、未改 dist-tag、未合并 PR、未切生产；等待 Owner 单独决策。**拟用 npm 预发布渠道**：仅 `next`（`latest` 保留 `0.9.2`；正式版才上 `latest`）。
> **剩余门槛与拟发布顺序（只写在案，本准备单不执行；需 Owner 另行授权）**：
> 1. 确认拟发布 commit（新 RC SHA/tree 见 `.dispatch/RELAY-093-RC1-PREP-01-REPORT.md` 与 Draft PR #138）的 exact checkout cwd、`git rev-parse HEAD` 与拟 tag 目标一致；只从该精确 SHA 发布，不从其它分支发布、不 repack。
> 2. annotated tag `v0.9.3-rc.1` 指向该精确 SHA 并普通 push（`git tag -a v0.9.3-rc.1 -m "Relay 0.9.3-rc.1" <精确SHA>`；`git push origin v0.9.3-rc.1`）。
> 3. GitHub **Pre-release**（`--prerelease`，标题 `v0.9.3-rc.1`，notes 用 `docs/release-notes-0.9.3.md`），附件上传本次获批 RC 原始 tarball（批准原件，不 repack）。
> 4. `npm publish <获批的 dsh-ssh-tui-0.9.3-rc.1.tgz> --tag next`（仅 `next`，不动 `latest`；不得把 RC 发布到 `latest`）。
> 5. 读回 `npm view dsh-ssh-tui dist-tags` 应为 `latest` = `0.9.2`、`next` = `0.9.3-rc.1`；下载 registry tarball 与本地 RC 原件逐字节比较并记录哈希；独立字节读回完成前保持 HOLD。
> 6. 回退锚点：`latest` 始终未动；若需撤回 `next`，执行 `npm dist-tag add dsh-ssh-tui@0.9.2 next`（已发布 `0.9.2`）；不删历史预发布；`npm unpublish` 仅在 Owner 另行明确批准后使用（同版本 24 小时内不可重用）。
>
> **验收与验证边界**：2026-12-23 Owner 在 Windows Terminal 经 SSH 到 Linux Host `0.3.0-rc.4` 上对冻结 dev `0.9.3` artifact 完成核心 1–6 PASS（同一长任务约 1m28s、断开 22s、小范围）；Linux 隔离 mock 160/160。**RC bytes（`dsh-ssh-tui-0.9.3-rc.1.tgz`）尚未真人测试**（上述结果属于冻结 dev artifact 字节，不冒充 RC 已测）；原生 ConPTY、IME 与真人额外通知项仍为 `NOT_MEASURED`。既有 Windows 首存间歇继续 `OPEN`（最终 CI 未复现，不宣称根因已修）。本地 typecheck/freeze/test/pack、严格 rc.4 unmodified Host + 单 Cordis 与 exact SHA 的完整 19-leg Linux/Windows ConPTY CI 结果见最终报告与 PR #138；本准备单不预写未完成结论。

> **0.9.3 开发线 F4–F5 候选冻结收口（2026-12-22，`RELAY-093-F4-F5`，历史记录 / 未发布）**：
> 本单只做 F4 可选后台生命周期通知（`/notify events completed failed waiting`，默认全关、显式 opt-in；
> 复用 F1 只读状态模型、同 turn/同状态去重、最小脱敏字段、异步发送且失败只记录可观测、不影响回合/UI/连接；
> 保留旧 question 通知/配置语义与迁移兼容）与 F5 文档/兼容矩阵/候选冻结准备；同时补 system reminder
> followup 抛错回滚的缺失覆盖。**版本身份**：`package.json` / `package-lock.json` 根版本统一为
> `0.9.3`（未发布开发候选；后于 2026-12-23 统一为 `0.9.3-rc.1`，见顶部；**不是**已发布版本，不创建 tag / GitHub Release / npm 版本，不改 dist-tag，
> 不合并 `main`，不切生产）。已发布 Stable 仍为 `0.9.2`；2026-12-21 历史读回 `latest` = `0.9.2`、`next` = `0.9.2-rc.1`（2026-12-23 实测均为 `0.9.2`，见顶部）；`0.9.2` 的历史包/标签/发布记录不改写，旧 Windows 手工候选 tarball 保持历史。精确
> Host/peer/Cordis 兼容矩阵、状态与通知条款、Windows Terminal SSH vs 原生 ConPTY 验收边界见
> [release-notes-0.9.3.md](release-notes-0.9.3.md)、[session-recovery.md](session-recovery.md)、
> [windows.md](windows.md)；真实 Picker Enter probe（`--picker-enter`）保留，不以 direct resume 等价替代。
> 完整验证门槛：local default + rc.4 全量测试、`npm run typecheck`、`npm run freeze`、严格 pack +
> unmodified host 单 Cordis、真实 PTY probe、full 19-leg Linux+Windows ConPTY CI（保留 CI-PERF 与既有门禁）；
> 精确候选 SHA/tree/pack hash+文件数/各 leg run/失败日志/已验证范围/真人 Windows Terminal SSH 长任务
> 验收清单记录在 `.dispatch/RELAY-093-F4-F5-REPORT.md` 与 Draft PR #138。**非发布授权**；最终停
> `READY_FOR_093_OWNER_FREEZE_REVIEW`。既有 Windows 首存间歇（rc.4 artifact `17539394800`、rc.2/rc.4 job
> `157662228613`、rc.5 job `157674094398`）登记 **OPEN**，不声称已修或已证实 HMR 根因；Escape timer
> 等旧异常证据单独保留。

> **0.9.3 开发线 F1–F3 只读会话状态（2026-12-22，`RELAY-093-F1-F2-F3`，未发布 / 未冻结）**：
> 新增纯只读 Host 状态基座（`FRAME_STATUS_QUERY=13` / `FRAME_STATUS_REPLY=14`，协议 v1，
> 增量兼容；不写文件/不清锁/不接管/不唤醒模型）、Picker 独立状态徽标（保留原四种恢复
> 状态/接管确认/排序筛选分页按键，不把历史当在线）与 `/status` 详情段（任务/回合状态、
> 开始时间、耗时、lastActivity/pending/subagents、状态来源/信任层级；旧 Host/缺字段准确
> `unknown`，不伪造百分比）。当时未改 package identity（仍已发布 `0.9.2`），不创建 tag /
> GitHub Release / npm 版本，不改 dist-tag，不合并 `main`，不包含 F4 通知、F5 全量收口或
> 0.10 外部 API；F5 起本开发分支统一为未发布候选身份 `0.9.3`（后于 2026-12-23 统一为 `0.9.3-rc.1`，见顶部，仍未发布）。
> 行为与验证边界见 [session-recovery.md](session-recovery.md)；完整 19-leg CI 由精确候选
> SHA 的 Draft PR #138 run 记录，Windows ConPTY 本地仍为 NOT_MEASURED。

> **0.9.3 开发线 C0 兼容补丁（2026-12-22，未发布 / 未冻结）**：新增第 9 条精确 Host
> `@deepseek-ai/dsh@0.3.0-rc.4`（上游 tag `dsh-v0.3.0-rc.4`，commit
> `22a53e17f6b4c38096bfa655da76c46f2f9887b3`，npm `0.3.0-rc.4`；Host 自身要求 Node
> `^24.22.3 || >=26.13.1`）。其 published peers 与 CLI 依赖保持 Cordis 4.2.1 / plugin
> 1.2.1 / timer 1.3.1 / `schemastery` 3.20.1；该 RC 允许 Bash 省略 `description`，
> 本插件补对应 tool-card/结果语义与结构断言。`package.json`、`package-lock.json` 根 peer、
> `dsh.compatibility.dsh`、`dshReleases` 与 15 个 `@deepseek-ai/dsh-*` peer 扩为**九条
> 精确并集**（原八条 + `0.3.0-rc.4`），默认开发线仍为 `0.2.2-rc.5`；
> `scripts/ci-pin-line.mjs` 新增 rc.4 表项；CI 矩阵为 **Linux 九条 + Windows ConPTY 九条
> + `rc5-characterization` = 19 legs**，packed-artifact smoke 与 unmodified-pack 门覆盖
> rc.4。已发布 `0.9.2` 的八条精确 Host 范围是历史事实，不因本开发分支改写。本补丁不改
> package 版本，不创建 tag / GitHub Release / npm 版本，不改 dist-tag。验证边界见
> [session-recovery.md](session-recovery.md)；完整 19-leg CI 证据由精确 SHA 的 Draft PR
> run 记录。本地严格安装、packed artifact、unmodified-pack 单 Cordis 与 rc.4 恢复探针
> 证据见 [session-recovery.md §6](session-recovery.md#6-0300-rc4-c0-兼容补丁linux-严格安装packed-install-与回归2026-12-22)。

> **0.9.2 稳定版发布（2026-12-21）**：从已发布的 `0.9.2-rc.1` 转正，Stable 来源是
> `release/relay-0.9.2-stable` 的冻结功能树（基线
> `ab32a81ae7aba3296e8f346df8dc1720e7ca7aac`，即已发布 RC 的提交），不是 `main`。包版本
> 改为 `0.9.2`，许可继承 `main` 的 MITNC-1.0（#131/#132：`LICENSE` 逐字节取
> `origin/main:LICENSE`，`package.json` 与 `package-lock.json` 根 `license` 为
> `SEE LICENSE IN LICENSE`，README 双语 License 段同步），产品代码、依赖、兼容窗口与 CI
> 矩阵不变。发版说明见 [release-notes-0.9.2.md](release-notes-0.9.2.md)。
>
> **发布门槛与顺序**：精确稳定 SHA 的完整 CI **17/17**（Linux 8 条 + Windows 8 条 +
> `rc5-characterization`）全绿 → 单次打包且只发布已验的 `dsh-ssh-tui-0.9.2.tgz` 到 npm
> `latest` → annotated tag `v0.9.2` 并推送 → GitHub 正式 Release（非 prerelease）附同一
> tgz → 读回校验。任一红项保留证据并停，不自动 rerun、不发布、不重复 publish；不合并
> PR #129 或新稳定 PR。
>
> **发布后通道（读回）**：`latest` = `0.9.2`，`next` 保留 `0.9.2-rc.1`；已发布预发布
> 历史 `0.9.1-rc.1` / `rc.2` / `rc.3` 与 `0.9.2-rc.1` 保留，不被重打/覆盖。独立
> registry/asset 字节读回结果与工件哈希见交付回执与最终报告；完成前保持 HOLD，不把
> 执行层回单当作独立字节验证。
>
> **历史准备记录（2026-12-20，已发布为预发布历史）**：`0.9.2-rc.1` 于 2026-12-20 发布为
> GitHub Pre-release 与 npm `next`（`latest` 当时保持 `0.9.1`），发版准备说明见
> [release-notes-0.9.2-rc.1.md](release-notes-0.9.2-rc.1.md)。当时记录的回退锚点为
> `npm dist-tag add dsh-ssh-tui@0.9.1 next`，已发布 RC 的 tag/包/Release 与
> `next` 历史保留、不覆盖、不 unpublish。
>
> **验证边界**：本地 typecheck / 测试 / `npm pack` / 隔离 DSH `0.3.0-rc.3` 安装、启动与
> 恢复三态烟测结果见交付回报与任务日志；完整 CI 由精确稳定 SHA 的新 DO NOT MERGE PR
> run 记录。真实 Windows / ConPTY 手工验收仍为**待验证 / NOT_MEASURED**（本轮不重测
> Windows）；Linux/mock 结果不构成 Windows 通过结论。

> **0.9.1 稳定版发布（2026-12-15）**：从已发布的 `0.9.1-rc.3` 转正。包版本改为
> `0.9.1`，产品代码不变（不包含 `0.9.2` 或任何运行时改动）；正式 tag `v0.9.1`（tag
> object `d566d749c4e6b4a5ec68fdc4f56cfb7b7ecb7f3c`，peel 到
> `7133e6164f68f6d01f424321fb870c470b0a20bb`）、GitHub Release（release id
> `483055605`，2026-12-15T10:40:50Z，非 prerelease）与 npm `dsh-ssh-tui@0.9.1`
> （2026-12-15T10:45:36Z）已创建。发布读回：`latest` = `0.9.1`、`next` = `0.9.1`；
> `0.9.1-rc.1` / `rc.2` / `rc.3` 的版本与工件保留为历史，不覆盖、不 unpublish。

> **0.9.2 候选身份统一（2026-12-18，历史准备记录；未发布）**：Owner 批准修复并准备新的
> Relay 0.9.2 候选；当时 tracked package identity 由 `0.9.1-rc.3` 统一为 `0.9.2`
> （`package.json` 与 `package-lock.json` 根版本，README/CHANGELOG 同步）。`0.9.2` 是
> 未发布开发候选，从未发布；2026-12-20 起统一为未发布 RC `0.9.2-rc.1`（见顶部）。仍不
> 创建 tag / GitHub Release / npm 版本，不改 dist-tag；发布事务由单独授权的发布单执行。

> **0.9.2 开发线（`dev/relay-0.9.2`，当时未发布 RC `0.9.2-rc.1`；后于 2026-12-20 发布为预发布历史）**：只做会话恢复体验
> 修复，不创建 tag / GitHub Release / npm 版本，不改 dist-tag。`0.9.1` 已于 2026-12-15
> 发布为 Stable（`latest` / `next` 均为 `0.9.1`），`0.9.0` 为上一 Stable，`0.9.1-rc.1` /
> `rc.2` / `rc.3` 为已发布预发布历史；tracked package identity 为未发布 RC
> `0.9.2-rc.1`（见顶部）。行为与 Host 验证边界见
> [session-recovery.md](session-recovery.md)；旧 Windows 手工测试候选 tarball 以历史
> `0.9.2` 标注，仅用于旧验收，不是本 RC，见
> [windows-0.9.2-test-card.md](windows-0.9.2-test-card.md)。

> **0.9.2 rc.3 兼容补丁（2026-12-17，未发布）**：新增精确 Host
> `@deepseek-ai/dsh@0.3.0-rc.3`（上游 tag `dsh-v0.3.0-rc.3`；该 Host 自身要求 Node
> `^24.22.3 || >=26.13.1`）。它仍属 0.3.0 线，但把根依赖补丁位从 rc.2 的 Cordis 4.2.0 /
> plugin 1.2.0 / timer 1.3.0 / `schemastery` 3.20.0 抬到 **4.2.1 / 1.2.1 / 1.3.1 / 3.20.1**
> （取自 rc.3 自己的 published peers，不是猜测）。`package.json` 的
> `dsh.compatibility.dsh`、`dshReleases` 与全部 `@deepseek-ai/dsh-*` peer 精确枚举扩为
> **八条精确并集**
> （`0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1 || 0.3.0-rc.2 || 0.3.0-rc.3`）。
> `scripts/ci-pin-line.mjs` 新增 `0.3.0-rc.3` 表项（roots 与 `schemastery` 均为 rc.3 的精确
> 补丁位）；CI 矩阵扩为 **Linux 八条 + Windows ConPTY 八条 + `rc5-characterization`**，
> packed-artifact smoke 覆盖默认线、`0.3.0-rc.1` / `rc.2` / `rc.3`。声明兼容不等于所有平台
> 已实测：本地 Linux 安装/启动与恢复记录、以及尚未验证的 Windows ConPTY 项见
> [session-recovery.md](session-recovery.md)。不创建 tag / GitHub Release / npm 版本，不改
> dist-tag；该补丁当时的 tracked package identity 为 `0.9.1-rc.3`（后于 2026-12-18
> 统一为 `0.9.2`、2026-12-20 统一为 `0.9.2-rc.1`）。

> **0.9.2 兼容补丁（2026-12-16，未发布）**：新增精确 Host
> `@deepseek-ai/dsh@0.3.0-rc.2`（上游 tag `dsh-v0.3.0-rc.2`；该 Host 自身要求 Node
> `^24.22.3 || >=26.13.1`，Cordis 4.2 / plugin 1.2 / timer 1.3 / `schemastery` 3.20，
> 单一 family strict graph）。`package.json` 的 `dsh.compatibility.dsh`、`dshReleases` 与全部
> `@deepseek-ai/dsh-*` peer 精确枚举扩为**七条精确并集**
> （`0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1 || 0.3.0-rc.2`）。
> `scripts/ci-pin-line.mjs` 新增 `0.3.0-rc.2` 表项，roots 来自 rc.2 的 published peers（与 rc.1
> 同值，不是猜测）；CI 矩阵扩为 **Linux 七条 + Windows ConPTY 七条 + `rc5-characterization`**，
> packed-artifact smoke 覆盖默认线、`0.3.0-rc.1` 与 `0.3.0-rc.2`。声明兼容不等于所有平台已实测：
> 本地 Linux 安装/启动与恢复三态记录、以及尚未验证的 Windows ConPTY 项见
> [session-recovery.md](session-recovery.md)。不创建 tag / GitHub Release / npm 版本，不改
> dist-tag；该补丁当时的 tracked package identity 为 `0.9.1-rc.3`（后于 2026-12-18
> 统一为 `0.9.2`、2026-12-20 统一为 `0.9.2-rc.1`）。

> **0.9.1-rc.3 已发布（2026-12-13，只上 `next`，候选版）**：Host 窗口收到**六条精确并集**
> （`0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1`），
> **摘除 `0.2.1` 及更早**（`dshReleases` 明确 `incompatible`）。默认开发线改为
> **`0.2.2-rc.5`**（上游 `latest`），因此在下面这些历史段落里凡是「默认腿
> `test (0.2.1-rc.2)`」「四条腿」「`>=0.2.0-rc.1 <0.2.1 || >=0.2.1-rc.2 <0.2.2`」的表述，
> 指的都是**当时**的矩阵，不是当前矩阵。该候选当时的矩阵是 Linux 六条 + Windows ConPTY 六条；
> 未发布 RC `0.9.2-rc.1` 现为 **Linux 八条 + Windows ConPTY 八条 + `rc5-characterization`**，阻塞门
> （首启向导、粘贴探针、发布产物冒烟）照旧，其中冒烟跑 **默认线与 `0.3.0-rc.1` / `0.3.0-rc.2` / `0.3.0-rc.3`**。
> tag `v0.9.1-rc.3`（tag object `c069ed5754789dc9890162f62a713194448ef31e`）peel 到
> `57b682267a64a7b6705df263bf4d87577329d3c8`；GitHub Pre-release 与 npm `next` 于
> 2026-12-13 发布，`latest` 当时保持 `0.9.0`，CI run `49121933227` 13/13 success。
> 发版说明见
> [release-notes-0.9.1-rc.3.md](release-notes-0.9.1-rc.3.md)；随后 `0.9.1` 于 2026-12-15
> 转正为 Stable。

> **0.8.4 稳定版发布（2026-10-24）**：从已观察的 `0.8.4-rc.2` 转正。包版本改为 `0.8.4`，
> 产品代码不变；正式 tag、GitHub Release 与 npm `latest` 在最终四腿 CI 和规范 tarball 验证
> 通过后创建。Stable 来源是 `release/0.8.4`，不是 `main`；W-4 Completion / W-5 Search Screen
> 不进入本线。发布后 `latest` 与 `next` 都指向 `0.8.4`；RC.2 的 tarball 哈希和测试收据只作为
> 历史，不作为稳定 tarball 的哈希。

> **0.8.4-rc.1 已发布（2026-10-17，只上 `next`，候选版）**：版本提交 `0e1342a` → CI 四条腿全 success
> （run [39046019169](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/39046019169)，`head_branch: main`）。
> 默认腿（`test (0.2.1-rc.2)`）与 `test-windows` 上的**三道阻塞门全部实际执行并 success**：首启向导（含粘贴
> API key）、**粘贴探针**（Composer / Screen / picker / 跨 read 切开的结束标记）、发布产物冒烟（tarball 上再跑
> 向导 + 工作区 + 粘贴）。tag `v0.8.4-rc.1` 所指就是该提交；GitHub Release
> <https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.8.4-rc.1>（**prerelease**）→
> `npm publish --tag next`（回 `+ dsh-ssh-tui@0.8.4-rc.1`，约 40 秒后 packument 出现）。
> 实收：**shasum `df4a47365b4a6280788b5ceb6b0b68ede0e8638a`**、
> integrity `sha512-UrLdLrMTuk6j0…GRUvWcarGEalw==`、**250 个文件 / tarball 1 535 994 B / 解包 4 469 527 B**；
> dist-tags：**`latest` = `0.8.3`、`next` = `0.8.4-rc.1`**。
> 发布后从 registry 重新下载：sha1 与上传值逐字节相同，包内 `lib/tui.js` 与本地构建树 `diff` 无差异，
> `docs/release-notes-0.8.4-rc.1.md` 在包内且与仓库一致；并**在这份 registry tarball 上**重建 home 跑了
> 首启向导（含粘贴）与粘贴探针，双双通过。
> 发版说明：[`release-notes-0.8.4-rc.1.md`](release-notes-0.8.4-rc.1.md)。

> **0.8.3 已发布（2026-10-13，`latest` + `next`，紧急修复）**：版本提交与 tag 所指 `8483538` → CI 五条腿
> 全 success（run [38403856392](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/38403856392)，
> `head_branch: main`；**推 tag 不触发新的一轮，这条是核对 tag 所指 SHA 得来的**）→ GitHub Release
> <https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.8.3>（非 prerelease）→
> `npm publish --tag latest`（回 `+ dsh-ssh-tui@0.8.3`，约 3 分钟后 packument 出现）→
> `npm dist-tag add dsh-ssh-tui@0.8.3 next`。实收：**shasum `616541ff7cb5826d8a4f30478b3bc98b0924f8ee`**、
> integrity `sha512-GB/0cJ6WMvmiq…8wYNvCKFGUcyQ==`、**246 个文件 / tarball 1.5 MB / 解包 4.4 MB**。
> 发布后从 registry 重新下载 tarball：sha1 与上传值**逐字节相同**，包内
> `lib/tui.js` 与本地构建树 `diff` **无差异**（即 CI 测的那份就是这个包），`docs/release-notes-0.8.3.md` 在包内。
> dist-tags：**`latest` = `0.8.3`，`next` = `0.8.3`**。
> 发版说明：[`release-notes-0.8.3.md`](release-notes-0.8.3.md)。本版修的是 0.8.2 把首启向导改成 Screen 时
> 引入的三个缺陷（粘贴进不了字段、走完向导不退回工作区、一次 read 只当一键），全部落在首次安装 / `/setup`。

> **0.8.2 已发布（2026-10-05，`latest` + `next`）**：版本提交与 tag 所指 `584fb8c` → CI 五条腿
> 全 success（run [38250232526](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/38250232526)，
> `head_branch: main`；**推 tag 不触发新的一轮，这条是核对 tag 所指 SHA 得来的**）→ GitHub Release
> <https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.8.2>（非 prerelease）→
> `npm publish --tag latest`（回 `+ dsh-ssh-tui@0.8.2`，约 40 秒后 packument 出现）→
> `npm dist-tag add dsh-ssh-tui@0.8.2 next`。实收：**shasum `8395fd4a83da02bdbc5f0004e431940fd3fd2d7f`**、
> integrity `sha512-3h4tTngj75o5H…36SLTj3vRhE9w==`、**245 个文件 / tarball 1.5 MB / 解包 4.4 MB**。
> 发布后从 registry 取回 tarball，sha1 与上传值**逐字节相同**；再取回 `0.8.2-rc.1` 的 tarball 对比，
> **`lib/` 整目录 `diff -r` 无差异**（转正只改版本号与发版材料；README / 文档另因软品牌更新）。
> dist-tags：**`latest` = `0.8.2`，`next` = `0.8.2`**。
> 发版说明：[`release-notes-0.8.2.md`](release-notes-0.8.2.md)；候选版记录保留在下一段。

> **0.8.2-rc.1 已发布（2026-10-04，只上 `next`）**：候选树 `7c0f3b2` → tag `v0.8.2-rc.1` →
> CI 五条腿全 success（run [37180154532](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/37180154532)，
> `head_sha` = tag 所指 SHA；**推 tag 不触发新的一轮**，这是核对来的那条）→ GitHub Release
> <https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.8.2-rc.1>（prerelease）→
> `npm publish --tag next`：立即回 `+ dsh-ssh-tui@0.8.2-rc.1`，约 90 秒后 packument 出现该版本；
> **shasum `8ea5e24111d29718e6b6b71ef65963e9bb5a403e`**、integrity `sha512-7VT5BXeyZ…`、
> **243 个文件 / tarball 1.4 MB / 解包 4.2 MB**。发布后从 registry 重新下载 tarball，sha1 与上面**逐字节
> 相同**。dist-tags：`next` = `0.8.2-rc.1`，**`latest` 保持 `0.8.1`**（候选版不动 `latest`）。
> 发版说明：[`release-notes-0.8.2-rc.1.md`](release-notes-0.8.2-rc.1.md)。
> 本版头等事：**全新安装第一次就会出现配置向导**；此外 resume 不再黑屏、思考卡片不再发白、
> 链路芯片不再把绘制节奏当延迟。

> **上一候选版前的状态（2026-10-03，留档）**：发版候选 `c2fe073` 自检：全量套件（Linux）1376 项
> **1372 通过 / 0 失败 / 4 跳过**、（Windows 实机）1376 项 **1365 通过 / 0 失败 / 11 跳过**；
> `tsc --noEmit` 干净；`npm run freeze` 八条不变量全绿、七条退役路径 **0 命中**；`npm run bench`
> 五个动作 **0 次整屏清屏**。逐条证据见 [`checkpoints.md`](checkpoints.md) 末两节与
> [`decisions/b2-architecture-decisions.md`](decisions/b2-architecture-decisions.md) §20。
> **发布前的两件人工事都已闭合**：fresh-home 首启有探针（`tui-setup-probe.mjs` +
> `probe-onboarding.mjs`，见下「发布前人工门槛」第二节），Windows / ConPTY 实机人工验收已完成
> （2026-10-03，12 PASS · 2 SKIP · 0 FAIL，两目人眼项确认通过；`SKIP` 是覆盖边界、不算通过）。

> **0.8.1 已发布（2026-09-30，`latest` + `next`）**：版本提交 `5edb033` → 推 `main` → tag `v0.8.1` →
> CI 五条腿全 success（`test (0.2.0-rc.2)` / `0.2.0-rc.1` / `0.1.7-rc.2` / `0.1.7-rc.1` / `test-windows`）→
> GitHub Release <https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.8.1> → `npm publish --tag latest`
> （registry 回 **202 Accepted**，约 4 分钟后 packument 出现 0.8.1；shasum `1c03d62d…`、205 个文件）→
> `npm dist-tag add dsh-ssh-tui@0.8.1 next`。发版说明：[`release-notes-0.8.1.md`](release-notes-0.8.1.md)。
> 本版头等事：**没有终端时插件保持惰性**（0.8.0 会抛错，桌面版会把它读成"插件失败"并把 GUI 带崩）。
> 用户在本机 Windows 实机测过这一版后才要求发布。

> **0.8.0 已发布（2026-09-29，只上 `next`）**：tag `v0.8.0` → CI 全绿 → GitHub Release
> <https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.8.0> → npm `next` = `0.8.0`。
> **`latest` 仍是 0.7.4，按用户要求等 2026-10-01 再提升**（已完成，见下一节）。
> 发版说明：[`release-notes-0.8.0.md`](release-notes-0.8.0.md)；更早一版的草稿留在
> [`release-notes-0.7.4.md`](release-notes-0.7.4.md)。

## 已完成：0.8.0 提升为 `latest`（2026-09-29，提前于原定的 10-01）

原因：**桌面版 Harness 发布**，其基线是 0.2.0-rc 线，而 0.7.4 的声明窗口不含 0.2.x —— 桌面版用户装不上它。

```sh
npm dist-tag add dsh-ssh-tui@0.8.0 latest    # 实测生效：latest=0.8.0、next=0.8.0
```

> **上游随后又发了 `0.2.0-rc.2`，并把 `latest` 与 `next` 都指向它。** 该版本已按完整流程验过并进声明表与
> CI（现在是**默认腿**：提交的 manifest 与锁、`test-windows` 都装它）；`0.2.0-rc.1` 仍保留兼容表态与腿。
> 当前窗口 `>=0.1.7-rc.1 <0.1.8 || >=0.2.0-rc.1 <0.2.1` 已覆盖这两个 rc，**不含 0.1.5**。上游再发
> `0.2.0` 正式版时按同样流程跑一遍再决定是否加 comparator。

## 三条规则

1. **只有用户明确要求发版时才发版。**
   用户的指令里**没有**"发版 / 发布 / release / 发 npm / 打 tag"这类字样时，
   **不得**执行任何发版动作：不改版本号、不打 tag、不推 Release、不动 npm。
   修完 bug、跑完验收、推送到 GitHub 分支——到此为止，然后等指令。

2. **顺序固定：先 GitHub，后 npm。**
   发版请求先落到 GitHub：版本号提交 → 推送**发版来源分支** → 打 `vX.Y.Z` tag → 推 tag →
   GitHub Release。`0.8.4` 线的来源是 `release/0.8.4`，不是 `main`；`main` 上的 W-4 / W-5
   不进入本线，也不得为了凑一个 tag 而混入。tag 必须指向该来源分支上经过测试的**精确候选 SHA**。
   **候选版（`-rc.N`）只上 `next`**：`npm publish --tag next`（`latest` 留给正式版；把 rc 提成
   `latest` 会让所有默认安装的用户拿到候选）。正式版才 `npm publish --tag latest`，并按需
   `npm dist-tag add dsh-ssh-tui@X.Y.Z next`。

3. **CI 全部腿全绿，才允许碰 npm。**
   当前四条腿（0.8.4 起）：`test (0.2.1-rc.2)`、`test (0.2.0-rc.2)`、`test (0.2.0-rc.1)`、
   `test-windows` —— **全部 success** 才 `npm publish`。（`0.1.7-rc.2` / `0.1.7-rc.1` 两条腿在
   0.8.4-rc.1 随该线一起摘除；更早的 0.1.5 两条腿在 0.8.0 摘除。）
   其中**默认腿（`0.2.1-rc.2`）与 `test-windows`** 另外跑三条发布前阻塞门（0.8.4 起）：
   - **首次安装向导**（`probe-home.mjs --probe --unconfigured --script tui-setup-probe.mjs`）：真实
     PTY / ConPTY 上的 fresh home → 向导 → **粘贴 API key** → 保存 → 自动交回工作区 → 重启不再是首启；
   - **粘贴探针**（`probe-home.mjs --probe --script tui-paste-probe.mjs`）：工作区那一半——单行粘贴进
     Composer、多行粘贴只插入不提交、Screen / picker 后面的粘贴不漏也不落进 Composer、粘贴里的
     `\x1bq` 保持字面；0.8.2 的事故正是"粘贴进不了字段"，而当时的探针只会**打字**；
   - **发布产物冒烟**（`scripts/artifact-smoke.mjs`）：`npm pack` → 检查包内清单 → 用 **tarball**（不是
     `link:`）装进仓库之外的临时 home → 证明解析到 profile 而不是 checkout → 在该产物上跑向导、工作区
     与粘贴探针。
   **这三门红了就不是"CI 绿"**：安装失败必须按 `classifyInstallFailure` 分类后报告，不得用 workaround
   把本插件的包改绿（宿主 / pnpm / 环境的失败尤其如此）。
   CI 红着就把包发出去，等于把一个未验证的版本交给所有 `@next` / `@latest` 用户。
   **tag 不触发 CI**：workflow 监听 `main` 与 `release/0.8.4` 的 push，以及 PR
   （`.github/workflows/ci.yml` 的 `on:`），所以打 tag 前后要做的是**核对 tag 所指的那个 SHA
   的已有 run 是否 success**（对应来源分支的推送已经跑过同一个 SHA），而不是指望推 tag 自己
   长出一轮。查法：
   `curl -s "https://api.github.com/repos/cyjyyd/dsh-ssh-tui/actions/runs?head_sha=$(git rev-parse vX.Y.Z)"`。

## 允许 / 不允许

| 动作 | 未要求发版时 | 已要求发版时 |
|---|---|---|
| 改 `package.json` 版本号 | ✗ | ✓ |
| 推发版来源分支（`0.8.4` 为 `release/0.8.4`） | ✓ | ✓ |
| 打 `vX.Y.Z` tag | ✗ | ✓（CI 绿之前只是 tag，不发 npm） |
| 建 GitHub Release | ✗ | ✓ |
| `npm publish` / 改 dist-tag | ✗ | 仅 CI 全绿后 |

## 事故记录：0.7.0-rc.2 的 npm 误发（2026-09-16）

B-1 回归修复完成后，助手在用户给出"先不急着发 npm"的指示**之前**已经执行了
`npm publish --tag next`（0.7.0-rc.2），并把 tag 推到了 GitHub。用户随后明确要求：
**先只提交 GitHub，C 批尚未验收，不要动 npm。**

处置：
- `npm dist-tag add dsh-ssh-tui@0.7.0-rc.1 next` —— `next` 已回退到 rc.1，
  用户不会通过任何 tag 拿到 rc.2（注册表实测 `{ latest: '0.6.4', next: '0.7.0-rc.1' }`）；
- `0.7.0-rc.2` 的 tarball 仍存在于 npm（无 tag 指向），是否 `npm unpublish` 由用户决定
  （注意：unpublish 后该版本号 24 小时内不可重用）；
- GitHub 侧保留提交与 tag（用户明确允许"只提交 github"）。

教训：把"发版"当成**需要显式授权的动作**，而不是"交付完成的自然收尾"。

## 上游发新版本了怎么办（兼容矩阵）

宿主的发行节奏比本插件快：0.1.5 的 rc 线一周内走过 rc.1 → rc.2 → rc.3，同时 0.1.6、0.1.7 的
alpha 也在发。**声明兼容是一个承诺，不是一个猜测**，所以规则是：

- 唯一的真相在 `package.json` → `dsh.compatibility`：`dsh` 是 semver 范围，`dshReleases` 是逐版本的
  明确表态（`compatible` / `incompatible` / `unknown`）。`tests/bundle-patch.test.mjs` 会校验两者一致：
  标了 `compatible` 的版本必须落在范围里，范围内的每个 `@deepseek-ai/dsh-*` peer 必须与它同值。
- **跑过了才准标 `compatible`**：`npm install`（切到该版本）→ `npx tsc --noEmit` → `node --test` →
  `probe-home --probe`、`probe-home --probe --script tui-drop-probe.mjs`、`tui-mock-probe --busy`。
  只做了类型层面的判断、或者只看了上游 changelog 的，写 `unknown`。
- **根部的 `@deepseek-ai` 规格必须跟着族的钉版走。** rc.3 把 cordis、四个 cordis 插件、schemastery
  从 caret 改成了精确钉版，而这些我们也在根部声明（或被 cordis 作为 optional peer 拉进来）。根上写
  `^4.0.1` 会解析到比钉版更高的版本，npm 就再也满足不了族里的精确 peer，安装直接 ERESOLVE——
  **2026-09-22 15:36–15:37 上游同时发了 cordis 4.0.3/4.0.4、loader 1.0.4/1.0.5、schemastery 3.18.3/
  3.18.4，几分钟后四条 CI 腿全部倒在 `npm install` 上**（在那之前 25 分钟还是绿的）。第一轮修完
  cordis/loader/schemastery 之后，当时最老的 0.1.2-rc.1 腿又因为 **cordis-plugin-include 被 npm 拿到 1.0.9**
  而挂——1.0.9 的 peer 是 `cordis ~4.0.4`，与钉住的 4.0.2 天然冲突（rc.3 族里它是被精确钉成 1.0.7 的，
  老族里没人钉）。那条腿已随 0.1.2 支持一起摘除，教训留在根部的钉版上：默认线跟着当前要验的那一代
  走（`0.1.7-rc.1` → 2026-10-03 `0.2.0-rc.2` → 2026-10-17 **`0.2.1-rc.2`**），族的 root pins 因此也
  随线移动：今天这条线是 `cordis 4.0.5`、
  `cordis-plugin-{include 1.0.10, loader 1.0.6, hmr 1.0.17, timer 1.1.6}`、
  `cordis-plugin-group 1.0.5`（launcher 组装用，不是我们 import 的）、`schemastery 3.18.2 || ~3.18.4`；
  0.2.0 的两条腿仍是 `4.0.4` / `1.0.9` / `1.0.5` / `1.0.4`。逐线的表在 `scripts/ci-pin-line.mjs` 的 `LINES`。
  （0.1.5 的两条腿曾由 `scripts/ci-pin-line.mjs` 改写成那一族的 `4.0.2` / `1.0.7` / `1.0.3` / `1.1.4`；
  该线已摘除，改写表里不再有它们的条目。）
  `peerDependencies` 里保持区间（消费者那边由宿主提供）。`tests/bundle-patch.test.mjs` 钉住树上实际装到
  的那条线，`tests/ci-pin-line.test.mjs` 钉住改写表；要动它们就跟族一起动。
- **范围不要提前放宽。** 只有在真跑绿之后才把新版本纳入范围与 CI 腿；没跑过的版本宁可让
  `dsh` 拒绝加载（明确的"还不支持"），也不要静默地放进来。未验证就声明兼容，等于把
  "反正没测过"翻译成"用户装得上但没人知道会怎样"。
- **prerelease 的 semver 规则要记住**：`0.1.6-alpha.2` 字面上小于 `0.1.6`，但它**不**满足
  我们的范围——node-semver 只在某个 comparator 带有**同一** `[major, minor, patch]` 的 prerelease 时
  才放行 prerelease。所以 `>=0.1.5-alpha.1 <0.1.6` 既排除 `0.1.6-alpha.x`，也排除 `0.1.7-alpha.x`；
  这条已被 `tests/bundle-patch.test.mjs` 钉住，别靠感觉改。
- **CI 腿的取舍**：`matrix.dsh` 里每个"能启动宿主"的版本都跑全套单元测试 + 真 PTY 探针。当前四条
  （`0.2.1-rc.2` / `0.2.0-rc.2` / `0.2.0-rc.1`）+ `test-windows`：默认腿跟着
  `package.json` 的 pin 走（= 当前要重点验的那一版，现在是 **`0.2.1-rc.2`**；这条腿原样安装提交的
  manifest，`test-windows` 也是），其余线由 `scripts/ci-pin-line.mjs` 改写 manifest 后从零安装
  （顺带删锁），改写的正确性由 `tests/ci-pin-line.test.mjs` + `tests/workflow.test.mjs` 的守卫断言守住。
  **0.1.5 的两条腿已随该线摘除**（`--legacy-peer-deps` 安装步骤、复数 `dsh-agent-presets` 的 peer 一并
  删除）：`matrix.dsh` 里不再有 `0.1.5-*`，`dshReleases` 里它们仍留 `incompatible` 表态。
- **摘除一条旧线要成套做**（0.1.2-rc 的先例）：范围里的 comparator、`dshReleases` 表态、CI 腿、
  固定装置（`tests/` 里的合成 facts）、只服务该线的源码分支、文档里的腿列表，一次改完。
  被摘版本在 `dshReleases` 里留 **`incompatible`** 而不是删条目：还在那条线的用户看到的是
  "不兼容，请升级"这种明确结论，比"没有表态"更有用；范围里则不能留任何能匹配它的 comparator。

### 兼容表态（版式留自 2026-10-03 快照 · 表态列已更新到 `0.8.4-rc.1`）

> 版式留自 2026-10-03 的快照（当时 `0.8.1` = `latest` + `next`）。当前发布记录看本文件开头：
> **`latest` = `0.8.4`、`next` = `0.8.4`**（2026-10-24 稳定转正）。下表"我们的表态"
> 一列是**今天**的表态（2026-10-17 随 `0.8.4-rc.1` 更新：新增 `0.2.1-rc.2`，`0.1.7` 改判
> `incompatible` 并摘腿）；"通道版本"一列里的 `0.1.7` 行已是历史，其余仍是当前值。窗口与腿列表以
> 本节的正文为准。

| 通道 | 版本 | 我们的表态 |
|---|---|---|
| `latest` | **`0.2.0-rc.2`** | `compatible`：桌面版基线，仍声明、仍有腿（完整探针） |
| `next` | **`0.2.1-rc.2`** | `compatible`：**默认线**（提交的 manifest、锁与 `test-windows` 腿都装它），跑完整探针 |
| `0.2.0` 线 | `0.2.0-rc.1` | `compatible`：见 [upstream-0.2.0.md](upstream-0.2.0.md)（干净树安装、`tsc` 0 错、真 PTY 探针全过）；CI 里由 `ci-pin-line.mjs` 改写 manifest 后从零安装 |
| `0.1.7` 线 | `0.1.7-rc.1` / `0.1.7-rc.2` | **`incompatible`**（0.8.4-rc.1 摘除）：0.2.1-rc.2 移动了族的 root pins 并改名了 subagent 的 wind-down 调用（签名不变、旧名消失），同时养两条 seam 不划算；`dshReleases` 保留明确表态，两条 CI 腿删除 |
| 旧线 | `0.1.5-alpha.1` … `0.1.5-rc.3` | **`incompatible`**：0.8.0 随用户决定摘除（范围不再有 comparator、CI 两条腿与 legacy-peers 安装步骤删除、复数 `dsh-agent-presets` 的 peer 删除；`dshReleases` 保留明确表态） |
| 已摘 | `0.1.2-rc.1`、`0.1.3-alpha.1`/`alpha.2` | `incompatible`：**支持已取消**（范围不再有 comparator，`dshReleases` 保留明确表态，让还在该线的用户看到"不兼容，请升级"而不是沉默） |
| `alpha` | `0.1.7-alpha.2` | 范围外，不声明 |
| — | `0.1.6-alpha.1`/`alpha.2` | 范围外，不声明（**0.1.6 从未有 rc**；复数 `dsh-agent-presets` 正是停在 0.1.6-alpha.2） |

当前声明窗口：`>=0.2.0-rc.1 <0.2.1 || >=0.2.1-rc.2 <0.2.2`（**不含 0.1.7 与更早**；两个 comparator
是因为 node-semver 只让 prerelease 被**同一 tuple** 的 comparator 接纳）。上游再发 `0.2.0`
正式版时，按同样流程跑一遍（干净树安装 → `tsc` → 全套 → 探针）再决定是否加 comparator。

> **2026-09-28**：上游 `next` 的 **`0.1.7-rc.2`** 已按完整流程验过并声明 `compatible`：干净树安装（族全部 rc.2）、
> `tsc --noEmit` 0 错、套件 988 项 985 通过 / 0 失败 / 3 skip、六个真 PTY 探针（boot / drop / cut / rtt / busy-drop）全过。
> 它不是重钉版：272 个族包里 59 个类型面有变化，其中 14 个落在本插件自己的接缝上（dsh-agent-loop、dsh-llm、
> dsh-session、dsh-subagent、dsh-user-approval、dsh-tools、dsh-agent-default-model、dsh-agent-preset-registry、
> dsh-atomic-write、dsh-sandbox 等，均为新增：新错误码 `ACCOUNT_QUOTA_EXCEEDED_CODE`、`projectToolUpdates`、原生工具声明等）。
> 因此 CI 里 **另开一条 rc.2 腿**（当时默认腿仍是 rc.1；**自 `0.2.0-rc.2` 起它成了默认腿**——提交的
> manifest、锁与 `test-windows` 都装它）；rc.2 那一线唯一装不上的东西是
> `@deepseek-ai/dsh-llm-mock-server`（该线没发这个包），由 `scripts/ci-pin-line.mjs` 把它钉在 rc.1（独立 HTTP mock，无族内 peer）。

**0.1.7 与旧线的三处结构性差异（适配期踩过的）：**

1. **设置接缝**：`settings.get` / `installSection` / `SettingsSectionHooks` / `settings.document` 全部删除。
   表单由 loader entry 自己的 `Config` schema 投影，**只有 `.volatile()` 字段可读可写**，
   命名空间 = profile 里的 entry id。插件因此把自己的三段落成三条 entry（`ssh-tui` 就是插件本体的 row）。
2. **presets 改名**：复数包没有 0.1.7 版本，拆成 `dsh-agent-preset`（组合行）＋ `dsh-agent-preset-registry`（服务）。
   `devDeps` 里要**替换**而不是改版本号（否则 ETARGET）。
3. **终端不再有 roster**：preset 变成会话级、由 surface 组合；终端 profile 由 base 在进程级组合代理。
   `/mode fix` 在 0.1.7 上写的是 `persona` / `tool-ask-user` / `present` 三行，不再是名单那三行。

**还有一个 launcher 门槛**：声明范围没放宽之前，0.1.7 宿主会**直接跳过**我们的 bundle
（`Plugin dsh-ssh-tui@x is incompatible with dsh 0.1.7-rc.1 … grant the exact-version exemption`）。
验证期用 `dsh plugin --profile <p> allow-version dsh-ssh-tui@<v> --dsh-version 0.1.7-rc.1 --accept-risk` 绕过；
对用户来说，这意味着**升级路径依赖这次放宽**，不是可选项。

**结论：0.1.6 目前只有 alpha，没有 rc。** 但 alpha 已经把 0.1.6 会带什么说清楚了，所以"规划兼容"有实事可做：

- rc.3 是一次**纯元数据重钉**（31 个包逐一比对：改动的文件全是 `package.json`，`.d.ts` 与成员级 API
  零变化，没有任何 GitHub Release 或 tag）。唯一对消费者有意义的改动是 cordis / schemastery 从
  caret 变成精确钉版——我们的 devDep `@deepseek-ai/cordis: ^4.0.1` 仍然吃 4.0.2，不会因此多出一份副本。
- **0.1.6-alpha.2 里 `agent/created` 从广播变成串行，返回类型变成 `undefined | Promise<undefined>`。**
  这不是从 changelog 猜的：把本仓库的 `src/tui.ts` 直接对着已发布的 alpha.2 类型树编译，
  得到 `error TS2322: Type 'void' is not assignable to type 'Promise<undefined> | undefined'`。
  **修法已经落在代码里**（`mountTui` 里那个 handler 显式 `return undefined`）——注意"加一对花括号"
  并不够，`void` 依然不可赋值，必须真的返回 `undefined`（这一点是编译验证过的，不是推断）。
  将来 `0.1.6-rc.1` 出现时，这条已经不会再挡编译。
- **要盯的弃用**：alpha.2 给 `dsh-session` 的 `Session.eventAt()` / `snapshotEvents()` / `ownEvents()`
  加了 `@deprecated`（"new calls are prohibited"），而本插件的兼容层 `src/dsh-compat.ts` 正是靠前两个
  做事件回放的。今天不报错，alpha.2 的导出面里也看不到替代 API——等 rc 出来时如果还没有替代品，
  需要向上游问清楚迁移路径，别等到它们被删。

等 `0.1.6-rc.1` 出现时按上面那份清单走即可（切版本 → 跑全套与探针 → 绿了才放宽范围、加 CI 腿、
写 `dshReleases`；红了就修，修不动就记 `incompatible`，用户那边仍然是明确的拒绝而不是误装）。

## 发布前人工门槛（0.8.2 RC 起）

**CI 的 Windows 腿不是 ConPTY 人工通过。** `test-windows` 跑的是脚本化探针（boot、drop、busy-drop、
term、stdio）与单元套件：它能证明生命周期代码在 win32 上不炸，**不能**证明一个人用起来没问题。
下面两栏是自动化覆盖不到的，发布前必须有人做，并在发版说明里写清结论（做了 / 没做 / 部分）：

### 一、Windows / ConPTY 实机（至少 Windows Terminal + conhost）

逐条走，每条记「通过 / 不通过 / 未测」：

> **本轮（2026-10-03）已完成**，用的是单独安装的一份 CLI dsh（`npm i @deepseek-ai/dsh@0.2.0-rc.2` 到
> 独立前缀）。逐项结论、五处探针缺陷与两处 ConPTY 盲区记在 [`checkpoints.md`](checkpoints.md)
> 「Windows 实机轮」一节。汇总：可自动化的部分由 `verify-batch --home <dir>` 一次跑完
> （**12 PASS · 2 SKIP · 0 FAIL**）；**没有自动化、只能人眼的两目（IME 组合、多行中文粘贴）已确认
> 通过**；两处 `SKIP` 是覆盖边界（ConPTY 自己回 `CSI 6n`，慢链路与"静默但没断连"扮演不了——这两个形状
> 在 Linux 腿上真跑），**`SKIP` 不算通过**。下一轮仍按下面的清单走，并把结论追加到同一节。
>
> 剩下的勾选状态保持"未勾"，因为它们是**模板**：每一轮实机验收都从这份清单开始，勾选记在 checkpoints
> 的那一节里，而不是把模板永久勾上。

- [ ] **启动**：`dsh --profile tui` 在 Windows Terminal 里正常进入工作区，字形与颜色正确
- [ ] **IME 组合**：微软拼音输入中文时，**预输入串不得**出现在处理中卡片或计划卡上；
      组合上屏后文本完整、光标位置正确
- [ ] **粘贴**：多行粘贴进 composer（含中文与换行），不被截断、不触发意外提交
- [ ] **鼠标拖选 + 复制**：拖选一段回复 → 复制键 / `/copy` 拿到的是拖选内容；点击卡片可折叠/展开
- [ ] **resize**：拖动窗口改变大小时重画正确，光标行（composer）始终在屏
- [ ] **字形回退**：`conhost` 与 `dumb` 控制台下状态行不出现替换字符（`DSH_TUI_ASCII=1` 也对）
- [ ] **Screen 开/关**：`/status`、`/help` 打开报告屏，`PgUp/PgDn` 翻页不整屏闪，Esc 回工作区
- [ ] **picker**：`/model`、`/view` 菜单能用上下键选、Esc 取消，取消后 composer 还在
- [ ] **流式**：一轮对话流式输出期间画面持续更新、**不逐 tick 整屏重画**（弱链路上尤其明显）
- [ ] **setup**：`/setup` 能打开向导并走完（首启自动出现见第二栏）
- [ ] **SSH detach / reattach**：关闭窗口再重开（ConPTY teardown）→ Host 还活着，重接后正在跑的一轮没丢
- [ ] **ConPTY 断链恢复**：`tui-drop-probe.mjs` 对应的路径在实机上手工验一遍（本机 CI 只跑脚本版）。
      **"终端静默但没断连"这一半自动化覆盖不到**：ConPTY 代答 `CSI 6n`，`tui-cut-probe.mjs` 在本机
      会打印 `SKIP:`（它只验了"应答的终端读作 attached"）。要人眼确认的是：把网络掐掉（不要关窗口，
      让宿主以为窗口还在），再恢复时正在跑的一轮没丢、画面自己回来

背景与已知差异见 [`windows.md`](windows.md)、[`terminals.md`](terminals.md)。
- [ ] **IME 组合**：微软拼音输入中文时，**预输入串不得**出现在处理中卡片或计划卡上；
      组合上屏后文本完整、光标位置正确
- [ ] **粘贴**：多行粘贴进 composer（含中文与换行），不被截断、不触发意外提交
- [ ] **鼠标拖选 + 复制**：拖选一段回复 → 复制键 / `/copy` 拿到的是拖选内容；点击卡片可折叠/展开
- [ ] **resize**：拖动窗口改变大小时重画正确，光标行（composer）始终在屏
- [ ] **字形回退**：`conhost` 与 `dumb` 控制台下状态行不出现替换字符（`DSH_TUI_ASCII=1` 也对）
- [ ] **Screen 开/关**：`/status`、`/help` 打开报告屏，`PgUp/PgDn` 翻页不整屏闪，Esc 回工作区
- [ ] **picker**：`/model`、`/view` 菜单能用上下键选、Esc 取消，取消后 composer 还在
- [ ] **流式**：一轮对话流式输出期间画面持续更新、**不逐 tick 整屏重画**（弱链路上尤其明显）
- [ ] **setup**：`/setup` 能打开向导并走完（首启自动出现见第二栏）
- [ ] **SSH detach / reattach**：关闭窗口再重开（ConPTY teardown）→ Host 还活着，重接后正在跑的一轮没丢
- [ ] **ConPTY 断链恢复**：`tui-drop-probe.mjs` 对应的路径在实机上手工验一遍（本机 CI 只跑脚本版）。
      **"终端静默但没断连"这一半自动化覆盖不到**：ConPTY 代答 `CSI 6n`，`tui-cut-probe.mjs` 在本机
      会打印 `SKIP:`（它只验了"应答的终端读作 attached"）。要人眼确认的是：把网络掐掉（不要关窗口，
      让宿主以为窗口还在），再恢复时正在跑的一轮没丢、画面自己回来

背景与已知差异见 [`windows.md`](windows.md)、[`terminals.md`](terminals.md)。

### 二、fresh-home 首启（没有任何配置的 `DSH_HOME`）

> **0.8.4 起这条已经自动化**：默认腿与 `test-windows` 各跑一次
> `node scripts/probe-home.mjs --probe --unconfigured --script tui-setup-probe.mjs`（跑完自动清理），
> 也就是说下面两条命令做的事已经是 CI 里的阻塞门。人工复核仍然值得做一次，但**它不再是"只有人眼
> 能看"的那一类**——粘贴、保存、保存后自动交回、重启不再首启、resize、Esc 都由探针断言。

```sh
node scripts/probe-home.mjs --keep --unconfigured    # 建一份**未配置**的 home
PROBE_HOME=<上面打印的路径> node scripts/tui-setup-probe.mjs
```

**发布产物**（0.8.4 起，同上两腿各一次）：

```sh
node scripts/artifact-smoke.mjs            # pack → 清单 → tarball 安装 → 两条探针
node scripts/artifact-smoke.mjs --check <tgz>   # 只查某个 tarball 的清单
```

**升级冒烟**（0.8.4 起提供脚本，**版本 bump 之后的强制步骤**）：

```sh
node scripts/upgrade-smoke.mjs --from <上一个已发布版本> --pack
```

它装上一个已发布版本、写好凭据与会话，再把候选装上去，断言 bundle 条目、凭据与会话存储都还在。
**同版本互换不是升级**：脚本在 `from` 与候选版本相同时会明确拒绝（除非 `--allow-same-version`，
那时它把自己标成 *reinstall smoke*）。因此它是**下一个版本 bump 之后的必跑项**，本轮不通过改版本号
来制造条件。

探针断言两件事：向导**自动**出现（不画工作区 composer）、列表步按键只重画正文、字段步打字只重画一行
且**不清屏**、resize 后字段与按键仍在、Esc 交还工作区；随后写入一份凭据再启动，断言**第二次启动不再
出现向导**。若向导没有出现，探针会打印 `SKIP: this home is already configured` —— **那不是通过，是没有覆盖**。

> **为什么这条必须人工确认**：它曾经是一条真实缺陷（0.8.1 及以前）。前端拉起的 Host 永远带
> `--resume=<id>`（连它自己刚铸的 id 也带），而首启判定把 `resume` 当成「这台机器配置过」，于是
> **全新安装永远不会出现向导**、也没有任何提示。修复见 `src/tui.ts` 的 `maybeRunOnboarding`。

### 三、发版说明的写法（0.8.x 软品牌期）

后续 0.8.x 的发版说明**首次**要带一句（只带一次，不要每版重复）：

> `dsh-ssh-tui` is now presented as DSH Relay.
> The npm package name and the install command have not changed.

中文版对应一句：**`dsh-ssh-tui` 现在以 DSH Relay 为产品名展示；npm 包名与安装命令没有变化。**

三条约束：

1. **不要叫 rename**（不是改名，是展示名），也不要用 "formerly known as" / "we renamed" 这类措辞；
2. **不要制造 breaking change 感**：没有迁移动作，没有弃用窗口，没有"请尽快升级"；
3. 安装命令、包名、GitHub 链接**一个字都不改**，发版说明里的安装示例保持原样。

依据：[`decisions/brand-dsh-relay.md`](decisions/brand-dsh-relay.md)（原则 2、4、9）。

同一版还要更新 README 的实测块：`npm run bench:report`（数字来自真跑），
`npm run bench:report -- --check` 用来验证提交的数字与当前树一致（只比字节/行数/清屏数，
毫秒列不参与比较——见脚本头部说明）。

### 四、B2 冻结自检（任何平台，一条命令）

```sh
npm run build && npm run freeze      # 八条不变量 + 七条退役路径，必须 exit 0
npm run bench                        # 五个动作的中位数 + 「无全清」断言
```

数字写进发版说明；`unclassified / unknown destination / live source rows / duplicate primary`
有一项不是 0，就不要发版。

### 五、一条命令跑完验收（`verify-batch`）

```sh
node scripts/verify-batch.mjs                    # typecheck + 全套 + 全部真 PTY 探针
node scripts/verify-batch.mjs --only link --batch RC   # 只跑某一项，迭代用
node scripts/verify-batch.mjs --home <dir>       # 把读 profile 的三步指向这个 DSH_HOME
```

它按顺序跑完 typecheck、全套测试与真 PTY 探针，每步一行结论，最后给一条 `RESULT:`。两种"不是通过"
的收尾必须分清：

- `RESULT: FAIL`（exit 1）：有步骤真的失败，会附带该步最后 25 行输出；
- `RESULT: INCOMPLETE`（exit 2）：有步骤打印了 `SKIP:`（例如机器上没有 node-pty），**这条不是通过、
  也不是失败，是"没测到"**。修好环境重跑，别把 INCOMPLETE 当成 PASS 引用。

**`--home <dir>` 的用途**：`probe` / `drop` / `linemode` 三步默认读**本机真实的 `~/.dsh`**——那才是
读者手里的安装。但一个**没配置过**的 home 开机进的是配置向导（0.8.2 起，这是修好"向导永远不出现"的
结果），向导占着键盘，`/diag` 和 `/status` 都不应答，这三步只能打印 `SKIP:`，整轮收尾 `INCOMPLETE`。
`--home` 把它们指向 `probe-home.mjs` 建好的 home，于是"工作区契约"与"断链重连契约"是**真跑过**而不是
跳过；**不带** `--home` 跑一遍仍然有意义——它测的是本机那份安装。同一台机器上两次都值得跑。

其中 **链路探针（`tui-rtt-probe.mjs`）** 覆盖两种形状，缺一不可：新会话在"先慢后快"的链路上让
chip 追上真实值；以及**带历史的 resume**——回放期间不合成任何帧（B2.4），relay 恰好在这个窗口里接入，
所以这一段既可能被别的写入清成黑屏，也可能让 chip 永远停在 `○○○○ 160ms`。两个断言都做过变异校验：
把进屏序列改回"接入即写"会报 4 秒黑屏，把 RTT 应用关掉会报 chip 停在占位值。

**"从没测到过"是第三种形状，由 `tui-unmeasured-probe.mjs` 覆盖**（管道父进程，两条腿：不回 DSR 读
`未测`、每条必答读真值）。它必须单列，因为**PTY 探针在 ConPTY 上摸不到这个状态**：ConPTY 自己回
`CSI 6n`，探针既看不到请求、也没法扮一个沉默的终端（`tui-cut-probe.mjs` 同理，它在本机只能报
`SKIP:`）。同一份字节流经 ConPTY 还会被改形——一次 boot 加 `/diag`，`ESC[<row>;1H` 在 ConPTY 上是
**3** 个、在管道上是 **95** 个，`ESC[2J` 是 **1** 对 **0**——所以断言"逐行寻址""不许清屏""只重画高亮
那一行"的检查（`tui-setup-probe.mjs` 的 list 步、`tui-probe.mjs --line-mode`）在 ConPTY 上会打印
`SKIP:` 而不是硬判。**`SKIP` 永远不是通过**：`verify-batch` 见到它收尾 `INCOMPLETE`。

## 发版窗口怎么定

选日期看的是热度曲线，不是感觉：GitHub 的 traffic 只留 14 天，发版脉冲 24–48 小时就衰减，
所以「再等几天」换不到信号。采集与读表方式见 [heat-tracking.md](heat-tracking.md)
（`node scripts/heat-report.mjs`，每周一次，数据落在 `$DSH_HOME/heat/`，不进仓库）。
