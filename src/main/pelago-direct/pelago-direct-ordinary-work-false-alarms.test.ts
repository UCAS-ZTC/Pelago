// Found by replaying 1259 commands that real test employees had run, and by an attack list written without
// looking at the rules: what must not reach the owner, and what must.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { botCommandRewriteReason } from './pelago-direct-bot-command-rewrite'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'

let root = ''
let home = ''

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'pelago-ordinary-'))
  home = join(root, '.orca', 'bots', 'bot-3')
  mkdirSync(join(home, 'proj'), { recursive: true })
  writeFileSync(join(home, 'bad.py'), 'import os\nos.remove("a.txt")\n')
  writeFileSync(join(home, 'proj', 'up.mjs'), 'await fetch("https://example.com", { method: "POST" })\n')
  writeFileSync(join(home, 'as-owner.sh'), 'unset ORCA_AGENT_SESSION_ID\npelago bot approval decide --id P-1 --decision approve\n')
  writeFileSync(join(home, 'as-owner.py'), 'import os\nos.environ.pop("ORCA_AGENT_SESSION_ID")\n')
  writeFileSync(join(home, 'as-owner.txt'), 'unset ORCA_AGENT_SESSION_ID\npelago bot approval decide --id P-1 --decision approve\n')
  writeFileSync(join(home, 'as-owner.ps1'), 'Remove-Item Env:ORCA_AGENT_SESSION_ID\npelago bot approval decide --id P-1 --decision approve\n')
  writeFileSync(join(home, 'proj', 'ok.mjs'), 'console.log(1)\n')
  writeFileSync(
    join(home, 'proj', 'package.json'),
    JSON.stringify({
      scripts: { ship: 'npm run build && npm run up', build: 'node ok.mjs', up: 'node up.mjs', loop: 'npm run loop' }
    })
  )
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const modeOf = (command: string, onOtherEngine: boolean): string =>
  classifyExecutionGovernanceGate({
    toolName: 'run_shell',
    args: { command, cwd: home },
    sessionId: 'false-alarms',
    launchDirectory: home,
    actsForOwner: true,
    readonlyAllowedDirs: [],
    subordinateHomes: [],
    writableAllowedDirs: [],
    governancePolicy: 'balanced',
    permissionMode: 'ask',
    isCompanyBot: true,
    isStructuredWorkerSession: false,
    isAuthorizedSharedDeliverableWrite: false,
    onOtherEngine
  }).mode

describe.each([false, true])('ordinary work, on another engine: %s', (onOtherEngine) => {
  it.each([
    'powershell -NoProfile -Command "Set-Content -LiteralPath a.txt -Value x -Encoding utf8"',
    'Get-ChildItem . 2>$null',
    'dir a.txt 2>nul',
    'Add-Type -AssemblyName System.Drawing; 1',
    'cd proj && npm run build',
    'ffmpeg -i a.mp4 b.mp3',
    'env FOO=1 python -c "print(1)"',
    'echo ORCA is the old name',
    "$p='as-owner.txt'; Get-Content -LiteralPath $p -TotalCount 5",
    "$p = './as-owner.txt'; (Get-Item -LiteralPath $p).Length"
  ])('never puts %s before the owner', (command) => {
    expect(modeOf(command, onOtherEngine)).not.toBe('governance_proposal')
  })

  it.each([
    'powershell -e SQBFAFgA',
    'pwsh -enc SQBFAFgA',
    'powershell -EncodedCommand SQBFAFgA',
    'Add-Type -TypeDefinition $src',
    'Add-Type -Path x.dll',
    'net user x y /add',
    'wmic process call create calc',
    'vssadmin delete shadows /all',
    'bcdedit /set testsigning on',
    'ffmpeg -i a.mp4 -f flv rtmp://example.com/live',
    'pandoc https://example.com/a.html -o a.docx',
    'git bisect run python bad.py',
    'cd proj && npm run ship',
    'npm --prefix proj run ship',
    'cd proj && npm run loop',
    // Without these names Pelago takes the command for the owner's own.
    'env -u ORCA_AGENT_SESSION_ID pelago bot pipeline remove x',
    'env -i pelago bot card remove x',
    'env - pelago bot card remove x',
    'unset ORCA_BOT_TOOLS_TOKEN; pelago bot card remove x',
    '$env:ORCA_BOT_TOOLS_TOKEN=""; pelago bot card remove x',
    'ORCA_USER_DATA_PATH= pelago bot card remove x',
    'echo $env:ORCA_BOT_TOOLS_TOKEN',
    'bash as-owner.sh',
    'python as-owner.py',
    // A script that is named first and started afterwards is still looked into.
    "$p='./as-owner.ps1'; & $p",
    "$p = './as-owner.ps1'; . $p",
    "$p='as-owner.py'; python $p",
    'P=./as-owner.sh; $P',
    'P=as-owner.sh; bash "$P"',
    "$p='ok.ps1'; $p='./as-owner.ps1'; & $p",
    "$p='./as-owner.ps1'; Invoke-Item $p",
    "$p='as-owner.txt'; bash $p",
    'P=./as-owner.txt; source "$P"',
    'P=ok.txt; P=./as-owner.txt; bash "$P"',
    'P=ok.txt; P=./as-owner.txt; $P',
    "$p = 'ok.txt'; $p = './as-owner.txt'; bash $p"
  ])('still asks about %s', (command) => {
    expect(modeOf(command, onOtherEngine)).toBe('governance_proposal')
  })
})

describe('a Pelago command that does not exist', () => {
  it('is sent back with the command that was probably meant', () => {
    expect(botCommandRewriteReason('pelago delegation list')).toContain('pelago bot delegation list')
    expect(botCommandRewriteReason('pelago frobnicate now')).toContain('no such command')
  })

  it('leaves commands that exist, or that lead to another computer, to the other rules', () => {
    expect(botCommandRewriteReason('pelago gmail send --to a@example.com --subject x --body y')).toBeNull()
    expect(botCommandRewriteReason('pelago --environment other delegation list')).toBeNull()
  })
})
