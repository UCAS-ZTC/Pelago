// The saved web services, servers and logins of this computer, with why they cannot be read where that is so.
import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchPelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import {
  listPelagoVaultEntries,
  type PelagoVaultListResponse
} from '@/components/settings/bots/ztc-shared/pelago-credential-vault-client'
import { formatPelagoVaultError } from '@/components/settings/bots/ztc-shared/pelago-credential-vault-errors'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'

export type ToolsVault = {
  /** Null until the first answer. */
  read: PelagoVaultListResponse | null
  error: string | null
  /** The operating system keeps the key: only then may something be saved. */
  isSealed: boolean
  reload: () => Promise<void>
}

export function useToolsVault(enabled: boolean): ToolsVault {
  const t = useTranslate()
  const [read, setRead] = useState<PelagoVaultListResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const turn = useRef(0)
  const reload = useCallback(async (): Promise<void> => {
    const mine = ++turn.current
    try {
      const next = await listPelagoVaultEntries()
      if (mine === turn.current) {
        setRead(next)
        setError(null)
      }
    } catch (caught) {
      if (mine === turn.current) {
        setError(
          formatPelagoVaultError(caught, t, t('pelago.vault.loadFailed', 'Could not open passwords and keys.'))
        )
      }
    }
  }, [t])
  useEffect(() => {
    if (!enabled) {
      return
    }
    void reload()
    return onBotsChanged(() => void reload(), ownBotHost().hostId, { kinds: ['settings', 'org'] })
  }, [enabled, reload])
  return {
    read,
    error,
    isSealed: Boolean(read?.available && read.protection?.kind === 'os-keychain'),
    reload
  }
}

/** Null while they are not known, so that nobody takes that for "there are none". */
export function useToolsDepartments(
  target: RuntimeClientTarget,
  enabled = true
): readonly PelagoDepartmentRecord[] | null {
  const [departments, setDepartments] = useState<readonly PelagoDepartmentRecord[] | null>(null)
  useEffect(() => {
    if (!enabled) {
      return
    }
    let isLive = true
    const load = (): void =>
      void fetchPelagoOrgState(target).then(
        (state) => isLive && setDepartments(state.departments ?? []),
        () => undefined
      )
    load()
    const stop = onBotsChanged(load, getRuntimeTargetHostId(target), { kinds: ['org'] })
    return () => {
      isLive = false
      stop()
    }
  }, [enabled, target])
  return departments
}
