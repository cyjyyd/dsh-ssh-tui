# 0.9.1-rc.1 — 已发布预发布（2026-12-07）/ 历史

> **HISTORICAL PUBLISHED PRERELEASE.** `0.9.1-rc.1` 已于 2026-12-07 发布：
> GitHub Pre-release（release id `471935812`，published `2026-12-07T07:21:41Z`）
> 与 npm `dsh-ssh-tui@0.9.1-rc.1`（dist-tag `next`；`latest` 保持 `0.9.0`）。
> 本文档保留发布准备阶段原文，并补充发布后的实际读回；不重写已发布工件。

## 发布回执（发布后读回）

- GitHub：`v0.9.1-rc.1`，release id `471935812`，Pre-release，published
  `2026-12-07T07:21:41Z`。
- tag：annotated tag object `4a4def4f9dba5a562c7fe08625cefa529daecab9`，指向 commit
  `c14e01a79d2379a3b7d7163d81877243769012cc`。
- npm：`dsh-ssh-tui@0.9.1-rc.1`，shasum `88bfe939a183a5dffb8889b9860526c50d3b2184`，
  integrity `sha512-25FUxZFDjEh/YmannMLrPbjnB8NiGKuNowWJTe80eB1AJt1W/jrCGfeKqdiIec7hQW+XRvt8CisCT+K2ZAsZow==`，
  306 files。
- dist-tags 读回：`latest` = `0.9.0`，`next` = `0.9.1-rc.1`。
- **已知遗留**：npm 工件 `gitHead` 为 `7d8bb62681ad0e798bef36cef9df23d98423aa2b`，
  与 RC1 源码不同；问题未修复，本文档不写成已解决。

## 发布准备阶段记录（历史原文）

## 来源与身份

- 源码基线：PR #121 Draft head
  `3436f344edea9d58f3fd08a0d3ac7a2f463eb0a1`（base run `47739481451` = 16/16 SUCCESS）。
- 本准备分支：`release/0.9.1-rc.1-prep2`，从上述 base 新建。
- 版本变更：`package.json` 与 `package-lock.json` 根版本（含 `packages[""]`）
  `0.9.0` → `0.9.1-rc.1`。
- 未改 `src/**` 产品运行逻辑，未改 `.github/workflows/ci.yml`、矩阵、timeout 或 job。
- 兼容窗口保持九条精确 Host 并集不变：
  `0.2.0-rc.1 || 0.2.0-rc.2 || 0.2.1-rc.2 || 0.2.1-rc.5 || 0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5`。

## Windows 状态（本轮）

- **CI**：`test-windows (0.2.2-rc.2)` 在 run
  [`47739481451`](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/47739481451) 已绿；
  该 run 为 16/16 SUCCESS。
- **本地隔离 Win10 19045 复现**：结论为
  **`ORIGINAL_RED_NOT_REPRODUCED / ENV_COMPATIBILITY`**。这不等于原始 Windows 红已被
  证明修复，也不声称已修复全部 Windows 兼容问题；它只说明当前隔离环境未复现原始 RED，
  差异按环境兼容性归类。
- **根因**：Windows 红根因排查推迟到冻结期；本候选不把任何未复现项写成 `FIXED`。
- **未测边界**：真机 Windows 11、特定终端/IME 组合与“所有桌面 Windows 组合”仍为
  `NOT_MEASURED`；ConPTY CI 覆盖不等于这些通过。

> **⚠️ Windows Server 不在 `0.9.1-rc.1` 支持范围。**
> Windows Server 系列（含 Server 2025）不在本候选支持范围；历史 Windows Server 2025
> question-wait 双换行 CI RED 仍保留，根因未明，不保证 Server 兼容性。
>
> **Windows Server family (including Server 2025) is outside the supported scope of
> `0.9.1-rc.1`.** The historical Windows Server 2025 question-wait double-newline CI RED
> remains, with root cause unknown; Server compatibility is not guaranteed.

## 变更内容

- **版本身份**：根版本与 lock `packages[""]` 更新为 `0.9.1-rc.1`；九 Host 声明、
  根 peer 窗口与 `dshReleases` 不变。
- **发布材料**：新增本文档；`CHANGELOG.md` 新增 `0.9.1-rc.1` 小节并保留
  `## 0.9.1 — 开发中（未发布）`。
- **README**：当前发布态补充 `0.9.1-rc.1` 候选；npm `latest` 保持 `0.9.0`，
  候选通道写清为 `next`。`README.en.md` 同步同一双语状态。
- **回归测试**：只更新 release identity 期望值与必要辅助常量；九 Host / Windows
  disclosure / 历史发布证据断言保持不变，不删、不放宽。

## 明确不做

`NO_TAG / NO_RELEASE / NO_NPM_PUBLISH / NO_DIST_TAG_CHANGE / NO_MERGE`。
PR 保持 Draft；不修改 PR #101–#121；不自动签署 Owner 签名；不重跑已通过的 Gate；
CI 红或 pack 异常即 STOP，不放宽安全门。

## 证据边界

本文档写于 fresh CI / pack 之前；本候选 head 的精确 CI run id、job 计数与 tarball
SHA256 / bytes / 文件数以 #94 回执 `DEV091-MAIN.REL091.RC2_R1` 为准。本文档不把
准备材料写成发布回执，也不把 16/16 写成“所有组合已测”。
