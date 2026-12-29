# Look around refused the commands its own prompt names

| Field                | Value                                                                                         |
| :------------------- | :-------------------------------------------------------------------------------------------- |
| **Date**             | `2026-12-29`                                                                                  |
| **Severity**         | `P1`                                                                                          |
| **Subsystem**        | Employees' look-around runs / read-only command policy                                        |
| **Fix Commit(s)**    | the commit that adds this file (`fix(look-around): let a look run the commands it is told to`) |
| **Regression Fence** | `src/main/bots/bot-look-around-commands-work.test.ts`, `src/cli/specs/look-around-read-commands.test.ts` |

## 1. Symptom

Look around is on by default and runs every four hours on weekdays. On Windows no employee could save a suggestion, and none could read items, chats or worktrees. Employees on Pelago Direct could not do it on any system. Each run still used model credit. The user saw nothing in Suggestions and no error.

Found on 2026-12-29 in the test company with gm: two employees named real next steps in their last reply and wrote that every `pelago bot ...` command had been refused.

## 2. Root Cause

- `BOT_ORCA_CLI` became `pelago` on Windows in `0102a37c` (v0.1.20), so the prompt named `pelago bot suggest`. `READ_COMMANDS` in `bot-look-around-policy.ts` knows the CLI only as `orca`, so every such command was "not a read".
- `classifyDirectToolPolicy` first asked `isStrictReadOnlyShellCommand`, which allows `git`, `pwd`, `whoami` and `hostname` only. The look's own allow-list behind it was never reached for the CLI or `gh`.
- Behind both checks stood a third. The approval rules (`classifyExecutionGovernanceGate`) knew `git` reads but not the CLI's own, so an allowed `pelago bot item list --all` became an approval sheet for the owner, and the look waited for it without end. The first repair showed this only in the real window.
- The tests used the name `orca` in the policy and never compared the policy with the prompt. A refused command ends a run normally, so the failure counter stayed at zero.

## 3. Real Code Fix

- `withCanonicalCli` reads `pelago` and the POSIX launcher as the one CLI name of the allow-list. The list itself did not grow.
- For a look that acts for its owner, Pelago Direct lets a command through its first check when every part names the CLI or `gh`. Each part must still pass `lookAroundCommandRefusal` for PowerShell and Bash. A chain with `git` or any other program stays with the strict rules, and a shell wrapper is refused.
- `isOwnCliRead` (`pelago-direct-own-cli-read.ts`) lets commands that only view through Pelago's own CLI pass the approval rules, in a look and in every other chat of the owner. `gh` counts only in a look. A view with a pipe or a redirect is sent back to the model with the way to write it.
- The list now names whole commands (`bot-look-around-read-commands.ts`). Its entry `event rules` had also let `event rules remove`, `toggle` and `upsert` through as reads. The host's own governance check still stood behind it, so nothing was changed that way. The list also covers `--help` and the other viewing commands employees are told about.
- Chinese names without quotes, and double quotes with nothing in them that a shell expands, count as plain text: models write employees' names both ways.

**Invariant**: every command a read-only prompt names must be a command that run may execute, for every engine and platform, and none of them may wait for an approval.

## 4. Permanent Regression Fence

`bot-look-around-commands-work.test.ts` takes the commands out of the real prompt for Windows, Linux and macOS and runs each one through the policy of Claude, Codex and Pelago Direct. It asks the approval rules about the same commands in balanced and strict mode and expects no sheet. `src/cli/specs/look-around-read-commands.test.ts` holds the list against every command the CLI has: a command that only begins like a listed one is refused. The first test also keeps writes, wrappers, pipes, redirects, mixed chains and callers other than the owner refused.

## 5. Verification

`pnpm exec vitest run --config config/vitest.config.ts src/main/bots src/main/pelago-direct`

Not covered: a look by a Claude or Codex employee was not tried in a real window.
