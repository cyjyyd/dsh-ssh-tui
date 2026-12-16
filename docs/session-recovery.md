# 会话恢复状态（0.9.2 开发线）

本文档说明 0.9.2 开发线（`dev/relay-0.9.2`）在 Picker 与恢复启动状态中引入的会话恢复
分类。它只改变**恢复体验与提示**：不改变锁协议、idle-exit、Host 生命周期、诊断格式或
Host 兼容窗口。本仓库跟踪的 package identity 仍是尚未发布的 `0.9.1-rc.3`；`0.9.2` 是
未发布开发目标，不创建 tag / GitHub Release / npm 版本，也不越过前一候选的发布顺序。
另行为 Windows 真机手工验收打包的独立候选 tarball 可以 `0.9.2` 标注用于区分（见
[windows-0.9.2-test-card.md](windows-0.9.2-test-card.md)），它不是冻结或发布产物。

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

声明兼容窗口在 2026-12-16 兼容补丁扩为**七条精确 Host**，新增 `0.3.0-rc.2`（上游 tag
`dsh-v0.3.0-rc.2`；Host 自身要求 Node `^24.22.3 || >=26.13.1`）；窗口之外仍是 `NOT_ADMITTED`。

```text
0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1 || 0.3.0-rc.2
```

| Host 精确版本 | Linux（本地实测 / 待验证） | Windows ConPTY（实测 / 待验证） |
|---|---|---|
| `0.2.2-rc.1` | 待验证（本工作区只安装默认线，未在本机跑该线；声明保留） | **待验证 / NOT_MEASURED**（本地无 Windows ConPTY；声明保留，待 CI Windows leg） |
| `0.2.2-rc.2` | 待验证（同上） | **待验证 / NOT_MEASURED** |
| `0.2.2-rc.3` | 待验证（同上） | **待验证 / NOT_MEASURED** |
| `0.2.2-rc.4` | 待验证（同上） | **待验证 / NOT_MEASURED** |
| `0.2.2-rc.5` | **已实测**（默认开发线：构建、类型检查、恢复相关测试、全量回归除下述环境路径项外通过） | **待验证 / NOT_MEASURED** |
| `0.3.0-rc.1` | 待验证（本工作区未安装该线） | **待验证 / NOT_MEASURED** |
| `0.3.0-rc.2` | 待验证（本轮兼容补丁的安装/PTY 验证记录见 §5） | **待验证 / NOT_MEASURED** |

Windows ConPTY 的恢复行为（尤其是 PowerShell 身份探针不可用时的 **待确认** 路径、命名
管道与 ConPTY 拆窗后的重连）**不能用 Linux PTY、mock 或本文件替代实测**；本地结果不构成
Windows 通过结论。CI 声明矩阵仍保留 Linux 七条 + Windows ConPTY 七条，等推送后由真正的
Windows leg 更新为实测证据。既有 `EVIDENCE_LIMITED` 边界不变。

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
- 打包冒烟（本目录内，独立 Windows 测试候选）：
  - 工作区内 staged `npm pack`（tarball 版本标注 `0.9.2`，tracked package identity 不变）：
    `dsh-ssh-tui-0.9.2.tgz`，SHA-256 见 `.dispatch/windows-0.9.2-candidate.sha256` 与交付回执。
  - 未做 npm publish、未打 tag、未创建 GitHub Release、未改 dist-tag、未冻结 0.9.2。
- Windows 真机验收：**待 Owner 在私人 Windows 上实测（NOT_MEASURED）**；安装卡与三种场景
  步骤见 [windows-0.9.2-test-card.md](windows-0.9.2-test-card.md)。Linux/mock 结果不构成
  Windows 通过结论；Windows 上的 PowerShell 身份探针不可用、健康无回答/zombie 与 ConPTY
  命名管道拆窗重连仍明确标为待验证。
