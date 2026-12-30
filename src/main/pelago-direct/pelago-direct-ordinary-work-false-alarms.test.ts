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
    'ffmpeg -i a.mp4 b.mp3'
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
    'cd proj && npm run loop'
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
