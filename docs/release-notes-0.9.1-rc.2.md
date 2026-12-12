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

## 最终收口（2026-12-12）— 当前状态与历史冻结状态分离

> 本节是**追加**记录（2026-12-12）。上文 2026-12-10 冻结段与 2026-12-11 后冻结更新段
> **原样保留**；其中的 `ROOT_CAUSE_OPEN`、`INCONCLUSIVE`、`根因未明` 等标记都是
> **当时时间点（2026-12-10 / 2026-12-11）** 的状态，不得读作当前结论。
> 当前状态只以本节 §当前状态摘要 为准；历史 RED 链接、历史 CI 结果与历史分类一条未删、
> 一条未改写。

### 当前状态摘要（2026-12-12）

| 项目 | 历史记录（2026-12-10 / 12-11，保留） | 当前状态（2026-12-12） | 依据 |
| --- | --- | --- | --- |
| `RC_SPOOL_ADMISSION` | `INCONCLUSIVE` / `ROOT_CAUSE_OPEN` | **`ROOT_CAUSE_IDENTIFIED / FIX_INTEGRATED / CI_VERIFIED`** | `bfc20ca` + `8e5ef6b`；CI `48820472348` |
| question-wait `…？\n\n` CI RED | 根因未明（Windows Server 2025） | **读取器一致性缺陷：已定位、已修复；writer 行为未改** | `d0dc75d` |
| B2 首保存（headless stdout 所有权） | — | **`CLOSED / HIGH_CONFIDENCE`（不变）** | `3643d6d`；CI `48740874060` |
| EPERM 清理项 | 门禁已覆盖，持有者未知 | **mitigation verified；`holder` 仍为 `UNKNOWN`（不推测持有者）** | `bad7f78` |
| Windows Server 支持范围 | 不在支持范围 | **不变：仍不在 `0.9.1-rc.2` 支持范围** | §Windows 状态 |
| 候选发布状态 | 冻结时尚未发布 | **仍未发布**：无 tag、无 Release、未 `npm publish`；PR #126 仍 Draft | — |
| 最终 CI | — | **`48820472348` = 16/16 SUCCESS**，head `85f2dc91fec4754963876e4ba306df3d695efe33` | — |

### A1. spool admission：两阶段根因（不得合并为一个问题）

原始 RED（CI `48803604882`，job `test-windows (0.2.2-rc.3)`）签名：
`expected 2 capture(s), got 1`，其中一个 producer `SPOOL_FAILED`、`receipt=absent`、
`elapsed=2014 ms`，结算时无残留锁。两个**独立**机制先后出现：

1. **transition-lock convoy**（修复 `bfc20ca`）：admission 等待循环无条件争抢 transition
   锁，竞争者之间互相拖延，真实持有者的释放被推后。修复为：先无锁观察
   （`inspectAdmissionLock`），仅在 `absent` / `abandoned` 时才进入 transition，并在
   transition 下重新观察。
2. **admission 临界区过长**（修复 `8e5ef6b`）：`enqueue` 在 admission lock 内执行四次带
   fsync 的原子写；慢文件系统上这段临界区接近 `LOCK_WAIT_MS = 2000`，第二个 producer
   等锁超时，被误报为容量拒绝。修复为：payload 先写入私有
   `.staging-<bundleId>-<nonce>`（锁外），锁内只做 `pruneExpired`、去重、权威容量复核与
   一次 `rename` 发布；崩溃遗留的 staging 按目录 mtime 过龄回收；`list()` / `usage()`
   按条目名正则过滤，因此 staging 既不算证据也不占配额。

状态：`RC_SPOOL_ADMISSION = ROOT_CAUSE_IDENTIFIED / FIX_INTEGRATED / CI_VERIFIED`
（CI `48820472348`，head `85f2dc9`；Windows 六条 + Linux 九条 + `rc5-characterization` 全绿）。

**保留的限制**：慢文件系统下"正向准入能力"的测试隔离仍有改进空间。注入延迟经由测试侧的
`.tmp` 打开包装实现，同一包装也会拖慢锁的 owner 记录写入；只对 staging payload 注入延迟的
正向用例已加入 `tests/diagnostics-spool-bounds.test.mjs`（并计数确认延迟只落在 staging 写入
上），但由此**不**宣称所有极端 I/O 环境均已证明可用。

### A2. question-wait marker：读取器一致性缺陷（writer 未变）

- 历史 RED 样本（Windows Server 2025）：
  `…question=部署到哪个环境？\n\n`，即 `waiting=9` 的完整内容后多出一个换行。
- 根因：`readFileSync(path, 'utf8')` 先量文件长度、再读到 EOF；marker 在这两步之间变长时，
  它返回"第 N 代全文 + 第 N+1 代末字节"的拼接。48 MB 文件 + 读中追加实验 **8/8 复现**；
  那个多余换行正是 `waiting=10` 的最后一个字节。
- 另一条独立结论：Windows 在被读者打开期间对被覆盖文件的 `rename` **抛 EPERM**（裸读句柄
  与轮询 `readFileSync` 两条路径均复现），因此 staged-rename 方案不可用。
- 修复（`d0dc75d`）：夹具改为单一"已验证快照"采样——`size` → 定长一次读 → 再 `size`，
  三者必须一致（`read !== before || after !== before` 即丢弃），短读不进入有效样本集合；
  断言未改，非空样本仍必须是整份 marker。

**必须明确**：这是**读取器一致性缺陷**，不是 marker writer 已经实现了原子替换。writer 仍是
单个 `writeFile`，契约仍是"任一时刻文件为空或一份完整 marker"。Windows Server 系列
（含 Server 2025）**仍不属于**本候选的受支持平台范围；CI 通过不扩大兼容声明。

### A3. 其他后冻结修复（测试 / 脚本侧，不改变产品运行逻辑）

| 提交 | 收口内容 | 保留的证据限制 |
| --- | --- | --- |
| `f52b914` | 并发 lister 观测按"发布已结算 + 已观测"退出，取代固定 1500 ms 窗口 | 整个用例共用 20 s deadline，超时显式失败并保留 fixture |
| `df78d7a` | 慢 I/O 用例回到可观测事实（上限不破、只有被接受者留证据、拒绝必有有界分类） | deadline 类判定由持锁用例单独钉住 |
| `4ea5fae` | routing 中"真实 producer 推进"的结算预算 5 s → 60 s | 断言不变，从未结算仍然失败（只是更晚） |
| `bad7f78` | Windows probe-home 删除 `EPERM` 有界重试（10 次 × 300 ms） | 存活判定仍归 verdict；`holder` 仍为 `UNKNOWN` |
| `85f2dc9` | selection move 归属前等待 paint stream quiet（250 ms / 10 s 有界） | 断言不变；ConPTY 侧帧归因不可读，该项由 Linux 侧执行 |

### A4. 历史 launcher 故障（B2）——不变

- B2 产品修复维持 **`CLOSED / HIGH_CONFIDENCE`**（2026-12-11 记录，本节不改写其结论）。
- 历史 CI **没有直接捕获**原始 stdout 错误事件；受控 EPIPE 注入复现与历史现场的直接取证
  **不是一回事**，本节继续不把两者等同。
- EPERM 清理项：**mitigation verified**；`holder = UNKNOWN`；不猜测具体持有者。

### A5. 最终 CI 与发布状态

- CI run `48820472348`（事件 `pull_request`，即 merge ref = `85f2dc9` + `main c14e01a`）：
  结论 **success，16/16** —— Windows 六条（`0.2.1-rc.5`、`0.2.2-rc.1`…`rc.5`）、
  Linux 九条（`0.2.0-rc.1/2`、`0.2.1-rc.2/5`、`0.2.2-rc.1`…`rc.5`）、`rc5-characterization`。
- 发布状态：**未发布**。无 `v0.9.1-rc.2` tag、无 GitHub Release、未执行 `npm publish`、
  dist-tags 未改（`latest` 仍 `0.9.0`，`next` 仍 `0.9.1-rc.1` 读回）。
- PR #126 仍为 **Draft**，未合并；`main` 仍为 `c14e01a`。
- 历史 RED 链接与本候选的原始 CI 结果**原样保留**，未重跑到绿。

