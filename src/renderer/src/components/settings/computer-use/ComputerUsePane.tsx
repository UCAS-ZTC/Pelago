import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  ComputerUsePermissionId,
  ComputerUsePermissionState
} from '../../../../../shared/computer/computer-use-permissions-types'
import { ORCA_CLOUD_TEAM_POLICY_FLAGS } from '../../../../../shared/orca-profiles/orca-cloud-team-policy'
import { useAppStore } from '@/store/index'
import { useOrcaTeamFeatureBlocked } from '@/lib/orca-team-policy'
import { ComputerUseLocalControlCard } from './ComputerUseLocalControlCard'
import { ComputerUseMacPermissionsCard } from './ComputerUseMacPermissionsCard'
import { ComputerUseSkillSetupPanel } from './ComputerUseSkillSetupPanel'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { COMPUTER_USE_SETTINGS_TARGET_ID } from './computer-use-search'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'

export function ComputerUsePane(): React.JSX.Element {
  const t = useTranslate()
  const blocked = useOrcaTeamFeatureBlocked(ORCA_CLOUD_TEAM_POLICY_FLAGS.computerUse)
  if (blocked) {
    return (
      <SettingsGroup id={COMPUTER_USE_SETTINGS_TARGET_ID}>
        <SettingsRow
          label={t('settings.computerUse.teamDisabled', 'Computer Use is turned off by your team.')}
          control={null}
        />
      </SettingsGroup>
    )
  }
  return <ComputerUseSetup />
}

function detectInitialPlatform(): NodeJS.Platform | null {
  const fromPreload =
    typeof window !== 'undefined'
      ? (window as { api?: { platform?: { get?: () => { platform?: NodeJS.Platform } } } }).api
          ?.platform?.get?.()?.platform
      : undefined
  if (fromPreload) {
    return fromPreload
  }
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent.toLowerCase()
    if (ua.includes('mac')) {
      return 'darwin'
    }
    if (ua.includes('win')) {
      return 'win32'
    }
    if (ua.includes('linux')) {
      return 'linux'
    }
  }
  return null
}

function ComputerUseSetup(): React.JSX.Element {
  const t = useTranslate()
  const [platform, setPlatform] = useState<NodeJS.Platform | null>(() => detectInitialPlatform())
  const [states, setStates] = useState<ComputerUsePermissionState[]>([])
  const [loading, setLoading] = useState(true)
  const [pendingId, setPendingId] = useState<ComputerUsePermissionId | null>(null)
  const [resetting, setResetting] = useState(false)
  // Permission resets invalidate older status probes.
  const resettingRef = useRef(false)
  const permissionOperationSequence = useRef(0)
  const mountedRef = useRef(true)
  const [helperUnavailableReason, setHelperUnavailableReason] = useState<string | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      permissionOperationSequence.current += 1
    }
  }, [])

  const refresh = useCallback(async (): Promise<void> => {
    if (resettingRef.current) {
      return
    }

    const operationId = ++permissionOperationSequence.current
    setLoading(true)
    try {
      const result = await window.api.computerUsePermissions.getStatus()
      if (operationId !== permissionOperationSequence.current || !mountedRef.current) {
        return
      }
      setPlatform(result.platform)
      setStates(result.permissions)
      setHelperUnavailableReason(result.helperUnavailableReason)
    } catch (error) {
      if (operationId !== permissionOperationSequence.current || !mountedRef.current) {
        return
      }
      toast.error(
        error instanceof Error
          ? error.message
          : translate(
              'auto.components.settings.ComputerUsePane.2168fa5ab0',
              'Could not load Computer Use permissions'
            )
      )
    } finally {
      if (operationId === permissionOperationSequence.current && mountedRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Refresh after returning from System Settings instead of polling an idle pane.
  useEffect(() => {
    const onFocus = (): void => {
      void refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  const openPermission = async (id: ComputerUsePermissionId): Promise<void> => {
    useAppStore.getState().recordFeatureInteraction('computer-use-setup')
    setPendingId(id)
    try {
      const result = await window.api.computerUsePermissions.openSetup({ id })
      if (!mountedRef.current) {
        return
      }
      if (result.launchQueued) {
        toast.message(
          t(
            'auto.components.settings.ComputerUsePane.794807aa21',
            'Queued macOS Privacy & Security; a newer request or a reset may replace it'
          )
        )
      } else if (result.launchedHelper) {
        toast.message(
          t(
            'auto.components.settings.ComputerUsePane.697005758f',
            'Opened macOS Privacy & Security'
          )
        )
      } else {
        toast.message(
          result.platform === 'darwin'
            ? t(
                'auto.components.settings.ComputerUsePane.740766c291',
                'Computer Use setup is already complete'
              )
            : t(
                'auto.components.settings.ComputerUsePane.7801ac08ec',
                'Computer Use permissions are only required on macOS'
              )
        )
      }
    } catch (error) {
      if (mountedRef.current) {
        toast.error(
          error instanceof Error
            ? error.message
            : t(
                'auto.components.settings.ComputerUsePane.5c45349665',
                'Could not open Computer Use permissions'
              )
        )
      }
    } finally {
      if (mountedRef.current) {
        setPendingId(null)
      }
    }
  }

  const resetAccess = async (): Promise<void> => {
    if (resettingRef.current) {
      return
    }

    resettingRef.current = true
    const operationId = ++permissionOperationSequence.current
    setResetting(true)
    try {
      const result = await window.api.computerUsePermissions.reset()
      if (operationId !== permissionOperationSequence.current || !mountedRef.current) {
        return
      }
      setPlatform(result.platform)
      setStates(result.permissions)
      setHelperUnavailableReason(result.helperUnavailableReason)
      toast.message(
        t('auto.components.settings.ComputerUsePane.f189f448a3', 'Reset Computer Use access')
      )
    } catch (error) {
      if (operationId !== permissionOperationSequence.current || !mountedRef.current) {
        return
      }
      toast.error(
        error instanceof Error
          ? error.message
          : t(
              'auto.components.settings.ComputerUsePane.3383ea1aab',
              'Could not reset Computer Use permissions'
            )
      )
    } finally {
      if (operationId === permissionOperationSequence.current && mountedRef.current) {
        resettingRef.current = false
        setResetting(false)
        setLoading(false)
      }
    }
  }

  const isMac = platform === 'darwin'

  return (
    <div className="space-y-8">
      <ComputerUseLocalControlCard platform={platform} />

      {isMac ? (
        <ComputerUseMacPermissionsCard
          states={states}
          loading={loading}
          pendingId={pendingId}
          resetting={resetting}
          helperUnavailableReason={helperUnavailableReason}
          onRefresh={() => void refresh()}
          onOpenPermission={(id) => void openPermission(id)}
          onResetAccess={() => void resetAccess()}
        />
      ) : null}

      <SettingsGroup>
        <div className="pb-4 pt-2.5">
          <ComputerUseSkillSetupPanel />
        </div>
      </SettingsGroup>
    </div>
  )
}
