# Optional Workspace profile

Workspace support is off by default. The published TUI bundle patch does not mount the official Workspace plugin.

To opt in, copy `profiles/tui-workspace.cordis.yml` into a profile you start explicitly. That profile:

- takes a cross-process lock on the canonical independent storage root before Workspace mounts
- stores Workspace records under `$DSH_HOME/relay-workspace-store`, not the Web Host store
- refuses to start when another live Host already holds that storage
- keeps the lock until the Host exits, including while the display is detached

Session membership uses the official Workspace id and `attachSession`. A working directory is not a Workspace id. Existing Workspace data is not migrated, and an older Host data format is not rewritten.

`/search` runs only when the registry is mounted and this process holds the lock. A missing registry, a busy lock, or an old Host reports the reason and does not fall back to a global search.
