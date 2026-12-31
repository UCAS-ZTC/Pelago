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

  it('tells every engine the same about tools: how each is doing, and that the owner signs in', () => {
    const lineFor = (agent: 'pelago-direct' | 'antigravity' | 'codex' | 'claude') =>
      buildBotPreamble({ name: 'Chief', agent, soul: 'Coordinate work cleanly.', memory: null })
        .split('\n')
        .find((line) => line.startsWith('- MCP servers:'))
    const direct = lineFor('pelago-direct')
    expect(direct).toContain(`\`${BOT_ORCA_CLI} bot tools connect <name>\``)
    expect(direct).toContain('they sign in themselves')
    expect(direct).not.toContain('external CLI agents only')
    expect([lineFor('antigravity'), lineFor('codex'), lineFor('claude')]).toEqual([direct, direct, direct])
  })
})
