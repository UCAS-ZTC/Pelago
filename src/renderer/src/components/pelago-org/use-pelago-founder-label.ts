// Resolves the L0 Founder display name: custom orgTerminology.ownerLabel -> signed-in account name -> preset default.
import { useTranslation } from 'react-i18next'
import { useBotHostOrcaAccount } from '@/lib/bot-host-orca-account'
import { useLiveBotHosts } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  deriveAccountOwnerLabel,
  resolveFounderDisplayName,
  type PelagoFounderLabelSource
} from '../../../../shared/ztc-bots/pelago-founder-label'
import {
  DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET,
  getPresetOrgTerminology,
  type PelagoOrgTerminology
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import { useRawPelagoOrgTerminology } from './pelago-org-display'

export type ResolvedPelagoFounderLabel = {
  label: string
  source: PelagoFounderLabelSource
  isCustom: boolean
  accountName: string | null
  defaultLabel: string
  rawTerminology: PelagoOrgTerminology | undefined
}

export function usePelagoFounderLabel(
  hostId?: string | null,
  explicitRaw?: PelagoOrgTerminology | null
): ResolvedPelagoFounderLabel {
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const cachedRaw = useRawPelagoOrgTerminology(hostId)
  const rawTerminology = explicitRaw ?? cachedRaw
  const normalizedHostId = normalizeExecutionHostId(hostId ?? '') ?? LOCAL_EXECUTION_HOST_ID
  const isRemote = normalizedHostId !== LOCAL_EXECUTION_HOST_ID
  const liveHosts = useLiveBotHosts()
  const routableRemoteHostId =
    isRemote && liveHosts.some((entry) => entry.hostId === normalizedHostId)
      ? normalizedHostId
      : null

  const localCloud = useAppStore((s) =>
    s.orcaProfileAuthStatus?.state === 'connected' ? s.orcaProfileAuthStatus.cloud : null
  )
  const remoteAccount = useBotHostOrcaAccount(routableRemoteHostId)
  const activeAccount = isRemote
    ? remoteAccount?.state === 'signed-in'
      ? { displayName: remoteAccount.displayName, email: remoteAccount.email }
      : null
    : localCloud

  const preset = rawTerminology?.preset ?? DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET
  const baseKey = preset === 'custom' ? DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET : preset
  const defaultLabel = getPresetOrgTerminology(baseKey, locale).ownerLabel
  const accountName = deriveAccountOwnerLabel(activeAccount)
  const resolved = resolveFounderDisplayName({
    rawOwnerLabel: rawTerminology?.ownerLabel,
    account: activeAccount,
    presetDefaultOwnerLabel: defaultLabel
  })

  return {
    label: resolved.label,
    source: resolved.source,
    isCustom: resolved.source === 'custom',
    accountName,
    defaultLabel,
    rawTerminology
  }
}
