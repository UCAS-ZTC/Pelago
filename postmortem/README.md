# Pelago Postmortems

Lean, high-signal institutional memory of real P0/P1 incidents and cross-version regressions.
Read relevant reports here **before** modifying a hardened subsystem, and never weaken a linked Regression Fence.

## When to Write a Postmortem

**Write one when:**

- A **P0 or P1** defect affects security, data integrity, credential boundaries, failover/routing correctness, packaging/release integrity, or crash/startup reliability.
- A **cross-version regression** breaks an invariant that previously shipped cleanly.
- The **same bug class recurs** in a subsystem despite an earlier fix.

**Do NOT write one for:**

- Routine feature work, refactors, typo/copy tweaks, or one-off minor UI polish.
- Automated bulk commit dumps — every entry must be intentionally curated and grounded in verified commits.

## Naming & Mandatory Rules

1. **Filename format**: `YYYYMMDD-<short-kebab-slug>.md` (UTC date of the verified fix commit, e.g. `20261224-orcad-template-non-ascii-regex-and-electron-import-leak.md`).
   - Date + slug avoids sequential numbering collisions across parallel PRs and worktrees.
2. **Mandatory Regression Fence**: Every postmortem MUST link to at least one permanent automated fence (Vitest test, static ratchet, or release verification script) that fails if the bug returns.
3. **Facts only**: Cite real commit SHAs, file paths, symbols, and verification commands. Never speculate or fabricate incidents.
4. **Stay lean**: Start from [`TEMPLATE.md`](TEMPLATE.md) and aim for 40–90 lines.

## Index

| Date       | Severity | Subsystem                            | Incident                                                                                                                                                                  | Permanent Regression Fence                                                                                                                              |
| :--------- | :------: | :----------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2027-01-02 |    P1    | Codex / Antigravity / employees' skills | [Employees on Codex and Antigravity were given the owner's personal skills](20270102-employees-saw-the-owners-personal-skills.md) | `codex-personal-skills.test.ts`, `codex-employee-skills.test.ts`, `antigravity-employee-skills.test.ts`, `employee-personal-skills.test.ts` |
| 2027-01-01 |    P1    | Build / Codex engine | [Notes of tasks in English in the installed app, and a command Codex asked about ended its task](20270101-translations-missing-in-the-built-app.md) | `main-locale-subset.test.ts`, `background-commands.test.ts` |
| 2027-01-01 |    P1    | Company tasks / engine turns         | [Unfinished work was handed in while its command still ran](20270101-unfinished-work-handed-in-while-a-command-ran.md) | `background-commands.test.ts`, `background-command-life-watch.test.ts` |
| 2027-01-01 |    P1    | Structured chat recovery / company tasks | [Stopped work was offered and started again after a restart](20270101-stopped-work-resumed-after-restart.md) | `bot-cut-work.test.ts`, `automation-cut-work.test.ts` |
| 2026-12-31 |    P1    | Governance / free shell commands | [`sqlite3` on an employee's own database could read and write any file](20261231-sqlite3-reads-any-file.md) | `employee-database-program.test.ts` |
| 2026-12-30 |    P1    | ACP / Codex / Pelago Direct / Workflows | [Reasoning-only / empty-body turn recorded as success](20261230-empty-answer-turn-marked-success.md) | `acp-empty-answer.test.ts`, `codex-empty-answer.test.ts`, `pelago-direct-empty-answer.test.ts`, `pelago-empty-answer-downstream.test.ts` |
| 2026-12-30 |    P0    | Governance / caller identity | [An employee's command without its name counted as the owner's](20261230-employee-command-counted-as-the-owner.md) | `pelago-workflow-draft-security.test.ts`, `pelago-model-routing-owner-auth.test.ts` |
| 2026-12-29 |    P0    | Presentations / `generate_presentation` | [The real PowerPoint called every deck made by an employee damaged](20261229-powerpoint-called-our-decks-damaged.md) | `pelago-pptx-real-powerpoint.test.ts` |
| 2026-12-29 |    P1    | Model Routing Center / tasks, workflows | [Tasks and workflow steps ran on another program and model than the employee's](20261229-tasks-ran-on-another-model-than-the-employees.md) | `pelago-main-agent.test.ts`, `pelago-pipeline-main-agent.test.ts` |
| 2026-12-29 |    P1    | Codex sessions / gateway             | [Employees on Codex: no connection, no tools, and a chat that could not change its model](20261229-codex-chats-without-tools-or-history.md) | `codex-thread-provider-move.test.ts`, `model-fabric-responses-tools.test.ts` |
| 2026-12-29 |    P2    | Employees' chats / resumed context   | [Every restart told employees that unchanged notes were updated](20261229-restart-called-unchanged-notes-updated.md) | `ztc-shared-turn-restart.test.ts`, `bot-restart-notes.test.ts` |
| 2026-12-29 |    P1    | Verified artifacts / fact check      | [The fact check passed claims with a changed number, unit or negation](20261229-fact-check-passed-changed-facts.md) | `pelago-grounding-number-gate.test.ts`, `pelago-grounding-polarity.test.ts`, `pelago-grounding-true-claims.test.ts` |
| 2026-12-29 |    P1    | Look around / read-only policy       | [Look around refused the commands its own prompt names](20261229-look-around-refused-its-own-commands.md)                                                                | `bot-look-around-commands-work.test.ts`                                                                                                                 |
| 2026-12-28 |    P1    | Structured chat view / delegation    | [Delegation wakes shown in the chat as the user's own messages](20261228-delegation-wakes-shown-as-user-messages.md)                                                     | `pelago-work-notice.test.ts`, `NativeChatWorkNoticeRow.test.tsx`                                                                                        |
| 2026-12-28 |    P0    | SQLite Stores (`PelagoOrgStore`)     | [Missing `schemaVersion` bump causing `no such column: revision_history_json` on upgrade](20261228-pelago-org-sqlite-schema-version-bump.md)                             | `pelago-v39-upgrade-and-shared-brain.test.ts`                                                                                                           |
| 2026-12-28 |    P1    | Pelago Direct / owner provenance     | [A starting turn could be judged by the sender of the turn before it](20261228-turn-trust-read-from-previous-turn.md)                                                     | `bot-turn-recorded.test.ts`                                                                                                                             |
| 2026-12-28 |    P1    | Company delegation / chat delivery   | [Delegation wakes and failover retries silently refused by the chat host](20261228-delegation-wakes-refused-by-chat-host.md)                                              | `pelago-delegation-wake-delivery.test.ts`, `pelago-direct-plain-read.test.ts`                                                                           |
| 2026-12-25 |    P0    | Model Routing Center / Vault         | [Provider cross-origin API key migration & HTTP 200 HTML / truncated stream failover](20261225-provider-cross-origin-key-migration-and-html-stream-failover.md)           | `pelago-model-fabric-methods.test.ts`, `model-fabric-gateway.test.ts`, `model-fabric-inprocess-dispatch.test.ts`, `model-fabric-cross-protocol.test.ts` |
| 2026-12-24 |    P0    | Privacy & Release Security           | [Commit-history secret leaks & raw secret-literal test fixtures bypassing working-tree scan](20261224-privacy-guard-commit-history-secret-leak-prevention.md)             | `config/scripts/ztc/ztc-privacy-guard.test.ts`, `.github/workflows/pelago-privacy-check.yml`                                                            |
| 2026-12-24 |    P1    | Packaging & Native Runtime (`orcad`) | [Unescaped non-ASCII regex literals & Electron import leak breaking cross-platform `orcad-template`](20261224-orcad-template-non-ascii-regex-and-electron-import-leak.md) | `orcad-entry-build.mjs`, `check-runtime-electron-ratchet.mjs`, `verify-packaged-orcad-template.cjs`                                                     |
