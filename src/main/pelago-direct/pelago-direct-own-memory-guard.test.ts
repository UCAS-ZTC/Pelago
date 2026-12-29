import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'

const NOW = '# Memory\n- 2026-12-28 likes coffee\n- 2026-12-28 no meetings on Friday\n'
let home = ''

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'own-memory-'))
  writeFileSync(join(home, 'MEMORY.md'), NOW)
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

type Tool = Parameters<typeof executeDirectSandboxedTool>[0]
const run = (tool: Tool, args: Record<string, unknown>, isBotHomeSession = true) =>
  executeDirectSandboxedTool(tool, args, { launchDirectory: home, sessionId: 's', isBotHomeSession })
const read = () => readFileSync(join(home, 'MEMORY.md'), 'utf8')

describe('an employee writing its own memory', () => {
  it('is told at once when a rewrite would lose a line', async () => {
    const content = '# Memory\n- 2026-12-28 no meetings on Friday\n'
    for (const path of ['MEMORY.md', './MEMORY.md', join(home, 'MEMORY.md')]) {
      const result = await run('write_file', { path, content })
      expect(result.isError).toBe(true)
      expect(result.text).toContain('- 2026-12-28 likes coffee')
      expect(result.text).toContain('edit_file')
    }
    expect(read()).toBe(NOW)
  })

  it('may add lines, tidy how they are written, and take one out by name', async () => {
    const more = `${NOW.replace('- 2026-12-28 likes', '- 2026-12-28 - likes')}- 2026-12-29 drinks tea\n`
    expect((await run('write_file', { path: 'MEMORY.md', content: more })).isError).toBe(false)
    const line = '- 2026-12-28 - likes coffee\n'
    expect(
      (await run('edit_file', { path: 'MEMORY.md', old_text: line, new_text: '' })).isError
    ).toBe(false)
    expect(read()).toBe('# Memory\n- 2026-12-28 no meetings on Friday\n- 2026-12-29 drinks tea\n')
  })

  it('leaves a project file of the same name, and a first memory, alone', async () => {
    expect((await run('write_file', { path: 'MEMORY.md', content: 'x' }, false)).isError).toBe(false)
    rmSync(join(home, 'MEMORY.md'))
    expect((await run('write_file', { path: 'MEMORY.md', content: '- a' })).isError).toBe(false)
  })
})
