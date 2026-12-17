---
name: orca-cli
description: >-
  Operate Pelago/Orca-managed worktrees, folder contexts, terminals, repos, automations, worktree
  comments, and Pelago's embedded browser through the `pelago` (or `orca`) CLI. Use when the user says
  "$orca-cli", "Pelago/Orca worktree", "child worktree", "spawn codex/claude in a worktree",
  "read/wait/send Pelago/Orca terminal", "handoff" / "handover" / "give this to another agent",
  "ask/tell/message another agent" (including an agent on a paired Pelago/Orca server), or
  "Pelago/Orca browser". Also use for opening, testing, screenshotting, or checking how a local or
  external web page renders while working in Pelago, unless the user or project names another
  browser tool; plain HTTP or API calls (curl, fetch) do not need it. Prefer it over raw git
  worktree, ad hoc PTYs, or Computer Use when Pelago state is involved. Use Computer Use only
  when a visible window needs GUI control that a CLI, filesystem, or API cannot do.
---

# Orca CLI

This discovery stub loads the version-matched guide from the Orca executable used for this session.

## Resolve the CLI for this session

Choose the executable once and reuse it for every later command:

- If the `ORCA_CLI_COMMAND` environment variable is set, use its value. Pelago exports it
  in sessions it starts when it knows their executable, such as WSL terminals and agent
  chats.
- Otherwise, in a dev checkout whose session exposes `ORCA_DEV_REPO_ROOT`, use `orca-dev`.
- Otherwise, prefer `pelago` when it is available on PATH (on Windows packaged installs,
  prefer `pelago.exe` directly over `pelago.cmd` when passing multiline message bodies).
- If `pelago` is not installed, fall back to `orca` on macOS/Windows, or `orca-ide` on Linux
  outside a Pelago-managed terminal. Never run bare `orca` outside Pelago's terminals on Linux —
  it normally resolves to the GNOME Orca screen reader (`/usr/bin/orca`) and starts speech on
  the user's machine.

Below, `ORCA` is a placeholder for the executable you resolved (`pelago` by default, or the
fallback above). Substitute it before running anything; do not create a shell variable or run
`ORCA` literally. This works the same way in POSIX shells, PowerShell, and cmd.exe.

If the selected executable cannot run, report its exact error and stop. Do not fall through
to another build once an explicit executable was chosen. Exception: on Windows, when
`ORCA_CLI_COMMAND` or `ORCA_TERMINAL_HANDLE` is set (Pelago supplied the executable), a
sandboxed shell that reports it as not recognized or access denied before Pelago itself runs
cannot read Pelago's install. Re-run that command, and later Pelago commands, with escalated
permissions before giving up.

## Load the version-matched guide before running Orca commands

```text
ORCA skills get orca-cli
```

Run `skills get` as shown, without `--json`: `--json` packs the guide into one escaped line.
If your tool cuts the middle out of the guide, read only the missing line range rather than
loading the whole guide again. Prefer `--json` for other commands. Use the selected
executable's `--help` for commands or flags the guide does not cover. A
`runtime_unavailable` error is usually transient while Orca is busy or restarting: wait a
few seconds and retry the command. Before retrying a command that changes something, check
whether it already took effect, and reuse any request ID the error names. `ORCA open` can
bring Orca's window to the front over the user's work, so never run it to retry a failed
command. Run it only when the user asks, or when Orca is really not running:
`ORCA status --json` reports `result.app.running: false` and no `result.app.restarting`, or every command, `ORCA status`
included, still cannot connect after about 30 seconds of retries. If a command fails with
`runtime_access_denied`, your sandbox blocked the connection: re-run it with escalated
permissions, and do not run `ORCA open` or restart Orca. If `skills get` is unknown, explain
that updating Orca restores the guide; use `--help` for read-only discovery and do not guess
unsupported commands.
