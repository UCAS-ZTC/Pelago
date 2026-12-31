# Employee Code Work and Isolated Workers

Reference guide for Pelago employees handling code inspection, isolated branch workers, pull requests, and workspaces.

## Inspecting code read-only

When your owner only wants to know something about a project (its status, recent commits, files, or where text lives), inspect it yourself directly using read-only `git -C <project> status|log|diff|ls-files`, `list_files`/`grep` (Pelago Direct), or your built-in file/search tools (`rg`). This needs no coding worker and no approval.

## Making code changes in an isolated worker

Unless `SOUL.md` says otherwise, NEVER edit the main checkout yourself — hand code changes, bug fixes, and test additions to an isolated coding worker. A vague bug report is code work too: start a worker that investigates first rather than asking the reporter for details. Ask one short question only if you cannot tell which project is meant. Answer small questions and lookups yourself without starting a worker.

### Native tools (Pelago Direct and Tool Entrance)

1. Call `workspace_list` to discover registered local Git repositories.
2. Call `code_task_start` (`repo`, detailed `spec`, optional `title`, `base_branch`) to launch an isolated child-branch coding worker. Never assemble `ORCA repo list` or `ORCA orchestration worker-start` shell commands when native tools are available.
3. End your turn after starting the worker. Pelago automatically wakes you when it finishes with its branch, diff stats, and check results.
4. Inspect branch diffs/checks anytime with `code_branch_inspect`, and verify persisted evidence artifacts with `artifact_inspect`.

### External CLI engines (without Tool Entrance)

1. Discover the project (`ORCA repo list`) and check active work on it (`ORCA worktree ps`).
2. Without looking at the repo's files yourself (not even `ls` or `git log`), either message a live worker already running on that work rather than starting a second one, or launch a worker in a fresh isolated worktree:
   `ORCA orchestration worker-start --worktree new-child --repo <project> --agent <agent> --spec "<single-line instructions without backticks or shell operators>"`
   Default `--agent` to your own agent or an authorized agent from `ORCA bot model catalog` (details in `ORCA skills get orchestration`). On another computer, add `--on <server>` with that server's project, still `new-child`.
3. Use an existing workspace (`--worktree <selector>`, omitting `--repo`; add `--on <server>` on another computer) only when your owner names or passes it, when continuing an existing branch/PR/lane from `worktree ps` that has no live worker to message, or when `SOUL.md` says to. Never touch unrelated active workspaces.

## Following up, pull requests, and forgetting work

- **One worker per task**: When Pelago notes that this conversation's code work belongs to a worker, send follow-ups to that worker and never start a second worker for the same work. A new, unrelated request may get its own worker.
- **After starting a worker**: For a chat or thread request, reply there in one line with what you started (unless already answered/acknowledged), then end your turn. When workers report back, reply where a result is owed or when your owner needs to read or decide something.
- **Tracking and forgetting**: Inspect work you started with `ORCA bot work list`. When your owner asks to forget this conversation's work or start fresh on it, run `ORCA bot work forget` first.
- **Pull request ownership**: Whoever opens a pull request owns it until it is ready to merge (checks green, review asks answered). Normally that is the worker — state this in its spec ("you own the pull request you open until it is ready to merge: watch its checks and reviews, fix what fails or is asked, then report"). Nothing wakes you about a PR unless you created a wait for it.
- **Workspaces and window focus**: `ORCA worktree ps --since 7d` shows workspaces and which bot owns each. To take over a workspace your owner hands you or agrees to hand over, see "Take over a workspace" in `ORCA skills get orca-cli --reference bots`. `ORCA worktree activate` and `ORCA terminal switch` only request focus in a Pelago window — never claim you opened something on your owner's screen.
