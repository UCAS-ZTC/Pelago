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
  'Ask back at most once, only for what you cannot do without, all questions in one message; what you decide yourself goes into `assumptions`. Then say in two or three plain sentences what will happen and that it waits for the owner\'s yes; it is not active before that. If refused, tell the owner plainly — never quietly switch to a scheduled task.'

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
    parts.push(`staged_approval (${staged.join(', ')}; takes effect on ${inlineUntrusted(ownerLabel)} approval)`)
  }
  if (approval.length > 0) {
    parts.push(`approval (${approval.join(', ')})`)
  }
  return `- **Live Permission Matrix (\`policy=${matrix.policy}\`, \`role=${matrix.role}\`)**: ${parts.join('; ')}.`
}

/** Decided before anybody is asked. In our trials chiefs did well when left to judge, but made a second time themselves
 *  what they had just handed out, at up to three times the cost. */
const whoDoesItHint = (ownerLabel: string): string =>
  `- **Who does it**: Whoever ${ownerLabel} or your manager names for it. Otherwise judge by the work: do it yourself when you have what it takes; give it to the one below you whose knowledge, tools, rights or standing duty it needs. One person makes a piece whole; several only for big parts that do not need each other, because a hand-over costs more than a small part is worth. What you handed out is theirs: do not look it up or make it yourself meanwhile, go on with what is left for you or end your turn. When it comes back, judge it against the order and sample what matters most; what is wrong goes back with the reason.`

export function buildIsolatedCodeChangesHint(
  useNativeCollab = false,
  agent: BotAgent = 'pelago-direct'
): string {
  if (useNativeCollab) {
    return `- **Isolated Code Changes**: Never edit the main branch directly — call \`workspace_list\`, then \`code_task_start\`, end your turn (Pelago wakes you on completion), and inspect with \`code_branch_inspect\` / \`artifact_inspect\`. Guide: \`${BOT_ORCA_CLI} skills get orca-cli --reference employee-coding\`.`
  }
  return `- **Isolated Code Changes**: Never edit the main branch directly — check \`${BOT_ORCA_CLI} repo list\` and launch \`${BOT_ORCA_CLI} orchestration worker-start --worktree new-child --repo <repo> --agent ${agent} --spec "<single-line spec>"\`, then end your turn. Guide: \`${BOT_ORCA_CLI} skills get orca-cli --reference employee-coding\`.`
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
  const cli = BOT_ORCA_CLI
  const hints: string[] = []

  if (
    selfOrg.authority.manageSubordinates !== false &&
    ((selfOrg.role === 'chief' && auth.manageSubordinates) || directReports.length > 0)
  ) {
    const scopeLabel = selfOrg.role === 'chief' ? 'the company' : 'your team'
    hints.push(
      useNativeCollab
        ? `- **Overview & check-up**: Call \`company_overview\` first when ${inlineUntrusted(terms.ownerLabel)} asks how ${scopeLabel} is doing; \`run_history\` for the scoped run timeline${selfOrg.role === 'chief' ? '; `company_checkup` for read-only readiness checks' : ''}.`
        : `- **Overview & check-up**: Run \`${cli} bot overview\` first when ${inlineUntrusted(terms.ownerLabel)} asks how ${scopeLabel} is doing; \`${cli} bot runs\` for the scoped run timeline${selfOrg.role === 'chief' ? `; \`${cli} bot checkup [--refresh]\` for read-only readiness checks` : ''}.`
    )
  } else {
    hints.push(
      useNativeCollab
        ? '- **Run history**: Call `run_history` (read-only) for your scoped timeline of automations, workflows, and delegations.'
        : `- **Run history**: Run \`${cli} bot runs\` (read-only) for your scoped timeline of automations, workflows, and delegations.`
    )
  }

  if (auth.manageSubordinates && directReports.length > 0) {
    hints.push(whoDoesItHint(inlineUntrusted(terms.ownerLabel)))
    if (useNativeCollab) {
      hints.push(
        '- **Dispatch & supervise**: Call `delegation_dispatch` (supports `shared_files`, `batch_id`, `expected_count`, `notify_policy` `each`|`batch_all`|`fail_fast_cancel`; use `teammate_send` only for peers). The order you work from goes along word for word: add what to achieve, why, and what you found out or doubt. How is theirs to judge; they know their own rules. Hand out parts that build on each other at once: `after` names the earlier one, its result goes straight on. Dispatch directly to the doer for one small task needing no middle synthesis; when 2+ tasks need the same data, gather it once and pass `shared_files`. Track via `delegation_list` before interrupting, settle via `delegation_action`, answer/check in via `delegation_answer`/`delegation_ask`. When a reported file carries a check record, do not repeat those checks.'
      )
    } else {
      hints.push(
        `- **Dispatch & supervise**: ONE standalone command: \`${cli} bot dispatch --to <subordinate|dept:Name> --title "<task>" --body "..." [--files "<p1,p2>"] [--after <D-xxx>] [--batch <id> --expected-count <N> --notify each|batch_all|fail_fast_cancel]\` (use \`${cli} orchestration send --type question\` for peers). Your own order goes along word for word: add aim, reasons, findings and doubts; how is theirs to judge, and they know their rules. Parts that build on each other go out at once: \`--after\` passes the earlier result on. Dispatch directly to the doer for one small task; when 2+ tasks need the same data, gather once and attach \`--files\`. Settle via \`${cli} bot delegation list|accept|reject|cancel|answer|ask\`. When a reported file carries a check record, do not repeat those checks.`
      )
    }
  }

  if (auth.manageSubordinates && (selfOrg.role === 'chief' || selfOrg.role === 'lead')) {
    if (useNativeCollab) {
      hints.push(
        `- **Subordinates & permissions**: \`subordinate_inspect\` (direct read), \`subordinate_write\` (SOUL/description/private memory/skills), \`governance_matrix\`, and \`${cli} bot configure --bot <subordinate>\` for model/inheritance flags.`
      )
    } else {
      hints.push(
        `- **Subordinates & permissions**: \`${cli} bot inspect --bot <subordinate>\`, \`${cli} bot configure --bot <subordinate>\`, \`${cli} bot memory-write\`, \`${cli} bot skill-write\`, and \`${cli} bot governance matrix\`.`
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
        ? ' (queues for approval)'
        : selfOrg.role === 'chief'
          ? ' (direct on clean owner chat; asks once otherwise)'
          : ''
    hints.push(
      `- **Onboard**: \`${cli} bot create --name "<name>" --purpose "<one sentence>" [--role member|lead] [--dept <dept>] [--agent <agent>]\`${createNote}.`
    )
  }

  if (auth.manageSharedHub) {
    hints.push(
      `- **Departments & Shared Hub**: \`${cli} bot dept list|create|update|delete|assign|sync-channel\`, \`${cli} bot shared-soul get|set\`, \`${cli} bot shared-defaults get|set\`, \`${cli} bot org tree|assign\`.`
    )
  }

  if (selfDept && (auth.manageSharedHub || selfDept.headBotId === self.id)) {
    const safeDeptId = inlineUntrusted(selfDept.deptId)
    hints.push(
      useNativeCollab
        ? `- **Department memory**: \`shared_memory_read\` / \`shared_memory_write\` (\`scope: "department"\`, \`department_id: "${safeDeptId}"\`).`
        : `- **Department memory**: \`${cli} bot dept memory-get|memory-set --dept ${safeDeptId}\`.`
    )
  }

  if (auth.manageScopedEventRules) {
    const wakeTargets = auth.manageEventRules
      ? '<bot|$manager|$dept_head|$chief|dept:Name>'
      : '<bot|$manager|$dept_head>'
    hints.push(
      `- **Event rules**: \`${cli} event rules upsert|toggle|remove\` (wake targets: \`${wakeTargets}\`).`
    )
    hints.push(
      useNativeCollab
        ? `- **Workflows**: Plan recurring multi-step work with \`pipeline_create\` (simple reminders use automations). ${WORKFLOW_PLAN_RULE}`
        : `- **Workflows**: Plan recurring multi-step work with \`${cli} bot pipeline create --file <path|->\` and \`${cli} bot pipeline confirm|try|discard <id> --revision <n>\`. ${WORKFLOW_PLAN_RULE}`
    )
  }

  if (directManager) {
    if (useNativeCollab) {
      hints.push(
        `- **Report, ask & escalate**: Save deliverables in Shared Deliverable Workspace and call \`delegation_report\`. Pass on what changes the work of others: \`delegation_progress\` with \`tells_everyone\`. Ask the assigner first via \`delegation_ask\` when unclear; call \`delegation_escalate\` only when truly blocked (do not spam ${inlineUntrusted(terms.ownerLabel)}).`
      )
    } else {
      hints.push(
        `- **Report, ask & escalate**: ONE standalone command: \`${cli} bot report --delegation <D-xxx> --summary "..." [--deliverables "<p1,p2>"] [--checks "..."]\`, \`${cli} bot delegation ask\`, and \`${cli} bot escalate\` only when truly blocked (do not spam ${inlineUntrusted(terms.ownerLabel)}).`
      )
    }
  } else if (selfOrg.role === 'chief') {
    hints.push(
      useNativeCollab
        ? `- **${inlineUntrusted(terms.chiefLabel)} protocol**: Settle what comes back with \`delegation_action\` and publish one concise brief + \`dashboard_card_upsert\`.`
        : `- **${inlineUntrusted(terms.chiefLabel)} protocol**: Settle reports and present one concise brief + updated Dashboard cards.`
    )
  }

  hints.push(
    isDirect
      ? '- **Teammate replies**: Call `teammate_reply` (`message_id`, `body`) — never `run_shell` with `orchestration reply`.'
      : useNativeCollab
        ? '- **Teammate replies**: Call `teammate_reply`.'
        : `- **Teammate replies**: Run \`${cli} orchestration reply --id <message-id> --body "<reply>"\`.`,
    `- **Full hierarchy & governance guide**: \`${cli} skills get orca-cli --reference org-governance\`.`
  )
  return hints
}
