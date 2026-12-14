import { describe, expect, it } from 'vitest'
import { buildBotPreamble } from './bot-preamble'

describe('bot-preamble Pelago Direct MCP guidance', () => {
  it('clarifies stdio/API-key MCP support for pelago-direct without recommending unsupported OAuth bot tools connect', () => {
    const directPreamble = buildBotPreamble({
      name: 'DirectChief',
      agent: 'pelago-direct',
      soul: 'Coordinate work cleanly.',
      memory: null
    })
    expect(directPreamble).toContain('Stdio and API-key/header HTTP MCP servers work directly in Pelago Direct')
    expect(directPreamble).toContain('/mcp')
    expect(directPreamble).not.toContain('If it signs in in a browser, run')

    const claudePreamble = buildBotPreamble({
      name: 'ClaudeChief',
      agent: 'claude',
      soul: 'Coordinate work cleanly.',
      memory: null
    })
    expect(claudePreamble).toContain('If it signs in in a browser, run')
  })
})
