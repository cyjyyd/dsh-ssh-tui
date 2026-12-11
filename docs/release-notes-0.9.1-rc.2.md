# 0.9.1-rc.2 — 发布候选（冻结于 2026-12-10，后续更新见 §后冻结更新）

> **RELEASE CANDIDATE — NOT_RELEASE.** 本文档写于 2026-12-10 候选冻结，是发布准备材料，
> 不是发布回执；冻结时尚未发布。本准备单不创建 tag、不创建 GitHub Release、不执行
> `npm publish`、不修改 dist-tags、不合并 PR。发布事务（tag `v0.9.1-rc.2`、
> GitHub Pre-release、npm `next`）由单独授权的发布单执行；`latest` 保持 `0.9.0`。
> 发布后的实际通道与读回以 registry 与 Release 页为准，发布产物不因发布结果回写。

## 后冻结更新（2026-12-11）

> 本节是**追加**记录。以上 2026-12-10 冻结文本原样保留，包括当时的未合并状态、
> 当时的根因开放状态与当时的未发布状态；下文不追溯改写那些事实。

- **B2 首保存修复已合并**：PR #127 合并提交 `3643d6d6a11427fad3fdc0ffae23da460ab834cd`
  （tree `63b79f5fd3f00429c354eced0fa1d4322ab1a530`，父 `d27337c7` + 修复源 `cd28dc1a`）。
  PR #126 仍为 Draft，未合并。
- **修复内容**：`src/tui.ts` 三处（共 17 行）——
  `detachDisplay()` 在 headless 下不再触碰本地 `stdin/stdout`（并提前返回），
  `write()` 在 headless 下只写入已连接的 DisplayHost、不再回退本地 stdout，
  `releaseHangupSignals` 提前并以 `hangingUp` 守卫。配套 `scripts/tui-probe.mjs`、
  `scripts/tui-setup-probe.mjs`、`tests/setup-screen.test.mjs`。
- **裁决**：B2 产品修复 **CLOSED / HIGH_CONFIDENCE**。受控 EPIPE 注入实验中，旧版 Headless
  Host 的本地 stdout 回退路径会触发 Hangup，并复现首保存后的工作区丢失现象。修复版在相同
  注入条件下正常恢复工作区，且通过真实历史会话验证及远端完整 CI。**历史 CI 未直接捕获原始
  stdout 错误事件，因此不将受控复现等同于历史现场的直接取证。**
- **历史披露不变**：原始 CI 的 stdout 错误事件**没有被直接捕获**，本轮不再要求还原现场，
  也不把该事件写成已被观测确认的因果链。
- **Post-merge CI**：run
  [`48740874060`](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/48740874060)
  attempt 1，head `3643d6d`，**16/16 PASS**（Linux 九条 Host + Windows 六条 ConPTY +
  rc5-characterization；包内 `Packed-artifact smoke (ConPTY)` 与
  `Fresh-home setup wizard (ConPTY)` 均通过）。

### 用户行为与兼容性（Headless 输出所有权）

- 已连接 Relay 时，画面帧由 Relay 接收并写入终端；Relay 负责终端模式的保存与恢复。
- Headless Host **不再**把同一帧再写回自己的本地 stdout。此前那条回退路径正是
  “本地 stdout 已关闭 → EPIPE → hangup → 首保存后工作区消失”的来源。
- **未改变**：显式 `/exit`、`goodbye` 帧、Host 退出码、Session Lock 语义、
  `FRAME_REPLACED` 接管语义。
- `DSH_TUI_DISPLAY=stdio` 管道宿主模式由 relay 侧输出，`Stdio pipe probe`
  在 16/16 中通过（画帧、按键、`CSI 8 t` 重画、干净退出）。
- **待验证边界**：若一个 Headless Host **完全没有** 任何 relay/launcher 接收端，
  其帧将不再落到本地 stdout。当前没有面向用户的证据表明存在这种受支持用法，
  故只登记为待验证边界，不写成已确认的用户影响。

### 远程诊断上传的残余风险（admission / spool）

远程诊断上传的 admission 路径在并发压力下可能以 `SPOOL_FAILED` 失败，导致某次诊断上传被
标记为 blocked。现有证据未显示该路径阻断用户会话、删除本地 spool 证据或暴露凭据。根因尚未
定位，**不声称已修复**。

本候选保持原有 admission 预算、fail-closed 策略及锁回收规则。若后续 CI 再现相关失败签名，
或出现会话启动受阻、锁永久残留、凭据可读等证据，**立即重新评估发布阻断**。

> Owner 已裁定：该项为**本次 RC 的非发布阻断项**。原始症状仍为 `INCONCLUSIVE`
> （历史 CI 中 `SPOOL_FAILED` 同时覆盖 2 s 等待超时与锁内文件系统错误，运行记录无法区分），
> 阶段标记与错误原因保留列入后续 minor 单独处理。

## 来源与身份

- 源码基线：`main` = `c14e01a79d2379a3b7d7163d81877243769012cc`
  （tree `373d590ee1213ca455f07ff43be32c7c4a8d682a`）；该提交是 RC1 cut 提交
  `527cf8921500afdc1bfaa7df87adf29fbb671d3b` 的作者归属更正版本，树与消息不变。
- 本准备分支：`agent/dev091-rc2-win-local-r1`，自 PR #125 HEAD `68d5323` 新建；
  PR #125（D2b 单文件修复）保持原样。
- **发布通道现状（截至 2026-12-10 冻结）**：`0.9.1-rc.1` 已于 2026-12-07 发布
  （GitHub Pre-release id `471935812` + npm `next`）；本候选 `0.9.1-rc.2` 冻结时
  **尚未发布**，发布后替换 `next`，`latest` 保持 `0.9.0`；实际指向以 registry 读回为准。
- 版本变更：`package.json` 与 `package-lock.json` 根版本（含 `packages[""]`）
  `0.9.1-rc.1` → `0.9.1-rc.2`。
- 未改 `src/**` 产品运行逻辑，未改 `.github/workflows/ci.yml`、矩阵、timeout 或 job。
- 兼容窗口保持九条精确 Host 并集不变：
  `0.2.0-rc.1 || 0.2.0-rc.2 || 0.2.1-rc.2 || 0.2.1-rc.5 || 0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5`；
  九条 Host 的 `EVIDENCE_LIMITED` 有限准入不变。

## 变更内容

- **完成列表 Esc 时序（测试侧）**：`P6` / `N6` 的固定 `tick(140)` 改为有界状态等待。
  Esc 释放是 30 ms guard + 60 ms hold 两级链式定时器，固定截止时间在负载下会读到释放前
  状态（main run `47771057234` attempt 1 job `146467374294` 即此签名）。新增延迟调度器
  下的 RED/GREEN 与“事件永不到达”负控；产品侧定时契约未改。
  审计结论：`search-screen` 的六处同类等待不再修改——Screen 消费的 Esc 只经过 30 ms
  单一定时器（本机实测 37 ms；+250 ms 延迟下 293 ms，仍早于同倍延迟的 390 ms 截止线），
  不具备同一失败类别。
- **探针 teardown（脚本侧）**：`scripts/probe-diagnostics.mjs` 新增 `stopOwnedChild`：
  先冻结观测、标记 teardown、kill 一次，再在 5 s 上界内等待退出事件；超时上报
  `timedOut` 而不抛出，调用方的原始断言仍然先说话。退出事件是唯一权威，不按 pid 判断
  （pid 可被回收），持久 resume Host 不在其范围内。`tui-setup-probe.mjs` 三处
  teardown 改为 `await`，凭据恢复与临时 Home 清理因此发生在子进程真正退出之后。
- **发布材料**：新增本文档；`CHANGELOG.md` 新增 `0.9.1-rc.2` 小节；双语 README 的候选
  身份更新为 `0.9.1-rc.2`；`0.9.1-rc.1` 小节与发版说明保留为历史。

## 探针与测试收口（R1 / R2 / R3）

以下**仅**涉及测试与探针（`scripts/**`、`tests/**`）的收口，**不新增用户功能、不修改
`src/**` 产品运行时**，也不改兼容窗口、矩阵、超时、锁身份或精确数量断言。

- **R1 — Esc 时序**：`P6` / `N6` 的固定 `tick(140)` 改为有界状态等待；产品侧
  30 ms guard / 60 ms hold 契约未改。
- **R1 — teardown 等待**：`stopOwnedChild` 观察后 kill 并等待退出事件（5 s 上界），
  三处调用点 `await`，凭据恢复与临时 Home 清理在子进程真正退出之后。
- **R2 — 证据保全合同**：外层只按正向凭证清理；`unsafe` / `declared` / unreadable /
  无凭证一律保留 Home；清理失败按失败门禁处理并保留原始退出码。
- **R2 — EPERM 硬门禁与脱敏诊断**：主 Probe 成功但外层清理失败时写
  `.ci-diagnostics`（目标固定 `<probe-home>`、持有者 `UNKNOWN`、errno / 错误类），
  不推测持有者、不上传凭据夹具。
- **R3 — 生命周期正向登记**：spawn 成功即登记 `owned + unconfirmed`，只有退出事件
  解除；spawn / 绑定 / 初始化 / teardown 异常标记不可证明，空台账不再生成安全凭证；
  覆盖 setup probe 三处子进程。
- **R3 — 严格凭证解析**：schema、字段存在性、类型、状态一致性全部校验；缺失字段、
  `unrecordable` 非空却声明 safe、`unconfirmed` 类型错误均拒绝；迟到退出不能洗掉
  未确认 teardown。

## Windows 状态

- **CI 首次红已保留**：run
  [`47971006753`](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/47971006753) attempt 1,
  job [`147156800892`](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/47971006753/job/147156800892)
  （`test-windows (0.2.2-rc.3)`）在 `artifact-smoke.mjs` 上给出
  `launcher-exited-host-unknown`：配置写入成功、launcher 自发 exit 0、host 在其退出后
  才被观测为 `missing`、当前帧空白。**不做重跑到绿**，该结果原样保留。
- **本地 Windows 11 25H2（26100.9457）打包冒烟未复现该签名**：两次采样均在更早的
  “partial-profile repair boot”处以 `exit 1` 失败（一次 `--keep` 采样措辞为
  “the restarted partial profile exited 1”），因此**没有走到** resumed-save 阶段。
  该本地失败与报告的症状不同类，机制未定，本轮不声称 `NOT_REPRODUCED`，也不声称
  `FIXED`；`ROOT_CAUSE_OPEN` 与历史 `INCONCLUSIVE` 分类不变。
- **未测边界**：Windows Server 系列（含 Server 2025）不在支持范围；真机 Windows 11
  终端/IME 组合、以及“所有桌面 Windows 组合”仍为 `NOT_MEASURED`；ConPTY CI 覆盖
  不等于这些通过。

> **⚠️ Windows Server 不在 `0.9.1-rc.2` 支持范围。**
> Windows Server 系列（含 Server 2025）不在本候选支持范围；历史 Windows Server 2025
> question-wait 双换行 CI RED 仍保留，根因未明，不保证 Server 兼容性。
>
> **Windows Server family (including Server 2025) is outside the supported scope of
> `0.9.1-rc.2`.** The historical Windows Server 2025 question-wait double-newline CI RED
> remains, with root cause unknown; Server compatibility is not guaranteed.

## 来源披露（RC1 遗留）

- **作者归属更正**：RC1 cut 提交的作者邮箱曾映射到无关第三方账号，已改写为
  `DSH <dsh@local>`；`main` 由 `527cf89` 重指到 `c14e01a`，tag `v0.9.1-rc.1` 重建为
  `4a4def4`。PR #124 的 `merge_commit_sha` 仍记录旧 SHA，GitHub 不允许改写；CI run
  `47768962716` 跑的是旧对象（树相同）。旧提交仍可按 SHA 取回。
- **npm `gitHead` 不一致，未修复**：`dsh-ssh-tui@0.9.1-rc.1` 已于 2026-12-07 发布，
  其 `gitHead` 为 `7d8bb62681ad0e798bef36cef9df23d98423aa2b`，与 RC1 源码不同。
  已发布工件不可重写，本候选也不把该问题写成已解决；`0.9.1-rc.2` 自身的发布来源
  （gitHead / 规范 tarball 摘要）在 CUT.P1 回执中重新取证，不复用 rc.1 的数字。

## 已知排除项（不变）

无运行时功能扩展：不含 Relay Core/Ops、Web/Desktop/mobile、历史 Reader/#49/#50/#73、
`/search`、Picker/F2、W6C、archive/restore/delete/reset、AgentTeam 深化；不做旧 Host
退役或默认值变更。任何真实凭据/路由风险即 STOP。不使用付费 Provider、生产 Home、
强制安装或静默测试跳过。

## 保留的历史红与根因

- Windows packed smoke / `launcher-exited-host-unknown`：`ROOT_CAUSE_OPEN`。
- Admission 有界只读调查：`ROOT_CAUSE_OPEN`（2 s 等待超时与锁内文件系统错误在运行
  记录中不可分；本轮不继续扩大调查）。
- EPERM 清理失败：已由 R2 硬门禁与脱敏附件覆盖，但“谁持有目录”仍为 `UNKNOWN`，
  不推测持有者。
- 历史 CI run 与 RED 链接原样保留，不重跑到绿；未测边界保持 `NOT_MEASURED`。

## 验证状态（本准备单）

- 本地：`node --test --test-isolation=none` 覆盖相关文件；`npm run typecheck` 通过。
- 打包：`npm pack` 产出的候选 tarball 版本与文件数记录在验收回执中；本机 Windows 11
  的 packed smoke 结果如上，不作为通过证据。
- 统一 Draft PR 的首次 CI 结果原样保留，不做重跑到绿。
