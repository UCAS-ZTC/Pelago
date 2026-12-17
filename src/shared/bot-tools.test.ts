// Verifies HTTP MCP `allowPrivateNetwork` field in shared bot-tools schemas [P2-42].
import { describe, expect, it } from 'vitest'
import { BotToolInputSchema, BotToolServerSchema } from './bot-tools'

describe('[P2-42] BotToolServerSchema & BotToolInputSchema allowPrivateNetwork', () => {
  it('accepts optional allowPrivateNetwork on HTTP MCP servers', () => {
    const parsedServer = BotToolServerSchema.parse({
      name: 'intranet_crm',
      url: 'https://crm.internal.corp/mcp',
      allowPrivateNetwork: true
    })
    expect('url' in parsedServer && parsedServer.allowPrivateNetwork).toBe(true)

    const parsedInput = BotToolInputSchema.parse({
      transport: 'http',
      name: 'intranet_crm',
      url: 'https://crm.internal.corp/mcp',
      headers: [],
      allowPrivateNetwork: false
    })
    expect('url' in parsedInput && parsedInput.allowPrivateNetwork).toBe(false)

    // Backwards-compatible when omitted
    const omitted = BotToolServerSchema.parse({
      name: 'public_mcp',
      url: 'https://mcp.example.com/mcp'
    })
    expect('url' in omitted && omitted.allowPrivateNetwork).toBeUndefined()
  })
})
