# DSH Relay

**A resilient terminal workspace for DeepSeek Harness.**
远端优先 · 可重连 · 就在终端里

[![npm](https://img.shields.io/npm/v/dsh-ssh-tui?style=flat-square&color=4b6fff)](https://www.npmjs.com/package/dsh-ssh-tui)
[![npm downloads](https://img.shields.io/npm/dm/dsh-ssh-tui?style=flat-square)](https://www.npmjs.com/package/dsh-ssh-tui)
[![CI](https://github.com/cyjyyd/dsh-ssh-tui/actions/workflows/ci.yml/badge.svg)](https://github.com/cyjyyd/dsh-ssh-tui/actions/workflows/ci.yml)
[![dshfind](https://dshfind.com/api/badge/cyjyyd/dsh-ssh-tui)](https://dshfind.com/zh/plugins/cyjyyd/dsh-ssh-tui?ref=badge)

**SSH 断了。会话还在。接回来继续。**

“Relay” 说的是这件事：**显示可以消失，会话不必跟着消失**。宿主进程活着，同一句命令接回来
就回到原来的会话 —— 转写、计划卡片、审批、排队中的消息都在原处。
这是远程优先的终端工作区，不只是“一个 SSH 风格的界面”。

> **断线时正在跑的那一轮会怎样？取决于 `/disconnect`：**
> 默认 `pause` —— **当前这一轮在窗口离开时停下**，会话本身不丢，接回来接着用；
> 显式设成 `continue` —— 当前这一轮在显示端离开后**继续在后台跑完**。
> 两种策略下宿主都不退出。演示动图用的是 `continue`（字幕里标了），别把它当成默认行为。

> **npm 包名没有变，安装命令也没有变。** 发布坐标仍然是 `dsh-ssh-tui`；
> `DSH Relay` 是产品展示名。见 [`docs/decisions/brand-dsh-relay.md`](docs/decisions/brand-dsh-relay.md)。

```bash
node --version                    # 插件下限 >= 24.9.0；本行 Host 0.3.0-rc.5 也要求 ^24.22.3 || >=26.13.1
npm i -g @deepseek-ai/dsh@0.3.0-rc.5
dsh --version                     # 应输出 0.3.0-rc.5（七条精确 Host pin 之一）
dsh plugin --profile tui add dsh-ssh-tui@0.9.3
dsh --profile tui
```

> **2026-12-27 状态更新（`RELAY-094RC1-LEGACY-SUNSET-CANDIDATE-01`）**：已发布 Stable `0.9.3`（2026-12-26，npm `latest` = `0.9.3`、`next` = `0.9.3-rc.2`，当前已发布 Stable 为 `0.9.3`）。本分支是未发布的 **prerelease 候选** `0.9.4-rc.2` 尚未发布（package identity `0.9.4-rc.2`；**prerelease 非 Stable**；不创建 tag/GitHub Release/npm 版本、不改 dist-tag；若未来获 Owner 另行批准，仅发布到 `next`，`latest` 保持 `0.9.3`）。本候选保留 `0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5` 与精确 `0.4.0-rc.1`、`0.4.0-rc.2` 共七条支持；已退役 `0.2.2-rc.1`..`0.2.2-rc.5`：`0.2.2` 用户继续显式固定已发布 `dsh-ssh-tui@0.9.3`（不承诺维护/安全更新）；旧 `0.9.3`、旧包、历史失败与 PR #143 原样保留，不动 registry、不 deprecate。`0.2.2` 退役不是 bug 修复、不使首存风险消失（旧 first-save 风险仍 OPEN）。下文标有 2026-12-26 及更早日期的通道读回是当时历史快照。

历史快照（2026-12-21 读回）：当时当前已发布的稳定版是 `0.9.2`（2026-12-21），覆盖八条精确 Host（`0.2.2-rc.1` … `0.2.2-rc.5` 与 `0.3.0-rc.1` / `0.3.0-rc.2` / `0.3.0-rc.3`）；上一稳定版 `0.9.1`（2026-12-15，六条精确 Host）为历史版本（[Release v0.9.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.1)），`0.9.0`（2026-11-26，九条精确 Host）与更早的 `0.8.6`（七个冻结 Host）、`0.9.0-rc.1`（2026-11-24）均为历史版本。`0.9.1-rc.1`（2026-12-07）、`0.9.1-rc.2`（2026-12-12）、`0.9.1-rc.3`（2026-12-13）与 `0.9.2-rc.1`（2026-12-20）已发布为 GitHub Pre-release（[rc.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.1-rc.1) / [rc.2](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.1-rc.2) / [rc.3](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.1-rc.3) / [0.9.2-rc.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.2-rc.1)）并保留为预发布历史；**截至本文档读回（2026-12-21）**，npm `latest` 指向 `0.9.2`、`next` 保留指向 `0.9.2-rc.1`；`0.9.2-rc.1` 是已发布预发布历史（package identity `0.9.2-rc.1`；此前 `0.9.2` 开发候选身份从未作为版本发布），`0.9.2` Stable 的 package identity 为 `0.9.2`。历史已知精确组合：`0.2.2-rc.5` + `0.9.2` 两者都要求 Node.js `>=24.9.0`；该 0.2.2 组合已不在本 `0.9.4-rc.2` 候选支持范围。不要省略 Host 版本，也不要把未准入的新 Host 当成默认；已发布 `0.9.2` 的八条精确 pin、历史 `0.9.3` 候选（继承已发布 `0.9.3-rc.2` 预发布，含 `0.3.0-rc.4` 与 `0.3.0-rc.5`）的十条声明窗口与 `NOT_ADMITTED` 边界见[兼容范围](#harness-本身仍在快速变化)。断开后接回来：`dsh --profile tui --resume`。

> **本候选分支的版本身份（2026-12-26，`RELAY-093-STABLE-FREEZE-01`，未发布正式候选）**：本隔离分支 `release/relay-0.9.3` 的 tracked package identity 为 `0.9.3`（未发布正式 `0.9.3` 候选；基于 exact RC.2 `4eccccf…`；**不是**已发布预发布 `0.9.3-rc.2`/`0.9.3-rc.1`，也不是旧未发布开发候选 `0.9.3-dev.rc5.1`；不创建 tag/GitHub Release/npm 版本，不作为 registry 安装源，不合并 `main`，不切生产）。**已发布通道区分**：npm `latest` = `0.9.2`（已发布 Stable），`next` = `0.9.3-rc.2`（已发布预发布）；本候选 `0.9.3` **尚未发布**（无 registry 条目），不修改 `latest`/`next` dist-tag、不发布。历史 `0.9.3-rc.2` 与 `0.9.3-rc.1` 观察、`0.9.3-dev.rc5.1` 证据属于各自候选，不能与本 `0.9.3` 证据混用。若未来经 Owner 另行批准发布，本候选的发布事务（含是否更新 `next` 与 `latest` 保留 `0.9.2` 的现状）需另行裁决；本单不执行发布。本候选相对 exact RC.2 只做发布身份/文档/断言收口，不改运行行为、默认值、持久化/兼容/权限、依赖范围或 CI 矩阵；边界见 [release-notes-0.9.3.md](docs/release-notes-0.9.3.md)。

> **当前通道（2026-12-26 只读实测）**：npm `latest` = `0.9.2`（已发布 Stable，2026-12-21）、`next` = `0.9.3-rc.2`（2026-12-24 已发布预发布，GitHub Pre-release release id `496010593` / asset `934067801`）；本候选 `0.9.3` 尚未发布（无 registry 条目），不修改 dist-tag。已发布预发布 `0.9.3-rc.2`（[Pre-release v0.9.3-rc.2](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.3-rc.2)）与 `0.9.3-rc.1`（[Pre-release v0.9.3-rc.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.3-rc.1)，2026-12-23 发布，release id `494046022` / asset `925925371`）及历史预发布 `0.9.1-rc.1` / `rc.2` / `rc.3` 和 `0.9.2-rc.1` 保留在 registry，不被覆盖或 unpublish。
> **通道现状（2026-12-23 只读实测；2026-12-21 历史读回）**：当时 npm `latest` = `next` = `0.9.2`（均已发布）；2026-12-21 历史读回时 `@latest` 指向已发布的 `0.9.2`
> （[Release v0.9.2](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.2)），`@next` 当时保留指向已发布的预发布 `0.9.2-rc.1`
> （[Pre-release v0.9.2-rc.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.2-rc.1)）。
> 本候选 `0.9.3` 尚未发布（无 registry 条目）；已发布预发布 `0.9.3-rc.2` / `0.9.3-rc.1` 与历史预发布 `0.9.1-rc.1` / `rc.2` / `rc.3` 和 `0.9.2-rc.1` 保留在 registry，不被覆盖或 unpublish。
> 预发布历史版本 `0.9.1-rc.1` / `rc.2` / `rc.3` 与 `0.9.2-rc.1` 仍在 registry，不被覆盖或 unpublish。
> 安装命令保持不变：`dsh plugin --profile tui add dsh-ssh-tui@latest` 或精确
> `dsh-ssh-tui@0.9.2`；需要预发布历史版本时仍可显式指定 `-rc.N`。

![重连演示：一轮正在流式输出时窗口关闭，宿主进程不退出，同一条命令接回来，这个会话还在原处；演示用 continue 策略，所以这一轮也在后台跑完了](docs/screenshots/reconnect.gif)

*实拍，不是摆拍：真 PTY、真宿主、真 SIGHUP、真 resume（`npm run screenshots:reconnect` 可重放）。
演示显式设了 `/disconnect continue`，所以画面上这一轮在窗口消失后跑完了；换成默认的 `pause`，
同一段会停在中断处，会话照样接得回来。*

English: [README.en.md](README.en.md)

---

## 已测，不是号称

<!-- bench:begin -->
在 100×20 下实测，每个动作 40 次取中位（`npm run bench`；本节由 `npm run bench:report` 生成，
不是手抄的）：

| 动作 | 毫秒 | 字节 | 寻址行 | 整屏清屏 |
|---|---|---|---|---|
| 流式输出时的一次重绘 | 1.47 | 501 | 3 | **0** |
| 等待卡片时钟走一格 | 1.06 | 465 | 3 | **0** |
| 报告屏翻一页（PgDn / PgUp） | 1.29 | 2457 | 17 | **0** |
| 菜单里移动一次光标 | 0.93 | 588 | 4 | **0** |
| 向导字段里打一个字符 | 0.20 | 140 | 1 | **0** |

五个动作合计 **0 次整屏清屏**。这条是这一版的性能承诺：不管终端多慢、链路多差，
画面按行增量重绘，不会因为一次 tick 把整屏重画一遍。
<!-- bench:end -->

跑法就是上面两条命令；这两条断言在 CI 的每一条腿上都会重跑（Linux 五条 Host 线、Windows 五条 ConPTY 线、外加一条 synthetic characterization 与 Linux/Windows 精确 0.4.0-rc.1 / 0.4.0-rc.2 target）。
链路上的承诺另有真 PTY 探针：断链重接、断线后宿主存活、带历史的 resume、以及"终端不回光标位置"
时的链路显示，各自一个脚本，全部在 CI 里跑（`npm run freeze` 会把它们列出来）。

**你在我们没覆盖过的终端上试过 DSH Relay 吗？**
[提一份终端兼容报告](https://github.com/cyjyyd/dsh-ssh-tui/issues/new?template=terminal-compatibility.yml) —— 不用读代码，填一张表就行，
结果会进 [`docs/terminals.md`](docs/terminals.md) 的「社区实测」区。

如果 DSH Relay 让你的远程会话更可靠了，
[给仓库点个 star](https://github.com/cyjyyd/dsh-ssh-tui) 能帮别的终端用户找到它。

## 30 秒开始

上面三条命令装好就进工作区。之后常用的几条：

恢复旧会话：

```bash
dsh --profile tui --resume
```

更新（跟随当前 stable；本次发布读回为 `0.9.2`，要可复现请用精确版本）：

```bash
dsh plugin --profile tui add dsh-ssh-tui@latest
```

> `dsh plugin` 由 profile 内的 pnpm 管理依赖。更新时请显式带版本或 `@latest`，否则已有 lockfile 可能继续沿用旧版本。

### 精确安装、升级与回退

quickstart 用精确版本；`@latest` 只在“跟随当前 stable”时使用，指针会随时间移动。

```bash
# 先确认 Node 与 Host 都在准入范围内
node --version
dsh --version

# 升级到当前已发布 Stable（显式 profile + 精确版本）
dsh plugin --profile tui add dsh-ssh-tui@0.9.3

# 回退示例：仍在本候选支持的 Host 内，换一条精确 Host pin
npm i -g @deepseek-ai/dsh@0.3.0-rc.3
dsh plugin --profile tui add dsh-ssh-tui@0.9.3
dsh --profile tui
```

`0.8.6` 与 `0.9.0` 是历史 Stable：`0.8.6` 只覆盖七个冻结 Host，不能与 `0.2.2-rc.4` / `0.2.2-rc.5` 组合；`0.9.0`（2026-11-26）覆盖九条精确 Host。换 profile 名即可；不要把生产 profile 的 `cordis.patch.yml` 手工改写来“修”版本，先让 `dsh plugin` 管理声明，再用 `/doctor` 看组合。

如果 `/doctor` / `/diag` 起不来：只收集失败命令的完整终端输出、`node --version`、`dsh --version`、profile 名与 Host/插件版本；Windows 的 Host stderr 在 `%USERPROFILE%\.dsh\tui-socks\`。不要上传 `env.cmd`、`.credentials.yaml`、token、真实生产 transcript、内网主机名或未脱敏的绝对路径；先把它们替换成 `REDACTED`。一段最小复现比整份生产日志有用。

Windows 用户见 [Windows 指南](docs/windows.md)。

---

## 为什么会有这个 TUI

DeepSeek Harness 已经有 Web、headless 和不断扩展的插件生态。

`dsh-ssh-tui` 不试图把浏览器搬进终端。

它解决另一类问题：

### 连接不可靠

SSH 会断、笔记本会合盖、网络会切换、跳板机会超时。

正在运行的回合不应该因为显示终端消失，就和整个 Harness Host 一起死亡。

`dsh-ssh-tui` 将 **Host 与显示端分离**：

```text
Harness session
      │
      ▼
   TUI Host
      │
      ├── 当前 SSH / terminal
      │
      └── 断线后重新 attach
```

忙碌中的 Host 可以在显示端离开后继续存在；重新连接后，同一条命令即可接回。

---

### 终端环境并不统一

Linux PTY、Windows ConPTY、SSH、旧控制台、不同 OSC / mouse / clipboard 能力，并不是同一种终端。

本项目不会假定：

```text
process.stdin/stdout == terminal == display == host
```

而是显式区分：

```text
Harness Host
    ↓
Display Transport
    ↓
Terminal Capability
```

TTY 是一种能力，不是宿主存在的前提。

这也是为什么在没有真实终端的 Host 中，插件应该**安全地不激活**，而不是让宿主一起崩掉。

---

### Harness 本身仍在快速变化

本项目把 **兼容性当成功能维护，而不是发版后顺便测试**。

当前声明窗口：

| DeepSeek Harness | 状态 |
|---|---|
| `0.2.2-rc.1` / `0.2.2-rc.2` / `0.2.2-rc.3` | ❌ 自 `dsh-ssh-tui 0.9.4-rc.2` 起退役（`dshReleases` 明确 `incompatible`，移出兼容范围/peers/CI 矩阵；历史 `0.9.2`/`0.9.3` 对 0.2.2 的支持证据保留，`0.2.2` 用户显式固定已发布 `dsh-ssh-tui@0.9.3`，不承诺维护/安全更新） |
| `0.2.2-rc.4` / `0.2.2-rc.5` | ❌ 自 `dsh-ssh-tui 0.9.4-rc.2` 起退役（同上；`0.2.2-rc.5` 的 Windows 尾换行 flake 历史仍记 `INCONCLUSIVE`，旧 first-save 风险仍 OPEN） |
| `0.3.0-rc.1` | ✅ `0.9.4-rc.2` 候选保留；`0.9.1-rc.3` 新增、随 `0.9.1` 与 `0.9.2` Stable 发布：上游 0.3.0 线 RC。**该 Host 自身要求 Node `^24.22.3 || >=26.13.1`**（插件下限仍是 `>=24.9.0`，但装这条 Host 必须满足 Host 的 engines）；Cordis `4.2.0` / plugin include+loader+group `1.2.0` / timer `1.3.0` / `schemastery 3.20.0`，单一 family strict graph；上游移除了声明式 agent 列表，本插件改走自己的 `ctx.agents` 创建路径 |
| `0.3.0-rc.2` | ✅ `0.9.4-rc.2` 候选保留；`0.9.2-rc.1` 新增、随 `0.9.2` Stable 发布：上游新 RC（tag `dsh-v0.3.0-rc.2`）。同样要求 Node `^24.22.3 || >=26.13.1`，Cordis `4.2.0` / plugin include+loader+group `1.2.0` / timer `1.3.0` / `schemastery 3.20.0`，单一 family strict graph；Linux 与 Windows 验证边界见 [session-recovery.md](docs/session-recovery.md) |
| `0.3.0-rc.3` | ✅ `0.9.4-rc.2` 候选保留；`0.9.2-rc.1` 新增、随 `0.9.2` Stable 发布：上游新 RC（tag `dsh-v0.3.0-rc.3`），同样要求 Node `^24.22.3 || >=26.13.1`。该 RC 把根依赖补丁位抬到 Cordis `4.2.1` / plugin include+loader+group `1.2.1` / timer `1.3.1` / `schemastery 3.20.1`（来自其 published peers，不是猜测），仍是单一 family strict graph；Linux 与 Windows 验证边界见 [session-recovery.md](docs/session-recovery.md) |
| `0.3.0-rc.4` | ✅ `0.9.4-rc.2` 候选（prerelease 未发布；继承已发布 `0.9.3-rc.2` 预发布）保留：上游 RC（tag `dsh-v0.3.0-rc.4`，commit `22a53e1`），同样要求 Node `^24.22.3 || >=26.13.1`。Cordis `4.2.1` / plugin include+loader+group `1.2.1` / timer `1.3.1` / `schemastery 3.20.1`（取自 rc.4 自身 published peers）；该 Host 允许 Bash 省略 `description`，本插件 tool-card 与结果语义已补结构断言；Linux 与 Windows 验证边界见 [session-recovery.md](docs/session-recovery.md) |
| `0.3.0-rc.5` | ✅ `0.9.4-rc.2` 候选（prerelease 未发布；继承已发布 `0.9.3-rc.2` 预发布）保留（本候选默认开发线）：`@deepseek-ai/dsh@0.3.0-rc.5`（官方 tarball 5,862,840 B，SHA-256 `ddae093c…b247d7`），同样要求 Node `^24.22.3 || >=26.13.1`。Cordis `4.2.1` / plugin include+loader+group `1.2.1` / timer `1.3.1` / `schemastery 3.20.1`，单一 strict family；该 Host 允许 PowerShell 省略 `description`（本插件 rc.5 定向 tool-card/结果语义与 foreground timeout → background 状态已补断言）；Linux 与 Windows 验证边界见 [session-recovery.md](docs/session-recovery.md) |
| `0.4.0-rc.1` | ✅ `0.9.4-rc.2` 候选（prerelease 未发布，非 Stable）保留的精确目标：`@deepseek-ai/dsh@0.4.0-rc.1`（tag `dsh-v0.4.0-rc.1`，commit `a27af8b2…81bc`；官方 tarball 5,999,217 B，SHA-256 `eaf28241…d6ce`）；Node `^24.22.3 || >=26.13.1`；Cordis `4.3.0` / plugin include+loader+group `1.3.0` / timer `1.4.0` / `schemastery 3.21.0`，单一 strict family；不扩大到任意其它 `0.4.x`；Linux 与既有 Actions Windows 定向 target 边界见交付报告 |
| `0.4.0-rc.2` | ✅ `0.9.4-rc.2` 候选（prerelease 未发布，非 Stable）新增精确目标：`@deepseek-ai/dsh@0.4.0-rc.2`（tag `dsh-v0.4.0-rc.2`，commit `29eacede…ffd`；官方 tarball 6,000,535 B，SHA-256 `133eac8e…6c07`）；Node `^24.22.3 || >=26.13.1`；Cordis `4.3.0` / plugin include+loader+group `1.3.0` / timer `1.4.0` / `schemastery 3.21.0`，单一 strict family；不扩大到任意其它 `0.4.x`；Linux 与既有 Actions Windows 定向 target 边界见交付报告 |
| `0.2.1-rc.5` / `0.2.1-rc.2` / `0.2.0-rc.1` / `0.2.0-rc.2` | ❌ 自 `dsh-ssh-tui 0.9.1-rc.3` 起摘除（`dshReleases` 明确表态 `incompatible`，仍给出确定性拒绝而不是沉默） |
| `0.3.0-rc.5` | ✅ **默认开发线**：提交的 manifest 与锁安装它，默认 Linux leg 跑全量探针；Windows ConPTY leg 覆盖 `0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4` 与 `0.3.0-rc.5`；精确 `0.4.0-rc.1` / `0.4.0-rc.2` 分别由 Linux+Windows `rc1-target` / `rc2-target` 覆盖；`0.2.2-rc.1`..`0.2.2-rc.5` 已退役且无正向 CI leg |
| `0.1.7` 整线（含 `0.1.7-rc.1` / `0.1.7-rc.2`） | ❌ 自 `dsh-ssh-tui 0.8.4-rc.1` 起摘除（`dshReleases` 明确表态 `incompatible`） |
| `0.1.5` 及更早 | ❌ 自 `dsh-ssh-tui 0.8.0` 起不再支持 |

声明范围：

```text
0.3.0-rc.1 || 0.3.0-rc.2 || 0.3.0-rc.3 || 0.3.0-rc.4 || 0.3.0-rc.5 || 0.4.0-rc.1 || 0.4.0-rc.2
```

精确依赖矩阵：本插件根 peer `@deepseek-ai/cordis` 为 `4.2.0 || 4.2.1 || 4.3.0`（0.3.0-rc.1 / rc.2 实际需要 `4.2.0`，rc.3/rc.4/rc.5 需要 `4.2.1`，`0.4.0-rc.1` / `0.4.0-rc.2` 需要 `4.3.0`；已退休 0.2.2 专用的 `4.1.0` 移出）；15 个 `@deepseek-ai/dsh-*` peer（`dsh-agent`、`dsh-agent-default-model`、`dsh-agent-loop`、`dsh-agent-preset`、`dsh-agent-preset-registry`、`dsh-cmdline`、`dsh-commands`、`dsh-credentials`、`dsh-llm`、`dsh-session`、`dsh-session-persistence`、`dsh-settings`、`dsh-subagent`、`dsh-user-approval`、`dsh-user-questions`）与 `dsh.compatibility.dsh` 均为上面的七条精确并集；`dshReleases` 对七条为 `compatible`，其余历史线（含已退役的 `0.2.2-rc.1`..`0.2.2-rc.5`）显式为 `incompatible`（不沉默接受），profile 仅 `tui`。默认开发线 `0.3.0-rc.5` 的依赖为 `commander` 与 `@deepseek-ai/schemastery 3.20.1`。`0.2.2` 用户继续显式固定已发布 `dsh-ssh-tui@0.9.3`（不承诺维护/安全更新）。完整逐 Host 矩阵与验证边界见 [session-recovery.md](docs/session-recovery.md) 与历史 [release-notes-0.9.3.md](docs/release-notes-0.9.3.md)。

这是精确并集，不是无界 semver 窗口。Node.js 最低版本为 `>=24.9.0`；0.3.0 线 Host 自身要求 `^24.22.3 || >=26.13.1`。**历史快照（2026-12-21 读回）：当时当前已发布的稳定版是 `0.9.2`（2026-12-21），覆盖八条精确 Host（`0.2.2-rc.1` … `0.2.2-rc.5` 与 `0.3.0-rc.1` / `0.3.0-rc.2` / `0.3.0-rc.3`）**；`0.9.1`（2026-12-15，六条精确 Host）、`0.9.0`（2026-11-26，九条精确 Host）、`0.8.6`（七个冻结 Host）和 `0.9.0-rc.1`（2026-11-24）均为历史版本。已发布 `0.9.2` 的八条 Host 线保留**已发布范围内的有限技术准入（qualified technical admission，`EVIDENCE_LIMITED`）**；历史 `0.9.3` 候选声明窗口为十条精确 Host（含已声明 `0.3.0-rc.4` 与 `0.3.0-rc.5`）；本 `0.9.4-rc.2` 候选（prerelease 未发布，非 Stable）声明窗口为七条精确 Host（`0.3.0-rc.1` / `0.3.0-rc.2` / `0.3.0-rc.3` / `0.3.0-rc.4` / `0.3.0-rc.5` / `0.4.0-rc.1` / `0.4.0-rc.2`），`0.2.2-rc.1`..`0.2.2-rc.5` 已退役为 `incompatible`，不等于所有终端/平台组合都已实测。2026-12-27 只读读回当前已发布 Stable 为 `0.9.3`（2026-12-26），`latest` = `0.9.3`、`next` = `0.9.3-rc.2`。2026-11-26 发布读回时 npm `latest` / `next` 均为 `0.9.0`；2026-12-07 `0.9.1-rc.1` 发布后 `latest` 保持 `0.9.0`、`next` 指向 `0.9.1-rc.1`；2026-12-13 `0.9.1-rc.3` 发布后 `latest` 保持 `0.9.0`、`next` 指向 `0.9.1-rc.3`；2026-12-15 `0.9.1` 发布读回时 `latest` / `next` 均为 `0.9.1`（2026-12-19 只读复核一致）；2026-12-20 `0.9.2-rc.1` 发布读回时 `latest` 保持 `0.9.1`、`next` 指向 `0.9.2-rc.1`；2026-12-21 `0.9.2` 发布读回时 `latest` = `0.9.2`、`next` = `0.9.2-rc.1`。这些是读回快照，不是永久指针承诺。最终独立 registry/asset 字节读回仍为 HOLD，不能把发布回执当作独立字节验证。
> **2026-12-23/24 已发布预发布**：`0.9.3-rc.1`（2026-12-23 发布，GitHub Pre-release，release id `494046022` / asset `925925371`，tag object `f7193594…`）与 `0.9.3-rc.2`（2026-12-24 发布，GitHub Pre-release，release id `496010593` / asset `934067801`，tag `v0.9.3-rc.2` peel `4eccccf…`）均已发布为预发布历史（[v0.9.3-rc.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.3-rc.1) / [v0.9.3-rc.2](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.3-rc.2)）；`0.9.3-rc.2` 进入 npm `next`（`latest` 保持 `0.9.2`）。本候选 `0.9.3` 尚未发布。

**已发布预发布是 `0.9.1-rc.1`（2026-12-07）、`0.9.1-rc.2`（2026-12-12）、`0.9.1-rc.3`（2026-12-13）与 `0.9.2-rc.1`（2026-12-20）（GitHub Pre-release，已发布并保留在 registry；`0.9.2-rc.1` 发布时只进入 `next`，`latest` 保持 `0.9.1`）；当前已发布 Stable 是 `0.9.2`（2026-12-21，由 `0.9.2-rc.1` 转正，package identity `0.9.2`），`latest` = `0.9.2`、`next` = `0.9.2-rc.1`。已发布 `0.9.2-rc.1` 的 package identity 保持 `0.9.2-rc.1`，已发布 `0.9.1` 的 package identity 保持 `0.9.1`，已发布 `0.9.0` 的 package identity 保持 `0.9.0`**；此前 `0.9.2` 开发候选身份从未作为版本发布，旧留存包保持原样。本分支七条精确 pin 之外（例如 0.3.0 的 alpha 或尚未声明的 rc；已退役 `0.2.2-rc.1`..`0.2.2-rc.5`；已发布 `0.9.2` 仍为八条）一律是 **NOT_ADMITTED**：不要因为“更新”就替换 Host，也不要用 `--force` / `--legacy-peer-deps` 绕过 peer 解析。

> **⚠️ Windows Server 不在 `0.9.2` 支持范围**
>
> **Windows Server 系列（含 Server 2025）不在 0.9.2 支持范围。历史 Windows Server 2025 question-wait 双换行 CI RED 仍保留，根因未明；不保证 Server 兼容性。**
>
> **Windows Server family (including Server 2025) is outside the supported scope of 0.9.2. The historical Windows Server 2025 question-wait double-newline CI RED remains, with root cause unknown; Server compatibility is not guaranteed.**
>
> 原始 RED：[Actions 44881356855 / job 136777141174](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/44881356855/job/136777141174)。独立 bounded D5 审计：[PR #89 comment 7090676703](https://github.com/cyjyyd/dsh-ssh-tui/pull/89#issuecomment-7090676703)。Server 兼容性只可能按新反馈/新测试另行调查，不是 0.9.2 的发布承诺或阻塞项。
>
> **支持的桌面 Windows 范围**：Windows 10 / Windows 11 桌面版，使用 Windows Terminal 或 conhost。Windows 10 仅在既有 CI / 真机范围内做**有界实测**，不等于所有 Windows 10 配置通过。CI 在 GitHub Windows runner 的 ConPTY 上覆盖五条 Host 线（`0.3.0-rc.1`..`0.3.0-rc.5`；`0.4.0-rc.1` / `0.4.0-rc.2` 另有双端 target）；该 runner 是测试基础设施，不构成对 Windows Server 的支持。真机 Windows 11、特定终端/IME 组合仍为 `NOT_MEASURED`，本版本不声称“所有桌面 Windows 组合都已通过”。

#### Search 出口与计费边界（0.9.2 已发布版本）

rc.5 的 DeepSeek 模型路由（`deepseek-official` / `deepseek-account`）默认走 **Messages Search**；其他路由或没有模型请求时可选择 **Search API**。`llm-deepseek.baseURL` 只是模型网关，**不会自动约束搜索端点**。legacy Messages Search 使用独立的 `web-search-deepseek.baseURL` / `DEEPSEEK_SEARCH_BASE_URL`（官方默认 `https://api.deepseek.com/anthropic/v1/messages`）和对应密钥；Search API 则使用其自身来源（source）的 origin 与 key，不继承模型网关。

搜索请求可能被上游单独计费，但 Relay 的 token 统计只汇总对话 turn 的 usage；辅助搜索请求事件不携带 usage，也不进入 `/status` 的 Relay totals。相关测试只使用 fake key、loopback/mock HTTP 和 `fetch` tripwire，**不会向真实官方或网关发起请求**。

发布前会针对支持线重新安装依赖并运行类型检查、测试和真实终端探针。

不是：

> “安装没有报错，所以应该能用。”

而是尽量回答：

> **“这个 Harness 版本、这个 Host、这个终端路径，我们实际验证过什么？”**

---

## 同一个 Harness，终端里看到完整过程

官方 headless 很适合一次性任务：

```bash
dsh --profile headless "..."
```

它完成任务后将最终回复写到 stdout。

如果你需要持续观察思考、工具、diff、子代理、计划和审批，则可以进入 TUI。

下面是同一个任务：

![官方 headless stdout 对照 dsh-ssh-tui](docs/screenshots/compare.png)

在 TUI 中：

- reasoning 可折叠、可实时展开；
- 工具调用以卡片呈现；
- edit 显示 git 风格 diff；
- 子代理独立显示；
- plan / approval / ask-user 直接进入交互界面；
- 模型输出持续流式显示，而不是等整个任务结束。

---

## 为弱网而设计

TUI 使用纯 ANSI 和增量重绘，不依赖浏览器或重量级远程 UI。

下面是在 **2 kB/s** 限速下回放真实绘制事件：

![2 kB/s SSH 上的增量绘制](docs/screenshots/slow-link.gif)

该样例可以直接复现：

```bash
npm run screenshots:slow
```

对应数据保存在：

```text
docs/screenshots/slow-link.json
```

目标不是做一个网络 benchmark。

目标是确保：

> **链路越差，界面可以降级；任务本身不能跟着失去可用性。**

---

## 核心能力

### Terminal-native workspace

- 纯 ANSI 渲染；
- Markdown、标题、列表、引用、代码块；
- 工具卡片与 git 风格 diff；
- reasoning 折叠与实时查看；
- plan / approval / ask-user-question；
- 子代理独立状态卡；
- 状态行按一眼扫读的顺序回答五个问题：链路健康、正在做什么、tok/s、额度余量、上下文占用（宽度不够时按优先级逐项收敛，窄屏更简洁而不是更拥挤）；轮数 / 步数 / 模型时间 / 工具时间 / 缓存命中移出常驻行，仍可在 `/status` 与 `/diag` 查看；
- `/model`、`/mode`、`/submodel` 等 Harness 能力直接进入终端。

### Session continuity

- `--resume` 历史会话选择；
- SSH / terminal 断开后重新 attach；
- 一个 session 只允许一个写 Host；
- 新窗口接管时旧显示端有明确退出语义；
- Host 异常退出后可以从 Harness 日志恢复。

### Terminal capability handling

- truecolor / 256 / 8 / no-color；
- Windows Terminal / ConPTY；
- OSC 52 clipboard 能力判断；
- mouse / hyperlink / terminal title 能力控制；
- UTF-8 不可用时 ASCII fallback；
- `DSH_TUI_LINE_MODE=1` 纯行模式，可用于 `tee`、日志和屏幕阅读器。

### Safety and diagnostics

- `/doctor`：检查 profile、依赖和 Harness 组合；
- `/diag`：检查当前 Host、显示通道和 terminal capability；
- `/approval auto`：自动处理明确安全或明确危险的操作；
- 无法确定的动作仍回到用户审批；
- Host / terminal 不满足运行条件时尽量 fail-safe，而不是破坏宿主；
- 失败诊断远端交接默认关闭；显式启用后只上传元数据包，见 [docs/diagnostics.md](docs/diagnostics.md)。

---

## SSH 断了之后

如果只是空闲状态断开，Host 会退出，之后从持久化会话恢复即可。

如果模型正在：

- reasoning；
- 回复；
- 调工具；
- 运行子代理；

TUI 可以保留 Host，并允许重新接入（保留的是**宿主**；这一轮本身是否在断线期间继续跑，看
[`/disconnect`](#ssh-断了之后) 的策略）。

```bash
dsh --profile tui --resume
```

或者指定会话：

```bash
dsh --profile tui --resume <session-id>
```

默认策略下，断线会避免无人值守地继续执行需要用户交互的工作。

如果明确希望当前回合在 SSH 断开后继续：

```text
/disconnect continue
```

重新连接后再 attach 即可。

选择器会明确区分恢复情形：同一仍存活的 Host 标「可重新接入」（被另一个窗口占用时标
「已占用」并先确认接管）；Host 已退出、重启或被更换标「仅可回读历史」，只从持久化日志
回读，不会误接旧进程；身份或健康状态未核实标「待确认」，不会猜成可接回，也不会自动把
历史变成新的活动会话。详见 [会话恢复状态](docs/session-recovery.md)。

`0.9.3` 候选线（未发布；继承已发布 `0.9.3-rc.2` 预发布；F1–F3 只读状态沿用已发布 `0.9.3-rc.1` 候选线）在以上四种恢复状态之外增加独立状态徽标：
Picker 行可显示「忙 · 已断线」「等待用户」「仅历史」「待确认」「状态未知」，不改变
原恢复文案、接管确认、排序/筛选/分页/按键或历史回读动作；`/status` 追加经过核实的
任务/回合状态、回合开始时间、耗时、最近活动、待答问题、活动子代理与来源/信任层级。
旧 Host 缺能力或字段不健康时明确显示「未知」，不伪造进度百分比，也不把历史当作在线。
`0.9.3` 候选线（未发布；继承已发布 `0.9.3-rc.2` 预发布；F4，沿用已发布 `0.9.3-rc.1` 候选线）另把 `/notify` 从断线提问通知扩展为**可选**后台生命周期事件通知：`/notify events` 查看开关；`/notify events completed failed waiting` 显式开启「回合完成 / 回合失败 / 等待用户」三类事件（别名 `error`、`waiting-user`；也可用逗号分隔）；`/notify events off` 关闭三类开关；`/notify off` 关闭目标与事件开关。三类新增项**默认全部关闭**，旧配置（只有 `ssh-tui.notify` 命令）和既有提问通知语义保持不变，旧配置迁移后缺字段仍视为关闭；`/notify mail|smtp|local ...` 也只配置目标，不会隐式开启事件。事件基于 F1 同一只读 Host 生命周期模型并区分单个 turn 与 task/Host 状态，仅在无人接入（后台）时通知；同一 turn / 同一等待状态只通知一次，状态轮询、重复事件、断线重连与历史重放都不会重发已通知事实（重连后可继续通知后续新事实）。通知只包含稳定标识/状态/时间/计数（session id、turn 编号、task/turn 状态、安全 outcome token、ISO 时间、待答问题/子代理计数与 resume 命令），不包含提示词、提问原文、工具参数、错误文本、完整路径、凭据/密钥或私有日志；开启最小 `waiting` 事件时，等待中的提问由该脱敏事件承担而非旧提问正文，未开启时旧提问正文仍按原语义发送。旧 question 通知沿用既有环境兼容：继承 `process.env` 中已配置的 `DSH_TUI_NOTIFY_SMTP_USER` / `DSH_TUI_NOTIFY_SMTP_PASSWORD` 与其它同前缀 transport 参数，仅覆盖本次提问事实与显式 SMTP；生命周期事件仅剥离已知旧 question/lifecycle payload 字段，仍保留用户已配置的既有 transport/SMTP 回退与显式覆盖（支持边界见 [docs/remote-ops.md](docs/remote-ops.md)）。发送异步且沿用既有 shell 命令后端（无内置 Slack/邮件服务、无公网入口、无自动审批、无第二 session writer）；子进程启动失败、超时或非 0 退出只记录到 Host stderr 并在 `/notify` 状态显示最近一次结果，不影响回合结果、UI 或连接。完整规则见 [docs/remote-ops.md](docs/remote-ops.md)。

完整生命周期、锁、接管、链路探测与 idle-exit 规则：

[Remote Operations](docs/remote-ops.md)

---

## Windows

Windows 不是“顺便能跑”的平台。

本项目对 Windows 单独处理：

- ConPTY 输入与终端能力；
- Host / display 生命周期；
- Windows Terminal 与传统控制台差异；
- UTF-8 / ASCII fallback；
- named pipe display transport；
- terminal close / reconnect；
- Windows CI 与真实终端探针。

安装方式与 Linux 相同：

```powershell
npm i -g @deepseek-ai/dsh@0.3.0-rc.5
dsh --version
dsh plugin --profile tui add dsh-ssh-tui@0.9.3
dsh --profile tui
```

**Windows 验收边界（Windows Terminal 经 SSH vs 本机原生 ConPTY）**：两条路径不是同一种验收。① **本机原生 ConPTY**：在 Windows Terminal / PowerShell 中直接运行 `dsh --profile tui`，Host 经隐藏 PowerShell + ConPTY 和命名管道运行；CI 的 `test-windows` 五条 leg 只在 GitHub Windows runner 的原生 ConPTY 上覆盖五条 Host 线（`0.3.0-rc.1`..`0.3.0-rc.5`；`0.4.0-rc.1` / `0.4.0-rc.2` 另有 Linux/Windows `rc1-target` / `rc2-target`）（单元套件、packed-artifact smoke、unmodified-pack 单 Cordis、真实 PTY 探针、含 `--picker-enter` 真实 Picker Enter 接回同一 Host），该 runner 是测试基础设施，不构成 Windows Server 支持，也不替代真机验收。② **Windows Terminal 经 SSH 到远端**：`ssh host` 后在 Linux Host 上运行 `dsh --profile tui`，远端走 Linux PTY + SSH relay，Windows Terminal 只承担客户端终端能力，不经过本机 ConPTY/隐藏 PowerShell/Host 命名管道；CI 不能证明这条真机组合。③ **真人 Windows Terminal SSH 长任务验收**：2026-12-23 Owner 在 Windows Terminal 经 SSH 到 Linux Host `0.3.0-rc.4` 上对冻结 dev `0.9.3` artifact 完成核心 1–6 PASS（同一长任务约 1m28s、断开 22s、小范围）；Linux 隔离 mock 160/160。该结果属于冻结 dev artifact 字节，**rc.1 RC bytes（`0.9.3-rc.1`）尚未真人测试**，已发布预发布 rc.2 `0.9.3-rc.2` 与本未发布正式候选 `0.9.3` 亦未做真机 Windows 测试，不冒充已测；Windows 11、特定终端/IME 组合与真人额外通知项仍为 `NOT_MEASURED`；Windows 首存间歇继续 `OPEN`（最终 CI 未复现，不宣称根因已修）。`node scripts/tui-mock-probe.mjs --picker-enter` 是独立的真实 Picker Enter 场景，Linux 与 Windows 隔离探针 lane 都保留它，**不用 direct `--resume` 或逻辑 `stepPicker` 覆盖替代**。

完整说明：

[在 Windows 上使用](docs/windows.md)

---

## 官方 Harness Desktop

> ⚠ **不要把本插件加进 Desktop（或 `web`）profile。** 这不是"装了没用"，是**会让应用崩**：
> Desktop 的宿主命令行走的是 web app 的语法（它传 `--no-open`），而命令行在 dsh 里没有仲裁——profile 里每个 app
> 都会用**自己的**语法解析同一份 argv，遇到不认识的旗标直接退出进程。0.8.2 起本插件的 startup 行会在识别到
> "这条命令行不属于我"（Desktop 启动器，或 web app 已接管）时**不认领**它；0.8.1 及更早则会以
> `error: unknown option '--no-open'` 让宿主退出 1，应用随即报 `dsh desktop host exited with 1` 并崩。
> 万一已经加进去了：从 `profiles\desktop\cordis.patch.yml` 里删掉 `ssh-tui-startup` / `ssh-tui` /
> `ssh-tui-routes` / `ssh-tui-subagent` 四行（或从备份恢复该文件），应用立刻恢复。

官方 Desktop 是 GUI 应用，本身**不需要这个 TUI**。

Desktop 内部的 Harness Host 和真正的 console runtime 也不是一回事。

当前 Desktop 启动链没有为终端插件提供真实 TTY，因此：

```text
Desktop Host
    │
    ├── Harness services
    │
    └── no real terminal
```

在这种环境中，`dsh-ssh-tui` 会识别缺少 terminal capability，并保持惰性：

- 不创建显示 Host；
- 不获取 TUI session lock；
- 不挂终端相关 timer；
- 不启动 update check；
- 不应该因为插件无法绘制 TUI 而让 Desktop Host 一起失败。

如果你希望使用终端界面，请安装真正的 CLI，并从真实终端启动：

```bash
npm i -g @deepseek-ai/dsh@0.3.0-rc.5
dsh --profile tui
```

Desktop / no-TTY Host 的诊断与上游问题记录：

- [Desktop compatibility](docs/desktop.md)
- [Upstream desktop report](docs/upstream-desktop-report.md)

> Desktop-safe 不等于“把 TUI 嵌进 Desktop GUI”。  
> 前者是 Host compatibility；后者需要宿主提供合适的 display transport。

---

## Host、Display、Terminal

项目目前遵循一个简单原则：

```text
             ┌──────────────┐
             │ Harness Host │
             └──────┬───────┘
                    │
              session / events
                    │
             ┌──────▼───────┐
             │   TUI Host   │
             └──────┬───────┘
                    │
             display transport
                    │
        ┌───────────┴───────────┐
        ▼                       ▼
   real TTY / SSH           stdio relay
        │
        ▼
 terminal capability
```

这带来几个约束：

1. **Host 的生命周期不应由某一个显示窗口决定。**
2. **没有 TTY 不等于 Harness Host 不合法。**
3. **终端能力必须检测或明确声明，不能凭平台名称猜。**
4. **掉线、resize、terminal close 都是正常生命周期事件，而不是异常世界。**
5. **兼容性需要可测试，而不是依赖“在作者机器上能跑”。**

维护者侧的生命周期与平台设计：

- [Platform notes](docs/platform.md)
- [Terminal capability matrix](docs/terminals.md)

---

## 适合谁

推荐使用 `dsh-ssh-tui`，如果你经常：

- SSH 到服务器上写代码；
- 通过公司跳板机工作；
- 使用远程开发机 / 测试机；
- 网络延迟高或连接偶尔中断；
- 需要 Windows Terminal / ConPTY；
- 希望 Harness 更新后仍有明确兼容边界；
- 更在意 session continuity 和终端可靠性，而不是浏览器级视觉能力。

如果只跑一次任务并获取最终文本：

```bash
dsh --profile headless "..."
```

通常更加简单。

如果需要浏览器富交互，则继续使用 Harness Web / Desktop。

它们解决的是不同问题。

---

## 常用命令

```bash
# 启动
dsh --profile tui

# 恢复 / 接入会话
dsh --profile tui --resume

# 更新
dsh plugin --profile tui add dsh-ssh-tui@latest

# 卸载
dsh plugin --profile tui remove dsh-ssh-tui
```

TUI 内：

```text
/doctor
/diag
/model
/mode
/submodel
/status
/disconnect
/approval
```

---

## 排障

优先运行：

```text
/doctor
```

检查 profile / Harness / plugin 组合。

当前会话、Host、显示端或 terminal capability 有问题：

```text
/diag
```

Windows：

[docs/windows.md](docs/windows.md)

SSH、掉线、Host 生命周期：

[docs/remote-ops.md](docs/remote-ops.md)

Desktop：

[docs/desktop.md](docs/desktop.md)

终端能力：

[docs/terminals.md](docs/terminals.md)

底层平台设计：

[docs/platform.md](docs/platform.md)

提交 issue 时，建议同时附上 `/doctor` 与 `/diag` 输出。

---

## 可选：SuperGrok / X Premium

如果已经有 SuperGrok / X Premium，可以使用独立插件：

[dsh-llm-xai-oauth](https://github.com/cyjyyd/dsh-llm-xai-oauth)

安装到当前 TUI profile：

```bash
dsh plugin --profile tui add dsh-llm-xai-oauth@latest
```

它和本 TUI 独立：headless、Web 或其它 profile 也可以使用。

---

## Development

```bash
git clone https://github.com/cyjyyd/dsh-ssh-tui.git
cd dsh-ssh-tui

npm install
npm run build
npm test
```

两条不跑"有没有坏"、而跑"有没有守住"的命令：

```bash
npm run freeze   # B2 冻结：八条不变量 + 七条退役路径（unclassified / live source rows / …）
npm run bench    # 性能基线：流式 / 等待 / 报告翻页 / 菜单移动 / 向导打字，并断言都不整屏重画
```

真实终端、断线与平台行为由额外 probe 覆盖。

项目的目标不是让模拟测试代替终端，而是让：

```text
unit / contract tests
        +
real terminal probes
        +
cross-platform CI
```

共同定义“支持”。

---

## Documentation

| 文档 | 内容 |
|---|---|
| [windows.md](docs/windows.md) | Windows 安装、终端与排障 |
| [remote-ops.md](docs/remote-ops.md) | SSH、断线、attach、Host 生命周期 |
| [diagnostics.md](docs/diagnostics.md) | 失败诊断包的安全远端交接（mTLS、加密、重试/回滚） |
| [desktop.md](docs/desktop.md) | 官方 Harness Desktop / no-TTY Host |
| [platform.md](docs/platform.md) | 平台生命周期设计与维护者约束 |
| [release.md](docs/release.md) | 发版流程（硬性规则）与发布前人工门槛 |
| [terminals.md](docs/terminals.md) | Terminal capability 与兼容矩阵 |
| [upstream-desktop-report.md](docs/upstream-desktop-report.md) | 可复现的上游 Desktop 问题记录 |

---

## Project philosophy

这个项目最初是为 SSH、跳板机和弱网环境做的。

这些环境迫使它很早就面对一些桌面应用容易忽略的问题：

- 如果窗口消失，谁拥有 session？
- 如果网络断了，正在运行的任务怎么办？
- 如果没有 TTY，插件应该怎么退出？
- 如果 Windows 和 POSIX 的进程生命周期不同，谁负责 Host？
- 如果终端说自己支持某种能力，但实际上不支持，谁承担后果？
- 如果 Harness 明天换一个 Host，UI 是否必须全部重写？

因此现在更准确的定义不是：

> 一个 SSH 专用 TUI。

而是：

> **一个把 SSH 当作最严苛真实环境之一来设计的 DeepSeek Harness terminal frontend。**

SSH-first.

Host-aware.

Reconnectable.

Compatibility-tested.

---

## License

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)

本项目有权重新授权的原创内容采用 [MIT + No Capture（MITNC-1.1）](LICENSE)。这是一份源码公开许可证，不是 OSI 认可的开源许可证。`NC` 指 No Capture，不是 Creative Commons NonCommercial。除 `LICENSE` 第 2 节定义的 Excluded Party 外，其他使用者仍可依条款使用、修改和分发。

第 2 节按许可正文定义排除对象（具体以许可正文为准），并对这些对象保留文本和数据挖掘等权利。独立的非排除被许可人可为自身非排除目的向第三方 AI 服务发送作品；该服务仅可进行许可正文限定的处理，不会因此取得超出该范围的权利。

此前授予的 MIT 许可及第三方条款不变。已按 MITNC-1.0 发布的副本仍适用其当时附带的许可文本。此许可不等于技术访问封锁。参见 [MITNC 上游说明](https://github.com/the-shop/mitnc)。
