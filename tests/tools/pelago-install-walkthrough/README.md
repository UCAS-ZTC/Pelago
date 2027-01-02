# Install walkthrough

Installs Pelago on a GitHub Windows machine that never had it and uses it the way a new user does.
It refuses to run anywhere else, because it works on the normal install folder and the normal user data.

- `clean`: install, pass the welcome steps, connect a model, choose a team, hand over a task and accept it,
  restart, remove. The model is a stand-in on the same machine; no account is used.

The next ones are about the change of the program name. Up to 0.2.24 Pelago was `Orca.exe` with the appId of
the original Orca; since 0.2.25 it is `Pelago.exe` with its own. After every one of them there must be
exactly one Pelago and everything in Windows must lead to it (`windows-identity.mjs`).

- `update`: 0.2.24 with a small company, then the new installer as a person runs it.
- `update-by-updater`: the same through the updater built into 0.2.24, and after it through the one of the
  new version. `update-feed.mjs` stands in for github.com.
- `rollback`: damaged files, `Orca.exe` in use, installer ended while unpacking. 0.2.24 stays as it was.
- `own-folder`: 0.2.24 in a folder the user chose, with a file of theirs in it; a failed and a good update.
- `beside-orca`: a stand-in for an Orca for all users, running, next to 0.2.24. Update and remove Pelago.
- `real-orca`: the current real Orca in the same account; install, update and remove Pelago, update Orca.
- `going-back`: remove the new version and install 0.2.24; run the 0.2.24 installer over the new version.

The last ones are about the move of the company data from `.orca` and `%APPDATA%\Orca` to `.pelago` and
`%APPDATA%\Pelago` (`src/main/data-move`). Each fills 0.2.24 with a company, a saved model key, two tools
that answer only to their own keys, files with Chinese names and long paths, chats, an open task, shared
memory, and entries in Claude and Cursor. Then the new version moves it without a window and is started
once more in the ordinary way.

- `move-data`: the whole way. The old folders stay byte for byte as they were, both tools and the model are
  reached with the saved keys, everything in Claude and Cursor leads to the new folders.
- `move-data-other-user`: the same in a Windows account whose name has a space and Chinese letters.
- `move-interrupted`: ended hard while a big file is copied, then between the two renames, then to the end.
- `move-back`: new work after the move, the way back, 0.2.24 installed again: the new work is there.

`pelago-install-walkthrough/` then also holds `move.jsonl` (what the window would have shown) and the
mover's own report, list and journal as `data-move-*`. No key may be in any of them.

`.github/workflows/pelago-dev2-windows.yml` runs them side by side after it has built the test installer
and keeps the pictures of every step. Real answers from a real model are not part of this check.
To repeat some of them with an installer that is already built:
`gh workflow run pelago-dev2-windows.yml --ref dev2 -f installer_run=<run id> -f scenarios='["move-data"]'`.
