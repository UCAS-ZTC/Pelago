// Security, caller-identity, and action-forgery guards for `bots.cards.*` RPC methods.
import type { Bot } from '../../../../shared/bot-types'
import { effectiveBotAuthority } from '../../../../shared/ztc-bots/pelago-org-authority'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { isPelagoDigestCardId } from '../../../../shared/ztc-bots/pelago-operating-digest'
import { ZTC_CARD_SHARED_OWNER_ID, type ZtcCardBlock } from '../../../../shared/ztc-cards/ztc-card-schema'
import { botOfCaller } from '../../../bots/bot-of-caller'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { InvalidArgumentError, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { assertNonBrowserNonPluginCaller, isPairedBrowserCaller } from './bots-caller-gates'

const RESERVED_CARD_EVENT_PREFIXES = [
  'local.',
  'automation.',
  'delegation.',
  'pipeline.',
  'worker.',
  'bot.turn.'
] as const

const RESERVED_DIRECTIVE_CARD_PREFIX = /^directive-/i

/** Fail-closed agent/non-owner caller check for dashboard card mutations and action forgery checks. */
export function isBotCardAgentCaller(
  context: Pick<RpcContext, 'caller' | 'plugin' | 'pairedDeviceId' | 'callerScope'>
): boolean {
  return (
    !context.caller ||
    Boolean(context.plugin) ||
    isPairedBrowserCaller(context as RpcContext) ||
    getContextBotCliAuth(context as RpcContext) !== null ||
    isAgentRpcCaller(context.caller)
  )
}

export function assertBotMayMutateCardId(cardId: string, isAgent: boolean): void {
  if (!isAgent) {
    return
  }
  const trimmed = cardId.trim()
  if (isPelagoDigestCardId(trimmed) !== null) {
    throw new InvalidArgumentError(
      `Card ID "${trimmed}" is reserved for host-generated operating digests and cannot be overwritten by bots.`
    )
  }
  if (RESERVED_DIRECTIVE_CARD_PREFIX.test(trimmed)) {
    throw new InvalidArgumentError(
      `Card ID "${trimmed}" is reserved for server-managed directive briefings and cannot be overwritten by bots.`
    )
  }
}

function checkActionListSafe(list?: readonly { kind: string; eventType?: string }[]): void {
  for (const act of list ?? []) {
    if (act.kind === 'review_worktree' || act.kind === 'delegation_decision') {
      throw new InvalidArgumentError(
        `Agent callers cannot forge server-managed "${act.kind}" briefing card actions.`
      )
    }
    if (act.kind === 'emit_event' && act.eventType) {
      const lower = act.eventType.trim().toLowerCase()
      if (RESERVED_CARD_EVENT_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
        throw new InvalidArgumentError(
          `Agent callers cannot bind card actions to reserved internal event type "${act.eventType}".`
        )
      }
    }
  }
}

/** Walks top-level actions and EVERY drillDown block type (metrics, progress, table, chart) to prevent forgery. */
export function assertBotCardActionsSafe(
  isAgent: boolean,
  actions?: readonly { kind: string; eventType?: string }[],
  blocks?: readonly ZtcCardBlock[]
): void {
  if (!isAgent) {
    return
  }
  checkActionListSafe(actions)
  for (const block of blocks ?? []) {
    if (block.type === 'metrics' || block.type === 'progress') {
      for (const item of block.items) {
        checkActionListSafe(item.drillDown?.actions)
      }
    } else if (block.type === 'table') {
      for (const row of block.rows) {
        checkActionListSafe(row.drillDown?.actions)
      }
    } else if (block.type === 'chart') {
      for (const series of block.series) {
        for (const point of series.points) {
          checkActionListSafe(point.drillDown?.actions)
        }
      }
    }
  }
}

export function resolveBotBySelector(runtime: OrcaRuntimeService, selector: string) {
  const lower = selector.trim().toLowerCase()
  return (
    runtime.bots.list().find((entry) => entry.id === selector) ??
    runtime.bots.list().find((entry) => entry.name.trim().toLowerCase() === lower) ??
    null
  )
}

export async function resolveCardOwner(
  runtime: OrcaRuntimeService,
  params: { ownerBotId?: string; shared?: boolean; callerSessionId?: string; cardId?: string },
  context: RpcContext,
  options: { write?: boolean; allowOrphanOwner?: boolean } = {}
): Promise<{ ownerBotId: string; callerBotId: string | null }> {
  if (options.write) {
    assertNonBrowserNonPluginCaller(
      context,
      'Only the owner or a verified bot session can modify dashboard cards.'
    )
  }
  const isAgent = isBotCardAgentCaller(context)
  const botCliAuth = getContextBotCliAuth(context)
  // Fail closed: never trust caller-supplied callerSessionId without a transport-verified botCliAuth session token.
  let callerBot: Bot | null = null
  if (botCliAuth !== null) {
    if (botCliAuth.kind === 'shared-tool-process') {
      throw new InvalidArgumentError(
        'Dashboard card operations require a verified per-session bot identity.'
      )
    }
    if (
      params.callerSessionId &&
      params.callerSessionId.trim() !== botCliAuth.sessionId
    ) {
      throw new InvalidArgumentError(
        'callerSessionId does not match the authenticated bot session token.'
      )
    }
    callerBot = botOfCaller(runtime, botCliAuth.sessionId, undefined)
    if (!callerBot) {
      throw new InvalidArgumentError('Authenticated bot session no longer matches an active company bot.')
    }
  }

  let ownerBotId: string
  if (params.shared || params.ownerBotId === ZTC_CARD_SHARED_OWNER_ID) {
    ownerBotId = ZTC_CARD_SHARED_OWNER_ID
  } else if (params.ownerBotId) {
    const bot = resolveBotBySelector(runtime, params.ownerBotId)
    if (!bot) {
      if (!isAgent && options.allowOrphanOwner) {
        ownerBotId = params.ownerBotId
      } else {
        throw new InvalidArgumentError(`Bot not found: ${params.ownerBotId}`)
      }
    } else {
      ownerBotId = bot.id
    }
  } else {
    ownerBotId = callerBot?.id ?? ZTC_CARD_SHARED_OWNER_ID
  }

  if (options.write && isAgent) {
    if (!callerBot) {
      throw new InvalidArgumentError('Agent card writes require an authenticated company bot caller.')
    }
    if (ownerBotId !== ZTC_CARD_SHARED_OWNER_ID && ownerBotId !== callerBot.id) {
      throw new InvalidArgumentError(
        'Bots can only modify their own dashboard cards or shared cards.'
      )
    }
    if (ownerBotId === ZTC_CARD_SHARED_OWNER_ID) {
      const defaults = await readZtcSharedDefaults().catch(() => null)
      const auth = effectiveBotAuthority(callerBot, defaults?.governancePolicy ?? 'approval')
      if (!auth.manageSharedHub || auth.requiresOwnerApprovalForGlobalConfig) {
        throw new InvalidArgumentError(
          'Modifying shared company dashboard cards requires Shared Hub authority (restricted under Mode C).'
        )
      }
      if (params.cardId) {
        const existing = await runtime.botCards
          .get(ZTC_CARD_SHARED_OWNER_ID, params.cardId.trim())
          .catch(() => null)
        if (
          existing &&
          normalizeBotOrg(callerBot).role !== 'chief' &&
          (existing.updatedByBotId === null || existing.updatedByBotId !== callerBot.id)
        ) {
          throw new InvalidArgumentError(
            'Cannot overwrite or remove an owner-created or another employee’s shared dashboard card.'
          )
        }
      }
    }
  }
  return { ownerBotId, callerBotId: callerBot?.id ?? null }
}
