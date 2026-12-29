# Install walkthrough

Installs Pelago on a GitHub Windows machine that never had it and uses it the way a new user does.
It refuses to run anywhere else, because it works on the normal install folder and the normal user data.

- `clean`: install, pass the welcome steps, connect a model, choose a team, hand over a task and accept it,
  restart, remove. The model is a stand-in on the same machine; no account is used.
- `update`: install the last published version, build a small company with it, install the new version over it,
  and check that everything is still there and that work goes on.

`.github/workflows/pelago-dev2-windows.yml` runs both after it has built the test installer and keeps the
pictures of every step. Real answers from a real model are not part of this check.
