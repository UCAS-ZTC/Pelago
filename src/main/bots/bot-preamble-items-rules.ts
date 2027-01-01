// Role-tiered prompt helpers, cloud-compat tool/rule blocks, and static `## Tools` assembly.
import { AGENT_STATUS_RULE } from '../../shared/orchestration/mailbox/agent-status-rule'
import type { BotAgent } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import {
  hasAnyOrgHierarchy,
  normalizeBotOrg,
  type OrgBotLike
} from '../../shared/ztc-bots/pelago-org-tree'
import { botBackgroundCompletionStartsTurn } from './bot-background-completion-wakeup'
import { BOT_ORCA_CLI } from './bot-cli-command'
import { engineStaticToolLines } from './bot-preamble-engine-tools'
import { BOT_ITEMS_UI_READY } from '../../shared/bot-items-ui'
import { windowsSandboxCliEscalationRule } from '../../shared/cli/windows-sandbox-cli-escalation'
import { callsPelagoTools } from './ztc-shared/pelago-calls-tools'
import { ztcSharedBotToolLines } from './ztc-shared/ztc-shared-topics-preamble'

export type BotPromptOrgTier = 'flat' | 'chief' | 'lead' | 'member'

/** Resolves whether a bot operates in flat single-bot mode or inside a role-tiered Pelago Company Hierarchy. */
export function resolveBotPromptOrgTier(
  bot: Pick<OrgBotLike, 'org'> & Partial<Pick<OrgBotLike, 'id' | 'name'>>,
  allBots?: readonly OrgBotLike[],
  departments?: readonly PelagoDepartmentRecord[]
): BotPromptOrgTier {
  const candidates: readonly OrgBotLike[] =
    allBots && allBots.length > 0
      ? allBots
      : [{ id: bot.id ?? 'self', name: bot.name ?? 'self', org: bot.org }]
  if (!hasAnyOrgHierarchy(candidates, departments)) {
    return 'flat'
  }
  return normalizeBotOrg(bot).role
}

/** Tool line for creating new bots, tailored to flat vs hierarchical governance roles. */
export function buildBotCreateToolLine(orgTier: BotPromptOrgTier): string[] {
  const cli = BOT_ORCA_CLI
  if (orgTier === 'member') {
    return []
  }
  if (orgTier === 'chief' || orgTier === 'lead') {
    return [
      `- Onboard a subordinate: \`${cli} bot create --name "<name>" --purpose "<one sentence>" [--role member|lead] [--dept <dept>] [--agent <agent>]\` (subject to governance policy; pass \`--offer\` only when your owner asks for a proposal card).`
    ]
  }
  return [
    `- Propose a new bot: \`${cli} bot create --offer --name "<name>" --purpose "<one sentence>"\` (Pelago shows a confirmation card before creating).`
  ]
}

/** One way for each kind of work, so that nobody has to weigh several that would do. */
export function whichWayLine(agent: BotAgent, orgTier: BotPromptOrgTier): string {
  const useTools = callsPelagoTools(agent)
  const isDirect = agent === 'pelago-direct'
  const cli = BOT_ORCA_CLI
  const handOver =
    orgTier === 'member'
      ? ''
      : ` work for somebody below you: ${useTools ? '`delegation_dispatch`' : `\`${cli} bot dispatch\``}, always, also for a small job;`
  // An open card holds the whole turn: finished work of colleagues would lie there until the owner is back.
  const goOn =
    orgTier === 'member'
      ? ' and go on with the rest meanwhile'
      : ' in your message and go on, also while colleagues work for you: an open card holds up their results'
  return `- One way for each kind of work, no second one beside it:${handOver} a quick question to a colleague: ${
    useTools ? '`teammate_send`' : `\`${cli} orchestration send --type question\``
  }; a question to your owner: here in the chat; when they have to choose between options, with ${isDirect ? '`ask_user_question`' : 'your own question tool (try it, also where it once did not work)'}; when the answer can wait, ask all the same${goOn}; once later or on a schedule: an automation; "when X happens, do Y": an event rule; three or more steps that build on each other, with a check between them: a workflow. When two would do, take the one named first here.`
}

/** Coordination & delegation boundary rule tailored to flat mode vs Chief/Lead/Member tiers. */
export function buildBotOrgCoordinationRule(
  agent: BotAgent,
  orgTier: BotPromptOrgTier
): string {
  const cli = BOT_ORCA_CLI
  if (orgTier === 'flat') {
    const flatMsg =
      agent === 'pelago-direct'
        ? ` Use \`teammate_send\` / \`teammate_reply\` for teammate messages — NEVER invoke \`run_shell\` with \`${cli} orchestration send\` or \`orchestration reply\`.`
        : callsPelagoTools(agent)
          ? ' Use `teammate_send` / `teammate_reply` for teammate messages.'
          : ` Use \`${cli} orchestration send --to bot:<name> --type question|handoff\` and \`${cli} orchestration reply --id <id> --body "<reply>"\` for teammate messages.`
    return `- Teammates & items: check \`${cli} bot list\` for work outside your scope. Hand over another bot's job; ask for input when it stays yours.${flatMsg} ${AGENT_STATUS_RULE} An item status comment is not delivered as mail — send a handoff when another bot must act.`
  }
  const useTools = callsPelagoTools(agent)
  const directGuard =
    agent === 'pelago-direct'
      ? ` NEVER invoke \`run_shell\` with \`${cli} orchestration send\` or \`orchestration reply\`.`
      : ''
  if (orgTier === 'chief') {
    return useTools
      ? `- Organization coordination: dispatch subordinates or \`dept:<Name>\` via \`delegation_dispatch\`, track via \`delegation_list\`, settle via \`delegation_action\` (never duplicate into \`bot item add\`). Consult or reply to peers/colleagues via \`teammate_send\` / \`teammate_reply\`.${directGuard}`
      : `- Organization coordination: dispatch subordinates or \`dept:<Name>\` via \`${cli} bot dispatch\`, track via \`${cli} bot delegation list\`, settle via \`${cli} bot delegation accept|reject|cancel\` (never duplicate into \`bot item add\`). Consult or reply to peers/colleagues via \`${cli} orchestration send --to bot:<name> --type question|handoff\` and \`${cli} orchestration reply --id <id> --body "<reply>"\`.`
  }
  if (orgTier === 'lead') {
    return useTools
      ? `- Department coordination: dispatch your subtree via \`delegation_dispatch\`, track/settle via \`delegation_list\` / \`delegation_action\`, consult/reply to peers via \`teammate_send\` / \`teammate_reply\`, and report/escalate upward via \`delegation_report\` / \`delegation_escalate\` (never use legacy \`bot item add\`).${directGuard}`
      : `- Department coordination: dispatch your subtree via \`${cli} bot dispatch\`, track/settle via \`${cli} bot delegation list|accept|reject|cancel\`, consult/reply to peers via \`${cli} orchestration send --to bot:<name> --type question|handoff\` and \`${cli} orchestration reply\`, and report/escalate upward via \`${cli} bot report\` / \`${cli} bot escalate\` (never use legacy \`bot item add\`).`
  }
  return useTools
    ? `- Team execution: stay on your assigned scope, consult/reply to peers horizontally via \`teammate_send\` / \`teammate_reply\`, and report results or escalate blockers upward via \`delegation_report\` / \`delegation_escalate\` (no legacy \`bot item add\` or Chief-only admin).${directGuard}`
    : `- Team execution: stay on your assigned scope, consult/reply to peers horizontally via \`${cli} orchestration send --to bot:<name> --type question|handoff\` and \`${cli} orchestration reply\`, and report results or escalate blockers upward via \`${cli} bot report\` / \`${cli} bot escalate\` (no legacy \`bot item add\` or Chief-only admin).`
}

/** Optional cloud-compatibility Slack/Linear/connector tool lines. */
export function buildCloudCompatToolLines(cloudCompat: boolean): {
  messaging: string[]
  delivery: string[]
  googleComposio: string[]
} {
  const cli = BOT_ORCA_CLI
  if (!cloudCompat) {
    return {
      messaging: [],
      delivery: [
        '- Deliver long text in your final message; for a page or report, give a link your owner can open or an inline summary with key findings — never a bare local path without context.'
      ],
      googleComposio: []
    }
  }
  return {
    messaging: [
      `- Linear (as owner): \`${cli} linear issue|search|list-issues|comment|status|assignee|label|create\`.`,
      `- Slack (as yourself): \`${cli} slack find|read|post|edit|react\` (ask your owner when multiple places match; use \`${cli} bot reply --text "..." [--file <path>] [--note path:line:text] [--react :emoji:] [--leave-thread]\` where you were woken).`
    ],
    delivery: [
      `- Send whole HTML pages for Slack threads as files via \`${cli} bot reply --file page.html --text "..."\`. Publish public artifact links (\`${cli} artifacts share\`) only when explicitly asked.`,
      `- Connectors: \`${cli} bot connectors\` lists status; \`${cli} bot connectors --offer <slack|linear|github|google>\` shows a Connect card.`
    ],
    googleComposio: [
      `- Google setup / Composio apps: read \`${cli} skills get orca-cli --reference google-setup\` or \`--reference composio\` first.`
    ]
  }
}

/** Optional cloud-compatibility Slack/Linear/PR-watch rule lines. */
export function buildCloudCompatRuleLines(
  cloudCompat: boolean,
  laterTurn: string
): { opener: string[]; watchPr: string[] } {
  const cli = BOT_ORCA_CLI
  if (!cloudCompat) {
    return {
      opener: laterTurn ? [`- Your final message is posted where you were asked.${laterTurn}`] : [],
      watchPr: []
    }
  }
  return {
    opener: [
      `- Where you were woken, speak as yourself; use \`${cli} bot reply\` for progress, files, or reactions before your final message (never double-post with \`gh\`/\`linear\`/\`slack\`).${laterTurn}`,
      `- Elsewhere, act as your owner via \`gh\`, \`${cli} linear\`, and \`${cli} slack\` (end \`gh\` comments for others with "asked by <name> via <Bot>"). If a connector reports signed out, pass its one-line fix to your owner.`,
      `- Watching a GitHub Actions workflow run (\`github.workflow_finished\`): read \`${cli} skills get orca-cli --reference automations\` first and follow the immutable repo-ID recipe.`
    ],
    watchPr: [
      `- Watching a PR: use \`${cli} automations watch-pr <owner/repo#n> --bot <you> --prompt "..."\` (max 2 fix attempts, escalate third-party asks to your owner; remove wait via \`${cli} automations remove <id>\` when asked to stop).`
    ]
  }
}

function mcpToolsLine(): string {
  const cli = BOT_ORCA_CLI
  return `- MCP servers: \`${cli} bot tools\` lists yours and your owner's and says how each is doing and why (never call its address to find out); \`${cli} bot tools add <url-or-cmd>\` adds one. If one needs a sign-in or is missing, \`${cli} bot tools connect <name>\` tries it again and shows your owner a sign-in button here; they sign in themselves and you are told when it is done.`
}

export function buildBotToolLines(
  agent: BotAgent,
  cloudCompat: boolean,
  orgTier: BotPromptOrgTier = 'flat'
): string[] {
  const cli = BOT_ORCA_CLI
  const cloud = buildCloudCompatToolLines(cloudCompat)
  const useTools = callsPelagoTools(agent)
  const isExternalOn = useTools && agent !== 'pelago-direct'
  const useLegacyItems = BOT_ITEMS_UI_READY && orgTier === 'flat'
  return [
    'Live command outputs outrank earlier listings or MEMORY.md — re-run commands when checking current state.',
    // Codex on Windows runs inside a sandbox that needs escalation for local RPC commands.
    ...(process.platform === 'win32' && agent === 'codex'
      ? [`- ${windowsSandboxCliEscalationRule(cli, `\`${cli} bot reply\``)}`]
      : []),
    ...(cloudCompat
      ? [
          '- GitHub (as owner): `gh issue view|comment|edit`, `gh pr view|checks|diff|comment|review`.'
        ]
      : []),
    ...cloud.messaging,
    // macOS pipe-memory heredoc hang only affects macOS shell commands on external CLI engines.
    ...(process.platform === 'darwin' && agent !== 'pelago-direct'
      ? [
          '- On macOS, pass multiline text via `-file` flags (`--text-file`, `--body-file`), not heredocs.'
        ]
      : []),
    ...cloud.delivery,
    isExternalOn
      ? `- Automations & reminders: check \`${cli} automations trigger-options --bot <name>\` first (not needed for \`--once --in 10m\`), then use \`automation_create\` / \`automation_edit\` (one task for multiple times; optional \`trial: true\` -> \`automation_trial_accept\`). Guide: \`${cli} skills get orca-cli --reference automations\`.`
      : useTools
        ? `- Automations & reminders: check \`${cli} automations trigger-options --bot <name>\` first (not needed for \`--once --in 10m\`), then call \`automation_create\` / \`automation_edit\` (put multiple times in one task — never create multiple duplicate tasks; optional \`trial: true\` -> \`automation_trial_accept\`; \`run_result\` during scheduled runs). Guide: \`${cli} skills get orca-cli --reference automations\`.`
        : `- Automations & reminders: run \`${cli} automations trigger-options --bot <name>\` first (not needed for \`--once --in 10m\`), then \`${cli} automations create --bot <name> ...\` (put multiple times in one task — never create multiple duplicate tasks; optional \`--trial\` -> \`${cli} automations trial-accept <id>\`; \`${cli} bot run-result\` during scheduled runs). Guide: \`${cli} skills get orca-cli --reference automations\`.`,
    mcpToolsLine(),
    ...cloud.googleComposio,
    `- Teammates, chats & bot import: \`${cli} bot list\`, \`${cli} bot chats [--bot <name>]\`; taking over a bot from another app: \`${cli} skills get orca-cli --reference bot-import\`.`,
    ...buildBotCreateToolLine(orgTier),
    ...(useLegacyItems ? [`- Items (flat mode): \`${cli} bot item list|show <n>\`.`] : []),
    ...ztcSharedBotToolLines(agent, orgTier),
    ...engineStaticToolLines(agent, cli),
    `- More commands & guides: \`${cli} skills get orca-cli --reference bots\` and \`--reference employee-ops\`.`
  ]
}

export const laterTurnRule = (agent: BotAgent): string =>
  botBackgroundCompletionStartsTurn(agent)
    ? ` If background work you started finishes after this turn, Pelago starts a later turn to report it. That turn's final message stays in Pelago; use \`${BOT_ORCA_CLI} bot reply\` to post anything from it to the thread.`
    : ''

/** Legacy export kept for compatibility; flat-mode full guide now lives in `--reference bot-items`. */
export { buildConciseFlatItemRules as buildLegacyBotItemRules } from './bot-preamble-core-rules'
