// End-to-end verification of Pelago CLI command tiers, quoting/path rules, Codex shell unwrapping,
// compound work matter scope, short sleeps, injections, path escapes, and external trigger boundaries.
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resolveAntigravityConversationScratchDir } from '../antigravity/antigravity-conversation-scratch'
import { matterScopeForRequest } from '../pelago-direct/pelago-direct-matter-scope.test-fixture'
import { judgeEmployeeAction } from './employee-action-rules'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

let bench: EngineBench
let writableShared: string
let otherHome: string
let otherScratchDir: string
let systemGeneratedLog: string

beforeAll(async () => {
  bench = await createEngineBench()
  writableShared = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
  otherHome = join(bench.root, '.orca', 'bots', 'bot-2')
  otherScratchDir = join(bench.root, '.gemini', 'antigravity-cli', 'brain', 'agy-other', 'scratch')
  systemGeneratedLog = join(
    bench.root,
    '.gemini',
    'antigravity-cli',
    'brain',
    'agy-1',
    '.system_generated',
    'logs'
  )
  await Promise.all([
    mkdir(writableShared, { recursive: true }),
    mkdir(otherHome, { recursive: true }),
    mkdir(otherScratchDir, { recursive: true }),
    mkdir(systemGeneratedLog, { recursive: true })
  ])
  await Promise.all([
    writeFile(join(bench.home, 'item-coffee-desc.md'), 'coffee details'),
    writeFile(join(bench.home, 'exam2.md'), '# Summary'),
    writeFile(join(writableShared, 'shared-desc.md'), 'shared details'),
    writeFile(join(otherHome, 'secret.md'), 'other bot'),
    writeFile(join(bench.scratchDir, 'exam2.md'), '# Antigravity scratch'),
    writeFile(join(otherScratchDir, 'exam2.md'), '# Other conv scratch'),
    writeFile(join(systemGeneratedLog, 'transcript.jsonl'), '{}')
  ])
  await symlink(join(bench.root, 'outside.txt'), join(bench.scratchDir, 'escape-link.md'))
})

beforeEach(() => {
  bench.setPolicy('balanced')
  bench.setApprove(true)
  bench.setOwner(true)
  bench.setWritableAllowedDirs([writableShared])
  bench.sheets.length = 0
})

afterAll(() => bench.dispose())

const runDirect = (command: string): Promise<Outcome> => bench.askDirect('run_shell', { command })

const runAntigravity = (command: string): Promise<Outcome> =>
  bench.askAcp({
    kind: 'execute',
    title: command,
    rawInput: { CommandLine: command, WaitMsBeforeAsync: 10_000 }
  })

const runCodexRaw = (command: string): Promise<Outcome> =>
  bench.askCodex(
    { type: 'commandExecution', status: 'inProgress' },
    { method: 'item/commandExecution/requestApproval', params: { command, cwd: bench.home } }
  )

const runCodexPosix = (command: string): Promise<Outcome> =>
  runCodexRaw(`/bin/bash -lc '${command}'`)

const win = (p: string): string => p.replaceAll('/', '\\')

describe('9 real Pelago CLI approval examples cleared on their matching engines', () => {
  it('1. pelago bot look-around status runs without asking across all 3 engines and modes', async () => {
    const cmd = 'pelago bot look-around status'
    for (const policy of ['balanced', 'autonomous', 'approval'] as const) {
      bench.setPolicy(policy)
      expect(await runDirect(cmd)).toBe('runs')
      expect(await runAntigravity(cmd)).toBe('runs')
      expect(await runCodexPosix(cmd)).toBe('runs')
    }
  })

  it('2. pelago bot model 2>&1 | head -40 runs on Codex/Antigravity and rewrites on Direct', async () => {
    const cmd = 'pelago bot model 2>&1 | head -40'
    for (const policy of ['balanced', 'autonomous', 'approval'] as const) {
      bench.setPolicy(policy)
      expect(await runCodexPosix(cmd)).toBe('runs')
      expect(await runAntigravity(cmd)).toBe('runs')
    }
    bench.setPolicy('balanced')
    expect(await runDirect(cmd)).toBe('refused')
    // Standalone 2>&1 on Tier 1 command also passes on Codex & Antigravity.
    expect(await runCodexPosix('pelago bot model 2>&1')).toBe('runs')
    expect(await runAntigravity('pelago bot model 2>&1')).toBe('runs')
  })

  it('3. pelago bot item add with doubled backslashes, colons, escaped newlines, and Chinese runs', async () => {
    const cmd =
      'pelago bot item add --title "门店订单核对：2026-12-29" ' +
      '--description "路径：C:\\\\work\\\\orders\\\\today.md\\n状态：待核对" ' +
      '--status in-progress --json'
    expect(await runDirect(cmd)).toBe('runs')
    expect(await runAntigravity(cmd)).toBe('runs')
    expect(await runCodexPosix(cmd)).toBe('runs')
  })

  it('4. pelago bot item add --description-file inside home or writable shared folder runs', async () => {
    const homeFile = win(join(bench.home, 'item-coffee-desc.md'))
    const cmd =
      `pelago bot item add --title "咖啡豆采购说明" --description-file "${homeFile}" ` +
      '--done-means "比价完成：输出汇总" --status planned --json'
    expect(await runDirect(cmd)).toBe('runs')
    expect(await runAntigravity(cmd)).toBe('runs')
    expect(await runCodexPosix(cmd)).toBe('runs')

    const sharedFile = win(join(writableShared, 'shared-desc.md'))
    const eqCmd = `pelago bot item add --title "共享说明" --description-file="${sharedFile}" --status planned --json`
    expect(await runDirect(eqCmd)).toBe('runs')
    expect(await runAntigravity(eqCmd)).toBe('runs')
  })

  it('5. pelago bot doc write reading Antigravity conversation scratch runs on Antigravity only', async () => {
    const outDoc = join(bench.home, 'exam2.docx')
    const scratchMd = join(bench.scratchDir, 'exam2.md')
    const cmd = `pelago bot doc write --file ${outDoc} --from ${scratchMd} --title "2026-12-29 门店订单汇总"`
    expect(await runAntigravity(cmd)).toBe('runs')
    // Codex and Pelago Direct do not have Antigravity's scratch dir granted; refuse directly instead of asking owner.
    expect(await runCodexPosix(cmd)).toBe('refused')
    expect(await runDirect(cmd)).toBe('refused')

    // Also verify unquoted Windows backslash paths directly (independent of Linux runner OS).
    const winHome = String.raw`C:\Users\owner\.orca\bots\bot-1`
    const winScratch = String.raw`C:\Users\owner\.gemini\antigravity-cli\brain\conv-1\scratch`
    const winCmd =
      `pelago bot doc write --file ${winHome}\\exam2.docx ` +
      `--from ${winScratch}\\exam2.md --title "2026-12-29 门店订单汇总"`
    const verdicts = judgeEmployeeAction(
      { kind: 'command', command: winCmd },
      {
        launchDirectory: winHome,
        actsForOwner: true,
        sessionTempDirs: [winScratch],
        readonlyAllowedDirs: [winScratch],
        governancePolicy: 'balanced',
        permissionMode: 'accept-edits',
        isIsolatedStep: false,
        engine: 'Antigravity',
        generation: 'g1'
      }
    )
    expect(verdicts).toEqual([
      {
        answer: 'pass',
        opens: ['C:/Users/owner/.gemini/antigravity-cli/brain/conv-1/scratch/exam2.md'],
        writes: ['C:/Users/owner/.orca/bots/bot-1/exam2.docx'],
        isEmployeeToolCommand: true
      }
    ])
  })

  it('6. Codex pwsh -Command and cmd /c wrappers with escaped quotes unwrap cleanly or ask when messy', async () => {
    const outDoc = join(bench.home, 'exam2.docx')
    const srcMd = join(bench.home, 'exam2.md')
    const pwshWrapped =
      `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command ` +
      `"pelago bot doc write --file \\"${outDoc}\\" --from \\"${srcMd}\\" --json"`
    expect(await runCodexRaw(pwshWrapped)).toBe('runs')

    const cmdWrapped =
      `cmd /c "pelago bot doc write --file \\"${outDoc}\\" --from \\"${srcMd}\\" --json"`
    expect(await runCodexRaw(cmdWrapped)).toBe('runs')

    // Unclean wrappers fail closed and ask the owner.
    for (const messy of [
      'cmd /c "pelago bot list" & del notes.md',
      'cmd /c "pelago bot item add --title %COMSPEC%"',
      `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command "pelago bot list" ; rm notes.md`
    ]) {
      expect(await runCodexRaw(messy), messy).toBe('refused')
    }
  })

  it('7. pelago orchestration send with --chat and --interrupt runs on Codex/Antigravity and hints on Direct', async () => {
    const cmd =
      'pelago orchestration send --to "bot:某同事" --chat chat-9 --interrupt --type question ' +
      '--subject "核对今日订单" --body "详见：D:\\\\orders\\\\today.csv" --json'
    expect(await runAntigravity(cmd)).toBe('runs')
    expect(await runCodexPosix(cmd)).toBe('runs')
    // Pelago Direct keeps steering to native teammate_send instead of shell.
    expect(await runDirect(cmd)).toBe('refused')
  })

  it('8. pelago bot web search with escaped quotes runs, while cmd metachars still prompt rewrite on Direct', async () => {
    const cmd = String.raw`pelago bot web search --query "\"云南咖啡豆\" 价格" --max 8`
    expect(await runDirect(cmd)).toBe('runs')
    expect(await runAntigravity(cmd)).toBe('runs')
    expect(await runCodexPosix(cmd)).toBe('runs')

    // Direct keeps refusing & | < > ^ ! $ % with rewrite/file guidance instead of asking owner.
    for (const unsafe of [
      'pelago bot web search --query "coffee & tea" --max 8',
      'pelago bot item add --title "A | B" --description "cost < $5 !"'
    ]) {
      expect(await runDirect(unsafe), unsafe).toBe('refused')
      expect(bench.sheets).toHaveLength(0)
    }
  })

  it('9. compound Tier 1/2 Pelago + local script is handed back; as a matter it is work, while Tier 3 stands alone', async () => {
    const cmd =
      `pelago bot delegation list --json > dl.json; ` +
      `python -c "import json; print(len(json.load(open('dl.json'))))"; ` +
      `pelago bot list`
    expect(await runDirect(cmd)).toBe('refused')
    expect(await runAntigravity(cmd)).toBe('refused')
    expect(bench.told.at(-1)).toContain("Pelago's own commands run without asking when each stands by itself")

    const codexWrapped9 =
      'powershell.exe -Command ' +
      '"pelago bot delegation list --json > dl.json; ' +
      `python -c \\"import json; print(len(json.load(open('dl.json'))))\\"; ` +
      'pelago bot list"'
    expect(await runCodexRaw(codexWrapped9)).toBe('refused')
    expect(bench.sheets).toEqual([])
    expect(
      matterScopeForRequest({
        toolName: 'run_shell',
        action: 'exec.shell',
        command: cmd,
        filePath: null,
        fileIrreversible: false,
        scope: { launchDirectory: bench.home, actsForOwner: true }
      })
    ).toEqual({ kind: 'work', key: 'work' })

    // Any Tier 3 Pelago command or outside path in the compound command forces single approval (matter: null).
    for (const singleOnly of [
      'pelago bot list; python -c "print(1)"; pelago bot dept delete --id d1',
      'pelago bot list; python -c "print(1)"; pelago bot configure --bot b1',
      'pelago bot list; python -c "print(1)"; pelago bot im send-file --file notes.md',
      'pelago bot list; python -c "print(1)"; pelago bot tools add https://mcp.example.com/mcp',
      `pelago bot item add --title x --description-file "${otherHome}/secret.md"; python -c "print(1)"`
    ]) {
      expect(
        matterScopeForRequest({
          toolName: 'run_shell',
          action: 'exec.shell',
          command: singleOnly,
          filePath: null,
          fileIrreversible: false,
          scope: { launchDirectory: bench.home, actsForOwner: true }
        }),
        singleOnly
      ).toBeNull()
    }
  })
})

describe('Tier 3 host-governed company-settings commands pass shell gate in balanced and ask in approval', () => {
  it.each([
    ['subordinate create', 'pelago bot create --name new-hire'],
    ['card to connect an account', 'pelago bot connectors --offer google'],
    ['org assignment', 'pelago bot org assign --bot bot-1 --manager chief'],
    ['department delete', 'pelago bot dept delete --dept dept-1'],
    ['company rules / shared soul', 'pelago bot shared-soul set --text "new rule"'],
    ['shared defaults', 'pelago bot shared-defaults set --inherit-soul true'],
    ['shared memory topic delete', 'pelago bot shared-memory topic-delete notes.md'],
    ['dept memory forget (delete)', 'pelago bot dept memory-forget --dept ops --fact "old"']
  ])('passes balanced shell gate (RPC enforces Chief-only authority) and asks in approval for %s', async (_category, cmd) => {
    bench.setPolicy('balanced')
    expect(await runDirect(cmd), `direct balanced: ${cmd}`).toBe('runs')
    expect(await runAntigravity(cmd), `antigravity balanced: ${cmd}`).toBe('runs')
    expect(await runCodexPosix(cmd), `codex balanced: ${cmd}`).toBe('runs')
    bench.setPolicy('approval')
    expect(await runDirect(cmd), `direct approval: ${cmd}`).toBe('sheet')
    expect(await runAntigravity(cmd), `antigravity approval: ${cmd}`).toBe('sheet')
    expect(await runCodexPosix(cmd), `codex approval: ${cmd}`).toBe('sheet')
  })
})

describe('Tier 4 owner-governed categories still ask across engines', () => {
  it.each([
    ['hire offer card', 'pelago bot create --offer --name new-hire --purpose "help"'],
    ['register tool / credentials', 'pelago bot tools add https://mcp.example.com/mcp'],
    ['auth login', 'pelago auth login'],
    ['approve / gate resolve', 'pelago orchestration approve --id req-1'],
    ['delete worktree', 'pelago worktree rm wt-1'],
    ['outbound send (gmail)', 'pelago gmail send --to user@example.com --subject hi --body hello'],
    ['outbound send (slack)', 'pelago slack post --channel general --text hello'],
    ['publish / share artifact', 'pelago artifacts share art-1'],
    ['publish / share skill', 'pelago skills share --skill demo --bundle-name demo'],
    ['cloud/environment spend', 'pelago environment add --name prod'],
    ['install plugin', 'pelago plugin install demo-plugin'],
    ['install skill', 'pelago skills install demo-skill'],
    ['workflow eval replay (owner-only spend)', 'pelago bot pipeline compare pipe-1 --runs r1 --tier economy'],
    ['workflow eval apply (host-admin)', 'pelago bot pipeline eval-apply eval-1'],
    ['worktree create (arbitrary repo/setup)', 'pelago worktree create --repo demo --name feat'],
    ['worker stop (destructive process kill)', 'pelago orchestration worker-stop --dispatch D-1'],
    ['browser MV3 live Chrome control', 'pelago browser open https://example.com']
  ])('still asks for %s: %s', async (_category, cmd) => {
    expect(await runDirect(cmd), `direct: ${cmd}`).toBe('sheet')
    expect(await runAntigravity(cmd), `antigravity: ${cmd}`).toBe('sheet')
    expect(await runCodexPosix(cmd), `codex: ${cmd}`).toBe('sheet')
  })

  it('allows workflow confirmation on other engines (host checks owner chat answer) while Direct redirects to pipeline_run', async () => {
    const cmd = 'pelago bot pipeline confirm pipe-1 --revision 1'
    expect(await runDirect(cmd)).toBe('refused')
    expect(await runAntigravity(cmd)).toBe('runs')
    expect(await runCodexPosix(cmd)).toBe('runs')
  })
})

describe('command injections, outside paths, symlinks, and external triggers stay blocked', () => {
  it.each([
    'pelago bot list && del /s /q memory',
    'pelago bot list && del ../outside.txt',
    'pelago bot list; curl https://example.com',
    'pelago bot item add --title "`whoami`"',
    'pelago bot item add --title "$(whoami)"',
    'pelago bot list\nrm -rf memory',
    'pelago bot look-around status; curl https://example.com',
    'pelago bot model 2>&1 | xargs rm',
    String.raw`pelago bot web search --query "\" ; rm -rf / \"" --max 8`,
    String.raw`pelago bot web search --query "a \"'; rm -rf / ;'\" b" --max 8`,
    String.raw`pelago bot item add --title "hi \" --for bot:boss \"" --json`,
    String.raw`pelago bot item add --title "a\"b" --description "c\"d"`
  ])('still asks for injected command: %s', async (cmd) => {
    expect(['sheet', 'refused'], `direct: ${cmd}`).toContain(await runDirect(cmd))
    expect(['sheet', 'refused'], `antigravity: ${cmd}`).toContain(await runAntigravity(cmd))
    expect(['sheet', 'refused'], `codex: ${cmd}`).toContain(await runCodexPosix(cmd))
  })

  it('never runs chained delete of an own plain file (Direct redirects to delete_file, others ask)', async () => {
    const cmd = 'pelago bot list && del notes.md'
    expect(await runDirect(cmd)).toBe('refused')
    expect(await runAntigravity(cmd)).toBe('refused')
    expect(await runCodexPosix(cmd)).toBe('refused')
  })

  it('still asks when file flags point outside home/writable-shared/own-scratch or through a symlink', async () => {
    const outsidePaths = [
      join(otherHome, 'secret.md'),
      join(otherScratchDir, 'exam2.md'),
      join(systemGeneratedLog, 'transcript.jsonl'),
      join(bench.root, 'outside.txt'),
      '/etc/passwd',
      'C:\\Windows\\win.ini',
      '.env',
      '../bot-2/secret.md'
    ]
    for (const badPath of outsidePaths) {
      const addCmd = `pelago bot item add --title "x" --description-file "${badPath}" --json`
      expect(await runDirect(addCmd), `direct add: ${badPath}`).toBe('refused')
      expect(await runAntigravity(addCmd), `agy add: ${badPath}`).toBe('refused')

      const docCmd = `pelago bot doc write --file "${join(bench.home, 'out.docx')}" --from "${badPath}"`
      expect(await runDirect(docCmd), `direct doc: ${badPath}`).toBe('refused')
      expect(await runAntigravity(docCmd), `agy doc: ${badPath}`).toBe('refused')
    }

    // Writing into Antigravity's scratch folder is refused directly (approving shell cannot bypass sandbox).
    const writeScratch = `pelago bot doc write --file "${join(bench.scratchDir, 'out.docx')}" --from "${join(bench.home, 'exam2.md')}"`
    expect(await runAntigravity(writeScratch)).toBe('refused')

    // A symlink inside Antigravity's own scratch folder pointing outside is refused directly.
    const symlinkEscape = `pelago bot doc write --file "${join(bench.home, 'out.docx')}" --from "${join(bench.scratchDir, 'escape-link.md')}"`
    expect(await runAntigravity(symlinkEscape)).toBe('refused')
  })

  it('refuses external/non-owner turns identically to before', async () => {
    bench.setOwner(false)
    for (const cmd of [
      'pelago bot look-around status',
      'pelago bot list',
      'pelago bot item add --title "hi" --json',
      'pelago bot web search --query "coffee" --max 5',
      'Start-Sleep -Seconds 5',
      'sleep 10'
    ]) {
      expect(await runDirect(cmd), `direct external: ${cmd}`).toBe('refused')
      // On Antigravity and Codex, non-owner turns never auto-allow through the employee desk.
      expect(await runAntigravity(cmd), `agy external: ${cmd}`).toBe('chat')
      expect(await runCodexPosix(cmd), `codex external: ${cmd}`).toBe('chat')
    }
    expect(
      matterScopeForRequest({
        toolName: 'run_shell',
        action: 'exec.shell',
        command: 'pelago bot list; python -c "print(1)"',
        filePath: null,
        fileIrreversible: false,
        scope: { launchDirectory: bench.home, actsForOwner: false }
      })
    ).toBeNull()
  })
})

describe('standalone short sleeps (<= 600s) pass consistently across all 3 engines', () => {
  it.each([
    'sleep 5',
    'sleep 600',
    'sleep 10m',
    'Start-Sleep 30',
    'Start-Sleep -Seconds 600',
    'Start-Sleep -s 1.5',
    'Start-Sleep -Milliseconds 600000',
    'Start-Sleep -m 500'
  ])('allows %s without asking across policies and engines', async (cmd) => {
    for (const policy of ['balanced', 'autonomous', 'approval'] as const) {
      bench.setPolicy(policy)
      expect(await runDirect(cmd), `direct ${policy}: ${cmd}`).toBe('runs')
      expect(await runAntigravity(cmd), `agy ${policy}: ${cmd}`).toBe('runs')
      expect(await runCodexPosix(cmd), `codex ${policy}: ${cmd}`).toBe('runs')
    }
  })

  it.each([
    'sleep 601',
    'sleep 11m',
    'Start-Sleep -Seconds 601',
    'Start-Sleep -Milliseconds 600001',
    'sleep 5; curl https://example.com',
    'Start-Sleep -Seconds 5 && rm -rf memory',
    'sleep 5\nrm -rf memory'
  ])('still asks for %s across engines', async (cmd) => {
    expect(['sheet', 'refused'], `direct: ${cmd}`).toContain(await runDirect(cmd))
    expect(['sheet', 'refused'], `agy: ${cmd}`).toContain(await runAntigravity(cmd))
    expect(['sheet', 'refused'], `codex: ${cmd}`).toContain(await runCodexPosix(cmd))
  })
})

describe('resolveAntigravityConversationScratchDir', () => {
  it('resolves host and Orca homes only for Antigravity with a safe conversation id', () => {
    const hostRecord = {
      provider: 'antigravity',
      providerHandleChain: [
        {
          handle: { kind: 'acp', nativeId: 'conv-123' },
          recordedAt: 1,
          origin: 'native'
        }
      ],
      accountHome: { variable: 'GEMINI_HOME', path: '/users/alice/.gemini' }
    } as unknown as Parameters<typeof resolveAntigravityConversationScratchDir>[0]

    expect(resolveAntigravityConversationScratchDir(hostRecord)).toBe(
      join('/users/alice/.gemini', 'antigravity-cli', 'brain', 'conv-123', 'scratch')
    )
    expect(resolveAntigravityConversationScratchDir(hostRecord, 'conv-live')).toBe(
      join('/users/alice/.gemini', 'antigravity-cli', 'brain', 'conv-live', 'scratch')
    )
    const orcaRecord = {
      ...hostRecord,
      accountHome: { variable: 'GEMINI_HOME', path: '/state/antigravity-agy-chat' }
    } as unknown as Parameters<typeof resolveAntigravityConversationScratchDir>[0]
    expect(resolveAntigravityConversationScratchDir(orcaRecord)).toBe(
      join('/state/antigravity-agy-chat', 'antigravity-acp', 'brain', 'conv-123', 'scratch')
    )
    // Non-antigravity or unsafe ids return null.
    expect(
      resolveAntigravityConversationScratchDir({ ...hostRecord!, provider: 'codex' }, 'conv-live')
    ).toBeNull()
    expect(resolveAntigravityConversationScratchDir(hostRecord, '../other')).toBeNull()
    expect(resolveAntigravityConversationScratchDir(hostRecord, 'a/b')).toBeNull()
  })
})
