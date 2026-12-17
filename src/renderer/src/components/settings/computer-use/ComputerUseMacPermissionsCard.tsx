import type { ReactNode } from 'react'
import { Accessibility, Camera, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react'
import type {
  ComputerUsePermissionId,
  ComputerUsePermissionState,
  ComputerUsePermissionStatus
} from '../../../../../shared/computer/computer-use-permissions-types'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { SettingsGroup } from '../section-layout/SettingsGroup'

type PermissionDefinition = {
  id: ComputerUsePermissionId
  labelKey: string
  labelDefault: string
  descriptionKey: string
  descriptionDefault: string
  icon: ReactNode
}

export const COMPUTER_USE_PERMISSIONS: PermissionDefinition[] = [
  {
    id: 'accessibility',
    labelKey: 'auto.components.settings.ComputerUsePane.6b5a2cd3a5',
    labelDefault: 'Accessibility',
    descriptionKey: 'auto.components.settings.ComputerUsePane.4d03dec2d0',
    descriptionDefault: 'Read app interface trees and perform requested actions.',
    icon: <Accessibility className="size-4" />
  },
  {
    id: 'screenshots',
    labelKey: 'auto.components.settings.ComputerUsePane.07bbe4c4cb',
    labelDefault: 'Screenshots',
    descriptionKey: 'auto.components.settings.ComputerUsePane.0c9a33f468',
    descriptionDefault: 'Capture app windows so agents can inspect visual state.',
    icon: <Camera className="size-4" />
  }
]

function statusLabel(
  status: ComputerUsePermissionStatus | undefined,
  t: Translate = translate
): string {
  switch (status) {
    case 'granted':
      return t('auto.components.settings.ComputerUsePane.statusGranted', 'Granted')
    case 'unsupported':
      return t('auto.components.settings.ComputerUsePane.statusUnsupported', 'macOS only')
    case 'not-granted':
    case undefined:
      return t('auto.components.settings.ComputerUsePane.statusNotEnabled', 'Not enabled')
  }
}

function statusClass(status: ComputerUsePermissionStatus | undefined): string {
  if (status === 'granted') {
    return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
  }
  return 'border-border bg-muted text-muted-foreground'
}

export function ComputerUseMacPermissionsCard(props: {
  states: readonly ComputerUsePermissionState[]
  loading: boolean
  pendingId: ComputerUsePermissionId | null
  resetting: boolean
  helperUnavailableReason: string | null
  onRefresh: () => void
  onOpenPermission: (id: ComputerUsePermissionId) => void
  onResetAccess: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const stateById = new Map(props.states.map((s) => [s.id, s.status] as const))
  const grantedCount = COMPUTER_USE_PERMISSIONS.filter(
    (permission) => stateById.get(permission.id) === 'granted'
  ).length
  const allGranted = grantedCount === COMPUTER_USE_PERMISSIONS.length
  const checking = props.loading && props.states.length === 0
  const setupUnavailable = props.helperUnavailableReason !== null
  const resetAccessDisabled =
    props.resetting ||
    props.loading ||
    props.states.length === 0 ||
    props.pendingId !== null ||
    setupUnavailable
  const missingCount = COMPUTER_USE_PERMISSIONS.length - grantedCount

  const summaryTitle = checking
    ? t(
        'auto.components.settings.computerUseSummary.checkingTitle',
        'Checking Computer Use access.'
      )
    : setupUnavailable
      ? t(
          'auto.components.settings.computerUseSummary.unavailableTitle',
          'Computer Use is unavailable.'
        )
      : allGranted
        ? t('auto.components.settings.computerUseSummary.readyTitle', 'Computer Use is ready.')
        : t(
            'auto.components.settings.computerUseSummary.permissionsTitle',
            'Finish setup to use local apps.'
          )

  const summaryDescription = checking
    ? t(
        'auto.components.settings.computerUseSummary.checkingDescription',
        'Pelago is checking macOS privacy permissions for the Computer Use helper.'
      )
    : setupUnavailable
      ? t(
          'auto.components.settings.computerUseSummary.unavailableDescription',
          'Computer Use permissions are unavailable because {{value0}}.',
          { value0: props.helperUnavailableReason }
        )
      : allGranted
        ? t(
            'auto.components.settings.computerUseSummary.readyDescription',
            'Agents can inspect and operate app windows when you ask.'
          )
        : t(
            'auto.components.settings.computerUseSummary.permissionsRequired',
            '{{value0}} permissions required before agents can operate app windows.',
            {
              value0: missingCount,
              count: missingCount,
              defaultValue_one:
                '{{value0}} permission required before agents can operate app windows.'
            }
          )

  return (
    <SettingsGroup>
      <div className="flex flex-wrap items-start justify-between gap-4 py-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-medium">
            <ShieldCheck className="size-4" />
            {summaryTitle}
            {allGranted ? (
              <Badge
                variant="outline"
                className="border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
              >
                {t('auto.components.settings.ComputerUsePane.0c29da5805', 'Ready')}
              </Badge>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">{summaryDescription}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 gap-1.5"
          disabled={props.resetting}
          onClick={props.onRefresh}
        >
          <RefreshCw className={`size-3.5 ${props.loading ? 'animate-spin' : ''}`} />
          {t('auto.components.settings.ComputerUsePane.d95d1cfab8', 'Refresh')}
        </Button>
      </div>

      {COMPUTER_USE_PERMISSIONS.map((permission) => {
        const status = stateById.get(permission.id)
        const pending = props.pendingId === permission.id
        return (
          <div
            key={permission.id}
            data-settings-row=""
            className="flex items-center justify-between gap-4 py-3"
          >
            <div className="flex min-w-0 items-start gap-3">
              <div className="mt-0.5 text-muted-foreground">{permission.icon}</div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">
                    {t(permission.labelKey, permission.labelDefault)}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider ${statusClass(
                      status
                    )}`}
                  >
                    {statusLabel(status, t)}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t(permission.descriptionKey, permission.descriptionDefault)}
                </p>
              </div>
            </div>
            <div className="flex w-28 shrink-0 justify-end">
              <Button
                variant="outline"
                size="sm"
                disabled={
                  props.resetting ||
                  pending ||
                  status === 'unsupported' ||
                  props.helperUnavailableReason !== null
                }
                onClick={() => props.onOpenPermission(permission.id)}
                className="gap-1.5"
              >
                <ExternalLink className="size-3.5" />
                {t('auto.components.settings.ComputerUsePane.45f8e22c2e', 'Open')}
              </Button>
            </div>
          </div>
        )
      })}
      <button
        type="button"
        disabled={resetAccessDisabled}
        onClick={props.onResetAccess}
        className="mb-3 ml-auto block w-28 text-right text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
      >
        {props.resetting
          ? t('auto.components.settings.ComputerUsePane.506f2acf7a', 'Resetting access...')
          : t('auto.components.settings.ComputerUsePane.6b17602073', 'Reset access')}
      </button>
    </SettingsGroup>
  )
}
