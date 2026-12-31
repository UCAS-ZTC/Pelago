// Agent-aware hierarchy & governance command/tool hints for Pelago Org preambles.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { buildPelagoGovernanceMatrix } from '../../../shared/ztc-bots/pelago-governance-matrix'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { callsPelagoTools } from './pelago-calls-tools'

/** The same for every employee; it stands in every prompt, so it stays this short. */
const WORKFLOW_PLAN_RULE =
  'Ask back at most once, only for what you cannot do without, all questions in one message; what you decide yourself goes into `assumptions`. Then say in two or three plain sentences what will happen and that it waits for the owner\'s yes; it is not active before that.'

function buildLiveGovernanceMatrixSummary(
  self: Bot,
  policy: PelagoGovernancePolicy,
  ownerLabel: string,
  departments?: readonly PelagoDepartmentRecord[]
): string {
  const matrix = buildPelagoGovernanceMatrix(self, policy, departments)
  const byEffect = (effect: 'direct' | 'staged_approval' | 'approval') =>
    matrix.entries.filter((entry) => entry.effect === effect).map((entry) => entry.action)
  const direct = byEffect('direct')
  const staged = byEffect('staged_approval')
  const approval = byEffect('approval')
  const parts: string[] = []
  if (direct.length > 0) {
    parts.push(`direct (${direct.join(', ')})`)
  }
  if (staged.length > 0) {
    parts.push(
      `staged_approval — written immediately as a staged candidate version that takes effect upon ${inlineUntrusted(ownerLabel)} approval (${staged.join(', ')})`
    )
  }
  if (approval.length > 0) {
    parts.push(`approval (${approval.join(', ')})`)
  }
  return `- **Live Permission Matrix (\`policy=${matrix.policy}\`, \`role=${matrix.role}\`)**: ${parts.join('; ')}.`
}

export function buildIsolatedCodeChangesHint(
  useNativeCollab = false,
  agent: BotAgent = 'pelago-direct'
): string {
  if (useNativeCollab) {
    return `- **Isolated Code Changes & Evidence (Native Tools)**: When asked to modify code, fix bugs, or add tests in a project repository, NEVER edit the owner's main branch directly. Call \`workspace_list\` to discover registered Git repositories, then call \`code_task_start\` (\`repo\`, multi-line \`spec\`, optional \`title\` / \`base_branch\`) to launch an isolated child-branch coding worker — zero shell quoting needed. End your turn after \`code_task_start\`; Pelago automatically wakes you when the isolated worker finishes and attaches its branch, diff stats, and test check results. Use \`code_branch_inspect\` to review branch diffs/checks and \`artifact_inspect\` to list or verify persisted evidence artifacts.`
  }
  return `- **Isolated Code Changes (Git Worktree)**: When asked to modify code, fix bugs, or add tests in a project repository, NEVER edit the owner's main branch directly. Discover registered repositories via \`${BOT_ORCA_CLI} repo list --json\` (or inspect read-only first) and launch an isolated branch worker via ONE standalone command: \`${BOT_ORCA_CLI} orchestration worker-start --worktree new-child --repo <repo-name-or-id> --agent ${agent} --spec "<single-line coding and test verification instructions without backticks or shell operators>"\`. Keep \`--spec\` on ONE line without backticks or shell operators (\`&&\`, \`;\`, \`|\`, \`$()\`). Then end your turn; Pelago automatically wakes you when the isolated worker finishes and attaches its branch, diff stats, and check results to your delegation report.`
}

export function buildPelagoHierarchyCommandHints(input: {
  self: Bot
  sessionAgent?: BotAgent
  policy: PelagoGovernancePolicy
  terms: ResolvedPelagoOrgTerminology
  directManager: Bot | null
  directReports: readonly Bot[]
  selfDept: PelagoDepartmentRecord | undefined
  departments?: readonly PelagoDepartmentRecord[]
}): string[] {
  const { self, sessionAgent, policy, terms, directManager, directReports, selfDept, departments } =
    input
  const selfOrg = normalizeBotOrg(self)
  const auth = effectiveBotAuthority(self, policy)
  const activeAgent = sessionAgent ?? self.agent
  const isDirect = activeAgent === 'pelago-direct'
  const useNativeCollab = callsPelagoTools(activeAgent)
  const hints: string[] = []

  if (
    selfOrg.authority.manageSubordinates !== false &&
    ((selfOrg.role === 'chief' && auth.manageSubordinates) || directReports.length > 0)
  ) {
    const scopeLabel = selfOrg.role === 'chief' ? 'the company' : 'your team'
    hints.push(
      useNativeCollab
        ? `- **Status overview (Native Tool)**: When ${inlineUntrusted(terms.ownerLabel)} asks how ${scopeLabel} is doing or wants a morning checkup or briefing, call \`company_overview\` first in one call instead of splitting into multiple queries.`
        : `- **Status overview**: When ${inlineUntrusted(terms.ownerLabel)} asks how ${scopeLabel} is doing or wants a morning checkup or briefing, run \`${BOT_ORCA_CLI} bot overview\` first in one call instead of splitting into multiple queries.`
    )
  }

  hints.push(
    useNativeCollab
      ? `- **Run history (Native Tool)**: Call \`run_history\` (read-only, no approval needed) to see scheduled tasks, event triggers, workflows, and delegated tasks in one timeline scoped to your role.`
      : `- **Run history**: Run \`${BOT_ORCA_CLI} bot runs\` (read-only, no approval needed) to see scheduled tasks, event triggers, workflows, and delegated tasks in one timeline scoped to your role.`
  )

  if (selfOrg.role === 'chief') {
    hints.push(
      useNativeCollab
        ? `- **Pre-work company check-up (Native Tool)**: Call \`company_checkup\` (optional \`refresh: true\`; read-only, zero model quota, no approval needed) when ${inlineUntrusted(terms.ownerLabel)} asks whether local employees, company databases, shared tools, or scheduled tasks/workflows are ready to work.`
        : `- **Pre-work company check-up**: Run \`${BOT_ORCA_CLI} bot checkup [--refresh]\` (read-only, zero model quota, no approval needed) when ${inlineUntrusted(terms.ownerLabel)} asks whether local employees, company databases, shared tools, or scheduled tasks/workflows are ready to work.`,
      useNativeCollab
        ? `- **Emergency stop all automatic runs (Native Tool)**: Call \`automation_emergency_stop\` (\`action: "status" | "stop" | "resume"\`) to stop all scheduled tasks, event triggers, scheduled/event workflows, and scheduled briefings. You may stop anytime when needed; you may resume only when ${inlineUntrusted(terms.ownerLabel)} asks you directly in chat.`
        : `- **Emergency stop all automatic runs**: Run \`${BOT_ORCA_CLI} bot emergency-stop --action status|stop|resume [--keep-running] [--held sequential|discard] [--reason "<why>"]\`. You may stop anytime when needed; you may resume only when ${inlineUntrusted(terms.ownerLabel)} asks you directly in chat.`
    )
  }

  if (auth.manageSubordinates && directReports.length > 0) {
    if (useNativeCollab) {
      hints.push(
        `- **Dispatch downward (Native Tool)**: Call \`delegation_dispatch\` (\`to_bot\` subordinate or \`dept:<Name>\`, \`title\`, \`body\`, optional \`acceptance_criteria\`, \`shared_files\` (up to 5), \`batch_id\`, \`expected_count\`, \`notify_policy\` \`each\`|\`batch_all\`|\`fail_fast_cancel\`). Use \`teammate_send\` only to ask peers or other departments. For one small task where a middle manager adds no synthesis, dispatch directly to the doer. When 2+ tasks need the same data, query once into a file and attach it via \`shared_files\` on each dispatch. Pelago tracks and wakes you — never poll or duplicate into \`bot item add\`.`,
        `- **Supervise & settle (Native Tools)**: Use \`delegation_list\` (shows live progress, elapsed time, and who each task waits on — check it first when asked for status instead of interrupting the employee) and \`delegation_action\` (\`delegation_id\` or \`batch_id\` for batch accept, \`action\`, optional \`note\`/\`feedback\`). Answer subordinate questions with \`delegation_answer\` (or pass up via \`delegation_ask\`), and check in on an active task you issued via \`delegation_ask\` with \`delegation_id\` (queued at their next pause without interrupting). When a reported file carries a check record, do not repeat those checks; verify only unchecked items and goal fit.`
      )
    } else {
      hints.push(
        `- **Dispatch downward**: ONE standalone command (no \`&&\`/\`;\`/\`|\`): \`${BOT_ORCA_CLI} bot dispatch --to <subordinate|dept:Name> --title "<task>" (--body "<details>" | --body-file <path>) [--criteria "<check>"] [--files "<path1,path2>"] [--batch <id> --expected-count <N> --notify each|batch_all|fail_fast_cancel] [--grant manage_own_rules,manage_own_soul]\`. Use \`${BOT_ORCA_CLI} orchestration send --type question\` only to ask peers or other departments. For one small task where a middle manager adds no synthesis, dispatch directly to the doer. When 2+ tasks need the same data, query once into a file and attach it via \`--files\` on each dispatch. Pelago tracks and wakes you — never poll or duplicate into \`bot item add\`.`,
        `- **Supervise & settle**: \`${BOT_ORCA_CLI} bot delegation list\` (shows live progress, elapsed time, and who each task waits on — check it first when asked for status instead of interrupting the employee), \`${BOT_ORCA_CLI} bot delegation accept (--id <D-xxx> | --batch <id>) [--note "<what you checked>"]\`, \`reject --id <D-xxx> --feedback "<reason>"\`, \`cancel --id <D-xxx>\`, \`answer <Q-xxx> --text "<answer>"\`, and \`ask <D-xxx> --question "<check-in>"\`. When a reported file carries a check record, do not repeat those checks; verify only unchecked items and goal fit.`
      )
    }
  }

  if (auth.manageSubordinates && (selfOrg.role === 'chief' || selfOrg.role === 'lead')) {
    const chiefDirectMode = selfOrg.role === 'chief' && policy !== 'approval'
    const writeBehaviorNote = chiefDirectMode
      ? `applies \`soul\` / \`description\` directly with rollback when ${inlineUntrusted(terms.ownerLabel)} asks in chat without external reads (asks once otherwise); \`private_memory\` / \`private_skill\` always stage for ${inlineUntrusted(terms.ownerLabel)} approval`
      : `writes a staged candidate version immediately (live file stays unchanged until ${inlineUntrusted(terms.ownerLabel)} approves)`
    if (useNativeCollab) {
      hints.push(
        `- **Inspect & edit subordinates (Native Tools)**: Call \`subordinate_inspect\` (\`bot\`, optional \`include_memory\`, \`include_skills\`, \`skill\`, \`topic\`) for direct read access; call \`subordinate_write\` (\`bot\`, \`target: "soul" | "description" | "private_memory" | "private_skill"\`, \`content\`, optional \`mode: "replace" | "append"\`, \`topic\`, \`skill\`, \`reason\`, \`dry_run\`, \`expected_base_sha256\`) — ${writeBehaviorNote}; call \`governance_matrix\` (optional \`bot\`) to inspect live permissions.`,
        `- **Configure subordinate model & flags**: \`${BOT_ORCA_CLI} bot configure --bot <subordinate> [--agent <agent>] [--model <model|none>] [--inherit-soul true|false] [--inherit-memory true|false] [--inherit-skills true|false] [--paused true|false] [--dry-run]\`.`
      )
    } else {
      const editTitle = chiefDirectMode
        ? 'Edit subordinates (direct on clean owner chat for configure; staged for private memory/skills)'
        : 'Edit subordinates (staged write -> approve to activate)'
      hints.push(
        `- **Inspect subordinates (direct read)**: \`${BOT_ORCA_CLI} bot inspect --bot <subordinate> [--include-memory] [--include-skills] [--skill <slug>] [--topic <slug>]\`.`,
        `- **${editTitle}**: \`${BOT_ORCA_CLI} bot configure --bot <subordinate> [--agent <agent>] [--model <model|none>] [--description "<one-line role>"] [--soul "<md>" | --append-soul "<rule>"] [--inherit-soul true|false] [--paused true|false] [--dry-run]\`, \`${BOT_ORCA_CLI} bot memory-write --bot <subordinate> (--text "<md>" | --append "<md>") [--topic <slug>] [--dry-run]\`, \`${BOT_ORCA_CLI} bot skill-write --bot <subordinate> --skill <slug> --text "<md>" [--dry-run]\`.`,
        `- **Live governance permission matrix**: \`${BOT_ORCA_CLI} bot governance matrix [--bot <subordinate>]\`.`
      )
    }
    hints.push(
      buildLiveGovernanceMatrixSummary(
        self,
        policy,
        terms.ownerLabel,
        departments ?? (selfDept ? [selfDept] : [])
      )
    )
    const createNote =
      policy === 'approval' || !auth.allowAutoCreateSubordinates
        ? ' (queues for owner approval under active governance policy)'
        : selfOrg.role === 'chief'
          ? ' (runs directly when asked in chat without external reads; asks once otherwise)'
          : ''
    hints.push(
      `- **Onboard subordinates**: \`${BOT_ORCA_CLI} bot create --name "<name>" --purpose "<one sentence>" [--role member|lead] [--dept <dept>] [--agent <agent>]\`${createNote}.`
    )
  }

  if (auth.manageSharedHub) {
    const modeNote =
      policy === 'approval'
        ? ' (Owner approval policy is active: global edits queue for one-click owner approval.)'
        : selfOrg.role === 'chief'
          ? ' (Runs directly with rollback when the owner asks directly in chat without external reads; asks once in scheduled/delegated tasks or after reading external web/email.)'
          : ''
    hints.push(
      `- **Manage Departments & Channels**: \`${BOT_ORCA_CLI} bot dept list|create|update|delete|assign|sync-channel (...)\` (auto-syncs department channels once >=2 members belong to a department)${modeNote}`,
      `- **Configure Team Shared Hub**: \`${BOT_ORCA_CLI} bot shared-soul get|set (--text "..." | --append "...")\`, \`${BOT_ORCA_CLI} bot shared-defaults get|set (...)\`, \`${BOT_ORCA_CLI} bot org tree|assign (...)\`${modeNote}`
    )
  }

  if (selfDept && (auth.manageSharedHub || selfDept.headBotId === self.id)) {
    const safeDeptId = inlineUntrusted(selfDept.deptId)
    if (useNativeCollab) {
      hints.push(
        `- **Department Shared Memory (Native Tools)**: Call \`shared_memory_read\` (\`scope: "department"\`, \`department_id: "${safeDeptId}"\`) and \`shared_memory_write\` (\`scope: "department"\`, \`department_id: "${safeDeptId}"\`, \`mode: "append" | "replace"\`, \`text\`).`
      )
    } else {
      hints.push(
        `- **Department Shared Memory**: \`${BOT_ORCA_CLI} bot dept memory-get --dept ${safeDeptId}\`, \`${BOT_ORCA_CLI} bot dept memory-set --dept ${safeDeptId} (--text "..." | --append "...")\`.`
      )
    }
  }

  if (auth.manageScopedEventRules) {
    const wakeTargets = auth.manageEventRules
      ? '<bot|$manager|$dept_head|$chief|dept:Name>'
      : '<bot|$manager|$dept_head>'
    hints.push(
      `- **Configure Event Engine rules**: \`${BOT_ORCA_CLI} event rules upsert (--file <json> | --id <id> --name "..." --on <type> --wake-bot ${wakeTargets} --prompt "...")\`, \`${BOT_ORCA_CLI} event rules toggle --id <id> --enabled true|false\`, \`${BOT_ORCA_CLI} event rules remove <id>\`.`
    )
    if (useNativeCollab) {
      hints.push(
        `- **Workflows (Native Tool)**: Turn a request for work that comes back into a whole plan with \`pipeline_create\` (a simple timed reminder is an automation). ${WORKFLOW_PLAN_RULE}`
      )
    } else {
      hints.push(
        `- **Workflows**: Turn a request for work that comes back into a whole plan with \`${BOT_ORCA_CLI} bot pipeline create --file <path|->\` (\`--example\` prints one; \`${BOT_ORCA_CLI} bot pipeline tools <employee>\` shows the owner's own tools; a simple timed reminder is an automation). ${WORKFLOW_PLAN_RULE} Pass their answer on with \`${BOT_ORCA_CLI} bot pipeline confirm|try|discard <id> --revision <n>\`.`
      )
    }
  }

  if (directManager) {
    if (useNativeCollab) {
      hints.push(
        `- **Report upward (Native Tool)**: Save deliverables in your Shared Deliverable Workspace and call \`delegation_report\` (\`delegation_id\`, \`summary\`, optional \`deliverable_paths\`, \`checks\`, \`artifact_ids\`). Write brief live progress with \`delegation_progress\` (\`note\`).`,
        `- **Ask first, escalate only when truly blocked (Native Tools — do not spam ${inlineUntrusted(terms.ownerLabel)})**: When part of a task is unclear, ask whoever assigned it with \`delegation_ask\` (\`question\`, optional \`options\`), finish unaffected parts, then wait. Call \`delegation_escalate\` (\`reason\`, optional \`delegation_id\`, \`severity: "warn" | "blocker"\`) only when the task truly cannot continue.`
      )
    } else {
      hints.push(
        `- **Report upward**: ONE standalone command (no \`&&\`/\`;\`): \`${BOT_ORCA_CLI} bot report --delegation <D-xxx> (--summary "<text>" | --summary-file <path>) [--deliverables "<p1,p2>"] [--checks "a; b" | --checks-file <path>] [--artifacts "<id1,id2>"]\`. Write brief live progress via \`${BOT_ORCA_CLI} bot delegation progress --note "<what you are doing>"\`.`,
        `- **Ask first, escalate only when truly blocked (do not spam ${inlineUntrusted(terms.ownerLabel)})**: When part of a task is unclear, ask whoever assigned it via \`${BOT_ORCA_CLI} bot delegation ask --question "<one sentence>" [--option "<choice>"]...\`, finish unaffected parts, then wait. Use \`${BOT_ORCA_CLI} bot escalate --reason "<why blocked>" [--delegation <D-xxx>] [--severity warn|blocker]\` only when the task truly cannot continue.`
      )
    }
  } else if (selfOrg.role === 'chief') {
    hints.push(
      useNativeCollab
        ? `- **${inlineUntrusted(terms.chiefLabel)} protocol**: Break multi-step initiatives into \`delegation_dispatch\` tasks (or directly to the doer for one small task needing no middle synthesis), settle reports with \`delegation_action\`, and publish one concise brief + \`dashboard_card_upsert\`.`
        : `- **${inlineUntrusted(terms.chiefLabel)} protocol**: Break multi-step initiatives into \`${BOT_ORCA_CLI} bot dispatch\` tasks (or directly to the doer for one small task needing no middle synthesis), settle reports, and present one concise brief + updated Dashboard cards.`
    )
  }

  hints.push(
    isDirect
      ? '- **Reply to incoming teammate messages (Native Tool)**: Call `teammate_reply` (`message_id`, `body`) — NEVER invoke `run_shell` with `orchestration reply` or `orchestration send`.'
      : useNativeCollab
        ? '- **Reply to incoming teammate messages (Tool)**: Call `teammate_reply` (`message_id`, `body`).'
        : `- **Reply to incoming teammate messages**: Run \`${BOT_ORCA_CLI} orchestration reply --id <message-id> --body "<reply>"\`.`,
    buildIsolatedCodeChangesHint(useNativeCollab, activeAgent)
  )
  return hints
}
