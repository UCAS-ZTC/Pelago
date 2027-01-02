// CLI commands for Bot & Owner governance: shared-soul, org tree/assign, and bot configure.
import { readUtf8FlagFileSync } from '../arguments/read-flag-file'
import type { ZtcSharedBotSnapshot } from '../../shared/ztc-bots/ztc-shared-bot-contract'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { resolveDepartmentBySelector } from '../../shared/ztc-bots/pelago-department-tree'
import type { OrgTreeNode } from '../../shared/ztc-bots/pelago-org-tree'
import { getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'
import { botConfigureHandler } from './pelago-bot-configure-cli'
import { pelagoCliBotCaller } from './pelago-cli-bot-caller'
import { PELAGO_SHARED_DEFAULTS_HANDLERS } from './pelago-shared-defaults-cli'
import { formatStagedWriteCliOutput, type StagedWriteCliResponse } from './pelago-subordinate-cli'

export { pelagoCliBotCaller }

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
    const res = await callBots<
      StagedWriteCliResponse & { soulSignature: string; conflict?: boolean }
    >(client, 'bots.shared.saveSoul', {
      text: text ?? '',
      ...(flags.has('dry-run') ? { dryRun: true } : {}),
      ...(expectedSignature ? { expectedSignature } : {}),
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    if (res.result.conflict) {
      throw new RuntimeClientError(
        'invalid_argument',
        'The shared SOUL.md changed in the meantime, so nothing was written. Run the command again.'
      )
    }
    printResult(res, json, (val) =>
      val.dryRun
        ? formatStagedWriteCliOutput(val, '')
        : val.pendingApproval
        ? `Queued shared SOUL update for owner approval (${val.proposal?.proposalId ?? 'pending'}).`
        : 'Updated global shared SOUL.md.'
    )
  },

  ...PELAGO_SHARED_DEFAULTS_HANDLERS,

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

  'bot configure': botConfigureHandler
}
