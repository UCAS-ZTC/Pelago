// The owner changes the name of a tool server, who may use it, or what employees read about it. Nothing else of the
// server is written: saving it as a whole would ask its address again and lose the sign-in.
import type { PelagoCompanyToolFacts } from '../../../shared/ztc-bots/pelago-company-tool'
import { setMcpServerFacts } from '../../mcp-servers/mcp-host-list-facts'
import { McpServersError } from '../../mcp-servers/mcp-servers-error'
import { containsOutboundSecret } from '../../pelago-direct/pelago-direct-web-url-guard'
import type { CompanyToolContext } from './pelago-company-tool-context'
import { PelagoCompanyToolError } from './pelago-company-tool-error'
import { namesSavedKeys, tidyKeysOf } from './pelago-company-tool-server-keys'

export async function setToolServerFacts(
  facts: PelagoCompanyToolFacts,
  context: CompanyToolContext
): Promise<void> {
  const known = await context.store.listAllSecretValues()
  for (const [field, text] of [['name', facts.title], ['howToUse', facts.howToUse]] as const) {
    if (text && containsOutboundSecret(text, known)) {
      throw new PelagoCompanyToolError(field, 'holds a password or key, or something that looks like one.')
    }
  }
  // The list first: it decides who may call, so a fault in between never leaves somebody in who was taken out.
  await setMcpServerFacts(facts, context.listFolder).catch((error: unknown) => {
    throw error instanceof McpServersError ? new PelagoCompanyToolError('id', error.message) : error
  })
  try {
    // A server without a saved key has nothing in the vault, which may be locked.
    if (await namesSavedKeys(facts.id, context.listFolder)) {
      await tidyKeysOf(facts.id, context, facts)
    }
  } finally {
    context.changed('tool_servers')
  }
}
