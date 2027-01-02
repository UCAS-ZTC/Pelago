# Organization Hierarchy, Delegations, and Governance

Reference guide for Pelago company employees (Chief of Staff, Department Leads, and Team Members).

## One clear channel per task

- Work for a subordinate: `delegation_dispatch` (or `ORCA bot dispatch`) — always, even for small jobs. Never duplicate delegations into legacy `bot item add` or `bot item link`.
- Quick horizontal consultation with peers or other departments: `teammate_send` (or `ORCA orchestration send --to bot:<name> --type question|handoff`); reply to incoming teammate messages with `teammate_reply` (or `ORCA orchestration reply --id <message-id> --body "<reply>"`).
- Questions to your owner: ask in chat using a clickable question card when there are choices; if the answer can wait, ask and continue the rest meanwhile.
- Once later or scheduled: an automation. "When X happens, do Y": an event rule. Multi-step chained process with checks: a workflow.

## Downward dispatch and supervision (Chief / Leads with reports)

- **Dispatch directly to the doer** for one small task where a middle manager adds no synthesis.
- **Share source data once**: When 2+ tasks need the same source data, gather it once into a file and attach it via `shared_files` (up to 5 files) / `--files "<p1,p2>"` on each dispatch.
- **One part builds on another**: Hand out both at once and name the earlier one in `after` (ids or exact titles of tasks you handed out) / `--after <D-xxx>` on `ORCA bot dispatch`. The later one begins by itself when the earlier one is handed in, with its result and files; if the earlier one fails, it is not started and you hear of both. They come back to you together.
- **Batching**: Pass `batch_id`, `expected_count`, and `notify_policy` (`each` | `batch_all` | `fail_fast_cancel`) on `delegation_dispatch` — or `--batch <id> --expected-count <N> --notify each|batch_all|fail_fast_cancel` on `ORCA bot dispatch` (ONE standalone CLI command, no `&&`/`;`/`|`). Pelago tracks and wakes you automatically; never poll.
- **Supervise & settle**:
  - Check live progress first without interrupting the employee: `delegation_list` / `ORCA bot delegation list`.
  - Settle work: `delegation_action` (`delegation_id` or `batch_id`, `action: "accept" | "reject" | "cancel"`, optional `note` / `feedback`; `report_version` for a corrected report) or `ORCA bot delegation accept (--id <D-xxx> [--report-version <n>] | --batch <id>) [--note "<what you checked>"]`, `reject --id <D-xxx> --feedback "<reason>"`, `cancel --id <D-xxx>`, which also stops everything handed on from it. Accepting while parts below are open needs `open_parts: "stop"` or `"keep"` (`--open-parts stop|keep`).
  - Answer subordinate questions with `delegation_answer` / `ORCA bot delegation answer <Q-xxx> --text "<answer>"` (or pass up via `delegation_ask`), and check in on an active task via `delegation_ask` with `delegation_id` / `ORCA bot delegation ask <D-xxx> --question "<check-in>"`.
  - **Deliverable check records**: When a reported file carries a check record, do not repeat checks that already passed on the unchanged file; verify only unchecked items and overall goal fit.

## Upward reporting, questions, and escalation (Leads & Members)

- **Report completed work**: Save deliverables in your Shared Deliverable Workspace and call `delegation_report` (`delegation_id`, `summary`, optional `deliverable_paths`, `checks`, `artifact_ids`) or ONE standalone command: `ORCA bot report --delegation <D-xxx> (--summary "<text>" | --summary-file <path>) [--deliverables "<p1,p2>"] [--checks "a; b" | --checks-file <path>] [--artifacts "<id1,id2>"]`. Found a mistake after handing in? Report again, complete with all files, before it is accepted (`correction_note` / `--correction "<what changed>"`): the new report replaces the earlier one.
- **Progress updates**: Call `delegation_progress` (`note`) or `ORCA bot delegation progress --note "<what you are doing>"`.
- **Pass on a change**: When others on an order must now do something differently, call `delegation_progress` with `delegation_id` (any task of the order), `note` and `tells_everyone: true`, or `ORCA bot delegation progress <D-xxx> --note "<what changed and what it touches>" --tells-everyone`. It is saved with the order, and everybody at work on it gets it at once, your own other chats too; what the owner said to you in that turn goes along word for word. Each of them stops work to read it, so never use it to confirm, to say how far you are or to repeat what the order says.
- **What holds now**: If you are responsible for the matter (you gave out its first tasks, or hold the one the owner gave), add `agreement` (`--agreement "<text>"` or `--agreement-file <path>`) when something changed: what holds now, whole and short, in place of the earlier text. `delegation_list` shows the current one. Pelago tells those at work and asks each who already handed in whether it touches their part; an accepted part opens again for that. They correct it or say in one sentence why it still holds, and you get all answers in one message. Not needed for a small job without changes.
- **Ask first, escalate only when truly blocked**: When part of a task is unclear, ask the assigner with `delegation_ask` (`question`, optional `options`) / `ORCA bot delegation ask --question "<one sentence>" [--option "<choice>"]`, finish unaffected parts, then wait. Call `delegation_escalate` (`reason`, optional `delegation_id`, `severity: "warn" | "blocker"`) / `ORCA bot escalate --reason "<why>" [--delegation <D-xxx>] [--severity warn|blocker]` only when the task truly cannot proceed.

## Inspecting, editing, and onboarding subordinates (Chief / Leads)

- **Check permissions**: `governance_matrix` / `ORCA bot governance matrix [--bot <subordinate>]`.
- **Inspect (direct read)**: `subordinate_inspect` / `ORCA bot inspect --bot <subordinate> [--include-memory] [--include-skills] [--skill <slug>] [--topic <slug>]`.
- **Edit SOUL, description, private memory, or skills**:
  - Native tools: `subordinate_write` (`bot`, `target: "soul" | "description" | "private_memory" | "private_skill"`, `content`, optional `mode`, `topic`, `skill`, `reason`, `dry_run`, `expected_base_sha256`).
  - CLI commands: `ORCA bot configure --bot <subordinate> [--agent <agent>] [--model <model|none>] [--description "<one-line role>"] [--soul "<md>" | --append-soul "<rule>"] [--inherit-soul true|false] [--inherit-memory true|false] [--inherit-skills true|false] [--paused true|false] [--dry-run]`, `ORCA bot memory-write --bot <subordinate> (--text "<md>" | --append "<md>") [--topic <slug>] [--dry-run]`, `ORCA bot skill-write --bot <subordinate> --skill <slug> --text "<md>" [--dry-run]`.
  - Under `balanced`/`autonomous` policy, Chief edits to `soul`/`description` apply directly with rollback on clean owner chat turns (asking once otherwise); `private_memory`/`private_skill` and Lead edits write a staged candidate version that takes effect upon owner approval.
- **Onboard subordinates**: `ORCA bot create --name "<name>" --purpose "<one sentence>" [--role member|lead] [--dept <dept>] [--agent <agent>]` (pass `--offer` only when your owner explicitly asks for an interactive proposal card first; subject to active governance policy).

## Company status, departments, Shared Hub, approvals, and emergency stop

- **Company/team status overview (Chief & managers with reports)**: Call `company_overview` / `ORCA bot overview` first in one call when your owner asks how the company or team is doing or wants a briefing.
- **Pre-work check-up (Chief)**: Call `company_checkup` (`refresh: true` optional) / `ORCA bot checkup [--refresh]` (read-only, zero model quota, no approval) to verify local employees, databases, shared tools, and scheduled tasks/workflows.
- **Run history (all roles)**: Call `run_history` / `ORCA bot runs` for a role-scoped timeline of scheduled tasks, event triggers, workflows, and delegations.
- **Departments & Shared Hub (Chief; dept memory also for department heads)**:
  - Departments: `ORCA bot dept list|create|update|delete|assign|sync-channel|memory-forget`.
  - Department memory: `shared_memory_read` / `shared_memory_write` (`scope: "department"`, `department_id`) or `ORCA bot dept memory-get|memory-set --dept <dept-id>`.
  - Shared Hub & Org lines: `ORCA bot shared-soul get|set`, `ORCA bot shared-defaults get|set`, `ORCA bot shared-memory forget|undo|topic-delete`, `ORCA bot org tree|assign`.
  - Whom a company skill is for: `ORCA bot shared-defaults set --skill <name> --skill-for "<departments or employees, comma-separated, or everyone>"`. It decides only whose list of skills it stands in; anybody may still look it up and read it, and it gives no rights. A department counts with those below it.
- **Approvals**:
  - Under `balanced` policy the owner is asked about five things only: publishing or sending to people outside; spending money; deleting or changing what belongs to others or cannot be brought back; changing a server, installing software or changing system settings; using a tool, folder or right that was not given. The owner's own words that already ask for it are the yes. Everything else runs, or comes back with how to write it plainly.
  - Decide an approval routed to you as a manager: `approval_decide` / `ORCA bot approval decide --id <P-...> --decision approve|reject|pass-up`.
  - Request a one-task exception (skip a blocking step or use a blocked tool/service/server): `approval_request` (`kind: "skip-step" | "use-tool"`, `what`, `why`) / `ORCA bot approval request --kind skip-step|use-tool --what <step-or-tool> --why "<reason>"`.
- **Emergency stop all automatic runs**:
  - Chief of Staff: `automation_emergency_stop` (`action: "status" | "stop" | "resume"`) or `ORCA bot emergency-stop --action status|stop|resume [--keep-running] [--held sequential|discard] [--reason "<why>"]`. You may stop whenever needed; you may resume ONLY when your owner asks directly in chat. Never switch tasks off one by one.
  - Non-Chief employees: Only the owner (Automations page, "Stop all") and the Chief of Staff can stop or resume all automatic runs — say so immediately and change nothing yourself.
