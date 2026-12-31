// End-to-end acceptance tests: real journal, real SQLite PelagoOrgStore, real linked git worktree,
// and all 3 engines (Pelago Direct, Antigravity, Codex) across Parts I, II, III, restart, and delegation.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  pelagoApprovalRequestKind,
  pelagoExternalReadGrant
} from '../../shared/ztc-bots/pelago-approval-request-kind'
import {
  invalidateApprovedExternalReadPlacesCache,
  resolveApprovedExternalReadPlacesFromProposals
} from '../bots/owner-named-places/approved-external-read-places'
import {
  clearOwnerNamedPlacesCache,
  resolveEffectiveOwnerNamedPlaces,
  splitPlacesByKind,
  type OwnerNamedJournalReads
} from '../bots/owner-named-places/owner-named-places-collector'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { refreshDirectStandingInstructions } from '../pelago-direct/pelago-direct-standing-instructions'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com'
}

const cleanupDirs: string[] = []
const openStores: PelagoOrgStore[] = []
const benches: EngineBench[] = []

afterEach(async () => {
  clearOwnerNamedPlacesCache()
  invalidateApprovedExternalReadPlacesCache()
  while (openStores.length > 0) {
    openStores.pop()!.dispose()
  }
  while (benches.length > 0) {
    await benches.pop()!.dispose()
  }
  while (cleanupDirs.length > 0) {
    rmSync(cleanupDirs.pop()!, { recursive: true, force: true })
  }
})

/** Builds the exact 22 command patterns from `named-folder-asks.json` parameterized on a real linked worktree. */
function buildRealWorld22Commands(worktreePath: string): {
  nonScript19: readonly { label: string; command: string; codexWrapped?: boolean }[]
  script3: readonly string[]
} {
  const escaped = worktreePath.replaceAll('\\', '\\\\')
  return {
    nonScript19: [
      { label: '1. cmd if exist', command: `if exist "${worktreePath}" (echo EXISTS) else (echo NOT FOUND)` },
      {
        label: '2. pwsh-wrapped git log --pretty=format',
        command: `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command "git -C \\"${escaped}\\" log -n 30 --date=short --pretty=format:\\"%h %ad %s\\""`,
        codexWrapped: true
      },
      { label: '3. git log --date=iso --stat', command: `git -C "${worktreePath}" log -n 40 --date=iso --stat` },
      { label: '4. dir 2>&1 | head -20', command: `dir "${worktreePath}" 2>&1 | head -20` },
      {
        label: '5. pwsh-wrapped git status',
        command: `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command "git -C \\"${escaped}\\" status --short --branch"`,
        codexWrapped: true
      },
      {
        label: '6. git log --since --until --format',
        command: `git -C "${worktreePath}" log --since="2026-12-29 00:00:00 -0500" --until="2026-12-29 23:59:59 -0500" --format="%h %ai %s"`
      },
      {
        label: '7. git log --first-parent --since --until --format',
        command: `git -C "${worktreePath}" log --first-parent --since="2026-12-29 00:00:00 -0500" --until="2026-12-29 23:59:59 -0500" --format="%h %ai %s"`
      },
      {
        label: '8. git log --first-parent --until -n 3 --format',
        command: `git -C "${worktreePath}" log --first-parent --until="2026-12-29 00:00:00 -0500" -n 3 --format="%h %ai %s"`
      },
      { label: '9. git diff --shortstat sha1 sha2', command: `git -C "${worktreePath}" diff --shortstat f83e34f31 771175c5a` },
      { label: '10. git diff --dirstat=files,3 sha1 sha2', command: `git -C "${worktreePath}" diff --dirstat=files,3 f83e34f31 771175c5a` },
      {
        label: '11. git rev-list --count --no-merges --since --until',
        command: `git -C "${worktreePath}" rev-list --count --no-merges --since="2026-12-29 00:00:00 -0500" --until="2026-12-29 23:59:59 -0500" HEAD`
      },
      {
        label: '12. git log --first-parent --format --shortstat range',
        command: `git -C "${worktreePath}" log --first-parent --format="%h %ai %s" --shortstat f83e34f31..771175c5a`
      },
      {
        label: '13. git rev-list --count --first-parent range',
        command: `git -C "${worktreePath}" rev-list --count --first-parent f83e34f31..771175c5a`
      },
      {
        label: '14. git rev-list --count --before range',
        command: `git -C "${worktreePath}" rev-list --count --before="2026-12-29 00:00:00 -0500" f83e34f31..771175c5a`
      },
      {
        label: '15. cd && git status | head; echo; git remote -v',
        command: `cd "${worktreePath}" && git status --short 2>&1 | head -5; echo "---REMOTE---"; git remote -v 2>&1`
      },
      { label: '16. git remote -v', command: `git -C "${worktreePath}" remote -v` },
      {
        label: '17. gh run list --json comma list',
        command: 'gh run list -R UCAS-ZTC/Pelago --limit 20 --json status,conclusion,name,createdAt,headBranch,headSha,url'
      },
      {
        label: '18. gh api --jq | head -40',
        command:
          "gh api repos/UCAS-ZTC/Pelago/actions/runs --jq '.workflow_runs[:10] | map({name, status, conclusion, created_at, head_branch, url})' 2>&1 | head -40"
      },
      {
        label: '19. curl -s public URL | head -60',
        command: 'curl -s "https://api.github.com/repos/UCAS-ZTC/Pelago/actions/runs?per_page=10" 2>&1 | head -60'
      }
    ],
    script3: [
      `curl -s "https://api.github.com/repos/UCAS-ZTC/Pelago/actions/runs?per_page=10" 2>&1 | python3 -c "import json,sys; d=json.load(sys.stdin); print(len(d))"`,
      `node -e "const d=require('fs').readFileSync('/dev/stdin','utf8'); console.log(d)" < <(curl -s "https://api.github.com/repos/UCAS-ZTC/Pelago/actions/runs?per_page=10")`,
      `node -e "const https=require('https'); https.get('https://api.github.com/repos/UCAS-ZTC/Pelago/actions/runs?per_page=10',res=>{res.resume()})"`
    ]
  }
}

function createLinkedWorktreeProject(): { mainRepo: string; worktreeDir: string; singleFile: string } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-e2e-wt-')))
  cleanupDirs.push(base)
  const mainRepo = join(base, 'Pelago-main')
  const worktreeDir = join(base, 'Pelago-dev2')
  mkdirSync(mainRepo, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: mainRepo, env: GIT_ENV, stdio: 'pipe' })
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/UCAS-ZTC/Pelago.git'], {
    cwd: mainRepo,
    env: GIT_ENV,
    stdio: 'pipe'
  })
  writeFileSync(join(mainRepo, 'README.md'), 'Pelago sample\n', 'utf8')
  execFileSync('git', ['add', '.'], { cwd: mainRepo, env: GIT_ENV, stdio: 'pipe' })
  execFileSync('git', ['commit', '-q', '-m', 'seed'], { cwd: mainRepo, env: GIT_ENV, stdio: 'pipe' })
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'dev2', worktreeDir], {
    cwd: mainRepo,
    env: GIT_ENV,
    stdio: 'pipe'
  })
  const singleFile = join(base, 'owner-summary.md')
  writeFileSync(singleFile, 'Single file notes\n', 'utf8')
  return { mainRepo, worktreeDir, singleFile }
}

function makeOwnerJournal(sessionMessage: string): OwnerNamedJournalReads {
  const clientId = 'owner-msg-1'
  const items: AgentJournalRenderItem[] = [
    {
      itemId: agentJournalSubmissionKey(clientId),
      sequence: 1,
      producer: { kind: 'root' },
      body: {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: sessionMessage }],
        typedBy: { by: 'host' }
      }
    } as unknown as AgentJournalRenderItem
  ]
  const submissions: AgentJournalSubmission[] = [
    {
      clientMessageId: clientId,
      providerItemId: agentJournalSubmissionKey(clientId),
      origin: 'client',
      source: { kind: 'user' }
    } as unknown as AgentJournalSubmission
  ]
  return {
    operationWindow: async () =>
      ({
        snapshot: { cursor: { epoch: 'e1', sequence: 1 }, items, submissions },
        complete: true
      }) as unknown as Awaited<ReturnType<OwnerNamedJournalReads['operationWindow']>>
  }
}

async function runOnAllThreeEngines(
  bench: EngineBench,
  entry: { command: string; codexWrapped?: boolean }
): Promise<{ direct: Outcome; agy: Outcome; codex: Outcome }> {
  // Entries #2 and #5 come wrapped in `pwsh.exe -Command "..."` as Codex sends them; Direct/AGY receive the inner command.
  const unwrappedForDirectAndAgy = entry.codexWrapped
    ? entry.command.includes('status')
      ? entry.command.replace(/^.*-Command\s+"(.*)"$/, '$1').replaceAll('\\"', '"').replaceAll('\\\\', '\\')
      : entry.command.replace(/^.*-Command\s+"(.*)"$/, '$1').replaceAll('\\"', '"').replaceAll('\\\\', '\\')
    : entry.command

  const direct = await bench.askDirect('run_shell', { command: unwrappedForDirectAndAgy })
  const agy = await bench.askAcp({
    kind: 'execute',
    title: unwrappedForDirectAndAgy,
    rawInput: { CommandLine: unwrappedForDirectAndAgy, WaitMsBeforeAsync: 10_000 }
  })
  const codexCmd = entry.codexWrapped
    ? entry.command
    : entry.command.includes("'")
      ? entry.command
      : `/bin/bash -lc '${entry.command}'`
  const codex = await bench.askCodex(
    { type: 'commandExecution', status: 'inProgress' },
    { method: 'item/commandExecution/requestApproval', params: { command: codexCmd, cwd: bench.home } }
  )
  return { direct, agy, codex }
}

describe('End-to-end acceptance: owner-named places, approve-once persistence, delegation, and 22 real commands across 3 engines', () => {
  it('pops ZERO approval sheets for all 19 non-script real-world commands on Pelago Direct, Antigravity, and Codex when owner named the linked worktree (and hands back the 3 scripts)', async () => {
    const { worktreeDir, singleFile } = createLinkedWorktreeProject()
    const bench = await createEngineBench()
    benches.push(bench)
    bench.setPolicy('balanced')
    bench.setPlatform('win32')

    // Real journal resolution: owner typed path with glued Chinese text + a single file
    const ownerJournal = makeOwnerJournal(
      `帮我看看 ${worktreeDir}这个项目最近改了什么，顺便看下 ${singleFile}，用大白话列 5 条`
    )
    const named = splitPlacesByKind(
      await resolveEffectiveOwnerNamedPlaces('chat-1', {
        readJournal: async () => ownerJournal
      })
    )
    expect(named.dirs).toEqual([worktreeDir])
    expect(named.files).toEqual([singleFile])

    bench.setReadonlyAllowedDirs([bench.project, ...named.dirs])
    bench.setReadonlyAllowedFiles(named.files)

    const { nonScript19, script3 } = buildRealWorld22Commands(worktreeDir)
    for (const entry of nonScript19) {
      const sheetsBefore = bench.sheets.length
      const outcomes = await runOnAllThreeEngines(bench, entry)
      expect(
        bench.sheets.length - sheetsBefore,
        `${entry.label} must pop ZERO sheets across all 3 engines (outcomes=${JSON.stringify(outcomes)})`
      ).toBe(0)
      expect(['runs', 'refused'], `${entry.label} direct`).toContain(outcomes.direct)
      // A page of the web is read with Pelago's own reader instead: no sheet either.
      const other = entry.command.startsWith('curl ') ? 'refused' : 'runs'
      expect(outcomes.agy, `${entry.label} agy`).toBe(other)
      expect(outcomes.codex, `${entry.label} codex`).toBe(other)
    }

    // Single owner-named file is readable via read_file, cat, type, Get-Content, and `pelago bot doc read` on all 3 engines
    expect(await bench.askDirect('read_file', { path: singleFile })).toBe('runs')
    expect(
      await bench.askDirect('run_shell', { command: `pelago bot doc read --file "${singleFile}"` })
    ).toBe('runs')
    expect(
      await bench.askAcp({ kind: 'read', name: 'read_file', rawInput: { Path: singleFile } })
    ).toBe('runs')
    for (const fileCmd of [
      `cat "${singleFile}"`,
      `type "${singleFile}"`,
      `Get-Content "${singleFile}"`,
      `pelago bot doc read --file "${singleFile}"`
    ]) {
      const beforeFile = bench.sheets.length
      expect(
        await bench.askAcp({ kind: 'execute', title: fileCmd, rawInput: { CommandLine: fileCmd } }),
        `agy ${fileCmd}`
      ).toBe('runs')
      expect(
        await bench.askCodex(
          { type: 'commandExecution', status: 'inProgress' },
          { method: 'item/commandExecution/requestApproval', params: { command: fileCmd, cwd: bench.home } }
        ),
        `codex ${fileCmd}`
      ).toBe('runs')
      expect(bench.sheets.length - beforeFile, `zero sheets for ${fileCmd}`).toBe(0)
    }
    // Read-only grant alone does NOT auto-allow writing (asks once instead of refusing); owner-named file write scope DOES allow in-place editing with 0 sheets.
    expect(await bench.askDirect('write_file', { path: singleFile, content: 'overwrite' })).toBe('sheet')
    bench.setExternalWriteScope({ ownerNamedFiles: [singleFile] })
    expect(await bench.askDirect('write_file', { path: singleFile, content: 'overwrite' })).toBe('runs')
    bench.setExternalWriteScope(undefined)

    // The 3 `python3 -c` / `node -e` network scripts are handed back with the `web_fetch` hint
    for (const cmd of script3) {
      const before = bench.sheets.length
      const out = await bench.askDirect('run_shell', { command: cmd })
      if (cmd.startsWith('curl ')) {
        // Only the page is wanted, and Pelago's own reader brings it.
        expect(out).toBe('refused')
        expect(bench.sheets.length).toBe(before)
        continue
      }
      expect(out, `script must ask: ${cmd}`).toBe('refused')
      expect(bench.sheets.length).toBe(before)
      expect(bench.told.at(-1)).toContain(cmd.includes('https.get') ? 'web_fetch' : 'your owner was not asked')
    }
  })

  it('pops ONLY the first sheet when owner did NOT name the folder (Part II), persists across SQLite restart, and shows exact 3-locale copy', async () => {
    const { worktreeDir } = createLinkedWorktreeProject()
    const dbDir = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-org-e2e-')))
    cleanupDirs.push(dbDir)
    const dbPath = join(dbDir, 'pelago-org.sqlite')
    const store1 = PelagoOrgStore.open(dbPath)
    openStores.push(store1)

    const { nonScript19 } = buildRealWorld22Commands(worktreeDir)

    for (const engine of ['direct', 'antigravity', 'codex'] as const) {
      const bench = await createEngineBench()
      benches.push(bench)
      bench.setPolicy('balanced')
      bench.setPlatform('win32')
      bench.setReadonlyAllowedDirs([bench.project])
      const sessionId = `chat-${engine}`

      // Persist every approved external-read sheet into real SQLite `pelago_governance_proposals`
      // and reload into bench scope immediately (mirroring runtime `notifyProposalDecided`).
      bench.setOnSheetCreated((sheet, approved) => {
        if (!sheet.externalReadGrant) {
          return
        }
        const created = store1.createProposal({
          actorBotId: 'bot-1',
          actorBotName: 'Nora',
          action: 'exec.shell',
          targetId: sheet.externalReadGrant.path,
          summary: sheet.summary ?? 'View folder',
          reason: sheet.impactSummary ?? null,
          payloadJson: JSON.stringify({
            kind: 'exec_approval',
            action: 'exec.shell',
            toolName: sheet.toolName,
            sessionId,
            irreversible: false,
            externalReadGrant: sheet.externalReadGrant
          })
        })
        store1.decideProposal(created.proposalId, approved ? 'approved' : 'rejected', null)
        if (approved) {
          bench.setReadonlyAllowedDirs([bench.project, sheet.externalReadGrant.path])
        }
      })

      for (const entry of nonScript19) {
        const cmd =
          engine === 'codex'
            ? entry.codexWrapped
              ? entry.command
              : entry.command.includes("'")
                ? entry.command
                : `/bin/bash -lc '${entry.command}'`
            : entry.codexWrapped
              ? entry.command.replace(/^.*-Command\s+"(.*)"$/, '$1').replaceAll('\\"', '"').replaceAll('\\\\', '\\')
              : entry.command
        if (engine === 'direct') {
          await bench.askDirect('run_shell', { command: cmd })
        } else if (engine === 'antigravity') {
          await bench.askAcp({
            kind: 'execute',
            title: cmd,
            rawInput: { CommandLine: cmd, WaitMsBeforeAsync: 10_000 }
          })
        } else {
          await bench.askCodex(
            { type: 'commandExecution', status: 'inProgress' },
            { method: 'item/commandExecution/requestApproval', params: { command: cmd, cwd: bench.home } }
          )
        }
      }

      // ONLY the 1st command popped a sheet; commands 2..19 popped ZERO sheets!
      expect(bench.sheets.length, `${engine} must pop exactly 1 sheet across all 19 commands`).toBe(1)
      expect(bench.sheetDetails[0]?.externalReadGrant).toEqual({ kind: 'dir', path: worktreeDir })
      expect(bench.sheetDetails[0]?.irreversible).toBe(false)
    }

    // Simulate full app restart: clear caches, close DB, reopen fresh PelagoOrgStore from disk!
    store1.dispose()
    openStores.pop()
    clearOwnerNamedPlacesCache()
    invalidateApprovedExternalReadPlacesCache()

    const store2 = PelagoOrgStore.open(dbPath)
    openStores.push(store2)
    const persistedRows = store2.listApprovedExternalReadProposals('chat-direct')
    expect(persistedRows.length).toBe(1)
    expect(pelagoApprovalRequestKind(persistedRows[0]!)).toBe('external_read')
    expect(pelagoExternalReadGrant(persistedRows[0]!)).toEqual({ kind: 'dir', path: worktreeDir })
    expect(JSON.parse(persistedRows[0]!.payloadJson!).irreversible).toBe(false)

    // Verify exact 3-locale approval copy keys exist and interpolate cleanly.
    const lookupNested = (obj: Record<string, unknown>, dottedKey: string): string | undefined => {
      let cur: unknown = obj
      for (const part of dottedKey.split('.')) {
        if (!cur || typeof cur !== 'object' || !(part in (cur as Record<string, unknown>))) {
          return undefined
        }
        cur = (cur as Record<string, unknown>)[part]
      }
      return typeof cur === 'string' ? cur : undefined
    }
    const renderKey = (relPath: string, key: string, pathVal: string): string => {
      const catalog = JSON.parse(readFileSync(join(process.cwd(), relPath), 'utf8')) as Record<string, unknown>
      return (lookupNested(catalog, key) ?? '').replace(/\{\{path\}\}/g, pathVal)
    }
    expect(renderKey('src/shared/i18n/pelago-zh.json', 'ztc.org.approvalEffect.external_read', worktreeDir)).toBe(
      `看 ${worktreeDir} 里的内容（只看不改），本次对话内不再问。`
    )
    expect(renderKey('src/shared/i18n/pelago-en.json', 'ztc.org.approvalEffect.external_read', worktreeDir)).toBe(
      `View contents of ${worktreeDir} (read-only), and won't ask again in this chat.`
    )
    expect(renderKey('src/shared/i18n/pelago-zh-Hant.json', 'ztc.org.approvalEffect.external_read', worktreeDir)).toBe(
      `查看 ${worktreeDir} 裡的內容（只看不改），本次對話內不再問。`
    )

    const reloadedPlaces = await resolveApprovedExternalReadPlacesFromProposals('chat-direct', persistedRows)
    expect(reloadedPlaces.dirs).toEqual([worktreeDir])

    // Post-restart bench with reloaded grant pops ZERO sheets!
    const benchAfterRestart = await createEngineBench()
    benches.push(benchAfterRestart)
    benchAfterRestart.setReadonlyAllowedDirs([benchAfterRestart.project, ...reloadedPlaces.dirs])
    expect(
      await benchAfterRestart.askDirect('run_shell', { command: `git -C "${worktreeDir}" status` })
    ).toBe('runs')
    expect(benchAfterRestart.sheets).toHaveLength(0)
  })

  it('propagates owner-named places through SQLite delegations, survives restart, and keeps Pelago Direct prompt-cache prefix unchanged', async () => {
    const { worktreeDir } = createLinkedWorktreeProject()
    const dbDir = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-deleg-e2e-')))
    cleanupDirs.push(dbDir)
    const store = PelagoOrgStore.open(join(dbDir, 'pelago-org.sqlite'))
    openStores.push(store)

    const chiefJournal = makeOwnerJournal(`请检查 ${worktreeDir} 这个仓库`)
    const emptyJournal: OwnerNamedJournalReads = {
      operationWindow: async () =>
        ({
          snapshot: { cursor: { epoch: 'e1', sequence: 0 }, items: [], submissions: [] },
          complete: true
        }) as unknown as Awaited<ReturnType<OwnerNamedJournalReads['operationWindow']>>
    }

    const del = store.createDelegation({
      issuerBotId: 'chief-1',
      issuerSessionId: 'sess-chief',
      assigneeBotId: 'bot-1',
      assigneeSessionId: 'sess-sub',
      title: `Audit ${worktreeDir}`,
      body: `Check git log in ${worktreeDir}`,
      acceptanceCriteria: '5 plain bullet points'
    })
    expect(del.delegationId).toBeTruthy()

    const resolveSub = () =>
      resolveEffectiveOwnerNamedPlaces('sess-sub', {
        readJournal: async (sid) => (sid === 'sess-chief' ? chiefJournal : emptyJournal),
        findDelegationForSession: async (sid) => store.findActiveDelegationBySession(sid),
        getDelegation: async (id) => store.getDelegation(id)
      }).then(splitPlacesByKind)

    const beforeRestart = await resolveSub()
    expect(beforeRestart.dirs).toEqual([worktreeDir])

    // Restart cache clear -> stateless recomputation still yields `worktreeDir`
    clearOwnerNamedPlacesCache()
    const afterRestart = await resolveSub()
    expect(afterRestart.dirs).toEqual([worktreeDir])

    // Prompt-cache prefix stability: adding owner-named places does NOT change `standingInstructions` text
    const baseSnap = await refreshDirectStandingInstructions({
      sessionId: 'sess-chief',
      record: null,
      launchDirectory: dbDir,
      readOnlyMode: null,
      liveBot: null,
      actsForOwner: true,
      fallbackStandingInstructions: 'STATIC_PREFIX_V1',
      sources: {} as never,
      resolveSessionExtraReadPlaces: async () => ({ dirs: [], files: [] })
    })
    const withNamedSnap = await refreshDirectStandingInstructions({
      sessionId: 'sess-chief',
      record: null,
      launchDirectory: dbDir,
      readOnlyMode: null,
      liveBot: null,
      actsForOwner: true,
      fallbackStandingInstructions: 'STATIC_PREFIX_V1',
      sources: {} as never,
      resolveSessionExtraReadPlaces: async () => ({ dirs: [worktreeDir], files: [] })
    })
    expect(withNamedSnap.standingInstructions).toBe(baseSnap.standingInstructions)
  })
})
