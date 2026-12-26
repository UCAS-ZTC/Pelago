// Pelago Direct `resolve_reference` tool + turn pointer-card context enrichment (DLP & permission guarded).
import type { PelagoResolvedReference } from '../../shared/references/pelago-reference-contracts'
import {
  extractPelagoInlineReferences,
  parsePelagoReferenceUri
} from '../../shared/references/pelago-reference-uri'
import type {
  ModelFabricIrMessage,
  ModelFabricIrPart,
  ModelFabricIrTool
} from '../model-fabric/model-fabric-ir-types'
import type { ThreadBriefMessageInput } from '../bots/pelago-thread-brief/pelago-thread-brief-summarizer'
import { buildDirectLlmToolText, scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type {
  PelagoReferenceAccessContext,
  PelagoReferenceResolveOptions
} from '../references/pelago-reference-registry'
import type { PelagoTurnReferenceMessage } from '../references/pelago-reference-context'

export const RESOLVE_REFERENCE_TOOL_NAME = 'resolve_reference'

export type DirectReferenceResolverFn = (
  uri: string,
  options: PelagoReferenceResolveOptions,
  ctx: PelagoReferenceAccessContext
) => Promise<PelagoResolvedReference | null>

export type DirectReferenceTurnEnricherFn = (input: {
  sessionId: string
  messageId: string
  messages: readonly PelagoTurnReferenceMessage[]
  ctx: PelagoReferenceAccessContext
}) => Promise<{ block: string }>

export type DirectThreadBriefUpdaterFn = (input: {
  threadId: string
  messages: readonly ThreadBriefMessageInput[]
}) => Promise<void>

let hostReferenceResolver: DirectReferenceResolverFn | null = null
let hostTurnReferenceEnricher: DirectReferenceTurnEnricherFn | null = null
let hostTurnBriefUpdater: DirectThreadBriefUpdaterFn | null = null

export function registerHostDirectReferenceResolver(
  resolver: DirectReferenceResolverFn | null,
  enricher: DirectReferenceTurnEnricherFn | null = null,
  briefUpdater: DirectThreadBriefUpdaterFn | null = null
): void {
  hostReferenceResolver = resolver
  hostTurnReferenceEnricher = enricher
  hostTurnBriefUpdater = briefUpdater
}

/** Extracts plain user/assistant conversation turns for background `PelagoThreadBriefClerk.updateBrief()`. */
export function extractDirectTurnBriefMessages(
  messages: readonly ModelFabricIrMessage[],
  finalAssistantText?: string
): ThreadBriefMessageInput[] {
  const out: ThreadBriefMessageInput[] = []
  for (const msg of messages) {
    if (msg.role !== 'user' && msg.role !== 'assistant') {
      continue
    }
    const text = msg.parts
      .filter((p): p is Extract<ModelFabricIrPart, { kind: 'text' }> => p.kind === 'text')
      .map((p) => p.text.trim())
      .filter((t) => Boolean(t) && !t.startsWith('<referenced_objects>'))
      .join('\n')
      .trim()
    if (text) {
      out.push({ role: msg.role, text })
    }
  }
  const finalClean = finalAssistantText?.trim()
  if (finalClean) {
    out.push({ role: 'assistant', text: finalClean })
  }
  return out
}

/** Triggers non-blocking background `PelagoThreadBriefClerk.updateBrief()` after a completed Direct turn. */
export function scheduleDirectTurnThreadBriefUpdate(input: {
  threadId: string
  messages: readonly ModelFabricIrMessage[]
  finalAssistantText?: string
}): void {
  const updater = hostTurnBriefUpdater
  if (!updater || !input.threadId) {
    return
  }
  const briefMessages = extractDirectTurnBriefMessages(input.messages, input.finalAssistantText)
  if (briefMessages.length === 0) {
    return
  }
  void updater({ threadId: input.threadId, messages: briefMessages }).catch(() => undefined)
}

export const PELAGO_DIRECT_REFERENCE_TOOL: ModelFabricIrTool = {
  name: RESOLVE_REFERENCE_TOOL_NAME,
  description:
    'Resolve a pelago://<kind>/<id> reference URI. By default (full=false) returns a compact <=600-char pointer card; pass full=true to expand the full permission-checked and DLP-scrubbed body on demand.',
  inputSchema: {
    type: 'object',
    properties: {
      uri: {
        type: 'string',
        description:
          'Canonical pelago://<kind>/<id> URI (kinds: file, bot, chat, sop, approval, task, memory, artifact, cron, worktree, pr, scratch).'
      },
      full: {
        type: 'boolean',
        description:
          'When true, expand the full permission-checked and secret-scrubbed content (default false: compact <=600-char pointer card).'
      }
    },
    required: ['uri']
  }
}

export async function execDirectResolveReference(
  args: Record<string, unknown>,
  ctx: {
    sessionId: string
    botId?: string
    actsForOwner?: boolean
    launchDirectory: string
    worktreeId?: string | null
    writableAllowedDirs?: readonly string[]
    readonlyAllowedDirs?: readonly string[]
    vaultSecrets?: readonly string[]
    resolveReference?: DirectReferenceResolverFn
  },
  secrets: readonly string[]
): Promise<{ text: string; isError: boolean; untrustedSourceLabel?: string }> {
  const rawUri = typeof args.uri === 'string' ? args.uri.trim() : ''
  const parsed = parsePelagoReferenceUri(rawUri)
  if (!parsed) {
    return {
      text: 'Invalid "uri": expected a valid pelago://<kind>/<id> reference URI.',
      isError: true
    }
  }
  const full = args.full === true
  const resolver = ctx.resolveReference ?? hostReferenceResolver
  if (!resolver) {
    return {
      text: `Reference resolver is not available in this session for ${parsed.uri}.`,
      isError: true
    }
  }
  const allowedWorkspaceRoots = [
    ctx.launchDirectory,
    ...(ctx.writableAllowedDirs ?? []),
    ...(ctx.readonlyAllowedDirs ?? [])
  ].filter(Boolean)
  const resolved = await resolver(
    parsed.uri,
    { full },
    {
      sessionId: ctx.sessionId,
      workspaceId: ctx.worktreeId ?? null,
      launchDirectory: ctx.launchDirectory,
      allowedWorkspaceRoots,
      callerBotId: ctx.botId ?? null,
      actsForOwner: ctx.actsForOwner === true,
      vaultSecrets: secrets
    }
  )
  if (!resolved) {
    return {
      text: `Reference not found: ${parsed.uri}.`,
      isError: true
    }
  }
  if (resolved.denied) {
    return {
      text: scrubDirectToolText(resolved.pointerCard, secrets),
      isError: true
    }
  }
  if (!full || !resolved.body) {
    return {
      text: scrubDirectToolText(resolved.pointerCard, secrets),
      isError: !resolved.exists,
      untrustedSourceLabel: `Pelago reference ${resolved.uri}`
    }
  }
  const combined = `${resolved.pointerCard}\n\n---\n${resolved.body}`
  return {
    text: buildDirectLlmToolText(combined, secrets),
    isError: false,
    untrustedSourceLabel: `Pelago reference ${resolved.uri} (--full)`
  }
}

/**
 * Prepends compact `<= 600` char `<referenced_objects>` pointer cards to `userParts` ONLY when
 * `pelago://` mentions exist in the turn (zero prompt bloat for normal messages).
 */
export async function prependDirectReferencePointerCards(input: {
  sessionId: string
  messageId: string
  userParts: readonly ModelFabricIrPart[]
  historyMessages?: readonly PelagoTurnReferenceMessage[]
  enricher?: DirectReferenceTurnEnricherFn
  ctx: PelagoReferenceAccessContext
}): Promise<readonly ModelFabricIrPart[]> {
  const enricher = input.enricher ?? hostTurnReferenceEnricher
  if (!enricher) {
    return input.userParts
  }
  const userText = input.userParts
    .filter((p): p is Extract<ModelFabricIrPart, { kind: 'text' }> => p.kind === 'text')
    .map((p) => p.text)
    .join('\n')
  const hasAnyRef =
    extractPelagoInlineReferences(userText).length > 0 ||
    (input.historyMessages ?? []).some((m) => extractPelagoInlineReferences(m.text).length > 0)
  if (!hasAnyRef) {
    return input.userParts
  }
  const messages: PelagoTurnReferenceMessage[] = [
    ...(input.historyMessages ?? []),
    { role: 'user', text: userText }
  ]
  const { block } = await enricher({
    sessionId: input.sessionId,
    messageId: input.messageId,
    messages,
    ctx: input.ctx
  })
  if (!block) {
    return input.userParts
  }
  return [{ kind: 'text', text: block }, ...input.userParts]
}
