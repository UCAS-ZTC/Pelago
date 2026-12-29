// Who an employee is when a tool server or a saved key asks: their departments and those above them. The host says it
// at start, since the relay and the list of tool servers know an employee by id only.
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { VaultProxyCallerScope } from '../bots/pelago-vault/pelago-credential-vault-store'
import { computeLiveBotVaultScope } from '../pelago-direct/pelago-direct-mcp-vault-scope'

type Directory = {
  botById: (botId: string) => Bot | undefined
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
}
let directory: Directory | null = null

export function setToolCallerDirectory(next: Directory | null): void {
  directory = next
}

/** Nobody, when the employee is gone or paused. */
export async function toolCallerScope(botId: string): Promise<VaultProxyCallerScope> {
  const bot = directory?.botById(botId) ?? null
  if (!bot) {
    return { botId: null, departmentIds: [], isLocalDesktopOwner: false }
  }
  const departments = (await directory?.listDepartments?.().catch(() => [])) ?? []
  return computeLiveBotVaultScope({ bot, actsForOwner: true, departments })
}
