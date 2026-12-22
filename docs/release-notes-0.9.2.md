# 0.9.2 — 稳定版（2026-12-21）

> **稳定版发版说明（STABLE RELEASE NOTES）。** `0.9.2` 由已发布预发布 `0.9.2-rc.1`
> 转正，来源是 `release/relay-0.9.2-stable` 的冻结功能树（基线
> `ab32a81ae7aba3296e8f346df8dc1720e7ca7aac`，即已发布 `0.9.2-rc.1` 的提交），不是
> `main`。`0.9.2` 只更新版本/许可/发布文档与相应断言，**不改产品运行时代码、依赖、
> 锁定、兼容范围或 CI 矩阵**。
>
> 发布硬门槛：精确稳定 SHA 的完整 CI **17/17 success**（Linux 8 + Windows 8 +
> `rc5-characterization`）；红项保留证据并停，不自动 rerun，不发布。通过后只发布一次
> 已验的 `0.9.2` tgz（npm `latest`），再建 annotated tag `v0.9.2` 与 GitHub 正式 Release
> （非 prerelease）。发布读回、tarball 哈希与 registry/asset 独立字节比对记录在交付回执与
> `.dispatch/RELAY-092-STABLE-RESUME-REPORT.md`；本说明不预写未验证的 CI 或字节结论。

## 为什么有这个稳定版

`0.9.2-rc.1` 已于 2026-12-20 作为 GitHub Pre-release 与 npm dist-tag `next` 发布
（`latest` 当时保持 `0.9.1`）。Owner 于 2026-12-21 批准结束观察期并把 Relay 0.9.2 转正。
转正只把 package identity 从 `0.9.2-rc.1` 改为 `0.9.2`，继承 `main` 的 MITNC-1.0 许可并
补齐稳定版发版材料；不改写已发布的 `0.9.2-rc.1` tag、包、Release 或 dist-tag 历史。

## 本次功能范围（来自 0.9.2-rc.1）

- **会话恢复体验**：Picker 区分「可重新接入」「仅可回读历史」「待确认」；恢复启动状态
  分别显示重新接入仍在运行的 Host 或回读可用历史，身份/健康未核实时不猜成可接回，也
  不自动把历史变成新的活动会话。锁协议、idle-exit、Host 生命周期与诊断格式不变。
- **修复与测试**：断链探针用本机 loopback mock 的真实回合见证持久历史；Windows 会话
  恢复夹具不再向命名管道写残留 socket 文件；`<system-reminder>` 快照改为默认折叠的提示词
  卡片；恢复启动状态文案区分活 Host 重连与仅历史回读；`/doctor` 模块副本扫描到安装
  边界即停止；深 `DSH_HOME` 等测试环境敏感用例改为可复现夹具。断言强度保持不变。
- **不新增功能**：本转正不增加超出 `0.9.2-rc.1` 的功能，不改变 Host 兼容窗口、peer
  范围、依赖或 CI 矩阵。`main`（含 #131/#132 MITNC-1.0）**未合并**；PR #129 保持
  OPEN、DO NOT MERGE、不合并。

## 兼容窗口与边界

声明窗口保持**八条精确 Host** 的并集（不是无界 semver 窗口）：

```text
0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1 || 0.3.0-rc.2 || 0.3.0-rc.3
```

- `dsh.compatibility.dsh`、`dshReleases` 与全部 `@deepseek-ai/dsh-*` peer 精确枚举保持
  上述八条，不含任何新增或未声明的 Host。八条窗口之外（例如 0.3.0 的 alpha 或尚未声明
  的 rc）一律是 **NOT_ADMITTED**：不要因为「更新」替换 Host，也不要用 `--force` /
  `--legacy-peer-deps` 绕过 peer 解析。
- 默认开发线仍是 `0.2.2-rc.5`。本插件 `engines.node` 为 `>=24.9.0`；0.3.0 线 Host 自身
  要求 Node `^24.22.3 || >=26.13.1`，安装该线 Host 必须满足 Host 的 engines。
- 声明兼容不等于所有平台或终端组合都已实测：`EVIDENCE_LIMITED` 与 `NOT_MEASURED` 边界
  保持显式。Linux/mock 与 CI 结果不构成真实 Windows/ConPTY 手工通过结论。
- **Windows Server 系列（含 Server 2025）不在 `0.9.2` 支持范围。** 历史 Windows Server
  2025 question-wait 双换行 CI RED 仍保留，根因未明；不保证 Server 兼容性。
- **Windows Server family (including Server 2025) is outside the supported scope of
  `0.9.2`.** The historical Windows Server 2025 question-wait double-newline CI RED
  remains, with root cause unknown; Server compatibility is not guaranteed.
- 支持的桌面 Windows 范围为 Windows 10 / Windows 11 桌面版（Windows Terminal 或
  conhost）；真机 Windows 11 与特定终端/IME 组合仍为 `NOT_MEASURED`。本版不宣称支持
  原生 Windows 桌面之外的 Server 或未声明 Host。
- **版本断言与非目标**：不声称新增未发布 Host，不改写 `0.9.1` / `0.9.0` 及更早版本的
  历史证据；`0.9.2-rc.1` 保留为已发布预发布历史，旧 `0.9.2` 开发候选留存包保持原样、
  不改名/重打。

## 验证范围

- **本地验证（Linux，Node v24.24.0，工作区内）**：`npm ci --include=dev` 恢复锁定依赖；
  `tsc` 从项目 `node_modules/.bin/tsc` 解析（TypeScript 5.9.3）；`npm run typecheck`
  通过；`npm test`（`npm run build && node --test "tests/*.test.mjs"`）全绿；以干净提交
  单次 `npm pack` 产出 `dsh-ssh-tui-0.9.2.tgz`，运行 `scripts/artifact-smoke.mjs --check`
  并核对包内 `LICENSE` 为 MITNC-1.0、`package.json` 版本为 `0.9.2`、`license` 字段为
  `SEE LICENSE IN LICENSE`。
- **隔离 DSH 0.3.0-rc.3 烟测**：在隔离 `DSH_HOME`（工作区 `.tmp/` 内）对同一 tgz 执行
  默认安装、`--dump-config`、`version-exemptions {}` 检查无 `incompatible`/skip；恢复
  三态 smoke（本地 loopback，无真实模型）与 PTY 首启/重启 smoke。确切结果与日志见交付
  回报。
- **远端 CI 硬门**：精确稳定 SHA 的新 DO NOT MERGE PR 触发完整矩阵，必须
  **Linux 8 + Windows 8 + `rc5-characterization` = 17/17** 全部 success；红项保留证据
  即停，不自动 rerun、不发布。
- **未验证边界**：真实 Windows/ConPTY 手工验收仍为 `NOT_MEASURED`（本轮不要求用户重做
  Windows 人工测试）；真实模型/付费服务未用于本地烟测；其余 Linux Host 线未在本轮本地
  逐条重装；独立 registry/asset 字节读回仅在发布后完成并回执，完成前保持 **HOLD**。

## 许可

`0.9.2` 的原创内容许可继承 `main` 的 **MITNC-1.0（MIT + No Claude）**（#131 / #132）：

- `LICENSE` 逐字节替换为 `origin/main:LICENSE`；
- `package.json` 与 `package-lock.json` 根 `license` 字段为 `SEE LICENSE IN LICENSE`；
- README 双语 License 段说明 MITNC-1.0 的范围与第 2 节排除对象，保留此前授予的 MIT
  许可及第三方条款不变；这是源码公开许可证，不是 OSI 认可的开源许可证。

## 发布通道、读回与回退锚点

- **npm**：仅发布已验的 `dsh-ssh-tui-0.9.2.tgz` 到 `latest`（显式
  `--registry https://registry.npmjs.org/`）；确认 `latest` = `0.9.2`，`next` 保留
  `0.9.2-rc.1`，其它 dist-tag 保留；从 registry 下载 tarball 核对 size/SHA-256/SRI。
- **GitHub**：annotated tag `v0.9.2` 指向精确稳定 SHA；正式 Release（非 prerelease）
  附同一 tgz，读回附件并下载核对 SHA-256。不合并 PR #129 或新稳定 PR。
- **历史不变**：不重打/覆盖 `0.9.2-rc.1`，不改已发布 RC 的 tag/包/Release，不把预发布
  改挂 `latest`，不删 dist-tag，不自动 unpublish/回滚；发布结果不明先读回并如实报告。
