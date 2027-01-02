// The commands as Codex recorded them in the test companies (names shortened).
import { describe, expect, it } from 'vitest'
import { asToldCalls } from './chat-command-calls'

const shell = (inner: string) =>
  asToldCalls({
    name: 'shell',
    input: { command: `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command ${inner}`, cwd: 'D:\\work' },
    output: '',
    failed: false
  }).map(({ name, input }) => [name, input])

describe('typed commands of an employee', () => {
  it('are told as the calls they stand for', () => {
    expect(shell('"pelago bot dispatch --to \u7cfb\u7edf\u90e8\u5458\u5de5 --title \\"\u6e05\u5355\uff08Excel\uff09\\" --body-file tmp/b.md"')).toEqual([
      ['delegation_dispatch', { to_bot: '\u7cfb\u7edf\u90e8\u5458\u5de5', title: '\u6e05\u5355\uff08Excel\uff09' }]
    ])
    expect(shell(`'pelago bot delegation accept --id D-bf70475472be43f7 --note "checked"'`)).toEqual([
      ['delegation_action', { action: 'accept', delegation_id: 'D-bf70475472be43f7', note: 'checked' }]
    ])
    expect(shell('"pelago bot report --delegation D-595a46200ca54356 --summary \\"Ready.\\" --deliverables \\"D:\\\\a b\\\\x.docx,D:\\\\y.md\\""')[0]?.[0]).toBe('delegation_report')
  })

  it('leave every other command, and a question for help, as they are', () => {
    for (const inner of [`'pelago bot dispatch --help'`, `'Get-ChildItem'`, `'pelago bot org tree'`]) {
      expect(shell(inner)[0]?.[0], inner).toBe('shell')
    }
  })

  it('name the files of a patch, without notes written only to be passed on', () => {
    const changes = [{ path: 'D:\\home\\chat-scratch\\604b\\body.md' }, { path: 'D:\\work\\plan.md' }]
    expect(asToldCalls({ name: 'apply_patch', input: { changes }, output: '', failed: false })).toMatchObject([
      { name: 'edit_file', input: { path: 'D:\\work\\plan.md' } }
    ])
  })
})
