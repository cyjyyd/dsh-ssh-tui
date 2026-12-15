# 会话恢复状态（0.9.2 开发线）

本文档说明 0.9.2 开发线（`dev/relay-0.9.2`）在 Picker 与恢复启动状态中引入的会话恢复
分类。它只改变**恢复体验与提示**：不改变锁协议、idle-exit、Host 生命周期、诊断格式或
Host 兼容窗口。package identity 仍是尚未发布的 `0.9.1-rc.3`；`0.9.2` 是未发布开发目标，
不创建 tag / GitHub Release / npm 版本，也不越过前一候选的发布顺序。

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
| 断线后重连仍在跑的任务 | 可重新接入（或已占用→确认接管）；直接接入同一 Host | `tests/reconnect-e2e.test.mjs`、`tests/reconnect-matrix.test.mjs`、`tests/picker.test.mjs`、`tests/picker-screen.test.mjs` |
| Host 重启 / 主动退出 | 仅可回读历史；从日志恢复，不回接旧进程 | `tests/session-lock.test.mjs`、`tests/session-list.test.mjs`、`tests/picker.test.mjs`、`tests/picker-screen.test.mjs` |
| 过期锁 / 身份不符 | 死锁或确认不符→仅可回读历史；通道仍在但身份无法核实→待确认 | `tests/session-lock.test.mjs`、`tests/session-list.test.mjs`、`tests/picker-screen.test.mjs` |
| 健康状态未核实 / zombie | 待确认；不自动接入；无通道时不会新起活动会话 | `tests/picker.test.mjs`、`tests/picker-screen.test.mjs`、`tests/session-list.test.mjs` |
| Picker 选择回归 | 重新接入/接管/历史读取/筛选/延迟分页/0 新建/Esc 保持兼容 | `tests/picker.test.mjs`、`tests/picker-screen.test.mjs`、`tests/picker-layer.test.mjs` |

## 4. Host 版本覆盖与验证边界

声明兼容窗口保持 `0.9.1-rc.3` 的**六条精确 Host**不变，本任务没有新增 Host，也不宣称
新的 Host 支持；窗口之外仍是 `NOT_ADMITTED`。

```text
0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1
```

| Host 精确版本 | Linux（本地实测 / 待验证） | Windows ConPTY（实测 / 待验证） |
|---|---|---|
| `0.2.2-rc.1` | 待验证（本工作区只安装默认线，未在本机跑该线；声明保留） | **待验证 / NOT_MEASURED**（本地无 Windows ConPTY；声明保留，待 CI Windows leg） |
| `0.2.2-rc.2` | 待验证（同上） | **待验证 / NOT_MEASURED** |
| `0.2.2-rc.3` | 待验证（同上） | **待验证 / NOT_MEASURED** |
| `0.2.2-rc.4` | 待验证（同上） | **待验证 / NOT_MEASURED** |
| `0.2.2-rc.5` | **已实测**（默认开发线：构建、类型检查、恢复相关测试、全量回归除下述环境路径项外通过） | **待验证 / NOT_MEASURED** |
| `0.3.0-rc.1` | 待验证（本工作区未安装该线） | **待验证 / NOT_MEASURED** |

Windows ConPTY 的恢复行为（尤其是 PowerShell 身份探针不可用时的 **待确认** 路径、命名
管道与 ConPTY 拆窗后的重连）**不能用 Linux PTY、mock 或本文件替代实测**；本地结果不构成
Windows 通过结论。CI 声明矩阵仍保留 Linux 六条 + Windows ConPTY 六条，等推送后由真正的
Windows leg 更新为实测证据。既有 `EVIDENCE_LIMITED` 边界不变。

## 5. 本地验证记录（本目录，Linux，默认线 `0.2.2-rc.5`）

- `npm run build`、`npx tsc -p tsconfig.json --noEmit`、`npm run freeze`：通过。
- 恢复相关套件（`picker` / `picker-screen` / `session-list` / `session-lock` /
  `session-recovery` / `diag` / `i18n`）：**90 tests / 88 pass / 0 fail / 2 skip**
  （2 条 skip 为 win32 专属锁用例）。其中新增 `tests/session-recovery.test.mjs`
  **6/6** 通过，覆盖真实锁与显示通道下的断线重连、Host 重启/过期、身份不符（有/无通道）、
  zombie 待确认以及不误杀空白 pending Host。
- 全量 `npm test`：**2154 tests / 2137 pass / 2 fail / 15 skip**；2 个 fail 均为与本次改动无关的环境路径用例：`display-sock` 的深 `DSH_HOME`
  用例要求临时目录足够短，本工作区路径加用例自带 38 字节后超出 Unix socket 107 字节上限；
  `doctor` 的 `findScopeCopies` 用例从工作区 `.tmp` 下临时目录向上找到本仓库
  `node_modules`，多出一份 `dsh-scope`（改用更深的工作区内 `TMPDIR` 单跑该文件
  **23/23 pass**）。不把这些环境限制伪造成通过。
- 真 PTY 探针（无外部模型付费调用）：
  - `node scripts/tui-mock-probe.mjs --busy`：**OK**（窗口在回合进行中关闭，Host 仍存活并
    持有锁；新窗口接回并显示 reconnect 通知）。
  - `node scripts/probe-home.mjs --probe --script tui-drop-probe.mjs`：**OK**（丢弃窗口后
    恢复转录、输入可达、无光标回复泄漏；杀死 Host 后自动替换并重接）。
- 打包冒烟（本目录内）：
  - `npm pack --pack-destination .tmp/pack`：`dsh-ssh-tui-0.9.1-rc.3.tgz`，
    **1,781,283 B / 309 files**，shasum `447c72d476be2d0c00e175e1d9a11364f12cc44a`。
  - `node scripts/artifact-smoke.mjs --check …tgz`：**OK**（必需文件齐全，无源码/测试泄漏）。
  - `.tmp/pack-install` 隔离安装 tarball（`--omit=peer`，仅验证包本体与纯模块加载）：
    **LOCAL_PACK_INSTALL_OK**，`lib/session-lock.js`、`lib/session-list.js`、
    `lib/picker.js`、`lib/i18n/zh.js` 与 `docs/session-recovery.md` 均从安装产物加载。
  - 未做 npm publish、未打 tag、未创建 GitHub Release、未改 dist-tag。
