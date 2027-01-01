// What came out of a delegated task: the report, its files, what went wrong and, when expanded, the full record.
import CommentMarkdown from '@/components/comment-markdown/CommentMarkdown'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { botChatPreviewText } from '../../../../shared/bots/bot-chat-preview-text'
import {
  MAIN_AGENT_ROUTING_SOURCE,
  type PelagoDelegationRecord
} from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { claimsMarkOfResult } from '../../../../shared/ztc-bots/pelago-claims-mark'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { isBotAgent } from '../../../../shared/bot-types'
import { botAgentLabel } from '../bots/bot-presentation'
import { PelagoClaimsMarkNote } from './PelagoClaimsMarkNote'
import { PelagoOpenPartsNote } from './PelagoOpenPartsNote'
import { PelagoCorrectedReportMark } from './PelagoCorrectedReportMark'
import { PelagoDelegationDeliverablesStrip } from './PelagoDelegationDeliverablesStrip'
import { formatLocalizedDelegationNote } from './pelago-delegation-localized-messages'
import { plainFailureReason } from './pelago-failure-reason'
import { PelagoOriginalMessage } from './PelagoOriginalMessage'

export function PelagoDelegationReport({
  item,
  expanded,
  roomy = false,
  canOpenLocalFile = false,
  onInspectArtifact,
  onCodeAccepted
}: {
  item: PelagoDelegationRecord
  expanded: boolean
  /** Larger report text, for a dialog that has the room. */
  roomy?: boolean
  canOpenLocalFile?: boolean
  onInspectArtifact?: (evidence: ZtcEvidenceRef) => void
  onCodeAccepted?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const summary = formatLocalizedDelegationNote(t, item.summary)
  // An employee's own words stand in an escalated task; only a failed one was ended by a program.
  const failure = !item.lastError
    ? null
    : item.status === 'failed'
      ? plainFailureReason(t, item.lastError)
      : { text: formatLocalizedDelegationNote(t, item.lastError), original: null }
  const routing = item.routing
  const routingTierLabel = (tier: 'economy' | 'balanced' | 'frontier'): string =>
    tier === 'economy'
      ? t('ztc.modelRegistry.tier.economy', 'Economy')
      : tier === 'frontier'
        ? t('ztc.modelRegistry.tier.frontier', 'Frontier')
        : t('ztc.modelRegistry.tier.balanced', 'Balanced')
  const modelText = (used: NonNullable<PelagoDelegationRecord['routing']>): string => {
    const program = isBotAgent(used.agent) ? botAgentLabel(used.agent) : used.agent
    if (used.routingSource === MAIN_AGENT_ROUTING_SOURCE || !used.tier) {
      return used.model ? `${program} \u00b7 ${used.model}` : program
    }
    const tier = used.escalatedFromTier
      ? t('pelago.org.delegation.modelTierUpgraded', 'upgraded from {{from}} to {{to}}', {
          from: routingTierLabel(used.escalatedFromTier),
          to: routingTierLabel(used.tier)
        })
      : routingTierLabel(used.tier)
    return used.model
      ? t('pelago.org.delegation.modelWithTier', '{{model}} ({{tier}})', { model: used.model, tier })
      : tier
  }

  return (
    <>
      <PelagoCorrectedReportMark item={item} expanded={expanded} canOpenLocalFile={canOpenLocalFile} />
      <PelagoClaimsMarkNote
        mark={item.status === 'submitted' || item.status === 'accepted' ? claimsMarkOfResult(item.resultJson) : null}
      />
      <PelagoOpenPartsNote item={item} />
      {summary && expanded ? (
        <CommentMarkdown
          content={summary}
          className={cn('min-w-0 break-words text-foreground/90', roomy ? 'text-sm' : 'text-xs')}
        />
      ) : summary ? (
        <p className="line-clamp-2 min-w-0 break-words text-xs text-foreground/90">
          {botChatPreviewText(summary) || summary}
        </p>
      ) : null}

      <PelagoDelegationDeliverablesStrip
        resultJson={item.resultJson}
        assigneeBotId={item.assigneeBotId}
        taskTitle={item.title}
        delegationStatus={item.status}
        expanded={expanded}
        canOpenLocalFile={canOpenLocalFile}
        onInspectArtifact={onInspectArtifact}
        onCodeAccepted={onCodeAccepted}
      />

      {item.lastError ? (
        <p
          className={
            expanded
              ? 'min-w-0 break-words text-xs whitespace-pre-wrap text-destructive'
              : 'line-clamp-2 min-w-0 break-words text-xs text-destructive'
          }
        >
          {failure?.text}
        </p>
      ) : null}

      {expanded ? <PelagoOriginalMessage text={failure?.original ?? null} /> : null}

      {expanded ? (
        <div className="mt-1 flex min-w-0 flex-col gap-1.5 border-t border-border/60 pt-2 text-2xs">
          <div className="min-w-0 break-words">
            <span className="font-medium text-muted-foreground">
              {t('ztc.org.delegation.bodyLabel', 'Directive: ')}
            </span>
            <span className="whitespace-pre-wrap text-foreground">{item.body}</span>
          </div>
          {item.acceptanceCriteria ? (
            <div className="min-w-0 break-words">
              <span className="font-medium text-muted-foreground">
                {t('ztc.org.delegation.criteriaLabel', 'Criteria: ')}
              </span>
              <span className="text-foreground">{item.acceptanceCriteria}</span>
            </div>
          ) : null}
          {item.feedback ? (
            <div className="min-w-0 break-words">
              <span className="font-medium text-muted-foreground">
                {t('ztc.org.delegation.feedbackLabel', 'Feedback: ')}
              </span>
              <span className="text-foreground">
                {formatLocalizedDelegationNote(t, item.feedback)}
              </span>
            </div>
          ) : null}
          {routing ? (
            <div className="min-w-0 break-words" title={routing.routingReason || undefined}>
              <span className="font-medium text-muted-foreground">
                {routing.routingSource === MAIN_AGENT_ROUTING_SOURCE
                  ? t('pelago.org.delegation.mainModelLabel', 'Main model: ')
                  : t('pelago.org.delegation.modelUsedLabel', 'Model used: ')}
              </span>
              <span className="text-foreground">{modelText(routing)}</span>
            </div>
          ) : null}
          <details className="min-w-0 text-muted-foreground">
            <summary className="cursor-pointer select-none">
              {t('ztc.org.proposals.rawRecord', 'Raw record (for troubleshooting)')}
            </summary>
            <div className="mt-1 flex min-w-0 flex-col gap-1 font-mono text-3xs">
              <span className="break-all select-text">
                {[item.delegationId, item.batchId].filter(Boolean).join(' \u00b7 ')}
              </span>
              {item.resultJson ? (
                <pre className="scrollbar-sleek max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-md bg-background/80 p-2 text-foreground">
                  {item.resultJson}
                </pre>
              ) : null}
            </div>
          </details>
        </div>
      ) : null}
    </>
  )
}
