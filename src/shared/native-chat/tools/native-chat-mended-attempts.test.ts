import { describe, expect, it } from 'vitest'
import type { NativeChatBlock } from '../native-chat-types'
import { nativeChatTurnFold, nativeChatTurnFoldRow } from '../transcript/folding/native-chat-turn-fold'

type Call = [name: string, input: unknown, ok: boolean]
const FILE = 'D:\\company\\deliverables\\schedule.docx'

/** The mark on a finished, folded turn whose calls each have a row of their own. */
function mark(...calls: Call[]): number {
  const rows = calls.map(([name, input, ok], n) => {
    const blocks: NativeChatBlock[] = [
      { type: 'tool-call', callId: `c${n}`, name, input, state: ok ? 'completed' : 'failed' },
      { type: 'tool-result', callId: `c${n}`, output: ok ? 'ok' : 'no', isError: !ok }
    ]
    return nativeChatTurnFoldRow(
      { id: `m${n}`, role: 'assistant', blocks, timestamp: n, source: 'transcript' },
      't1',
      undefined
    )
  })
  return (
    nativeChatTurnFold({ rows, settledTurnKeys: new Set(['t1']), expandedTurnKeys: new Set() })
      .foldedFailedToolCounts.get('t1') ?? 0
  )
}

const edit = (replace: string, by: string) => ({ path: FILE, changes: [{ replace, with: by }] })

describe('the mark of what a finished turn did not complete', () => {
  it('leaves out attempts that the same turn put right', () => {
    expect(
      mark(
        ['edit_document', edit('Expected guests: 40 people', 'Expected guests: 60 people'), false],
        ['edit_document', { path: FILE, changes: '[{"replace": "guests: 40 people"' }, false],
        ['read_file', { path: FILE }, true],
        ['edit_document', edit('guests: 40 people', 'guests: 60 people'), true]
      )
    ).toBe(0)
    // Written anew instead, named from the folder, or with arguments that were no proper JSON at first.
    expect(mark(['edit_file', { path: FILE, old_text: 'a b' }, false], ['write_file', { path: 'schedule.docx' }, true])).toBe(0)
    expect(mark(['create_document', '{"markdown": "x", ', false], ['create_document', { markdown: 'x' }, true])).toBe(0)
    expect(mark(['run_shell', { command: 'npm test' }, false], ['run_shell', { command: 'npm test' }, true])).toBe(0)
  })

  it('keeps every failure nobody put right', () => {
    const written: Call = ['write_file', { path: FILE }, true]
    // Before it, on another file, another change of the file, another command, and a file that should be gone.
    expect(mark(written, ['write_file', { path: FILE }, false])).toBe(1)
    expect(mark(['write_file', { path: 'D:\\company\\notice.txt' }, false], written)).toBe(1)
    expect(
      mark(
        ['edit_document', edit('Expected guests: 40 people', 'Expected guests: 60 people'), false],
        ['edit_document', edit('Opening hours of the library', 'Opening times'), true]
      )
    ).toBe(1)
    expect(mark(['run_shell', { command: 'npm test' }, false], ['run_shell', { command: 'dir' }, true])).toBe(1)
    expect(mark(['exec', { command: ['npm', 'test'] }, false], ['exec', { command: ['dir'] }, true])).toBe(1)
    expect(mark(['delete_file', { path: FILE }, false], written)).toBe(1)
    expect(mark(['browser_click', { ref: 'e1' }, false], ['browser_click', { ref: 'e2' }, true])).toBe(1)
  })
})
