import {
  filterVisiblePelagoAgents,
  isBotAgentAllowedByPelagoPolicy,
  isExternalAgentVisibleInPelago
} from '../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { BOT_NEW_AGENT_PRIORITY, type BotAgent } from '../../../../shared/bot-types'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isRepoHidden } from '../../../../shared/project/catalog/hidden-projects'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'

/** Counts repos on `hostId` the user actually added, excluding the startup `~` home folder and hidden/retained rows. */
export function countUserAddedHostRepos(
  repos: readonly Repo[],
  hostId: ExecutionHostId
): number {
  return repos.filter(
    (repo) =>
      getRepoExecutionHostId(repo) === hostId &&
      !isRepoHidden(repo) &&
      !repo.orcadRetained &&
      repo.displayName !== '~'
  ).length
}

type WelcomeAgentPolicySettings = Partial<
  Pick<GlobalSettings, 'defaultTuiAgent' | 'disabledTuiAgents' | 'pelagoEnabledExternalAgents'>
>

/** Filters detected host CLIs through Pelago Plan A opt-in visibility. */
export function filterWelcomeInstalledAgents(
  detectedIds: readonly TuiAgent[] | null | undefined,
  settings: WelcomeAgentPolicySettings | null | undefined
): TuiAgent[] {
  if (!detectedIds) {
    return []
  }
  return filterVisiblePelagoAgents(detectedIds, {
    disabledTuiAgents: settings?.disabledTuiAgents,
    pelagoEnabledExternalAgents: settings?.pelagoEnabledExternalAgents ?? []
  })
}

/**
 * Resolves the default bot engine for the Welcome wizard:
 * - Honors an explicit `defaultTuiAgent` when it is an allowed, installed bot harness.
 * - Otherwise prefers built-in `'pelago-direct'` (matching `BOT_NEW_AGENT_PRIORITY[0]`).
 */
export function resolveWelcomeDefaultBotAgent(
  installedAgents: readonly TuiAgent[],
  settings: WelcomeAgentPolicySettings | null | undefined
): BotAgent {
  const enabled = settings?.pelagoEnabledExternalAgents ?? []
  const installed = new Set<string>(installedAgents)
  const configured = settings?.defaultTuiAgent
  if (
    configured &&
    configured !== 'blank' &&
    BOT_NEW_AGENT_PRIORITY.includes(configured as BotAgent) &&
    isBotAgentAllowedByPelagoPolicy(configured, enabled) &&
    (configured === 'pelago-direct' || installed.has(configured))
  ) {
    return configured as BotAgent
  }
  const available = new Set<string>(installed)
  if (
    isExternalAgentVisibleInPelago('pelago-direct', {
      disabledTuiAgents: settings?.disabledTuiAgents,
      pelagoEnabledExternalAgents: enabled
    })
  ) {
    available.add('pelago-direct')
  }
  return (
    BOT_NEW_AGENT_PRIORITY.find(
      (agent) => available.has(agent) && isBotAgentAllowedByPelagoPolicy(agent, enabled)
    ) ?? 'pelago-direct'
  )
}
