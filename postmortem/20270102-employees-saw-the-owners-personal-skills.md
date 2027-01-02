# Employees on Codex and Antigravity were given the owner's personal skills

| Field                | Value |
| :------------------- | :---- |
| **Date**             | `2027-01-02` |
| **Severity**         | `P1` |
| **Subsystem**        | Codex app-server threads / Antigravity (`agy acp`) launches / employees' skills |
| **Fix Commit(s)**    | `b68f5e8ee` (Codex), `a0dbde962` (Antigravity) |
| **Regression Fence** | `codex-personal-skills.test.ts`, `codex-employee-skills.test.ts`, `antigravity-employee-skills.test.ts`, `employee-personal-skills.test.ts` |

## 1. Symptom

In a test on 2027-01-02 an employee on Codex read a file from the owner's personal skill folder. Every model call of an
employee on Codex or Antigravity carried the names and descriptions of all skills the owner had installed for
themselves. Employees on Pelago Direct never had them.

## 2. Root Cause

- Codex gives each thread the skills of `$CODEX_HOME/skills`, `~/.agents/skills` and the installed plugins. Pelago added
  its own folders (`skills/extraRoots/set`) and never took any away.
- agy reads `~/.agents/skills` and four places under `~/.gemini` for every chat.
- The test ran with a home folder of its own, set by USERPROFILE. Codex on Windows asks the system for the home folder
  of the account and ignores that variable.
- Found on the way: agy loads no skill whose real folder lies outside the folder it works in. The company's skills are
  such links, so an employee on Antigravity did not have them.

## 3. Real Code Fix

- Codex: before an employee's thread opens, Codex is asked which skills it found, and the thread's own configuration
  turns the personal ones off by path (`codex-personal-skills.ts`). Other threads on the same server keep them.
- Antigravity: the names go into `exclude` of `.agents/skills.json` in the employee's own folder, and the company's
  skills are named in its instructions (`antigravity-employee-skills.ts`).

**Invariant**: an employee is given its own skills, the company's and those of its linked projects, on every engine. The
owner's own chats keep everything.

## 4. Permanent Regression Fence

See the table. `codex-employee-skills.test.ts` goes through the real adapter and a separate process.

## 5. Verification

Measured with the real programs, made-up home folders and a stand-in for the model's server, by what the model is sent:
Codex 0.136.0 and 0.180.0, agy 1.5.5 and 1.6.7, all on Linux.

Not covered:

- agy has no setting for skills in `~/.gemini/skills` and `~/.gemini/antigravity-cli/skills`. They leave the `/` menu, but
  the model is still told of them.
- Reading by path where the program asks nobody: Codex inside its sandbox, and agy in `~/.gemini/config/skills` and
  `~/.gemini/antigravity-cli/skills`. Where Pelago is asked, the answer is the one Pelago Direct gives.
- Windows was not measured.
