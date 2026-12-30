# DSH Relay

[![npm](https://img.shields.io/npm/v/dsh-ssh-tui?style=flat-square&color=4b6fff)](https://www.npmjs.com/package/dsh-ssh-tui)
[![npm downloads](https://img.shields.io/npm/dm/dsh-ssh-tui?style=flat-square)](https://www.npmjs.com/package/dsh-ssh-tui)
[![CI](https://github.com/cyjyyd/dsh-ssh-tui/actions/workflows/ci.yml/badge.svg)](https://github.com/cyjyyd/dsh-ssh-tui/actions/workflows/ci.yml)
[![dshfind](https://dshfind.com/api/badge/cyjyyd/dsh-ssh-tui)](https://dshfind.com/en/plugins/cyjyyd/dsh-ssh-tui?ref=badge)

**A resilient terminal workspace for DeepSeek Harness.**
remote-first · reconnectable · in your terminal

**SSH drops. The session survives.**
**Reconnect. Reattach. Continue.**

That is the whole idea behind the name: the *display* can disappear without the
*session* disappearing. The host process stays up, and the same command attaches
back to the same session — transcript, plan cards, approvals, queued messages, all
where you left them. It is a remote-first terminal workspace, not just an
SSH-flavoured screen.

> **What happens to the turn that was running? That depends on `/disconnect`:**
> the default `pause` stops the in-flight turn when the display goes away and keeps
> the session — you reconnect and carry on; `continue` lets that turn keep running
> in the background and finish without you. The host survives under both. The demo
> below runs `continue` (the caption says so); do not read it as the default.

> **The npm package name has not changed, and neither has the install command.**
> The published coordinate is still `dsh-ssh-tui`; `DSH Relay` is the product's
> display name. See [`docs/decisions/brand-dsh-relay.md`](docs/decisions/brand-dsh-relay.md).

```bash
node --version                    # plugin floor is >= 24.9.0; this Host (0.3.0-rc.5) also requires ^24.22.3 || >=26.13.1
npm i -g @deepseek-ai/dsh@0.3.0-rc.5
dsh --version                     # should print 0.3.0-rc.5 (one of the seven exact pins)
dsh plugin --profile tui add dsh-ssh-tui@0.9.3
dsh --profile tui
```

> **Status update 2026-12-27 (`RELAY-094RC1-LEGACY-SUNSET-CANDIDATE-01`):** Stable `0.9.3` is published (2026-12-26; npm `latest` = `0.9.3`, `next` = `0.9.3-rc.2`; the current published Stable is `0.9.3`). This branch is the unpublished **prerelease candidate** `0.9.4-rc.2` — not yet published (package identity `0.9.4-rc.2`; **prerelease, not Stable**; no tag/GitHub Release/npm version and no dist-tag change; if separately approved later it goes to `next` only while `latest` stays `0.9.3`). This candidate retains the seven Hosts `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, the exact `0.4.0-rc.1` and the exact `0.4.0-rc.2`, and retires `0.2.2-rc.1`..`0.2.2-rc.5`: `0.2.2` users keep pinning the already-published `dsh-ssh-tui@0.9.3` (no maintenance or security-update promise). Published `0.9.3`, old packages, historical failures and PR #143 stay untouched; registry is unchanged and nothing is deprecated. Retiring 0.2.2 is not a bug fix and does not remove the old first-save risk (still OPEN). Channel readbacks below dated 2026-12-26 or earlier are historical snapshots.

Historical snapshot (2026-12-21 readback): at the time the current published stable release is `0.9.2` (2026-12-21), covering eight exact Hosts (`0.2.2-rc.1` … `0.2.2-rc.5` and `0.3.0-rc.1` / `0.3.0-rc.2` / `0.3.0-rc.3`); the previous stable `0.9.1` (2026-12-15, six exact Hosts) is historical ([Release v0.9.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.1)), and `0.9.0` (2026-11-26, nine exact Hosts) is historical as well. `0.8.6` (seven frozen Hosts) is historical, and `0.9.0-rc.1` (2026-11-24) is historical. `0.9.1-rc.1` (2026-12-07), `0.9.1-rc.2` (2026-12-12), `0.9.1-rc.3` (2026-12-13) and `0.9.2-rc.1` (2026-12-20) were published as GitHub Pre-releases ([rc.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.1-rc.1) / [rc.2](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.1-rc.2) / [rc.3](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.1-rc.3) / [0.9.2-rc.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.2-rc.1)) and are kept as prerelease history. **As of this document's readback (2026-12-21)**, npm `latest` points at `0.9.2` and `next` remains at `0.9.2-rc.1`; `0.9.2-rc.1` is published prerelease history (package identity `0.9.2-rc.1`; the earlier `0.9.2` development candidate identity was never published), and the `0.9.2` stable package identity is `0.9.2`. `0.2.2-rc.5` + `0.9.2` is a known exact pair, and both require Node.js `>=24.9.0`. Do not omit the Host version and do not treat a newer, unadmitted Host as the default; see the ten exact pins on this development branch (the published `0.9.2` scope stays eight) and the `NOT_ADMITTED` boundary under [Which host lines this covers](#which-host-lines-this-covers). Reconnect with `dsh --profile tui --resume`. The current published Stable on 2026-12-27 is `0.9.3` (2026-12-26; `latest` = `0.9.3`, `next` = `0.9.3-rc.2`); this `0.9.4-rc.2` candidate is an unpublished prerelease, not Stable, and its declared window is the seven Hosts `0.3.0-rc.1`..`0.3.0-rc.5` plus `0.4.0-rc.1` and `0.4.0-rc.2`.
> **Published prereleases (2026-12-23 / 2026-12-24):** `0.9.3-rc.1` (released 2026-12-23, GitHub Pre-release, release id `494046022` / asset `925925371`, tag object `f7193594…`) and `0.9.3-rc.2` (released 2026-12-24, GitHub Pre-release, release id `496010593` / asset `934067801`, tag `v0.9.3-rc.2` peeling to `4eccccf…`) are published historical prereleases ([v0.9.3-rc.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.3-rc.1) / [v0.9.3-rc.2](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.3-rc.2)); `0.9.3-rc.2` moved npm `next` while `latest` stayed `0.9.2`. This `0.9.3` stable candidate is not published.

> **Version identity of this candidate branch (2026-12-26, `RELAY-093-STABLE-FREEZE-01`, unreleased stable candidate)**: this isolated branch `release/relay-0.9.3` carries tracked package identity `0.9.3` (an unreleased stable `0.9.3` candidate based on exact RC.2 `4eccccf…`; **not** the published prereleases `0.9.3-rc.2` / `0.9.3-rc.1` and not the earlier unpublished development candidate `0.9.3-dev.rc5.1`; no tag, GitHub Release, npm version, `main` merge or production switch is created, and it is not a registry install source). **Published channels are distinct**: npm `latest` = `0.9.2` (published Stable) and `next` = `0.9.3-rc.2` (published prerelease); this `0.9.3` candidate is **not published** (no registry entry), changes no dist-tag and publishes nothing. Historical `0.9.3-rc.2` / `0.9.3-rc.1` observations and `0.9.3-dev.rc5.1` evidence belong to their own candidates and must not be mixed with `0.9.3` evidence. If separately approved in the future, this candidate is proposed for an Owner-decided channel only; any `next` update is a separate decision while `latest` stays `0.9.2` (not executed here). Relative to exact RC.2 this candidate changes only release identity/docs/assertions and keeps all existing compatibility behavior, defaults, persistence and CI matrix; boundaries are in [release-notes-0.9.3.md](docs/release-notes-0.9.3.md).

> **Current channels (2026-12-26 measured readback):** npm `latest` = `0.9.2` (published Stable, 2026-12-21) and `next` = `0.9.3-rc.2` (published prerelease on 2026-12-24, GitHub Pre-release release id `496010593` / asset `934067801`); this `0.9.3` candidate is not published (no registry entry) and no dist-tag is changed. The published prereleases `0.9.3-rc.2` ([Pre-release v0.9.3-rc.2](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.3-rc.2)) and `0.9.3-rc.1` ([Pre-release v0.9.3-rc.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.3-rc.1), released 2026-12-23, release id `494046022` / asset `925925371`), together with the historical prereleases `0.9.1-rc.1` / `rc.2` / `rc.3` and `0.9.2-rc.1`, remain in the registry and are neither overwritten nor unpublished.
> **Channel status (2026-12-23 measured readback; 2026-12-21 historical readback):** the 2026-12-23 measured readback npm `latest` = `next` = `0.9.2` (both published); at the 2026-12-21 historical readback `@latest` resolved to the published `0.9.2`
> ([Release v0.9.2](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.2)), and `@next` remained at the published prerelease `0.9.2-rc.1`
> ([Pre-release v0.9.2-rc.1](https://github.com/cyjyyd/dsh-ssh-tui/releases/tag/v0.9.2-rc.1)).
> The published historical prerelease `0.9.3-rc.2` (released 2026-12-24 as npm `next` and GitHub Pre-release release id `496010593` / asset `934067801`) and the published prerelease `0.9.3-rc.1` and historical prereleases `0.9.1-rc.1` / `rc.2` / `rc.3` and `0.9.2-rc.1` remain in the registry and are neither overwritten nor unpublished; this `0.9.3` stable candidate is not published (no registry entry).
> The historical prereleases `0.9.1-rc.1` / `rc.2` / `rc.3` and `0.9.2-rc.1` remain in the registry and
> are neither overwritten nor unpublished.
> The install command is unchanged: `dsh plugin --profile tui add dsh-ssh-tui@latest` or
> exact `dsh-ssh-tui@0.9.2`; testers of prerelease history can still name `-rc.N` explicitly.

![Reconnect demo: a turn streams, the window is closed, the host keeps running, the same command attaches back, and the session is where it was; the demo runs the continue policy, so that turn also finished in the background](docs/screenshots/reconnect.gif)

*Recorded, not staged: a real PTY, a real host, a real SIGHUP, a real resume
(`npm run screenshots:reconnect` regenerates it). The demo sets `/disconnect
continue`, which is why the turn finishes on screen after the window is gone; under
the default `pause` the same run would stop mid-turn and the session would still be
there to attach back to.*

中文部署指南：[README.md](README.md)

Plain ANSI and incremental redraws. No browser required.

If you mostly work over SSH — a jump host, a test box, a keyboard-only
session — start here. A local desktop terminal with themes and layout
you already like can stay as it is.

How this differs from what already exists:

- **Official headless**: the same task prints only its last reply to stdout; the
  rest stays in the session log.
- **Official `dsh-ssh` (from 0.1.6)**: the Harness runs locally and files and
  processes run remotely, which needs a helper installed ahead of time. Use this
  plugin when you are already SSH'd onto the machine. The two stack; neither
  replaces the other.
- **Other terminal skins** (`dsh-TUI` and the like): a good-looking local
  terminal, competing on themes and layout. This plugin competes on incremental
  redraws over a slow link, a Host that survives the drop, and a plain line mode.

How to get back in after a drop is under [After an SSH drop](#after-an-ssh-drop).

A SuperGrok / X Premium subscription goes through the standalone plugin
[dsh-llm-xai-oauth](https://github.com/cyjyyd/dsh-llm-xai-oauth) (headless, web, or this TUI). It reuses a local grok-bridge token; no xAI API key.

Listed on the [dshfind plugin directory](https://dshfind.com/en/plugins/cyjyyd/dsh-ssh-tui):

[![dshfind](https://dshfind.com/api/card/cyjyyd/dsh-ssh-tui?lang=en)](https://dshfind.com/en/plugins/cyjyyd/dsh-ssh-tui?ref=badge)

Install with the official CLI (no clone):

```sh
node --version                    # >= 24.9.0
npm i -g @deepseek-ai/dsh@0.3.0-rc.5
dsh --version                     # 0.2.2-rc.5
dsh plugin --profile tui add dsh-ssh-tui@0.9.3
dsh --profile tui
```

Current `dsh` requires `--profile` (`dsh plugin add …` errors without it).
Swap `tui` for another profile name.

**Which host line?** The current published stable release is `0.9.2` (2026-12-21, Node `>=24.9.0`), covering eight exact Hosts (`0.2.2-rc.1` … `0.2.2-rc.5` and `0.3.0-rc.1` / `0.3.0-rc.2` / `0.3.0-rc.3`). The previous stable `0.9.1` (2026-12-15, six exact Hosts) is historical, and `0.9.0` (2026-11-26, nine exact Hosts) is historical. `0.8.6` (seven frozen Hosts) is historical, and `0.9.0-rc.1` (2026-11-24) is historical. The eight Hosts keep **qualified technical admission** (`EVIDENCE_LIMITED`) within the published scope; this `0.9.3` candidate (following the published `0.9.3-rc.2` prerelease) declares `0.3.0-rc.4` and `0.3.0-rc.5` as the ninth and tenth exact Hosts (the `0.9.3` stable candidate itself is not yet published), and the `0.2.1` and older lines were dropped in `0.9.1-rc.3` and are refused by the launcher. This is not a claim that every terminal/platform combination was measured. At the 2026-11-26 publication readback, npm `latest` / `next` both pointed at `0.9.0`; after the 2026-12-07 `0.9.1-rc.1` release, `latest` stayed `0.9.0` and `next` pointed at `0.9.1-rc.1`; after the 2026-12-13 `0.9.1-rc.3` release, `latest` stayed `0.9.0` and `next` pointed at `0.9.1-rc.3`; at the 2026-12-15 `0.9.1` readback, `latest` / `next` both pointed at `0.9.1` (2026-12-19 recheck agrees); at the 2026-12-20 `0.9.2-rc.1` readback, `latest` stayed `0.9.1` and `next` pointed at `0.9.2-rc.1`; at the 2026-12-21 `0.9.2` readback, `latest` pointed at `0.9.2` and `next` at `0.9.2-rc.1`. These are readback snapshots, not a timeless pointer guarantee. The final independent registry/asset byte readback remains HOLD; do not treat the release receipt as independently verified bytes. The current published `0.9.2` stable declares eight exact Hosts (see the table above), and this branch declares nine exact Hosts by adding `0.3.0-rc.4`; neither is a claim that every combination was measured.

**The published prereleases are `0.9.1-rc.1` (2026-12-07), `0.9.1-rc.2` (2026-12-12), `0.9.1-rc.3` (2026-12-13) and `0.9.2-rc.1` (2026-12-20) (GitHub Pre-release, kept in the registry; `0.9.2-rc.1` moved `next` only while `latest` stayed `0.9.1`); the current published stable is `0.9.2` (2026-12-21, package identity `0.9.2`, promoted from `0.9.2-rc.1`), with `latest` = `0.9.2` and `next` = `0.9.2-rc.1`. The published `0.9.2-rc.1` package identity stays `0.9.2-rc.1`, the published `0.9.1` package identity stays `0.9.1`, and the published `0.9.0` package identity stays `0.9.0`**; the earlier `0.9.2` development candidate identity was never published, and the old retained tarball stays untouched. Anything outside this branch's seven exact pins (for example a `0.3.0` alpha or an undeclared rc; retired `0.2.2-rc.1`..`0.2.2-rc.5`; the published `0.9.2` scope stays eight) is **NOT_ADMITTED**: do not swap the Host just because it is newer, and do not bypass peer resolution with `--force` / `--legacy-peer-deps`. On this branch `0.3.0-rc.5` is the default development line; the `0.2.2-rc.1`..`0.2.2-rc.5` line is retired by `0.9.4-rc.2` as explicit `incompatible` (its users pin published `dsh-ssh-tui@0.9.3`), and the `0.2.0` and `0.2.1` lines were dropped in `0.9.1-rc.3`; all are refused by the launcher's version check. The `0.1.7` line was dropped in 0.8.4-rc.1 and is refused by the launcher's version check, as is everything older. **0.1.5 and older hosts are no longer supported as of 0.8.0.**

> **⚠️ Windows Server is outside the `0.9.2` supported scope**
>
> **Windows Server family (including Server 2025) is outside the supported scope of 0.9.2. The historical Windows Server 2025 question-wait double-newline CI RED remains, with root cause unknown; Server compatibility is not guaranteed.**
>
> **Windows Server 系列（含 Server 2025）不在 0.9.2 支持范围。历史 Windows Server 2025 question-wait 双换行 CI RED 仍保留，根因未明；不保证 Server 兼容性。**
>
> Original RED: [Actions 44881356855 / job 136777141174](https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/44881356855/job/136777141174). Independent bounded D5 audit: [PR #89 comment 7090676703](https://github.com/cyjyyd/dsh-ssh-tui/pull/89#issuecomment-7090676703). Server compatibility may only be investigated separately on new feedback/tests; it is neither a release promise nor a 0.9.2 blocker.
>
> **Supported desktop Windows scope**: Windows 10 / Windows 11 desktop editions using Windows Terminal or conhost. Windows 10 is only **bounded-measured** within the existing CI / real-machine scope, not a claim that every Windows 10 configuration passed. CI covers the five 0.3.0 ConPTY Host lines (plus the Linux+Windows exact 0.4.0-rc.1 / 0.4.0-rc.2 targets) on the GitHub Windows runner; that runner is test infrastructure and does not make Windows Server a supported OS. Real-machine Windows 11 and specific terminal/IME combinations remain `NOT_MEASURED`; this release does not claim that every desktop Windows combination passed.

**Stable updates should name a version or `@latest`.** `dsh plugin` forwards the rest
of the line to pnpm in the profile directory. A bare `add dsh-ssh-tui` keeps the version
already pinned in `pnpm-lock.yaml` (often 0.3.7). RC testers should use `@next`
or an exact `-rc.N` version instead; `@latest` stays on the stable channel. Do not put `--profile`
after `add`; `dsh plugin` requires it before the subcommand.
Remove with `dsh plugin --profile tui remove dsh-ssh-tui`.

### Exact install, upgrade and fallback

The quickstart pins exact versions; `@latest` is only for "follow the current
stable channel", and the pointer moves over time.

```bash
# check Node and Host before adding the Relay
node --version
dsh --version

# upgrade an older Relay profile to the published Stable (explicit profile + exact version)
dsh plugin --profile tui add dsh-ssh-tui@0.9.3

# fallback example: stay on a supported Host pin and the published Stable Relay
npm i -g @deepseek-ai/dsh@0.3.0-rc.3
dsh plugin --profile tui add dsh-ssh-tui@0.9.3
dsh --profile tui
```

`0.8.6` is historical and covers only seven frozen Hosts; it cannot be paired
with `0.2.2-rc.4` / `0.2.2-rc.5` (the 0.2.2 line is retired by `0.9.4-rc.2`; those users pin `dsh-ssh-tui@0.9.3`). Swap the profile name instead of editing a
production profile's `cordis.patch.yml` by hand: let `dsh plugin` own the
declaration, then ask `/doctor` to judge the composition.

If `/doctor` / `/diag` cannot start, collect only the failing command's full
terminal output, `node --version`, `dsh --version`, the profile name and the
Host/plugin versions; on Windows the Host stderr is under
`%USERPROFILE%\.dsh\tui-socks\`. Do not upload `env.cmd`, `.credentials.yaml`,
tokens, a raw production transcript, internal hostnames or unredacted absolute
paths; replace them with `REDACTED` first. A minimal reproduction is more useful
than a full production log.

## Verified, not assumed

<!-- bench:begin -->
Measured on 100×20, median of 40 runs per action (`npm run bench`; this block is
generated by `npm run bench:report`, not typed by hand):

| Action | ms | bytes | rows addressed | full clears |
|---|---|---|---|---|
| one streamed delta while an answer is arriving | 1.47 | 501 | 3 | **0** |
| one repaint while the agent is busy (the wait card’s clock) | 1.06 | 465 | 3 | **0** |
| one page key inside a report Screen (PgDn, then PgUp) | 1.29 | 2457 | 17 | **0** |
| one cursor key inside an open control-plane menu (↓, then ↑) | 0.93 | 588 | 4 | **0** |
| one character into the wizard’s own field | 0.20 | 140 | 1 | **0** |

**0 full-screen clears** across all five actions. That is the performance promise for this
version: however slow the terminal and however bad the link, frames repaint by row — no tick
repaints the whole screen.
<!-- bench:end -->

Both commands above are the evidence: `npm run bench` (the numbers), `npm run freeze`
(that the architecture stayed what it claims). CI re-runs them on every leg — Linux and
Windows, seven exact hosts (five exact Hosts on Linux and the five-line ConPTY subset for 0.3.0), the exact 0.4.0-rc.1 / 0.4.0-rc.2 Linux/Windows targets and the synthetic characterization job. The link-side promises have their own real-PTY probes:
drop/reattach, a host that outlives the window mid-turn, a resume with history, and the
"terminal does not answer cursor probes" case; `npm run freeze` lists them.

**Tested DSH Relay on a terminal we have not covered yet?**
[Add a compatibility report](https://github.com/cyjyyd/dsh-ssh-tui/issues/new?template=terminal-compatibility.yml) — one
form, no code required; results land in the community section of
[`docs/terminals.md`](docs/terminals.md).

If DSH Relay makes remote Harness sessions more reliable for you,
[starring the repository](https://github.com/cyjyyd/dsh-ssh-tui) helps other terminal
users find it.

## Official headless vs this TUI

There is no shipped TUI. The default terminal entry on a remote box is
`dsh --profile headless`: one task, then the **last assistant message** on
stdout. Reasoning, tool calls, subagents, and the plan stay in the session
log.

Both frames below are the **same task**. Top: official headless stdout
(`@deepseek-ai/dsh-headless` prints `outcome.text` only). Bottom: this plugin
painting the same events in an 88-column SSH window.

![Official headless stdout vs dsh-ssh-tui](docs/screenshots/compare.png)

Top: `$ dsh --profile headless "…"` then the final markdown.  
Bottom: reasoning collapsed, full-row red/green diff, each subagent on its
own card, the plan strip pinned above the input.

Singles: [headless stdout](docs/screenshots/headless.png) · [dsh-ssh-tui](docs/screenshots/workspace.png)

## Still visible on a slow SSH pipe

Same task, replayed at **2 kB/s** through the real incremental painter
(88×30, one `stdout.write` per frame). Official headless on that pipe
would stay blank until the final markdown. Here reasoning, the edit
diff, subagent cards, and the plan strip appear as the bytes arrive.

![Same task replayed at 2 kB/s SSH](docs/screenshots/slow-link.gif)

Reproducible, no model in the loop: `npm run screenshots:slow` writes
`docs/screenshots/slow-link.json`. This capture is 14 paints, about
**18.0 KB**, **8.8 s** at 2 kB/s. Byte ledger for this event sequence.

0.7 highlights: drag-select any part of a model reply to copy it (hold the button, or Shift;
OSC 52 into your local clipboard; a tool card still expands on click; an SSH session copies
into the local terminal and no longer warns that it cannot) · a reply is a selectable card too:
one `↑` on an empty input lands on the newest reply-or-card (marked `▶`, in screen order;
`Alt+4` selects the latest reply), `/copy` then takes that one as written rather than the
wrapped screen text, and `Enter` opens it full-screen · the status row answers five questions
in one order — link health, what is running, tokens per second, quota left, context used — and
degrades by dropping cells as the terminal narrows (`⚠` still opens `/doctor`; the install
warning outranks everything), and the row under it is *ordered* by priority and cut from the
right — `dir:… · search n/m · queued n · sub:…`, closed by `OpenCode-GO` or
`CommandCode-GOAT` on those two subscriptions, so a narrow terminal loses the least
load-bearing part first · the quota meter is on screen from the first frame and names
its window (`5Hr`/`1Wk`/`1Mo`, smallest window by default, `?%` with a 15-second retry until
a reading arrives) · `/mode` groups presets and filters with `/` · the compact view names
every changed file · tool diffs are line-level, emphasise only what changed, and go
side-by-side at 100 columns or more · `DSH_TUI_LINE_MODE=1` appends plain lines for screen
readers and `tee` · `ssh-tui.keys` rebinds keys, refusing conflicts · `DSH_TUI_COLOR_DEPTH`
pins the palette (truecolor / 256 / 8 / none).

## Which host lines this covers

The plugin declares and tests **every `@deepseek-ai/dsh` line in flight**:

| Host line | Status |
| --- | --- |
| `0.2.2-rc.1` / `0.2.2-rc.2` / `0.2.2-rc.3` | **retired in `dsh-ssh-tui 0.9.4-rc.2`**: `dshReleases` says `incompatible`, removed from the declared range/peers/CI matrix; historical `0.9.2`/`0.9.3` support evidence stays, and `0.2.2` users keep pinning the published `dsh-ssh-tui@0.9.3` (no maintenance/security-update promise) |
| `0.2.2-rc.4` / `0.2.2-rc.5` | **retired in `dsh-ssh-tui 0.9.4-rc.2`** (same explicit `incompatible`; the rc.5 Windows trailing-newline flake stays `INCONCLUSIVE`, old first-save risk stays OPEN) |
| `0.3.0-rc.1` | retained by the `0.9.4-rc.2` candidate; new in `0.9.1-rc.3` and shipped in the `0.9.1` and `0.9.2` stable lines: the upstream 0.3.0 line RC. **That Host requires Node `^24.22.3 || >=26.13.1`** (this plugin's own floor stays `>=24.9.0`, but installing this Host must satisfy the Host's engines). Cordis `4.2.0` / plugin include+loader+group `1.2.0` / timer `1.3.0` / `schemastery 3.20.0`, one strict family. Upstream removed its declarative agent list, so this plugin creates and resumes through its own `ctx.agents` path |
| `0.3.0-rc.2` | retained by the `0.9.4-rc.2` candidate; new in the `0.9.2-rc.1` line and shipped in the `0.9.2` stable: upstream's next RC (tag `dsh-v0.3.0-rc.2`). It has the same Node requirement (`^24.22.3 || >=26.13.1`), Cordis `4.2.0` / plugin include+loader+group `1.2.0` / timer `1.3.0` / `schemastery 3.20.0` and one strict family. Linux/Windows verification boundaries are in [session-recovery.md](docs/session-recovery.md) |
| `0.3.0-rc.3` | retained by the `0.9.4-rc.2` candidate; new in the `0.9.2-rc.1` line and shipped in the `0.9.2` stable: upstream's next RC (tag `dsh-v0.3.0-rc.3`), with the same Node requirement (`^24.22.3 || >=26.13.1`). This RC moves the root patch floors to Cordis `4.2.1` / plugin include+loader+group `1.2.1` / timer `1.3.1` / `schemastery` 3.20.1 (read from its published peers, not guessed) and keeps one strict family. Linux/Windows verification boundaries are in [session-recovery.md](docs/session-recovery.md) |
| `0.3.0-rc.4` | retained by this `0.9.4-rc.2` candidate (unpublished prerelease; inherited from the published `0.9.3-rc.2` prerelease): upstream's RC (tag `dsh-v0.3.0-rc.4`, commit `22a53e1`) with the same Node requirement (`^24.22.3 || >=26.13.1`). Cordis `4.2.1` / plugin include+loader+group `1.2.1` / timer `1.3.1` / `schemastery` 3.20.1 (read from its own published peers, not guessed). This Host allows Bash to omit `description`; the plugin's tool-card and result semantics pin that with structural assertions. Linux/Windows verification boundaries are in [session-recovery.md](docs/session-recovery.md) |
| `0.3.0-rc.5` | retained as the default development line by this `0.9.4-rc.2` candidate (unpublished prerelease; inherited from the published `0.9.3-rc.2` prerelease): `@deepseek-ai/dsh@0.3.0-rc.5` (official tarball 5,862,840 B, SHA-256 `ddae093c…b247d7`) with the same Node requirement (`^24.22.3 || >=26.13.1`). Cordis `4.2.1` / plugin include+loader+group `1.2.1` / timer `1.3.1` / `schemastery` 3.20.1, one strict family. This Host allows PowerShell to omit `description`; the plugin's rc.5-targeted tool-card/result semantics and foreground timeout → background state are pinned with assertions. Linux/Windows verification boundaries are in [session-recovery.md](docs/session-recovery.md) |
| `0.4.0-rc.1` | retained exact target on this `0.9.4-rc.2` candidate line (unpublished prerelease, not Stable): `@deepseek-ai/dsh@0.4.0-rc.1` (tag `dsh-v0.4.0-rc.1`, commit `a27af8b2…81bc`; official tarball 5,999,217 B, SHA-256 `eaf28241…d6ce`); Node `^24.22.3 || >=26.13.1`; Cordis `4.3.0` / plugin include+loader+group `1.3.0` / timer `1.4.0` / `schemastery` 3.21.0, one strict family; does not widen to any other `0.4.x`; Linux and existing-Actions Windows targeted boundaries are in the delivery report |
| `0.4.0-rc.2` | new exact target on this `0.9.4-rc.2` candidate line (unpublished prerelease, not Stable): `@deepseek-ai/dsh@0.4.0-rc.2` (tag `dsh-v0.4.0-rc.2`, commit `29eacede…ffd`; official tarball 6,000,535 B, SHA-256 `133eac8e…6c07`); Node `^24.22.3 || >=26.13.1`; Cordis `4.3.0` / plugin include+loader+group `1.3.0` / timer `1.4.0` / `schemastery` 3.21.0, one strict family; does not widen to any other `0.4.x`; Linux and existing-Actions Windows targeted boundaries are in the delivery report |
| `0.3.0-rc.5` | **default development line**: the committed manifest and lock install it and the default Linux leg runs the full probe set; the Windows ConPTY leg covers `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4` and `0.3.0-rc.5`; exact `0.4.0-rc.1` / `0.4.0-rc.2` are covered by the Linux+Windows `rc1-target` / `rc2-target`; `0.2.2-rc.1`..`0.2.2-rc.5` is retired with no positive CI leg |
| `0.2.1-rc.5` / `0.2.1-rc.2` / `0.2.0-rc.1` / `0.2.0-rc.2` | **dropped in `0.9.1-rc.3`**: `dshReleases` says `incompatible`, so a store still on one refuses instead of loading an unverified host |
| `0.1.7-rc.1` / `0.1.7-rc.2` | **dropped in 0.8.4-rc.1**: `dshReleases` says `incompatible` and the launcher refuses it, so a user still on that line gets "upgrade" rather than a half-working plugin |
| `0.1.5` and older | **unsupported as of 0.8.0**, with an explicit `incompatible` entry in `dshReleases` |

The declared window is the exact union
`0.3.0-rc.1 || 0.3.0-rc.2 || 0.3.0-rc.3 || 0.3.0-rc.4 || 0.3.0-rc.5 || 0.4.0-rc.1 || 0.4.0-rc.2`
Exact dependency matrix: root peer `@deepseek-ai/cordis` is
`4.2.0 || 4.2.1 || 4.3.0` (`0.3.0-rc.1` / `rc.2` need `4.2.0`, `rc.3` / `rc.4` /
`rc.5` need `4.2.1`, and `0.4.0-rc.1` / `0.4.0-rc.2` need `4.3.0`; the retired 0.2.2-only
`4.1.0` leaves); the 15 `@deepseek-ai/dsh-*` peers
(`dsh-agent`, `dsh-agent-default-model`, `dsh-agent-loop`, `dsh-agent-preset`,
`dsh-agent-preset-registry`, `dsh-cmdline`, `dsh-commands`, `dsh-credentials`,
`dsh-llm`, `dsh-session`, `dsh-session-persistence`, `dsh-settings`,
`dsh-subagent`, `dsh-user-approval`, `dsh-user-questions`) and
`dsh.compatibility.dsh` carry the same exact seven-version union; `dshReleases`
marks those seven `compatible` and the other historical lines explicitly
`incompatible` (never silent acceptance), including retired
`0.2.2-rc.1`..`0.2.2-rc.5`; profile is `tui` only. The default `0.3.0-rc.5`
line commits `commander` and `@deepseek-ai/schemastery 3.20.1`. `0.2.2` users
keep pinning the published `dsh-ssh-tui@0.9.3` (no maintenance/security-update
promise). The full per-Host matrix and verification boundaries are in
[session-recovery.md](docs/session-recovery.md) and historical
[release-notes-0.9.3.md](docs/release-notes-0.9.3.md).

(peer dependencies and `dshReleases` state the same fact), not an unbounded
semver range. Node.js `>=24.9.0` is required. Every release re-installs those
versions in a clean tree and re-runs the types, the suite and the real-PTY
probes — not "no errors, so it probably works".

### Search endpoint and billing boundary (0.9 candidate)

On rc.5, DeepSeek model routes (`deepseek-official` / `deepseek-account`) default to
**Messages Search**; other routes, or a request with no model route, may select the
**Search API**. `llm-deepseek.baseURL` is only the model gateway and does **not**
constrain the search endpoint. Legacy Messages Search uses its own
`web-search-deepseek.baseURL` / `DEEPSEEK_SEARCH_BASE_URL` (default
`https://api.deepseek.com/anthropic/v1/messages`) and its own key; the Search API
follows its own source origin and key instead of inheriting the model gateway.

Search requests may be billed separately upstream, but Relay token totals cover
conversation-turn usage only: the auxiliary search-request event carries no usage
and never enters `/status` Relay totals. The tests use a fake key, loopback/mock HTTP
and a `fetch` tripwire — they never contact the real official endpoint or a gateway.

## A warning before the Desktop section

> ⚠ **Do not add this plugin to a Desktop (or `web`) profile.** It is not "installed but
> idle" — it crashes the application. The desktop host's command line belongs to the web
> app (it passes `--no-open`), and dsh does not arbitrate: every app plugin parses the
> same argv with *its own* grammar, and an unknown flag exits the process. From 0.8.2 the
> plugin's startup row declines a command line that is not its own (the desktop launcher,
> or a web app that has already taken over); 0.8.1 and earlier exited 1 with
> `error: unknown option '--no-open'`, and the app reported
> `dsh desktop host exited with 1` and died. If it is already in there, remove the four
> `ssh-tui-*` rows from `profiles\desktop\cordis.patch.yml` (or restore that file from a
> backup) and the application works again.

## Desktop Harness users, read this first

**The official desktop app (<https://www.deepseek.com/harness/>) does not need this plugin** — use its own UI
or `dsh web`. This plugin is a *terminal* UI and must run on a real TTY; the launcher the desktop app puts on
your PATH (`DeepSeek Harness.exe` with `ELECTRON_RUN_AS_NODE`) is a GUI-subsystem process with no console, so
`dsh --profile tui` cannot start under it. For a terminal session, install the npm CLI:

```bash
npm i -g @deepseek-ai/dsh@0.3.0-rc.5  # a real console runtime
dsh --profile tui                # from a terminal or an SSH session
```

**Under the desktop app this plugin stays inert rather than failing**: it logs one "inactive here" line through `ctx.logger` and mounts nothing (no locks, no timers, no update check), so the desktop never shows a failed plugin and cannot be broken by it. A profile that would rather fail loudly can set `requireTerminal: true`.

The full diagnosis, both desktop defects, the strategy and a copy-paste-ready upstream issue are in [`docs/desktop.md`](docs/desktop.md) and [`docs/upstream-desktop-report.md`](docs/upstream-desktop-report.md).

## Requirements

- Node.js >= 24.9.0
- `@deepseek-ai/dsh` CLI: `npm i -g @deepseek-ai/dsh@0.3.0-rc.5` (install it at one of the seven retained exact hosts: `0.3.0-rc.1` / `0.3.0-rc.2` / `0.3.0-rc.3` / `0.3.0-rc.4` / `0.3.0-rc.5` / `0.4.0-rc.1` / `0.4.0-rc.2`. `0.2.2-rc.1`..`0.2.2-rc.5` is retired by `0.9.4-rc.2` (users pin published `dsh-ssh-tui@0.9.3`); the `0.2.0` and `0.2.1` lines were dropped in `0.9.1-rc.3`. The default leg installs the committed manifest and gets the full real-PTY probe set; every other leg rewrites the manifest with `scripts/ci-pin-line.mjs` and installs from scratch without a lock. `test-windows` runs the same five 0.3.0 ConPTY lines; the exact `0.4.0-rc.1` / `0.4.0-rc.2` targets run on both OSes in `rc1-target` / `rc2-target`. **`0.1.7` and older are no longer supported** — if the install is refused, upgrade the host first)
- pnpm (used by `dsh plugin` to manage profile dependencies)
- an ANSI terminal (SSH directly, or PowerShell / Windows Terminal on Windows)

**Windows acceptance boundary (Windows Terminal over SSH vs native local ConPTY)**:
these are two different acceptance paths. ① **Native local ConPTY**: running
`dsh --profile tui` directly in Windows Terminal / PowerShell, where the Host is
started through hidden PowerShell + ConPTY and named pipes. CI's `test-windows`
runs its ten legs only on the GitHub Windows runner's native ConPTY (unit suite,
packed-artifact smoke, unmodified-pack single Cordis, real PTY probes including
`--picker-enter` real Picker Enter attaching the same Host); that runner is test
infrastructure, does not make Windows Server supported, and does not replace
real-machine acceptance. ② **Windows Terminal over SSH to a remote host**:
`ssh host` and running `dsh --profile tui` on a Linux host uses the Linux PTY +
SSH relay; Windows Terminal only contributes client terminal capabilities, so
the Windows Host path (hidden PowerShell, named pipes, ConPTY) is not exercised
by CI. ③ **Real-person Windows Terminal SSH long-task acceptance**: on
2026-12-23 the Owner completed core 1–6 on Windows Terminal over SSH to a Linux
`0.3.0-rc.4` host using the frozen dev `0.9.3` artifact: PASS (same long task
about 1m28s, disconnect 22s, narrow scope); Linux isolated mock 160/160. Those
results belong to the frozen dev artifact bytes; **the RC bytes (`0.9.3-rc.1`)
have NOT been human-tested** and are not claimed as tested; the published `0.9.3-rc.2`
prerelease and this unpublished `0.9.3` stable candidate bytes have also not been
human-tested on real Windows. Windows 11,
specific terminal/IME combinations and extra human notification items remain
`NOT_MEASURED`; the Windows first-save intermittent remains `OPEN` (the final
CI did not reproduce it; no claim that the root cause is fixed).
`node scripts/tui-mock-probe.mjs --picker-enter` is an independent real Picker
Enter scenario kept on both Linux and Windows isolated probe lanes; direct
`--resume` or logical `stepPicker` coverage is **not** an equivalent substitute.
- **Windows**: install, troubleshooting and how to read `/doctor` are in [docs/windows.md](docs/windows.md)

## Install

The recommended install is the command at the top of this README:
`dsh plugin --profile tui add dsh-ssh-tui@0.9.3`. The CLI pulls npm, writes the
profile dependency, and appends this package to `dsh.profile.bundles`
because the manifest declares `dsh.bundle`. Use an exact version for a
reproducible install; `@latest` follows whatever the stable channel points at
later. At the 2026-12-15 publication readback, `latest` and `next` both pointed
at `0.9.2`, while `next` stays at `0.9.2-rc.1`.

Optional: put a SuperGrok subscription on dsh (standalone plugin, this TUI is not required):

```sh
dsh plugin --profile tui add dsh-llm-xai-oauth@latest
dsh plugin --profile headless add dsh-llm-xai-oauth@latest
```

SuperGrok access tokens last about an hour. The TUI refreshes a due token on open, and `/usage` force-refreshes once after HTTP 401. If dsh is not running overnight, install the companion refresher or the next session starts with 401:

```sh
npx dsh-llm-xai-oauth daemon --install
```

See [dsh-llm-xai-oauth](https://github.com/cyjyyd/dsh-llm-xai-oauth).

Smoke the route before opening the TUI. The TUI exits immediately without a TTY:

```sh
dsh --profile headless "Reply with exactly: tui-install-ok. Do not use tools."
dsh --profile tui
```

From a checkout: `node scripts/smoke-headless.mjs` (or `bash scripts/smoke-headless.sh`; prints an outcome summary, never a token).

### After an SSH drop

Closing the laptop or an idle jump host tears down the TTY. The TUI treats
SIGHUP, stdin close, and a failed TTY write as hangup: it drops the display
and flushes the session log. **Idle hangup does not keep the Host** (next
`--resume` replays the log). A busy turn — thinking, reply, tools, subagents —
**keeps the Host**. Reconnect with the same command — the picker prefers a live
process (labelled reattachable) and clearly separates it from history-only rows.
Do not start a second Host:

```sh
dsh --profile tui --resume                 # picker (live hosts first)
dsh --profile tui --resume <session-id>    # attach if live, else resume the log
```

The picker distinguishes three recovery cases: a live verified Host is
**reattachable** (one keystroke in; **occupied** if another window still answers
the terminal probe and asks for takeover confirmation), a Host that exited,
restarted or was replaced is **history only** (reads the durable log; it never
re-attaches the old process), and an unverified identity or health is **needs
confirmation**: it is never guessed reattachable and never silently turned into a
new active session. A reachable pending channel attaches only after explicit
`y`/Enter confirmation; a zombie with no answering channel cannot be attached and
does not start a new Host. When a row says occupied, `--resume <session-id>` is
refused rather than kicking that window: take it over from the **picker** instead
— select the row and confirm with `y` / Enter, and the other window exits.

The `0.9.3` candidate line (unreleased; inherited from the published `0.9.3-rc.2` prerelease; read-only status F1–F3 retained from the published `0.9.3-rc.1` candidate line) adds an
independent status badge beside those four recovery states: picker rows can show
**busy · detached**, **waiting for you**, **history only**, **needs
confirmation** or **status unknown** without changing the recovery text,
takeover confirmation, sorting/filtering/paging/keys or history actions; `/status`
appends the verified task/turn state, turn start, duration, last activity,
pending questions, active subagents and source/trust tier. Missing old-Host
capability or unhealthy fields read **unknown** — never a fake percentage and
never history treated as online. See [session recovery](docs/session-recovery.md).

The `0.9.3` candidate line (unreleased; inherited from the published `0.9.3-rc.2` prerelease; F4, retained from the published `0.9.3-rc.1` candidate line) also extends `/notify` from
question-wait alerts into **optional** background lifecycle notifications:
`/notify events` shows the switches; `/notify events completed failed waiting`
explicitly opts in to turn completed / turn failed / waiting for user (aliases
`error`, `waiting-user`; commas allowed); `/notify events off` clears the three
switches; `/notify off` clears target and switches. All three new events are
**off by default**, and old configs (just an `ssh-tui.notify` command) keep
legacy question-notify semantics; missing fields after migration remain off;
`/notify mail|smtp|local ...` only sets the target and never opts in implicitly.
Events reuse the same read-only F1 Host lifecycle model, distinguish the
single turn from task/Host state, and fire only while nobody is attached
(background): one notification per turn/state, absorbed across status polls,
duplicate events, reconnects and history replay (future facts still notify
after reconnect). Payloads carry only stable ids/states/times/counts (session
id, turn number, task/turn state, safe outcome token, ISO timestamp,
pending/subagent counts, resume command) — never prompts, question text, tool
arguments, error messages, full paths, credentials/keys or private logs. With
the minimal `waiting` event enabled, a waiting question is announced by that
redacted event instead of the legacy question body; with it off, the legacy
body keeps its original semantics. Legacy question notifications keep the
existing environment contract: they inherit configured
`DSH_TUI_NOTIFY_SMTP_USER` / `DSH_TUI_NOTIFY_SMTP_PASSWORD` and other
same-prefix transport settings from `process.env`, overriding only the current
question facts and explicit SMTP values; lifecycle events strip only known old
question/lifecycle payload fields while preserving configured transport/SMTP
fallback and explicit SMTP overrides (support boundary in
[docs/remote-ops.md](docs/remote-ops.md)). Delivery is asynchronous on the existing
shell-command backend (no built-in Slack/mail service, no public ingress, no
auto-approval, no second session writer); spawn errors, timeouts or non-zero
exits are recorded to Host stderr and shown as the last result in `/notify`
status without affecting the turn result, UI or connection. See
[docs/remote-ops.md](docs/remote-ops.md).

**A cut link does not block you.** When SSH dies the server usually does not
know yet: sshd waits for TCP keepalive (which can be hours), the launcher stays
connected to the display channel, and the lock still reads `attached`. So the
Host asks the **terminal itself** (a cursor round trip through the relay — see
`scripts/tui-cut-probe.mjs`). A terminal that cannot answer means that window is
gone, the picker says **reattachable**, one keystroke attaches, and so does
`--resume <session-id>`. Only a terminal that confirms it is still there needs
the takeover question above — and that answer is resolved *before* the list is
painted, so a row never says occupied and then changes its mind.

A second Host on the same `sessionId` is refused (it would steal the jsonl
and approvals). Locks live under `$DSH_HOME/tui-locks/`; the display socket
under `$DSH_HOME/tui-socks/`. A leftover lock from a crash is stolen if the
pid is dead. `DSH_TUI_NO_SESSION_LOCK=1` skips this.

A busy hangup pauses the turn by default (cancelled). After attach, send another
message to continue. `/disconnect continue`, `ssh-tui.disconnect: continue`,
or `DSH_TUI_DISCONNECT=continue` leaves the turn running in the background;
approvals and questions wait until a Display attaches. Idle hangup exits
immediately. A leftover Host holds the session's kernel write lock
(`session.lock`), which is exactly what makes the Web UI refuse the same session
(`resume failed for session … is already owned by an active write handle`), so
once the turn it stayed for has finished it waits at most one more minute
(`DSH_TUI_IDLE_EXIT_MS`, or `ssh-tui.idleExit` in settings.yaml, in
milliseconds; `0`/`off` restores the old behavior) and then exits, handing the
lock back — long enough for the old window to reattach, after which `--resume`
reopens the flushed log. A Host that never finishes its turn still falls back to
`DSH_TUI_DETACHED_IDLE_MS` (6h). Optional: wrap the TUI in tmux.
Copy-paste recipes for keeping a session reachable (tmux, screen, systemd --user, long turns) are in [`docs/remote-ops.md`](docs/remote-ops.md) (Chinese for now), together with what the `reconnected N times · away X` and `away …` transcript lines mean.

New sessions inherit the directory you launched from. Resuming a session
`chdir`s into that session's recorded working directory. The footer shows
`目录:srv` (last path segment); click it to print the full path.

On start, if npm has a newer `dsh-ssh-tui`, a first-launch picker offers
**Update now / Later / Skip this version**. Update now installs the exact
version just looked up (`dsh plugin --profile tui add dsh-ssh-tui@<version>`),
not `@latest`: pnpm resolves `@latest` a second time, and a release still inside
its `minimumReleaseAge` window is then skipped silently — the install succeeds
and you are left on the old one. It asks you to restart afterwards.
Set `DSH_TUI_NO_UPDATE_CHECK=1` to skip. `/status` also shows the plugin version, the link chip, the quota window, and whether the subagent model is in the same family as the parent route.

From git:

```sh
git clone https://github.com/cyjyyd/dsh-ssh-tui.git
cd dsh-ssh-tui
node scripts/install.mjs          # installs into the `tui` profile
```

`bash scripts/install.sh` is a thin wrapper around that script, so it does the
same thing where bash exists. On Windows run the Node form — there is no bash.

Or manually:

```sh
npm install --no-audit --no-fund
npm run build
dsh plugin --profile tui add "link:$(pwd)"
```

The PowerShell equivalent, since `$(pwd)` is a POSIX substitution:

```powershell
npm install --no-audit --no-fund
npm run build
dsh plugin --profile tui add "link:$((Get-Location).Path)"
```

### The preset roster `/mode` needs

A terminal profile built on `dsh-base` composes no preset roster (only the Web
bundle, `@deepseek-ai/dsh-web-app`, does), and DSH STORE accepts additive bundle
patches with plugin-owned ids and no `@deepseek-ai/*` module names — so this
plugin's own patch cannot mount the roster. The row belongs to the profile's
user layer, and it is not just the `/mode` menu: the preset owns
`ask_user_question`, `present`, PTC's presentation layer, and the subagent
model-selection rows, so without it those tools are absent from the agent's
catalog.

Three ways to repair it (idempotent, pick one):

1. **In-app**: `/mode fix` writes the block below and tells you to restart.
   This is the generic path — an npm install and the in-app "Update now" both go
   through `dsh plugin add` and never run the repository scripts.
2. From a checkout: `node scripts/profile-rows.mjs [profile]`
   (default `tui`; `bash scripts/ensure-profile-rows.sh` is the same command).
3. By hand, in `$DSH_HOME/profiles/<profile>/cordis.patch.yml`:

```yaml
- insert:
    - id: agent-presets
      name: '@deepseek-ai/dsh-agent-presets'
      config:
        default: standard
```

The script also mounts `code-runtime` (the TypeScript runtime the `ptc` preset
needs) and `subagent-model-selection-settings` (the host-owned delegation
setting), and skips a profile that already composes the roster (one bundling
`@deepseek-ai/dsh-web-app`, for example). Restart the TUI to pick it up.
The reverse order bites: adding `dsh-web-app` to a profile that already carries
this block lists the roster row twice, and the second mount fails with
`service "agentPresets" has been registered` — delete the block first.

Without the row, the TUI prints a boot line ("No agent-preset roster is
composed…"), `/mode` reports the patch path plus the `/mode fix` entry point,
and `node scripts/verify.mjs` (`scripts/verify.sh`) says the same. Preset identity is per module instance,
so a dsh install tree carrying two copies of `@deepseek-ai/dsh-scope` (an
npm-nested checkout can) fails the mount with `refusing to compose an unscoped
context`; a global `npm i -g` install is not affected.

For the optional **智能路由模式 (routing-suite)** mode, also run:

```sh
node scripts/install-routing-suite.mjs
```

The script adds `dsh-routing-suite`, registers its preset for the `/mode`
menu, and mounts the in-box loopback `webServer` service (`127.0.0.1` on an
OS-assigned port) that the plugin requires for its read-only status API.

Set `DEEPSEEK_API_KEY` (or a `$DSH_HOME/settings.yaml` / `.env` with the
credentials), then start:

```sh
dsh --profile tui
```

Verify and uninstall:

```sh
node scripts/verify.mjs
node scripts/uninstall.mjs
```

## First-launch setup

On first launch (when no API key is configured) the TUI opens a setup wizard:

1. choose a provider template, matching the official Models page:
   - DeepSeek official;
   - OpenCode Go (`opencode.ai/zen/go/v1`, Responses protocol);
   - OpenCode Go · Completions (same gateway on its chat route; Zen's model list
     does not publish which route a model speaks, so pick this row for one that
     only answers `/chat/completions`);
   - Command Code (`api.commandcode.ai`, Completions protocol, with its own quota);
   - Command Code · Responses (same gateway and key on its Responses route; the
     gateway lists 55 of 71 models on both routes, 8 on Completions only, and the
     Claude family on Messages only — pick the row that matches your model);
   - custom OpenAI-compatible gateway (Completions);
   - custom OpenAI Responses gateway;
   - Anthropic Messages-compatible gateway;
2. for custom providers, enter a lowercase Provider ID (permanent), base URL,
   API key (masked while typing), and one or more model IDs — each step has a
   sensible template default. On the models step, press `Ctrl+F` to fetch the
   current model list straight from the provider endpoint, then press Enter to
   open a checklist of what was fetched (the template's models are pre-checked:
   the listing offers candidates, it does not configure them all for you). When
   more than one model is kept, a second step picks which one this session
   should run; typing a model list instead skips both questions;
3. confirm and save.

The wizard sizes each model's context window automatically: the endpoint
`/models` capacities first, then the installed pi-ai catalog by model name
(stripping the thinking-level suffixes providers bake into an id — `-high`,
`-low`, `-thinking` — plus `vendor/` prefixes, `:free` tags, and date stamps).
Only when some pick still has no capacity does a route-default step appear,
pre-filled with the smallest window the route proved, so accepting it needs no
typing; when every pick matched, that step is skipped entirely. What is saved
is the route-level `defaultContextWindow`, which models added later through
`/model` inherit too — and `/model` itself looks the model up in the catalog
first, writing that model's `contextWindow` directly when it matches.

The wizard writes the key to `~/.dsh/.credentials.yaml` when no environment
variable shadows it; if the machine injects `DEEPSEEK_API_KEY` from
`/etc/profile.d` or similar, it writes `~/.dsh/env.sh` (sourced by
`~/.profile` / `~/.bashrc` / `~/.zshenv` / `~/.zshrc` automatically,
idempotently) so your
value wins on the next launch. On Windows it runs `setx` and writes
`%USERPROFILE%\.dsh\env.cmd` as a fallback. Custom gateway base URLs are saved
to `$DSH_HOME/settings.yaml` as an `llm-pi-ai.providers.<id>` route (the same
shape the official custom-provider form writes). After saving a custom
provider, exit and launch with:

The wizard also remembers the selected provider/model in
`agent-default-model` (the same settings memory the official Models page
uses), so after setup you can just run:

```sh
dsh --profile tui
```

`--provider <id> --model <id>` remains available as a temporary override.

**One gateway is one provider.** `llm-pi-ai` stores the wire protocol on the
provider entry (one protocol per route), so a gateway whose catalogue spans
protocols is kept as sibling rows — `command-code`,
`command-code-completions`, `command-code-messages`. `/provider`, `/model` and
`/submodel` present those as a single supplier: the model list is the union of
the rows, a pick is filed on the row that can actually speak its protocol
(taken from the gateway's own `supported_endpoints`, else from where the model
is already configured), and the remembered choice is keyed by the gateway's id
so the next `/provider` still shows one row. Command Code and OpenCode Go are
both such gateways.

You can reopen the wizard at any time with:

```sh
/setup
```

## Cross-platform support

- **Windows**: the display channel is a named pipe
  (`\\.\pipe\dsh-tui-<8-hex DSH_HOME>-<session name>-<8-hex session id>`) — the only
  local socket Windows can listen on — and it is reclaimed when the Host exits. Readiness
  is probed with a real connect, and a Host that exits early is reported at once with its
  stderr (`%USERPROFILE%\.dsh\tui-socks\<session>.err`). Session locks check a live pid
  with `Get-Process` (image name plus creation time), so a recycled pid is recognised as
  stale instead of reported as a phantom zombie Host.
- **Legacy Windows consoles without VT support**: set `DSH_TUI_NO_ALT_SCREEN=1` (and
  `--no-color` if needed) to skip the alternate-screen escape sequences.
- **Footer speed** (`135 tok/s`) is measured from the first token the model emits to the
  settled step, and is rebuilt when a session is replayed with `--resume`. A step with no
  usable timing shows `首字 1.2s` instead.
- **Emoji / CJK width**: BMP symbols carrying the Unicode `Emoji` property are budgeted two
  cells, and the painter asks for the narrow text form (VS15) plus a reserving space. A
  monospace font that lacks the glyph still makes the terminal fall back to a wider colour
  emoji, so pick a font that covers what you use (Noto Sans Mono CJK, for instance).
- **Keyboard input** accepts both `\x7f` and `\x08` backspace, and both `\r` / `\r\n`
  line endings.
- **Subagent route**: the identity row always carries `sub:<model>` — the route every child
  inherits — with the effort in parentheses when `/subeffort` set one, e.g.
  `sub:grok-4.5(xhigh)`. While the child is on the parent's own provider the chip keeps the
  row's mute; only a `/submodel` pin onto a *different* provider colours it and prefixes the
  provider (`sub:xai/grok-4.5`). The full route is in the header and `/status`.

## Usage

| Key | Action |
| --- | --- |
| `Enter` | send; while running, steer; with empty input, toggle the selected card, or open the full view when the selected row is a reply (`Esc` returns). Oversized tool bodies open a dedicated inspect view too |
| `Tab` | complete the highlighted slash command |
| `↑` / `↓` | empty input with cards in the session: walk up from the newest **reply or card** in screen order (the `▶` marker is only ever on the selected row); with no card at all (plain Q&A, or right after `/clear`) the key keeps its history meaning — select a reply there with `Alt+4` or `Ctrl+N`/`Ctrl+P`. Otherwise history (↓ past the newest item restores the live draft) |
| `Ctrl+R` | expand the latest card; once something is selected, expand or collapse all (a selected reply keeps its selection) |
| `Ctrl+T` | fold the input box (display-only) |
| `Alt+1` / `2` / `3` / `4` | jump to latest thinking / plan / subagent / reply (a reply is selected, ready for `/copy`) |
| `/find [kind] query` | search and jump to the full matching message (`thinking` `plan` `subagent` `reply` `prompt` `tool`), which is also selected. `Ctrl+/` or `Alt+/` opens it |
| `/copy` | copy the selected card or reply **as written** to the local clipboard (latest reply if none is selected; OSC 52). The selection survives, so pressing it twice copies the same thing. Inside a full view the copy key (`Ctrl+Shift+C`) takes **the body on screen** — a tool body, a changes diff, or the reply as written — and the overlay echoes the confirmation |
| `/retryauth [on\|off]` | auto-retry once when the *provider* rejects a request (HTTP 401/403 while a local credential is configured); off by default. The three-step diagnosis is in [`docs/remote-ops.md`](docs/remote-ops.md) §4.8 |
| `/theme [name]` | palette: `default` / `catppuccin` / `gruvbox` / `mono` (emits no colour at all — bold, dim and underline carry the differences). `/theme` lists them and marks the current one; the choice is remembered, and `DSH_TUI_THEME` overrides it for one launch |
| Question dialog | ↑/↓ moves the highlight and `●` marks what Enter will submit; in a multi-select, Space (or a digit/letter) ticks a row (`✓`), Enter submits the ticked set (or the highlighted row if none is ticked), Esc cancels |
| `Ctrl+G` / `Alt+N` | next search hit; `Alt+P` previous |
| `Esc` | drop selection → scroll to bottom → cancel the running turn |
| `Ctrl+C` | cancel the running turn; press twice when idle to exit |
| `Ctrl+D` | exit |
| `Ctrl+L` | redraw |
| `y` / `n` / `Esc` | answer an approval prompt |
| `1..9` + `Enter` | answer an `ask_user_question` dialog: `1..9` picks directly, `Enter` takes the highlighted option (the first by default), `Esc` cancels |

Type `/` to see slash-command suggestions — the panel merges the TUI's own
commands (`/find`, `/copy`, `/model`, `/effort`, `/provider`, `/language`, `/view`, `/disconnect`, `/approval`, `/help`, ...) with every command the harness
registers (`/goal`, `/plan`, `/compact`, `/permission`, `/feedback`, ...).
`/approval auto` allows low-risk shapes (reads/builds/tests, workspace
`edit`/`write`/`read`), auto-rejects danger (`rm -rf`, `sudo`, `curl|sh`,
`git push --force`, sensitive-path reads) and feeds the reason back to the
model, and sends unrecognized shapes (`npm publish`, interpreter `-c`/`-e`)
to the subagent-model reviewer (user message + args/reason/sandbox; English
UI uses the English reviewer; `authorization=yes` required). `/approval
status` also reports how many AI reviews ran this session.
The status row shows context occupancy as a capacity meter over the routed
model's context window (DSH `contextPressure`, provider-agnostic); the bands are
the harness's own pressure levels, so 80% turns the meter yellow and 95% red —
exactly where compaction starts warning.
`/status` prints the same figures, plus everything the row gave up: turns,
steps, input/output/cached tokens, the session total (with the accounting it
came from), model time, tool time, cache hit and the exact last-step and
running `tokens/sec`. Warnings fire near 80%/95%; idle
auto-`/compact` starts near 72% so recovery is not left to a mid-turn
overflow. `/compact` shows a spinning compact card and footer until it
finishes, then the tokens recovered. `Tab` completes, `Enter` runs.
`/help` lists everything. `/language` (alias `/lang`) opens a picker, or
`/language zh` / `/language en` switches immediately. `DSH_TUI_LANG` wins,
then `ssh-tui.language` in `$DSH_HOME/settings.yaml`, then `LANG` /
`LC_MESSAGES`. Unknown and `C` locales stay Chinese.
`/view` switches the workspace between **detailed** (default: thinking and
per-tool cards) and **compact**. Compact follows Codex: thinking is hidden
and the transcript interleaves as "reply → called N tools → edited N files →
next reply"; merged cards carry a git-style red/green `-13 +24` line stat,
expand with `Enter` (edits list files and paint the diff), the state dot
goes red only when everything failed, and a live plan stays pinned above
the composer. This is not `/mode` (agent presets). The choice is stored as
`ssh-tui.view`.

`/model` lists models for the **current** provider only. On SuperGrok that
is `grok-4.6` / `grok-4.5` plus reasoning effort (`xhigh` on 4.6). `/provider`
switches provider, then model; it takes effect on the **next request** — no
restart. Each provider’s last model and effort is remembered. `/setup` adds
or updates one API-key provider without wiping the others. SuperGrok / X
Premium uses local OAuth and does not need a key.

For OpenCode and other third-party providers, `/model` queries the provider's
endpoint (`GET {baseURL}/models`) for a live model list, falling back to the
configured catalog when the endpoint cannot be reached. Picking a model that
is not stored in the provider profile automatically adds it to
`llm-pi-ai.providers.<id>.models` so the harness can serve it.

Subagents follow the parent session's provider by default. Switching
provider/model persists the subagent model automatically (closest name to
the parent's, `flash`-suffixed ids first — `deepseek-v4-flash`,
`grok-4.5`); no dialog is shown, and `/submodel` still overrides it.
`/submodel [model-id]` picks (or directly sets) the subagent model, and
`/subeffort` picks the subagent reasoning effort or restores the provider
default. Both commands are remembered under `ssh-tui-subagent` in
`$DSH_HOME/settings.yaml`.
`/subagents` lists active subagents, and `/subagents kill <session-id> [more ids...]`
releases selected continuable children using the harness 0.1.1
`drainContinuableChildren` capability.

### Each session keeps its own route (`$DSH_HOME/tui-session-routes.json`)

The settings above are the **software-level default**: a new session starts
there. What a session actually ran on — the parent provider/model/effort plus
the subagent route, including a child pinned to another supplier — is recorded
separately, and `--resume` applies it automatically with one line saying so:

```
Resumed on this session's recorded route: xai/grok-4.6 (xhigh) · subagent deepseek-official/deepseek-v4-flash
```

This is what cross-provider children made necessary: under one global default,
session A can run its children on DeepSeek while session B runs them on xAI, and
a resume that only knew the software default would mix the two up. The rules:

- a **new session** is unaffected — it still starts from `settings.yaml`;
- on **resume** the record beats the default, but an explicit `--provider` /
  `--model` flag still wins: that is what this launch asked for;
- a restored subagent route applies to **that session only** and is not written
  back to `ssh-tui-subagent`, so one resume cannot change the default for every
  later session;
- the record is written when a route settles (`/model`, `/provider`,
  `/submodel`, `/subeffort`, `/setup`) and at the start of every turn, which
  catches a preset or a hand-edited `settings.yaml`; nothing is written when
  nothing changed;
- the newest 200 sessions are kept and older ones fall out; an unreadable file
  reads as "no record" and the default applies;
- when the **recorded provider no longer exists** (removed or renamed), the whole
  record is dropped and the launch falls back to the app-level defaults — model,
  effort and subagent together — saying which supplier it fell back from. A
  removed *child* pin is narrower: the parent route stays and the children fall
  back to the app-level subagent setting. If not even the default can be routed
  to, an error names it, lists what is available, and points at `/setup` and
  `/provider`. Availability is judged permissively (the four built-ins, the
  adapter list, a configured `llm-pi-ai` profile): calling a dead route alive
  costs the harness's own error, calling a live one dead would silently lose the
  session's route.

Each subagent is its own collapsible card. One or many children start collapsed,
so the parent transcript stays readable; `Enter`, click, empty-input `↑`/`↓`,
and `Ctrl+R` expand or collapse them independently. Running cards show a spinner,
and the status/title line shows `⠋ 子代理 N` instead of mixing child output
into the parent stream.

The plan strip pins only the **latest incomplete plan**. When the model
opens a new plan in the same turn, the previous one archives into the
scrolling transcript and the dock shows the new one. A finished plan says
「计划任务已全部完成」, not 「计划模式已关闭」. If a turn ends with open todos, the strip says 「本轮未收尾」, stops
spinning, and sends one follow-up asking the model to `todo_write` the
real statuses. The `/` menu and
approval/question dialogs yield that bottom space. `exit_plan_mode` is
markdown. `ask_user_question` still opens a dialog and leaves a collapsed
`提问用户` card. `/goal` is a collapsed `目标` card. `/find thinking foo`
or `Alt+1..4` jumps to the matching category.

Interrupted streaming output keeps the already-generated prefix and is marked
`⚠ interrupted`; team collaboration session events (`team/*`) are surfaced as
system messages. Harness slash commands that accept image attachments are
labelled `(images ok)` in the command list and completion hints.

`/usage` (alias `/balance`; `/quota` still works) follows the **current** provider:

- **DeepSeek official** `GET {baseURL}/user/balance`;
- **OpenAI Completions gateways** probe `/user/balance` and `credit_grants`;
- **SuperGrok** reads `GET cli-chat-proxy.grok.com/v1/billing` (weekly remaining %);
- **OpenCode Go** reads the official `/v1/usage` windows (5-hour / week / month);
- **Command Code** reads `/alpha/billing/credits` (5-hour / week windows plus the USD credit pool);
- **OpenCode Zen** is metered — the TUI points at `https://opencode.ai/zen`.

OpenCode Go / Command Code / SuperGrok quota is fetched silently at start and every 10
model steps (every 4 when an hourly window is near a threshold). The footer
shows plan name + remaining bar + percent; on a narrow row the plan name
drops first. DeepSeek official and queryable OpenAI-compatible gateways put
remaining prepaid balance on the footer (`bal 86.42 CNY`). A ⚠ transcript
line appears only when remaining crosses 50% / 25% / 10% / 5%. `/usage` or
`/balance` still prints the full snapshot.

The startup screen shows the official DeepSeek whale logo (rendered from the
harness favicon) in the DeepSeek brand color, with the wordmark below it. The
logo scales to the terminal width — a 52-column variant on wide terminals,
down to a compact variant on narrow ones — so it never looks squeezed. A
horizontal rule separates the workspace (transcript, reasoning, tool cards)
from the input area.

While the turn runs, a Codex-style `⠋ Working  (1s · Esc to interrupt)`
card sits at the bottom of the workspace. The shimmer header is the first
closed `**bold**` line of the model's thinking — it stays `Working` until
one arrives — and the live tool summary word-wraps under `  └ ` for up to
three rows with an ellipsis on the last. The card yields as soon as the
reply itself starts streaming.

Model reasoning blocks are collapsed by default: while thinking a compact
`▸ 思考中 ⠹ · N 字 · Ns` line with a spinner replaces the raw stream, and
after the turn each block collapses to a `▸ 已思考 · N 行` summary without
its content. The thinking block can be expanded live while streaming to watch
the raw reasoning as it arrives. Assistant replies render in normal white with
terminal markdown support: heading levels (H1 enlarged/underlined, H2
underlined, H3 colored), bold (bright white so it still contrasts on CJK fonts), italic, inline code, fenced code blocks,
lists, quotes, and links all get ANSI styling while remaining
width-wrapped for the terminal. System-prompt / `<system-reminder>` / `AGENTS.md` injections collapse to a
`提示词注入:系统预设 AGENTS.MD` card (sources joined when several match).
Reasoning, tool, subagent, plan, question, and prompt cards are
each expandable/collapsible independently. Empty input: `↑`/`↓` (same as
`Ctrl+N`/`Ctrl+P`) move the highlight, `Enter` toggles, `Ctrl+R` expands the latest card (or all once selected),
`Esc` drops the selection. Click a card header to toggle it. Subagent cards
start collapsed even when several run at once. `Alt+1..4` jumps to the latest
thinking / plan / subagent / reply.

The transcript is scrollable: `PgUp`/`PgDn` or the mouse wheel move back
through earlier reasoning blocks and tool calls, a `↑ 已回看 N 行` indicator
shows the scroll position, and `Esc` (or sending a message) returns to the
live bottom.

The terminal window title mirrors the session state while unfocused: an
animated spinner plus `运行中 · 工具 N` while working, `✓ 已完成` for a few
seconds after completion, and `待命` when idle. A terminal bell rings on
completion (`DSH_TUI_NO_BELL=1` disables it).

Tool calls render as compact cards instead of raw argument JSON. The title
stays the default foreground; the status dot is yellow / green / red for
running / ok / error. A successful call shows the dot alone — no `[ok]`
suffix — while a failure still carries `[error]` and an in-flight call
`[running…]` (plus `[退出码 N]` / `[信号 X]` when a shell exits). Consecutive
reads or edits of the same path fold into one card (`×N`, cumulative
chars/lines, appended diffs, a brief flip animation).
Shell tools show the command as dim-grey `$ command`. File mutations
(`edit` / `write` / `str_replace_editor`) carry a git-style red/green
deletions/additions stat in the header (` -13 +24`; zero parts drop out)
and start collapsed like every other card. Expanding one paints the
applied change git-style: a path header, `-` lines on a dark-red
background, `+` lines on a dark-green background, and a
`└ +N -M · K file(s)` footer. If the body would overflow the workspace, a
dedicated inspect view opens (`Esc` returns to the session). Other tools
show a short argument summary and start collapsed. Expanded generic calls
convert their JSON arguments and JSON results into readable indented
content — key/value fields, bullet lists, and multiline blocks for
code/content — instead of raw JSON text.

A web-aligned session stats line sits below the input box: turn/step counts,
model and tool wall time, first-token latency, tokens/second, cache-hit
percentage, and billed input/output tokens (`输入 12.3K · 输出 1.2K`), updated
as the session progresses.

While a turn is waiting on the provider, the status line shows
`等待响应 Ns`; if nothing arrives for 60s a warning appears and `Esc` /
`Ctrl+C` cancels the turn. Follow-ups sent while a turn is running are
acknowledged immediately (`⚡ … 排队 N`) and take effect at the next step
boundary, so the UI never looks frozen. Long-running work is not
misclassified: while tools are executing the status shows `工具执行中 N`,
and while subagents are running it shows `⠋ 子代理 N` (no
`等待响应`/stall warning). Plan mode adds `计划模式`, and a pending question
adds `等待用户回答` / `计划待审`. Child output stays inside that child's
collapsed card instead of being prefixed onto parent transcript lines;
`/subagents` lists active runs.

`/mode` opens the agent-mode picker backed by dsh's official preset roster:
标准模式 (standard), PTC 模式 (ptc; `code` on dsh 0.1.1), 极简模式 (minimal), 创造模式 (cordis),
智能路由模式 (routing-suite, from `dsh-routing-suite`),
plus any locally authored presets (e.g. `whoami-standard`). On a session that
has not produced work the switch applies immediately; otherwise it is remembered
as the default for the next launch. The active mode is shown in the
header/status line.

Shipped presets are labelled in the active `/language` (Standard / Minimal /
PTC / Cordis in English, 标准模式 / 极简模式 / PTC 模式 / 创造模式 in Chinese); a
preset you authored keeps the name in its own `preset.yml`. `/mode <id|label>`
switches directly, e.g. `/mode minimal` or `/mode 极简模式`. When the roster row
is missing, the TUI says so at boot and `/mode` reports the profile patch path
plus the `/mode fix` repair — see
[The preset roster `/mode` needs](#the-preset-roster-mode-needs).

```sh
dsh --profile tui --model deepseek-v4-flash
dsh --profile tui --no-color
dsh --profile tui --resume <session-id>
```

`dsh --profile tui` starts a fresh session directly in the main interface.
`dsh --profile tui --resume` (or `dsh --profile tui resume`) opens the
history-session picker before the main interface; `dsh --profile tui --resume
<session-id>` (or `dsh --profile tui resume <session-id>`) skips the picker
and resumes directly. `dsh --profile tui --new` explicitly starts fresh
without the picker. Resuming happens at launch: there is no in-app session
switch.

Picker keys: the visible page is nine rows so `1-9` always map onto every
on-screen item (`0` starts a new session). `↑`/`↓` (or `Ctrl+P`/`Ctrl+N`)
move the highlight; `Enter` resumes the focused row. Typing (or `/` /
`Ctrl+F`) filters by title, session id, or cwd; `PgUp`/`PgDn` page; `Esc`
first leaves the filter, then cancels. The history list itself is not
capped. Reading is lazy: the first nine sessions are inspected and painted
only once their titles are known — no raw id is ever shown and then
replaced — and older sessions are read when you reach for them (press
`↓`/`PgDn`/`End` past the last row, or filter, which looks deeper on its
own). Labels are cached in `$DSH_HOME/tui-session-index.json`.
New and resume launches paint a splash immediately; the frontend relay
spawns the Host without waiting for the plugin loader. Resuming a session
skips token chunks and lays out only the visible tail on the first paint.

## Jump-host / proxied SSH

Each paint is one `stdout.write` of dirty rows only, so a jump host or
corporate proxy does not see one SSH packet per line. Local ttys use 80 ms.
Over SSH the TUI probes CSI 6n and picks 80 / 160 / 250 / 400 ms from the
round-trip. It keeps measuring — 8 s after the attach, then every 20 s (a
measurement that moved is confirmed 5 s later) — and both the chip and the paint
tier follow the median of the last three, so a jittery entry cannot pin either
at the slowest tier. `DSH_TUI_PAINT_MS` always wins (40–1000). The stats line
starts with `SSH ●●●○ 90ms` (1 pip red, 2 yellow, 3+ green). The probe
does not write into the transcript.

Idle hangup exits the Host. A *busy* session keeps the Host alive so you can attach
back; whether the turn itself keeps running across the gap is the `/disconnect`
policy (`pause` stops it by default, `continue` finishes it in the background).
`--resume` attaches to that process. Do not start a second Host.

## Troubleshooting (Q&A)

Find your symptom; each answer is what to do, not a change log.

### Start-up and install

- **`dsh-ssh-tui: both stdin and stdout must be TTYs`** — start it from a real terminal or
  SSH session; a pipe, CI, or `&` background job will not do.
- **Windows install, the scripts, and how to read `/doctor`** — [docs/windows.md](docs/windows.md)
  has a 30-second install, a "what to check first when it will not start" table, and what the
  `●` / `⚠` / `✖` marks in a `/doctor` report mean.
- **Windows: `host display socket did not appear`** — upgrade
  (`dsh plugin --profile tui add dsh-ssh-tui@latest`); older builds waited 15 seconds and
  timed out on the named pipe. If it still fails, attach `/diag` to an issue.
- **Windows: the in-app update reports `spawn dsh ENOENT`** — an older updater spawned a
  bare `dsh`, which on Windows is a `dsh.cmd` shim. Run
  `dsh plugin --profile tui add dsh-ssh-tui@latest` once from the command line; the in-app
  update works from then on, and it installs the version it looked up rather than `@latest`.
- **pnpm refuses to run the build script of a git dependency** — add the key pnpm prints to
  `allowBuilds` in the profile's `pnpm-workspace.yaml`, then reinstall.
- **After an upgrade `/mode` reports a missing service, or the preset tools vanish** — run
  `/doctor`: it judges the deployment composition item by item (patch parses, roster and
  code-runtime composed, no row mounted twice, host version inside the compatibility table,
  two `@deepseek-ai/dsh-scope` installs) and gives a verdict, its evidence and the command
  that acts on it. `/doctor --fix` writes the missing rows into `cordis.patch.yml`, keeping
  a `.bak-<timestamp>`; a restart picks it up.
- **"session is already running on pid N / attachable"** — that Host is alive: attach with
  `dsh --profile tui --resume`. Do not open a second window; clear `$DSH_HOME/tui-locks/`
  only once the pid is really gone.

### Sessions and locks

- **The Web UI refuses a session (`already owned by an active write handle`)** — the Host
  left over from an SSH drop still holds the write lock; it exits within a minute of the
  turn settling (`DSH_TUI_IDLE_EXIT_MS` / `ssh-tui.idleExit`). You can also attach to it
  with `--resume` and keep working.
- **The first `--resume` fails with `write EPIPE`, the second works** — the launcher waits
  and retries once by itself. If it keeps failing, `/diag` prints the channel and lock
  verdict chain, including the leftover-socket-file case.
- **Too many history sessions to tell apart** — filter the `--resume` picker by title,
  session id or working directory (`/` or `Ctrl+F`); older history is read on demand when
  you filter or page to the end, and the counter shows how many are still unloaded.

### Display and terminal

- **Windows: no colour at all, just black and white** — 0.7.0 read the unset `TERM` of a
  Windows session as "no terminal". Pin the palette to recover it:
  `set DSH_TUI_COLOR_DEPTH=8` (or `256` / `truecolor`); `/diag` prints the resolved palette
  and the hints behind it.
- **Colours look wrong, or a diff is one solid block you cannot read** — pin the palette
  with `DSH_TUI_COLOR_DEPTH=truecolor|256|8|none`. At `256` a diff is dark grey with green
  or red text; at `none` there is no colour at all, but `+`/`-`, `●`, `⚠` and `✖` remain —
  status is never carried by colour alone.
- **CJK or emoji crowd the characters next to them** — use a monospace font that covers
  them (Noto Sans Mono CJK, for instance). Those symbols are budgeted two cells and the
  painter asks for the narrow text form; a font without the glyph still makes the terminal
  fall back to a wider colour emoji.
- **The screen cannot keep up on a slow link** — `DSH_TUI_PAINT_MS` sets the paint interval
  (40–1000 ms: smaller is snappier and sends more); unset, it follows the round-trip,
  which is re-measured while the session runs (80 / 160 / 250 / 400 ms, median of the last
  three) — see `scripts/tui-rtt-probe.mjs`.
- **The model “thinks, then says it is done”** — that is an **empty turn from upstream**: some
  gateways map a Gemini/Claude thought part onto `reasoning_content` and then finish with
  `finish_reason: stop` and no content at all, so the harness assembles a reply that is only
  thinking and the turn legitimately ends. The TUI now says so in the transcript
  (“upstream ended this turn after thinking only … it is not really done — press Enter or send
  another message to continue”) instead of letting 完成 read as an answer. Measured on one
  gateway (`google-ai-pro` / `gemini-3.8-flash-high`): about **29%** of turns, with the rest of
  the same session replying normally.
- **Screen reader, or you want a log** — start with `DSH_TUI_LINE_MODE=1`: plain appended
  lines, no cursor control, safe to `tee`.
- **Title bar or bell does nothing** — the terminal needs OSC 0 and BEL; `DSH_TUI_NO_BELL=1`
  turns the bell off.
- **Whole-row backgrounds are too loud on a dark terminal** — `DSH_TUI_COLOR_DEPTH=none`
  drops them; diffs still read through `+`/`-`.

- **Box drawing and dots render as garbage** — the console code page is not UTF-8. The UI
  redraws its chrome in ASCII automatically (rules as `-`, status dots as `*`, the warning as
  `!`) and `/diag` says so on its terminal line; `chcp 65001` or Windows Terminal restores the
  glyphs. `DSH_TUI_ASCII=1` forces ASCII, `=0` forces Unicode. See [docs/windows.md](docs/windows.md).
- **Terminal compatibility** — what each terminal is allowed and promised (Windows Terminal,
  conhost, GNOME, XFCE, Konsole, xterm, tmux, screen, the Linux console) is tabulated in
  [docs/terminals.md](docs/terminals.md); `/diag` prints the verdict it used, and
  `DSH_TUI_TERM_CAPS` overrides it.

- **File permissions** — `env.sh`/`env.cmd` (API keys), `.credentials.yaml`, the SuperGrok token and the
  lock/socket directories are `0600`/`0700` on POSIX, and on Windows a single-user ACL (`icacls` with
  inheritance removed). That matters when `DSH_HOME` lives somewhere shared.

### Status line and quota

- **The quota widget shows `░░░░░░░░ ?%`** — no reading has arrived yet (the API is slow or
  unreachable). It is not `0%`. The TUI asks again every 15 seconds and replaces it with the
  real number and window; if it never does, `/quota` reports the error.
- **There is no quota widget** — only SuperGrok, OpenCode Go and Command Code report quota;
  DeepSeek shows a balance line and a metered Zen route shows none.
- **What do `5Hr` / `1Wk` / `1Mo` mean?** — the window the number belongs to. The smallest
  window is shown by default (5-hour → weekly → monthly); `/quota` lists every window with
  its remaining share and reset time. Threshold alerts still fire on the tightest window.
- **The model name has no provider prefix** — the status line shows the model alone
  (`provider/model` is truncated to the model); the full route is in the header and
  `/status`, and a `sub:` chip shows the child's model the same way — unless `/submodel`
  pinned another provider, which adds a `provider/` prefix and an accent.
- **The subagent model is not what you want** — `/submodel` picks the model, `/subeffort`
  the reasoning effort, `/status` shows the current pair.
- **No `tok/s`** — that turn had no measurable model tokens; a step with only a first-token
  time shows `首字 1.2s`.
- **The footer is stuck on "compacting" and `/compact` says one is already running** — the Host
  exited mid-compaction, so the log has a `compaction/start` with no `end` and the resumed card
  stays on "running" forever. Restart and resume the same session: the replay settles every such
  compaction as interrupted, which frees the footer and the command again. Before 0.7.2 the same
  restart still helps (the stale card is never written back to the log).
- **The plan strip asked for leftover todos only once** — that is deliberate: one reminder
  per open list, so a turn end never spawns another turn forever. To see it again, complete
  the list and start a new one.

### Drops and proxies

- **What happens when SSH drops** — idle: flush and exit. Busy (thinking, replying, a tool,
  a subagent): the turn is cancelled by default and the Host stays, so
  `dsh --profile tui --resume` attaches to it; `/disconnect continue` lets it run to
  completion instead. Do not start a second Host.
  **Windows keeps it too, by a different route**: there the Host is started through the OS
  PowerShell's `Start-Process -WindowStyle Hidden`, so it has a hidden console of its own —
  it neither dies with your window nor makes tool calls flash a console. The one exception
  is a machine with no PowerShell: the launcher then falls back to a direct child, and
  closing the window ends a running turn as well (the session itself is not damaged and
  `--resume` rebuilds it from the log).
- **After reconnecting there is an extra notice line, `^[[17;1R` flashes, and the link chip
  goes hollow** — upgrade; the automatic retry stays in raw mode and drops queued bytes, so
  those replies are no longer echoed.
- **Model requests must go through a proxy** — start dsh with `--use-env-proxy` (not via
  `NODE_OPTIONS`) and split by domain with `NO_PROXY`, keeping domestic hosts that are faster
  direct and every local/intranet address in the list. The recipe and its revert are in
  [docs/remote-ops.md §4.7](docs/remote-ops.md).

### Asking for help

- **You need a readable report for a supporter** — type **`/diag`** in the session (local and
  read-only): versions, platform, session id, `DSH_HOME`, the display channel and whether it
  answers, the Host pid and lock state, link RTT, log format and size, and a verdict chain
  ("attaches to the leftover Host (pid N), do not open a second window"). Deployment
  questions go to **`/doctor`**. Paste both into an issue.

## Development

Platform-sensitive changes (environment variables, child processes, paths, terminal
capability) have their own note: [docs/platform.md](docs/platform.md). The rule is to put the
platform decision in an injectable pure function and assert the Windows branch in a test, so
it reddens on Linux too; `tests/platform-guards.test.mjs` statically rejects a new bare
`spawn('name')`, and CI's `test-windows` leg runs the same suite on a real Windows runner.

```text
src/picker.ts             launch history picker (9-row page, uncapped list, filter)
src/tui.ts                SshTui (re-exports leaf helpers)
src/paint.ts              incremental paint, SSH cadence, picker window
src/stats.ts              session stats ledger (turns/steps, LLM and tool time, TTFT, decode counts)
src/rows.ts               transcript row operations and the visible window (the row array stays in tui.ts)
src/dialogs.ts            dialog key rules (questions, confirm, inspect overlay)
src/commands.ts           slash-command catalog and suggestions
src/auto-approval.ts      rule-table first pass
src/approval-reviewer.ts  AI review prompt and JSON parse
src/i18n/                 zh/en UI catalogs
```

```sh
npm install
npm run build
npm test
```

Two commands that do not ask "is anything broken" but "is anything still held":

```sh
npm run freeze   # the B2 freeze: eight invariants + seven retired paths (unclassified / live source rows / …)
npm run bench    # the perf baseline: stream / wait / report paging / menu move / wizard typing, all incremental
```

The release rules — including the two things CI cannot cover (a Windows machine, and a
first-run home) — are in [docs/release.md](docs/release.md) (Chinese).

## Privacy

All sessions, credentials, and settings live under `$DSH_HOME` (default
`~/.dsh`) — never inside this repository. `.gitignore` excludes
`node_modules/`, build output, `.env*`, keys, session logs, and local state, so
cloning or uploading the repo never carries user sessions or secrets.

Failure-diagnostics remote handoff is **off by default**. When explicitly
enabled, it uploads a metadata-only bundle over pinned mTLS + an encrypted,
signed envelope; it never carries screen/transcript/session content. See
[docs/diagnostics.md](docs/diagnostics.md) (Chinese) for configuration, firewall,
rotation and rollback.

## License

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)

[MIT + No Capture (MITNC-1.1)](LICENSE) applies to original material the project copyright holder is entitled to relicense. It is a source-available license, not an OSI-approved open-source license. `NC` means No Capture, not Creative Commons NonCommercial. Others retain permission to use, modify and distribute the material under its terms, except for an Excluded Party as defined in Section 2.

Section 2 defines Excluded Party in the license text and reserves rights against those parties, including text and data mining. An independent non-Excluded licensee may send the Work to a third-party AI service for its own non-Excluded purposes; that service may perform only the processing the license text allows and receives no right beyond that scope.

Previously granted MIT licenses and third-party terms are unchanged. Copies already released under MITNC-1.0 remain under the license text they shipped with. The license is not a technical access block. See the [upstream MITNC guide](https://github.com/the-shop/mitnc).
