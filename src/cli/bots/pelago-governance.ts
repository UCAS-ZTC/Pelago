// CLI commands for Bot & Owner governance: shared-soul, shared-defaults, org tree/assign, and bot configure.
import { readUtf8FlagFileSync } from '../arguments/read-flag-file'
import {
  readInjectedAgentSessionId,
  readInjectedBotToken
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { ZtcSharedBotSnapshot } from '../../shared/ztc-bots/ztc-shared-bot-contract'
import type { ZtcSharedBotDefaults } from '../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { resolveDepartmentBySelector } from '../../shared/ztc-bots/pelago-department-tree'
import type { OrgTreeNode } from '../../shared/ztc-bots/pelago-org-tree'
import { getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'
import { formatStagedWriteCliOutput, type StagedWriteCliResponse } from './pelago-subordinate-cli'

export function pelagoCliBotCaller(): { callerSessionId?: string; botToken?: string } {
  const callerSessionId = readInjectedAgentSessionId()
  const botToken = readInjectedBotToken()
  return {
    ...(callerSessionId ? { callerSessionId } : {}),
    ...(botToken ? { botToken } : {})
  }
}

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

function formatOrgTreeLines(nodes: readonly OrgTreeNode[], indent = ''): string[] {
  const lines: string[] = []
  for (const node of nodes) {
    const title = node.org.title ? ` · ${node.org.title}` : ''
    const dept = node.org.department ? ` [${node.org.department}]` : ''
    const paused = node.paused ? ' (paused)' : ''
    lines.push(
      `${indent}- ${node.name} <${node.org.role}>${title}${dept}${paused}  id=${node.botId}`
    )
    if (node.children.length > 0) {
      lines.push(...formatOrgTreeLines(node.children, `${indent}  `))
    }
  }
  return lines
}

export const PELAGO_GOVERNANCE_HANDLERS: Record<string, CommandHandler> = {
  'bot shared-soul get': async ({ client, json }) => {
    const res = await callBots<ZtcSharedBotSnapshot>(client, 'bots.shared.get', {})
    printResult(res, json, (value) => value.soul.trim() || '(empty shared SOUL.md)')
  },

  'bot shared-soul set': async ({ flags, client, json }) => {
    const textFile = getOptionalStringFlag(flags, 'text-file')
    const appendText = getOptionalStringFlag(flags, 'append')
    const reason = getOptionalStringFlag(flags, 'reason')
    const rawText = flags.get('text')
    let text = textFile
      ? readUtf8FlagFileSync(textFile, '--text-file')
      : typeof rawText === 'string'
        ? rawText
        : undefined
    if (text === undefined && appendText === undefined) {
      throw new RuntimeClientError('invalid_argument', 'Provide --text, --text-file, or --append.')
    }
    let expectedSignature: string | undefined
    if (appendText !== undefined) {
      const current = await callBots<ZtcSharedBotSnapshot>(client, 'bots.shared.get', {})
      expectedSignature = current.result.soulSignature
      text = `${current.result.soul.trimEnd()}\n\n${appendText.trim()}\n`
    }
    const res = await callBots<{
      soulSignature: string
      pendingApproval?: boolean
      proposal?: { proposalId: string }
    }>(client, 'bots.shared.saveSoul', {
      text: text ?? '',
      ...(expectedSignature ? { expectedSignature } : {}),
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, (val) =>
      val.pendingApproval
        ? `Queued shared SOUL update for owner approval (${val.proposal?.proposalId ?? 'pending'}).`
        : 'Updated global shared SOUL.md.'
    )
  },

  'bot shared-defaults get': async ({ client, json }) => {
    const res = await callBots<{ defaults: ZtcSharedBotDefaults }>(client, 'bots.shared.get', {})
    printResult(res, json, ({ defaults }) => JSON.stringify(defaults, null, 2))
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
      ['chief-group-triage', 'chiefGroupTriage']
    ]
    for (const [flag, key] of bools) {
      const parsed = parseBoolFlag(getOptionalStringFlag(flags, flag), `--${flag}`)
      if (parsed !== undefined) {
        patch[key] = parsed
      }
    }
    if (Object.keys(patch).length === 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Provide at least one default flag to update (e.g. --agent, --inherit-soul, --chief-group-triage).'
      )
    }
    const reason = getOptionalStringFlag(flags, 'reason')
    const res = await callBots<{
      defaults: ZtcSharedBotDefaults
      pendingApproval?: boolean
      proposal?: { proposalId: string }
    }>(client, 'bots.shared.saveDefaults', {
      defaults: patch,
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, (val) =>
      val.pendingApproval
        ? `Queued shared defaults change for owner approval (${val.proposal?.proposalId ?? 'pending'}).`
        : 'Updated global shared bot defaults.'
    )
  },

  'bot org tree': async ({ client, json }) => {
    const res = await callBots<{
      tree: OrgTreeNode[]
      governancePolicy: string
      pendingProposals: unknown[]
    }>(client, 'bots.org.state', {})
    printResult(res, json, ({ tree, governancePolicy, pendingProposals }) => {
      const header = `Pelago Org Tree (governance=${governancePolicy}, pendingProposals=${pendingProposals.length})`
      return tree.length === 0
        ? `${header}\n(no bots on this host)`
        : `${header}\n${formatOrgTreeLines(tree).join('\n')}`
    })
  },

  'bot org assign': async ({ flags, client, json }) => {
    const selector = getOptionalStringFlag(flags, 'bot')?.trim()
    if (!selector) {
      throw new RuntimeClientError('invalid_argument', 'Missing --bot <name|id>')
    }
    const target = await findBot(client, selector)
    const managerSelector = getOptionalStringFlag(flags, 'manager')?.trim()
    let managerBotId: string | null | undefined
    if (managerSelector !== undefined) {
      managerBotId =
        managerSelector.toLowerCase() === 'owner' || managerSelector.toLowerCase() === 'none'
          ? null
          : (await findBot(client, managerSelector)).id
    }
    const role = getOptionalStringFlag(flags, 'role')?.trim()
    const rawTitle = flags.get('title')
    const title = typeof rawTitle === 'string' ? rawTitle.trim() : undefined
    const rawLevel = flags.get('level')
    const level = typeof rawLevel === 'string' ? rawLevel.trim() : undefined
    const rawDept = flags.get('department')
    const department = typeof rawDept === 'string' ? rawDept.trim() : undefined
    const deptSelector = getOptionalStringFlag(flags, 'dept')?.trim()
    let departmentId: string | null | undefined
    if (deptSelector !== undefined) {
      if (deptSelector.toLowerCase() === 'none' || deptSelector === '') {
        departmentId = null
      } else {
        const orgState = await callBots<{ departments?: PelagoDepartmentRecord[] }>(
          client,
          'bots.org.state',
          {}
        )
        const matched = resolveDepartmentBySelector(orgState.result.departments ?? [], deptSelector)
        if (!matched) {
          throw new RuntimeClientError('not_found', `Department not found: ${deptSelector}`)
        }
        departmentId = matched.deptId
      }
    }
    if (
      role === undefined &&
      title === undefined &&
      level === undefined &&
      department === undefined &&
      departmentId === undefined &&
      managerBotId === undefined
    ) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Provide at least one of --role, --manager, --title, --level, --dept, or --department.'
      )
    }
    const reason = getOptionalStringFlag(flags, 'reason')
    const res = await callBots<{
      bot?: { name: string }
      pendingApproval?: boolean
      proposal?: { proposalId: string }
    }>(client, 'bots.org.assign', {
      botId: target.id,
      ...(role ? { role } : {}),
      ...(title !== undefined ? { title: title || null } : {}),
      ...(level !== undefined ? { level: level || null } : {}),
      ...(department !== undefined ? { department: department || null } : {}),
      ...(departmentId !== undefined ? { departmentId } : {}),
      ...(managerBotId !== undefined ? { managerBotId } : {}),
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, (val) =>
      val.pendingApproval
        ? `Queued org assignment for owner approval (${val.proposal?.proposalId ?? 'pending'}).`
        : `Updated organization assignment for ${val.bot?.name ?? target.name}.`
    )
  },

  'bot configure': async ({ flags, client, json }) => {
    const selector = getOptionalStringFlag(flags, 'bot')?.trim()
    if (!selector) {
      throw new RuntimeClientError('invalid_argument', 'Missing --bot <subordinate>')
    }
    const target = await findBot(client, selector)
    const soulFile = getOptionalStringFlag(flags, 'soul-file')
    const rawSoul = flags.get('soul')
    const soulText = soulFile
      ? readUtf8FlagFileSync(soulFile, '--soul-file')
      : typeof rawSoul === 'string'
        ? rawSoul
        : undefined
    const appendSoul = getOptionalStringFlag(flags, 'append-soul')
    const rawDesc = flags.get('description')
    const description = typeof rawDesc === 'string' ? rawDesc.trim() : undefined
    const paused = parseBoolFlag(getOptionalStringFlag(flags, 'paused'), '--paused')
    const inheritSharedSoul = parseBoolFlag(
      getOptionalStringFlag(flags, 'inherit-soul'),
      '--inherit-soul'
    )
    const inheritSharedMemory = parseBoolFlag(
      getOptionalStringFlag(flags, 'inherit-memory'),
      '--inherit-memory'
    )
    const inheritSharedSkills = parseBoolFlag(
      getOptionalStringFlag(flags, 'inherit-skills'),
      '--inherit-skills'
    )
    if (
      soulText === undefined &&
      appendSoul === undefined &&
      description === undefined &&
      paused === undefined &&
      inheritSharedSoul === undefined &&
      inheritSharedMemory === undefined &&
      inheritSharedSkills === undefined
    ) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Provide at least one configuration flag (e.g. --soul, --append-soul, --description, --paused, --inherit-soul).'
      )
    }
    const reason = getOptionalStringFlag(flags, 'reason')
    const dryRun = flags.has('dry-run')
    const res = await callBots<StagedWriteCliResponse>(client, 'bots.org.configureBot', {
      botId: target.id,
      ...(soulText !== undefined ? { soulText } : {}),
      ...(appendSoul !== undefined ? { appendSoul } : {}),
      ...(description !== undefined ? { description: description || null } : {}),
      ...(paused !== undefined ? { paused } : {}),
      ...(inheritSharedSoul !== undefined ? { inheritSharedSoul } : {}),
      ...(inheritSharedMemory !== undefined ? { inheritSharedMemory } : {}),
      ...(inheritSharedSkills !== undefined ? { inheritSharedSkills } : {}),
      ...(dryRun ? { dryRun: true } : {}),
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, (val) =>
      formatStagedWriteCliOutput(val, `Configured bot ${val.bot?.name ?? target.name}.`)
    )
  }
}
