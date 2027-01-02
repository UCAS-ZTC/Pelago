// Lazy role-tiered shared tool & rule lines for Pelago bots (zero circular imports).
import type { BotAgent } from '../../../shared/bot-types'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import type { BotPromptOrgTier } from '../bot-preamble-items-rules'
import { callsPelagoTools } from './pelago-calls-tools'

function buildExternalSharedToolLines(orgTier: BotPromptOrgTier = 'flat'): string[] {
  const cli = BOT_ORCA_CLI
  // What a post may change stands with its place in the organisation (`pelago-org-command-hints.ts`).
  const governanceLine =
    orgTier === 'member'
      ? `- Hierarchy: \`${cli} bot org tree\`, \`${cli} bot report\`, \`${cli} bot escalate\` (only the Chief of Staff changes company settings).`
      : orgTier === 'flat'
        ? `- Company governance: \`${cli} bot org tree|assign\`, \`${cli} bot inspect\`, \`${cli} bot governance matrix\`, \`${cli} bot shared-soul set\`, \`${cli} bot shared-defaults set\`, \`${cli} bot dept list|create|update|delete|assign|sync-channel\`, \`${cli} bot configure\`, \`${cli} bot memory-write\`, \`${cli} bot skill-write\`, \`${cli} event rules upsert|toggle|remove\`.`
        : `- Hierarchy: \`${cli} bot org tree\`.`
  return [
    `- Shared memory & Dashboard: \`${cli} bot shared-memory list|search|add|forget\`; \`${cli} bot card upsert|patch|list|remove\`.`,
    orgTier === 'member'
      ? `- Workflows & Events: \`${cli} bot pipeline list\`, \`${cli} bot pipeline create --file <path>\` (own steps only; waits for owner yes); \`${cli} bot return --data '<json>'\` or \`${cli} event emit\`.`
      : `- Workflows & Events: \`${cli} bot pipeline list\`, \`${cli} bot pipeline create\`, \`${cli} bot pipeline run\`, \`${cli} bot pipeline status\`; \`${cli} bot return --data '<json>'\` or \`${cli} event emit\`.`,
    governanceLine,
    `- Sub-agents on other models: \`${cli} bot model catalog\`, \`${cli} bot model run [--tier economy|balanced|frontier] [--async] --prompt "..."\`, \`${cli} bot model runs\`, \`${cli} bot model stop\`.`
  ]
}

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
    `- Sub-agents: delegate sub-parts better suited to another model via \`${cli} bot model run\`${useNativeTools ? ` (\`${cli} bot model catalog\` lists the models; \`model_runs\` / \`model_stop\` inspect and stop)` : ''}, verify results, and assemble them yourself; change your own model only if asked (\`${cli} bot model switch\`)${modelScopeHint}.`,
    stopEverythingRule(orgTier, useNativeTools)
  ]
}

/** Whoever calls Pelago's tools has all their names in its tool list, or in the one tool that loads or finds more: here
 *  stand only what has no tool of its own and, for Pelago Direct, what nothing else in its instructions speaks of. */
function buildToolCallerSharedLines(orgTier: BotPromptOrgTier, isDirect: boolean): string[] {
  const cli = BOT_ORCA_CLI
  const workflows = orgTier === 'member' ? '`pipeline_create` (own steps only)' : '`pipeline_create`, `pipeline_run`'
  return [
    isDirect
      ? `- Company knowledge: \`shared_memory_read\` / \`shared_memory_write\`; workflows: \`pipeline_list\`, ${workflows}; Home dashboard: \`dashboard_card_upsert\`, charts with \`${cli} bot card patch ... --create-chart\`; events: trailing \`\`\`orca-result JSON or \`${cli} event emit\`.`
      : `- Dashboard charts & events: \`${cli} bot card patch ... --create-chart\`; \`${cli} event emit\`.`
  ]
}

export const ZTC_SHARED_BOT_TOOL_LINES: readonly string[] = buildExternalSharedToolLines('flat')

export const ZTC_SHARED_BOT_RULE_LINES: readonly string[] = buildSharedCoreRules('flat', false)

export function ztcSharedBotToolLines(
  agent?: BotAgent,
  orgTier: BotPromptOrgTier = 'flat'
): readonly string[] {
  if (callsPelagoTools(agent)) {
    return buildToolCallerSharedLines(orgTier, agent === 'pelago-direct')
  }
  return buildExternalSharedToolLines(orgTier)
}

export function ztcSharedBotRuleLines(
  agent?: BotAgent,
  orgTier: BotPromptOrgTier = 'flat'
): readonly string[] {
  return buildSharedCoreRules(orgTier, callsPelagoTools(agent))
}
