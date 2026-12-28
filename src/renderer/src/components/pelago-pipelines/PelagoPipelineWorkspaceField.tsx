// Shared workspace selector & auto-detected test command badge for SOP Pipeline deploy & run dialogs.
import { useEffect, useState } from 'react'
import { AlertTriangle, Terminal } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  detectPelagoPipelineTestCommand,
  type PelagoPipelineDetectedTestCommand,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'
import {
  SHARED_EXPORTS_WORKTREE_VALUE,
  type PelagoPipelineWorkspaceOption
} from './use-pelago-pipeline-actions'

export function PelagoPipelineWorkspaceSelect({
  value,
  options,
  onChange,
  defaultOptionLabel,
  required = false,
  disabled
}: {
  value: string
  options: readonly PelagoPipelineWorkspaceOption[]
  onChange: (next: string) => void
  defaultOptionLabel?: string
  required?: boolean
  disabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const hasUnknownValue =
    Boolean(value) &&
    value !== SHARED_EXPORTS_WORKTREE_VALUE &&
    !options.some((opt) => opt.id === value)
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger
        size="sm"
        density="compact"
        className="w-full min-w-0 overflow-hidden *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:overflow-hidden"
        aria-label={
          required
            ? t('pelago.pipelines.runWorkspaceRequiredLabel', 'Project to run in (required)')
            : t('pelago.pipelines.runWorkspaceLabel', 'Project to run in (optional)')
        }
      >
        <SelectValue
          placeholder={t(
            'pelago.pipelines.pickWorkspacePlaceholder',
            'Select a Git repository or local folder...'
          )}
        />
      </SelectTrigger>
      <SelectContent>
        {!required ? (
          <SelectItem value={SHARED_EXPORTS_WORKTREE_VALUE}>
            {defaultOptionLabel ??
              t(
                'pelago.pipelines.runWorkspaceSharedExports',
                'Shared exports folder (_shared/exports/)'
              )}
          </SelectItem>
        ) : null}
        {hasUnknownValue ? <SelectItem value={value}>{value}</SelectItem> : null}
        {options.map((opt) => (
          <SelectItem key={opt.id} value={opt.id}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function PelagoDetectedTestCommandBanner({
  worktreeId,
  target,
  enabled
}: {
  worktreeId: string | null
  target?: PelagoPipelinesRpcTarget
  enabled: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [detectedState, setDetectedState] = useState<{
    worktreeId: string
    result: PelagoPipelineDetectedTestCommand
  } | null>(null)

  useEffect(() => {
    if (!enabled || !worktreeId || worktreeId === SHARED_EXPORTS_WORKTREE_VALUE) {
      return
    }
    let cancelled = false
    void detectPelagoPipelineTestCommand(worktreeId, target)
      .then((res) => {
        if (!cancelled) {
          setDetectedState({ worktreeId, result: res })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDetectedState((prev) => (prev?.worktreeId === worktreeId ? null : prev))
        }
      })
    return () => {
      cancelled = true
    }
  }, [enabled, target, worktreeId])

  const detected =
    enabled && worktreeId && detectedState?.worktreeId === worktreeId ? detectedState.result : null
  if (!detected || worktreeId === SHARED_EXPORTS_WORKTREE_VALUE) {
    return null
  }

  if (detected.command) {
    return (
      <div className="flex items-center gap-1.5 rounded-md border border-border/60 bg-muted/25 px-2.5 py-1.5 text-3xs text-muted-foreground">
        <Terminal className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 truncate">
          {t(
            'pelago.pipelines.detectedTestCmd',
            'Code will be checked with this command ({{stack}}):',
            {
              stack: detected.stack
            }
          )}{' '}
          <code className="font-mono text-foreground">{detected.command}</code>
        </span>
      </div>
    )
  }

  return (
    <div className="flex items-start gap-1.5 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-1.5 text-3xs text-foreground">
      <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
      <span>
        {t(
          'pelago.pipelines.noDetectedTestCmd',
          'No test command was found in this project. Enter one under Test command before running.'
        )}
      </span>
    </div>
  )
}
