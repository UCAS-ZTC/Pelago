import { expect, it } from 'vitest'
import { codexItemAction, innerCodexCommand, readCodexEmployeeAction } from './codex-employee-action-reader'

it('takes a command out of the shell Codex starts, or leaves it whole', () => {
  expect(innerCodexCommand("/bin/zsh -lc 'pelago bot list'")).toBe('pelago bot list')
  expect(innerCodexCommand("bash -lc 'echo '\\''a'\\'''")).toBe("echo 'a'")
  expect(
    innerCodexCommand(`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command 'pelago bot list'`)
  ).toBe('pelago bot list')
  expect(innerCodexCommand('powershell.exe -Command "git status"')).toBe('git status')
  // As codex-cli 0.180 writes it on Windows once the command has quotes of its own.
  expect(
    innerCodexCommand(
      String.raw`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "pelago bot doc write --file \"D:\\bots\\a b\\x.docx\" --json"`
    )
  ).toBe(String.raw`pelago bot doc write --file "D:\bots\a b\x.docx" --json`)
  expect(
    innerCodexCommand(
      String.raw`pwsh.exe -NoProfile -c "pelago bot doc write --file \"D:\\bots\\x.docx\" --from \"D:\\bots\\x.md\" --json"`
    )
  ).toBe(String.raw`pelago bot doc write --file "D:\bots\x.docx" --from "D:\bots\x.md" --json`)
  expect(
    innerCodexCommand(
      String.raw`cmd /c "pelago bot doc write --file \"D:\\bots\\x.docx\" --from \"D:\\bots\\x.md\" --json"`
    )
  ).toBe(String.raw`pelago bot doc write --file "D:\bots\x.docx" --from "D:\bots\x.md" --json`)
  expect(innerCodexCommand(`"C:\\Windows\\System32\\cmd.exe" /d /s /c "pelago bot list"`)).toBe(
    'pelago bot list'
  )
  expect(innerCodexCommand(`pwsh.exe -Command '$p='"'a'; b"`)).toBe("$p='a'; b")
  for (const whole of [
    'powershell.exe -Command "$x = 1; rm a"',
    'powershell.exe -Command "a" "b"',
    `powershell.exe -Command 'a' ; rm b`,
    'powershell.exe -EncodedCommand AAAA',
    'cmd /c "pelago bot list" & del x',
    'cmd /c "pelago bot item add --title %COMSPEC%"',
    'cmd /c "pelago bot item add --title a^&b"',
    'cmd /k "pelago bot list"',
    "bash -lc 'a' && rm b",
    'bash -lc "$x; rm b"',
    'python x.py'
  ]) {
    expect(innerCodexCommand(whole)).toBe(whole)
  }
})

const none = new Map()
const command = (params: Record<string, unknown>) =>
  readCodexEmployeeAction({ method: 'item/commandExecution/requestApproval', params }, none)?.action

it('reads commands, and calls wider access unclear', () => {
  expect(command({ command: 'ls', cwd: '/h' })).toEqual({ kind: 'command', command: 'ls', cwd: '/h' })
  expect(command({ command: 'ls', networkApprovalContext: { host: 'x.com' } })?.kind).toBe('unclear')
  expect(command({ command: ['rm', 'x'] })?.kind).toBe('unclear')
  expect(command({})?.kind).toBe('unclear')
})

it('reads patches from the item they were announced with', () => {
  const running = new Map([
    [
      'i1',
      {
        type: 'fileChange',
        changes: [
          { path: '/h/a.md', kind: { type: 'update', move_path: '/h/b.md' } },
          { path: '/h/c.md', kind: { type: 'delete' } }
        ]
      }
    ]
  ])
  const ask = (params: Record<string, unknown>) =>
    readCodexEmployeeAction({ method: 'item/fileChange/requestApproval', params }, running)?.action
  expect(ask({ itemId: 'i1' })).toEqual({
    kind: 'several',
    actions: [
      {
        kind: 'several',
        actions: [
          { kind: 'write', paths: ['/h/b.md'], wholeFile: true },
          { kind: 'delete', paths: ['/h/a.md'] }
        ]
      },
      { kind: 'delete', paths: ['/h/c.md'] }
    ]
  })
  expect(ask({ itemId: 'i1', grantRoot: '/h' })?.kind).toBe('unclear')
  expect(ask({ itemId: 'unknown' })?.kind).toBe('unclear')
})

it('names an outside tool only when one call can be meant', () => {
  const params = {
    serverName: 'shop',
    message: 'Allow shop to run list_orders?',
    _meta: { codex_approval_kind: 'mcp_tool_call' }
  }
  const call = { type: 'mcpToolCall', server: 'shop', tool: 'list_orders', arguments: { a: 1 } }
  const ask = (running: Map<string, Record<string, unknown>>) =>
    readCodexEmployeeAction({ method: 'mcpServer/elicitation/request', params }, running)?.action
  expect(ask(new Map([['1', call]]))).toEqual({
    kind: 'tool',
    server: 'shop',
    tool: 'list_orders',
    args: { a: 1 }
  })
  expect(ask(new Map([['1', call], ['2', call]]))?.kind).toBe('unclear')
  expect(codexItemAction({ type: 'reasoning' })).toBeNull()
})

it('reads a word that changes its quotes, as Codex writes a command with both kinds in it', () => {
  // As it came: the employee looks into its own long result, and the owner was asked about it.
  const asWritten = String.raw`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command '$p='"'D:\\w\\result-40.txt'; (Get-Item -LiteralPath "'$p).Length; ($raw = Get-Content -LiteralPath $p -Raw).Length; ($raw | Where-Object { $_ -match '"'\"status\":' }).Count"`
  expect(innerCodexCommand(asWritten)).toBe(
    String.raw`$p='D:\w\result-40.txt'; (Get-Item -LiteralPath $p).Length; ($raw = Get-Content -LiteralPath $p -Raw).Length; ($raw | Where-Object { $_ -match '"status":' }).Count`
  )
})

it.each([
  `pwsh.exe -Command 'a='"'x' $(whoami)"`,
  `pwsh.exe -Command "it's $HOME and it's"`,
  "pwsh.exe -Command 'a'\x60whoami\x60'b'",
  `pwsh.exe -Command 'a'$HOME'b'`
])('leaves a command alone when a shell would put something in: %s', (command) => {
  expect(innerCodexCommand(command)).toBe(command)
})

it("does not take Codex's own words about a rule for the purpose of a command", () => {
  const purposeOf = (reason: string): unknown =>
    readCodexEmployeeAction(
      {
        method: 'item/commandExecution/requestApproval',
        params: { itemId: 'i1', command: 'git push', reason }
      },
      new Map()
    )?.action
  expect(purposeOf('`git push` requires approval by policy')).toEqual({ kind: 'command', command: 'git push' })
  expect(purposeOf('Hand in the report')).toMatchObject({ purpose: 'Hand in the report' })
})
