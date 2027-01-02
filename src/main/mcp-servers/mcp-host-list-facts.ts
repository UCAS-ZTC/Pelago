// What employees see of a server of this list: its name in words, who may use it, how to use it. They ride on the
// entry's extra keys, so its address, saved keys, sign-in and switches stay untouched.
import type { McpServer } from '../../shared/mcp-servers/mcp-servers'
import type { PelagoCompanyToolFacts } from '../../shared/ztc-bots/pelago-company-tool'
import { changeMcpServerExtras } from './mcp-host-list'
import { mcpHostListFolder } from './mcp-host-list-folder'
import { assertNotFromPlugin } from './mcp-plugin-server-mark'

export function setMcpServerFacts(
  { id, title, forWhom, howToUse }: PelagoCompanyToolFacts,
  folder = mcpHostListFolder()
): Promise<McpServer> {
  return changeMcpServerExtras(
    id,
    ({ extras }) => {
      assertNotFromPlugin(extras)
      const next = {
        ...extras,
        ...(title === undefined ? {} : { title }),
        ...(forWhom === undefined ? {} : { forWhom }),
        ...(howToUse === undefined ? {} : { howToUse })
      }
      if (howToUse === '') {
        delete next.howToUse
      }
      return next
    },
    folder
  )
}
