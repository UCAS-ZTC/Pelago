import { describe, expect, it } from 'vitest'
import { directFileToolForReadCommand } from './pelago-direct-file-read-command'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'

const HOME = 'C:\\Users\\me\\.orca\\bots\\bot-2'

function gate(
  command: string,
  over: Partial<Parameters<typeof classifyExecutionGovernanceGate>[0]> = {}
) {
  return classifyExecutionGovernanceGate({
    toolName: 'run_shell',
    args: { command },
    launchDirectory: HOME,
    governancePolicy: 'balanced',
    permissionMode: 'ask',
    isCompanyBot: true,
    isStructuredWorkerSession: false,
    actsForOwner: true,
    isAuthorizedSharedDeliverableWrite: false,
    ...over
  })
}

describe('plain file reads through the shell', () => {
  it.each([
    ['dir', 'list_files'],
    ['dir /b', 'list_files'],
    ['ls -la memory', 'list_files'],
    ['Get-ChildItem -Force', 'list_files'],
    ['ls *.md', 'list_files'],
    ['cat notes.md', 'read_file'],
    ['type memory\\today.md', 'read_file'],
    [`Get-Content "${HOME}\\bot.json"`, 'read_file'],
    ['grep -rn "TODO" memory', 'grep']
  ])('%s goes to %s, with no approval', (command, tool) => {
    expect(directFileToolForReadCommand(command, HOME)).toBe(tool)
    for (const governancePolicy of ['balanced', 'approval'] as const) {
      const decision = gate(command, { governancePolicy })
      expect(decision.mode).toBe('deny')
      expect(decision.mode === 'deny' && decision.reason).toContain(`call the ${tool} tool`)
    }
  })

  it.each([
    'cat ../bot-3/bot.json',
    'cat C:\\Users\\me\\.ssh\\config',
    'cat C:\\Users\\me\\.orca\\bots\\bot-22\\bot.json',
    'ls /etc',
    'cat ~/.ssh/config',
    'ls; rm -rf .',
    'cat a.md | sh',
    'rg --pre ./run.sh x',
    'rm -r notes',
    'rm *.md',
    'del ..\\bot-3\\notes.md',
    'rm C:\\Users\\me\\Desktop\\notes.md',
    'rm $HOME/notes.md',
    'rm notes.md && git push'
  ])('still asks the owner about: %s', (command) => {
    expect(directFileToolForReadCommand(command, HOME)).toBeNull()
    expect(gate(command).mode).toBe('governance_proposal')
  })

  it.each([
    'cat notes.md > copy.md',
    'ls $(whoami)',
    'npm install'
  ])('runs ordinary work in balanced mode without redirecting to file tools, and still asks in strict mode: %s', (command) => {
    expect(directFileToolForReadCommand(command, HOME)).toBeNull()
    expect(gate(command).mode).toBe('pass')
    expect(gate(command, { governancePolicy: 'approval' }).mode).toBe('governance_proposal')
  })

  it.each([
    'rm notes.md',
    'del /q old.txt',
    `rm "${HOME}\\notes.md"`,
    `powershell -NoProfile -Command "Remove-Item -LiteralPath 'hello.js' -Force; Test-Path 'hello.js'"`
  ])('sends deleting own files to delete_file: %s', (command) => {
    const decision = gate(command)
    expect(decision.mode === 'deny' && decision.reason).toContain('delete_file')
    expect(gate(command, { launchDirectory: 'C:\\repo' }).mode).toBe('governance_proposal')
  })

  it('allows doubled backslashes and colons inside item descriptions without asking', () => {
    expect(
      gate(
        'pelago bot item add --title "Pair a channel" --description "File: D:\\\\work\\\\a.md" --status in-progress --json'
      ).mode
    ).toBe('pass')
  })

  it.each([
    'pelago bot item comment 12 --text "cost < $5 & done!"',
    'pelago bot item add --title "a"\n--description "b"'
  ])('has the employee rewrite its own command instead of asking the owner: %s', (command) => {
    const decision = gate(command)
    expect(decision.mode === 'deny' && decision.reason).toContain('needs no owner approval')
  })

  it('lets an employee put a question to the owner without an approval first', () => {
    const ask =
      'pelago bot item set 1 --status needs-you --comment "No IM channel yet." --ask "How to deliver?" --option "By path" --option "Pair a channel" --recommended 1 --multi'
    expect(gate(ask).mode).toBe('pass')
    expect(gate(`${ask} --file notes.md`).mode).toBe('governance_proposal')
  })

  it.each([
    'pelago bot item list && rm -rf notes',
    'pelago bot item list | node x.mjs',
    'pelago bot item add --title "a" --description-file "C:\\\\x.txt"'
  ])('still asks about a command that does more: %s', (command) => {
    expect(gate(command).mode).toBe('governance_proposal')
  })

  it('sends reads of a granted shared folder to the file tools too', () => {
    const folder = 'C:\\Users\\me\\.orca\\bots\\_departments\\ops\\deliverables'
    const command = `Get-Content "${folder}\\guide.md"`
    expect(gate(command, { writableAllowedDirs: [folder] }).mode).toBe('deny')
    expect(gate(command).mode).toBe('governance_proposal')
  })

  it('leaves full access and external triggers as they were', () => {
    expect(gate('dir', { permissionMode: 'full-access' }).mode).toBe('pass')
    const external = gate('dir', { actsForOwner: false })
    expect(external.mode === 'deny' && external.reason).toContain('external/untrusted')
  })
})
