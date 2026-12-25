// Streaming Inline AI Rewrite RPC (`pelago.ide.inlineRewrite` & `pelago.ide.inlineRewriteCancel`) over Model Routing Center.
import {
  PELAGO_IDE_INLINE_REWRITE_CANCEL_METHOD,
  PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT,
  PELAGO_IDE_INLINE_REWRITE_METHOD,
  PelagoIdeInlineRewriteCancelParams,
  PelagoIdeInlineRewriteParams,
  type PelagoIdeInlineRewriteCancelResult,
  type PelagoIdeInlineRewriteInput,
  type PelagoIdeInlineRewriteResult
} from '../../../../shared/rpc-contract/editor/inline-rewrite-params'
import { normalizePelagoDefaultModelFabric } from '../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { ModelFabricSelectionRef } from '../../../../shared/model-fabric/model-fabric-identifiers'
import { isModelFabricProviderRunnable } from '../../../../shared/model-fabric/model-fabric-readiness'
import { getHostModelFabricProviderStore } from '../../../model-fabric/model-fabric-provider-store'
import { getHostModelFabricService } from '../../../model-fabric/model-fabric-runtime-service'
import {
  formatPelagoDirectModelOptionId,
  readHostGlobalDefaultModelFabric,
  resolvePelagoDirectSelection
} from '../../../pelago-direct/pelago-direct-model-catalog'
import { assertHostDesktopOwner } from './bots-caller-gates'
import { defineMethod, defineStreamingMethod, InvalidArgumentError, type RpcContext } from '../core'

const OWNER_REFUSAL = 'Only the owner can run IDE inline AI rewrite.'
const MAX_PREFIX_CONTEXT_CHARS = 6_000
const MAX_SUFFIX_CONTEXT_CHARS = 4_000

const INLINE_REWRITE_SYSTEM_PROMPT =
  'You are an expert code editor performing an inline code rewrite inside an IDE. ' +
  'Output ONLY the replacement code for the target selection (or insertion at the cursor when the selection is empty). ' +
  'Preserve existing indentation, style, and surrounding context compatibility. ' +
  'Do NOT wrap output in markdown code fences (```), do NOT add line numbers, and do NOT include explanations or commentary.'

const activeRewriteControllers = new Map<string, AbortController>()

function requireInlineRewriteOwner(context: RpcContext): void {
  assertHostDesktopOwner(context, OWNER_REFUSAL)
}

function readGlobalDefaultModelFabric(context: RpcContext): ModelFabricSelectionRef | null {
  const runtime = context.runtime as
    | {
        requireStore?: () => {
          getSettings?: () => { pelagoDefaultModelFabric?: ModelFabricSelectionRef | null }
        }
      }
    | undefined
  try {
    const fromStore = runtime?.requireStore?.()?.getSettings?.()?.pelagoDefaultModelFabric
    if (fromStore !== undefined) {
      return normalizePelagoDefaultModelFabric(fromStore)
    }
  } catch {
    // Fall back to registered host reader when store is unavailable in isolated unit tests.
  }
  return readHostGlobalDefaultModelFabric()
}

/** Strips outer markdown code fences (` ```lang ... ``` `) while preserving inner indentation and code. */
export function stripStreamingInlineRewriteFences(
  raw: string,
  isFinal: boolean,
  language?: string
): string {
  const normalizedLang = language?.trim().toLowerCase()
  if (normalizedLang === 'markdown' || normalizedLang === 'md') {
    return raw
  }
  let body = raw
  if (/^\s*```/.test(body)) {
    const firstNewline = body.indexOf('\n')
    if (firstNewline === -1) {
      return ''
    }
    const openingLine = body.slice(0, firstNewline).trim()
    if (openingLine.startsWith('```')) {
      body = body.slice(firstNewline + 1)
    }
  }
  // Hold back trailing partial closing fences and pre-closing-fence newlines while streaming.
  body = isFinal
    ? body.replace(/\r?\n?```[ \t]*\r?\n?$/, '')
    : body.replace(/(?:\r?\n)?`{1,3}[ \t]*\r?\n?$|(?:\r?\n)$/, '')
  return body
}

function buildInlineRewritePrompt(params: PelagoIdeInlineRewriteInput): string {
  const prefix =
    params.prefix.length > MAX_PREFIX_CONTEXT_CHARS
      ? params.prefix.slice(-MAX_PREFIX_CONTEXT_CHARS)
      : params.prefix
  const suffix =
    params.suffix.length > MAX_SUFFIX_CONTEXT_CHARS
      ? params.suffix.slice(0, MAX_SUFFIX_CONTEXT_CHARS)
      : params.suffix
  const lines = [
    params.filePath ? `File: ${params.filePath}` : null,
    params.language ? `Language: ${params.language}` : null,
    `Instruction: ${params.instruction.trim()}`,
    '',
    '<<<PREFIX>>>',
    prefix,
    '<<<SELECTED_CODE>>>',
    params.selectedText,
    '<<<SUFFIX>>>',
    suffix,
    '<<<END>>>',
    '',
    'Return ONLY the replacement text for <<<SELECTED_CODE>>> with no markdown fences.'
  ].filter((line): line is string => line !== null)
  return lines.join('\n')
}

async function resolveInlineRewriteSelection(
  providerId: string | undefined,
  modelId: string | undefined,
  context: RpcContext
) {
  const cleanProvider = providerId?.trim()
  const cleanModel = modelId?.trim()
  let turnModelOption: string | undefined
  if (cleanProvider && cleanModel) {
    turnModelOption = formatPelagoDirectModelOptionId(cleanProvider, cleanModel)
  } else if (cleanModel) {
    if (cleanModel.includes('/')) {
      turnModelOption = cleanModel
    } else {
      const snapshot = await getHostModelFabricProviderStore()
        .listProviders()
        .catch(() => ({ providers: [], routeGroups: [] }))
      const matched = snapshot.providers.find(
        (p) =>
          isModelFabricProviderRunnable(p) &&
          p.models.some((m) => m.enabled !== false && m.id.trim() === cleanModel)
      )
      if (matched) {
        turnModelOption = formatPelagoDirectModelOptionId(matched.id, cleanModel)
      }
    }
  }
  const globalDefaultModelFabric = readGlobalDefaultModelFabric(context)
  const resolved = await resolvePelagoDirectSelection({
    ...(turnModelOption ? { turnModelOption } : {}),
    globalDefaultModelFabric
  })
  if (!resolved) {
    throw new InvalidArgumentError(
      'No runnable model is configured in Model Routing Center for inline rewrite.'
    )
  }
  return resolved
}

export async function runInlineRewriteStream(
  params: PelagoIdeInlineRewriteInput,
  context: RpcContext,
  emit: (frame: unknown) => void
): Promise<PelagoIdeInlineRewriteResult> {
  requireInlineRewriteOwner(context)
  const previous = activeRewriteControllers.get(params.requestId)
  if (previous) {
    previous.abort('superseded')
  }
  const controller = new AbortController()
  activeRewriteControllers.set(params.requestId, controller)
  const onSignalAbort = (): void => controller.abort(context.signal?.reason ?? 'client-aborted')
  if (context.signal?.aborted) {
    onSignalAbort()
  } else {
    context.signal?.addEventListener('abort', onSignalAbort, { once: true })
  }

  let rawText = ''
  let emittedText = ''
  let resolvedProviderId = params.providerId?.trim()
  let resolvedModelId = params.modelId?.trim()
  let aborted = controller.signal.aborted

  try {
    if (!aborted) {
      const resolved = await resolveInlineRewriteSelection(
        params.providerId,
        params.modelId,
        context
      )
      resolvedProviderId = resolved.selection.providerId
      resolvedModelId = resolved.selection.modelId
      const svc = getHostModelFabricService()
      const stream = await svc.streamIr(
        {
          sessionId: `ide-inline-rewrite:${params.requestId}`,
          agent: 'pelago-direct',
          selection: resolved.selection,
          ...(resolved.explicit ? { explicit: true as const } : {}),
          routingSource: 'pelago-ide-inline-rewrite',
          signal: controller.signal
        },
        {
          model: resolved.selection.modelId,
          system: [INLINE_REWRITE_SYSTEM_PROMPT],
          tools: [],
          stream: true,
          messages: [{ role: 'user', parts: [{ kind: 'text', text: buildInlineRewritePrompt(params) }] }]
        }
      )
      resolvedProviderId = stream.providerId
      resolvedModelId = stream.modelId
      for await (const ev of stream.events) {
        if (controller.signal.aborted) {
          aborted = true
          break
        }
        if (ev.kind === 'block_delta' && ev.deltaType === 'text' && ev.text) {
          rawText += ev.text
          const nextText = stripStreamingInlineRewriteFences(rawText, false, params.language)
          if (nextText.length > emittedText.length && nextText.startsWith(emittedText)) {
            const delta = nextText.slice(emittedText.length)
            emittedText = nextText
            if (!context.signal?.aborted) {
              emit({
                type: 'delta',
                event: PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT,
                requestId: params.requestId,
                delta,
                text: nextText,
                modelId: resolvedModelId,
                providerId: resolvedProviderId
              })
            }
          }
        } else if (ev.kind === 'stream_error') {
          throw new InvalidArgumentError(ev.message.trim() || 'Inline rewrite upstream stream error.')
        }
      }
    }
  } catch (error) {
    if (controller.signal.aborted) {
      aborted = true
    } else {
      throw error
    }
  } finally {
    context.signal?.removeEventListener('abort', onSignalAbort)
    if (activeRewriteControllers.get(params.requestId) === controller) {
      activeRewriteControllers.delete(params.requestId)
    }
  }

  if (controller.signal.aborted) {
    aborted = true
  }
  const finalText = stripStreamingInlineRewriteFences(rawText, true, params.language)
  if (
    !aborted &&
    !context.signal?.aborted &&
    finalText.length > emittedText.length &&
    finalText.startsWith(emittedText) &&
    resolvedModelId &&
    resolvedProviderId
  ) {
    emit({
      type: 'delta',
      event: PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT,
      requestId: params.requestId,
      delta: finalText.slice(emittedText.length),
      text: finalText,
      modelId: resolvedModelId,
      providerId: resolvedProviderId
    })
  }
  const result: PelagoIdeInlineRewriteResult = {
    requestId: params.requestId,
    text: finalText,
    ...(aborted ? { aborted: true } : {}),
    ...(resolvedModelId ? { modelId: resolvedModelId } : {}),
    ...(resolvedProviderId ? { providerId: resolvedProviderId } : {})
  }
  if (!context.signal?.aborted) {
    emit({ type: 'done', ...result })
  }
  return result
}

export function cancelInlineRewrite(
  requestId: string,
  context: RpcContext
): PelagoIdeInlineRewriteCancelResult {
  requireInlineRewriteOwner(context)
  const controller = activeRewriteControllers.get(requestId)
  if (!controller) {
    return { requestId, cancelled: false }
  }
  activeRewriteControllers.delete(requestId)
  controller.abort('inline-rewrite-cancelled')
  return { requestId, cancelled: true }
}

export const PELAGO_IDE_REWRITE_METHODS = [
  defineStreamingMethod({
    name: PELAGO_IDE_INLINE_REWRITE_METHOD,
    permission: 'workspace',
    params: PelagoIdeInlineRewriteParams,
    handler: async (params, context, emit) => {
      await runInlineRewriteStream(params, context, emit)
    }
  }),
  defineMethod({
    name: PELAGO_IDE_INLINE_REWRITE_CANCEL_METHOD,
    permission: 'workspace',
    params: PelagoIdeInlineRewriteCancelParams,
    handler: (params, context) => cancelInlineRewrite(params.requestId, context)
  })
] as const
