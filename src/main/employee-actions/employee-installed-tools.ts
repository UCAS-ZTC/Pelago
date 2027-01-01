// Which of the owner's tools an engine means, as it is installed for the employee right now: its configuration and
// what its server says about it. The key of an approval is made from this, for a workflow plan and for every
// engine alike, so a yes to the plan holds here too, and ends when the server is configured otherwise.
import type { Bot } from '../../shared/bot-types'
import { PelagoDirectMcpBridge } from '../pelago-direct/pelago-direct-mcp-bridge'
import { defaultLoadDirectMcpLaunchServers } from '../pelago-direct/pelago-direct-mcp-registry'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { EmployeeSession } from './employee-tool-context'

const MAX_EMPLOYEES = 32
/** Longer than a slow program takes to start. The engine is calling its tool already, so the server will be there; what
 *  it says about the tool decides whether anybody is asked, and is worth the wait. */
const SLOW_START_WAIT_MS = 60_000

export type InstalledToolReader = {
  find: (
    employee: EmployeeSession,
    name: { server: string; tool: string }
  ) => Promise<PelagoDirectMcpToolMeta | null>
}

/** Keeps one connection per employee, which closes by itself after a few quiet minutes. */
export function createInstalledToolReader(
  runtime: OrcaRuntimeService,
  createBridge: (bot: Bot) => PelagoDirectMcpBridge = (bot) =>
    new PelagoDirectMcpBridge({
      initialBotId: bot.id,
      loadLaunchServers: (args) => defaultLoadDirectMcpLaunchServers({ ...args, agent: bot.agent }),
      wantedWaitMs: SLOW_START_WAIT_MS
    })
): InstalledToolReader {
  const bridges = new Map<string, { agent: Bot['agent']; bridge: PelagoDirectMcpBridge }>()

  const bridgeOf = (bot: Bot): PelagoDirectMcpBridge => {
    const known = bridges.get(bot.id)
    if (known?.agent === bot.agent) {
      return known.bridge
    }
    void known?.bridge.close()
    const [oldest] = bridges.size >= MAX_EMPLOYEES ? bridges : []
    if (oldest) {
      bridges.delete(oldest[0])
      void oldest[1].bridge.close()
    }
    const bridge = createBridge(bot)
    bridges.set(bot.id, { agent: bot.agent, bridge })
    return bridge
  }

  return {
    find: async ({ bot, isIsolatedStep }, { server, tool }) => {
      // Such a step gets the project's tools, not the employee's own.
      if (isIsolatedStep) {
        return null
      }
      const bridge = bridgeOf(bot)
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      const look = async (
        afterwards: (missing: readonly string[]) => Promise<boolean>
      ): Promise<PelagoDirectMcpToolMeta | null> => {
        try {
          const turn = await bridge.prepareForTurn({
            bot,
            readBot: () => runtime.bots.list().find((entry) => entry.id === bot.id) ?? null,
            actsForOwner: true,
            listDepartments: () => runtime.pelagoOrg.listDepartments(),
            worktreeId: null,
            readOnlyMode: null,
            vaultSecrets
          })
          const found = turn.tools.find((meta) => meta.serverName === server && meta.rawToolName === tool)
          return found ?? ((await afterwards([...(turn.startingServers ?? []), ...turn.failedServers])) ? look(async () => false) : null)
        } finally {
          // Lets the connection close after its quiet minutes.
          bridge.endTurn()
        }
      }
      // A turn waits only a moment for its servers. One that is not there yet says nothing of its tools yet, and a
      // tool that only reads would be asked about like any unknown one.
      return look(async (missing) => missing.includes(server) && (await bridge.presence.want(server)) === null)
    }
  }
}
