// Tells an employee who still uses the command that the tool can be called directly.
import { isToolEntranceTool, TOOL_ENTRANCE_SERVER } from '../../../shared/ztc-bots/pelago-tool-entrance'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { isSessionToolEntrance } from '../../mcp-servers/session-host-mcp-delivery'
import { callItDirectlyHint } from './tool-entrance-words'

const told = new BoundedMap<string, true>({ maxEntries: 4_096 })

/** `text` with the hint, the first time this chat uses the command of a tool it has at the entrance. */
export function withDirectToolHint(sessionId: string, tool: string, text: string): string {
  const key = `${sessionId}\0${tool}`
  if (!isToolEntranceTool(tool) || !isSessionToolEntrance(sessionId, TOOL_ENTRANCE_SERVER) || told.get(key)) {
    return text
  }
  told.set(key, true)
  return `${text}\n\n${callItDirectlyHint(tool)}`
}
