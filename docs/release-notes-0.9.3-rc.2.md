# 0.9.3-rc.2 — 未发布 RC 定向复核修复候选（2026-12-24，`RELAY-093-RC2-REVIEW-FIX-01`）

> **RC CANDIDATE — NOT_RELEASE / NOT_PUBLISHED / NOT_MERGED / NOT_PRODUCTION.**
> 本文件是本地未发布 `0.9.3-rc.2` 冻结件的发行说明草稿与边界记录，不是发布公告。
> 不创建 tag、GitHub Release、npm 版本，不执行 `npm publish` / dist-tag 修改，不合并
> `main`，不切生产，不改 PR #138、旧冻结件或旧分支。任何发布/合并事务需 Owner 另行授权，
> 并由独立发布单在 exact SHA/tree 上重新核对 CI、tarball、tag/Release 与 registry/asset 字节读回。

## 版本身份与基线

- 候选：`dsh-ssh-tui@0.9.3-rc.2`（**未发布**；无 registry 条目）。
- 分支/基线：独立分支 `release/relay-0.9.3-rc2`，base `main`（Draft PR，**DO NOT MERGE**）；
  与 PR #139（`release/relay-0.9.3-rc5`）比较基线为 exact
  `246c211c678fdaf39ff67af538ac111070f12079` / tree
  `f5809c45f9a0181feacabd5b8b0fd987bfbec481`；PR #139 保持 exact 不动。
- 与已发布/历史候选的区别：npm `latest` = `0.9.2`（已发布 Stable），`next` = `0.9.3-rc.1`（已发布历史预发布，2026-12-24 只读读回）；`0.9.3` 与旧开发候选
  `0.9.3-dev.rc5.1` 从未发布。`0.9.3-rc.1` 观察、`0.9.3-dev.rc5.1` 证据与本单 rc.2
  证据分属不同候选，不混用、不以旧包哈希冒充 rc.2。
- 许可证继承 `LICENSE` 的 MITNC-1.0（`SEE LICENSE IN LICENSE`，LICENSE 字节不变，
  SHA-256 `3604cc73ccb1f5f316f94df35fef7adb4b4f8b73faa94071f18368139a474101`）。
- Host 声明窗口保持十条精确并集（`0.2.2-rc.1..rc.5` + `0.3.0-rc.1..rc.5`），Cordis peer
  `4.1.0 || 4.2.0 || 4.2.1`，单一 Cordis 4.2.1；不扩大 rc.4 / 既有九条 Host 行为，不新增
  alpha/0.4.0 支持。

## 修复范围（仅两项定向复核 + 最小断言/文档）

### A — foreground promotion 文本误判

- 旧行为（基线 `246c211`）：`src/tool-present.ts` 的 `isPromotedForegroundResult` 仅靠结果
  尾部正则识别 `[still running after <N>ms; moved to background job <id>]`，`shellResultMode`
  在 rc.5 分支据此把 `row.background=true` 并清除 exitCode/signal；普通成功命令输出同形
  文本也会被误判。
- 上游实际事实（官方未修改 rc.5/rc.4 包）：`dsh-tool-bash` / `dsh-tool-pwsh` 对普通 exit 0
  且 stdout 以 marker 结尾的结果 render 原样、`presentResult` 返回 `terminal`/exit 0，
  `presentationMeta` 仅 `{cwd}`；真正 promoted 结果的 `value.kind='promoted'`，追加同形
  marker，`presentResult` 返回 `generic`；rc.4/rc.5 的 promotion render 文本字节一致
  （不是新增 rc.5 upstream delta）。`tool/result` 持久化不保留 `value.kind`；`job/registered`
  与 `job/settled` 事件由 `dsh-jobs-local` 写入，并以 `toolCall.callId` 关联。
- 修复：`promotedForegroundJobId` 提取 marker 声明的 job id；`shellResultMode` 仅在
  `hostVersion === 0.3.0-rc.5`、同 call 的持久化 `job/registered` 身份与 marker job id 一致、
  且该 job 在 tool/result 前尚未 `job/settled` 时返回 `background`。marker 存在但没有
  可信关联（例如普通命令输出同形文本，或 job 已先结算）时保守返回 `generic`：保留原始
  output，不伪造 background job / exit code；普通失败/信号标记仍按 shell 解析（不隐藏）；
  显式 `run_in_background` 保持 background；pwsh omitted description 的 one-shot 路径保留。
  rc.4 与既有九条 Host 完全保持原行为。事件顺序与 TUI 实时/历史 replay 使用同一 fold。

### B — Host version resolution 双路径版本冲突

- 旧行为：`resolveHostDshVersion(anchorUrl, hostArgv1)` 先查插件树 `dsh-agent`/`dsh`，再回退
  到 `argv[1]` 锚点；若插件树与 CLI 树同时存在且版本不同，会返回插件树版本而非实际运行的
  Host，存在误选/误激活风险（真实支持布局下未证明发生；混合 family 安装不受支持）。
- 修复：保留 checkout/dev 插件树查找；仅当 `argv[1]` 是存在且位于解析到的
  `@deepseek-ai/dsh` 包根内、且匹配该包 `bin` 声明目标的实际 CLI entry 时，才把 CLI 版本
  作为可信运行实例来源（任意脚本附近包声明不构成权威）。插件树与可信 CLI 版本一致时采用
  该版本；仅可信 CLI（packed profile，插件树无 dsh family）采用 CLI；仅可信开发树采用
  插件树；两者冲突（混合 family）、缺失、损坏、不可信来源均 fail-closed 返回 `unknown`，
  不误激活 rc.5 定向呈现。路径使用 `pathToFileURL`，覆盖空格/非 ASCII/Windows 路径；
  不改 Host boot。

## 验证范围（以最终冻结候选为准）

- 本地：`npm ci`、`npm run typecheck`、`npm run freeze`、完整 `npm test`（含新增 A/B
  断言与 rc.5/rc.4 differential）；严格 rc.5/rc.4 单 family + single Cordis 4.2.1；
  packed candidate 安装到未修改官方 rc.5 Host（及 rc.4 对照）并运行 probes。
- 真实 Linux PTY（packed 候选 + unmodified rc.5 Host，独立 loopback mock/端口）：
  - A 同场对照：普通 exit 0 输出同形 marker vs 真正 timeout→background promotion；
    记录实际 session event/meta/presentation/job facts、退出状态、PTY card、历史
    replay/readback 与重连一致；
  - 既有行为回归：Picker Enter 同 Host PID、busy detach/reattach 同 PID、`/status`
    foreground/background、crash/drop/恢复、pwsh omitted description；
  - 通知（本地 sink/mock SMTP，无外发）：默认关闭无新 sink 行，completed/failed/waiting
    去重（重连/重放不重发），legacy SMTP 路径。
- 真实 CI：候选分支普通 push 触发完整 Linux + Windows ConPTY + characterization
  （当前 topology 见最终报告），CI 绑定最终 exact SHA 且全绿；Windows ConPTY 结论只以真实
  `test-windows` leg 为准。
- 精确 HEAD/tree、pack 元组、CI run/attempt、PTY 日志与 diff 以本单最终报告
  `reports/FINAL-RELAY-093-RC2-REVIEW-FIX-01.md` 和 `evidence/INDEX.md` 为准。

## 已验 / 未验边界

- 已验：上述本地、严格安装、PTY 与真实 CI 范围内的事实（以最终报告为准）。
- **NOT_VERIFIED / NOT_MEASURED**：Owner 实机 Windows Terminal 经 SSH、真实 Windows 11
  ConPTY/鼠标/IME 组合、真人额外通知项、真实付费模型/API、真实外部 SMTP/通知、生产切换、
  npm publish、GitHub Release/tag。CI Windows runner 是测试基础设施，不等于真机 Windows
  支持；Windows Server 仍不在支持范围。旧 `OPEN`：Windows 首存间歇（最终 CI 未复现，
  不宣称根因已修）与 Escape timer 偶发，本候选未声称修复。

## 回滚与发布边界（只写在案，本单不执行）

- 本候选不发布、不打 tag、不建 GitHub Release、不改 `latest`/`next` dist-tag、不合并
  `main`、不切生产、不覆盖旧 RC.1 / dev.rc5.1 pack 或 PR #138。
- 回退锚点：已发布 `latest`=`0.9.2` 与 `next`=`0.9.3-rc.1` 均未动；若未来独立授权发布后
  需回退，只能以 Owner 另行批准的操作回到已发布 `0.9.2`（如 `npm dist-tag add
  dsh-ssh-tui@0.9.2 next`）且不影响 `latest`；本单不执行任何发布/回退命令。
- 精确本地未发布 pack 路径、files/bytes/SHA-256/SHA-1/SRI 与 canonical 安装/probes 结果
  记录在最终报告与 `evidence/pack/`。
