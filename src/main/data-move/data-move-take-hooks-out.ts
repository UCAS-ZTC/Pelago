// Before the way back: everything Pelago wrote into other programs comes out. The earlier version knows
// only its own entries and writes them again when it starts.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { employeeDataDir } from '../data-places/inner-data-dirs'
import { ElectronAppEnvironment } from '../host/electron-app-environment'

const LONGEST_MS = 30_000

/** Never stops the way back: an entry that stays is a hook that runs twice, not lost data. */
export async function takeHooksOutOfOtherPrograms(dataFolder: string): Promise<void> {
  const own = new ElectronAppEnvironment()
  // The process itself works with a throw-away profile; the removers need the folder in force.
  setAppEnvironment({
    getPath: (name) => (name === 'userData' ? dataFolder : own.getPath(name)),
    getAppPath: () => own.getAppPath(),
    getVersion: () => own.getVersion(),
    isPackaged: () => own.isPackaged(),
    onWillQuit: (handler) => own.onWillQuit(handler),
    exit: (code) => app.exit(code),
    getAppMetrics: () => []
  })
  process.env.ORCA_USER_DATA_PATH = dataFolder
  const late = new Promise<void>((resolve) => setTimeout(resolve, LONGEST_MS).unref())
  await Promise.race([late, takeOut(dataFolder)]).catch((error: unknown) =>
    console.warn('[data-move] Could not take the hooks out of other programs:', error)
  )
}

async function takeOut(dataFolder: string): Promise<void> {
  const [hooks, plugins, { syncMcpAgentFiles }, { McpAgentFileLedger }] = await Promise.all([
    import('../agent-hooks/installation/managed-agent-hook-controls'),
    import('../agent-hooks/installation/opencode-pi-plugin-hook-files'),
    import('../mcp-servers/agent-files/mcp-agent-file-sync'),
    import('../mcp-servers/agent-files/mcp-agent-file-ledger')
  ])
  await hooks.removeManagedAgentHooks()
  await plugins.removePluginHookFiles()
  const folder = join(dataFolder, 'mcp-servers')
  await syncMcpAgentFiles({
    folder,
    userDataPath: dataFolder,
    launcher: null,
    context: { homeDir: homedir(), env: process.env, platform: process.platform },
    ledger: new McpAgentFileLedger(join(employeeDataDir(folder), 'agent-files-ledger.json')),
    log: (message) => console.warn(message),
    isAgentEnabled: () => false
  })
}
