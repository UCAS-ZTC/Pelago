import { expect, it } from 'vitest'
import { toolEntranceChoice } from './pelago-tool-entrance-choice'
import { toolEntranceCallOf, unwrapToolUse } from './pelago-tool-entrance'

it('reads what `use_tool` was asked for, in every form models write it', () => {
  const undo = { name: 'undo_file_change', args: { path: 'a.docx' } }
  const forms: Record<string, unknown>[] = [
    { name: 'undo_file_change', arguments: { path: 'a.docx' } },
    { name: ' undo_file_change ', arguments: '{"path":"a.docx"}' },
    { name: 'mcp__pelago__undo_file_change', arguments: { path: 'a.docx' } },
    { name: 'undo_file_change', path: 'a.docx' }
  ]
  for (const form of forms) {
    expect(unwrapToolUse('use_tool', form)).toEqual(undo)
  }
  expect(unwrapToolUse('web_search', { query: 'x' })).toEqual({ name: 'web_search', args: { query: 'x' } })
  for (const form of [{}, { name: '', arguments: {} }, { name: 'x', arguments: '[1]' }, { name: 'x', arguments: 'no' }]) {
    expect(unwrapToolUse('use_tool', form)).toBeNull()
  }
})

it('shows the tool that was used, and leaves other servers and unknown names alone', () => {
  const given = { name: 'undo_file_change', arguments: { path: 'a.docx' } }
  expect(toolEntranceCallOf('pelago', 'use_tool', given)).toEqual({ tool: 'undo_file_change', args: { path: 'a.docx' } })
  expect(toolEntranceCallOf('pelago', 'find_tools', { query: 'x' })).toEqual({ tool: 'find_tools', args: { query: 'x' } })
  expect(toolEntranceCallOf('shop', 'use_tool', given)).toBeNull()
  expect(toolEntranceCallOf('pelago', 'use_tool', { name: 'run_shell', arguments: {} })).toBeNull()
})

it('follows a new default unless the owner chose by hand', () => {
  const on = { toolEntranceEnabled: true }
  const off = { toolEntranceEnabled: false }
  // New company, and one whose file holds the `false` that every save wrote.
  for (const saved of [null, {}, off]) {
    expect(toolEntranceChoice(saved, false)).toEqual(off)
    expect(toolEntranceChoice(saved, true)).toEqual(on)
  }
  const keptOff = { ...off, toolEntranceChosen: true }
  expect(toolEntranceChoice(keptOff, true)).toEqual(keptOff)
  // Switched on while the default was off: by hand.
  expect(toolEntranceChoice(on, false)).toEqual({ ...on, toolEntranceChosen: true })
  expect(toolEntranceChoice(on, true)).toEqual(on)
})
