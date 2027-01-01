# `sqlite3` on an employee's own database could read and write any file

| Field                | Value |
| :------------------- | :---- |
| **Date**             | `2026-12-31` |
| **Severity**         | `P1` |
| **Subsystem**        | Governance / free shell commands of employees |
| **Fix Commit(s)**    | `4c46d8979` |
| **Regression Fence** | `employee-database-program.test.ts` |

## 1. Symptom

Found by a probe before the release of 0.2.23, not from a report. Since v0.2.22 an employee could run
`sqlite3 my.db "select readfile('<any path>')"` without a question. The same way led to writing a file (`writefile`,
`.output`, `vacuum into`) and to another employee's database (`attach`). Files with passwords and keys were not left
out. Nobody is known to have used it.

## 2. Root Cause

The rule asked whether the database that is named is an ordinary one in the employee's own folder, and blocked a short
list of commands that start a program (`.shell`, `.load`, `load_extension`). `sqlite3` has many more ways to open a
file, in SQL and in its own commands, and SQL that came through a pipe or from a file was not looked at.

## 3. Real Code Fix

- Commands of its own shell pass only when they are on the list of those that show something (`.tables`, `.schema`, ...).
- SQL that names a function or a table for other files, `attach`, or `vacuum into` is handed back without having run.
- A call that does not show its SQL in the command (pipe, redirect, `-init`, `-A`) is handed back as well.

**Invariant**: a program with a language of its own is free only for what its command shows to stay in the file that is
named. Lists of what is dangerous are not enough for it.

## 4. Permanent Regression Fence

`src/main/employee-actions/employee-database-program.test.ts`: 15 ways to another file are refused without a sheet, and
5 ordinary uses run, on Pelago Direct, Antigravity and Codex.

## 5. Verification

`node_modules/.bin/vitest run --config config/vitest.config.ts src/main/employee-actions/employee-database-program.test.ts`

Not covered: programs of a project that open a database by themselves; their code is judged as a script.
