// Agent-aware hierarchy & governance command/tool hints for Pelago Org preambles.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { BOT_ORCA_CLI } from '../bot-cli-command'

export function buildIsolatedCodeChangesHint(useNativeCollab = false): string {
  if (useNativeCollab) {
    return `- **Isolated Code Changes & Evidence (Native Tools)**: When asked to modify code, fix bugs, or add tests in a project repository, NEVER edit the owner's main branch directly. Call \`workspace_list\` to discover registered Git repositories, then call \`code_task_start\` (\`repo\`, multi-line \`spec\`, optional \`title\` / \`base_branch\`) to launch an isolated child-branch coding worker — zero shell quoting needed. End your turn after \`code_task_start\`; Pelago automatically wakes you when the isolated worker finishes and attaches its branch, diff stats, and test check results. Use \`code_branch_inspect\` to review branch diffs/checks and \`artifact_inspect\` to list or verify persisted evidence artifacts.`
  }
  return `- **Isolated Code Changes (Git Worktree)**: When asked to modify code, fix bugs, or add tests in a project repository, NEVER edit the owner's main branch directly. Discover registered repositories via \`${BOT_ORCA_CLI} repo list --json\` (or inspect read-only first) and launch an isolated branch worker via ONE standalone command: \`${BOT_ORCA_CLI} orchestration worker-start --worktree new-child --repo <repo-name-or-id> --agent pelago-direct --spec "<single-line coding and test verification instructions without backticks or shell operators>"\`. Keep \`--spec\` on ONE line without backticks or shell operators (\`&&\`, \`;\`, \`|\`, \`$()\`). Then end your turn; Pelago automatically wakes you when the isolated worker finishes and attaches its branch, diff stats, and check results to your delegation report.`
}

export function buildPelagoHierarchyCommandHints(input: {
  self: Bot
  sessionAgent?: BotAgent
  policy: PelagoGovernancePolicy
  terms: ResolvedPelagoOrgTerminology
  directManager: Bot | null
  directReports: readonly Bot[]
  selfDept: PelagoDepartmentRecord | undefined
}): string[] {
  const { self, sessionAgent, policy, terms, directManager, directReports, selfDept } = input
  const selfOrg = normalizeBotOrg(self)
  const auth = effectiveBotAuthority(self, policy)
  const useNativeCollab = (sessionAgent ?? self.agent) === 'pelago-direct'
  const hints: string[] = []

  if (auth.manageSubordinates && directReports.length > 0) {
    if (useNativeCollab) {
      hints.push(
        `- **Dispatch directives downward (Native Tool)**: Call \`delegation_dispatch\` with \`to_bot\` (\`<subordinate>\` or \`dept:<Name>\`), \`title\`, \`body\`, and optional \`acceptance_criteria\`, \`batch_id\`, \`expected_count\`, \`notify_policy\` (\`each\`|\`batch_all\`|\`fail_fast_cancel\`). Pelago tracks every delegation and wakes you automatically upon completion, failure, or stall — never assemble shell \`bot dispatch\` strings, never poll subordinates, and never duplicate into \`bot item add\`.`,
        `- **Supervise & accept/reject (Native Tools)**: Call \`delegation_list\` to inspect delegation status and \`delegation_action\` (\`delegation_id\`, \`action: "accept" | "reject" | "cancel"\`, optional \`feedback\`) to settle deliverables.`,
        `- **Configure subordinates**: \`${BOT_ORCA_CLI} bot configure --bot <subordinate> --append-soul "<rule>" [--inherit-soul true|false] [--paused true|false]\`.`
      )
    } else {
      hints.push(
        `- **Dispatch directives downward**: \`${BOT_ORCA_CLI} bot dispatch --to <subordinate|dept:Name> --title "<task>" --body "<details>" [--criteria "<done check>"] [--batch <batch-id> --expected-count <N> --notify each|batch_all|fail_fast_cancel] [--grant manage_own_rules,manage_own_soul]\` (pass \`--expected-count <N>\` for multi-task fan-out batches; use \`--notify fail_fast_cancel\` to abort active siblings and short-circuit wake immediately on any failure/escalation). Pelago's delegation ledger and event engine automatically track every \`bot dispatch\` and wake you upon completion, failure, or stall — never poll subordinates, never duplicate a \`bot dispatch\` into \`bot item add\` / \`bot item link\`, and invoke each \`${BOT_ORCA_CLI} bot ...\` command as ONE single standalone \`run_shell\` call (never chain commands with \`&&\`, \`;\`, or \`|\`).`,
        `- **Supervise & accept/reject**: \`${BOT_ORCA_CLI} bot delegation list\`, \`${BOT_ORCA_CLI} bot delegation accept --id <D-xxx>\`, \`${BOT_ORCA_CLI} bot delegation reject --id <D-xxx> --feedback "<reason>"\`, \`${BOT_ORCA_CLI} bot delegation cancel --id <D-xxx>\`.`,
        `- **Configure subordinates**: \`${BOT_ORCA_CLI} bot configure --bot <subordinate> --append-soul "<rule>" [--inherit-soul true|false] [--paused true|false]\`.`
      )
    }
  }

  if (auth.manageSubordinates && (selfOrg.role === 'chief' || selfOrg.role === 'lead')) {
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
  }

  if (directManager) {
    if (useNativeCollab) {
      hints.push(
        `- **Report upward when finishing a directive (Native Tool)**: Save deliverable files into your Shared Deliverable Workspace and call \`delegation_report\` with \`delegation_id\`, a concise \`summary\`, and optional \`deliverable_paths\` / \`artifact_ids\` arrays — no shell command required.`,
        `- **Escalate blockers upward (Native Tool — do not spam ${inlineUntrusted(terms.ownerLabel)} directly)**: Call \`delegation_escalate\` with \`reason\`, optional \`delegation_id\`, and \`severity: "warn" | "blocker"\`.`
      )
    } else {
      hints.push(
        `- **Report upward when finishing a directive**: \`${BOT_ORCA_CLI} bot report --delegation <D-xxx> --summary "<deliverable>" [--deliverables "<abs-path1,abs-path2>"] [--artifacts "<art_id1,art_id2>"]\` (run as ONE standalone command without \`&&\`/\`;\` and without shell-quoted JSON; write detailed/structured data into shared deliverable files and attach them via \`--deliverables\`).`,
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

  hints.push(buildIsolatedCodeChangesHint(useNativeCollab))
  return hints
}
