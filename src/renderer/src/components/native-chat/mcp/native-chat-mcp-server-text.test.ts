import { describe, expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import { mcpSourceLabel } from './native-chat-mcp-server-text'

describe('mcpSourceLabel', () => {
  it('labels internal orca MCP sources as Pelago', () => {
    expect(mcpSourceLabel('orca', translate)).toBe('Pelago')
    expect(mcpSourceLabel('claudeai', translate)).toBe('claude.ai')
    expect(mcpSourceLabel('project', translate)).toBe('Project')
  })
})
