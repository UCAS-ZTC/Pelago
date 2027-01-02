// Background watcher that keeps external CLI agents' MCP config files synchronized with host list changes.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { employeeDataDir } from '../../data-places/inner-data-dirs'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { McpFileAgent } from '../../../shared/mcp-servers/mcp-servers'
import { thisAppOrcaCliLauncher } from '../../cli/launchers/this-app-orca-cli-launcher'
import { mcpHostListFolder } from '../mcp-host-list-folder'
import { onMcpHostListChanged } from '../mcp-host-list-changes'
import { McpAgentFileLedger } from './mcp-agent-file-ledger'
import { dataFolderBeforeMove, takeOutEntriesOfOldFolder } from './mcp-agent-file-moved-folder'
import { syncMcpAgentFiles, type McpAgentFileSyncDeps } from './mcp-agent-file-sync'

export function startMcpAgentFileSync(options?: {
  isAgentEnabled?: (agent: McpFileAgent) => boolean
  onPolicyChanged?: (listener: () => void) => () => void
}): () => void {
  const folder = mcpHostListFolder()
  const userDataPath = getAppEnvironment().getPath('userData')
  const launcher = thisAppOrcaCliLauncher(userDataPath)
  const deps = (): McpAgentFileSyncDeps => ({
    folder,
    userDataPath,
    launcher,
    context: { homeDir: homedir(), env: process.env, platform: process.platform },
    ledger: new McpAgentFileLedger(join(employeeDataDir(folder), 'agent-files-ledger.json')),
    log: (message) => console.warn(message),
    ...(options?.isAgentEnabled ? { isAgentEnabled: options.isAgentEnabled } : {})
  })
  const oldDataFolder = dataFolderBeforeMove()
  let running = false
  let again = false
  const run = async (): Promise<void> => {
    if (running) {
      again = true
      return
    }
    running = true
    try {
      if (oldDataFolder) {
        await takeOutEntriesOfOldFolder(deps(), oldDataFolder).catch((error: unknown) =>
          console.warn('[mcp-servers] couldn\u2019t take out the entries of the old folder:', error)
        )
      }
      do {
        again = false
        await syncMcpAgentFiles(deps()).catch((error: unknown) =>
          console.warn('[mcp-servers] couldn’t sync agents’ MCP files:', error)
        )
      } while (again)
    } finally {
      running = false
    }
  }
  const stopList = onMcpHostListChanged(() => void run())
  const stopPolicy = options?.onPolicyChanged?.(() => void run())
  void run()
  return () => {
    stopList()
    stopPolicy?.()
  }
}
