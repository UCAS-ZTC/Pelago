// The entries in other programs' files after the move: exactly one per server, for the new folder, and
// the user's own text as it was.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { setMcpAgentFileAllowed } from '../mcp-host-list'
import { addMcpServers } from '../mcp-host-list-add'
import { McpAgentFileLedger } from './mcp-agent-file-ledger'
import { takeOutEntriesOfOldFolder } from './mcp-agent-file-moved-folder'
import { syncMcpAgentFiles, type McpAgentFileSyncDeps } from './mcp-agent-file-sync'

let home = ''
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mcp-moved-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const depsFor = (data: string): McpAgentFileSyncDeps => ({
  folder: join(home, data, 'mcp-servers'),
  userDataPath: join(home, data),
  launcher: '/apps/pelago/bin/orca',
  context: { homeDir: home, env: {}, platform: 'linux' },
  ledger: new McpAgentFileLedger(
    join(home, data, 'mcp-servers', '.orca', 'agent-files-ledger.json')
  ),
  log: () => {}
})

it.each(['untouched since', 'edited by the user since'])('a file %s', async (kind) => {
  const grok = join(home, '.grok', 'config.toml')
  const cursor = join(home, '.cursor', 'mcp.json')
  mkdirSync(join(home, '.grok'))
  mkdirSync(join(home, '.cursor'))
  writeFileSync(grok, 'model = "grok-4"\n')
  writeFileSync(cursor, '{\n  "theme": "dark"\n}')
  const old = depsFor('Orca')
  await addMcpServers(
    [{ name: 'postgres', command: 'npx', args: ['-y', 'postgres'] }],
    { nameGiven: true },
    old.folder
  )
  for (const agent of ['grok', 'cursor'] as const) {
    await setMcpAgentFileAllowed(agent, true, old.folder)
  }
  await syncMcpAgentFiles(old)
  expect(readFileSync(grok, 'utf8')).toContain(old.userDataPath)
  if (kind !== 'untouched since') {
    writeFileSync(grok, `${readFileSync(grok, 'utf8')}\n[ui]\nwide = true\n`)
    writeFileSync(cursor, readFileSync(cursor, 'utf8').replace('"dark"', '"light"'))
  }

  // The move copies the record word for word.
  cpSync(old.userDataPath, join(home, 'Pelago'), { recursive: true })
  const moved = depsFor('Pelago')
  for (let start = 1; start <= 2; start++) {
    await takeOutEntriesOfOldFolder(moved, old.userDataPath)
    await syncMcpAgentFiles(moved)
    for (const path of [grok, cursor]) {
      const text = readFileSync(path, 'utf8')
      expect(text).not.toContain(old.userDataPath)
      expect(text.split(moved.userDataPath)).toHaveLength(2)
    }
  }
  expect(readFileSync(grok, 'utf8')).toContain('model = "grok-4"')
  expect(readFileSync(cursor, 'utf8')).toContain(kind === 'untouched since' ? '"dark"' : '"light"')
  expect(readFileSync(grok, 'utf8').includes('wide = true')).toBe(kind !== 'untouched since')
})
