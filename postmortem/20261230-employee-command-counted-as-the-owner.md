# An employee's command without its name counted as the owner's

| Field                | Value |
| :------------------- | :---- |
| **Date**             | `2026-12-30` |
| **Severity**         | `P0` |
| **Subsystem**        | Governance / RPC caller identity, workflow plans, approvals |
| **Fix Commit(s)**    | `8db97b86b`, `b7568e9df`, `5015f0271` |
| **Regression Fence** | `pelago-workflow-draft-security.test.ts`, `pelago-model-routing-owner-auth.test.ts`, `pelago-direct-ordinary-work-false-alarms.test.ts` |

## 1. Symptom

Found in a code review, not from a report. In 0.2.1 a `pelago` command started by an employee, but without the environment names that say which employee is calling, was treated as typed by the owner. Such a command could confirm the employee's own workflow plan or pass a governance check without asking.

An owner did see a workflow confirmed that they did not remember confirming. It is not proven that this was the cause; a misclick on a card that had just moved is as likely.

## 2. Root Cause

`isLocalHumanCliCaller` concluded "a human" from what was missing: no session, no token, caller `local-cli`. An employee's shell runs on the same computer under the same user, so leaving the names out was enough. `authorizePelagoGovernance` and the methods for workflow plans then gave that caller the owner's rights.

## 3. Real Code Fix

- RPCs that change or approve something accept the owner only from the desktop window (`assertHostDesktopOwner`), or a verified employee session with that employee's own rights. A bare command line can still read.
- A command or script that names or clears the identity variables (`ORCA_*`, `PELAGO_*`, `env -i`, `-UseNewEnvironment`) is not ordinary work and asks.
- A confirmed plan records where the yes came from (`confirmSource`) and can be undone for 10 seconds.

**Invariant**: missing identity never means the owner. The owner's rights to change things come from the desktop window only.

**Effect on owners**: company settings can no longer be changed from a plain command line.

## 4. Permanent Regression Fence

- `pelago-workflow-draft-security.test.ts`: a stripped command on Pelago Direct, Antigravity and Codex cannot confirm a plan; every changing or approving RPC refuses `local-cli`, while lists stay readable.
- `pelago-model-routing-owner-auth.test.ts`: the same for models and delegations.
- `pelago-direct-ordinary-work-false-alarms.test.ts`: commands that touch the identity names ask.

## 5. Verification

`node_modules/.bin/vitest run --config config/vitest.config.ts src/main/runtime/rpc/methods src/main/pelago-direct`

Not covered: the attack was not tried in the real app, only in tests against the RPC methods.
