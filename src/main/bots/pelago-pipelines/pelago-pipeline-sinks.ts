// 0-Token post-step sinks (Live Cards with Evidence, Shared Brain Provenance, IM Push) with dry-run eval isolation.
import type { PelagoPipelineStepSink } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoVerificationSummary,
  ZtcEvidenceRef
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  ZTC_CARD_STATUSES,
  type ZtcCardStatus
} from '../../../shared/ztc-cards/ztc-card-types'
import {
  readSafeJsonPath,
  renderSafeJsonTemplate
} from '../../../shared/ztc-events/ztc-json-path-evaluator'
import type { ZtcCardsHost } from '../ztc-cards/ztc-cards-host'

export type PipelineSinkDeps = {
  botCards: Pick<ZtcCardsHost, 'upsert' | 'patchPoint'>
  resolveBotId?: (selector: string) => string | null
  appendSharedMemory?: (input: {
    scope: 'shared' | 'department' | 'bot'
    departmentId?: string
    botId?: string
    factText: string
    sourceLabel: string
    artifactId?: string
  }) => Promise<string>
  notifyIm?: (input: {
    channels?: readonly ('feishu' | 'telegram')[]
    title?: string
    message: string
    severity?: 'info' | 'warning' | 'critical'
  }) => Promise<string>
  writeFile?: (input: {
    relativePath: string
    content: string
    mode: 'overwrite' | 'append'
  }) => Promise<string>
  now?: () => number
}

function isDynamicSelector(raw: string): boolean {
  return raw.startsWith('$') || raw.startsWith('dept:')
}

function resolveRequiredBotId(
  selector: string,
  resolveBotId: PipelineSinkDeps['resolveBotId'],
  label: string
): string {
  const resolved = resolveBotId ? resolveBotId(selector) : selector
  if (!resolved || isDynamicSelector(resolved)) {
    throw new Error(`Pipeline sink "${label}" could not resolve target bot selector "${selector}".`)
  }
  return resolved
}

const LEGACY_CARD_STATUS_ALIASES: Readonly<Record<string, ZtcCardStatus>> = {
  alert: 'error',
  critical: 'error',
  high: 'error',
  danger: 'error',
  failed: 'error',
  fail: 'error',
  warning: 'warn',
  attention: 'warn',
  medium: 'warn',
  caution: 'warn',
  success: 'ok',
  healthy: 'ok',
  normal: 'ok',
  passed: 'ok',
  pass: 'ok'
}

function asCardStatus(raw: string | undefined): ZtcCardStatus | undefined {
  if (!raw) {
    return undefined
  }
  const normalized = raw.trim().toLowerCase()
  return (
    ZTC_CARD_STATUSES.find((status) => status === normalized) ??
    LEGACY_CARD_STATUS_ALIASES[normalized]
  )
}

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const num = Number(raw.trim())
    return Number.isFinite(num) ? num : null
  }
  return null
}

function renderSafeSinkPathTemplate(
  template: string,
  evalRoot: Record<string, unknown>,
  now: number
): string {
  // Reject directory separators, drive colons, `..`, or control chars inside interpolated template values.
  return template
    .replace(/\{\{([^}]+)\}\}/g, (_match, expr: string) => {
      const rendered = renderSafeJsonTemplate(`{{${expr}}}`, evalRoot, now).trim()
      if (/[/\\:]|\.\.|[\p{Cc}]/u.test(rendered)) {
        throw new Error(
          `Pipeline write_file sink path placeholder "{{${expr.trim()}}}" produced unsafe path characters.`
        )
      }
      return rendered
    })
    .trim()
}

function buildEvidenceRef(
  artifactIds: readonly string[],
  verification: PelagoVerificationSummary | null,
  attachEvidence: boolean | undefined
): ZtcEvidenceRef | undefined {
  if (attachEvidence === false || artifactIds.length === 0) {
    return undefined
  }
  return {
    artifactId: artifactIds[0],
    ...(verification ? { verdict: verification.verdict } : {})
  }
}

export async function applyPipelineStepSinks(
  deps: PipelineSinkDeps,
  input: {
    sinks: readonly PelagoPipelineStepSink[]
    evalRoot: Record<string, unknown>
    pipelineName: string
    stepArtifactIds: readonly string[]
    stepVerification: PelagoVerificationSummary | null
    dryRunSinks: boolean
    actsForOwner?: boolean
    initiatedByBotId?: string | null
  }
): Promise<string[]> {
  const { sinks, evalRoot, dryRunSinks } = input
  const actsForOwner = input.actsForOwner !== false
  if (sinks.length === 0) {
    return []
  }
  const now = deps.now ? deps.now() : Date.now()
  const summaries: string[] = []

  for (const sink of sinks) {
    if (dryRunSinks) {
      summaries.push(`[dry-run] skipped sink ${sink.kind}`)
      continue
    }
    if (sink.kind === 'upsert_card') {
      const ownerBotId = sink.shared
        ? ZTC_CARD_SHARED_OWNER_ID
        : sink.ownerBotId
          ? resolveRequiredBotId(sink.ownerBotId, deps.resolveBotId, `upsert_card:${sink.cardId}`)
          : ZTC_CARD_SHARED_OWNER_ID
      if (
        !actsForOwner &&
        (ownerBotId === ZTC_CARD_SHARED_OWNER_ID ||
          !input.initiatedByBotId ||
          ownerBotId !== input.initiatedByBotId)
      ) {
        throw new Error('Only owner-authorized pipeline runs can write to Live Cards.')
      }
      const evidence = buildEvidenceRef(
        input.stepArtifactIds,
        input.stepVerification,
        sink.attachEvidence
      )
      const card = await deps.botCards.upsert({
        cardId: sink.cardId,
        ownerBotId,
        title: renderSafeJsonTemplate(sink.titleTemplate, evalRoot, now) || input.pipelineName,
        subtitle: sink.subtitleTemplate
          ? renderSafeJsonTemplate(sink.subtitleTemplate, evalRoot, now)
          : undefined,
        status: asCardStatus(
          sink.statusTemplate
            ? renderSafeJsonTemplate(sink.statusTemplate, evalRoot, now)
            : undefined
        ),
        tags: sink.tags,
        ...(evidence ? { evidence } : {}),
        blocks: [
          {
            type: 'markdown',
            content: renderSafeJsonTemplate(sink.markdownTemplate, evalRoot, now)
          }
        ]
      })
      summaries.push(`Upserted card "${card.cardId}" v${card.version}`)
      continue
    }
    if (sink.kind === 'patch_card') {
      const rawY = readSafeJsonPath(evalRoot, sink.yPath)
      const y = parseFiniteNumber(rawY)
      if (y === null) {
        summaries.push(`Skipped patch_card "${sink.cardId}": yPath "${sink.yPath}" not numeric`)
        continue
      }
      const x =
        renderSafeJsonTemplate(sink.xTemplate, evalRoot, now).trim() || new Date(now).toISOString()
      const ownerBotId = sink.shared
        ? ZTC_CARD_SHARED_OWNER_ID
        : sink.ownerBotId
          ? resolveRequiredBotId(sink.ownerBotId, deps.resolveBotId, `patch_card:${sink.cardId}`)
          : ZTC_CARD_SHARED_OWNER_ID
      if (
        !actsForOwner &&
        (ownerBotId === ZTC_CARD_SHARED_OWNER_ID ||
          !input.initiatedByBotId ||
          ownerBotId !== input.initiatedByBotId)
      ) {
        throw new Error('Only owner-authorized pipeline runs can patch Live Cards.')
      }
      const evidence = buildEvidenceRef(
        input.stepArtifactIds,
        input.stepVerification,
        sink.attachEvidence
      )
      const card = await deps.botCards.patchPoint({
        cardId: sink.cardId,
        ownerBotId,
        blockId: sink.blockId,
        seriesId: sink.seriesId,
        seriesName: sink.seriesName,
        x,
        y,
        status: asCardStatus(
          sink.statusTemplate
            ? renderSafeJsonTemplate(sink.statusTemplate, evalRoot, now)
            : undefined
        ),
        subtitle: sink.subtitleTemplate
          ? renderSafeJsonTemplate(sink.subtitleTemplate, evalRoot, now)
          : undefined,
        ...(evidence ? { drillDown: { title: `${sink.seriesId} @ ${x}`, evidence } } : {}),
        maxPoints: sink.maxPoints
      })
      summaries.push(`Patched card "${card.cardId}" (${sink.seriesId}=${y}) v${card.version}`)
      continue
    }
    if (sink.kind === 'append_memory' && deps.appendSharedMemory) {
      const factText = renderSafeJsonTemplate(sink.factTemplate, evalRoot, now).trim()
      if (!factText) {
        continue
      }
      const artifactId =
        sink.linkArtifact !== false && input.stepArtifactIds.length > 0
          ? input.stepArtifactIds[0]
          : undefined
      const msg = await deps.appendSharedMemory({
        scope: sink.scope,
        departmentId: sink.departmentId,
        botId: sink.botId
          ? resolveRequiredBotId(sink.botId, deps.resolveBotId, 'append_memory')
          : undefined,
        factText,
        sourceLabel: `pipeline:${input.pipelineName}`,
        artifactId
      })
      summaries.push(msg)
      continue
    }
    if (sink.kind === 'notify_im' && deps.notifyIm) {
      const message = renderSafeJsonTemplate(sink.messageTemplate, evalRoot, now).trim()
      if (!message) {
        continue
      }
      const title = sink.titleTemplate
        ? renderSafeJsonTemplate(sink.titleTemplate, evalRoot, now).trim()
        : input.pipelineName
      const res = await deps.notifyIm({
        channels: sink.channels,
        title,
        message,
        severity: sink.severity ?? 'info'
      })
      summaries.push(res)
      continue
    }
    if (sink.kind === 'write_file' && deps.writeFile) {
      const relativePath = renderSafeSinkPathTemplate(sink.pathTemplate, evalRoot, now)
      const content = renderSafeJsonTemplate(sink.contentTemplate, evalRoot, now)
      if (!relativePath || !content.trim()) {
        continue
      }
      const res = await deps.writeFile({
        relativePath,
        content,
        mode: sink.mode ?? 'overwrite'
      })
      summaries.push(res)
    }
  }
  return summaries
}
