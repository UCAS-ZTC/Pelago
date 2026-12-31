// The programs whose quota the window shows. Quota is read on this computer, so only its own employees count.
import { useMemo, useSyncExternalStore } from 'react'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import { quotaAgents } from '../../../shared/agent-launch/catalog/quota-agents'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'

export function readQuotaAgents(): TuiAgent[] {
  return quotaAgents(
    useAppStore.getState().settings?.pelagoEnabledExternalAgents,
    readBots().filter((bot) => bot.hostId === LOCAL_EXECUTION_HOST_ID)
  )
}

/** This computer's own employees. */
export function useQuotaEmployees(): readonly Bot[] {
  const bots = useSyncExternalStore(subscribeToBotChanges, readBots, readBots)
  return useMemo(() => bots.filter((bot) => bot.hostId === LOCAL_EXECUTION_HOST_ID), [bots])
}

export function useQuotaAgents(): readonly TuiAgent[] {
  const enabled = useAppStore((s) => s.settings?.pelagoEnabledExternalAgents)
  const employees = useQuotaEmployees()
  return useMemo(() => quotaAgents(enabled, employees), [enabled, employees])
}
