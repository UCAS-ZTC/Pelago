// The departments and employees of a host by name, kept up to date while a view shows them.
import { useEffect, useState } from 'react'
import { fetchPelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { OrgTreeNode } from '../../../../../../shared/ztc-bots/pelago-org-tree'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

type Named = { id: string; name: string }
export type CompanyPeople = { departments: Named[]; employees: Named[] }

const employeesOf = (nodes: readonly OrgTreeNode[]): Named[] =>
  nodes.flatMap((node) => [{ id: node.botId, name: node.name }, ...employeesOf(node.children)])

/** Null while unread, or when they cannot be read. */
export function useCompanyPeople(
  target: ZtcSharedRuntimeTarget | undefined,
  enabled: boolean
): CompanyPeople | null {
  const [people, setPeople] = useState<CompanyPeople | null>(null)
  useEffect(() => {
    if (!enabled) {
      return
    }
    let live = true
    const load = (): void => {
      void fetchPelagoOrgState(target)
        .then((org) => {
          if (live) {
            setPeople({
              departments: (org.departments ?? []).map(({ deptId, name }) => ({ id: deptId, name })),
              employees: employeesOf(org.tree ?? [])
            })
          }
        })
        .catch(() => {})
    }
    load()
    const stop = onBotsChanged(load, getRuntimeTargetHostId(target ?? ownBotHost().target), {
      kinds: ['org', 'bot']
    })
    return () => {
      live = false
      stop()
    }
  }, [enabled, target])
  return people
}
