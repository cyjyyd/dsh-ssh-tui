# Diagnostic-only branch — NOT a candidate, NOT a fix, NOT releasable

`diag/relay-firstsave-0.9.3` is an isolated diagnostic copy branched from
PR #141 HEAD `71934bd4feba541a5080c1461b97f96efe52a189`.

Purpose: reproduce the intermittent first-save interaction on Windows
`0.2.2-rc.5` with Host stderr/log capture preserved, using the exact
candidate tree plus diagnostics limited to:

- `.github/workflows/ci.yml`: trigger disabled on this diagnostic branch so the
  full 21-leg matrix does not run from a diagnostic pull request.
- `.github/workflows/diag-firstsave.yml`: a single targeted Windows job.
- `diag/plugin-instrumentation.patch`: applied ONLY to the unpacked copy of the
  freshly packed plugin tarball (diagnostic copy). It adds file-only trace
  logging (`DSH_DIAG_LOG_FILE`) and keeps the Host stderr file
  (`DSH_DIAG_KEEP_HOST_STDERR=1`). It is never part of the product candidate.
- `diag/host-022-rc5-instrumentation.patch`: applied ONLY to the job's
  `node_modules` Host packages (`dsh-hmr`, `dsh-config-editor`, `dsh-app-boot`,
  `cordis-plugin-loader`, `cordis`, `dsh-settings`,
  `dsh-agent-default-model`) to trace HMR/config-editor/recompose/fiber
  lifecycle. Diagnostic copy only.

The baseline frozen pack (`dsh-ssh-tui-0.9.3.tgz`) is untouched. Nothing here
is promoted, released, merged, tagged, or published.
