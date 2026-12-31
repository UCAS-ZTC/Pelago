import { describe, expect, it, vi } from 'vitest'
import { withDirectToolHint } from './tool-entrance-hint'

vi.mock('../../mcp-servers/session-host-mcp-delivery', () => ({
  isSessionToolEntrance: (sessionId: string, server: string) =>
    sessionId.startsWith('with') && server === 'pelago'
}))

describe('the hint below the answer of a command', () => {
  it('comes once per chat and tool, where the chat has the tool', () => {
    expect(withDirectToolHint('with-1', 'server_run', 'done')).toContain('`server_run`')
    expect(withDirectToolHint('with-1', 'server_run', 'done')).toBe('done')
    expect(withDirectToolHint('with-1', 'web_search', 'found')).toContain('`web_search`')
    expect(withDirectToolHint('with-2', 'server_run', 'done')).toMatch(/^done\n/)
  })

  it('never comes where the tool cannot be called', () => {
    expect(withDirectToolHint('other', 'server_run', 'done')).toBe('done')
    expect(withDirectToolHint('with-3', 'im_send_file', 'sent')).toBe('sent')
  })
})
