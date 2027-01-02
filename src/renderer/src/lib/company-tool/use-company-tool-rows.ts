// The table of all tools of the company, read again whenever the host says that something changed.
import { useCallback, useEffect, useRef, useState } from 'react'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  PELAGO_COMPANY_TOOL_LIST_METHOD,
  type PelagoCompanyToolListResult,
  type PelagoCompanyToolRow,
  type PelagoCompanyToolSource
} from '../../../../shared/ztc-bots/pelago-company-tool'

const TRYING_MS = 3_000

export type CompanyToolRows = {
  /** Null until the first answer. */
  rows: readonly PelagoCompanyToolRow[] | null
  readAt: number
  failed: boolean
  /** Stores whose tools are missing from `rows`. */
  unread: readonly PelagoCompanyToolSource[]
  reload: () => Promise<void>
}

export function useCompanyToolRows(enabled = true): CompanyToolRows {
  const [read, setRead] = useState<Omit<CompanyToolRows, 'reload'>>({
    rows: null,
    readAt: 0,
    failed: false,
    unread: []
  })
  const turn = useRef(0)
  const reload = useCallback(async (): Promise<void> => {
    const mine = ++turn.current
    try {
      const { tools, unread } = await callRuntimeRpc<PelagoCompanyToolListResult>(
        ownBotHost().target,
        PELAGO_COMPANY_TOOL_LIST_METHOD,
        {}
      )
      if (mine === turn.current) {
        setRead({ rows: tools, readAt: Date.now(), failed: false, unread: unread ?? [] })
      }
    } catch {
      if (mine === turn.current) {
        setRead((before) => ({ ...before, failed: true }))
      }
    }
  }, [])

  useEffect(() => {
    if (!enabled) {
      return
    }
    void reload()
    return onBotsChanged(() => void reload(), ownBotHost().hostId, { kinds: ['settings', 'org'] })
  }, [enabled, reload])

  // A try ends by itself; its end is not missed even when no word of it comes.
  const isTrying = enabled && read.rows?.some(({ state }) => state === 'trying' || state === 'starting') === true
  const { readAt } = read
  useEffect(() => {
    if (!isTrying) {
      return
    }
    const timer = setTimeout(() => void reload(), TRYING_MS)
    return () => clearTimeout(timer)
  }, [isTrying, readAt, reload])

  return { ...read, reload }
}
