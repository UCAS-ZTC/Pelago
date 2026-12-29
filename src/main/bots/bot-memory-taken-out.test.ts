import { describe, expect, it } from 'vitest'
import type { AgentJournalItemBody } from '../../shared/agent-session/journal/agent-session-journal-types'
import { tagBotMemoryFile } from './bot-memory-record'
import { memoryLinesTakenOut } from './bot-memory-taken-out'

const COFFEE = '- 2026-12-28 \u559c\u6b22\u7f8e\u5f0f\u5496\u5561\uff0c\u4e0d\u52a0\u7cd6'
const FRIDAY = '- 2026-12-28 no meetings on Friday'
const BEFORE = `# Memory\n${COFFEE}\n${FRIDAY}\n`

const diff = (path: string, ...lines: string[]): AgentJournalItemBody => {
  const head = [`--- a/${path}`, `+++ b/${path}`, '@@ -1,3 +1,2 @@', ...lines].join('\n')
  return { kind: 'diff', path, paths: [path], patch: { head, bytes: head.length, sha256: '', truncated: false } } as never
}
const tool = (name: string, input: unknown, state: 'completed' | 'failed' = 'completed') =>
  ({ kind: 'tool-call', name, input, state }) as AgentJournalItemBody

async function afterTurn(now: string, ...turn: AgentJournalItemBody[]): Promise<string> {
  let file = now
  await tagBotMemoryFile(
    {
      readText: async () => file,
      replaceText: async (_path, _expected, text) => {
        file = text
        return true
      }
    },
    '/home/ada',
    BEFORE,
    async () => null,
    undefined,
    memoryLinesTakenOut(turn.map((body) => ({ body })))
  )
  return file
}

describe('a line that is gone from MEMORY.md when the turn ends', () => {
  const without = `# Memory\n${FRIDAY}\n`

  it('stays out when the turn edited exactly that line, with any engine', async () => {
    expect(await afterTurn(without, diff('MEMORY.md', `-${COFFEE}`, ` ${FRIDAY}`))).toBe(without)
    expect(await afterTurn(without, diff('C:\\bots\\ada\\MEMORY.md', `-${COFFEE}`))).toBe(without)
    expect(
      await afterTurn(
        without,
        tool('Edit', { file_path: '/home/ada/MEMORY.md', old_string: `${COFFEE}\n`, new_string: '' })
      )
    ).toBe(without)
  })

  it('gives way to its new words when only a part of it was edited', async () => {
    const reworded = BEFORE.replace('\uff0c\u4e0d\u52a0\u7cd6', '')
    expect(
      await afterTurn(
        reworded,
        tool('Edit', { file_path: 'MEMORY.md', old_string: '\uff0c\u4e0d\u52a0\u7cd6 ', new_string: '' }),
        diff('MEMORY.md', `-${COFFEE}`, `+${COFFEE.slice(0, -4)}`)
      )
    ).toBe(reworded)
  })

  it('comes back when it was lost another way', async () => {
    const lost: AgentJournalItemBody[][] = [
      [],
      [tool('Write', { file_path: 'MEMORY.md', content: without })],
      [tool('Edit', { file_path: 'MEMORY.md', old_string: COFFEE, new_string: '' }, 'failed')],
      [diff('notes.md', `-${COFFEE}`)],
      [diff('MEMORY.md', `-${FRIDAY}`, `+${FRIDAY}`)]
    ]
    for (const turn of lost) {
      expect(await afterTurn(without, ...turn)).toBe(BEFORE)
    }
  })
})
