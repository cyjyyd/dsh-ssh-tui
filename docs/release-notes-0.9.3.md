# 0.9.3 — 未发布正式候选（2026-12-26，`RELAY-093-STABLE-FREEZE-01`）

> **STABLE CANDIDATE — NOT_PUBLISHED / NOT_MERGED / NOT_PRODUCTION / PENDING_OWNER_DECISION.**
> 本文件是 `dsh-ssh-tui` **未发布**正式候选 `0.9.3` 的发行说明与边界记录，不是发布公告，也不是
> 发布/合并回执。本候选基于 exact RC.2 `4eccccfa73356b821ee59cd7f9e2a3e5342e6eb9` / tree
> `3fbfee7017a4152d06e885c49c40826c81ed3644`，只做发布版本身份、文档与身份断言的必要收口；
> **不创建 tag、不创建 GitHub Release、不执行 `npm publish`、不修改 `latest`/`next`
> dist-tag、不合并 `main`、不切生产 profile**。正式发布交 Owner 另行裁决，并由独立发布单在
> exact SHA/tree 上重新核对 CI、tarball、tag/Release 与 registry/asset 字节读回。

## 版本身份与发布状态（2026-12-26 只读读回）

- 分支：独立分支 `release/relay-0.9.3`（新 Draft PR，base `main`，**DO NOT MERGE**；不覆盖/
  关闭 PR #138 / #139 / #140，不 force push，不合并 `main`）。
- tracked package identity：`0.9.3`（`package.json` 与 `package-lock.json` 根版本，含
  `packages[""].version`）。本候选 `0.9.3` 尚未发布（registry E404；无 `v0.9.3` tag/Release）。
- **精确基线（只读冻结）**：exact RC.2 commit `4eccccfa73356b821ee59cd7f9e2a3e5342e6eb9` /
  tree `3fbfee7017a4152d06e885c49c40826c81ed3644`；RC.2 冻结 tarball 319 files /
  1,875,884 B / SHA-256
  `f13ed4636418d7e75fac940c50db643ccd09edcfea64d7e0ffbd27507eba173d` / SHA-1
  `041a3d08b6be5199d16ae8953a289a83e53a2197`，manifest `dsh-ssh-tui@0.9.3-rc.2`；冻结件、
  npm 官方 tarball 与 GitHub RC.2 asset 三者 byte-identical。
- **已发布预发布历史**：`0.9.3-rc.2` 已于 2026-12-24 发布为 npm `next` 与 GitHub Pre-release
  （release id `496010593` / asset `934067801`，npm shasum `041a3d08…a2197`，npm published
  2026-12-24T11:15:59Z，GitHub published 2026-12-24T11:17:34Z）；`0.9.3-rc.1` 已发布于 2026-12-23（已发布历史预发布，release id `494046022` / asset
  `925925371`，tag object `f7193594…`）。二者保留在 registry，不改写、不覆盖、不 unpublish。
- **通道现状（2026-12-26 只读读回）**：`latest` = `0.9.2`（2026-12-21 已发布 Stable）；
  `next` = `0.9.3-rc.2`（已发布预发布）；历史 `0.9.1-rc.1` / `rc.2` / `rc.3` 与 `0.9.2-rc.1`
  保留为已发布预发布历史。旧未发布开发候选 `0.9.3-dev.rc5.1` 与早期 `0.9.3` 开发候选身份
  从未发布，其证据与 rc.2 / rc.1 证据分属不同候选，不混用、不以旧包哈希冒充本候选。
- **拟发布状态**：本候选只到**候选冻结**。若未来经 Owner 另行批准正式发布，发布事务、渠道与
  dist-tag 变更均需 Owner 明确授权；本单不执行发布、不改 `latest`/`next`，回退锚点保持已发布
  `0.9.2`。

## 相对 exact RC.2 的变化范围（仅发布身份/文档/断言）

- **Changed**：`package.json` 与 `package-lock.json` 根版本（含 `packages[""].version`）由
  `0.9.3-rc.2` 统一为 `0.9.3`；不改依赖树、依赖范围、`overrides`、peer 列表、
  `dsh.compatibility` / `dshReleases`、CI matrix 或 package scripts 语义。
- **Docs/Internal**：README 中英、`CHANGELOG.md`、`docs/release.md`、`docs/windows.md`、
  `docs/session-recovery.md`、新增本正式候选发行说明，以及 `tests/rc1-release-identity.test.mjs`
  的身份/文档断言同步；历史 rc.1 准备说明保留为 `docs/release-notes-0.9.3-rc.1.md`，历史
  rc.2 准备说明 `docs/release-notes-0.9.3-rc.2.md` 只读保留。
- **不改运行行为**：`src/` 零变化；除发布版本身份与文档必要差异外，`lib/` 编译/runtime 行为与
  packaged 文件逐文件等价（`src/`/`lib/` 运行时无差异；最终逐文件 diff/hash compare 与 pack
  元组以本单最终报告和 `evidence/` 为准）。不改默认值、持久化/兼容/权限、依赖范围或产品功能；
  不新增用户功能，不开放 `0.4.0-alpha.1` 或任何新 prerelease。

## 兼容声明与许可证

- 声明窗口保持**十条精确 Host** 的并集（不是无界 semver）：

```text
0.2.2-rc.1 || 0.2.2-rc.2 || 0.2.2-rc.3 || 0.2.2-rc.4 || 0.2.2-rc.5 || 0.3.0-rc.1 || 0.3.0-rc.2 || 0.3.0-rc.3 || 0.3.0-rc.4 || 0.3.0-rc.5
```

- 根 peer `@deepseek-ai/cordis` 保持 `4.1.0 || 4.2.0 || 4.2.1`；15 个 `@deepseek-ai/dsh-*`
  peer 与 `dsh.compatibility.dsh` 同为上述十条精确并集；`dshReleases` 对十条 `compatible`、
  其余 25 条历史线显式 `incompatible`。窗口之外（含 `0.4.0-alpha.1` 与新 prerelease）为
  **`NOT_ADMITTED`**；不得用 `--force` / `--legacy-peer-deps` 绕过 peer 解析。默认开发线保持
  `0.2.2-rc.5`；插件 `engines.node` 保持 `>=24.9.0`，0.3.0 线 Host 自身要求 Node
  `^24.22.3 || >=26.13.1`。
- 许可证保留 MITNC-1.0（`SEE LICENSE IN LICENSE`）；LICENSE 字节不变，SHA-256
  `3604cc73ccb1f5f316f94df35fef7adb4b4f8b73faa94071f18368139a474101`（未恢复为 MIT）。
- CI matrix 保持 **Linux 十条 + Windows ConPTY 十条 + `rc5-characterization` = 21 legs**，
  不取消、不减 leg。

## 验证与真实边界（不夸大）

- **Linux strict rc.5 packed 真实 Host**：普通 stdout 出现与 promotion 同形的 marker 文本时
  不冒充 job（保守按 generic/unknown 呈现，不伪造 background 或 exit code）；实际
  `timeout→background` promotion 由持久化真实 `job/registered` 事件与 job id 关联核验，并记录
  replay/重连一致。rc.4 及既有九条 Host 行为不变。
- **Windows 自动 ConPTY**：由 CI `test-windows` 的十条 leg 自动覆盖（含 packed artifact smoke、
  unmodified-pack 单 Cordis、真实 PTY 探针与 `--picker-enter` 真实 Picker Enter 接回同一 Host），
  **不是真机人测**；自动化 ConPTY 结果不等同 Windows 真机/鼠标/IME 组合验收。
- **真实人测边界**：真实人测是早期冻结 dev `0.9.3` artifact 的 **dev RC.1 对应入口**，**不是 exact RC.2** 包字节（2026-12-23 Owner 在 Windows Terminal 经 SSH 到 Linux Host `0.3.0-rc.4` 的核心 1–6 scoped PASS：同一长任务约 1m28s、断开 22s、小范围），也不是本候选 `0.9.3` 包字节；rc.2 / rc.1 / 0.9.3 的精确 bytes 均未据此冒充已真人测试。
- **历史 `OPEN`**：Windows 首存间歇仍登记 `OPEN`（最终 CI 未复现，**根因未关闭、不宣称根因
  已修**）；Escape timer 历史偶发仍保留 `OPEN` 证据，未根因关闭。
- **通知**：真实用户通知为 `NOT_MEASURED`；本候选仅验证本地 mock/default-off 去重与 legacy
  SMTP mock（无外发），不构成真实外部 SMTP/通知后端验收。
- **OAuth**：OAuth 在 rc.2 实际 TUI 上的本地 mock 双协议（Chat/Responses）PASS 来自独立 OAuth 任务只读证据，不是实际订阅对照比较；真实订阅/真实服务对照为 `NOT_MEASURED`。
- **未测/未验证**：非本单重测项保持 `NOT_VERIFIED / NOT_MEASURED`，包括真人 SSH/交互与 IME
  组合、Windows 真机 packed、真实 provider/付费模型/账单/OAuth 调用、真实外部通知/SMTP、
  真实订阅对照、生产切换与发布事务；历史 Windows Server 排除与旧 `OPEN` 证据保留。CI
  Windows runner 仅测试基础设施，不构成 Windows Server 或真机支持。

## English boundary summary

- `dsh-ssh-tui` `0.9.3` is an **unpublished stable candidate** based on exact RC.2
  `4eccccfa73356b821ee59cd7f9e2a3e5342e6eb9` / tree `3fbfee7017a4152d06e885c49c40826c81ed3644`.
  Nothing is published, tagged, released, merged, or dist-tag changed.
- Published history: npm `latest` = `0.9.2`, `next` = `0.9.3-rc.2` (`0.9.3-rc.2` is the
  published historical prerelease, GitHub release id `496010593` / asset `934067801`;
  `0.9.3-rc.1` is published historical prerelease, release id `494046022` / asset
  `925925371`).
- Compatibility stays the exact ten-Host union (`0.2.2-rc.1`..`rc.5` + `0.3.0-rc.1`..`rc.5`),
  Cordis `4.1.0 || 4.2.0 || 4.2.1`, MITNC-1.0 license; `0.4.0-alpha.1` and newer prereleases
  are `NOT_ADMITTED`.
- Linux strict rc.5 packed Host verifies ordinary stdout marker-shaped text is not treated as
  a job (conservative generic/unknown), real `timeout→background` promotion via durable
  `job/registered` events and replay; Windows ConPTY coverage is automated CI ConPTY, not a
  human test. The earlier human acceptance applies to the frozen dev RC.1 entry, not exact
  RC.2 bytes; real-user notification is `NOT_MEASURED`; OAuth local mock two-protocol PASS on
  rc.2 TUI is not a real subscription comparison; Windows real-machine packed, real SSH/IME,
  real provider/billing/OAuth, and historical first-save/Escape `OPEN` items remain
  `NOT_VERIFIED / NOT_MEASURED` or `OPEN`.

## 回退与发布边界（只写在案，本单不执行）

- 不发布、不打 tag、不建 GitHub Release、不改 `latest`/`next` dist-tag、不合并 `main`、不切
  生产、不改旧 PR #138/#139/#140 或旧冻结包/证据。回退锚点仍为已发布 `0.9.2`；任何未来
  发布或回退操作需 Owner 另行明确批准。
- 精确候选 HEAD/tree、最终 pack files/bytes/SHA-256/SHA-1/SRI、LICENSE hash、两次可复现构建、
  21-leg CI run/attempt、严格 packed rc.4/rc.5 探针与 PTY/ConPTY 结果记录在本单最终报告与
  证据索引中；本文件不预写未完成结论。

See also: [release.md](release.md), [release-notes-0.9.3-rc.2.md](release-notes-0.9.3-rc.2.md)
(historical rc.2 preparation record), [release-notes-0.9.3-rc.1.md](release-notes-0.9.3-rc.1.md)
(historical rc.1 preparation record).
