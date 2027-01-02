// CLI commands for the company's shared defaults: `bot shared-defaults get` and `set`.
import type { Repo } from '../../shared/repository/repo-types'
import { getRepoRoutingConnectionId } from '../../shared/execution-host/execution-host'
import { PELAGO_ORG_TERMINOLOGY_PRESETS } from '../../shared/ztc-bots/pelago-org-terminology'
import {
  parseWebDomainsWithInvalid,
  PELAGO_WEB_ACCESS_MAX_DOMAINS
} from '../../shared/ztc-bots/pelago-web-access-policy'
import { ZTC_SHARED_DEFAULTS_OWNER_FIELDS } from '../../shared/ztc-bots/ztc-shared-defaults-rights'
import type { ZtcSharedBotDefaults } from '../../shared/ztc-bots/ztc-shared-defaults-schema'
import { getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-cli-bot-caller'
import { formatStagedWriteCliOutput, type StagedWriteCliResponse } from './pelago-subordinate-cli'

function parseBoolFlag(raw: string | undefined, flag: string): boolean | undefined {
  if (raw === undefined) {
    return undefined
  }
  if (raw === 'true') {
    return true
  }
  if (raw === 'false') {
    return false
  }
  throw new RuntimeClientError('invalid_argument', `${flag} must be true or false.`)
}

/** The whole new list; `none` empties it. */
function readDomainList(raw: string | undefined, flag: string): string[] | undefined {
  if (raw === undefined) {
    return undefined
  }
  if (raw.trim().toLowerCase() === 'none') {
    return []
  }
  const { valid, invalid } = parseWebDomainsWithInvalid(raw)
  if (invalid.length > 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      `${flag} has entries that are not domains: ${invalid.join(', ')}. Use for example example.com, or none to empty the list.`
    )
  }
  if (valid.length === 0 || raw.split(/[\s,;]+/).filter(Boolean).length > PELAGO_WEB_ACCESS_MAX_DOMAINS) {
    throw new RuntimeClientError(
      'invalid_argument',
      `${flag} takes 1 to ${PELAGO_WEB_ACCESS_MAX_DOMAINS} domains separated by commas, or none.`
    )
  }
  return valid
}

/** Ids of this computer's projects, by the names or ids given; `none` empties the list. */
async function readSkillProjects(
  raw: string | undefined,
  client: HandlerContext['client']
): Promise<string[] | undefined> {
  if (raw === undefined) {
    return undefined
  }
  if (raw.trim().toLowerCase() === 'none') {
    return []
  }
  const wanted = raw.split(',').map((entry) => entry.trim()).filter(Boolean)
  if (wanted.length === 0) {
    throw new RuntimeClientError('invalid_argument', '--skill-projects takes project names or ids, or none.')
  }
  const { result } = await client.call<{ repos: Repo[] }>('repo.list')
  const local = result.repos.filter((repo) => !getRepoRoutingConnectionId(repo))
  const ids = wanted.map((entry) => {
    const byName = local.filter(
      (repo) => repo.displayName?.trim().toLowerCase() === entry.toLowerCase()
    )
    const found = local.find((repo) => repo.id === entry) ?? (byName.length === 1 ? byName[0] : undefined)
    if (!found) {
      throw new RuntimeClientError(
        'invalid_argument',
        byName.length > 1
          ? `Several projects are named "${entry}". Use the id from: pelago repo list.`
          : `There is no project "${entry}" on this computer. See: pelago repo list.`
      )
    }
    return found.id
  })
  return [...new Set(ids)]
}

/** The company's own name is not part of a preset, so it stays. */
async function readTerms(
  raw: string | undefined,
  client: HandlerContext['client']
): Promise<ZtcSharedBotDefaults['orgTerminology'] | undefined> {
  if (raw === undefined) {
    return undefined
  }
  const presets = PELAGO_ORG_TERMINOLOGY_PRESETS.filter((preset) => preset !== 'custom')
  const preset = presets.find((entry) => entry === raw.trim().toLowerCase())
  if (!preset) {
    throw new RuntimeClientError('invalid_argument', `--terms must be one of: ${presets.join(', ')}.`)
  }
  const current = await callBots<{ defaults: ZtcSharedBotDefaults }>(client, 'bots.shared.get', {})
  const companyName = current.result.defaults.orgTerminology?.companyName
  return { preset, ...(companyName ? { companyName } : {}) }
}

async function readListSwitches(
  flags: HandlerContext['flags'],
  client: HandlerContext['client']
): Promise<Partial<ZtcSharedBotDefaults>> {
  const allowed = readDomainList(getOptionalStringFlag(flags, 'web-allow'), '--web-allow')
  const blocked = readDomainList(getOptionalStringFlag(flags, 'web-block'), '--web-block')
  const projects = await readSkillProjects(getOptionalStringFlag(flags, 'skill-projects'), client)
  const terms = await readTerms(getOptionalStringFlag(flags, 'terms'), client)
  return {
    ...(allowed ? { webAccessAllowedDomains: allowed } : {}),
    ...(blocked ? { webAccessBlockedDomains: blocked } : {}),
    ...(projects ? { defaultSkillProjects: projects } : {}),
    ...(terms ? { orgTerminology: terms } : {})
  }
}

export const PELAGO_SHARED_DEFAULTS_HANDLERS: Record<string, CommandHandler> = {
  'bot shared-defaults get': async ({ client, json }) => {
    const res = await callBots<{ defaults: ZtcSharedBotDefaults }>(client, 'bots.shared.get', {})
    const ownerOnlyFields = [...ZTC_SHARED_DEFAULTS_OWNER_FIELDS]
    printResult(
      { ...res, result: { ...res.result, ownerOnlyFields } },
      json,
      ({ defaults }) =>
        `${JSON.stringify(defaults, null, 2)}\n\nOnly the owner changes these, in the Pelago window: ${ownerOnlyFields.join(', ')}.`
    )
  },

  'bot shared-defaults set': async ({ flags, client, json }) => {
    const patch: Record<string, unknown> = {}
    const agent = getOptionalStringFlag(flags, 'agent')
    if (agent !== undefined) {
      patch.defaultAgent = agent === 'none' ? null : agent
    }
    const perm = getOptionalStringFlag(flags, 'permission-mode')
    if (perm !== undefined) {
      patch.defaultPermissionMode = perm === 'none' ? null : perm
    }
    const bools: [string, string][] = [
      ['inherit-soul', 'defaultInheritSharedSoul'],
      ['inherit-memory', 'defaultInheritSharedMemory'],
      ['inherit-skills', 'defaultInheritSharedSkills'],
      ['team-roster', 'injectTeamRoster'],
      ['host-mcp', 'defaultHostMcpEnabled'],
      ['google', 'defaultGoogleEnabled'],
      ['web-access', 'defaultWebAccessEnabled'],
      ['link-all-projects', 'linkAllLocalProjects'],
      ['chief-group-triage', 'chiefGroupTriage'],
      ['combat-memory', 'combatMemoryAutoEnabled'],
      ['combat-memory-daytime', 'combatMemoryDaytimeCatchup']
    ]
    for (const [flag, key] of bools) {
      const parsed = parseBoolFlag(getOptionalStringFlag(flags, flag), `--${flag}`)
      if (parsed !== undefined) {
        patch[key] = parsed
      }
    }
    Object.assign(patch, await readListSwitches(flags, client))
    const timeoutRaw = getOptionalStringFlag(flags, 'delegation-timeout')?.trim()
    if (timeoutRaw !== undefined) {
      if (!/^\d+$/.test(timeoutRaw)) {
        throw new RuntimeClientError('invalid_argument', '--delegation-timeout must be an integer (1..1440).')
      }
      const minutes = Number.parseInt(timeoutRaw, 10)
      if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440) {
        throw new RuntimeClientError('invalid_argument', '--delegation-timeout must be between 1 and 1440 minutes.')
      }
      patch.defaultDelegationTimeoutMinutes = minutes
    }
    const digestMode = getOptionalStringFlag(flags, 'digest-mode')?.trim()
    if (digestMode !== undefined) {
      if (digestMode !== 'ai' && digestMode !== 'zero_token') {
        throw new RuntimeClientError('invalid_argument', '--digest-mode must be ai or zero_token.')
      }
      patch.operatingDigestMode = digestMode
    }
    const digestSchedule: Record<string, unknown> = {}
    const dailyDigest = parseBoolFlag(getOptionalStringFlag(flags, 'daily-digest'), '--daily-digest')
    if (dailyDigest !== undefined) { digestSchedule.dailyEnabled = dailyDigest }
    const dailyTime = getOptionalStringFlag(flags, 'daily-digest-time')?.trim()
    if (dailyTime !== undefined) { digestSchedule.dailyTime = dailyTime }
    const weeklyDigest = parseBoolFlag(getOptionalStringFlag(flags, 'weekly-digest'), '--weekly-digest')
    if (weeklyDigest !== undefined) { digestSchedule.weeklyEnabled = weeklyDigest }
    const weeklyDayRaw = getOptionalStringFlag(flags, 'weekly-digest-day')?.trim()
    if (weeklyDayRaw !== undefined) {
      if (!/^[0-6]$/.test(weeklyDayRaw)) {
        throw new RuntimeClientError('invalid_argument', '--weekly-digest-day must be 0 (Sun) through 6 (Sat).')
      }
      digestSchedule.weeklyDay = Number.parseInt(weeklyDayRaw, 10)
    }
    const weeklyTime = getOptionalStringFlag(flags, 'weekly-digest-time')?.trim()
    if (weeklyTime !== undefined) { digestSchedule.weeklyTime = weeklyTime }
    if (Object.keys(digestSchedule).length > 0) {
      patch.operatingDigestSchedule = digestSchedule
    }
    if (Object.keys(patch).length === 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Provide at least one default flag to update (e.g. --agent, --web-block, --delegation-timeout, --combat-memory).'
      )
    }
    const reason = getOptionalStringFlag(flags, 'reason')
    const res = await callBots<StagedWriteCliResponse & { defaults: ZtcSharedBotDefaults }>(client, 'bots.shared.saveDefaults', {
      defaults: patch,
      ...(flags.has('dry-run') ? { dryRun: true } : {}),
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, (val) =>
      val.dryRun
        ? formatStagedWriteCliOutput(val, '')
        : val.pendingApproval
        ? `Queued shared defaults change for owner approval (${val.proposal?.proposalId ?? 'pending'}).`
        : 'Updated global shared bot defaults.'
    )
  }
}
