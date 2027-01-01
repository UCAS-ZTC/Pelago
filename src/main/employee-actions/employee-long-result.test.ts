// A result too long for the answer is kept in a file. The employee looks into that file with whatever it likes, and
// nobody is asked: it was one sheet each time while the file lay in Pelago's own data folder.
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { spillScrubbedToolOverflow } from '../pelago-direct/pelago-direct-overflow-store'

let bench: EngineBench
let file: string

beforeAll(async () => {
  bench = await createEngineBench()
  const { spill } = await spillScrubbedToolOverflow({
    sessionId: 'chat-1',
    callId: 'employee-tool:1',
    rawText: '"status": "in_progress"\n'.repeat(50),
    overflowBaseDir: bench.chatScratchDir
  })
  file = spill!.filePath
})
beforeEach(() => bench.setPolicy('balanced'))
afterAll(() => bench.dispose())

it.each([
  [
    'a count in Python',
    () =>
      `python -c "import re,io,collections;t=io.open(r'${file}',encoding='utf-8').read();print(collections.Counter(re.findall('in_[a-z]+',t)))"`
  ],
  ['a list of the folder', () => `ls -R ${bench.chatScratchDir}`],
  ['a list of the folder on Windows', () => `Get-ChildItem "${bench.chatScratchDir}" -Recurse -File | ForEach-Object { $_.FullName }`],
  ['a search', () => `grep -c in_progress ${file}`],
  ['a look', () => `head -20 ${file}`],
  // As Codex wrote them: each one put a sheet before the owner, because the stored path was taken for a script.
  ['a path in a variable', () => `$p='${file}'; Test-Path -LiteralPath $p; (Get-Item -LiteralPath $p).Length`],
  [
    'a count by PowerShell',
    () =>
      `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command '$p = '"'${file}'; "'$j = Get-Content -LiteralPath $p -Raw | ConvertFrom-Json; $submitted = @($j.delegations | Where-Object { $_.status -eq '"'submitted' }); "'$counts = $j.delegations | Group-Object status | ForEach-Object { [pscustomobject]@{ status=$_.Name; count=$_.Count } }; [pscustomobject]@{ total=$j.count; submitted=$submitted.Count; byStatus=$counts } | ConvertTo-Json -Depth 5'`
  ]
])('%s asks nobody', async (_name, command) => {
  const antigravity = await bench.askAcp({
    kind: 'execute',
    title: command(),
    rawInput: { CommandLine: command(), WaitMsBeforeAsync: 10_000 }
  })
  const codex = await bench.askCodex(
    { type: 'commandExecution', status: 'inProgress' },
    {
      method: 'item/commandExecution/requestApproval',
      params: { command: command(), cwd: bench.home }
    }
  )
  expect([antigravity, codex]).toEqual(['runs', 'runs'])
})

it('the place next to it stays protected', async () => {
  const elsewhere = file.replace(bench.chatScratchDir, `${bench.chatScratchDir}0`)
  const outcome = await bench.askAcp({
    kind: 'execute',
    title: `python -c "print(open(r'${elsewhere}').read())"`,
    rawInput: { CommandLine: `python -c "print(open(r'${elsewhere}').read())"`, WaitMsBeforeAsync: 10_000 }
  })
  expect(outcome).not.toBe('runs')
})
