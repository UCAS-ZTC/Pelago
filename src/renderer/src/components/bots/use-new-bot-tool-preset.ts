// Stateful controller for New Bot role-based least-privilege tool & Host MCP preset selection.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { botHostTarget } from '@/lib/bot-hosts'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  buildCreateBotToolPolicyFields,
  createToolPolicyDraftForPreset,
  inferPelagoRoleToolPreset,
  resolveHostMcpWhitelistForPreset,
  type PelagoHostMcpCandidate,
  type PelagoNewBotToolPolicyDraft,
  type PelagoRoleToolPresetId
} from '../../../../shared/ztc-bots/pelago-role-tool-presets'
import { useGoogleHost } from './google/google-connect-client'
import { useMcpServers, useStableMcpTarget } from '../settings/mcp-servers/use-mcp-servers'
import {
  readZtcSharedHub,
  type ZtcSharedHubData
} from '../settings/bots/ztc-shared/ztc-shared-bot-client'

export type NewBotToolPresetController = {
  presetId: PelagoRoleToolPresetId
  inferredPreset: PelagoRoleToolPresetId
  draft: PelagoNewBotToolPolicyDraft
  hostMcps: readonly PelagoHostMcpCandidate[]
  hasGoogleAccounts: boolean
  hub: ZtcSharedHubData | null
  selectPreset: (presetId: PelagoRoleToolPresetId) => void
  inheritAll: () => void
  setCapability: (key: 'webAccessEnabled' | 'googleEnabled' | 'hostMcpEnabled', value: boolean) => void
  toggleHostMcp: (serverId: string, enabled: boolean) => void
  reset: () => void
  customized?: boolean
  createFields: ReturnType<typeof buildCreateBotToolPolicyFields>
}

export function useNewBotToolPreset(input: {
  hostId: ExecutionHostId
  enabled: boolean
  templateId?: string
  templateCategory?: string
  departmentName?: string
  name?: string
  purpose?: string
}): NewBotToolPresetController {
  const stableTarget = useStableMcpTarget(botHostTarget(input.hostId))
  const { list: mcpList } = useMcpServers(stableTarget)
  const google = useGoogleHost(stableTarget)
  const [hub, setHub] = useState<ZtcSharedHubData | null>(null)

  useEffect(() => {
    if (!input.enabled) {
      return
    }
    let live = true
    void readZtcSharedHub(stableTarget)
      .then((loaded) => {
        if (live) {
          setHub(loaded)
        }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [input.enabled, stableTarget])

  const hostMcps = useMemo<PelagoHostMcpCandidate[]>(
    () =>
      (mcpList?.servers ?? []).map((entry) => ({
        id: entry.id,
        name: entry.name,
        detail: entry.detail
      })),
    [mcpList]
  )

  const inferredPreset = useMemo(
    () =>
      inferPelagoRoleToolPreset({
        templateId: input.templateId,
        templateCategory: input.templateCategory,
        departmentName: input.departmentName,
        name: input.name,
        purpose: input.purpose
      }),
    [input.departmentName, input.name, input.purpose, input.templateCategory, input.templateId]
  )

  const [manualPresetId, setManualPresetId] = useState<PelagoRoleToolPresetId | null>(null)
  const [capOverrides, setCapOverrides] = useState<
    Partial<Pick<PelagoNewBotToolPolicyDraft, 'webAccessEnabled' | 'googleEnabled' | 'hostMcpEnabled'>>
  >({})
  const [mcpOverrides, setMcpOverrides] = useState<Readonly<Record<string, boolean>>>({})

  const presetId = manualPresetId ?? inferredPreset
  const baseDraft = useMemo(
    () => createToolPolicyDraftForPreset(presetId, hostMcps),
    [hostMcps, presetId]
  )

  const draft = useMemo<PelagoNewBotToolPolicyDraft>(() => {
    const presetWhitelist = resolveHostMcpWhitelistForPreset(presetId, hostMcps)
    const disabledSet = new Set(presetWhitelist.disabledIds)
    for (const [id, enabled] of Object.entries(mcpOverrides)) {
      if (enabled) {
        disabledSet.delete(id)
      } else {
        disabledSet.add(id)
      }
    }
    return {
      presetId,
      webAccessEnabled: capOverrides.webAccessEnabled ?? baseDraft.webAccessEnabled,
      googleEnabled: capOverrides.googleEnabled ?? baseDraft.googleEnabled,
      hostMcpEnabled: capOverrides.hostMcpEnabled ?? baseDraft.hostMcpEnabled,
      disabledHostMcpIds: [...disabledSet]
    }
  }, [baseDraft, capOverrides, hostMcps, mcpOverrides, presetId])

  const selectPreset = useCallback((nextPreset: PelagoRoleToolPresetId) => {
    setManualPresetId(nextPreset)
    setCapOverrides({})
    setMcpOverrides({})
  }, [])

  const inheritAll = useCallback(() => {
    selectPreset('custom_all')
  }, [selectPreset])

  const setCapability = useCallback(
    (key: 'webAccessEnabled' | 'googleEnabled' | 'hostMcpEnabled', value: boolean) => {
      setCapOverrides((prev) => ({ ...prev, [key]: value }))
    },
    []
  )

  const toggleHostMcp = useCallback((serverId: string, enabled: boolean) => {
    setMcpOverrides((prev) => ({ ...prev, [serverId]: enabled }))
  }, [])

  const reset = useCallback(() => {
    setManualPresetId(null)
    setCapOverrides({})
    setMcpOverrides({})
  }, [])

  const hasGoogleAccounts = google.status === 'ready' && google.google.accounts.length > 0
  const customized =
    manualPresetId !== null ||
    Object.keys(capOverrides).length > 0 ||
    Object.keys(mcpOverrides).length > 0
  const createFields = useMemo(() => buildCreateBotToolPolicyFields(draft), [draft])

  return {
    presetId,
    inferredPreset,
    draft,
    hostMcps,
    hasGoogleAccounts,
    hub,
    selectPreset,
    inheritAll,
    setCapability,
    toggleHostMcp,
    reset,
    customized,
    createFields
  }
}
