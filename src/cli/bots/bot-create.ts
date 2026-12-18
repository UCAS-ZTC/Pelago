// `orca bot create --offer`: shows the owner a card proposing a new bot, which creates nothing until
// they press Create bot. Creating a bot is the owner's, in Orca.
import * as z from 'zod'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BOT_AGENTS, isBotAgent, type BotAgent } from '../../shared/bot-types'
import {
  BOTS_CREATE_OFFER_AGENT_RUNTIME_CAPABILITY,
  BOTS_CREATE_OFFER_DESTINATION_RUNTIME_CAPABILITY
} from '../../shared/bot-runtime-capabilities'
import { BOT_TEMPLATES, botTemplate } from '../../shared/bots/bot-templates'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { resolveDepartmentBySelector } from '../../shared/ztc-bots/pelago-department-tree'
import type { HandedWorkspace } from '../../shared/bots/bot-made-for-workspaces'
import type {
  RuntimeWorktreePsSummary,
  RuntimeWorktreeRecord
} from '../../shared/worktree/catalog/runtime-worktree-contracts'
import type { CommandHandler } from '../dispatch/dispatch'
import {
  getBooleanFlag,
  getOptionalStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import type { RuntimeClient } from '../runtime/client'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'
import { WORKTREE_PS_SINCE_READ_LIMIT } from '../workspaces/worktree-ps-recent'
import { readWorktreePsAcrossServers } from '../workspaces/worktree-ps-fleet'

/** The listed row a selector names, when exactly one does. */
function rowFor(
  rows: RuntimeWorktreePsSummary[],
  selector: string
): RuntimeWorktreePsSummary | undefined {
  const value = selector.replace(/^(id|name):/, '')
  const matches = rows.filter((row) =>
    selector.startsWith('id:')
      ? row.worktreeId === value
      : selector.startsWith('name:')
        ? row.displayName === value
        : row.worktreeId === value || row.displayName === value
  )
  return matches.length === 1 ? matches[0] : undefined
}

async function worktreesOf(client: RuntimeClient, selectors: string[]): Promise<HandedWorkspace[]> {
  if (selectors.length === 0) {
    return []
  }
  // Listed rows cover paired servers too; anything else is resolved here.
  const rows = (
    await readWorktreePsAcrossServers(
      client,
      { limit: WORKTREE_PS_SINCE_READ_LIMIT },
      undefined,
      false
    )
  ).result.worktrees
  const found: HandedWorkspace[] = []
  for (const selector of selectors) {
    const row = rowFor(rows, selector)
    const record = row
      ? { id: row.worktreeId, displayName: row.displayName }
      : (
          await client.call<{ worktree: RuntimeWorktreeRecord }>('worktree.show', {
            worktree: selector
          })
        ).result.worktree
    if (!found.some((entry) => entry.id === String(record.id))) {
      found.push({ id: String(record.id), name: String(record.displayName || selector) })
    }
  }
  return found
}

const OfferHostStatus = z.object({ capabilities: z.array(z.string()).optional() })

function agentFlag(value: string | undefined): BotAgent | undefined {
  if (value !== undefined && !isBotAgent(value)) {
    throw new RuntimeClientError('invalid_argument', `--agent is one of: ${BOT_AGENTS.join(', ')}`)
  }
  return value
}

function createOffer(
  client: RuntimeClient,
  params: Record<string, unknown> & { agent?: BotAgent; on?: string }
) {
  if (params.agent === undefined && params.on === undefined) {
    return callBots<{ offered: boolean; message: string }>(client, 'bots.createOffer', params)
  }
  return client.call<{ offered: boolean; message: string }>('bots.createOffer', params, {
    requestSelection: {
      paramsForStatus: (raw) => {
        const status = OfferHostStatus.safeParse(raw)
        if (!status.success) {
          throw new RuntimeClientError(
            'invalid_runtime_response',
            'The Orca host returned an invalid status response.'
          )
        }
        if (
          params.on !== undefined &&
          !status.data.capabilities?.includes(BOTS_CREATE_OFFER_DESTINATION_RUNTIME_CAPABILITY)
        ) {
          throw new RuntimeClientError(
            'incompatible_runtime',
            'The Orca running this chat can’t put a server on a bot offer yet. Update Orca there before using --on.'
          )
        }
        if (
          params.agent !== undefined &&
          !status.data.capabilities?.includes(BOTS_CREATE_OFFER_AGENT_RUNTIME_CAPABILITY)
        ) {
          throw new RuntimeClientError(
            'incompatible_runtime',
            'This Orca can’t put an agent on a card yet. Update Orca, or leave out --agent.'
          )
        }
        return params
      }
    }
  })
}

async function offer({ flags, client, json }: Parameters<CommandHandler>[0]): Promise<void> {
  const callerSessionId = readInjectedAgentSessionId()
  if (!callerSessionId) {
    throw new RuntimeClientError('invalid_argument', "Run this from a bot's chat.")
  }
  const agent = agentFlag(getOptionalStringFlag(flags, 'agent'))
  const on = flags.has('on') ? getRequiredStringFlag(flags, 'on') : undefined
  const templateId = getOptionalStringFlag(flags, 'template')
  const template = templateId === undefined ? null : botTemplate(templateId)
  if (templateId !== undefined && !template) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--template is one of: ${BOT_TEMPLATES.map((entry) => entry.id).join(', ')}`
    )
  }
  const purpose = getOptionalStringFlag(flags, 'purpose') ?? template?.line
  if (!purpose) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--offer needs --purpose: what the bot is for, in one sentence.'
    )
  }
  const field = (name: 'watches' | 'does' | 'reports') =>
    getOptionalStringFlag(flags, name) ?? template?.[name]
  const worktreeSelectors = getRepeatedStringFlag(flags, 'worktree')
  if (on !== undefined && worktreeSelectors.length > 0) {
    throw new RuntimeClientError('invalid_argument', '--on cannot be combined with --worktree.')
  }
  const worktrees = await worktreesOf(client, worktreeSelectors)
  const watches = field('watches')
  const does = field('does')
  const reports = field('reports')
  const result = await createOffer(client, {
    callerSessionId,
    name:
      getOptionalStringFlag(flags, 'name') ??
      template?.name ??
      getRequiredStringFlag(flags, 'name'),
    purpose,
    ...(watches ? { watches } : {}),
    ...(does ? { does } : {}),
    ...(reports ? { reports } : {}),
    ...(template ? { templateId: template.id } : {}),
    ...(worktrees.length ? { worktrees } : {}),
    ...(agent ? { agent } : {}),
    ...(on !== undefined ? { on } : {})
  })
  printResult(result, json, (value) => value.message)
}

async function createGovernedBot({
  flags,
  client,
  json
}: Parameters<CommandHandler>[0]): Promise<void> {
  const name = getOptionalStringFlag(flags, 'name')?.trim()
  if (!name) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Missing --name <name>. Pass --offer to show a proposal card, or --name for governed subordinate creation.'
    )
  }
  const agent = agentFlag(getOptionalStringFlag(flags, 'agent'))
  const purpose = getOptionalStringFlag(flags, 'purpose')?.trim()
  const watches = getOptionalStringFlag(flags, 'watches')?.trim()
  const does = getOptionalStringFlag(flags, 'does')?.trim()
  const reports = getOptionalStringFlag(flags, 'reports')?.trim()
  const roleRaw = getOptionalStringFlag(flags, 'role')?.trim()
  if (roleRaw !== undefined && roleRaw !== 'member' && roleRaw !== 'lead' && roleRaw !== 'chief') {
    throw new RuntimeClientError('invalid_argument', '--role must be "member", "lead", or "chief".')
  }
  const title = getOptionalStringFlag(flags, 'title')?.trim()
  const deptSelector = getOptionalStringFlag(flags, 'dept')?.trim()
  let departmentId: string | undefined
  if (deptSelector) {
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
  const reason = getOptionalStringFlag(flags, 'reason')?.trim()
  const skipFirstRun = getBooleanFlag(flags, 'skip-first-run')
  const seed = purpose
    ? {
        purpose,
        ...(watches ? { watches } : {}),
        ...(does ? { does } : {}),
        ...(reports ? { reports } : {})
      }
    : undefined
  const org =
    roleRaw || title
      ? {
          role: roleRaw ?? 'member',
          ...(title ? { title } : {})
        }
      : undefined
  const result = await callBots<{
    bot?: { id: string; name: string }
    pendingApproval?: boolean
    proposal?: { proposalId: string }
  }>(client, 'bots.create', {
    name,
    ...(agent ? { agent } : {}),
    ...(seed ? { seed } : {}),
    ...(departmentId ? { departmentId } : {}),
    ...(org ? { org } : {}),
    ...(skipFirstRun ? { skipFirstRun: true as const } : {}),
    ...pelagoCliBotCaller(),
    ...(reason ? { reason } : {})
  })
  printResult(result, json, (value) =>
    value.pendingApproval
      ? `Queued creation of bot "${name}" for owner approval (${value.proposal?.proposalId ?? 'pending'}).`
      : `Created bot ${value.bot?.name ?? name} (id=${value.bot?.id ?? 'unknown'}).`
  )
}

export const BOT_CREATE_HANDLERS: Record<string, CommandHandler> = {
  'bot create': async (context) => {
    if (context.flags.has('offer')) {
      await offer(context)
      return
    }
    await createGovernedBot(context)
  }
}
