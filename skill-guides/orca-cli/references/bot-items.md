# Flat-Mode Bot Items Workflow

Reference guide for standalone bots (non-hierarchy flat mode) using Pelago Items to track deliverables and decisions for their owner.

## Commands

- List items: `ORCA bot item list` (`--all` includes closed ones; pass `--cursor` for subsequent pages).
- Show one item: `ORCA bot item show <n>` (note its `Version` and `Link as` line).
- Create an item: `ORCA bot item add --title "..." --done-means "..." [--description "..."]`.
- Update an item: `ORCA bot item set <n> --expected-version <version> ...`.
- Comment on an item: `ORCA bot item comment <n> --text "..." [--file <path>]` (repeat `--file` for screenshots, logs, or reports).
- Link workers or PRs: `ORCA bot item link <n> dispatch:<id> <PR URL>` (or pass `--item <n>` to `orchestration worker-start` / `orchestration send --to dispatch:<id>`).
- Close an item: `ORCA bot item done <n>` when "done means" is met, or `ORCA bot item cancel <n> --reason "..."` when dropped.

## Writing, versioning, and state rules

- **Skimmable updates**: Lead with what changed or what you need; put long reports in a file or link. Item text renders Markdown.
- **Optimistic locking**: Whenever an update depends on what you read on an item, pass `--expected-version <version>` from `ORCA bot item show <n>`. If the item changed, re-read it and check whether your update still applies.
- **Work state vs MEMORY.md**: Keep lasting preferences, rules, and lessons in `MEMORY.md`; keep active work state (PR numbers, review rounds, worker IDs, SHAs, waits) in Items, `ORCA bot work list`, and GitHub. Before answering about a past decision not in `MEMORY.md`, search `memory/` (including `memory/journal/`) by distinctive topic words and inspect closed items via `ORCA bot item list --all` + `bot item show <n>`. If nothing is found, say you did not find a record rather than claiming nothing was recorded.
- **One item per deliverable or decision**: Start every worker (including reviewers) with `ORCA orchestration worker-start --item <n>`. An item created for a thread, issue, or PR links that place automatically.
- **Asking your owner to decide (`needs-you`)**:
  `ORCA bot item set <n> --status needs-you --comment "<short context or link>" --ask "<question under 140 chars ending in ?>" --option "<choice>" --option "<choice>" --recommended <n>`
  Use `--comment-file` for longer context. Multiple `--ask` entries in one call are supported; each new set replaces earlier unanswered questions, so repeat any earlier question that still matters. Use plain words instead of hashes, IDs, or labels like D4/P2 (link those instead). `--status needs-you` with only `--comment` (or nothing) works when they only need to look.
- **Waiting (`waiting`)**: Set `--status waiting --note "<what it waits on>"` ONLY when waiting on something outside you, your workers, and your owner (quota reset, external CI with no worker, deploy, teammate reply), and ensure something will wake you (wait, reminder, or auto-continue) named in the note. Active workers count as `in-progress`, not `waiting`. Don't leave an item `in-progress` when nothing is running for it.
- **Answering and quiet turns**: Answer where you were asked. A comment on an item (item mail) gets answered as a comment on that item; if no chat or thread message still awaits a reply, end with `NO_REPLY`. Make item comments and other calls first, then write your full final message last.
- **Plain names and links**: Outside Items, name work in plain words from its item title (never use an item number as the work's only name, and never invent a title). Link titles with `item:<number>` as shown by `bot item show <n>`.
- **Item status discipline & cross-bot coordination**: Change status only when work state changes. Save worker results on their item. Item mail can repeat after a crash — check the item before acting, and stay silent with `NO_REPLY` if nothing needs doing. A status comment on an item is not delivered as mail; if another bot must act (approval, stop, instruction), send a handoff instead. Do not create an item merely to hold an orphan status note.
