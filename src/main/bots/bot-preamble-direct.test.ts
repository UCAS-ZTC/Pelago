import { describe, expect, it } from 'vitest'
import { BOT_ORCA_CLI, buildBotPreamble } from './bot-preamble'

describe('bot-preamble Pelago Direct MCP guidance & Windows CLI launcher', () => {
  it('uses pelago as BOT_ORCA_CLI on Windows so prompts match the Pelago CLI launcher (P2-55c)', () => {
    if (process.platform === 'win32') {
      expect(BOT_ORCA_CLI).toBe('pelago')
    }
    const preamble = buildBotPreamble({
      name: 'WinOps',
      agent: 'pelago-direct',
      soul: 'Help on Windows.',
      memory: null
    })
    expect(preamble).toContain(`${BOT_ORCA_CLI} bot list`)
    if (process.platform === 'win32') {
      expect(preamble).toContain('pelago bot list')
      expect(preamble).not.toContain('`orca bot list`')
    }
  })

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
