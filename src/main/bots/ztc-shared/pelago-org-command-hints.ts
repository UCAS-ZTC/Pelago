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
  const useNativeCollab = (sessionAgent ?? self.agent) === 'pelago-direct'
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

  if (auth.manageSubordinates && directReports.length > 0) {
    if (useNativeCollab) {
      hints.push(
        `- **Dispatch directives downward (Native Tool)**: Call \`delegation_dispatch\` with \`to_bot\` (\`<subordinate>\` or \`dept:<Name>\`), \`title\`, \`body\`, and optional \`acceptance_criteria\`, \`batch_id\`, \`expected_count\`, \`notify_policy\` (\`each\`|\`batch_all\`|\`fail_fast_cancel\`). Pelago tracks every delegation and wakes you automatically upon completion, failure, or stall — never assemble shell \`bot dispatch\` strings, never poll subordinates, and never duplicate into \`bot item add\`.`,
        `- **Supervise & accept/reject (Native Tools)**: Call \`delegation_list\` to inspect delegation status and \`delegation_action\` (\`delegation_id\`, or \`batch_id\` with \`action: "accept"\` to accept a reported batch, \`action: "accept" | "reject" | "cancel"\`, optional \`feedback\`) to settle deliverables.`
      )
    } else {
      hints.push(
        `- **Dispatch directives downward**: \`${BOT_ORCA_CLI} bot dispatch --to <subordinate|dept:Name> --title "<task>" (--body "<details>" | --body-file <path>) [--criteria "<done check>"] [--batch <batch-id> --expected-count <N> --notify each|batch_all|fail_fast_cancel] [--grant manage_own_rules,manage_own_soul]\` (pass \`--expected-count <N>\` for multi-task fan-out batches; use \`--notify fail_fast_cancel\` to abort active siblings and short-circuit wake immediately on any failure/escalation). Pelago's delegation ledger and event engine automatically track every \`bot dispatch\` and wake you upon completion, failure, or stall — never poll subordinates, never duplicate a \`bot dispatch\` into \`bot item add\` / \`bot item link\`, and invoke each \`${BOT_ORCA_CLI} bot ...\` command as ONE single standalone \`run_shell\` call (never chain commands with \`&&\`, \`;\`, or \`|\`).`,
        `- **Supervise & accept/reject**: \`${BOT_ORCA_CLI} bot delegation list\`, \`${BOT_ORCA_CLI} bot delegation accept --id <D-xxx>\` (or \`--batch <batch-id>\` for reported batch items), \`${BOT_ORCA_CLI} bot delegation reject --id <D-xxx> (--feedback "<reason>" | --feedback-file <path>)\`, \`${BOT_ORCA_CLI} bot delegation cancel --id <D-xxx>\`.`
      )
    }
  }

  if (auth.manageSubordinates && (selfOrg.role === 'chief' || selfOrg.role === 'lead')) {
    if (useNativeCollab) {
      hints.push(
        `- **Inspect & edit subordinates (Native Tools)**: Call \`subordinate_inspect\` (\`bot\`, optional \`include_memory\`, \`include_skills\`, \`skill\`, \`topic\`) for direct read access; call \`subordinate_write\` (\`bot\`, \`target: "soul" | "description" | "private_memory" | "private_skill"\`, \`content\`, optional \`mode: "replace" | "append"\`, \`topic\`, \`skill\`, \`reason\`, \`dry_run\`, \`expected_base_sha256\`) to write a staged candidate version immediately (live file stays unchanged until ${inlineUntrusted(terms.ownerLabel)} approves); call \`governance_matrix\` (optional \`bot\`) to inspect live permissions.`,
        `- **Configure subordinate model & flags**: \`${BOT_ORCA_CLI} bot configure --bot <subordinate> [--agent <agent>] [--model <model|none>] [--inherit-soul true|false] [--inherit-memory true|false] [--inherit-skills true|false] [--paused true|false] [--dry-run]\`.`
      )
    } else {
      hints.push(
        `- **Inspect subordinates (direct read)**: \`${BOT_ORCA_CLI} bot inspect --bot <subordinate> [--include-memory] [--include-skills] [--skill <slug>] [--topic <slug>]\`.`,
        `- **Edit subordinates (staged write -> approve to activate)**: \`${BOT_ORCA_CLI} bot configure --bot <subordinate> [--agent <agent>] [--model <model|none>] [--description "<one-line role>"] [--soul "<md>" | --append-soul "<rule>"] [--inherit-soul true|false] [--paused true|false] [--dry-run]\`, \`${BOT_ORCA_CLI} bot memory-write --bot <subordinate> (--text "<md>" | --append "<md>") [--topic <slug>] [--dry-run]\`, \`${BOT_ORCA_CLI} bot skill-write --bot <subordinate> --skill <slug> --text "<md>" [--dry-run]\`.`,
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
        : ''
    hints.push(
      `- **Onboard subordinates**: \`${BOT_ORCA_CLI} bot create --name "<name>" --purpose "<one sentence>" [--role member|lead] [--dept <dept>] [--agent <agent>]\`${createNote}.`
    )
  }

  if (auth.manageSharedHub) {
    const modeNote =
      policy === 'approval'
        ? ' (Owner approval policy is active: global edits queue for one-click owner approval.)'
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
        `- **Report upward when finishing a directive (Native Tool)**: Save deliverable files into your Shared Deliverable Workspace and call \`delegation_report\` with \`delegation_id\`, a concise \`summary\`, and optional \`deliverable_paths\` / \`artifact_ids\` arrays — no shell command required.`,
        `- **Escalate blockers upward (Native Tool — do not spam ${inlineUntrusted(terms.ownerLabel)} directly)**: Call \`delegation_escalate\` with \`reason\`, optional \`delegation_id\`, and \`severity: "warn" | "blocker"\`.`
      )
    } else {
      hints.push(
        `- **Report upward when finishing a directive**: \`${BOT_ORCA_CLI} bot report --delegation <D-xxx> (--summary "<deliverable>" | --summary-file <path>) [--deliverables "<abs-path1,abs-path2>"] [--artifacts "<art_id1,art_id2>"]\` (run as ONE standalone command without \`&&\`/\`;\` and without shell-quoted JSON; write detailed/structured data into shared deliverable files and attach them via \`--deliverables\`).`,
        `- **Escalate blockers upward (do not spam ${inlineUntrusted(terms.ownerLabel)} directly)**: \`${BOT_ORCA_CLI} bot escalate --reason "<why blocked>" [--delegation <D-xxx>] [--severity warn|blocker]\`.`
      )
    }
  } else if (selfOrg.role === 'chief') {
    hints.push(
      useNativeCollab
        ? `- **${inlineUntrusted(terms.chiefLabel)} protocol**: When ${inlineUntrusted(terms.ownerLabel)} states team policies, org changes, automation goals, or multi-step initiatives, break work down and dispatch via \`delegation_dispatch\` to subordinates or \`dept:<Name>\`, verify deliverables when Pelago wakes you, settle them with \`delegation_action\`, and publish one concise executive brief + live Home briefing card via \`dashboard_card_upsert\`.`
        : `- **${inlineUntrusted(terms.chiefLabel)} protocol**: When ${inlineUntrusted(terms.ownerLabel)} states team policies, org changes, automation goals, or multi-step initiatives, create/update departments, break work down and dispatch to subordinates or \`dept:<Name>\`, verify deliverables when Pelago wakes you, and present one concise executive brief + updated Dashboard cards.`
    )
  }

  hints.push(
    useNativeCollab
      ? '- **Reply to incoming teammate messages (Native Tool)**: Call `teammate_reply` (`message_id`, `body`) — NEVER invoke `run_shell` with `orchestration reply` or `orchestration send`.'
      : `- **Reply to incoming teammate messages**: Run \`${BOT_ORCA_CLI} orchestration reply --id <message-id> --body "<reply>"\`.`,
    buildIsolatedCodeChangesHint(useNativeCollab, sessionAgent ?? self.agent)
  )
  return hints
}
