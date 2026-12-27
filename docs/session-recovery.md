# 会话恢复状态（0.9.2 稳定版线）

本文档说明 0.9.2 线在 Picker 与恢复启动状态中引入的会话恢复分类，并记录 0.9.3 开发线的
F1–F5 收口。恢复分类只改变**恢复体验与提示**：不改变锁协议、idle-exit、Host 生命周期、
诊断格式或 Host 兼容窗口。已发布 `0.9.2` 于 2026-12-21 从 `0.9.2-rc.1` 转正
（`0.9.2-rc.1` 于 2026-12-20 发布为 GitHub Pre-release 与 npm `next`，是已发布预发布
历史；此前 `0.9.2` 开发候选身份从未发布）。当前已发布 Stable 仍是 `0.9.2`（2026-12-21，
`latest` = `0.9.2`，`next` 保留 `0.9.2-rc.1`）；`0.9.1` 是上一 Stable（2026-12-15，
六条精确 Host），`0.9.0` 与 `0.9.1-rc.1` / `rc.2` / `rc.3` 是已发布历史。**本开发分支
（`release/relay-0.9.3-dev`，未发布）的 tracked package identity 为 `0.9.3`**（仅表示
未发布开发候选；不创建 tag / GitHub Release / npm 版本，不改 dist-tag，不合并 `main`）。
旧 Windows 真机手工验收候选 tarball 的 `0.9.2` 标注是历史本地候选，不是本版产物，也
未改名/重打（见 [windows-0.9.2-test-card.md](windows-0.9.2-test-card.md)）；真机
Windows Terminal SSH 长任务结果仍待验证，本轮不重测 Windows。

> **0.9.3 正式候选（2026-12-26，`RELAY-093-STABLE-FREEZE-01`，未发布）**：本隔离分支
> `release/relay-0.9.3` 的 tracked package identity 为 `0.9.3`（基于 exact RC.2 `4eccccf…`，
> 只做发布身份/文档/断言收口；不改 F1–F5 行为、默认值、兼容窗口或依赖）。历史
> `0.9.3-rc.2` 已发布于 2026-12-24（npm `next` 与 GitHub Pre-release），`0.9.3-rc.1` 已发布
> 于 2026-12-23 为历史预发布；本候选 `0.9.3` 尚未发布（registry E404、无 tag/Release），
> 不创建 tag/GitHub Release/npm 版本、不改 dist-tag、不合并 `main`。详见
> [release-notes-0.9.3.md](release-notes-0.9.3.md)；历史 rc.2 / rc.1 准备说明保留。

> **历史准备记录 — `0.9.3-rc.2` 候选（2026-12-24，`RELAY-093-RC2-REVIEW-FIX-01`；该候选已发布于 2026-12-24，npm `next` 与 GitHub Pre-release）**：在 exact
> `246c211` 基线只修复两项复核问题——rc.5 foreground promotion 仅在结果尾部 job id 与
> 同 call 的持久化未结算 `job/registered` 身份一致时按 background 展示，否则保守 generic；
> Host 版本解析保留 checkout/dev 与 packed CLI 路径，但双根冲突/损坏/不可信来源 fail-closed
> 为 `unknown`。既有 F1–F5 状态/通知与九条旧 Host 行为不扩大，历史 rc.1 与 dev.rc5.1 证据
> 不混用。详见 [release-notes-0.9.3-rc.2.md](release-notes-0.9.3-rc.2.md)。

> **0.9.3 开发线 F4–F5 候选冻结收口（2026-12-22，`RELAY-093-F4-F5`，未发布 / 非发布授权）**：
> 新增 F4 可选后台生命周期通知（`/notify events completed failed waiting`，默认全关、显式
> opt-in、F1 只读状态模型、同 turn/同状态去重、最小脱敏载荷、异步且失败只记录可观测、不
> 影响回合/UI/连接）；统一 tracked package identity 为未发布候选 `0.9.3`；`latest`/`next`
> 保持 `0.9.2` / `0.9.2-rc.1` 不变；文档补齐 exact Host/peer/Cordis 矩阵、状态/通知条款
> 与 Windows Terminal SSH vs 原生 ConPTY 验收边界；真实 `--picker-enter` probe 保留。详见
> 文末「0.9.3 F4–F5 通知与候选冻结准备」。

> **0.9.3 开发线 F1–F3 只读会话状态（2026-12-22，`RELAY-093-F1-F2-F3`，未发布）**：
> 在既有四种 Picker 恢复状态之外新增独立的只读 Host 状态基座、Picker 状态徽标与
> `/status` 详情段。当时未改 package identity（仍已发布 `0.9.2`；F5 起统一为未发布候选
> `0.9.3`），不创建 tag / GitHub Release / npm 版本，不改 dist-tag，不合并 `main`，当时
> 不包含 F4 通知、F5 全量收口或 0.10 外部 API。详见文末「0.9.3 F1–F3 只读会话状态」。

## 1. 四种 Picker 状态

| Picker 文案 | 条件 | 选中后的行为 | 恢复状态文案 |
|---|---|---|---|
| **可重新接入 · pid N** | 锁的 Host 身份已核实（POSIX `bootId`+`pidStart` 或旧锁 `--resume=<id>` cmdline；Windows 创建时间/镜像名），显示通道可达，且锁状态表明当前没有仍存活的窗口 | 直接接入同一仍存活的 Host | `正在重新接入仍在运行的 Host（会话 …）…` |
| **已占用 · pid N** | 同一仍存活的 Host，且终端确认仍有窗口接入（`attached` 且探针回答 `attached`） | 先确认接管；确认后接入，不新起 Host | 同上 |
| **仅可回读历史** | 没有仍然存活的 Host：Host 已退出/重启/被更换，锁已过期（死 pid）、身份不符且通道不再应答，或服务从未留下锁 | 从持久化日志回读可用历史，新起一个 Host；不把旧进程误认成可接回 | `正在回读可用历史（仅历史，不接入已重启或已更换的 Host）…` |
| **待确认 · pid N（原因）** | 身份或健康状态未核实：身份无法核对（旧锁无可用 oracle、Windows PowerShell 探针失败、阅读器拿不到受保护信息），或显示健康无法确认（`state=attached` 但探针超时/无回答，或进程活着而通道不响应） | 不猜成可接回，也不自动回读历史/新起活动会话：Enter 先给出确认提示；只有真实可达的通道可由 `y`/Enter 明确确认接入；无应答的 zombie 不提供接入，也不会被新起 Host | 待确认提示（不自动启动） |

"可以接入"与"可以读历史"是两件事：只有身份与健康都核实为同一仍存活的 Host 才走
`attach`；其余历史读取走 `resume`。身份或健康未核实是第三种状态，不会落入前两种的默认
分支。

## 2. 身份与健康判定

- **身份核实**（`session-lock.ts`）：
  - POSIX 新锁：`bootId` + `/proc/<pid>/stat` 的 `pidStart` 同时匹配；
  - POSIX 旧锁：`/proc/<pid>/cmdline` 含 `--resume=<sessionId>`；
  - Windows：创建时间早于写锁时间（允许 5 s 时钟余量），否则只能退到镜像名；
  - 进程不存在 / 明确不符 = 已过期或已被更换，按历史处理；无法读取 oracle = 未核实，
    不擅自删除锁或接入。
- **健康核实**（`session-lock.ts` / `picker.ts`）：
  - 显示通道必须真实应答连接探针；
  - 锁状态为 `attached` 时，Host 经 relay 向终端做往返询问：回答 `attached` 才算已占用，
    回答 `detached` 才降为可重新接入，超时/无回答（旧 Host 不认识询问或事件循环卡住）是
    "无法判断"，显示 **待确认**；
  - 进程活着但通道无应答的 zombie 保留为 **待确认**，不会被当成普通历史行。
- **诊断兼容**：`/diag` 仍输出原有 `live`/`zombie`/`stale`/`free` 判定和
  `pid reused` / `pid unverified` 提示；`collectDiag` 现在填入真实身份判定而不是恒写
  `verified`。`--resume <id>` 的直接路径和 `attachOrSpawn` 的接管守卫保持不变。

## 3. 验收场景（本地）

| 场景 | 期望状态 | 本地覆盖 |
|---|---|---|
| 断线后重连仍在跑的任务 | 可重新接入（或已占用→确认接管）；直接接入同一 Host | `tests/reconnect-e2e.test.mjs`、`tests/reconnect-matrix.test.mjs`、`tests/session-recovery.test.mjs`、`tests/picker.test.mjs`、`tests/picker-screen.test.mjs` |
| Host 重启 / 主动退出 / 从未留下锁 | 仅可回读历史；从日志恢复，不回接旧进程 | `tests/session-recovery.test.mjs`、`tests/session-lock.test.mjs`、`tests/session-list.test.mjs`、`tests/picker.test.mjs`、`tests/picker-screen.test.mjs` |
| 过期锁 / 身份不符 | 死锁或确认不符→仅可回读历史；通道仍在但身份无法核实→待确认 | `tests/session-recovery.test.mjs`、`tests/session-lock.test.mjs`、`tests/session-list.test.mjs`、`tests/picker-screen.test.mjs` |
| 健康状态未核实 / zombie / attached 探针无回答 | 待确认；不自动接入；无通道时不会新起活动会话 | `tests/session-recovery.test.mjs`、`tests/picker.test.mjs`、`tests/picker-screen.test.mjs`、`tests/session-list.test.mjs` |
| Picker 选择回归 | 重新接入/接管/历史读取/筛选/延迟分页/0 新建/Esc 保持兼容 | `tests/picker.test.mjs`、`tests/picker-screen.test.mjs`、`tests/picker-layer.test.mjs` |

## 4. Host 版本覆盖与验证边界

> **0.9.4-rc.1 精简候选说明（2026-12-27，`RELAY-094RC1-LEGACY-SUNSET-CANDIDATE-01`，未发布 prerelease，非 Stable）**：
> 本候选从 PR #143 exact head `998a147` 新独立 branch/Draft PR 产生，保留支持 `0.3.0-rc.1`..`0.3.0-rc.5`
> 与 `0.4.0-rc.1` 六条 Host，并**退役 `0.2.2-rc.1`..`0.2.2-rc.5`**（`dshReleases` 显式 `incompatible`，
> 移出兼容范围、15 个 `@deepseek-ai/dsh-*` peer 与 CI 正向矩阵；5 个退役 RC 只做兼容性负向准入）。
> `0.2.2` 用户继续显式固定已发布 `dsh-ssh-tui@0.9.3`（不承诺维护/安全更新）；registry 不改、不 deprecate。
> 默认开发线由 `0.2.2-rc.5` 改为 `0.3.0-rc.5`（保留的 Cordis peer 为 `4.2.0 || 4.2.1 || 4.3.0`：0.3.0-rc.1/rc.2
> 需要 4.2.0，rc.3/rc.4/rc.5 需要 4.2.1，0.4.0-rc.1 需要 4.3.0；0.2.2 专用的 4.1.0 移出）。旧 0.9.2/0.9.3
> 与历史 characterization 数据/证据保留如下，旧 Windows first-save 风险仍 OPEN；`0.2.2` 退役不是 bug 修复。


声明兼容窗口在 2026-12-17 兼容补丁扩为**八条精确 Host**（新增 `0.3.0-rc.3`，上游 tag
`dsh-v0.3.0-rc.3`；Host 自身要求 Node `^24.22.3 || >=26.13.1`）；2026-12-22 的 `0.9.3`
开发线 C0 补丁在不改 package version、不发布的前提下新增第 9 条 `0.3.0-rc.4`（上游 tag
`dsh-v0.3.0-rc.4`，commit `22a53e17f6b4c38096bfa655da76c46f2f9887b3`；Host 自身要求 Node
`^24.22.3 || >=26.13.1`），窗口扩为**九条精确 Host**；窗口之外仍是 `NOT_ADMITTED`。
`0.3.0-rc.3` 与 `0.3.0-rc.4` 的 Cordis / plugin / timer / `schemastery` 补丁位均为
4.2.1 / 1.2.1 / 1.3.1 / 3.20.1，取自各自 published peers。`0.3.0-rc.4` 还允许 Bash 省略
`description`，本插件补了对应 tool-card/结果语义与结构断言（见 §6 与
`tests/tool-card-bash-description.test.mjs`）。已发布 `0.9.2` 的八条精确 Host 范围是历史
事实，不因本开发分支写成九条。

```text
0.3.0-rc.1 || 0.3.0-rc.2 || 0.3.0-rc.3 || 0.3.0-rc.4 || 0.3.0-rc.5 || 0.4.0-rc.1
```

| Host 精确版本 | Linux（本地实测 / 待验证） | Windows ConPTY（实测 / 待验证） |
|---|---|---|
| `0.2.2-rc.1` | 待验证（本工作区只安装默认线，未在本机跑该线；声明保留） | **待验证 / NOT_MEASURED**（本地无 Windows ConPTY；声明保留，待 CI Windows leg） |
| `0.2.2-rc.2` | 待验证（同上） | **待验证 / NOT_MEASURED** |
| `0.2.2-rc.3` | 待验证（同上） | **待验证 / NOT_MEASURED** |
| `0.2.2-rc.4` | 待验证（同上） | **待验证 / NOT_MEASURED** |
| `0.2.2-rc.5` | **已实测**（默认开发线：构建、类型检查、恢复相关测试、全量回归除下述环境路径项外通过） | **待验证 / NOT_MEASURED** |
| `0.3.0-rc.1` | 待验证（本工作区未安装该线） | **待验证 / NOT_MEASURED** |
| `0.3.0-rc.2` | **已实测**（2026-12-16，Linux：`dsh@0.3.0-rc.2` + Node v24.24.0 安装当时开发候选 0.9.2 tarball，PTY 驱动 Picker 三态见 §5） | **待验证 / NOT_MEASURED** |
| `0.3.0-rc.3` | **已实测**（2026-12-17，Linux：`dsh@0.3.0-rc.3` + Node v24.24.0 安装当时开发候选 0.9.2 tarball，PTY 验证卡片折叠与恢复三态见 §5） | **待验证 / NOT_MEASURED** |
| `0.3.0-rc.4` | **已实测**（2026-12-22，Linux：rc.4 strict install 单一 Cordis、packed artifact smoke、unmodified-pack 与 drop probe 均通过，见 §6） | **待验证 / NOT_MEASURED** |

**精确 Host / Node / Cordis / peer 兼容矩阵（本开发分支 `0.9.3`，未发布）**：

| Host 精确版本 | Host Node engines | Cordis 根 / plugin include+loader+group / timer | `schemastery` | 声明 |
|---|---|---|---|---|
| `0.2.2-rc.1` | `>=24.9.0` | `4.1.0` / `1.1.0` / `1.2.0` | `3.19.0` | 兼容（已发布 `0.9.2` 的八条历史范围） |
| `0.2.2-rc.2` | `>=24.9.0` | `4.1.0` / `1.1.0` / `1.2.0` | `3.19.0` | 兼容（同上） |
| `0.2.2-rc.3` | `>=24.9.0` | `4.1.0` / `1.1.0` / `1.2.0` | `3.19.0` | 兼容（同上） |
| `0.2.2-rc.4` | `>=24.9.0` | `4.1.0` / `1.1.0` / `1.2.0` | `3.19.0` | 兼容（同上） |
| `0.2.2-rc.5` | `>=24.9.0` | `4.1.0` / `1.1.0` / `1.2.0` | `3.19.0` | 兼容 + **默认开发线**（manifest 与 lock 提交此线） |
| `0.3.0-rc.1` | `^24.22.3 || >=26.13.1` | `4.2.0` / `1.2.0` / `1.3.0` | `3.20.0` | 兼容（已发布 `0.9.1`/`0.9.2` 范围） |
| `0.3.0-rc.2` | `^24.22.3 || >=26.13.1` | `4.2.0` / `1.2.0` / `1.3.0` | `3.20.0` | 兼容（已发布 `0.9.2` 范围） |
| `0.3.0-rc.3` | `^24.22.3 || >=26.13.1` | `4.2.1` / `1.2.1` / `1.3.1` | `3.20.1` | 兼容（已发布 `0.9.2` 范围） |
| `0.3.0-rc.4` | `^24.22.3 || >=26.13.1` | `4.2.1` / `1.2.1` / `1.3.1` | `3.20.1` | 兼容（本开发分支新增，未发布） |

插件根依赖：`@deepseek-ai/schemastery 3.20.1`（默认线 `0.3.0-rc.5`）与 `commander ^14.0.0 || ^15.0.0`；
根 peer `@deepseek-ai/cordis` 为 `4.2.0 || 4.2.1 || 4.3.0`。15 个 `@deepseek-ai/dsh-*` peer
（`dsh-agent`、`dsh-agent-default-model`、`dsh-agent-loop`、`dsh-agent-preset`、
`dsh-agent-preset-registry`、`dsh-cmdline`、`dsh-commands`、`dsh-credentials`、`dsh-llm`、
`dsh-session`、`dsh-session-persistence`、`dsh-settings`、`dsh-subagent`、
`dsh-user-approval`、`dsh-user-questions`）与 `dsh.compatibility.dsh` 均为同一九条精确
并集；`dshReleases` 对九条为 `compatible`、其余 25 条历史线显式 `incompatible`；profile
仅 `tui`。Host 线之外（例如 0.3.0 未列出的 alpha/rc）为 `NOT_ADMITTED`，不得用 `--force`
或 `--legacy-peer-deps` 绕过。packed unmodified-host 门校验单一 Cordis 副本
（`copies=1`，version 与 host Cordis 一致）。

**Windows Terminal SSH vs 原生 ConPTY 验收边界**：
- **本机原生 ConPTY**：在 Windows Terminal / PowerShell 直接运行 `dsh --profile tui`，Host
  走隐藏 PowerShell + ConPTY + 命名管道；CI `test-windows` 九条 leg 运行于 GitHub Windows
  runner 的原生 ConPTY（单元套件、packed-artifact smoke、unmodified-pack 单 Cordis、真实
  PTY 探针含 `--busy` / `--picker-enter` / `--picker` 等），该 runner 是测试基础设施，不
  构成 Windows Server 支持。
- **Windows Terminal 经 SSH 到远端**：`ssh host` 后在 Linux Host 上运行 `dsh --profile tui`，
  远端走 Linux PTY + SSH relay，Windows Terminal 只承担客户端终端能力；不经过本机 ConPTY/
  隐藏 PowerShell/Host 命名管道，因此 Linux PTY + CI 原生 ConPTY 都不能替代这条真机长任务
  验收。
- **真机 Windows Terminal SSH 长任务验收清单**（状态 **NOT_MEASURED**，由 Owner 在私人
  Windows 上执行，见最终候选冻结报告）：
  1. Windows 10/11 桌面 + Windows Terminal，`ssh` 到远端 Linux 主机，确认远端 `dsh --version`
     为声明窗口内精确 Host（默认 `0.2.2-rc.5` 或九条之一），安装/解压本次候选 tarball；
  2. 发起长任务（多步 reasoning + 工具 + 子代理），中途改变窗口大小、最小化/还原，确认无
     乱码/错位/卡死，状态行与 `/status` 的任务/回合状态合理；
  3. 配置 `/notify events completed failed waiting` 与测试目标（隔离 home、测试邮箱/命令），
     保持无人接入（关闭窗口但 Host 保留），让长任务完成/失败/进入等待，确认只收到一次对应
     事件、内容无提示词/工具参数/路径/凭据，`/notify` 可见结果；重连后不重发旧事实，新事件
     仍通知；
  4. 中断 SSH（或关闭窗口）后重新 `dsh --profile tui --resume`，走真实 Picker Enter 接回
     同一存活 Host，确认锁 `attached`、转录恢复、`/status` 正常；另测 Host 重启后仅历史与
     身份/健康未核实待确认；
  5. 记录实际终端/Windows 版本、Host 版本、日期、观察结果（PASS/FAIL/待验证），失败附
     最小日志（不要上传密钥/完整 env/未脱敏路径）。
- **既有 OPEN 问题**：Windows 首存间歇（rc.4 artifact `17539394800`、rc.2/rc.4 job
  `157662228613`、rc.5 job `157674094398`）继续登记 **OPEN**，本候选未声称已修或已证实
  HMR 根因；Escape timer 120ms 等其他旧异常保留单独失败证据。

Windows ConPTY 的恢复行为（尤其是 PowerShell 身份探针不可用时的 **待确认** 路径、命名
管道与 ConPTY 拆窗后的重连）**不能用 Linux PTY、mock 或本文件替代实测**；本地结果不构成
Windows 通过结论。CI 声明矩阵在本开发分支为 Linux 九条 + Windows ConPTY 九条 +
`rc5-characterization`（共 19 legs），等推送后由真正的 Windows leg 更新为实测证据；
已发布 `0.9.2` 的历史矩阵为 Linux 八条 + Windows 八条 + characterization（17 legs）。
既有 `EVIDENCE_LIMITED` 边界不变。

## 5. 本地验证记录（本目录，Linux，默认线 `0.2.2-rc.5`）

- 本轮环境敏感性修复：
  - `tests/display-sock.test.mjs` 的深 `DSH_HOME` 实际监听用例改为在临时根内用相对
    75 字节 home 路径测试，保留 `<=107` 字节预算、标签缩短与真实 `listen()` 断言，
    不依赖 `TMPDIR` 极短或位于共享 `/tmp`。
  - `src/doctor.ts` 的 `findScopeCopies` 扫描到 anchor 的安装边界（`node_modules` 所在项目
    目录，或源码树的最近 `package.json` 根）即停止，并忽略不存在的 anchor；新增“祖先无关
    `node_modules` 不算”“文件 anchor”“源码树项目根”回归用例。
  - 修复前用工作区内短 `TMPDIR="$PWD/t"` 复现两处失败：`a deep DSH_HOME can actually be
    listened on`（`sun_path` 预算耗尽）与 `findScopeCopies locates a nested copy and
    deduplicates`（期望 2 得 3）；修复后同一命令全绿。验证命令：
    `TMPDIR="$PWD/t" npm test` 与 `npm run typecheck`。
- 恢复状态覆盖补齐：新增/加强测试覆盖主动退出（释放锁）与从未留下锁的历史行、attached
  探针无回答→待确认且不显示已占用、待确认确认/取消流程，以及三态中英文文案键。
- `npm run build`、`npm run typecheck`、`npm run freeze`：通过。
- 全量 `npm test`（工作区内短 `TMPDIR="$PWD/t"`）：**2158 tests / 2143 pass / 0 fail /
  15 skip**（15 条 skip 为 win32 专属/平台条件用例）。日志见工作区
  `.dispatch/logs/npm-test-final-short-tmpdir.log`。
- 真 PTY 探针（无外部模型付费调用）沿用上一轮记录（本轮未改恢复/显示运行时路径）：
  - `node scripts/tui-mock-probe.mjs --busy`：**OK**（窗口在回合进行中关闭，Host 仍存活并
    持有锁；新窗口接回并显示 reconnect 通知）。
  - `node scripts/probe-home.mjs --probe --script tui-drop-probe.mjs`：**OK**（丢弃窗口后
    恢复转录、输入可达、无光标回复泄漏；杀死 Host 后自动替换并重接）。
- **断链探针的夹具修正（2026-12-18）**：`tui-drop-probe` 原先只打 `/status` 并用其报告里
  的会话 ID 作为窗口 B 的历史证据；但 `/status` 自 B2.1 起是仅显示的 Screen，不会写入
  会话日志。Linux 本地复现显示 A 的日志只有 header/权限/沙箱/`session/end-seed`，窗口 B
  恢复空日志，故这是夹具缺陷而非产品历史回读缺陷。探针现在用本机 loopback mock 在 A
  完成带唯一 `WITNESS-<uuid>` 文本的真实回合，断开前解码
  `sessions/<slug>/<id>/*.zstd` 确认文本落盘，空闲 Host 退出后再次确认日志仍含该文本，
  B 再分别核对同一会话 ID（`/status`）、视口可见该条内容、composer 可继续输入；原
  Host 崩溃替换/重接、无 `[17;1R` 乱码与 `/exit` 断言保留，并单独打印原始流、视口、
  历史文件文本与状态证据。`tui-mock-probe --busy` 仍作为独立 busy 步骤（不与 idle 混在
  一个断言），并新增“第二窗口接回同一存活 Host pid、锁状态 attached”的断言。Linux 本机
  两条探针均为 **OK**；Windows ConPTY 逐 leg 结果见本轮交付回执与 PR CI run。
- 打包冒烟（本目录内，历史本地 Windows 测试候选）：
  - 工作区内 staged `npm pack`（历史本地候选标注 `0.9.2`，当时 tracked package identity
    不变；不是 `0.9.2-rc.1` RC，未改名/重打）：
    `dsh-ssh-tui-0.9.2.tgz`，SHA-256 见 `.dispatch/windows-0.9.2-candidate.sha256` 与交付回执。
  - 未做 npm publish、未打 tag、未创建 GitHub Release、未改 dist-tag、未冻结该历史候选；
    该旧 tarball 留存在 `.freeze/relay-0.9.2-20261219/`，原样未动。
- Windows 真机验收：**待 Owner 在私人 Windows 上实测（NOT_MEASURED）**；安装卡与三种场景
  步骤见 [windows-0.9.2-test-card.md](windows-0.9.2-test-card.md)。Linux/mock 结果不构成
  Windows 通过结论；Windows 上的 PowerShell 身份探针不可用、健康无回答/zombie 与 ConPTY
  命名管道拆窗重连仍明确标为待验证。

### 0.3.0-rc.2 兼容补丁：Linux 实装与 PTY 三态验证（2026-12-16）

- **Host / Node**：`/root/bin/dsh --version` 输出 `0.3.0-rc.2`（即
  `@deepseek-ai/dsh@0.3.0-rc.2`，Node `/opt/node-v24.24.0/bin/node` 为 `v24.24.0`）。
- **产物**：本工作区 `npm pack` 到 `.tmp/rc2-pack/`，tarball 版本按开发目标标为 `0.9.2`，
  tracked `package.json` 的 package identity 仍为 `0.9.1-rc.3` 且打包后恢复干净。
  tarball `dsh-ssh-tui-0.9.2.tgz`（1,783,915 B，309 文件），SHA-256
  `77ee3a6e13315609288b7d0df3916fb2491fe4444ab8e4132311faa932a3f538`。
- **隔离安装**：`DSH_HOME=<workspace>/.tmp/rc2-home`；
  `/root/bin/dsh --profile tui --from-default-profile headless --help` 建 profile 并移除
  headless bundle；`/root/bin/dsh plugin --profile tui add file:<tarball>` 成功，
  `profiles/tui/node_modules/dsh-ssh-tui/package.json` 为 `dsh-ssh-tui@0.9.2`，peer 范围含
  `|| 0.3.0-rc.2`；`--dump-config` 成功。首启真实 PTY boot 进入 workspace（非向导）并
  `/exit` 返回 0。
- **真实 PTY 三态**（node-pty 启动真实 `/root/bin/dsh --profile tui --resume`，xterm-256color，
  带 `SSH_CONNECTION`/`SSH_TTY`；模型请求仅到本机 loopback mock server，不调用外部付费服务）：
  - **a. 同一活 Host 重连**：窗口 A 回合流式进行中收到 SIGHUP 关闭，Host pid 182 仍存活并以
    `paused` 持锁；Picker 行显示 **`可重新接入 · pid 182`**；Enter 后启动状态为
    **`正在重新接入仍在运行的 Host（会话 …）…`**（首帧前擦除），转录重放、锁 pid 仍为 182 且
    回到 `attached`，未新起 Host。窗口显示 `已重连 1 次 · 断开 6s`。
  - **b. 停 Host 后仅历史**：`/exit` 后旧 Host pid 182 死亡、锁已释放；仅打开 Picker 时行显示
    **`仅可回读历史`**，此时没有新 Host/锁被创建；Enter 明确确认后启动状态为
    **`正在回读可用历史（仅历史，不接入已重启或已更换的 Host）…`**，不再出现“正在重新接入”；
    从持久化日志重放转录并由新 Host pid 228 承接，旧 pid 保持死亡、未被接入。
  - **c. 身份不明 → 待确认**：在活 Host（pid 228）通道仍可达时，把其锁的 `bootId`/`pidStart`
    改为不符的旧身份以构造身份未核实（PTY 探针终端不应答 DSR，健康也是未核实）；Picker 行显示
    **`待确认 · pid 228（身份/健康未核实）`**，未猜成可重新接入。第一次 Enter 只弹出
    `⚠ 待确认（身份/健康未核实）：按 y/Enter 接入该 Host（pid 228），其他键取消`，不立即接入也
    不新起 Host；按其他键取消回到待确认行，Picker 取消退出 0。
- **探针结果**：33/33 检查通过；日志 `.tmp/rc2-pack/probe-final.log`、结构化结果
  `.tmp/rc2-pack/recovery-result.json`（均为工作区 `.tmp` 临时证据，不入库）。
- **本轮顺带修复**：实测发现 Picker 的活 Host attach 路径未传 `announce: true`，文档中的
  “正在重新接入…”启动状态没有显示；而历史回读新起 Host 时 `spawnHostAndRelay` 又误打了
  同一条重新接入文案。已在 `src/attach.ts` / `src/index.ts` 区分 fresh spawn（不打印重新接入）
  与活 Host attach（打印并在首帧前擦除），并在 `tests/attach.test.mjs` 固化，重打包重装复测。
- **Windows ConPTY**：以上全部是 Linux PTY 与 loopback mock 结果，**不是 Windows 实测**；
  `0.3.0-rc.2` 的 Windows ConPTY leg 与真机三态仍为 **待验证 / NOT_MEASURED**。

### 0.3.0-rc.3 兼容补丁：Linux 实装、卡片折叠与恢复三态验证（2026-12-17）

- **Host / Node**：`/root/bin/dsh --version` 输出 `0.3.0-rc.3`（即
  `@deepseek-ai/dsh@0.3.0-rc.3`，入口
  `/root/.local-rc3/lib/node_modules/@deepseek-ai/dsh/lib/bin.js`）；Node
  `/opt/node-v24.24.0/bin/node` 为 `v24.24.0`。Host 自身 engines 为
  `^24.22.3 || >=26.13.1`。
- **产物**：本工作区 `npm pack` 到 `.tmp/rc3-pack/`，tarball 版本按开发目标标为 `0.9.2`，
  tracked `package.json` 的 package identity 仍为 `0.9.1-rc.3` 且打包后恢复干净。打包时
  HEAD 为 `6e8bbcc6794a0f0768b89f3855e4f54f45d93d06`；tarball
  `dsh-ssh-tui-0.9.2.tgz`（1,786,635 B，309 文件），SHA-256
  `67d090f87ce4ad02b2bc6ab3477d79c77090bc75cb741cfd309c6412e2c9c32b`。
- **隔离安装**：`DSH_HOME=<workspace>/.tmp/rc3-home`；
  `/root/bin/dsh --profile tui --from-default-profile headless --help` 建 profile 并移除
  headless bundle；`/root/bin/dsh plugin --profile tui add file:<tarball>` 成功（未使用
  `allow-version`、`--force` 或 `--legacy-peer-deps`），
  `profiles/tui/node_modules/dsh-ssh-tui/package.json` 为 `dsh-ssh-tui@0.9.2`，peer 范围含
  `|| 0.3.0-rc.3`；`--dump-config` 成功。首启真实 PTY boot 进入 workspace（非向导）并
  `/exit` 返回 0。CI pin 另在隔离临时树验证：`scripts/ci-pin-line.mjs 0.3.0-rc.3` 后
  `npm install` 解析到 Host `0.3.0-rc.3`、Cordis `4.2.1`、plugin include/loader/group
  `1.2.1`、timer `1.3.1`、`schemastery` `3.20.1`，退出 0。
- **真实 PTY 验证**（node-pty 启动真实 `/root/bin/dsh --profile tui`，xterm-256color，
  带 `SSH_CONNECTION`/`SSH_TTY`；模型请求仅到本机 loopback mock server，不调用外部付费
  服务；普通文本/工具结果均为占位内容）：
  - **a. 卡片默认折叠与展开/折叠**：首回合含 `read` 工具调用（结果行
    `读取 …/README.md · 230 字 · 9 行`）与普通用户/模型消息。提示词卡片
    `提示词注入:上下文 · Enter 展开` 只有一个且默认折叠；展开前原始 PTY 输出从未绘制
    reminder 正文或 `<system-reminder>` 包装；方向键聚焦卡片后 Enter 展开，正文与包装各
    恰好出现一次，卡片不重复；再次 Enter 折叠恢复，正文/包装消失；普通用户/模型/工具
    行在展开与折叠后都保持正常。
  - **b. 同一活 Host 重连**：第二个回合并发流式期间收到 SIGHUP 关窗，Host pid 61 仍存活
    并以 `paused` 持锁；Picker 行显示 **`可重新接入 · pid 61`**；Enter 后启动状态为
    **`正在重新接入仍在运行的 Host（会话 …）…`**，转录与工具行重放，提示词卡片仍折叠且
    不重复，锁 pid 仍为 61 且回到 `attached`，未新起 Host。
  - **c. 停 Host 后仅历史**：`/exit` 后旧 Host pid 61 死亡、锁已释放；仅打开 Picker 时行
    显示 **`仅可回读历史`**，此时没有新 Host/锁被创建；Enter 明确确认后启动状态为
    **`正在回读可用历史（仅历史，不接入已重启或已更换的 Host）…`**，不再出现“正在重新
    接入”；从持久化日志重放转录与工具行，提示词卡片仍折叠；新 Host pid 107 承接，旧 pid
    保持死亡、未被接入。
  - **d. 身份不明 → 待确认**：在活 Host（pid 107）通道仍可达时，把其锁的
    `bootId`/`pidStart` 改为不符的旧身份以构造身份未核实（直接查询显示 `unknown`）；Picker
    行显示 **`待确认 · pid 107（身份/健康未核实）`**，未猜成可重新接入。第一次 Enter 只弹出
    `⚠ 待确认（身份/健康未核实）：按 y/Enter 接入该 Host（pid 107），其他键取消`，不立即
    接入也不新起 Host；其他键取消回到待确认行，Picker 取消退出 0。
- **探针结果**：59/59 检查通过；日志 `.tmp/rc3-pack/probe-final.log`、结构化结果
  `.tmp/rc3-pack/recovery-result.json`（均为工作区 `.tmp` 临时证据，不入库）。
- **Windows ConPTY**：以上全部是 Linux PTY 与 loopback mock 结果，**不是 Windows 实测**；
  `0.3.0-rc.3` 的 Windows ConPTY leg 与真机验证仍为 **待验证 / NOT_MEASURED**。

### 0.3.0-rc.4 C0 兼容补丁：Linux 严格安装、packed install 与回归（2026-12-22）

- **Host / Node / 上游身份**：`@deepseek-ai/dsh@0.3.0-rc.4`（npm dist-tags `latest` =
  `next` = `0.3.0-rc.4`；上游 tag `dsh-v0.3.0-rc.4`，commit
  `22a53e17f6b4c38096bfa655da76c46f2f9887b3`；Host engines
  `^24.22.3 || >=26.13.1`，本地 Node `v24.24.0` 满足）。该 RC 允许 Bash 省略
  `description`；插件 tool-card/结果语义结构断言见
  `tests/tool-card-bash-description.test.mjs`。
- **严格安装（无 `--force` / `--legacy-peer-deps`）**：在工作区 `.probe-tree/rc4-repo`
  复制当前树，`node scripts/ci-pin-line.mjs 0.3.0-rc.4` 删除 lock 后执行
  `npm install --no-audit --no-fund`（隔离 `HOME`/`TMPDIR`/npm cache）。结果 exit 0；
  `@deepseek-ai/dsh 0.3.0-rc.4`、Cordis `4.2.1`、cordis-plugin include/loader/group
  `1.2.1`、timer `1.3.1`、`schemastery 3.20.1`；扫描 `node_modules` 仅 **1 份**
  Cordis（`4.2.1`）。日志 `.dispatch/logs/c0-rc4-strict-install.log`。
- **全量单元测试**（默认线与 rc.4 线分别运行）：默认 `0.2.2-rc.5` 线
  **2184 tests / 2169 pass / 0 fail / 15 skipped**（`npm test`，exit 0；`npm run freeze`
  exit 0；日志 `.dispatch/logs/c0-npm-test-default.log`）；rc.4 线
  **2177 tests / 2162 pass / 0 fail / 15 skipped**（exit 0；`npm run freeze` exit 0；
  日志 `.dispatch/logs/c0-rc4-npm-test-short-tmpdir.log`）。rc.4 首次本地测试曾因
  `TMPDIR` 设在嵌套 `.probe-tree/rc4-repo/.tmp` 使 Unix socket 路径超 107 字节出现 22 条
  环境性 RED（日志 `.dispatch/logs/c0-rc4-npm-test.log`）；改用工作区内短 `TMPDIR=.tmp`
  后 0 失败，产品代码未因此改动。
- **Packed artifact（rc.4 Host）**：`scripts/artifact-smoke.mjs` 在 rc.4 隔离树以
  提交 manifest 打包（`311 files / 1,807,021 B`，LICENSE SHA-256 不变），经
  `dsh plugin add <tarball>` 严格安装到隔离 `DSH_HOME`（无 allow-version / force /
  legacy），通过首存向导、workspace/`/doctor`/`/diag`、partial-profile repair、paste
  等探针，exit 0；日志 `.dispatch/logs/c0-rc4-artifact-smoke.log`。
- **Unmodified pack / 单 Cordis 门（rc.4 Host）**：
  `scripts/packed-unmodified-host.mjs --json` 通过：host `0.3.0-rc.4`、host Cordis
  `4.2.1`、packed peer `4.1.0 || 4.2.0 || 4.2.1`、Cordis copies **1**、problems `[]`；
  日志 `.dispatch/logs/c0-rc4-packed-unmodified-host.log`。
- **真实 PTY 恢复探针（rc.4 Host）**：`scripts/probe-home.mjs --probe --script
  tui-drop-probe.mjs` 通过（witness 落盘/断线/同会话 ID 恢复、`crashRecovered: true`、
  `workspaceBack: true`、exit 0）；日志 `.dispatch/logs/c0-rc4-drop-probe.log`。
- **#137 回归范围**：上述两套全量测试覆盖排障（`/doctor`、`findScopeCopies` 边界）、
  首存（`tui-setup-probe` 经 packed artifact smoke 实跑）、恢复三态
  （`session-recovery` / `session-lock` / `picker*` 测试与 rc.4 真 PTY drop probe）及
  reminder 行为（`system-reminder-card.test.mjs`）；默认线 0 失败，rc.4 线 0 失败。
- **Windows ConPTY**：仍为 **待验证 / NOT_MEASURED**；本轮只在 Linux 与本地隔离环境验证，
  Windows 结论等待精确 SHA 的 CI `test-windows` 各 leg。

### 0.9.3 F1–F3 只读会话状态（2026-12-22，RELAY-093-F1-F2-F3）

- **F1 只读状态基座**：`src/host-status.ts` 提供 typed status model 与只读探测函数
  （`probeSessionStatus` / `probeAttachedHostStatus` / `queryHostStatus`）。顶层严格区分
  `live`（身份 verified 且健康 reachable）、`history`（无活 Host/过期/pid reuse）与
  `pending`（身份或健康未核实）；live 内任务状态与回合状态分离，记录
  `running` / `busy-detached` / `waiting-user` / `idle` / `failed` / `ended` /
  `unknown`，回合含 number/startedAt/endedAt/outcome；`lastActivityAt` /
  `pendingQuestions` / `subagents` 仅在 Host 应答中可读时出现。旧 Host 缺能力时回退为
  `source=legacy-lock`、`protocol=legacy`、task/turn `unknown`，不拿旧锁字段伪造当前
  状态；不健康/未核实 Host 的 task/turn 强制 `unknown`；模型无 progress/percent 字段。
  - 新显示协议帧：`FRAME_STATUS_QUERY=13`、`FRAME_STATUS_REPLY=14`（v1 JSON）；旧 Host
    忽略未知帧，prober 有界超时后走保守 fallback。`DisplayHost` 只读应答，
    **不 claim display、不踢已接入 relay、不改变 idle-exit/Host 生命周期**。
  - 观察路径复算 lock 读取、socket 连接探测与身份判定，但**不调用会 unlink stale
    lock/socket 的 `inspectLiveHost`/`inspectHeldLock`**；不写文件、不清锁、不接管、
    不唤醒模型、不改消息/approval/恢复契约；无全历史扫描与高频轮询。
  - 覆盖：`tests/host-status.test.mjs`（真/假活 Host、已连接 relay 不被抢、旧 Host 缺
    能力、zombie/identity mismatch、pid reuse/stale lock、读取前后 lock/socket 逐字节
    不变、并发与断连/再接恢复、`SshTui.hostStatusPayload` 回合/计数）。
- **F2 Picker 状态徽标**：`src/picker.ts` 在原有四种恢复状态与接管/确认动作之外增加独立
  有界（`PICKER_STATUS_BADGE_MAX_WIDTH=18`）双语徽标：`忙 · 已断线` / `等待用户` /
  `仅历史` / `待确认` / `状态未知` 等。不改变原恢复文案、排序/筛选/分页/按键/动作
  语义，不把 history 当 online；窄屏截断/列对齐与既有 ASCII chrome 映射保持。
  - 覆盖：`tests/picker-status.test.mjs`（真实 `DisplayHost` + socket 的 live busy、
    同活 Host 断开→busy-detached→重连 running、等待用户/旧 Host/待确认/历史、48 列
    窄屏与 ASCII fallback、actions/sorting/filter 不变）。
  - 真实 PTY：`node scripts/tui-mock-probe.mjs --busy`（`DSH_TUI_DISCONNECT=continue`
    保持长回合继续）窗口断开后先由独立真实 Picker 窗口断言 `忙 · 已断线` 与原
    `可重新接入 · pid N`；重连窗口继续走既有 `--resume=<id>` 直连并断言接回同一
    Host pid。另有独立短场景 `node scripts/tui-mock-probe.mjs --picker-enter`：关窗后
    向真实 Picker 发送 Enter 触发实际选择，再断言接回同一 Host 身份（同 pid、lock
    attached、workspace 与重连通知）；诊断 trace 记录首键是否到达/被处理，仅当 Picker
    仍可交互时受控重注入并保留首次结果。生产 launcher 在 Picker → relay 交接时保留
    raw mode（`keepRawForHandoff`），避免 Windows ConPTY 上 cooked/raw 往返与 libuv
    控制台读取取消的竞态；退出路径仍还原终端。
- **F3 `/status` 详情**：`/status` 复用 F1 本地 `hostStatusPayload()` /
  `snapshotFromHostPayload`（不读全量 transcript、不另起判定），在既有报告后追加双语
  段：状态判定、任务、回合（含编号/outcome）、回合开始时间、回合耗时、最近活动、
  待答问题、活动子代理、状态来源/身份/健康/协议/观测时间（legacy 另列证据时间）。
  旧 Host 缺能力或字段缺失显示 `未知`，不显示假 0 或假百分比；既有 `/status` 行、
  `/diag`、`/doctor`、`/notify` 交互与 Screen 行为保持。
  - 覆盖：`tests/status-detail.test.mjs`（运行中/等待用户/已结束/失败/空闲、真实旧 Host
    F1 probe 后全部未知、中英文、44 列窄屏、`/status` 后 `/diag`/`/doctor` 仍可打开）；
    真实 PTY busy 重连后 `/status` 断言运行中任务/回合、开始时间、耗时、来源；
    `tests/system-reminder-card.test.mjs`、`tests/screen-contract.test.mjs`、
    `tests/away-state.test.mjs`、`tests/question-wait.test.mjs` 与全量测试覆盖 reminder
    折叠、通知/提问与既有 Screen 行为。
- **本地实测（Linux，默认线 `0.2.2-rc.5`）**：`npm run typecheck` exit 0；全量
  `npm test` **2203 tests / 2188 pass / 0 fail / 15 skipped**；`npm run freeze` exit 0；
  `node scripts/tui-mock-probe.mjs --busy` exit 0。慢链路/不测量探针与 rc.4 严格安装/
  packed smoke/19-leg CI 结果见最终交付报告与精确候选 SHA 的 CI run。
- **Windows ConPTY**：本机无 Windows；Linux PTY 与单元测试不构成 Windows 通过结论，
  由精确候选 SHA 的 CI `test-windows` 各 leg 运行同一 `--busy` 与 `--picker-enter`
  脚本覆盖。

### 0.9.3 F4–F5 通知与候选冻结准备（2026-12-22，RELAY-093-F4-F5）

- **版本身份**：`package.json` / `package-lock.json` 根版本为未发布开发候选 `0.9.3`；不创建
  tag / GitHub Release / npm 版本，不改 dist-tag，不合并 `main`；已发布 Stable `0.9.2` 的
  `latest` = `0.9.2`、`next` = `0.9.2-rc.1` 与全部历史发布记录不变。精确候选 SHA/tree、
  pack tarball hash + 文件数、各 leg/run、失败日志与已验证范围记录在
  `.dispatch/RELAY-093-F4-F5-REPORT.md` 与 Draft PR #138。
- **F4 通知**：`/notify events [completed failed waiting|off]` 显式 opt-in，三类事件默认关闭；
  旧配置/旧 question 通知与 `.waiting` marker 保留；事件基于 F1 只读模型、后台触发、同
  turn/同状态去重（轮询/重复事件/重连/历史重放不重发）；最小脱敏载荷只含稳定标识/状态/时间/
  计数；异步发送、失败只记录 stderr 与 `/notify` 状态，不影响回合/UI/连接；无内置 Slack/邮件
  服务、无公网入口、无自动审批、无第二 writer。schema 补齐 notify/SMTP/事件 live fields 以
  支持旧 `settings.yaml` 迁移；缺字段默认关闭。详见 `docs/remote-ops.md` §3.1–3.2。
- **F5 文档/边界**：README 中英、CHANGELOG、release 文档、exact Host/peer/Cordis 矩阵、状态
  与通知条款、Windows Terminal SSH vs 原生 ConPTY 验收边界已同步；真实 Picker Enter probe
  `node scripts/tui-mock-probe.mjs --picker-enter` 保留在隔离探针 lane，不以 direct resume 或
  `stepPicker` 逻辑覆盖替代。
- **覆盖**：`tests/notify-lifecycle.test.mjs`（7 tests）+ `tests/helpers.test.mjs` rollback
  专项；默认线全量 `npm test` 2211 tests / 2196 pass / 0 fail / 15 skipped；`typecheck` 与
  `freeze` 通过；rc.4 隔离线全量、严格 pack/unmodified-host 单 Cordis、真实 PTY probe 与
  full 19-leg Linux+Windows ConPTY CI 结果见最终报告与 PR #138（本文件不预写未完成的 CI 结论）。
