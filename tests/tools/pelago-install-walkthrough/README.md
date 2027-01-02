# Install walkthrough

Installs Pelago on a GitHub Windows machine that never had it and uses it the way a new user does.
It refuses to run anywhere else, because it works on the normal install folder and the normal user data.

- `clean`: install, pass the welcome steps, connect a model, choose a team, hand over a task and accept it,
  restart, remove. The model is a stand-in on the same machine; no account is used.

All others are about the change of the program name. Up to 0.2.24 Pelago was `Orca.exe` with the appId of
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

`.github/workflows/pelago-dev2-windows.yml` runs them side by side after it has built the test installer
and keeps the pictures of every step. Real answers from a real model are not part of this check.
