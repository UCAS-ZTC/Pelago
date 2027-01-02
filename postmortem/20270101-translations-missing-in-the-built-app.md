# 2027-01-01 - Notes of tasks stood in English in the installed app, and a command Codex asked about ended its task

## What happened
1. Why a task stopped ("no quota", "no reason recorded") was shown in English in chats and in the list of runs, although all three catalogs hold the words. The build keeps in the main program only translations whose keys it finds named in the source; these keys were built from a constant at run time, so the whole group was dropped. Every test ran on the full catalogs and was green.
2. An employee on Codex handed in "I will report when it is done" as its result while its command still ran, and was never woken. Codex tells of a command that needs a yes before it has one: with no process, as an ordinary command, and not again afterwards. Pelago took it for over with the turn. The stand-in Codex of the tests never asked for a yes.

## Fix
- The prefix of the keys is written out in the calls of main and shared code.
- A command that was let run on request, and did not end before its turn came to its own end, counts as running: it keeps the task open, its end wakes the employee, and a stop finds its process in Codex's own list.

## Regression Fences
- `src/main/i18n/main-locale-subset.test.ts`: runs the build step itself and compares the group with the full catalog.
- `src/main/pelago-tools/background/background-commands.test.ts`: the stand-in Codex asks for a yes as the real one does.

## Invariants
- A key built at run time begins with a literal prefix inside the call.
- A stand-in engine has to do what the real one does before a rule about that engine counts as tested.
