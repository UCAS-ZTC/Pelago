// Real-time foolproof capability & trusted-trigger guard banner for `run_pipeline` event routes.
import { AlertTriangle, ShieldAlert, ShieldCheck, Wand2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  analyzePipelineSecurityScope,
  pipelineScopeRequiresTrustedLocalTools
} from '../../../../shared/ztc-bots/pelago-pipeline-security-scope'
import { classifyEventTypesTrust } from '../../../../shared/ztc-events/ztc-event-types'

export function ZtcEventPipelineTrustGuardBanner({
  selectedPipeline,
  rawPipelineId = '',
  pipelinesLoaded = false,
  allPipelines,
  eventTypes,
  allowTrustedTools,
  onEnableTrustedTools,
  onMigrateBareTopics
}: {
  selectedPipeline: PelagoPipelineDefinition | null
  rawPipelineId?: string
  pipelinesLoaded?: boolean
  allPipelines: readonly PelagoPipelineDefinition[]
  eventTypes: readonly string[]
  allowTrustedTools: boolean
  onEnableTrustedTools: () => void
  onMigrateBareTopics?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const trust = classifyEventTypesTrust(eventTypes)

  const renderNoTrustedTriggerNotice = () => (
    <div
      role="status"
      data-pelago-event-trust-warning="no-trusted-trigger"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-2 text-3xs text-foreground"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" aria-hidden />
        <p className="leading-snug">
          {t(
            'ztc.events.editor.trustGuard.noTrustedTrigger',
            'This workflow may use files and commands on this computer, but none of the chosen events can start it. Choose a scheduled task, a code change, a card button or a program on this computer.'
          )}
        </p>
      </div>
      {trust.migratableBareTopics.length > 0 && onMigrateBareTopics ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          data-pelago-event-fix-migrate-topics=""
          onClick={onMigrateBareTopics}
        >
          <Wand2 className="size-3" aria-hidden />
          <span>
            {t('ztc.events.editor.trustGuard.migrateTopicsBtn', 'Use a name for programs on this computer (local.webhook.…)')}
          </span>
        </Button>
      ) : null}
    </div>
  )

  if (!selectedPipeline) {
    const unknownId = pipelinesLoaded && rawPipelineId.trim().length > 0
    if (!unknownId && !(allowTrustedTools && !trust.anyTrusted)) {
      return null
    }
    return (
      <div className="flex flex-col gap-1.5">
        {unknownId ? (
          <div
            role="status"
            data-pelago-event-trust-warning="unknown-pipeline"
            className="flex items-start gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-2 text-3xs text-foreground"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" aria-hidden />
            <p className="leading-snug">
              {t(
                'ztc.events.editor.trustGuard.unknownPipelineId',
                'Workflow "{{id}}" is not on this computer, so Pelago can\'t tell what it needs.',
                { id: rawPipelineId.trim() }
              )}
            </p>
          </div>
        ) : null}
        {allowTrustedTools && !trust.anyTrusted ? renderNoTrustedTriggerNotice() : null}
      </div>
    )
  }

  const scope = analyzePipelineSecurityScope(
    allPipelines,
    selectedPipeline.rootNode,
    selectedPipeline.pipelineId
  )
  const needsTrusted = pipelineScopeRequiresTrustedLocalTools(scope)
  if (!needsTrusted) {
    return allowTrustedTools && !trust.anyTrusted ? renderNoTrustedTriggerNotice() : null
  }

  const capLabels: string[] = []
  if (scope.hasToolCapableAgentStep) {
    capLabels.push(t('ztc.events.editor.trustGuard.capTools', 'steps where an employee uses files or commands'))
  }
  if (scope.hasShell) {
    capLabels.push(t('ztc.events.editor.trustGuard.capShell', 'a check that runs a command'))
  }
  if (scope.hasFileExtraction) {
    capLabels.push(t('ztc.events.editor.trustGuard.capFiles', 'a step that reads documents on this computer'))
  }
  if (scope.hasRemote) {
    capLabels.push(t('ztc.events.editor.trustGuard.capRemote', 'a step done by another team'))
  }
  if (scope.unresolvedChildIds.length > 0) {
    capLabels.push(
      t('ztc.events.editor.trustGuard.capUnresolvedChild', 'a workflow inside it that can\'t be found ({{ids}})', {
        ids: scope.unresolvedChildIds.join(', ')
      })
    )
  }
  const capabilitiesText = capLabels.join(' / ')

  const showMissingOptIn = !allowTrustedTools && trust.anyTrusted
  const showUntrustedTriggers = trust.untrustedPatterns.length > 0
  if (!showMissingOptIn && !showUntrustedTriggers) {
    return null
  }

  return (
    <div className="flex flex-col gap-1.5">
      {showMissingOptIn ? (
        <div
          role="alert"
          data-pelago-event-trust-warning="missing-opt-in"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-2 text-3xs text-foreground"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" aria-hidden />
            <p className="leading-snug">
              {t(
                'ztc.events.editor.trustGuard.missingOptIn',
                'This workflow has {{capabilities}}. The rule can\'t start it without your permission.',
                { capabilities: capabilitiesText }
              )}
            </p>
          </div>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            data-pelago-event-fix-enable-trusted=""
            onClick={onEnableTrustedTools}
          >
            <ShieldCheck className="size-3" aria-hidden />
            <span>
              {t('ztc.events.editor.trustGuard.enableNowBtn', 'Allow it')}
            </span>
          </Button>
        </div>
      ) : null}

      {showUntrustedTriggers ? (
        <div
          role="alert"
          data-pelago-event-trust-warning="untrusted-triggers"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-2 text-3xs text-foreground"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" aria-hidden />
            <p className="leading-snug">
              {t(
                'ztc.events.editor.trustGuard.untrustedTriggers',
                '{{triggers}} can\'t start a workflow that has {{capabilities}}. The name of an event from a program on this computer must begin with local.webhook.',
                {
                  triggers: trust.untrustedPatterns.join(', '),
                  capabilities: capabilitiesText
                }
              )}
            </p>
          </div>
          {trust.migratableBareTopics.length > 0 && onMigrateBareTopics ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-pelago-event-fix-migrate-topics=""
              onClick={onMigrateBareTopics}
            >
              <Wand2 className="size-3" aria-hidden />
              <span>
                {t(
                  'ztc.events.editor.trustGuard.migrateTopicsBtn',
                  'Use a name for programs on this computer (local.webhook.…)'
                )}
              </span>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
