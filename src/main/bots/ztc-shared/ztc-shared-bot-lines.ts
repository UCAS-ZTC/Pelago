// Lazy role-tiered shared tool & rule lines for Pelago bots (zero circular imports).
import type { BotAgent } from '../../../shared/bot-types'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import type { BotPromptOrgTier } from '../bot-preamble-items-rules'
import { callsPelagoTools } from './pelago-calls-tools'

function buildExternalSharedToolLines(orgTier: BotPromptOrgTier = 'flat'): string[] {
  const cli = BOT_ORCA_CLI
  const governanceLine =
    orgTier === 'member'
      ? `- Hierarchy: \`${cli} bot org tree\`, \`${cli} bot report\`, \`${cli} bot escalate\` (only the Chief of Staff changes company settings).`
      : orgTier === 'lead'
        ? `- Department governance: \`${cli} bot org tree\`, \`${cli} bot inspect\`, \`${cli} bot governance matrix\`, \`${cli} bot dept memory-get|memory-set\`, \`${cli} bot configure\`, \`${cli} bot memory-write\`, \`${cli} bot skill-write\`, \`${cli} event rules upsert|toggle|remove\`.`
        : `- Company governance: \`${cli} bot org tree|assign\`, \`${cli} bot inspect\`, \`${cli} bot governance matrix\`, \`${cli} bot shared-soul set\`, \`${cli} bot shared-defaults set\`, \`${cli} bot dept list|create|update|delete|assign|sync-channel\`, \`${cli} bot configure\`, \`${cli} bot memory-write\`, \`${cli} bot skill-write\`, \`${cli} event rules upsert|toggle|remove\`.`
  return [
    `- Shared memory & Dashboard: \`${cli} bot shared-memory list|search|add|forget\`; \`${cli} bot card upsert|patch|list|remove\`.`,
    orgTier === 'member'
      ? `- Workflows & Events: \`${cli} bot pipeline list\`, \`${cli} bot pipeline create --file <path>\` (own steps only; waits for owner yes); \`${cli} bot return --data '<json>'\` or \`${cli} event emit\`.`
      : `- Workflows & Events: \`${cli} bot pipeline list\`, \`${cli} bot pipeline create\`, \`${cli} bot pipeline run\`, \`${cli} bot pipeline status\`; \`${cli} bot return --data '<json>'\` or \`${cli} event emit\`.`,
    governanceLine,
    `- Sub-agents on other models: \`${cli} bot model catalog\`, \`${cli} bot model run [--tier economy|balanced|frontier] [--async] --prompt "..."\`, \`${cli} bot model runs\`, \`${cli} bot model stop\`.`
  ]
}

const DELEGATION_CHECK_DISPATCH_RULE =
  '- Delegations & checks: for one small task where a middle manager adds no synthesis, dispatch directly to the doer; when a reported file carries a check record, do not repeat those checks.'

/** One switch for all automatic runs; whoever may not use it says so instead of switching tasks off one by one. */
function stopEverythingRule(orgTier: BotPromptOrgTier, useNativeTools: boolean): string {
  if (orgTier === 'chief') {
    const how = useNativeTools
      ? '`automation_emergency_stop`'
      : `\`${BOT_ORCA_CLI} bot emergency-stop --action stop|resume|status\``
    return `- Emergency stop all automatic runs: one call of ${how} (never task by task); you may stop anytime, and resume only when your owner asks directly in chat.`
  }
  return '- Stopping or resuming all automatic runs is up to the owner (Automations page, "Stop all") and the Chief of Staff: when asked, say so at once and change nothing yourself.'
}

function buildSharedCoreRules(orgTier: BotPromptOrgTier, useNativeTools: boolean): string[] {
  const cli = BOT_ORCA_CLI
  const modelScopeHint =
    orgTier === 'member' ? '' : ' (`--scope default` requires owner approval under governance)'
  return [
    `- Sub-agents: delegate sub-parts better suited to another model via \`${cli} bot model run\`, verify results, and assemble them yourself; change your own model only if asked (\`${cli} bot model switch\`)${modelScopeHint}.`,
    stopEverythingRule(orgTier, useNativeTools),
    ...(orgTier === 'chief' || orgTier === 'lead' ? [DELEGATION_CHECK_DISPATCH_RULE] : [])
  ]
}

function buildDirectSharedToolLines(
  orgTier: BotPromptOrgTier = 'flat',
  isExternalEntrance = false
): string[] {
  const cli = BOT_ORCA_CLI
  if (isExternalEntrance) {
    // Antigravity/Codex with Tool Entrance ON already receive the full 48-tool catalog in `### Pelago tools`.
    return [
      `- Charts, events & sub-agents via CLI: \`${cli} bot card patch ... --create-chart\`, \`${cli} event emit\`, \`${cli} bot model catalog|run\`. Full ops guide: \`${cli} skills get orca-cli --reference employee-ops\`.`
    ]
  }
  const collabNames =
    orgTier === 'member'
      ? '`delegation_report`, `delegation_ask`, `delegation_answer`, `delegation_progress`, `delegation_escalate`, `delegation_list`, `teammate_send`, `teammate_reply`'
      : '`delegation_dispatch`, `delegation_report`, `delegation_ask`, `delegation_answer`, `delegation_progress`, `delegation_escalate`, `delegation_action`, `delegation_list`, `subordinate_inspect`, `subordinate_write`, `governance_matrix`, `teammate_send`, `teammate_reply`'
  const pipelineTools =
    orgTier === 'member'
      ? '`pipeline_list`, `pipeline_create` (own steps only)'
      : '`pipeline_list`, `pipeline_create`, `pipeline_run`, `pipeline_run_status`'
  return [
    `- Native Pelago tools (prefer over shell): ${collabNames}; \`shared_memory_read\`/\`shared_memory_write\`; \`dashboard_card_upsert\` (charts: \`${cli} bot card patch ... --create-chart\`); ${pipelineTools}.`,
    `- Events & sub-agents: return trailing \`\`\`orca-result JSON or \`${cli} event emit\`; run sub-agents via \`${cli} bot model catalog|run\` and inspect/stop with \`model_runs\` / \`model_stop\`.`
  ]
}

export const ZTC_SHARED_BOT_TOOL_LINES: readonly string[] = buildExternalSharedToolLines('flat')

export const ZTC_SHARED_BOT_RULE_LINES: readonly string[] = buildSharedCoreRules('flat', false)

export function ztcSharedBotToolLines(
  agent?: BotAgent,
  orgTier: BotPromptOrgTier = 'flat'
): readonly string[] {
  if (callsPelagoTools(agent)) {
    return buildDirectSharedToolLines(orgTier, agent !== 'pelago-direct')
  }
  return buildExternalSharedToolLines(orgTier)
}

export function ztcSharedBotRuleLines(
  agent?: BotAgent,
  orgTier: BotPromptOrgTier = 'flat'
): readonly string[] {
  return buildSharedCoreRules(orgTier, callsPelagoTools(agent))
}
