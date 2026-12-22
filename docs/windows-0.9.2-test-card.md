# 0.9.2-rc.1 Windows 手工测试候选安装卡

> 文件名沿用历史 `windows-0.9.2-test-card.md`；内容对应已发布预发布 `0.9.2-rc.1`
> （2026-12-20 发布为 GitHub Pre-release 与 npm `next`），旧 `0.9.2` 手工测试候选
> tarball 保持历史，不改名/重打为 RC。当前 Stable 是 `0.9.2`（2026-12-21 从
> `0.9.2-rc.1` 转正；`latest` = `0.9.2`，`next` 保留 `0.9.2-rc.1`），本卡保留为 RC 的
> Windows 手工验收记录。

> **当前状态：待 Owner 在真实 Windows 上实测（NOT_MEASURED / 待验证）。**
> 本文件只是安装与手工验收步骤，不是通过结论；Linux、mock、CI 模拟或本文件都不能替代
> 真实 Windows + ConPTY 结果。在本轮执行中，三种恢复场景的 Windows 结果都**尚未实测**；
> 2026-12-20 的发布准备单不重测 Windows，也不要求 Owner 为准备单重测。

## 1. 候选包身份与边界

- 候选 tarball：`dsh-ssh-tui-0.9.2-rc.1.tgz`（已发布预发布 RC 的 tarball 历史；Windows 结果仍为待验证，本卡不是通过结论）。
- **已发布 RC 的 package identity 是 `0.9.2-rc.1`**（2026-12-20 发布为 GitHub Pre-release
  与 npm `next`，`latest` 当时保持 `0.9.1`；此前未发布的开发候选 `0.9.2` 从未发布；
  2026-12-21 `0.9.2` Stable 转正后 tracked package identity 为 `0.9.2`）。旧 Windows 手工
  测试候选 tarball `dsh-ssh-tui-0.9.2.tgz` 留存在 `.freeze/relay-0.9.2-20261219/`，仅作
  历史证据，未被改名/重打为 RC。`0.9.2-rc.1` 的 tag / GitHub Release / npm 工件保留为
  已发布预发布历史，不重打、不覆盖；`0.9.2` Stable 的发布读回与工件哈希见交付回执与任务
  日志（本文件不进包，也不自引用包哈希）。
- 当前已发布 Stable 是 `0.9.2`（2026-12-21，八条精确 Host；npm `latest` = `0.9.2`、
  `next` = `0.9.2-rc.1`）；`0.9.1` 是上一 Stable（2026-12-15，六条精确 Host，历史版本），
  `0.9.0` 是更早 Stable（2026-11-26，九条精确 Host，历史版本）；`0.9.1-rc.1` / `rc.2` /
  `rc.3` 与 `0.9.2-rc.1` 是已发布 GitHub Pre-release / npm 历史版本。
- 精确 Host：`@deepseek-ai/dsh@0.2.2-rc.5`；Node.js `>=24.9.0`。声明窗口现为八条精确 Host
  （2026-12-17 兼容补丁新增 `0.3.0-rc.3`；本卡的手工候选仍以默认线 `0.2.2-rc.5` 为精确目标）；
  不要用更新或未准入的 Host 替代（`NOT_ADMITTED`）。
- 本候选只包含会话恢复体验（可重新接入 / 仅可回读历史 / 待确认）与相应测试修复，不包含
  Web、Relay Ops、Host 生命周期重写或外部服务变更。

## 2. 在私人 Windows 上安装

在 **Windows Terminal 或 PowerShell 窗口**（必须真实 TTY，不要用 WSL、管道或任务计划）执行：

```powershell
node --version                    # 需要 >= 24.9.0
npm i -g @deepseek-ai/dsh@0.2.2-rc.5
dsh --version                     # 应输出 0.2.2-rc.5

# 安装前核对 SHA-256，必须与交付回执一致
Get-FileHash .\dsh-ssh-tui-0.9.2-rc.1.tgz -Algorithm SHA256

# 可选但推荐：用隔离的测试 home，避免碰真实会话；若使用，每个新窗口都要先设置同一行
$env:DSH_HOME = "$env:USERPROFILE\.dsh-092-rc1-win-test"

dsh plugin --profile tui add "C:\path\to\dsh-ssh-tui-0.9.2-rc.1.tgz"

# 确认装的是 tarball 产物而不是 checkout 链接，且版本为 0.9.2-rc.1
$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { "$env:USERPROFILE\.dsh" }
Get-Content "$dshHome\profiles\tui\node_modules\dsh-ssh-tui\package.json" |
  Select-String '"version"'

dsh --profile tui
```

如果使用隔离 `DSH_HOME`，首次启动按向导配置自己的 provider/API key（不要把 key 或完整
`env.cmd` 贴进回报）；之后所有新窗口都先设置同一个 `$env:DSH_HOME`。不使用隔离 home 时，
后续命令省略 `$env:DSH_HOME` 行即可，锁目录使用默认 `%USERPROFILE%\.dsh\tui-locks`；
请先备份/确认不会覆盖重要会话。

## 3. 三种恢复场景手工验收

记录每个场景的：真实观察到的 Picker 行文案、启动状态文案、是否新起 Host（lock pid 是否
变化）、`/diag` 输出、窗口/截图。全部结果只能是 Owner 真机填写的 PASS / FAIL / 待验证。

### 场景 A：同 Host 重连（可重新接入；另一窗口仍连接时为「已占用」）

1. 打开终端 A，运行 `dsh --profile tui`，新建或进入一个会话并让它有内容；记录 `/diag`
   或 `%DSH_HOME%\tui-locks\*.json` 里的 Host pid。
2. 让会话处于忙碌/等待提问或被保留的状态（例如发起一轮任务，必要时先 `/disconnect continue`），
   确保 Host 仍然存活。
3. **A1 离职后重连**：关闭终端 A 的窗口（隐藏控制台 Host 应继续存活），等待几秒，再打开
   终端 B（同一 `DSH_HOME`）运行 `dsh --profile tui --resume`。
   - 期望：该会话行显示 **`可重新接入 · pid N`**；选中后启动状态为
     `正在重新接入仍在运行的 Host（会话 …）…`；转录接回原会话，Host pid 不变，不新起 Host。
   - 如果旧窗口其实还连着，行可以显示 **`已占用 · pid N`**：Enter 先询问接管，按 `y`/Enter
     确认后接入，旧窗口退出，pid 仍不变。
   - 失败：显示 `仅可回读历史` 或启动状态 `正在回读可用历史…`，或起了新 Host / 丢转录。
4. 若关闭窗口后 Host 按策略退出（空闲会退出），这属于场景 B 而不是本场景；先让回合处于
   忙碌或等待提问再测，并在回报里写明实际状态。

### 场景 B：Host 重启 / 主动退出（仅可回读历史）

1. 在终端 A 运行 `dsh --profile tui`，发送一条消息并等待回合完成/空闲；记下会话 id。
2. 通过 `/exit` 或关闭空闲窗口让 Host 退出，等待几秒；确认 `%DSH_HOME%\tui-locks` 里没有
   该会话的存活锁（或锁里的 pid 已不存在）。
   - 可选变体（被重启/被更换）：在忙碌时用任务管理器结束锁里记录的 Host pid，留下过期锁。
3. 打开终端 B（同一 `DSH_HOME`）运行 `dsh --profile tui --resume`。
   - 期望：该会话行显示 **`仅可回读历史`**；Enter 后启动状态为
     `正在回读可用历史（仅历史，不接入已重启或已更换的 Host）…`；转录从持久化日志恢复，
     不应接入已死/旧进程；新 Host 的 pid 与旧值不同（若检查 `/diag`）。
   - 失败：显示 `可重新接入` / `待确认`，或试图接入旧进程，或历史缺失。
4. 注意：空闲窗口关闭后 Host 正常退出；若 Host 实际仍存活，则它不是本场景，应回到场景 A。

### 场景 C：身份不明 / 健康未核实（待确认）

**主步骤（可复现的身份不符，真实可达通道）**：

1. 先按场景 A 留一个仍存活、显示通道可达的 Host（终端 A 保持或已断开但 Host 未退出）。
2. 备份 `%DSH_HOME%\tui-locks\` 下对应会话的 `.json` 锁文件，只把 `startedAt` 改成很旧的
   时间（保持 `pid`、`sock` 不变），例如 PowerShell：

   ```powershell
   $dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { "$env:USERPROFILE\.dsh" }
   $lock = Get-ChildItem "$dshHome\tui-locks\*.json" |
     Sort-Object LastWriteTime -Descending | Select-Object -First 1
   Copy-Item $lock.FullName "$($lock.FullName).bak"
   $text = Get-Content $lock.FullName -Raw
   $text = $text -replace '"startedAt"\s*:\s*"[^"]+"', '"startedAt": "2000-01-01T00:00:00.000Z"'
   [System.IO.File]::WriteAllText($lock.FullName, $text)
   ```

   确认编辑的是目标会话的锁（文件里有对应 `sessionId`），不要破坏真实数据。
3. 打开终端 B（同一 `DSH_HOME`）运行 `dsh --profile tui --resume`。
   - 期望：该会话行显示 **`待确认 · pid N（身份不符）`**（如果 Windows PowerShell 身份探针
     确实不可用，则应显示 `身份未核实`）；不得显示 `可重新接入`，也不得自动变成
     `仅可回读历史`。
4. 选中该行按 Enter：
   - 期望：出现待确认提示（`⚠ 待确认…按 y/Enter 接入该 Host（pid N），其他键取消`），
     不会自动接入，也不会自动回读历史/新起活动会话。
   - 按 `n` 或其他键取消：回到列表，不接入、不新起 Host。
   - 再按 Enter 后按 `y`：明确确认后才接入原通道；lock pid 不变，不新起 Host。
5. 测完可用备份恢复锁文件，或直接 `/exit` 清理测试会话。

**可选变体（真·身份未核实 / 健康未核实）**：

- 身份未核实：代码依次尝试 `powershell.exe` 与 `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`。
  若在隔离环境中让两者都不可用（例如新启动窗口的探针路径不可达，且不影响已存活 Host），
  应观察 `待确认（身份未核实）`；若无法安全隔离，请标为**待验证**，不要伪造成通过。
- 健康未核实 / zombie（进程活着但命名管道不响应）：自动化仅在 Linux 覆盖，Windows ConPTY
  真机路径本轮**待验证**。如果真实遇到，期望行显示 `待确认 · pid N（健康未核实）`，Enter
  给出 `不能接入且不会新起活动会话`，`y`/Enter 也不能把它变成 attach 或新的历史 Host。
- 不要通过修改系统文件、杀系统进程或关闭系统 PowerShell 来制造失败。

## 4. 回报模板

```text
Windows 版本/构建：
终端：Windows Terminal / conhost / 其他
Node / dsh / dsh-ssh-tui：
tarball SHA-256 核对：一致 / 不一致
是否隔离 DSH_HOME：
场景 A（同 Host 重连）：PASS / FAIL / 待验证
  观察到 Picker 行：
  启动状态：
  Host pid 前/后：  old -> new
  /diag 摘要：
场景 B（Host 重启仅历史）：PASS / FAIL / 待验证
  观察到 Picker 行：
  启动状态：
  Host pid 前/后：
  /diag 摘要：
场景 C（身份不明待确认）：PASS / FAIL / 待验证
  观察到 Picker 行（含原因）：
  Enter 后提示：
  取消/确认行为：
  Host pid 前/后：
  /diag 摘要：
备注/未验证项：
```

回报只附脱敏后的文本/截图：不要上传 API key、token、cookie、完整 `env.cmd`、
`.credentials.yaml` 或包含敏感内容的完整 home / transcript。

## 5. 自动化 ConPTY witness 探针（Windows 本机；CI 同款步骤）

同一探针在 CI 每条 Windows leg 的 `End-to-end drop/reattach probe (ConPTY)` 步骤运行，
也可以用仓库 checkout 在 Windows 本机复跑。它不访问任何外部模型或真实 Grok：
只启动本机 loopback mock，也不需要登录或 SSH。

在 **Windows Terminal / PowerShell（真实 ConPTY，不要 WSL/管道）** 执行：

```powershell
node --version                    # >= 24.9.0
node scripts/probe-home.mjs --probe --script tui-drop-probe.mjs
```

若需保留现场（例如失败时）可加 `--home .tmp\drop-probe-win --keep`：

```powershell
node scripts/probe-home.mjs --probe --script tui-drop-probe.mjs --home .tmp\drop-probe-win --keep
```

步骤与预期：

1. `probe-home` 建临时 `DSH_HOME` 并跑真实首启 prime；日志出现 `PRIME: OK` 后启动探针。
2. 窗口 A 完成一条本机 mock 回合，输出唯一的 `WITNESS-<uuid>`；A 的视口显示它。
3. 断开前解码会话日志 `sessions\<slug>\<id>\session.v4.jsonl.zstd`，日志应出现
   `history before the drop: ... (contains witness: true)`。
4. 关闭 A 的 ConPTY 窗口（`window closed: ConPTY torn down`）；空闲 Host 按策略退出
   （`host after the drop: exited (idle, no display)`），launcher 不应残留。
5. 再读同一历史文件仍含 witness（`historyStillHasWitnessAfterDrop: true`）。
6. 窗口 B `--resume` 同一会话：视口可见该 `WITNESS-<uuid>` 行；`/status` 报告同一
   session id；关闭 Screen 后 composer 恢复并显示输入的 `hello drop probe`。
7. 无 `[17;1R` 光标回复乱码；杀掉 Host 后 launcher 自动替换并重接（`host after the
   crash: replaced and re-attached`），最后 `/exit` 退出码 0 并交还 alternate screen。
8. 无论成败，输出末尾都会有独立的 `--- witness evidence ---`：`witness state`、
   两个窗口的 `raw stream` JSON、`viewport B (terminal grid)` 与解码后的历史文本，
   不要只看截断的断言消息。

单独的 busy 同 Host 复接步骤（与 idle 断言分开）：

```powershell
node scripts/tui-mock-probe.mjs --busy
```

预期：回合一进行中关窗后 `host after the drop: still running (lock held)`；新窗口显示
`已重连 1 次` 与 `BUSY-STREAM`；`reconnect host pid: <old> -> <old> (state attached)`
证明接回同一 Host，而不是新起进程。

清理：

- 默认模式：探针通过后由 `probe-home` 删除临时 home，无需手工清理。
- `--keep` / 失败保留现场：先按输出里的 `probe home` 确认路径位于工作区
  `.tmp\...`，如仍有 Host 持锁，结束 `tui-locks\*.json` 中对应 pid，再
  `Remove-Item -Recurse -Force .tmp\drop-probe-win`；不要删除真实 `%USERPROFILE%\.dsh`。
- 若探针把证据写到 `.ci-diagnostics/`（CI 失败时上传），本地检查后可一并删除该目录。

## 6. 0.9.1 正式版元数据检查与 0.9.2-rc.1 / 0.9.2 历史记录（只检查/记录，不动发布树）

检查时间：2026-12-20 北京（UTC 2026-12-19；本工作区只读复核；2026-12-15 首次检查时
0.9.1 尚未发布）：

- GitHub Release `v0.9.1` 已发布为 Stable（`prerelease=false`，release id `483055605`，
  2026-12-15T10:40:50Z）；annotated tag `v0.9.1` 的 tag object 为
  `d566d749c4e6b4a5ec68fdc4f56cfb7b7ecb7f3c`，peel 到
  `7133e6164f68f6d01f424321fb870c470b0a20bb`。
- npm `dsh-ssh-tui@0.9.1` 已发布（2026-12-15T10:45:36Z）；dist-tags 读回
  `latest = 0.9.1`、`next = 0.9.1`。`0.9.1-rc.1`（2026-12-07）、`0.9.1-rc.2`
  （2026-12-12）与 `0.9.1-rc.3`（2026-12-13）为已发布 GitHub Pre-release / npm
  历史版本；`0.9.0` 是上一 Stable（2026-11-26）历史版本。
- 2026-12-20 北京待发布前置只读复核：`git ls-remote --tags ... 'v0.9.2*'` 为空（无
  `v0.9.2` / `v0.9.2-rc.1` tag）；`gh api repos/cyjyyd/dsh-ssh-tui/releases/tags/v0.9.2-rc.1`
  404；`npm view dsh-ssh-tui dist-tags` 为 `latest=0.9.1`、`next=0.9.1`；
  `dsh-ssh-tui@0.9.2-rc.1` 为 404；旧留存包
  `.freeze/relay-0.9.2-20261219/dsh-ssh-tui-0.9.2.tgz` SHA-256 仍为
  `2290bbaaecd68759a15d2035546df29b22b1913746692787f84a5769fe305884`，未改动。
- `v0.9.1` 发布时的 package identity 为 `0.9.1`（六条精确 Host）；本节 2026-12-20 的
  只读复核为历史快照：当时 `dev/relay-0.9.2` 的 tracked package identity 为未发布 RC
  `0.9.2-rc.1`，随后该 RC 于 2026-12-20 发布为 GitHub Pre-release + npm `next`，并于
  2026-12-21 由 `0.9.2` Stable 转正（八条精确 Host，package identity `0.9.2`）。未修改
  主仓 `/root/dsh-ssh-tui` 或任何正在发布的树。
- 后续发布仍按单独授权的发布单评估，不在此处创建 tag / Release / npm 版本或改
  dist-tag；旧 Windows 测试 tarball 的 `0.9.2` 仅作历史候选标注，不构成冻结、tag、
  Release 或发布，且未被改名/重打为 RC。
