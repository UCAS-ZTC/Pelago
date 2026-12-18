import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BOT_ROSTER_COMMANDS,
  formatBotRosterEntry,
  formatPairedClient
} from '../../shared/bot-roster'
import { getRuntimeMetadataPath } from '../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { AGENT_STATUS_RULE } from '../../shared/orchestration/mailbox/agent-status-rule'
import { FLAG_HELP_TEXT } from '../discovery/flag-help-text'
import { formatCliError } from '../output/cli-error'
import { RuntimeClientError, RuntimeRpcFailureError } from '../runtime/connection/types'
import { getPlatformUserDataPath, readMetadata } from '../runtime/profile/metadata'

const tempDirs: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Pelago CLI brand hygiene (I-06)', () => {
  it('uses pelago commands in bot-roster and AGENT_STATUS_RULE', () => {
    const entryText = formatBotRosterEntry({
      id: 'b-1',
      name: 'Ops',
      agent: 'claude',
      paused: false,
      specialty: 'Handle ops',
      linked: [],
      chats: { count: 2, home: true }
    })
    expect(entryText).toContain('pelago bot chats --bot "Ops"')
    expect(entryText).not.toContain('orca bot chats')

    const selfEntryText = formatBotRosterEntry({
      id: 'b-1',
      name: 'Ops',
      agent: 'claude',
      paused: false,
      specialty: 'Handle ops',
      linked: [],
      self: true,
      chats: { count: 1, home: true }
    })
    expect(selfEntryText).toContain('list them with: pelago bot chats)')
    expect(selfEntryText).not.toContain('orca bot chats')

    expect(BOT_ROSTER_COMMANDS).toContain('pelago orchestration send')
    expect(BOT_ROSTER_COMMANDS).toContain('pelago bot item comment')
    expect(BOT_ROSTER_COMMANDS).toContain('pelago bot item show')
    expect(BOT_ROSTER_COMMANDS).not.toContain('orca ')

    expect(AGENT_STATUS_RULE).toContain('pelago orchestration reply --id <msg>')
    expect(AGENT_STATUS_RULE).not.toContain('orca ')

    const pairedText = formatPairedClient({
      name: 'Workstation',
      onClient: 'inst-1',
      bots: [{ id: 'b-2', name: 'Helper' }]
    })
    expect(pairedText).toContain('pelago orchestration send')
    expect(pairedText).not.toContain('orca ')
  })

  it('uses Pelago branding in metadata errors while preserving legacy orca profile paths', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-meta-'))
    tempDirs.push(dir)

    expect(() => readMetadata(dir)).toThrow(/Could not read Pelago runtime metadata/)

    writeFileSync(getRuntimeMetadataPath(dir), '{}', 'utf8')
    expect(() => readMetadata(dir)).toThrow(/Pelago runtime metadata is incomplete/)

    vi.stubEnv('APPDATA', '')
    expect(() => getPlatformUserDataPath('win32', dir)).toThrow(
      /Pelago runtime metadata path cannot be resolved/
    )

    // Backward-compatible userData profile folder remains `orca`.
    expect(getPlatformUserDataPath('darwin', '/Users/alice')).toBe(
      join('/Users/alice', 'Library', 'Application Support', 'orca')
    )
    expect(getPlatformUserDataPath('linux', '/home/alice')).toContain('orca')
  })

  it('uses Pelago branding in cli-error runtime_unavailable and flag-help-text', () => {
    vi.stubEnv('ORCA_CLI_COMMAND', '')
    const offlineMsg = formatCliError(
      new RuntimeClientError('runtime_unavailable', 'Could not connect.')
    )
    expect(offlineMsg).toContain("Pelago isn't running right now.")
    expect(offlineMsg).not.toContain('Orca')

    const startingMsg = formatCliError(
      new RuntimeRpcFailureError({
        id: '1',
        ok: false,
        error: { code: 'runtime_unavailable', message: 'Still starting.' },
        _meta: { runtimeId: 'rt' }
      })
    )
    expect(startingMsg).toContain('Pelago is running but not ready for this yet.')
    expect(startingMsg).not.toContain('Orca')

    expect(FLAG_HELP_TEXT['pairing-code']).toContain('pelago://pair?...')
    expect(FLAG_HELP_TEXT['pairing-code']).not.toContain('orca://pair')
    expect(FLAG_HELP_TEXT.environment).toContain('Pelago')
    expect(FLAG_HELP_TEXT.environment).toContain('ORCA_ENVIRONMENT/ORCA_PAIRING_CODE')
    expect(FLAG_HELP_TEXT.page).toContain('pelago tab list --json')
  })
})
