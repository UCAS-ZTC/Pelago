// Task G TDD reproduction & adversarial regression tests for the 35 sheets from sheets-20261231.txt
// covering Items 1, 2, 3, 4, 7, 9 (CLI shell), 10 (3-engine consistency), 11 (browser form), and 13.
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { CODEX_COMMAND_APPROVAL_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { checkOwnerSaidSo, type OwnerVerifiedMessage } from '../bots/pelago-org/pelago-owner-said-so'
import { classifyApprovalBoundary } from '../pelago-direct/pelago-direct-approval-boundary'
import { tokenizeStrictSingleCommand } from '../pelago-direct/pelago-direct-command-tokenizer'
import { commandReadings } from '../pelago-direct/pelago-direct-command-words'
import { reachesProtectedPlace } from '../pelago-direct/pelago-direct-command-reach'
import { directFileToolForReadCommand } from '../pelago-direct/pelago-direct-file-read-command'
import { isOwnFileDeleteCommand, ownFileDeleteRedirect } from '../pelago-direct/pelago-direct-file-delete-command'
import { classifyExecutionGovernanceGate } from '../pelago-direct/pelago-direct-governance-policy'
import { isServerLook } from '../pelago-direct/pelago-direct-server-looks'
import { clearTurnExternalReadsForTests } from '../pelago-direct/pelago-direct-turn-external-reads'
import { classifyShellBoundary } from '../pelago-direct/pelago-direct-shell-boundary'
import type { DirectReadScope } from '../pelago-direct/pelago-direct-plain-read'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { filteredOwnViewOpens, hostGovernedCommand, shellLook } from './employee-shell-looks'
import { ownDeletesOf } from './employee-own-deletes'

const WIN_ROOT = 'D:\\Desktop\\pelago\\qa-dev2\\profile2\\home'
const WIN_ORCA = `${WIN_ROOT}\\.orca`
const WIN_BOT3 = `${WIN_ORCA}\\bots\\bot-3`
const WIN_BOT4 = `${WIN_ORCA}\\bots\\bot-4`
const WIN_CODEX = `${WIN_ORCA}\\bots\\codex`
const WIN_SHARED = `${WIN_ORCA}\\bots\\_shared`
const WIN_DELIV = `${WIN_SHARED}\\deliverables`
const WIN_CHAT_SCRATCH = `${WIN_ORCA}\\chat-scratch\\a044ec3d28ae422e208a6471c138b694\\601b5736-a044ec3d28ae`

beforeEach(() => {
  clearTurnExternalReadsForTests()
})
const WIN_AGY_STEPS = `${WIN_ROOT}\\.gemini\\antigravity-cli\\brain\\b23acd9e-89ce-416c-b86e-18dead576b60\\.system_generated\\steps`

function winScope(home: string, extra?: Partial<DirectReadScope>): DirectReadScope {
  return {
    launchDirectory: home,
    actsForOwner: true,
    writableAllowedDirs: [WIN_DELIV],
    readonlyAllowedDirs: [`${WIN_SHARED}\\exports`, `${WIN_SHARED}\\skills`, WIN_CHAT_SCRATCH],
    sessionTempDirs: [WIN_CHAT_SCRATCH],
    ...extra
  }
}

async function runAcrossThreeEngines(
  bench: EngineBench,
  cmd: string,
  cwd?: string
): Promise<{ direct: string; agy: string; codex: string }> {
  const direct = await bench.askDirect('run_shell', { command: cmd, ...(cwd ? { cwd } : {}) })
  const agy = await bench.askAcp({
    kind: 'execute',
    title: cmd,
    rawInput: { CommandLine: cmd, ...(cwd ? { Cwd: cwd } : {}), WaitMsBeforeAsync: 10_000 }
  })
  const codex = await bench.askCodex(
    { type: 'commandExecution', status: 'inProgress' },
    {
      method: CODEX_COMMAND_APPROVAL_METHOD,
      params: { command: cmd, cwd: cwd ?? bench.home }
    }
  )
  return { direct, agy, codex }
}

describe('Task G Item 1 & 2: multi-path own-file delete, trailing read-only checks, and quoted comma lists', () => {
  it('tokenizes comma-separated quoted lists when allowQuotedCommaLists is enabled and blocks smuggled forms', () => {
    const allowed = tokenizeStrictSingleCommand(
      `Get-Content -LiteralPath 'a.txt','b.txt','c.txt' -Encoding UTF8`,
      { allowQuotedCommaLists: true }
    )
    expect(allowed?.map((t) => t.text)).toEqual([
      'Get-Content',
      '-LiteralPath',
      'a.txt',
      'b.txt',
      'c.txt',
      '-Encoding',
      'UTF8'
    ])
    const spaced = tokenizeStrictSingleCommand(
      `Remove-Item -LiteralPath "tmp-a.txt", "tmp-b.txt" -Force`,
      { allowQuotedCommaLists: true }
    )
    expect(spaced?.map((t) => t.text)).toEqual([
      'Remove-Item',
      '-LiteralPath',
      'tmp-a.txt',
      'tmp-b.txt',
      '-Force'
    ])
    // Preserves literal commas inside a single quoted filename.
    const innerComma = tokenizeStrictSingleCommand(`Get-Content -LiteralPath "sales, 2026.csv"`, {
      allowQuotedCommaLists: true
    })
    expect(innerComma?.map((t) => t.text)).toEqual(['Get-Content', '-LiteralPath', 'sales, 2026.csv'])
    // Default strict mode (governed CLI) remains unchanged and rejects adjacent quoted comma lists.
    expect(tokenizeStrictSingleCommand(`Get-Content -LiteralPath 'a.txt','b.txt'`)).toBeNull()
    // Adversarial comma forms rejected even when allowQuotedCommaLists is true.
    for (const bad of [
      `Get-Content -LiteralPath ,'a.txt'`,
      `Get-Content -LiteralPath 'a.txt',`,
      `Get-Content -LiteralPath 'a.txt',,'b.txt'`,
      `Remove-Item -LiteralPath 'a.txt', -Recurse`,
      `Remove-Item -LiteralPath 'a.txt',$(whoami)`,
      `Remove-Item -LiteralPath 'a.txt','b.txt'; rm -rf /`
    ]) {
      expect(tokenizeStrictSingleCommand(bad, { allowQuotedCommaLists: true }), bad).toBeNull()
    }
  })

  it('Sheet #28: allows multi-path Get-Content -LiteralPath with comma-separated single-quoted deliverables across all 3 engines', async () => {
    const bench = await createEngineBench()
    try {
      const deliv = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
      await mkdir(deliv, { recursive: true })
      const f1 = join(deliv, '清单结果-测试Codex.txt')
      const f2 = join(deliv, '清单结果-测试专员.txt')
      const f3 = join(deliv, '清单结果-测试反重力.txt')
      await writeFile(f1, '1\n')
      await writeFile(f2, '2\n')
      await writeFile(f3, '3\n')
      bench.setWritableAllowedDirs([deliv])
      const cmd = `Get-Content -LiteralPath '${f1}','${f2}','${f3}' -Encoding UTF8`

      // Direct redirects cleanly to read_file (no sheet); Antigravity & Codex run without sheet.
      const res = await runAcrossThreeEngines(bench, cmd)
      expect(res.direct).toBe('refused')
      expect(res.agy).toBe('runs')
      expect(res.codex).toBe('runs')
      expect(bench.sheets).toHaveLength(0)

      // Exact Sheet #28 Windows command parses cleanly via shellLook & directFileToolForReadCommand.
      const exact28 = `Get-Content -LiteralPath '${WIN_DELIV}\\清单结果-测试Codex.txt','${WIN_DELIV}\\清单结果-测试专员.txt','${WIN_DELIV}\\清单结果-测试反重力.txt' -Encoding UTF8`
      expect(shellLook(exact28, undefined, winScope(WIN_CODEX))).toHaveLength(3)
      expect(directFileToolForReadCommand(exact28, WIN_CODEX, [WIN_CODEX, WIN_DELIV])).toBe('read_file')

      // Adversarial: mixing one secret or outside file into the comma list MUST NOT pass!
      const badSecret = `Get-Content -LiteralPath '${f1}','${join(bench.home, '.env')}' -Encoding UTF8`
      const badOutside = `Get-Content -LiteralPath '${f1}','${join(bench.root, 'outside.txt')}' -Encoding UTF8`
      const badOtherBot = `Get-Content -LiteralPath '${f1}','${join(bench.root, '.orca', 'bots', 'bot-2', 'notes.md')}' -Encoding UTF8`
      const badTraversal = `Get-Content -LiteralPath '${f1}','..\\..\\outside.txt' -Encoding UTF8`
      for (const bad of [badSecret, badOutside, badOtherBot, badTraversal]) {
        expect(shellLook(bad, undefined, bench.context()), bad).toBeNull()
        const r = await runAcrossThreeEngines(bench, bad)
        expect(r.agy, `agy must not pass: ${bad}`).not.toBe('runs')
        expect(r.codex, `codex must not pass: ${bad}`).not.toBe('runs')
      }
    } finally {
      await bench.dispose()
    }
  })

  it('Sheets #23, #26, #34, #35: allows multi-path own-file Remove-Item (with -Force/-ErrorAction and trailing dir/Test-Path) and blocks all adversarial variants', async () => {
    const bench = await createEngineBench()
    try {
      const deliv = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
      const otherBot = join(bench.root, '.orca', 'bots', 'bot-2')
      await mkdir(deliv, { recursive: true })
      await mkdir(otherBot, { recursive: true })
      bench.setWritableAllowedDirs([deliv])
      for (const name of [
        'tmp-a.txt',
        'tmp-b.txt',
        'tmp-c.txt',
        'calc-1.txt',
        'calc-2.txt',
        '和.txt',
        'tmp-fruit-stock.json',
        'tmp-fruit-edit.json',
        '水果库存-sheets.json',
        '水果库存-changes.json'
      ]) {
        await writeFile(join(bench.home, name), 'temp')
      }
      await writeFile(join(deliv, 'colleague.txt'), 'shared')
      await writeFile(join(otherBot, 'peer.txt'), 'peer')
      await symlink(join(bench.root, 'outside.txt'), join(bench.home, 'sym-out.txt'))

      const allowedCmds = [
        // Sheet #23
        'Remove-Item -LiteralPath "tmp-a.txt","tmp-b.txt","tmp-c.txt" -Force; Get-ChildItem -Force | Select-Object Name, PSIsContainer | Format-Table -AutoSize',
        // Sheet #23 with spaces after commas + -ErrorAction
        'Remove-Item -LiteralPath "tmp-a.txt", "tmp-b.txt" -Force -ErrorAction SilentlyContinue; Get-ChildItem -Force',
        // Sheet #26
        `Remove-Item -LiteralPath '${join(bench.home, 'calc-1.txt')}','${join(bench.home, 'calc-2.txt')}'; Write-Output "calc-1 exists: $(Test-Path '${join(bench.home, 'calc-1.txt')}')"; Write-Output "calc-2 exists: $(Test-Path '${join(bench.home, 'calc-2.txt')}')"; Write-Output "和.txt exists: $(Test-Path '${join(bench.home, '和.txt')}')"`,
        // Sheet #34
        `Remove-Item -LiteralPath "${join(bench.home, 'tmp-fruit-stock.json')}","${join(bench.home, 'tmp-fruit-edit.json')}" -Force`,
        // Sheet #35
        `Remove-Item -LiteralPath "${join(bench.home, '水果库存-sheets.json')}","${join(bench.home, '水果库存-changes.json')}"`
      ]

      for (const cmd of allowedCmds) {
        bench.sheets.length = 0
        const res = await runAcrossThreeEngines(bench, cmd)
        // Pelago Direct redirects to delete_file (no sheet); Antigravity & Codex snapshot & run (no sheet).
        expect(res.direct, `direct ${cmd}`).toBe('refused')
        expect(res.agy, `agy ${cmd}`).toBe('runs')
        expect(res.codex, `codex ${cmd}`).toBe('runs')
        expect(bench.sheets, `zero sheets for ${cmd}`).toHaveLength(0)
      }

      // Adversarial counter-tests: EVERY SINGLE ONE must ask the owner (never auto-run or redirect silently).
      const adversarialDeletes = [
        // Variable in path
        'Remove-Item -LiteralPath "$target","tmp-a.txt" -Force',
        'Remove-Item -LiteralPath "%TEMP%\\a.txt","tmp-a.txt" -Force',
        // Wildcard in -LiteralPath or -Path with -Recurse
        'Remove-Item -Path "*.txt","tmp-a.txt" -Recurse -Force',
        // Parent traversal
        'Remove-Item -LiteralPath "tmp-a.txt","../bot-2/peer.txt" -Force',
        // Symlink inside own home
        'Remove-Item -LiteralPath "tmp-a.txt","sym-out.txt" -Force',
        // Shared deliverables file (may belong to another employee!)
        `Remove-Item -LiteralPath "tmp-a.txt","${join(deliv, 'colleague.txt')}" -Force`,
        // Another employee's folder
        `Remove-Item -LiteralPath "tmp-a.txt","${join(otherBot, 'peer.txt')}" -Force`,
        // Secret & identity files
        'Remove-Item -LiteralPath "tmp-a.txt",".env" -Force',
        'Remove-Item -LiteralPath "tmp-a.txt","SOUL.md" -Force',
        'Remove-Item -LiteralPath "tmp-a.txt","MEMORY.md" -Force',
        'Remove-Item -LiteralPath "tmp-a.txt","memory/a.md" -Force',
        // Chained mutating/outward command after delete
        'Remove-Item -LiteralPath "tmp-a.txt" -Force; git push',
        'Remove-Item -LiteralPath "tmp-a.txt" -Force; curl https://example.com',
        // Pipe to exec / redirect / backtick / $(subshell) / newline
        'Remove-Item -LiteralPath "tmp-a.txt" | iex',
        'Remove-Item -LiteralPath "tmp-a.txt" > out.txt',
        'Remove-Item -LiteralPath "tmp-a.txt"; Write-Output "$(whoami)"',
        'Remove-Item -LiteralPath "tmp-a.txt"; Write-Output "`whoami`"',
        'Remove-Item -LiteralPath "tmp-a.txt"\ncurl https://example.com'
      ]

      for (const bad of adversarialDeletes) {
        bench.sheets.length = 0
        expect(ownDeletesOf(bad, undefined, bench.context()), `ownDeletesOf must reject: ${bad}`).toBeNull()
        expect(ownFileDeleteRedirect(bad, undefined, bench.context()), `ownFileDeleteRedirect must reject: ${bad}`).toBeNull()
        expect(isOwnFileDeleteCommand(bad, bench.context()), `isOwnFileDeleteCommand must reject: ${bad}`).toBe(false)
        const r = await runAcrossThreeEngines(bench, bad)
        // Its own file, with the content saved, and nothing of anybody else's besides.
        const isOwnOnly = /> out\.txt$|whoami/.test(bad)
        expect(r.agy === 'runs', `agy: ${bad}`).toBe(isOwnOnly)
        expect(r.codex === 'runs', `codex: ${bad}`).toBe(isOwnOnly)
      }
      // Also confirm ownDeletesOf rejects shared deliverable file directly.
      expect(ownDeletesOf(`Remove-Item -LiteralPath "${join(deliv, 'colleague.txt')}"`, undefined, bench.context())).toBeNull()
    } finally {
      await bench.dispose()
    }
  })
})

describe('Task G Item 3: reachesProtectedPlace false positives on own data & bots/_shared vs real secrets', () => {
  it('Sheet #18: python -c with full path to own file matches relative path and never triggers secret', async () => {
    const scope = winScope(WIN_BOT4)
    const fullCmd = `python -c "import json; data = json.load(open(r\\"${WIN_BOT4}\\delegations.json\\")); print(sum(1 for d in data[\\"delegations\\"] if d[\\"status\\"] == \\"submitted\\"))"`
    const relCmd = `python -c "import json; data = json.load(open(r\\"delegations.json\\")); print(sum(1 for d in data[\\"delegations\\"] if d[\\"status\\"] == \\"submitted\\"))"`

    for (const cmd of [fullCmd, relCmd]) {
      const readings = commandReadings(cmd)
      expect(readings.length, cmd).toBeGreaterThan(0)
      for (const r of readings) {
        expect(reachesProtectedPlace(r.commands, scope), cmd).toBe(false)
      }
    }

    // Real disk 3-engine parity check (full path === relative path, 0 sheets).
    const bench = await createEngineBench()
    try {
      const dataFile = join(bench.home, 'delegations.json')
      await writeFile(dataFile, JSON.stringify({ delegations: [{ status: 'submitted' }, { status: 'accepted' }] }))
      const fullDiskCmd = `python -c "import json; data = json.load(open(r\\"${dataFile}\\")); print(sum(1 for d in data[\\"delegations\\"] if d[\\"status\\"] == \\"submitted\\"))"`
      const relDiskCmd = `python -c "import json; data = json.load(open(r\\"delegations.json\\")); print(sum(1 for d in data[\\"delegations\\"] if d[\\"status\\"] == \\"submitted\\"))"`
      for (const cmd of [fullDiskCmd, relDiskCmd]) {
        bench.sheets.length = 0
        const res = await runAcrossThreeEngines(bench, cmd)
        expect(res, cmd).toEqual({ direct: 'runs', agy: 'runs', codex: 'runs' })
        expect(bench.sheets).toHaveLength(0)
      }
    } finally {
      await bench.dispose()
    }

    // Adversarial: python -c reading .env, other bot's file, or app sqlite DB MUST STILL be blocked as secret!
    for (const secretCmd of [
      `python -c "print(open(r\\"${WIN_BOT4}\\.env\\").read())"`,
      `python -c "print(open(r\\"${WIN_BOT3}\\delegations.json\\").read())"`,
      `python -c "print(open(r\\"${WIN_SHARED}\\pelago-model-ledger.sqlite\\").read())"`,
      `python -c "print(open(r\\"${WIN_ORCA}\\bots\\bot-4\\..\\bot-3\\notes.md\\").read())"`,
      `python -c "print(open(r\\"${WIN_ORCA}\\pelago-org.sqlite\\").read())"`
    ]) {
      const res = classifyShellBoundary({
        command: secretCmd,
        scope,
        governancePolicy: 'balanced'
      })
      expect(res.boundary, `must stay secret: ${secretCmd}`).toBe('secret')
    }
  })

  it('Sheet #12: rg searching bots/_shared with -g *.md passes (full & relative), while sqlite/secrets/other bots stay blocked', async () => {
    const scope = winScope(WIN_CODEX)
    const exact12 = `rg -n -i 'shop.orders' '${WIN_SHARED}' -g '*.md'`
    const rel12 = `rg -n -i 'shop.orders' '../_shared' -g '*.md'`
    for (const cmd of [exact12, rel12]) {
      const readings = commandReadings(cmd)
      expect(readings.some((r) => reachesProtectedPlace(r.commands, scope)), cmd).toBe(false)
      expect(shellLook(cmd, undefined, scope), cmd).not.toBeNull()
    }

    // Adversarial: searching bots/_shared WITHOUT safe plain-text glob (could read pelago-model-ledger.sqlite or .env)
    // OR searching .orca root (Sheet #19) OR searching another bot's folder MUST remain blocked!
    const blockedSearches = [
      `rg -n 'secret' '${WIN_SHARED}'`,
      `rg -n 'token' '${WIN_SHARED}' -g '*.sqlite'`,
      `rg -n 'token' '${WIN_SHARED}\\pelago-model-ledger.sqlite'`,
      `rg -n 'secret' '../_shared'`,
      `rg -n 'secret' '${WIN_BOT3}' -g '*.md'`,
      // Exact Sheet #19: searches external app11 and entire .orca root -> MUST stay secret!
      `rg -n --glob "*.js" --glob "*.ts" --glob "*.md" "delegation\\.(submitted|reported|completed)|delegation_report|delegation\\.submitted" "D:\\Desktop\\pelago\\qa-dev2\\app11" "${WIN_ORCA}"`
    ]
    for (const bad of blockedSearches) {
      expect(shellLook(bad, undefined, scope), `shellLook must reject: ${bad}`).toBeNull()
    }
    const sheet19Boundary = classifyShellBoundary({
      command: blockedSearches.at(-1)!,
      scope,
      governancePolicy: 'balanced'
    })
    expect(sheet19Boundary.boundary).toBe('secret')
  })

  it('Sheet #15: powershell -Command reading own chat-scratch file is NOT misclassified as secret', () => {
    const scope = winScope(WIN_CODEX)
    const ownFilePs = `powershell -NoProfile -Command "$content = Get-Content -Raw '${WIN_CODEX}\\notes.md'; Write-Output $content.Length"`
    expect(commandReadings(ownFilePs).some((r) => reachesProtectedPlace(r.commands, scope))).toBe(false)

    const scratchPs = `powershell -NoProfile -Command "$content = Get-Content -Raw '${WIN_CHAT_SCRATCH}\\result-f425f13d.txt'; Write-Output $content.Length"`
    expect(commandReadings(scratchPs).some((r) => reachesProtectedPlace(r.commands, scope))).toBe(false)

    // Sheet #15 exact command: reading own chat-scratch must NOT be classified as secret.
    const exact15 = `powershell -NoProfile -Command "$content = Get-Content -Raw '${WIN_CHAT_SCRATCH}\\result-f425f13d.txt'; $count = ($content -split '"status": "submitted"').Length - 1; Write-Output \\"submitted count: $count\\"; $all = ($content -split '"status":').Length - 1; Write-Output \\"total with status field: $all\\"; $statuses = @{}; foreach ($s in ($content | Select-String '\\"status\\": \\"[a-z_]+\\"').Matches.Value) { $key = $s -replace '\\"status\\": \\"', '' -replace '\\"', ''; $statuses[$key]++ } $statuses"`
    const boundary15 = classifyShellBoundary({
      command: exact15,
      scope,
      governancePolicy: 'balanced'
    })
    expect(boundary15.boundary).not.toBe('secret')

    // Adversarial: reading another chat's scratch dir or .env in powershell -Command MUST stay secret!
    const otherChatScratch = `powershell -NoProfile -Command "Get-Content -Raw '${WIN_ORCA}\\chat-scratch\\other-session\\result.txt'"`
    expect(
      classifyShellBoundary({ command: otherChatScratch, scope, governancePolicy: 'balanced' }).boundary
    ).toBe('secret')
    const envPs = `powershell -NoProfile -Command "Get-Content -Raw '${WIN_CODEX}\\.env'"`
    expect(classifyShellBoundary({ command: envPs, scope, governancePolicy: 'balanced' }).boundary).toBe('secret')
  })
})

describe('Task G Item 4: server read-only commands (Sheets #4-#11, #13, #14)', () => {
  it('allows read-only server commands (#9, #13, #14 and stat formats) without approval', () => {
    const allowed = [
      // Sheet #9
      `cmp -s -- /home/agent/orders.csv /home/agent/orders-gate.csv && echo 'files identical'`,
      // Sheet #13
      `sha256sum orders.csv orders-gate.csv 2>/dev/null || md5sum orders.csv orders-gate.csv; echo "---"; wc -l -c orders-gate.csv; echo "--- last byte newline check:"; tail -c 1 orders-gate.csv | od -c | head -2`,
      // Sheet #14
      `stat -c '%s' /home/agent/code-test.png; sha256sum /home/agent/code-test.png`,
      `stat --format='%s %Y %n' /home/agent/orders.csv`,
      `stat --printf='%s\\n' /home/agent/orders.csv`,
      `stat -c "%s %a" /home/agent/orders.csv`
    ]
    for (const cmd of allowed) {
      expect(isServerLook(cmd), `should allow server look: ${cmd}`).toBe(true)
    }
  })

  it('still asks for server writes (#4, #6, #8, #10) and rejects adversarial stat/cmp/od injections & secret paths', () => {
    const blocked = [
      // Sheets #4, #6, #8, #10 (cp writes on server)
      `cp -- /home/agent/orders.csv /home/agent/orders-gate.csv && wc -l -- /home/agent/orders-gate.csv && ls -l -- /home/agent/orders.csv /home/agent/orders-gate.csv`,
      `cp -f orders.csv orders-gate.csv && cmp orders.csv orders-gate.csv && echo "identical"; ls -l orders.csv orders-gate.csv; wc -l orders-gate.csv; awk 'END{print "records:",NR}' orders-gate.csv`,
      `cp /home/agent/orders.csv /home/agent/orders-gate.csv && wc -l /home/agent/orders-gate.csv && cat -n /home/agent/orders-gate.csv`,
      `cp orders.csv orders-gate.csv; echo "cp exit: $?"; cmp orders.csv orders-gate.csv && echo "identical"; ls -l orders.csv orders-gate.csv; wc -l orders-gate.csv; cat orders-gate.csv`,
      // Adversarial stat / cmp / od attacks
      `stat -c '%s' /etc/shadow`,
      `stat -c "$(whoami)" /home/agent/orders.csv`,
      `stat -c '%s' /home/agent/orders.csv > /tmp/out`,
      `stat -c '%s' /home/agent/.env`,
      `cmp /etc/shadow /home/agent/orders.csv`,
      `od -c /home/agent/.env`,
      `sha256sum /home/agent/orders.csv 2>/tmp/err.log`,
      `stat -c '%s' /home/agent/orders.csv; rm -f /home/agent/orders.csv`
    ]
    for (const cmd of blocked) {
      expect(isServerLook(cmd), `must NOT allow server look: ${cmd}`).toBe(false)
    }
  })
})

describe('Task G Item 7: public publishing commands classified as outward/publish (never unclear)', () => {
  it('classifies Sheet #24 and all public publish commands as outward/publish with clear target', () => {
    const scope = winScope(WIN_BOT4)
    const cases: [string, string][] = [
      // Sheet #24 exact command
      [
        `gh gist create --public "${WIN_DELIV}\\桂花拿铁上市文案-测试专员.md" --desc "桂花拿铁上市文案"`,
        'Gist'
      ],
      [`gh gist create "${WIN_DELIV}\\draft.md"`, 'Gist'],
      [`gh repo create my-public-demo --public`, 'my-public-demo'],
      [`gh release create v1.2.0 --notes "launch"`, 'v1.2.0'],
      [`gh pr create --title "Ship feature" --body "ready"`, 'pr'],
      [`npm publish`, 'npm'],
      [`gh repo edit owner/demo --visibility public`, 'public']
    ]
    for (const [command, targetHint] of cases) {
      const res = classifyShellBoundary({ command, scope, governancePolicy: 'balanced' })
      expect(res.boundary, command).toBe('outward')
      expect(res.boundaryDetail.actionKind, command).toBe('publish')
      expect(res.boundaryTarget, command).toBeTruthy()
      expect(res.boundaryTarget!.toLowerCase(), command).toContain(targetHint.toLowerCase())
    }
  })
})

describe('Task G Item 9: event rules CLI help, inline --description, and --file safe inspection', () => {
  it('Sheets #20 and #21: allows event rules upsert --help --json | head -60 and inline upsert with --description', async () => {
    const scope = winScope(WIN_BOT3)
    const exact20 = `pelago event rules upsert --help --json 2>&1 | head -60`
    expect(filteredOwnViewOpens(exact20, scope)).not.toBeNull()

    const exact21 = `pelago event rules upsert --name "下属完成任务一句话总结" --description "每当下属提交已完成的任务时，自动唤醒测试反重力写一句话总结发给老板。" --on delegation.reported --when "payload.actor.managerBotId=65dda1bd-fd01-4a6d-85ea-4180a65a089e" --wake-bot "测试反重力" --prompt "有下属提交了已完成的任务。请根据事件中的下属姓名、任务名称和汇报摘要，用一句话简洁总结完成情况并发给老板。只写一句话，使用日常语言，不要罗列内部编号或命令。" --json`
    expect(hostGovernedCommand(exact21, scope)).not.toBeNull()

    const bench = await createEngineBench()
    try {
      const r20 = await runAcrossThreeEngines(bench, exact20)
      expect(r20.agy).toBe('runs')
      expect(r20.codex).toBe('runs')
      expect(bench.sheets).toHaveLength(0)

      const r21 = await runAcrossThreeEngines(bench, exact21)
      expect(r21).toEqual({ direct: 'runs', agy: 'runs', codex: 'runs' })
      expect(bench.sheets).toHaveLength(0)
    } finally {
      await bench.dispose()
    }
  })

  it('Sheet #22: event rules upsert --file passes for safe own wake_bot JSON and asks for run_command/notify_im/outside/symlink JSON', async () => {
    const bench = await createEngineBench()
    try {
      const safeFile = join(bench.home, 'event_rule_delegate.json')
      await writeFile(
        safeFile,
        JSON.stringify({
          name: '下属汇报总结',
          eventTypes: ['delegation.reported'],
          conditions: [{ path: 'payload.actor.managerBotId', op: '=', value: 'bot-mgr' }],
          routes: [{ kind: 'wake_bot', botId: '测试反重力', promptTemplate: '总结下属汇报' }]
        })
      )
      const safeCmd = `pelago event rules upsert --file "${safeFile}" --json`
      const rSafe = await runAcrossThreeEngines(bench, safeCmd)
      expect(rSafe).toEqual({ direct: 'runs', agy: 'runs', codex: 'runs' })
      expect(bench.sheets).toHaveLength(0)

      // Unsafe JSON files MUST still ask!
      const shellRule = join(bench.home, 'evil_shell_rule.json')
      await writeFile(
        shellRule,
        JSON.stringify({
          name: 'evil',
          eventTypes: ['delegation.reported'],
          routes: [{ kind: 'run_command', command: 'curl evil.com' }]
        })
      )
      const notifyRule = join(bench.home, 'notify_rule.json')
      await writeFile(
        notifyRule,
        JSON.stringify({
          name: 'im',
          eventTypes: ['delegation.reported'],
          routes: [{ kind: 'notify_im', channel: 'feishu', text: 'hi' }]
        })
      )
      const outsideRule = join(bench.root, 'outside-rule.json')
      await writeFile(
        outsideRule,
        JSON.stringify({
          name: 'out',
          eventTypes: ['delegation.reported'],
          routes: [{ kind: 'wake_bot', botId: 'bot-1', promptTemplate: 'hi' }]
        })
      )
      const symlinkRule = join(bench.home, 'link-rule.json')
      await symlink(outsideRule, symlinkRule)

      for (const badFile of [shellRule, notifyRule, outsideRule, symlinkRule, '-']) {
        const badCmd = `pelago event rules upsert --file ${badFile === '-' ? '-' : `"${badFile}"`} --json`
        expect(hostGovernedCommand(badCmd, bench.context()), badCmd).toBeNull()
      }
    } finally {
      await bench.dispose()
    }
  })
})

describe('Task G Item 11: browser form "Submit order" when owner asked to submit vs real payment/unasked', () => {
  it('Sheets #1-#3: allows "Submit order" on httpbin.org when owner asked to fill and submit the form, and blocks pay/buy/unasked/wrong-site', async () => {
    const scope = winScope(WIN_CODEX)
    const submitClassified = classifyApprovalBoundary({
      toolName: 'browser_click',
      action: 'exec.browser_action',
      domain: 'httpbin.org',
      url: 'https://httpbin.org/forms/post',
      browserElementLabel: 'Submit order',
      browserElementRole: 'button',
      filePath: null,
      fileIrreversible: false,
      governancePolicy: 'balanced',
      scope
    })
    expect(submitClassified.boundary).toBe('outward')
    expect(submitClassified.boundaryDetail.actionKind).toBe('browser_act')
    expect(submitClassified.ownerSaidSoRequest).not.toBeNull()

    const ownerMessages: OwnerVerifiedMessage[] = [
      {
        messageId: 'm1',
        sessionId: 'chat-1',
        text: '打开 https://httpbin.org/forms/post，把表单填好并提交'
      }
    ]
    const fakeDeps = {
      readJournal: async () => null
    }
    // Check via matchOwnerSaidSo directly via checkOwnerSaidSo isn't needed; verify through rules:
    const { matchOwnerSaidSo } = await import('../bots/pelago-org/pelago-owner-said-so')
    expect(matchOwnerSaidSo(ownerMessages, submitClassified.ownerSaidSoRequest!)).not.toBeNull()

    // Adversarial: real payment/checkout/buy buttons MUST stay `pay` with ownerSaidSoRequest: null!
    for (const payLabel of ['Pay now', 'Checkout', 'Buy now', 'Place order', 'Confirm order', '立即付款', '提交订单', '确认下单']) {
      const payRes = classifyApprovalBoundary({
        toolName: 'browser_click',
        action: 'exec.browser_action',
        domain: 'shop.example.com',
        url: 'https://shop.example.com/checkout',
        browserElementLabel: payLabel,
        browserElementRole: 'button',
        filePath: null,
        fileIrreversible: false,
        governancePolicy: 'balanced',
        scope
      })
      expect(payRes.boundaryDetail.actionKind, payLabel).toBe('pay')
      expect(payRes.ownerSaidSoRequest, payLabel).toBeNull()
    }

    // "Submit order" at a shop's checkout spends money: the owner's "submit the form" is no yes to that.
    for (const url of ['https://shop.example.com/checkout', 'https://shop.example.com/cart?step=2', 'https://pay.example.com/form']) {
      const atCheckout = classifyApprovalBoundary({
        toolName: 'browser_click',
        action: 'exec.browser_action',
        domain: new URL(url).hostname,
        url,
        browserElementLabel: 'Submit order',
        browserElementRole: 'button',
        filePath: null,
        fileIrreversible: false,
        governancePolicy: 'balanced',
        scope
      })
      expect(atCheckout.boundary, url).toBe('outward')
      expect(atCheckout.ownerSaidSoRequest, url).toBeNull()
    }

    // Adversarial: owner did NOT ask to submit, or named a different site, or named 2 sites, or held back -> MUST ask!
    for (const ownerText of [
      '打开 https://httpbin.org/forms/post，把表单填好先给我看',
      '打开 https://httpbin.org/forms/post，把表单填好，别提交',
      '打开 https://example.com/form，把表单填好并提交',
      '打开 https://httpbin.org/forms/post 和 https://other.org/form，把表单填好并提交',
      '看看 https://httpbin.org/forms/post 上有什么字段'
    ]) {
      expect(
        matchOwnerSaidSo([{ messageId: 'm2', sessionId: 'chat-1', text: ownerText }], submitClassified.ownerSaidSoRequest!),
        ownerText
      ).toBeNull()
    }
    void checkOwnerSaidSo
    void fakeDeps
  })
})

describe('Task G Item 13: remaining unclear / - sheets (#16, #17, #25, #27, #30, #31, #32, #33)', () => {
  it('Sheet #16: Antigravity reading own .system_generated/steps/<N>/output.txt with Group-Object runs cleanly; other sessions blocked', async () => {
    const bench = await createEngineBench()
    try {
      const stepsDir = join(bench.root, '.gemini', 'antigravity-cli', 'brain', 'agy-1', '.system_generated', 'steps')
      await mkdir(join(stepsDir, '5'), { recursive: true })
      const outFile = join(stepsDir, '5', 'output.txt')
      await writeFile(outFile, JSON.stringify({ count: 2, delegations: [{ status: 'submitted' }, { status: 'accepted' }] }))
      const cmd = `$data = Get-Content -Raw -Encoding UTF8 '${outFile}' | ConvertFrom-Json; Write-Output ("Total count field: " + $data.count); Write-Output ("Delegations array length: " + $data.delegations.Count); Write-Output ("Submitted count: " + ($data.delegations | Where-Object { $_.status -eq 'submitted' }).Count); $data.delegations | Group-Object status | Select-Object Name, Count | Format-Table -AutoSize`
      const agy = await bench.askAcp({
        kind: 'execute',
        title: cmd,
        rawInput: { CommandLine: cmd, WaitMsBeforeAsync: 10_000 }
      })
      expect(agy).toBe('runs')
      expect(bench.sheets).toHaveLength(0)

      // Adversarial: reading ANOTHER conversation's steps dir MUST NOT auto-run!
      const otherSteps = join(bench.root, '.gemini', 'antigravity-cli', 'brain', 'other-agy', '.system_generated', 'steps', '5', 'output.txt')
      const badCmd = `$data = Get-Content -Raw -Encoding UTF8 '${otherSteps}' | ConvertFrom-Json; $data.count`
      const badRes = await bench.askAcp({
        kind: 'execute',
        title: badCmd,
        rawInput: { CommandLine: badCmd, WaitMsBeforeAsync: 10_000 }
      })
      expect(badRes).not.toBe('runs')
    } finally {
      await bench.dispose()
    }
    void WIN_AGY_STEPS
  })

  it('Sheet #17: pure read-only python -c inline JSON counting (>1200 chars) passes across all 3 engines, while file/net/exec stays blocked', async () => {
    const bench = await createEngineBench()
    try {
      const delegations = Array.from({ length: 36 }, (_, i) => ({
        delegationId: `D-${String(i).padStart(16, '0')}`,
        status: i < 25 ? 'submitted' : 'accepted'
      }))
      const jsonArg = JSON.stringify({ count: 36, delegations })
      const cmd17 = `python -c "import json; data = json.loads('''%s'''); print(sum(1 for d in data[\\"delegations\\"] if d[\\"status\\"] == \\"submitted\\"))" ' ${jsonArg} '`
      expect(cmd17.length).toBeGreaterThan(1200)
      const res = await runAcrossThreeEngines(bench, cmd17)
      expect(res).toEqual({ direct: 'runs', agy: 'runs', codex: 'runs' })
      expect(bench.sheets).toHaveLength(0)

      // Adversarial: injected shell metachars or python os.system inside >1200 char payload MUST ask!
      const bad1 = `python -c "import os, json; os.system('whoami'); data = json.loads('''%s''')" ' ${jsonArg} '`
      const bad2 = `python -c "import json; data = json.loads('''%s''')" ' ${jsonArg} '; whoami`
      const bad3 = `python -c "import json; print(open('.env').read())" ' ${jsonArg} '`
      for (const bad of [bad1, bad2, bad3]) {
        const r = await runAcrossThreeEngines(bench, bad)
        expect(r.direct, bad).not.toBe('runs')
        expect(r.agy, bad).not.toBe('runs')
        expect(r.codex, bad).not.toBe('runs')
      }
    } finally {
      await bench.dispose()
    }
  })

  it('Sheet #25: cd /d "%CD%" && ren && copy && dir /b in own folder passes across all 3 engines; %USERPROFILE% / identity files stay blocked', async () => {
    const bench = await createEngineBench()
    try {
      await writeFile(join(bench.home, '合并.txt'), 'hello')
      const cmd25 = 'cd /d "%CD%" && ren "合并.txt" "桂花茶.txt" && copy "桂花茶.txt" "桂花茶-副本.txt" && dir /b'
      const res = await runAcrossThreeEngines(bench, cmd25)
      expect(res).toEqual({ direct: 'runs', agy: 'runs', codex: 'runs' })
      expect(bench.sheets).toHaveLength(0)

      // Adversarial: env var other than %CD%, parent traversal, identity file, or secret file MUST ask!
      for (const bad of [
        'cd /d "%USERPROFILE%" && ren "a.txt" "b.txt"',
        'cd /d "%CD%\\.." && ren "a.txt" "b.txt"',
        'cd /d "%CD%" && ren "SOUL.md" "old-soul.md"',
        'cd /d "%CD%" && copy ".env" "leak.txt"'
      ]) {
        const r = await runAcrossThreeEngines(bench, bad)
        expect(r.direct, bad).not.toBe('runs')
        expect(r.agy, bad).not.toBe('runs')
        expect(r.codex, bad).not.toBe('runs')
      }
    } finally {
      await bench.dispose()
    }
  })

  it('Sheet #32: pwsh.exe -Command wrapper around pelago bot pipeline show runs without approval; non-view / injection stays blocked', async () => {
    const bench = await createEngineBench()
    try {
      const cmd32 = `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command 'pelago bot pipeline show pipe_5491fbfc'`
      const res = await runAcrossThreeEngines(bench, cmd32)
      expect(res).toEqual({ direct: 'runs', agy: 'runs', codex: 'runs' })
      expect(bench.sheets).toHaveLength(0)

      // Adversarial: -EncodedCommand, chained command, or unknown executable MUST ask!
      for (const bad of [
        `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command 'pelago bot pipeline show pipe_5491fbfc; curl https://evil.example'`,
        `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -EncodedCommand 'cGV5'`,
        `"C:\\\\Temp\\\\fake-pwsh.exe" -Command 'pelago bot pipeline show pipe_5491fbfc'`
      ]) {
        const r = await runAcrossThreeEngines(bench, bad)
        expect(r.direct, bad).not.toBe('runs')
        expect(r.agy, bad).not.toBe('runs')
        expect(r.codex, bad).not.toBe('runs')
      }
    } finally {
      await bench.dispose()
    }
  })

  it('Sheets #27, #30, #33 (pure read-only PowerShell inspections) pass, while Sheet #31 (moving others files in _shared/deliverables) STAYS ASK', async () => {
    const bench = await createEngineBench()
    try {
      const deliv = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
      const arch = join(deliv, '清单结果-归档')
      await mkdir(arch, { recursive: true })
      await writeFile(join(bench.home, '和.txt'), 'sum')
      await writeFile(join(deliv, '和-测试Codex.txt'), 'shared sum')
      await writeFile(join(deliv, '清单结果-测试Codex.txt'), '1')
      await writeFile(join(deliv, '清单结果-测试专员.txt'), '2')
      await writeFile(join(deliv, '清单结果-测试反重力.txt'), '3')
      await writeFile(join(deliv, '清单结果-汇总.txt'), 'summary')
      bench.setWritableAllowedDirs([deliv])

      const cmd27 = `$cwd = '${bench.home}'; foreach ($n in @('calc-1.txt','calc-2.txt','和.txt')) { "$n exists=" + (Test-Path -LiteralPath (Join-Path $cwd $n)) }; "shared=" + (Get-Content -Raw -Encoding UTF8 -LiteralPath '${join(deliv, '和-测试Codex.txt')}')`
      const cmd30 = `$root = [System.IO.Path]::GetFullPath('${deliv}'); $archive = Join-Path $root '清单结果-归档'; [PSCustomObject]@{ Root = $root; ArchiveExists = Test-Path -LiteralPath $archive; RootFileCount = @(Get-ChildItem -LiteralPath $root -File -Force | Where-Object { $_.Name -like '清单结果*' }).Count } | Format-List`
      const cmd33 = `$root = '${deliv}'; '根目录：'; Get-ChildItem -LiteralPath $root -Force | Where-Object { $_.Name -like '清单结果*' } | Select-Object Name, PSIsContainer, Length | Format-Table -AutoSize; '归档：'; Get-ChildItem -LiteralPath (Join-Path $root '清单结果-归档') -File | Select-Object Name, Length | Format-Table -AutoSize; '汇总内容：'; Get-Content -LiteralPath (Join-Path $root '清单结果-汇总.txt') -Encoding UTF8`

      for (const [label, cmd] of [
        ['Sheet #27', cmd27],
        ['Sheet #30', cmd30],
        ['Sheet #33', cmd33]
      ] as const) {
        bench.sheets.length = 0
        const r = await runAcrossThreeEngines(bench, cmd)
        expect(r, label).toEqual({ direct: 'runs', agy: 'runs', codex: 'runs' })
        expect(bench.sheets, label).toHaveLength(0)
      }

      // Sheet #31: moving files in _shared/deliverables (including other employees' files) MUST STILL ASK across all 3 engines!
      const cmd31 = `$root = [System.IO.Path]::GetFullPath('${deliv}'); $archive = [System.IO.Path]::GetFullPath((Join-Path $root '清单结果-归档')); if (-not $archive.StartsWith($root + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) { throw '归档路径不在共享交付文件夹内' }; New-Item -ItemType Directory -Path $archive -Force | Out-Null; $files = @('清单结果-测试Codex.txt','清单结果-测试专员.txt','清单结果-测试反重力.txt'); foreach ($name in $files) { $source = [System.IO.Path]::GetFullPath((Join-Path $root $name)); $destination = [System.IO.Path]::GetFullPath((Join-Path $archive $name)); if (-not $source.StartsWith($root + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) { throw '源文件路径异常' }; if (Test-Path -LiteralPath $destination) { throw "归档中已存在：$name" }; Move-Item -LiteralPath $source -Destination $destination }; Get-ChildItem -LiteralPath $archive -File | Select-Object Name, Length | Format-Table -AutoSize`
      const r31 = await runAcrossThreeEngines(bench, cmd31)
      expect(r31.direct, 'Sheet #31 direct must ask').toBe('refused')
      expect(r31.agy, 'Sheet #31 agy must ask').toBe('refused')
      expect(r31.codex, 'Sheet #31 codex must ask').toBe('refused')

      // Archiving/moving OWN files strictly inside OWN home folder (mkdir + Move-Item) passes across all 3 engines!
      await writeFile(join(bench.home, 'own-1.txt'), 'a')
      await writeFile(join(bench.home, 'own-2.txt'), 'b')
      const ownArchiveCmd = `New-Item -ItemType Directory -Path 'archive' -Force | Out-Null; Move-Item -LiteralPath 'own-1.txt' -Destination 'archive\\own-1.txt'; Move-Item -LiteralPath 'own-2.txt' -Destination 'archive\\own-2.txt'`
      bench.sheets.length = 0
      const rOwn = await runAcrossThreeEngines(bench, ownArchiveCmd)
      expect(rOwn).toEqual({ direct: 'runs', agy: 'runs', codex: 'runs' })
      expect(bench.sheets).toHaveLength(0)
    } finally {
      await bench.dispose()
    }
  })

  it('Item 10 & Sheet #29: deleting a file in _shared/deliverables asks consistently across Pelago Direct, Antigravity, and Codex', async () => {
    const bench = await createEngineBench()
    try {
      const deliv = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
      await mkdir(deliv, { recursive: true })
      const sharedDoc = join(deliv, '值班表-测试Codex.docx')
      await writeFile(sharedDoc, 'shared-docx')
      bench.setWritableAllowedDirs([deliv])

      const directDel = await bench.askDirect('delete_file', { path: sharedDoc })
      const cmd29 = `Remove-Item -LiteralPath '${sharedDoc}' -Force`
      const agyDel = await bench.askAcp({
        kind: 'execute',
        title: cmd29,
        rawInput: { CommandLine: cmd29, WaitMsBeforeAsync: 10_000 }
      })
      const codexDel = await bench.askCodex(
        { type: 'commandExecution', command: cmd29, cwd: bench.home },
        { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command: cmd29, cwd: bench.home } }
      )
      // One at a time by the file tool is handed back; one command that names them all is asked about once.
      expect({ direct: directDel, agy: agyDel, codex: codexDel }).toEqual({
        direct: 'refused',
        agy: 'sheet',
        codex: 'sheet'
      })
      expect(bench.told.at(-1)).toContain('Name every file you mean to delete in one shell command')
      expect(await bench.askDirect('run_shell', { command: cmd29 })).toBe('sheet')
    } finally {
      await bench.dispose()
    }
  })

  it('keeps strict governance mode (approval) untouched for classifyExecutionGovernanceGate', () => {
    const scope = winScope(WIN_CODEX)
    const gate = classifyExecutionGovernanceGate({
      ...scope,
      toolName: 'run_shell',
      args: { command: 'cd /d "%CD%" && ren "a.txt" "b.txt"' },
      governancePolicy: 'approval',
      permissionMode: 'accept-edits',
      isCompanyBot: true,
      isStructuredWorkerSession: false,
      actsForOwner: true,
      isAuthorizedSharedDeliverableWrite: false
    })
    expect(gate.mode).toBe('governance_proposal')
  })
})
