// CLI unit tests for Pelago v0.1.38 drill polish:
// P2 #11b (`bot chats` primary home label vs caller self chat) &
// P2 #11c (`bot dispatch --help` task title flag help, single canonical --timeout, zero `orca` brand leak).
import { describe, expect, it } from 'vitest'
import { formatHelp } from '../discovery/help'
import { PELAGO_ORG_COMMAND_SPECS } from '../specs/pelago-org'
import { formatBotChats } from './bot-chats-format'

describe('Pelago v0.1.38 CLI polish (Findings #11b & #11c)', () => {
  it('labels another bot home chat as Home Chat (primary) and reserves (this chat) strictly for self', () => {
    const out = formatBotChats(
      {
        bot: 'SysOps',
        chats: [
          {
            id: 'chat-home',
            title: null,
            lastActivityAt: Date.now() - 5_000,
            lastAsked: 'hi',
            lastSaid: 'hello',
            home: true,
            self: false,
            closed: false
          }
        ]
      },
      Date.now()
    )
    expect(out).toContain('Home Chat (primary)')
    expect(out).not.toContain('Home Chat (current)')
    expect(out).not.toContain('(this chat)')
  })

  it('prints task-specific --title help, hides duplicate --timeout-minutes alias, and uses pelago brand in bot dispatch --help', () => {
    const help = formatHelp(PELAGO_ORG_COMMAND_SPECS, ['bot', 'dispatch'])
    expect(help).toContain('Usage: pelago bot dispatch')
    expect(help).not.toContain('orca bot dispatch')
    expect(help).toContain('--title <text>         Concise title for the delegated task')
    expect(help).not.toContain('terminal tab')
    expect(help).toContain('--timeout <5..240>')
    expect(help).not.toContain('--timeout-minutes')
  })
})
