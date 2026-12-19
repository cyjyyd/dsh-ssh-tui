# 0.9.2-rc.1 — 发布候选（未发布，待 Owner 批准；2026-12-20）

> **RELEASE CANDIDATE — NOT_RELEASE / NOT_FROZEN.** 本文档是 2026-12-20 准备的未发布
> 预发布说明草稿，不是发布回执，也不是冻结记录。`0.9.2-rc.1` 尚未创建 tag、GitHub
> Release 或 npm 版本；本准备单不执行 `npm publish`、不修改 dist-tag、不合并 PR、不冻结。
>
> 当前发布状态必须分开读：
> - **现行 Stable = `0.9.1`**：2026-12-15 发布（GitHub Release + npm），当前读回
>   npm `latest` = `next` = `0.9.1`。
> - **已发布历史**：`0.9.0`（2026-11-26 Stable）、`0.9.1-rc.1`（2026-12-07）、
>   `0.9.1-rc.2`（2026-12-12）、`0.9.1-rc.3`（2026-12-13）。
> - **当前未发布 RC = `0.9.2-rc.1`**（package identity `0.9.2-rc.1`；开发分支
>   `dev/relay-0.9.2`，PR #129，base `main`）。
> - 2026-12-18 曾把 tracked package identity 统一为开发候选 `0.9.2`；该身份从未发布，
>   已于 2026-12-20 统一为 `0.9.2-rc.1`。旧 `0.9.2` 留存包保持原样、未改名/重打为 RC。
>
> **拟用渠道**：若 Owner 批准，npm 预发布只上 `next`；`latest` 保持 `0.9.1`（正式版才上
> `latest`）。发布前的完整 CI、tag、GitHub Pre-release、publish、读回与回退门槛见
> [release.md](release.md) 顶部条目。

## 为什么有这个候选

`0.9.2-rc.1` 是 0.9.2 开发线在 `0.9.1` Stable 之后的首个未发布 RC。它把开发线上已经
完成的恢复体验修复、兼容窗口扩展与发布材料收敛到可发布的候选身份。相对 PR #129 的
`656876e8cb53bebe9a2ecf1c076c543577777a49`，本准备单只同步版本身份、双语说明、发布
材料与相关身份断言；**不改产品运行时代码、兼容范围、peer 范围、CI matrix 或产品功能
断言**，不声称新增超出 0.9.2 开发线的功能。

## 本次范围

- **会话恢复体验**：Picker 区分「可重新接入」「仅可回读历史」「待确认」；恢复启动状态
  分别显示重新接入仍在运行的 Host 或回读可用历史，身份/健康未核实时不猜成可接回，也
  不自动把历史变成新的活动会话。锁协议、idle-exit、Host 生命周期与诊断格式不变。
- **修复与测试**：断链探针用本机 loopback mock 的真实回合见证持久历史；Windows 会话
  恢复夹具不再向命名管道写残留 socket 文件；`<system-reminder>` 快照改为默认折叠的提示词
  卡片；恢复启动状态文案区分活 Host 重连与仅历史回读；`/doctor` 模块副本扫描到安装
  边界即停止；深 `DSH_HOME` 等测试环境敏感用例改为可复现夹具。
- **Host 兼容窗口**：沿用开发线已声明的**八条精确 Host**，新增 `0.3.0-rc.2` /
  `0.3.0-rc.3`（相对 `0.9.1` Stable 的六条精确 Host）。本准备单**不改变**
  `dsh.compatibility`、`dshReleases`、peer 范围，也不增加 `0.3.0-rc.4`。
- **CI 矩阵**：保持 **Linux 八条 + Windows ConPTY 八条 + `rc5-characterization`**，共 17
  项；本准备单不改 CI matrix。
- **版本身份与发布材料**：`package.json` / `package-lock.json` 根版本设为
  `0.9.2-rc.1`；更新当前候选相关说明与断言，新增本说明和 `docs/release.md` 待发布条目。

## 兼容声明

```text
0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1 || 0.3.0-rc.2 || 0.3.0-rc.3
```

- 声明窗口是上述八条精确并集，不是无界 semver 窗口；默认开发线仍是 `0.2.2-rc.5`。
- 本插件自身 `engines.node` 为 `>=24.9.0`；0.3.0 线 Host 自身要求 Node
  `^24.22.3 || >=26.13.1`，装该线 Host 必须满足 Host 的 engines。
- 八条精确 pin 之外（例如 0.3.0 alpha 或未声明的 rc）一律是 **NOT_ADMITTED**：不要
  因为“更新”替换 Host，也不要用 `--force` / `--legacy-peer-deps` 绕过 peer 解析。
- 声明兼容不等于所有平台或终端组合都已实测；`EVIDENCE_LIMITED` 与 `NOT_MEASURED`
  边界保持显式。

> **⚠️ Windows Server 不在 `0.9.2-rc.1` 支持范围。**
>
> Windows Server 系列（含 Server 2025）不在本候选支持范围；历史 Windows Server 2025
> question-wait 双换行 CI RED 记录保留，根因未明，不保证 Server 兼容性。
>
> **Windows Server family (including Server 2025) is outside the supported scope of
> `0.9.2-rc.1`.** The historical Windows Server 2025 question-wait double-newline CI RED
> remains, with root cause unknown; Server compatibility is not guaranteed.

## 验证边界与未验证项

- 本准备单安排的本地验证为：`npm run typecheck`、本地 `npm test`、单次 `npm pack` 与
  `artifact-smoke --check`，以及在隔离 `DSH_HOME` / `HOME` / `XDG` 下对安装后的 RC
  tarball 做 DSH `0.3.0-rc.3` TUI 安装/启动、恢复三态与 PTY 烟测（本地 loopback
  mock/占位凭证，不调用真实模型，无 version exemption）。具体结果、日志与 tarball
  字节记录以任务日志和交付回报为准；本文档不预写未完成结论。
- **完整 CI 是发布硬门槛**：必须由精确 RC SHA 的 PR #129 run 证明 17/17 success
  （Linux 8、Windows 8、`rc5-characterization`）；红项保留证据并停，不自动 rerun。
  本说明不预写该 CI 已通过。
- **Windows / ConPTY 真机手工验收仍为待验证 / NOT_MEASURED**：本轮按指令不重测
  Windows，也不要求 Owner 为准备单重测；Linux/mock/CI 结果不构成真实 Windows 通过
  结论。Windows 上 PowerShell 身份探针不可用、健康无回答/zombie 与 ConPTY 命名管道
  拆窗重连维持既有待验证边界；Windows 10/11 特定终端与 IME 组合也不是全部覆盖。
- **其他边界**：其余 Linux Host 线本轮未在本地逐条重装；独立 registry/asset 字节读回
  在发布后完成前保持 **HOLD**；真实模型/付费服务未用于本地烟测；Windows Server 系列
  不在支持范围。

## 发布前门槛、拟用渠道与回退锚点

1. **待 Owner 明确批准**：本准备单不创建 tag、不创建 GitHub Release、不执行
   `npm publish`、不改 dist-tag、不合并 PR。
2. **CI 全绿**：精确 RC SHA 的完整 CI 17/17 success 后才允许碰 npm；红项即停，保留
   证据，不自动 rerun。
3. **顺序固定：先 GitHub，后 npm**：annotated tag `v0.9.2-rc.1` 指向经过测试的精确
   RC SHA 并推送 → GitHub **Pre-release**（`--prerelease`）→ `npm publish --tag next`。
   **只上 `next`**；不把 `latest` 指向 RC。
4. **读回校验**：读回 npm `dist-tags` 确认为 `latest` = `0.9.1`、`next` = `0.9.2-rc.1`；
   读回 `dsh-ssh-tui@0.9.2-rc.1` 的版本、shasum、integrity，把 registry tarball 与
   `.freeze/relay-0.9.2-rc.1-20261220/dsh-ssh-tui-0.9.2-rc.1.tgz` 逐字节比较；独立字节
   读回完成前保持 HOLD。
5. **回退锚点**：`latest` 始终未被 RC 修改；若需撤销 `next` 指向，执行
   `npm dist-tag add dsh-ssh-tui@0.9.1 next`（锚点 = 已发布 `0.9.1`），不删历史预发布；
   GitHub tag/Pre-release 保留证据；`npm unpublish` 只在 Owner 另行明确批准后使用
   （同版本 24 小时内不可重用）。完整步骤见 [release.md](release.md) 顶部。

## 历史留存与本地证据

- 旧 0.9.2 留存包 `.freeze/relay-0.9.2-20261219/dsh-ssh-tui-0.9.2.tgz`（SHA-256
  `2290bbaaecd68759a15d2035546df29b22b1913746692787f84a5769fe305884`）来自
  `032bb59`，原样保留不动；它不是本 RC，未改名/重打。
- 本准备单的本地证据归档到 `.freeze/relay-0.9.2-rc.1-20261220/`（tarball 副本、
  `SHA256SUMS`、RECORD 与验证日志）；该目录是**本地证据归档，不是正式冻结或发布**。
- 本轮未创建 tag / GitHub Release / npm 版本，未改 dist-tag，未合并 PR，未正式冻结，
  未重跑整条发布链，未自动 rerun CI。
