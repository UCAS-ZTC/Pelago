// Decoupled Tier 3 semantic handoff checkpoint hook for `structured-agent-session-provider-handoff.ts`.
import { createHash } from 'node:crypto'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import {
  buildHandoffPreviewText,
  composeEnrichedHandoffResult,
  formatModifiedFilesAnchor,
  sanitizeHandoffText,
  type EnrichedHandoffResult
} from './pelago-provider-handoff-enrichment'

export type PelagoHandoffCheckpointResolver = (args: {
  sessionId: string
  epoch: string
  throughSequence: number
  isDelta: boolean
  truncated: boolean
  messageCount: number
  excerptText: string
  modifiedFiles: readonly string[]
}) => Promise<{ formattedText: string } | null>

let checkpointResolver: PelagoHandoffCheckpointResolver | null = null

export function registerPelagoHandoffCheckpointResolver(
  resolver: PelagoHandoffCheckpointResolver | null
): void {
  checkpointResolver = resolver
}

/** Earlier turns say what the chat ran on then; without this a model repeats them as its own answer. */
function runsOnNote(record: AgentSessionRecord): string {
  const model = record.modelFabric?.modelId ?? record.options?.model
  const program =
    record.provider === 'pelago-direct' ? 'Pelago Direct' : formatAgentTypeLabel(record.provider)
  return `[Pelago: from here on you run on ${program}${model ? `, model ${model}` : ''}. What earlier turns say about your program or model is out of date.]`
}

export async function composeAndUpgradeHandoffResult(
  input: Parameters<typeof composeEnrichedHandoffResult>[0] & { isFolded?: boolean },
  record: AgentSessionRecord | undefined
): Promise<EnrichedHandoffResult | null> {
  const composed = composeEnrichedHandoffResult(input)
  // Overviews with the way to the record need no summary, which would lose that way.
  const result = input.isFolded
    ? composed
    : await upgradeHandoffWithCheckpoint(
        composed,
        record,
        input.items,
        input.isDelta,
        Boolean(input.truncated),
        input.defaultPreamble,
        input.defaultCloser
      )
  if (!result || !record || record.providerHandoff?.mode === 'folded') {
    return result
  }
  const text = `${runsOnNote(record)}\n\n${result.text}`
  return { ...result, text, chars: text.length }
}

export async function upgradeHandoffWithCheckpoint(
  base: EnrichedHandoffResult | null,
  record: AgentSessionRecord | undefined,
  scopedItems: readonly { sequence: number }[],
  isDelta: boolean,
  truncated: boolean,
  defaultPreamble: string,
  defaultCloser: string
): Promise<EnrichedHandoffResult | null> {
  if (!base || isDelta || !checkpointResolver || !record?.sessionId) {
    return base
  }
  const throughSequence = scopedItems.reduce((acc, item) => Math.max(acc, item.sequence), 0)
  // Include content digest alongside clearedAt so rewind/edit/clear never serves a stale cached summary.
  const boundary = record.providerContextBoundary?.clearedAt ?? 'root'
  const digest = createHash('sha256').update(base.text).digest('hex').slice(0, 12)
  const epoch = `${boundary}:${digest}`
  try {
    const ckpt = await checkpointResolver({
      sessionId: record.sessionId,
      epoch,
      throughSequence,
      isDelta,
      truncated,
      messageCount: base.messageCount,
      excerptText: base.text,
      modifiedFiles: base.modifiedFiles
    })
    if (!ckpt || !ckpt.formattedText.trim()) {
      return base
    }
    // Preserve deterministic modified-file anchor (including MEMORY.md / SOUL.md reminder).
    const anchor = formatModifiedFilesAnchor(base.modifiedFiles, false)
    const text = sanitizeHandoffText(
      [defaultPreamble, anchor, ckpt.formattedText, defaultCloser].filter(Boolean).join('\n\n')
    )
    return {
      ...base,
      text,
      mode: 'checkpoint',
      chars: text.length,
      preview: buildHandoffPreviewText(sanitizeHandoffText(ckpt.formattedText))
    }
  } catch {
    return base
  }
}
