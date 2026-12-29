// Workspace-sandboxed command template, CWD, and timeout fields for `run_command` event routes.
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcEventRouteAction } from '../../../../shared/ztc-events/ztc-event-types'
import { PelagoPipelineWorkspaceSelect } from '../pelago-pipelines/PelagoPipelineRunInputDialog'
import {
  SHARED_EXPORTS_WORKTREE_VALUE,
  usePelagoPipelineWorkspaceOptions
} from '../pelago-pipelines/use-pelago-pipeline-actions'

const MIN_COMMAND_TIMEOUT_MS = 500
const MAX_COMMAND_TIMEOUT_MS = 120_000

export function ZtcEventRunCommandActionFields({
  action,
  onChange
}: {
  action: Extract<ZtcEventRouteAction, { kind: 'run_command' }>
  onChange: (next: ZtcEventRouteAction) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [timeoutDraft, setTimeoutDraft] = useState<string | null>(null)
  const hostId = useSelectedPelagoHostId()
  const { options: workspaceOptions } = usePelagoPipelineWorkspaceOptions(hostId)
  const cmdPlaceholder = t('ztc.events.editor.route.commandPlaceholder', 'Command to run, such as npm test')
  const cwdPlaceholder = t(
    'ztc.events.editor.route.cwdPlaceholder',
    'Folder in the project (optional)'
  )
  const timeoutPlaceholder = t('ztc.events.editor.route.timeoutPlaceholder', 'Longest run in ms (30000)')
  const nextPlaceholder = t(
    'ztc.events.editor.route.followUpEventPlaceholder',
    'Event to send when it has finished (optional)'
  )

  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        <Input
          density="compact"
          aria-label={cmdPlaceholder}
          value={action.command}
          onChange={(e) => onChange({ ...action, command: e.target.value })}
          placeholder={cmdPlaceholder}
        />
        <Input
          density="compact"
          aria-label={nextPlaceholder}
          value={action.emitResultEventType ?? ''}
          onChange={(e) =>
            onChange({ ...action, emitResultEventType: e.target.value.trim() || undefined })
          }
          placeholder={nextPlaceholder}
        />
      </div>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
        <div className="min-w-0">
          <PelagoPipelineWorkspaceSelect
            value={action.worktreeId ?? SHARED_EXPORTS_WORKTREE_VALUE}
            options={workspaceOptions}
            defaultOptionLabel={t(
              'ztc.events.editor.route.commandWorkspaceDefault',
              'The first project you added'
            )}
            onChange={(val) =>
              onChange({
                ...action,
                worktreeId: val === SHARED_EXPORTS_WORKTREE_VALUE ? undefined : val
              })
            }
          />
        </div>
        <Input
          density="compact"
          className="min-w-0"
          aria-label={cwdPlaceholder}
          value={action.cwd ?? ''}
          onChange={(e) => onChange({ ...action, cwd: e.target.value || undefined })}
          placeholder={cwdPlaceholder}
        />
        <Input
          density="compact"
          className="min-w-0"
          type="number"
          min={MIN_COMMAND_TIMEOUT_MS}
          max={MAX_COMMAND_TIMEOUT_MS}
          step={1000}
          aria-label={timeoutPlaceholder}
          value={timeoutDraft ?? action.timeoutMs ?? ''}
          onChange={(e) => {
            const raw = e.target.value
            setTimeoutDraft(raw)
            const trimmed = raw.trim()
            if (!trimmed) {
              onChange({ ...action, timeoutMs: undefined })
              return
            }
            const parsed = Math.round(Number(trimmed))
            if (
              Number.isFinite(parsed) &&
              parsed >= MIN_COMMAND_TIMEOUT_MS &&
              parsed <= MAX_COMMAND_TIMEOUT_MS
            ) {
              onChange({ ...action, timeoutMs: parsed })
            }
          }}
          onBlur={() => {
            if (timeoutDraft === null) {
              return
            }
            const trimmed = timeoutDraft.trim()
            const parsed = trimmed ? Math.round(Number(trimmed)) : Number.NaN
            const clamped = Number.isFinite(parsed)
              ? Math.max(MIN_COMMAND_TIMEOUT_MS, Math.min(MAX_COMMAND_TIMEOUT_MS, parsed))
              : undefined
            setTimeoutDraft(null)
            if (clamped !== action.timeoutMs) {
              onChange({ ...action, timeoutMs: clamped })
            }
          }}
          placeholder={timeoutPlaceholder}
        />
      </div>
    </div>
  )
}
