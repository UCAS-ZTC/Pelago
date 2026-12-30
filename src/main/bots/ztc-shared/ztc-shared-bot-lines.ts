// Lazy role-tiered shared tool & rule lines for Pelago bots (zero circular imports).
import type { BotAgent } from '../../../shared/bot-types'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import type { BotPromptOrgTier } from '../bot-preamble-items-rules'

function buildExternalSharedToolLines(orgTier: BotPromptOrgTier = 'flat'): string[] {
  const cli = BOT_ORCA_CLI
  const governanceLine =
    orgTier === 'member'
      ? `- Pelago Team Hierarchy: inspect the org chart via \`${cli} bot org tree\`; report completed directives upward via \`${cli} bot report\` and escalate blockers via \`${cli} bot escalate\`.`
      : orgTier === 'lead'
        ? `- Pelago Department & Subtree Governance: inspect team hierarchy via \`${cli} bot org tree\`, inspect subordinates via \`${cli} bot inspect --bot <subordinate>\`, check live permissions via \`${cli} bot governance matrix\`, and update your department memory (\`${cli} bot dept memory-get|memory-set\`), scoped Event Rules (\`${cli} event rules upsert|toggle|remove\`), and subordinate SOUL/description/memory/skills (\`${cli} bot configure\`, \`${cli} bot memory-write\`, \`${cli} bot skill-write\`).`
        : `- Pelago Hierarchy & Governance: inspect team hierarchy via \`${cli} bot org tree\`, inspect subordinates via \`${cli} bot inspect --bot <subordinate>\`, and check live permissions via \`${cli} bot governance matrix\`. Authorized Chief/Lead bots (or granted subordinates) can update Shared Hub (\`${cli} bot shared-soul set\`, \`${cli} bot shared-defaults set\`), Departments (\`${cli} bot dept list|create|update|assign\`), Event Rules (\`${cli} event rules upsert|toggle|remove\`), and subordinate SOUL/description/memory/skills (\`${cli} bot configure\`, \`${cli} bot memory-write\`, \`${cli} bot skill-write\`).`
  return [
    `- Shared memory across all bots (~/.orca/bots/_shared/MEMORY.md and memory/): \`${cli} bot shared-memory list\`, \`${cli} bot shared-memory search --query "<words>"\`, \`${cli} bot shared-memory add --text "<fact>"\`, \`${cli} bot shared-memory forget --fact "<words>"\`.`,
    `- Live interactive Dashboard cards (markdown, KPI metrics, line/area/bar/pie charts with clickable point drill-downs, sortable tables, progress bars): \`${cli} bot card upsert <card-id> --file <json|-> [--shared]\`, \`${cli} bot card patch <card-id> --series <id> --x <label> --y <num> [--create-chart] [--detail-text "<md>"]\` (\`--create-chart\` adds a line chart when the card has none), \`${cli} bot card list\`, \`${cli} bot card remove <card-id>\`.`,
    orgTier === 'member'
      ? `- Automation pipelines: inspect available company workflows with \`${cli} bot pipeline list\`.`
      : `- Automation pipelines: \`${cli} bot pipeline create\` hands in the plan of a workflow, \`${cli} bot pipeline list\`, \`${cli} bot pipeline run\` and \`${cli} bot pipeline status\` find, start, control and follow one.`,
    `- Result-driven Event Engine: return structured JSON for downstream event rules via \`${cli} bot return --data '<json>'\` or a trailing \`\`\`orca-result JSON block, or emit custom events via \`${cli} event emit <type> --payload '<json>'\`.`,
    governanceLine,
    `- Sub-agents on other models: see the models you may use via \`${cli} bot model catalog\`; hand a part of your work to one via \`${cli} bot model run [--tier economy|balanced|frontier] [--specialty <tag>] --prompt "..."\` (several at once with \`--async\`; without \`--tier\` your department's rules pick the model).`
  ]
}

function buildExternalSharedRuleLines(orgTier: BotPromptOrgTier = 'flat'): string[] {
  const cli = BOT_ORCA_CLI
  const modelScopeHint =
    orgTier === 'member'
      ? ''
      : ' (`--scope default` requires owner approval under governance)'
  return [
    `- Shared vs. private memory: save owner-wide conventions, team decisions, and reusable facts to shared memory via \`${cli} bot shared-memory add --text "..."\` so every bot shares them immediately; keep role-specific notes in MEMORY.md. Never store secrets in shared memory.`,
    `- Live Dashboard cards: publish or live-patch ongoing metrics, charts, tables, or status briefs with \`${cli} bot card upsert\` / \`patch\` and attach \`drillDown\` details where helpful.`,
    `- Event-driven handoffs: when finishing an automation or workflow task, emit structured JSON via \`${cli} bot return --data '{...}'\` or a trailing \`\`\`orca-result block.`,
    ...(orgTier === 'member'
      ? []
      : [
          `- Shared source data: when 2+ tasks need the same data, query once into a file (table or text) and attach it via \`${cli} bot dispatch --files\` on each dispatch.`
        ]),
    `- You are the main agent: the owner chose your program and model, and you answer for the work. Hand parts better suited to another model to a sub-agent with \`${cli} bot model run\`, verify its output, and assemble the result yourself. Do not switch your own model unless asked (\`${cli} bot model switch\`)${modelScopeHint}.`
  ]
}

function buildDirectSharedToolLines(orgTier: BotPromptOrgTier = 'flat'): string[] {
  const cli = BOT_ORCA_CLI
  const collabToolsLine =
    orgTier === 'member'
      ? `- Native Pelago Collaboration Tools (preferred over shell CLI — zero quoting or approval friction): \`delegation_report\`, \`delegation_escalate\`, \`delegation_list\`, \`teammate_send\`, \`teammate_reply\`, \`dashboard_card_upsert\`, \`pipeline_list\`, \`shared_memory_read\`, \`shared_memory_write\`.`
      : `- Native Pelago Collaboration Tools (preferred over shell CLI — zero quoting or approval friction): \`delegation_dispatch\`, \`delegation_report\`, \`delegation_escalate\`, \`delegation_action\`, \`delegation_list\`, \`subordinate_inspect\`, \`subordinate_write\`, \`governance_matrix\`, \`dashboard_card_upsert\`, \`pipeline_list\`, \`pipeline_create\`, \`pipeline_run\`, \`pipeline_run_status\`, \`shared_memory_read\`, \`shared_memory_write\`.`
  return [
    collabToolsLine,
    `- Shared & department memory: use \`shared_memory_read\` (\`scope: "company" | "department"\`, optional \`department_id\` / \`query\`) and \`shared_memory_write\` (\`scope: "company" | "department"\`, \`mode: "append" | "replace"\`, \`text\`, optional \`department_id\` / \`reason\`).`,
    `- Live Dashboard briefing cards: use \`dashboard_card_upsert\` (\`card_id\`, \`title\`, optional \`subtitle\`, \`status\`, \`markdown\`, \`metrics\`, \`tags\`, \`shared\`, \`span\`) to publish KPIs and structured Markdown briefs directly on Home. For a chart, add its points one by one: \`${cli} bot card patch <card-id> --series <id> --x <label> --y <num> --create-chart\` (the flag adds a line chart when the card has none).`,
    orgTier === 'member'
      ? `- Automation pipelines: inspect available company workflows with \`pipeline_list\`.`
      : `- Automation pipelines: \`pipeline_create\` hands in the plan of a workflow, \`pipeline_list\`, \`pipeline_run\` and \`pipeline_run_status\` find, start, control and follow one.`,
    `- Result-driven Event Engine & Sub-agents: emit custom events via \`${cli} event emit <type> --payload '<json>'\` or return a trailing \`\`\`orca-result JSON block; hand a part of your work to a sub-agent on another model via ONE standalone command: \`${cli} bot model catalog\`, \`${cli} bot model run [--tier economy|balanced|frontier] [--specialty <tag>] --prompt "..."\` (without \`--tier\` your department's rules pick the model).`
  ]
}

function buildDirectSharedRuleLines(orgTier: BotPromptOrgTier = 'flat'): string[] {
  const cli = BOT_ORCA_CLI
  const modelScopeHint =
    orgTier === 'member'
      ? ''
      : ' (`--scope default` requires owner approval under governance)'
  return [
    `- Shared vs. private memory: use \`shared_memory_write\` for owner-wide conventions, team decisions, or department memory; keep role-specific notes in MEMORY.md. Never store secrets in shared memory.`,
    `- Live Dashboard cards: publish or update executive briefings, metrics, or tables on Home with \`dashboard_card_upsert\`.`,
    `- Event-driven handoffs: when finishing an automation or workflow task, emit structured JSON in a trailing \`\`\`orca-result block.`,
    ...(orgTier === 'member'
      ? []
      : [
          '- Shared source data: when 2+ tasks need the same data, query once into a file (table or text) and attach it via `delegation_dispatch` `shared_files` on each dispatch.'
        ]),
    `- You are the main agent: the owner chose your program and model, and you answer for the work. Hand parts better suited to another model to a sub-agent with \`${cli} bot model run\`, verify its output, and assemble the result yourself. Do not switch your own model unless asked (\`${cli} bot model switch\`)${modelScopeHint}.`,
    orgTier === 'member'
      ? `- Native collaboration first: prefer native Pelago tools (\`delegation_report\`, \`delegation_escalate\`, \`teammate_send\`, \`teammate_reply\`, \`shared_memory_*\`, \`dashboard_card_upsert\`) over \`${cli} bot ...\` shell calls (use \`${cli} bot model ...\` for sub-agents).`
      : `- Native collaboration first: prefer native Pelago tools (\`delegation_*\`, \`dashboard_card_upsert\`, \`pipeline_*\`, \`shared_memory_*\`) over \`${cli} bot ...\` shell calls (use \`${cli} bot model ...\` / \`${cli} bot configure ...\` for sub-agents and subordinate flags).`
  ]
}

export const ZTC_SHARED_BOT_TOOL_LINES: readonly string[] = buildExternalSharedToolLines('flat')

export const ZTC_SHARED_BOT_RULE_LINES: readonly string[] = buildExternalSharedRuleLines('flat')

export function ztcSharedBotToolLines(
  agent?: BotAgent,
  orgTier: BotPromptOrgTier = 'flat'
): readonly string[] {
  return agent === 'pelago-direct'
    ? buildDirectSharedToolLines(orgTier)
    : buildExternalSharedToolLines(orgTier)
}

export function ztcSharedBotRuleLines(
  agent?: BotAgent,
  orgTier: BotPromptOrgTier = 'flat'
): readonly string[] {
  return agent === 'pelago-direct'
    ? buildDirectSharedRuleLines(orgTier)
    : buildExternalSharedRuleLines(orgTier)
}
