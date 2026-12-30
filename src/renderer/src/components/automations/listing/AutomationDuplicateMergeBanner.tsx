// Detects duplicate tasks with different times in the automations list, collapsing multiple
// mergeable groups into one summary row and clearly explaining every incompatibility reason.
import React, { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Layers, RotateCcw, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import {
  findDuplicateAutomationGroups,
  type AutomationDuplicateGroup,
  type AutomationMergeConflictReason
} from '../../../../../shared/automations/automation-duplicates'
import { describePostMergeEdits } from '../../../../../shared/automations/automation-merge-undo'
import { formatUiAutomationSchedule } from '../details/automation-schedule-label'
import type { AutomationHostTarget } from '../hosts/automation-host-client'
import {
  mergeAutomationsForTarget,
  undoMergeAutomationsForTarget
} from '../hosts/automation-trial-merge-client'
import { AutomationMergeDialog } from './AutomationMergeDialog'
import { AutomationUndoMergeDialog } from './AutomationUndoMergeDialog'

function incompatibilityReasonLabel(
  reason: AutomationMergeConflictReason,
  t: Translate
): string {
  switch (reason) {
    case 'cost_limits_differ':
      return t('automations.duplicates.reason.cost_limits_differ', 'Cost or time limits differ')
    case 'results_to_differ':
      return t(
        'automations.duplicates.reason.results_to_differ',
        'Results are sent to different places'
      )
    case 'enabled_differ':
      return t(
        'automations.duplicates.reason.enabled_differ',
        'Some are active and some are paused'
      )
    case 'timezone_differ':
      return t('automations.duplicates.reason.timezone_differ', 'Timezones differ')
    case 'chat_target_differ':
      return t('automations.duplicates.reason.chat_target_differ', 'They run in different chats')
    case 'agent_or_model_differ':
      return t(
        'automations.duplicates.reason.agent_or_model_differ',
        'AI tool or model settings differ'
      )
    case 'project_or_workspace_differ':
      return t(
        'automations.duplicates.reason.project_or_workspace_differ',
        'Project or workspace differs'
      )
    case 'precheck_differ':
      return t('automations.duplicates.reason.precheck_differ', 'Pre-run checks differ')
    case 'grace_differ':
      return t('automations.duplicates.reason.grace_differ', 'Missed-run grace windows differ')
    case 'too_many_times':
      return t(
        'automations.duplicates.reason.too_many_times',
        'Combined schedule would exceed 24 times'
      )
    case 'pending_trial':
      return t(
        'automations.duplicates.reason.pending_trial',
        'One of the tasks has an unfinished trial'
      )
  }
}

type UndoBannerState = {
  mergeId: string
  automationId: string
  mergedCount: number
  preservedRunCount: number
  target: AutomationHostTarget
}

export function AutomationDuplicateMergeBanner({
  automations,
  hostTargetForAutomation,
  onMergedOrUndone
}: {
  automations: readonly Automation[]
  hostTargetForAutomation?: (automation: Automation) => AutomationHostTarget
  onMergedOrUndone?: () => void | Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [confirmGroup, setConfirmGroup] = useState<AutomationDuplicateGroup | null>(null)
  const [multiExpanded, setMultiExpanded] = useState(false)
  const [isMerging, setIsMerging] = useState(false)
  const [isUndoing, setIsUndoing] = useState(false)
  const [undoState, setUndoState] = useState<UndoBannerState | null>(null)
  const [undoConfirmOpen, setUndoConfirmOpen] = useState(false)

  const groups = useMemo(() => findDuplicateAutomationGroups(automations), [automations])
  const mergeableGroups = useMemo(
    () => groups.filter((group) => group.canMerge && group.combinedRrule),
    [groups]
  )
  const incompatibleGroups = useMemo(
    () => groups.filter((group) => !group.canMerge || !group.combinedRrule),
    [groups]
  )
  const undoTargetAutomation = useMemo(
    () => (undoState ? automations.find((a) => a.id === undoState.automationId) ?? null : null),
    [automations, undoState]
  )
  const postMergeEdits = useMemo(
    () => (undoTargetAutomation ? describePostMergeEdits(undoTargetAutomation) : []),
    [undoTargetAutomation]
  )

  const handleConfirmMerge = async (group: AutomationDuplicateGroup): Promise<void> => {
    if (!group.canMerge || !group.combinedRrule || group.automations.length < 2) {
      return
    }
    const [primary, ...duplicates] = group.automations
    if (!primary || duplicates.length === 0) {
      return
    }
    const target = hostTargetForAutomation?.(primary) ?? { kind: 'local' }
    setIsMerging(true)
    try {
      const result = await mergeAutomationsForTarget(target, {
        primaryId: primary.id,
        duplicateIds: duplicates.map((entry) => entry.id),
        combinedRrule: group.combinedRrule
      })
      setConfirmGroup(null)
      setUndoState({
        mergeId: result.mergeId,
        automationId: primary.id,
        mergedCount: result.mergedCount,
        preservedRunCount: result.preservedRunCount,
        target
      })
      toast.success(
        t(
          'automations.duplicates.mergedSuccess',
          'Merged {{count}} tasks into one. {{runs}} past runs kept.',
          { count: result.mergedCount, runs: result.preservedRunCount }
        )
      )
      await onMergedOrUndone?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setIsMerging(false)
    }
  }

  const executeUndo = async (confirmDiscardEdits: boolean): Promise<void> => {
    if (!undoState) {
      return
    }
    setIsUndoing(true)
    try {
      await undoMergeAutomationsForTarget(
        undoState.target,
        confirmDiscardEdits
          ? { mergeId: undoState.mergeId, confirmDiscardEdits: true }
          : undoState.mergeId
      )
      setUndoConfirmOpen(false)
      setUndoState(null)
      toast.success(
        t(
          'automations.duplicates.undoneSuccess',
          'Merge undone. All original tasks and run histories are back.'
        )
      )
      await onMergedOrUndone?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setIsUndoing(false)
    }
  }

  const handleUndoClick = (): void => {
    if (postMergeEdits.length > 0) {
      setUndoConfirmOpen(true)
      return
    }
    void executeUndo(false)
  }

  if (groups.length === 0 && !undoState) {
    return null
  }

  const renderMergeableCard = (group: AutomationDuplicateGroup): React.JSX.Element => (
    <div
      key={group.key}
      data-testid="automation-mergeable-duplicate-banner"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs"
    >
      <div className="flex min-w-0 items-start gap-2">
        <Layers className="mt-0.5 size-3.5 shrink-0 text-primary" />
        <div className="min-w-0">
          <div className="font-medium text-foreground">
            {t(
              'automations.duplicates.mergeBannerTitle',
              '{{count}} tasks do the same job at different times',
              { count: group.automations.length }
            )}
          </div>
          <div className="text-muted-foreground">
            {t(
              'automations.duplicates.mergeBannerBody',
              'Combine them into one task: {{schedule}}',
              {
                schedule: formatUiAutomationSchedule(group.combinedRrule!, t, intlLocale)
              }
            )}
          </div>
        </div>
      </div>
      <Button
        type="button"
        variant="secondary"
        size="xs"
        data-testid="automation-merge-open-dialog"
        onClick={() => setConfirmGroup(group)}
      >
        {t('automations.duplicates.mergeButton', 'Merge into one')}
      </Button>
    </div>
  )

  return (
    <div className="mb-2 flex flex-col gap-2" data-testid="automation-duplicate-merge-section">
      {undoState ? (
        <div
          data-testid="automation-merge-undo-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/40 px-3 py-2 text-xs text-foreground"
        >
          <span>
            {t(
              'automations.duplicates.mergedSuccess',
              'Merged {{count}} tasks into one. {{runs}} past runs kept.',
              { count: undoState.mergedCount, runs: undoState.preservedRunCount }
            )}
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="automation-merge-undo-button"
            disabled={isUndoing}
            onClick={handleUndoClick}
          >
            <RotateCcw className="size-3" />
            {t('automations.duplicates.undoMerge', 'Undo')}
          </Button>
        </div>
      ) : null}

      {mergeableGroups.length > 1 ? (
        <div className="flex flex-col gap-2">
          <div
            data-testid="automation-merge-multi-summary"
            className="flex items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs"
          >
            <div className="flex min-w-0 items-center gap-2 font-medium text-foreground">
              <Layers className="size-3.5 shrink-0 text-primary" />
              <span className="truncate">
                {t(
                  'automations.duplicates.multiGroupSummary',
                  '{{count}} groups of tasks can be merged',
                  { count: mergeableGroups.length }
                )}
              </span>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              data-testid="automation-merge-multi-toggle"
              aria-expanded={multiExpanded}
              onClick={() => setMultiExpanded((open) => !open)}
            >
              {multiExpanded ? (
                <>
                  <ChevronDown className="size-3" />
                  {t('automations.duplicates.hideGroups', 'Hide')}
                </>
              ) : (
                <>
                  <ChevronRight className="size-3" />
                  {t('automations.duplicates.viewGroups', 'View')}
                </>
              )}
            </Button>
          </div>
          {multiExpanded ? mergeableGroups.map(renderMergeableCard) : null}
        </div>
      ) : (
        mergeableGroups.map(renderMergeableCard)
      )}

      {incompatibleGroups.map((group) => (
        <div
          key={group.key}
          data-testid="automation-incompatible-duplicate-notice"
          className="flex items-start gap-2 rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-xs text-muted-foreground"
        >
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" />
          <div className="min-w-0">
            <div className="font-medium text-foreground">
              {t(
                'automations.duplicates.cannotMergeTitle',
                '{{count}} similar tasks cannot be merged automatically',
                { count: group.automations.length }
              )}
            </div>
            <div className="mt-0.5">
              {group.conflictReasons
                .map((reason) => incompatibilityReasonLabel(reason, t))
                .join(' · ')}
            </div>
          </div>
        </div>
      ))}

      <AutomationMergeDialog
        group={confirmGroup}
        isMerging={isMerging}
        onOpenChange={(open) => {
          if (!open && !isMerging) {
            setConfirmGroup(null)
          }
        }}
        onConfirm={(group) => void handleConfirmMerge(group)}
      />

      <AutomationUndoMergeDialog
        open={undoConfirmOpen}
        editedFields={postMergeEdits}
        isUndoing={isUndoing}
        onOpenChange={(open) => {
          if (!open && !isUndoing) {
            setUndoConfirmOpen(false)
          }
        }}
        onConfirm={() => void executeUndo(true)}
      />
    </div>
  )
}
