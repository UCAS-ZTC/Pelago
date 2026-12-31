// Lazy role-tiered shared tool & rule lines for Pelago bots (zero circular imports).
import type { BotAgent } from '../../../shared/bot-types'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import type { BotPromptOrgTier } from '../bot-preamble-items-rules'
import { callsPelagoTools } from './pelago-calls-tools'

function buildExternalSharedToolLines(orgTier: BotPromptOrgTier = 'flat'): string[] {
  const cli = BOT_ORCA_CLI
  const governanceLine =
    orgTier === 'member'
      ? `- Pelago Team Hierarchy: inspect the org chart via \`${cli} bot org tree\`; report completed directives upward via \`${cli} bot report\` and escalate blockers via \`${cli} bot escalate\`. Only the Chief of Staff can change company settings — ask the Chief of Staff if you need company-level changes.`
      : orgTier === 'lead'
        ? `- Pelago Department & Subtree Governance: inspect team hierarchy via \`${cli} bot org tree\`, inspect subordinates via \`${cli} bot inspect --bot <subordinate>\`, check live permissions via \`${cli} bot governance matrix\`, and update your department memory (\`${cli} bot dept memory-get|memory-set\`), scoped Event Rules (\`${cli} event rules upsert|toggle|remove\`), and subordinate SOUL/description/memory/skills (\`${cli} bot configure\`, \`${cli} bot memory-write\`, \`${cli} bot skill-write\`). Company-wide settings are managed by the Chief of Staff.`
        : `- Pelago Hierarchy & Governance: inspect team hierarchy via \`${cli} bot org tree\`, inspect subordinates via \`${cli} bot inspect --bot <subordinate>\`, and check live permissions via \`${cli} bot governance matrix\`. As Chief of Staff, you can update Shared Hub (\`${cli} bot shared-soul set\`, \`${cli} bot shared-defaults set\`, \`${cli} bot shared-memory forget|undo|topic-delete\`), Departments (\`${cli} bot dept list|create|update|delete|assign|sync-channel|memory-forget\`), org lines (\`${cli} bot org assign\`), Event Rules (\`${cli} event rules upsert|toggle|remove\`), and create or configure subordinates (\`${cli} bot create\`, \`${cli} bot configure\`, \`${cli} bot memory-write\`, \`${cli} bot skill-write\`).`
  return [
    `- Shared memory across all bots (~/.orca/bots/_shared/MEMORY.md and memory/): \`${cli} bot shared-memory list\`, \`${cli} bot shared-memory search --query "<words>"\`, \`${cli} bot shared-memory add --text "<fact>"\`, \`${cli} bot shared-memory forget --fact "<words>"\`.`,
    `- Live interactive Dashboard cards (markdown, KPI metrics, line/area/bar/pie charts with clickable point drill-downs, sortable tables, progress bars): \`${cli} bot card upsert <card-id> --file <json|-> [--shared]\`, \`${cli} bot card patch <card-id> --series <id> --x <label> --y <num> [--create-chart] [--detail-text "<md>"]\` (\`--create-chart\` adds a line chart when the card has none), \`${cli} bot card list\`, \`${cli} bot card remove <card-id>\`.`,
    orgTier === 'member'
      ? `- Automation pipelines: see the company's workflows with \`${cli} bot pipeline list\`. When the owner asks for work that comes back and every step is yours, hand in the plan with \`${cli} bot pipeline create --file <path>\` (\`--example\` prints a whole small plan); it waits for their yes. For others' work, ask your manager.`
      : `- Automation pipelines: \`${cli} bot pipeline create\` hands in the plan of a workflow, \`${cli} bot pipeline list\`, \`${cli} bot pipeline run\` and \`${cli} bot pipeline status\` find, start, control and follow one.`,
    `- Result-driven Event Engine: return structured JSON for downstream event rules via \`${cli} bot return --data '<json>'\` or a trailing \`\`\`orca-result JSON block, or emit custom events via \`${cli} event emit <type> --payload '<json>'\`.`,
    governanceLine,
    `- Sub-agents on other models: see the models you may use via \`${cli} bot model catalog\`; hand a part of your work to one via \`${cli} bot model run [--tier economy|balanced|frontier] [--specialty <tag>] --prompt "..."\` (several at once with \`--async\` — Pelago wakes you automatically when the batch finishes, no polling needed; without \`--tier\` your department's rules pick the model). Check progress or results via \`${cli} bot model runs [--id <id>]\`, and cancel via \`${cli} bot model stop --id <id>\`.`
  ]
}

const DELEGATION_CHECK_DISPATCH_RULE =
  '- Delegations & checks: for one small task where a middle manager adds no synthesis, dispatch directly to the doer; when a reported file carries a check record, do not repeat those checks.'

/** One switch for all automatic runs; whoever may not use it says so instead of switching tasks off one by one. */
function stopEverythingRule(orgTier: BotPromptOrgTier, useNativeTools: boolean): string {
  if (orgTier === 'chief') {
    const how = useNativeTools
      ? '`automation_emergency_stop` (`action: "stop" | "resume" | "status"`)'
      : `\`${BOT_ORCA_CLI} bot emergency-stop --action stop|resume|status\``
    return `- Stop or resume all automatic runs of the company, when the owner asks for it: one call of ${how}; never task by task.`
  }
  return '- Stopping or resuming all automatic runs of the company is up to the owner (Automations page, "Stop all") and the Chief of Staff: when asked for it, say so at once and change nothing yourself.'
}

function buildExternalSharedRuleLines(orgTier: BotPromptOrgTier = 'flat'): string[] {
  const cli = BOT_ORCA_CLI
  const modelScopeHint =
    orgTier === 'member'
      ? ''
      : ' (`--scope default` requires owner approval under governance)'
  return [
    `- Shared vs. private memory: save team-wide preferences, conventions, and decisions via \`${cli} bot shared-memory add --text "..."\` and keep role-specific notes in MEMORY.md. Never store secrets.`,
    `- Live Dashboard cards: publish or live-patch metrics, charts, and tables via \`${cli} bot card upsert\` / \`patch\` with \`drillDown\` details on notable points for the owner to inspect.`,
    `- Event-driven handoffs: when finishing an automation or workflow task, return JSON via \`${cli} bot return --data '{...}'\` or a trailing \`\`\`orca-result block.`,
    `- Scheduled run outcomes: during a scheduled or event-triggered automation run, call \`${cli} bot run-result --result done|nothing|needs-owner --summary "<one-line summary>" [--needs "<what owner must do>"]\` once before finishing (use \`needs-owner\` only when the owner must intervene before it runs again today).`,
    `- Scheduled tasks at multiple times & optional trial: put multiple run times for the same task into ONE automation (repeat \`--time\` or \`--trigger\`, up to 24) rather than creating copies; optionally pass \`--trial\` to try once first and run \`${cli} automations trial-accept <id>\` after the owner says yes in chat.`,
    `- You are the main agent on the owner's chosen model. Hand sub-parts better suited to another model (drafts, bulk reading, hard reasoning) to a sub-agent via \`${cli} bot model run\`, check the result, and assemble it yourself. Change your own model only if asked (\`${cli} bot model switch\`)${modelScopeHint}.`,
    stopEverythingRule(orgTier, false),
    ...(orgTier === 'chief' || orgTier === 'lead' ? [DELEGATION_CHECK_DISPATCH_RULE] : [])
  ]
}

function buildDirectSharedToolLines(orgTier: BotPromptOrgTier = 'flat'): string[] {
  const cli = BOT_ORCA_CLI
  const collabToolsLine =
    orgTier === 'member'
      ? `- Native Pelago Collaboration Tools (preferred over shell CLI — zero quoting or approval friction): \`delegation_report\`, \`delegation_ask\`, \`delegation_answer\`, \`delegation_progress\`, \`delegation_escalate\`, \`delegation_list\`, \`teammate_send\`, \`teammate_reply\`, \`dashboard_card_upsert\`, \`pipeline_list\`, \`shared_memory_read\`, \`shared_memory_write\`.`
      : `- Native Pelago Collaboration Tools (preferred over shell CLI — zero quoting or approval friction): \`delegation_dispatch\`, \`delegation_report\`, \`delegation_ask\`, \`delegation_answer\`, \`delegation_progress\`, \`delegation_escalate\`, \`delegation_action\`, \`delegation_list\`, \`subordinate_inspect\`, \`subordinate_write\`, \`governance_matrix\`, \`dashboard_card_upsert\`, \`pipeline_list\`, \`pipeline_create\`, \`pipeline_run\`, \`pipeline_run_status\`, \`shared_memory_read\`, \`shared_memory_write\`.`
  return [
    collabToolsLine,
    `- Shared & department memory: use \`shared_memory_read\` (\`scope: "company" | "department"\`, optional \`department_id\` / \`query\`) and \`shared_memory_write\` (\`scope: "company" | "department"\`, \`mode: "append" | "replace"\`, \`text\`, optional \`department_id\` / \`reason\`).`,
    `- Live Dashboard briefing cards: use \`dashboard_card_upsert\` (\`card_id\`, \`title\`, optional \`subtitle\`, \`status\`, \`markdown\`, \`metrics\`, \`tags\`, \`shared\`, \`span\`) to publish KPIs and structured Markdown briefs directly on Home. For a chart, add its points one by one: \`${cli} bot card patch <card-id> --series <id> --x <label> --y <num> --create-chart\` (the flag adds a line chart when the card has none).`,
    orgTier === 'member'
      ? `- Automation pipelines: see the company's workflows with \`pipeline_list\`. When the owner asks for work that comes back and every step is yours, hand in the plan with \`pipeline_create\`; it waits for their yes. For others' work, ask your manager.`
      : `- Automation pipelines: \`pipeline_create\` hands in the plan of a workflow, \`pipeline_list\`, \`pipeline_run\` and \`pipeline_run_status\` find, start, control and follow one.`,
    `- Result-driven Event Engine & Sub-agents: emit custom events via \`${cli} event emit <type> --payload '<json>'\` or return a trailing \`\`\`orca-result JSON block; hand a part of your work to a sub-agent on another model via ONE standalone command: \`${cli} bot model catalog\`, \`${cli} bot model run [--tier economy|balanced|frontier] [--specialty <tag>] [--async] --prompt "..."\` (async subtasks wake you automatically when finished; without \`--tier\` your department's rules pick the model). Inspect or stop your own subtasks with native tools \`model_runs\` and \`model_stop\`.`
  ]
}

function buildDirectSharedRuleLines(orgTier: BotPromptOrgTier = 'flat'): string[] {
  const cli = BOT_ORCA_CLI
  const modelScopeHint =
    orgTier === 'member'
      ? ''
      : ' (`--scope default` requires owner approval under governance)'
  return [
    `- Shared vs. private memory: use native \`shared_memory_write\` for team-wide conventions, decisions, or department notes, and MEMORY.md for private notes. Never store secrets.`,
    `- Live Dashboard cards: publish or update executive briefings, metrics, and tables for the owner with \`dashboard_card_upsert\`.`,
    `- Event-driven handoffs: when finishing an automation or workflow task, return JSON in a trailing \`\`\`orca-result block.`,
    `- Scheduled run outcomes: during a scheduled or event-triggered automation run, call the native \`run_result\` tool once before finishing (\`result\`: \`"done"\` | \`"nothing"\` | \`"needs-owner"\`, \`summary\`, and \`needs\` if owner action is required).`,
    `- Scheduled tasks at multiple times & optional trial: put multiple run times for the same task into ONE automation (\`automation_create\` / \`automation_edit\` with \`times\` or \`triggers\`, up to 24) rather than creating copies; optionally pass \`trial: true\` to try once first and call \`automation_trial_accept\` after the owner says yes in chat.`,
    `- You are the main agent on the owner's chosen model. Hand sub-parts better suited to another model (drafts, bulk reading, hard reasoning) to a sub-agent via \`${cli} bot model run\`, check the result, and assemble it yourself. Change your own model only if asked (\`${cli} bot model switch\`)${modelScopeHint}.`,
    stopEverythingRule(orgTier, true),
    ...(orgTier === 'chief' || orgTier === 'lead' ? [DELEGATION_CHECK_DISPATCH_RULE] : []),
    orgTier === 'member'
      ? `- Native collaboration first: prefer native tools (\`delegation_report\`, \`delegation_ask\`, \`delegation_answer\`, \`delegation_progress\`, \`delegation_escalate\`, \`teammate_send\`, \`teammate_reply\`, \`shared_memory_*\`, \`dashboard_card_upsert\`) over \`${cli} bot ...\` shell calls (use \`${cli} bot model ...\` for sub-agents).`
      : `- Native collaboration first: prefer native tools (\`delegation_*\`, \`dashboard_card_upsert\`, \`pipeline_*\`, \`shared_memory_*\`) over \`${cli} bot ...\` shell calls (use \`${cli} bot model ...\` / \`${cli} bot configure ...\` for sub-agents and subordinate flags).`
  ]
}

export const ZTC_SHARED_BOT_TOOL_LINES: readonly string[] = buildExternalSharedToolLines('flat')

export const ZTC_SHARED_BOT_RULE_LINES: readonly string[] = buildExternalSharedRuleLines('flat')

export function ztcSharedBotToolLines(
  agent?: BotAgent,
  orgTier: BotPromptOrgTier = 'flat'
): readonly string[] {
  return callsPelagoTools(agent)
    ? buildDirectSharedToolLines(orgTier)
    : buildExternalSharedToolLines(orgTier)
}

export function ztcSharedBotRuleLines(
  agent?: BotAgent,
  orgTier: BotPromptOrgTier = 'flat'
): readonly string[] {
  return callsPelagoTools(agent)
    ? buildDirectSharedRuleLines(orgTier)
    : buildExternalSharedRuleLines(orgTier)
}
