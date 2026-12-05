// Personalized hierarchical Org Chart & governance command preamble builder per Bot.
import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { soulSpecialty } from '../../../shared/bot-roster'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import {
  ancestorBotsOf,
  hasAnyOrgHierarchy,
  listDirectReports,
  listSubtreeBotIds,
  normalizeBotOrg
} from '../../../shared/ztc-bots/pelago-org-tree'
import { botHomeFolder, type BotHomeFilesystem } from '../bot-home'
import { BOT_ORCA_CLI } from '../bot-preamble'

function formatRoleLabel(bot: Bot): string {
  const org = normalizeBotOrg(bot)
  const roleName =
    org.role === 'chief'
      ? 'Chief of Staff (chief)'
      : org.role === 'lead'
        ? 'Team Lead (lead)'
        : 'Specialist (member)'
  const parts = [roleName, org.title, org.department].filter(Boolean)
  return parts.join(' · ')
}

async function formatBotLine(
  bot: Bot,
  fs: Pick<BotHomeFilesystem, 'readText'>,
  botsRoot: string
): Promise<string> {
  const soul = await fs.readText(join(botHomeFolder(bot, botsRoot), 'SOUL.md'))
  const safeName = inlineUntrusted(bot.name)
  const specialty = soulSpecialty(soul)
  const org = normalizeBotOrg(bot)
  const meta = [org.title ?? org.role, bot.agent, bot.paused ? 'paused' : null]
    .filter(Boolean)
    .join(', ')
  return specialty
    ? `- **${safeName}** (${meta}): ${inlineUntrusted(specialty)}`
    : `- **${safeName}** (${meta})`
}

/**
 * Builds the Team Roster & Organization Position section personalized for `selfBotId`.
 * Falls back to a compact flat roster if no bot on this host uses hierarchical roles yet.
 */
export async function buildPelagoOrgRosterSection(input: {
  selfBotId: string
  allBots: readonly Bot[]
  policy: PelagoGovernancePolicy
  fs: Pick<BotHomeFilesystem, 'readText'>
  botsRoot: string
}): Promise<string | null> {
  const { selfBotId, allBots, policy, fs, botsRoot } = input
  const self = allBots.find((entry) => entry.id === selfBotId)
  const others = allBots.filter((entry) => entry.id !== selfBotId && !entry.paused).slice(0, 20)

  if (!self || !hasAnyOrgHierarchy(allBots)) {
    if (others.length === 0) {
      return null
    }
    const lines = await Promise.all(others.map((peer) => formatBotLine(peer, fs, botsRoot)))
    return [
      '## Team Roster (Teammates on this computer)',
      '',
      ...lines,
      '',
      `Delegate or consult teammates directly with \`${BOT_ORCA_CLI} orchestration send --to bot:<name> --type question|handoff\` or \`@Name\` in Bot Groups.`
    ].join('\n')
  }

  const selfOrg = normalizeBotOrg(self)
  const auth = effectiveBotAuthority(self, policy)
  const ancestors = ancestorBotsOf(allBots, self.id)
  const directManager = ancestors[0] ?? null
  const directReports = listDirectReports(allBots, self.id)
  const subtreeIds = new Set(listSubtreeBotIds(allBots, self.id))
  const peers = allBots.filter(
    (entry) =>
      entry.id !== self.id &&
      !entry.paused &&
      entry.id !== directManager?.id &&
      !subtreeIds.has(entry.id)
  )

  const sections: string[] = [
    '## Organization Position & Command Chain (Pelago Hierarchy)',
    '',
    `- **Your Role**: ${inlineUntrusted(formatRoleLabel(self))}`,
    directManager
      ? `- **Reports To**: **${inlineUntrusted(directManager.name)}** (${inlineUntrusted(formatRoleLabel(directManager))}${directManager.paused ? ', paused' : ''})`
      : '- **Reports To**: **Your Human Owner** (top-level)'
  ]

  if (directReports.length > 0) {
    const reportLines = await Promise.all(
      directReports.map((bot) => formatBotLine(bot, fs, botsRoot))
    )
    sections.push(
      '',
      '### Your Direct Reports (Subordinates you direct & supervise)',
      ...reportLines
    )
  }

  if (peers.length > 0) {
    const peerLines = await Promise.all(
      peers.slice(0, 12).map((bot) => formatBotLine(bot, fs, botsRoot))
    )
    sections.push(
      '',
      '### Peers & Other Teammates (Consult horizontally via question)',
      ...peerLines
    )
  }

  const commandHints: string[] = []
  if (auth.manageSubordinates && directReports.length > 0) {
    commandHints.push(
      `- **Dispatch directives downward**: \`${BOT_ORCA_CLI} bot dispatch --to <subordinate> --title "<task>" --body "<details>" [--criteria "<done check>"] [--batch <batch-id> --notify each|batch_all] [--grant manage_own_rules,manage_own_soul]\`. Pelago's event engine automatically supervises subordinate runs and wakes you upon completion, failure, or stall — never poll subordinates.`,
      `- **Supervise & accept/reject**: \`${BOT_ORCA_CLI} bot delegation list\`, \`${BOT_ORCA_CLI} bot delegation accept --id <D-xxx>\`, \`${BOT_ORCA_CLI} bot delegation reject --id <D-xxx> --feedback "<reason>"\`, \`${BOT_ORCA_CLI} bot delegation cancel --id <D-xxx>\`.`,
      `- **Configure subordinates**: \`${BOT_ORCA_CLI} bot configure --bot <subordinate> --append-soul "<rule>" [--inherit-soul true|false] [--paused true|false]\`.`
    )
  }
  if (auth.manageSharedHub) {
    const modeNote =
      policy === 'approval'
        ? ' (Owner approval policy is active: global edits queue for one-click owner approval.)'
        : ''
    commandHints.push(
      `- **Configure Team Shared Hub**: \`${BOT_ORCA_CLI} bot shared-soul get|set (--text "..." | --append "...")\`, \`${BOT_ORCA_CLI} bot shared-defaults get|set (...)\`, \`${BOT_ORCA_CLI} bot org tree|assign (...)\`${modeNote}`
    )
  }
  if (auth.manageScopedEventRules) {
    const wakeTargets = auth.manageEventRules ? '<bot|$manager|$chief>' : '<bot|$manager>'
    commandHints.push(
      `- **Configure Event Engine rules**: \`${BOT_ORCA_CLI} event rules upsert (--file <json> | --id <id> --name "..." --on <type> --wake-bot ${wakeTargets} --prompt "...")\`, \`${BOT_ORCA_CLI} event rules toggle --id <id> --enabled true|false\`, \`${BOT_ORCA_CLI} event rules remove <id>\`.`
    )
  }
  if (directManager) {
    commandHints.push(
      `- **Report upward when finishing a directive**: \`${BOT_ORCA_CLI} bot report --delegation <D-xxx> --summary "<deliverable>" [--result-json '<json>']\`.`,
      `- **Escalate blockers upward (do not spam the human owner directly)**: \`${BOT_ORCA_CLI} bot escalate --reason "<why blocked>" [--delegation <D-xxx>] [--severity warn|blocker]\`.`
    )
  } else if (selfOrg.role === 'chief') {
    commandHints.push(
      `- **Chief of Staff protocol**: When the owner states team policies, automation goals, or multi-step initiatives, break work down and dispatch to subordinates or directly configure Shared Hub / Event Rules via CLI, verify deliverables when Pelago wakes you, and present one concise executive brief + updated Dashboard cards to the owner.`
    )
  }

  if (commandHints.length > 0) {
    sections.push('', '### Hierarchy & Governance Commands', ...commandHints)
  }

  return sections.join('\n')
}
