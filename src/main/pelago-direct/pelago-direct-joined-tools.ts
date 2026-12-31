// Tool servers that became ready after the turn began: their tools are put behind the ones the model knows, so what it
// has read already stays as it was.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import type { PelagoDirectCompactToolController } from './pelago-direct-compact-tools'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'

/** Answers a function that takes in what joined since it was last called. */
export function followJoinedTools(turn: {
  /** The running turn's own list, which grows at its end. */
  mcpTools: readonly PelagoDirectMcpToolMeta[]
  mcpSecrets: readonly string[]
  metaByName: Map<string, PelagoDirectMcpToolMeta>
  authorized: ModelFabricIrTool[]
  secrets: string[]
  controller?: PelagoDirectCompactToolController
}): () => void {
  let known = turn.mcpTools.length
  let knownSecrets = turn.mcpSecrets.length
  return () => {
    turn.secrets.push(...turn.mcpSecrets.slice(knownSecrets))
    knownSecrets = turn.mcpSecrets.length
    const joined = turn.mcpTools.slice(known)
    known = turn.mcpTools.length
    if (joined.length === 0) {
      return
    }
    for (const meta of joined) {
      turn.metaByName.set(meta.qualifiedName, meta)
    }
    const tools = joined.map(({ irTool }) => irTool)
    turn.authorized.push(...tools)
    turn.controller?.admit(tools)
  }
}
