// CLI commands for Pelago Department hierarchy, member assignment, channel sync, and department memory.
import { readUtf8FlagFileSync } from '../arguments/read-flag-file'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import {
  resolveDepartmentBySelector,
  type DepartmentTreeNode
} from '../../shared/ztc-bots/pelago-department-tree'
import { getOptionalStringFlag, getOptionalStringFlagAllowingEmpty } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'
import { buildPelagoDepartmentMemoryHandlers } from './pelago-department-memory-cli'
import { pelagoCliBotCaller } from './pelago-governance'

type OrgDeptState = {
  departments: PelagoDepartmentRecord[]
  departmentTree: { roots: DepartmentTreeNode[]; unassignedBotIds: string[] }
}
type ApprovalResult<T = object> = T & {
  pendingApproval?: boolean
  proposal?: { proposalId: string }
}
type RpcClient = Parameters<typeof callBots>[0]

const approvalText = (val: ApprovalResult, queued: string, done: string) =>
  val.pendingApproval ? `${queued} (${val.proposal?.proposalId ?? 'pending'}).` : done

function parseBool(raw: string | undefined, flag: string): boolean | undefined {
  if (raw === undefined) {
    return undefined
  }
  if (raw === 'true' || raw === 'false') {
    return raw === 'true'
  }
  throw new RuntimeClientError('invalid_argument', `${flag} must be true or false.`)
}

async function resolveDeptOrThrow(
  client: RpcClient,
  selector: string
): Promise<PelagoDepartmentRecord> {
  const res = await callBots<OrgDeptState>(client, 'bots.org.state', {})
  const found = resolveDepartmentBySelector(res.result.departments ?? [], selector)
  if (!found) {
    throw new RuntimeClientError('not_found', `Department not found: ${selector}`)
  }
  return found
}

async function requireDept(
  flags: Map<string, string | boolean>,
  client: RpcClient
): Promise<PelagoDepartmentRecord> {
  const selector = getOptionalStringFlag(flags, 'dept')?.trim()
  if (!selector) {
    throw new RuntimeClientError('invalid_argument', 'Missing --dept <name|id>')
  }
  return resolveDeptOrThrow(client, selector)
}

async function resolveCsvBotIds(client: RpcClient, raw: string): Promise<string[]> {
  const ids: string[] = []
  for (const token of raw.split(',').map((entry) => entry.trim())) {
    if (token) {
      ids.push((await findBot(client, token)).id)
    }
  }
  return [...new Set(ids)]
}

function formatDeptTree(nodes: readonly DepartmentTreeNode[], indent = ''): string[] {
  const lines: string[] = []
  for (const node of nodes) {
    const d = node.department
    const channel = d.linkedGroupId ? ` channel=${d.linkedGroupId}` : ''
    lines.push(
      `${indent}- ${d.name} [${d.kindLabel ?? d.kind}] (${node.totalBotCount} bots)${channel}  id=${d.deptId}`
    )
    if (node.children.length > 0) {
      lines.push(...formatDeptTree(node.children, `${indent}  `))
    }
  }
  return lines
}

export const PELAGO_DEPARTMENT_HANDLERS: Record<string, CommandHandler> = {
  'bot dept list': async ({ client, json }) => {
    const res = await callBots<OrgDeptState>(client, 'bots.org.state', {})
    printResult(res, json, (state) => {
      const roots = state.departmentTree?.roots ?? []
      return roots.length === 0
        ? 'Pelago Departments\n(no departments configured)'
        : `Pelago Departments (${state.departments.length})\n${formatDeptTree(roots).join('\n')}`
    })
  },

  'bot dept create': async ({ flags, client, json }) => {
    const name = getOptionalStringFlag(flags, 'name')?.trim()
    if (!name) {
      throw new RuntimeClientError('invalid_argument', 'Missing --name <department name>')
    }
    const parentSel = getOptionalStringFlag(flags, 'parent')?.trim()
    const headSel = getOptionalStringFlag(flags, 'head')?.trim()
    const membersCsv = getOptionalStringFlag(flags, 'members')?.trim()
    const autoSyncChannel = parseBool(getOptionalStringFlag(flags, 'auto-sync'), '--auto-sync')
    const reason = getOptionalStringFlag(flags, 'reason')
    const deptId = getOptionalStringFlag(flags, 'id')?.trim()
    const kind = getOptionalStringFlag(flags, 'kind')?.trim()
    const kindLabel = getOptionalStringFlag(flags, 'kind-label')?.trim()
    const charter = getOptionalStringFlag(flags, 'charter')

    const parentDeptId =
      parentSel && parentSel.toLowerCase() !== 'none'
        ? (await resolveDeptOrThrow(client, parentSel)).deptId
        : undefined
    const headBotId =
      headSel && headSel.toLowerCase() !== 'none' ? (await findBot(client, headSel)).id : undefined
    const memberBotIds = membersCsv ? await resolveCsvBotIds(client, membersCsv) : undefined

    const res = await callBots<ApprovalResult<{ department?: PelagoDepartmentRecord }>>(
      client,
      'bots.org.departments.upsert',
      {
        ...(deptId ? { deptId } : {}),
        name,
        ...(kind ? { kind } : {}),
        ...(kindLabel ? { kindLabel } : {}),
        ...(parentDeptId ? { parentDeptId } : {}),
        ...(headBotId ? { headBotId } : {}),
        ...(memberBotIds ? { memberBotIds } : {}),
        ...(charter !== undefined ? { charter } : {}),
        ...(autoSyncChannel !== undefined ? { autoSyncChannel } : {}),
        ...pelagoCliBotCaller(),
        ...(reason ? { reason } : {})
      }
    )
    printResult(res, json, (val) =>
      approvalText(
        val,
        'Queued department creation for owner approval',
        `Created department "${val.department?.name ?? name}" (id=${val.department?.deptId ?? ''}).`
      )
    )
  },

  'bot dept update': async ({ flags, client, json }) => {
    const existing = await requireDept(flags, client)
    const name = getOptionalStringFlag(flags, 'name')?.trim() || existing.name
    const kind = getOptionalStringFlag(flags, 'kind')?.trim()
    const rawKindLabel = getOptionalStringFlagAllowingEmpty(flags, 'kind-label')
    const parentSel = getOptionalStringFlag(flags, 'parent')?.trim()
    const headSel = getOptionalStringFlag(flags, 'head')?.trim()
    const rawCharter = getOptionalStringFlagAllowingEmpty(flags, 'charter')
    const autoSyncChannel = parseBool(getOptionalStringFlag(flags, 'auto-sync'), '--auto-sync')
    const reason = getOptionalStringFlag(flags, 'reason')

    const parentDeptId =
      parentSel === undefined
        ? undefined
        : parentSel.toLowerCase() === 'none'
          ? null
          : (await resolveDeptOrThrow(client, parentSel)).deptId
    const headBotId =
      headSel === undefined
        ? undefined
        : headSel.toLowerCase() === 'none'
          ? null
          : (await findBot(client, headSel)).id

    const res = await callBots<ApprovalResult<{ department?: PelagoDepartmentRecord }>>(
      client,
      'bots.org.departments.upsert',
      {
        deptId: existing.deptId,
        name,
        ...(kind ? { kind } : {}),
        ...(typeof rawKindLabel === 'string' ? { kindLabel: rawKindLabel.trim() || null } : {}),
        ...(parentDeptId !== undefined ? { parentDeptId } : {}),
        ...(headBotId !== undefined ? { headBotId } : {}),
        ...(typeof rawCharter === 'string' ? { charter: rawCharter.trim() || null } : {}),
        ...(autoSyncChannel !== undefined ? { autoSyncChannel } : {}),
        ...pelagoCliBotCaller(),
        ...(reason ? { reason } : {})
      }
    )
    printResult(res, json, (val) =>
      approvalText(
        val,
        'Queued department update for owner approval',
        `Updated department "${val.department?.name ?? name}" (id=${existing.deptId}).`
      )
    )
  },

  'bot dept delete': async ({ flags, client, json }) => {
    const existing = await requireDept(flags, client)
    const reason = getOptionalStringFlag(flags, 'reason')
    const res = await callBots<ApprovalResult>(client, 'bots.org.departments.delete', {
      deptId: existing.deptId,
      deleteLinkedChannel: flags.get('delete-channel') === true,
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, (val) =>
      approvalText(
        val,
        'Queued department deletion for owner approval',
        `Deleted department "${existing.name}" (id=${existing.deptId}).`
      )
    )
  },

  'bot dept assign': async ({ flags, client, json }) => {
    const selector = getOptionalStringFlag(flags, 'dept')?.trim()
    const botsCsv = getOptionalStringFlag(flags, 'bots')?.trim()
    if (!selector || !botsCsv) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Provide --dept <name|id|none> and --bots <b1,b2>.'
      )
    }
    const dept =
      selector.toLowerCase() === 'none' ? null : await resolveDeptOrThrow(client, selector)
    const botIds = await resolveCsvBotIds(client, botsCsv)
    if (botIds.length === 0) {
      throw new RuntimeClientError('invalid_argument', 'Provide at least one bot in --bots.')
    }
    const followDepartmentLine = parseBool(
      getOptionalStringFlag(flags, 'follow-line'),
      '--follow-line'
    )
    const reason = getOptionalStringFlag(flags, 'reason')
    const res = await callBots<ApprovalResult<{ updatedCount?: number }>>(
      client,
      'bots.org.departments.assign',
      {
        deptId: dept ? dept.deptId : null,
        botIds,
        ...(followDepartmentLine !== undefined ? { followDepartmentLine } : {}),
        ...pelagoCliBotCaller(),
        ...(reason ? { reason } : {})
      }
    )
    printResult(res, json, (val) =>
      approvalText(
        val,
        'Queued member assignment for owner approval',
        `Assigned ${val.updatedCount ?? botIds.length} bot(s) to ${dept ? dept.name : 'unassigned pool'}.`
      )
    )
  },

  'bot dept sync-channel': async ({ flags, client, json }) => {
    const existing = await requireDept(flags, client)
    const res = await callBots<
      ApprovalResult<{ channelSync?: { status: string; groupId: string | null } }>
    >(client, 'bots.org.departments.syncChannel', {
      deptId: existing.deptId,
      ...pelagoCliBotCaller()
    })
    printResult(res, json, (val) =>
      approvalText(
        val,
        'Queued department channel sync for owner approval',
        `Department "${existing.name}" channel sync: ${val.channelSync?.status ?? 'done'}${val.channelSync?.groupId ? ` (id=${val.channelSync.groupId})` : ''}.`
      )
    )
  },

  'bot dept memory-get': async ({ flags, client, json }) => {
    const existing = await requireDept(flags, client)
    const res = await callBots<{ deptId: string; text: string }>(
      client,
      'bots.org.departments.memory.get',
      { deptId: existing.deptId }
    )
    printResult(res, json, (val) => val.text.trim() || `(empty MEMORY.md for ${existing.name})`)
  },

  'bot dept memory-set': async ({ flags, client, json }) => {
    const existing = await requireDept(flags, client)
    const textFile = getOptionalStringFlag(flags, 'text-file')
    const appendText = getOptionalStringFlag(flags, 'append')
    const rawText = getOptionalStringFlagAllowingEmpty(flags, 'text')
    let text = textFile ? readUtf8FlagFileSync(textFile, '--text-file') : rawText
    if (text === undefined && appendText === undefined) {
      throw new RuntimeClientError('invalid_argument', 'Provide --text, --text-file, or --append.')
    }
    if (appendText !== undefined) {
      const current = await callBots<{ text: string }>(client, 'bots.org.departments.memory.get', {
        deptId: existing.deptId
      })
      const base = current.result.text.trimEnd()
      text = base ? `${base}\n\n${appendText.trim()}\n` : `${appendText.trim()}\n`
    }
    const reason = getOptionalStringFlag(flags, 'reason')
    const res = await callBots<ApprovalResult>(client, 'bots.org.departments.memory.save', {
      deptId: existing.deptId,
      text: text ?? '',
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, (val) =>
      approvalText(
        val,
        'Queued department memory update for owner approval',
        `Updated MEMORY.md for department "${existing.name}".`
      )
    )
  },
  ...buildPelagoDepartmentMemoryHandlers(requireDept)
}
