// End-to-end 3-engine tests (Pelago Direct, Antigravity, Codex) for owner-named single-file editing,
// owner-named folder create/edit/grant persistence, Rule 7 ask-once flow, and real audit + byte-for-byte rollback.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PelagoExecFileAfterSnapshot, PelagoExecFileBeforeSnapshot } from '../../shared/ztc-bots/pelago-governance-contract'
import {
  buildExternalWriteScope,
  resolveApprovedExternalWritePlacesFromProposals
} from '../bots/owner-named-places/approved-external-write-places'
import {
  extractRawPathCandidates,
  resolveOwnerNamedPlace,
  type ResolvedOwnerNamedPlace
} from '../bots/owner-named-places/owner-named-path-extract'
import { splitPlacesByKind } from '../bots/owner-named-places/owner-named-places-collector'
import {
  capturePostMutationFileState,
  capturePreMutationFileSnapshot,
  restoreFileFromAuditSnapshot
} from '../bots/pelago-org/pelago-exec-snapshot-store'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { invalidateApprovedExternalWritePlacesCache } from '../bots/owner-named-places/approved-external-write-places'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  getStructuredAgentSessionHost,
  setStructuredAgentSessionHost
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { buildXlsxFromSheets } from '../pelago-office-files/pelago-xlsx-writer'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { runEmployeeTool } from './employee-native-tool-run'

const cleanupDirs: string[] = []
const cleanupBenches: EngineBench[] = []

afterEach(async () => {
  for (const bench of cleanupBenches.splice(0)) {
    await bench.dispose()
  }
  for (const dir of cleanupDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(prefix = 'pelago-own-write-e2e-'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  cleanupDirs.push(dir)
  return dir
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

async function resolveOwnerTexts(texts: readonly string[]) {
  const named: ResolvedOwnerNamedPlace[] = []
  for (const text of texts) {
    for (const candidate of extractRawPathCandidates(text)) {
      const resolved = await resolveOwnerNamedPlace(candidate)
      if (resolved && !named.some((p) => p.kind === resolved.kind && p.path === resolved.path)) {
        named.push(resolved)
      }
    }
  }
  const split = splitPlacesByKind(named)
  return { ...split, writeScope: buildExternalWriteScope(named, { dirs: [], files: [] }) }
}

function buildBudgetWorkbook(): Buffer {
  return buildXlsxFromSheets([
    {
      name: '预算',
      rows: [
        ['项目', '单价', '数量', '小计'],
        ['玫瑰礼盒', 60, 100, '=B2*C2'],
        ['场地布置', 6000, 1, '=B3*C3'],
        ['合计', '', '', '=SUM(D2:D3)']
      ],
      total_rows: 1
    }
  ]).bytes
}

type CapturedAudit = {
  action: 'exec.file_write' | 'exec.file_delete'
  op: 'create' | 'overwrite' | 'edit' | 'delete'
  absPath: string
  displayPath: string
  before: PelagoExecFileBeforeSnapshot | null
  after: PelagoExecFileAfterSnapshot
  approvedProposalId?: string
}

function attachRealSnapshotBridge(bench: EngineBench, capturedAudits: CapturedAudit[]) {
  const baseCtx = bench.context()
  const baseGov = baseCtx.pelagoDirectCollab!.executionGovernance!
  const realBridge = {
    ...baseGov,
    capturePreFileSnapshot: async (input: {
      absPath: string
      displayPath: string
      isExternalSharedMutation: boolean
      isExternalOwnerPlace?: boolean
      isBotHomeSession: boolean
      worktreeId?: string | null
      readOnlyHashOnly?: boolean
    }) =>
      capturePreMutationFileSnapshot({
        absPath: input.absPath,
        displayPath: input.displayPath,
        zoneKind: input.isExternalOwnerPlace ? 'owner_named_place' : 'bot_workspace',
        readOnlyHashOnly: input.readOnlyHashOnly
      }),
    recordFileAudit: async (input: {
      sessionId: string
      botId?: string
      action: 'exec.file_write' | 'exec.file_delete'
      op: 'create' | 'overwrite' | 'edit' | 'delete'
      absPath: string
      displayPath: string
      before: PelagoExecFileBeforeSnapshot | null
      diffPreview?: string
      approvedProposalId?: string
    }) => {
      const zoneKind = input.before?.zoneKind ?? 'bot_workspace'
      const after = await capturePostMutationFileState({
        absPath: input.absPath,
        displayPath: input.displayPath,
        zoneKind,
        op: input.op,
        diffPreview: input.diffPreview
      })
      capturedAudits.push({
        action: input.action,
        op: input.op,
        absPath: input.absPath,
        displayPath: input.displayPath,
        before: input.before,
        after,
        approvedProposalId: input.approvedProposalId
      })
    }
  }
  const makeCtx = (overrides?: Partial<DirectToolDispatchContext>): DirectToolDispatchContext => ({
    ...bench.context(),
    pelagoDirectCollab: {
      ...baseCtx.pelagoDirectCollab!,
      readGovernancePolicy: async () => 'balanced',
      executionGovernance: realBridge
    },
    ...overrides
  })
  return { realBridge, makeCtx }
}

function makeMinimalRuntimeForCli(bench: EngineBench, sessionId: string, extraStore?: PelagoOrgStore) {
  return {
    bots: { enabled: () => true, list: () => [bench.bot] },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    sessions: {
      get: () => null
    },
    pelagoOrg: {
      listDepartments: async () => [],
      listApprovedExternalReadProposals: async (sid: string) =>
        extraStore ? extraStore.listApprovedExternalReadProposals(sid) : [],
      listApprovedExternalWriteProposals: async (sid: string) =>
        extraStore ? extraStore.listApprovedExternalWriteProposals(sid) : [],
      findActiveDelegationForSession: async () => null
    },
    getBotSessionTabs: () => [{ botId: bench.bot.id, sessionId }]
  } as unknown as Parameters<typeof runEmployeeTool>[0]['runtime']
}

describe('Rule 1 & Rule 8: Real Valentine budget .xlsx editing + formula recalculation + byte-for-byte undo across all 3 engines', () => {
  it('Pelago Direct edits owner-named Chinese .xlsx in place with 0 sheets, recalculates formulas, and rolls back byte-for-byte', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-valentine-pd-')
    const planDir = join(dir, '2026情人节活动策划')
    mkdirSync(planDir, { recursive: true })
    const xlsxPath = join(planDir, '预算明细.xlsx')
    const originalBytes = buildBudgetWorkbook()
    writeFileSync(xlsxPath, originalBytes)

    const ownerMsg = `帮我改 ${xlsxPath}，把玫瑰礼盒的数量从 100 改成 150，算一下新的合计。`
    const places = await resolveOwnerTexts([ownerMsg])
    expect(places.files).toEqual([xlsxPath])
    bench.setReadonlyAllowedFiles(places.files)
    bench.setExternalWriteScope(places.writeScope)

    const audits: CapturedAudit[] = []
    const { makeCtx } = attachRealSnapshotBridge(bench, audits)

    // Turn 1: edit C2 (100 -> 150) directly with 0 sheets!
    const editRes = await dispatchDirectToolCall(
      {
        callId: 'c-edit-1',
        name: 'edit_spreadsheet',
        argsJson: JSON.stringify({
          path: xlsxPath,
          changes: [{ cell: 'C2', value: 150 }]
        })
      },
      makeCtx()
    )
    expect(editRes.kind).toBe('result')
    if (editRes.kind === 'result' && editRes.part.kind === 'tool_result') {
      expect(editRes.part.isError).toBe(false)
      expect(editRes.part.text).toContain('15000')
    }
    expect(bench.sheets).toHaveLength(0)

    // Read back through read_file to confirm updated cell and recalculated total.
    const readRes = await dispatchDirectToolCall(
      { callId: 'c-read-1', name: 'read_file', argsJson: JSON.stringify({ path: xlsxPath }) },
      makeCtx()
    )
    expect(readRes.kind).toBe('result')
    if (readRes.kind === 'result' && readRes.part.kind === 'tool_result') {
      expect(readRes.part.isError).toBe(false)
      expect(readRes.part.text).toContain('150')
      expect(readRes.part.text).toContain('15000')
    }

    // Verify audit snapshot has canonical absolute path, owner_named_place zone, and blobId.
    expect(audits).toHaveLength(1)
    const audit1 = audits[0]!
    expect(audit1.before?.zoneKind).toBe('owner_named_place')
    expect(audit1.before?.path).toBe(xlsxPath)
    expect(audit1.before?.displayPath).toBe(xlsxPath)
    expect(audit1.after.path).toBe(xlsxPath)
    expect(audit1.before?.blobId).toMatch(/^[a-f0-9]{64}$/)

    // Turn 2 follow-up without path ("再改成 200"): still 0 sheets!
    const followUpPlaces = await resolveOwnerTexts([ownerMsg, '再把数量改成 200'])
    bench.setExternalWriteScope(followUpPlaces.writeScope)
    const edit2 = await dispatchDirectToolCall(
      {
        callId: 'c-edit-2',
        name: 'edit_spreadsheet',
        argsJson: JSON.stringify({ path: xlsxPath, changes: [{ cell: 'C2', value: 200 }] })
      },
      makeCtx()
    )
    expect(edit2.kind).toBe('result')
    if (edit2.kind === 'result' && edit2.part.kind === 'tool_result') {
      expect(edit2.part.isError).toBe(false)
      expect(edit2.part.text).toContain('18000')
    }
    expect(bench.sheets).toHaveLength(0)

    // Rollback Turn 2 then Turn 1 via real restoreFileFromAuditSnapshot -> exact byte-for-byte original!
    expect(audits).toHaveLength(2)
    await restoreFileFromAuditSnapshot({} as never, audits[1]!.before as never, audits[1]!.after as never)
    await restoreFileFromAuditSnapshot({} as never, audits[0]!.before as never, audits[0]!.after as never)
    const restoredBytes = readFileSync(xlsxPath)
    expect(sha256(restoredBytes)).toBe(sha256(originalBytes))
    expect(restoredBytes.equals(originalBytes)).toBe(true)
  })

  it('Antigravity and Codex edit owner-named .xlsx via pelago bot doc edit and native edits with 0 sheets + real rollback', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-valentine-engines-')
    const spacedDir = join(dir, '2026 情人节 活动策划')
    mkdirSync(spacedDir, { recursive: true })
    const xlsxPath = join(spacedDir, '预算 明细.xlsx')
    const txtPath = join(spacedDir, '文案 备注.md')
    const originalXlsx = buildBudgetWorkbook()
    writeFileSync(xlsxPath, originalXlsx)
    writeFileSync(txtPath, '玫瑰礼盒数量：100\n')

    const changesPath = join(bench.home, 'changes.json')
    writeFileSync(changesPath, JSON.stringify([{ cell: 'C2', value: 150 }]))

    const places = await resolveOwnerTexts([`帮我改 "${xlsxPath}" 和 "${txtPath}"`])
    bench.setReadonlyAllowedFiles(places.files)
    bench.setExternalWriteScope(places.writeScope)

    // 1. Both AGY and Codex pass `pelago bot doc edit` with 0 sheets!
    const cliCmd = `pelago bot doc edit --file "${xlsxPath}" --changes "${changesPath}"`
    expect(
      await bench.askAcp({ kind: 'execute', title: cliCmd, rawInput: { CommandLine: cliCmd } })
    ).toBe('runs')
    expect(
      await bench.askCodex(
        { type: 'commandExecution', status: 'inProgress' },
        { method: 'item/commandExecution/requestApproval', params: { command: cliCmd, cwd: bench.home } }
      )
    ).toBe('runs')
    expect(bench.sheets).toHaveLength(0)

    // 2. Execute the real CLI tool (`dispatchDirectToolCall` with `invokedViaEmployeeCli: true`) & verify rollback!
    const audits: CapturedAudit[] = []
    const { makeCtx } = attachRealSnapshotBridge(bench, audits)
    const cliExec = await dispatchDirectToolCall(
      {
        callId: 'c-cli-edit',
        name: 'edit_spreadsheet',
        argsJson: JSON.stringify({ path: xlsxPath, changes: [{ cell: 'C2', value: 150 }] })
      },
      makeCtx({ invokedViaEmployeeCli: true })
    )
    expect(cliExec.kind).toBe('result')
    if (cliExec.kind === 'result' && cliExec.part.kind === 'tool_result') {
      expect(cliExec.part.isError).toBe(false)
      expect(cliExec.part.text).toContain('15000')
    }
    expect(bench.sheets).toHaveLength(0)
    expect(audits).toHaveLength(1)
    expect(audits[0]!.before?.zoneKind).toBe('owner_named_place')
    await restoreFileFromAuditSnapshot({} as never, audits[0]!.before as never, audits[0]!.after as never)
    expect(readFileSync(xlsxPath).equals(originalXlsx)).toBe(true)

    // 3. Native AGY edit & Codex apply_patch on the owner-named text file with spaces: 0 sheets!
    const startAudits = bench.audits.length
    expect(
      await bench.askAcp({
        kind: 'edit',
        name: 'edit_file',
        rawInput: { Path: txtPath, Target: '100', Replacement: '150' }
      })
    ).toBe('runs')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: txtPath, kind: { type: 'update' }, diff: '-100\n+150\n' }] },
        { method: 'item/fileChange/requestApproval' },
        { complete: true }
      )
    ).toBe('runs')
    expect(bench.sheets).toHaveLength(0)
    await expect.poll(() => bench.audits.length).toBeGreaterThanOrEqual(startAudits + 1)
    expect(bench.audits.at(-1)?.target).toBe(txtPath)
  })
})

describe('Rule 2: Owner-named folder (0 sheets for new file/subfolder, 1 sheet once per chat for existing files)', () => {
  it('allows creating brand-new files and subfolders with 0 sheets across all 3 engines, and undo removes the created file', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-named-dir-')
    const ownerFolder = join(dir, '活动方案')
    mkdirSync(ownerFolder, { recursive: true })

    const places = await resolveOwnerTexts([`新方案都存到 ${ownerFolder} 里`])
    bench.setReadonlyAllowedDirs([bench.project, ...places.dirs])
    bench.setExternalWriteScope(places.writeScope)

    const newMd = join(ownerFolder, '新建总结.md')
    const newXlsx = join(ownerFolder, '新建报价.xlsx')
    const newSubDir = join(ownerFolder, '子目录')

    // All 3 engines allow creating brand-new files with 0 sheets.
    expect(await bench.askDirect('write_file', { path: newMd, content: '# 总结' })).toBe('runs')
    expect(
      await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: newMd, Content: '# 总结' } })
    ).toBe('runs')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: newMd, kind: { type: 'add' }, diff: '+# 总结' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('runs')

    // Creating a new subfolder via mkdir needs 0 sheets across all 3 engines.
    const mkdirCmd = `mkdir "${newSubDir}"`
    expect(await bench.askDirect('run_shell', { command: mkdirCmd })).toBe('runs')
    expect(
      await bench.askAcp({ kind: 'execute', title: mkdirCmd, rawInput: { CommandLine: mkdirCmd } })
    ).toBe('runs')
    expect(
      await bench.askCodex(
        { type: 'commandExecution', status: 'inProgress' },
        { method: 'item/commandExecution/requestApproval', params: { command: mkdirCmd, cwd: bench.home } }
      )
    ).toBe('runs')
    expect(bench.sheets).toHaveLength(0)

    // Real write + undo removes the newly created file cleanly.
    const audits: CapturedAudit[] = []
    const { makeCtx } = attachRealSnapshotBridge(bench, audits)
    const created = await dispatchDirectToolCall(
      {
        callId: 'c-new-xlsx',
        name: 'create_spreadsheet',
        argsJson: JSON.stringify({ path: newXlsx, sheets: [{ name: 'S1', rows: [['A'], [1]] }] })
      },
      makeCtx()
    )
    expect(created.kind).toBe('result')
    expect(existsSync(newXlsx)).toBe(true)
    expect(bench.sheets).toHaveLength(0)
    expect(audits).toHaveLength(1)
    expect(audits[0]!.before?.existed).toBe(false)
    expect(audits[0]!.before?.zoneKind).toBe('owner_named_place')

    await restoreFileFromAuditSnapshot({} as never, audits[0]!.before as never, audits[0]!.after as never)
    expect(existsSync(newXlsx)).toBe(false)
  })

  it('asks ONCE for existing files in an owner-named folder, persists externalWriteGrant in SQLite across restart, and isolates read-only grants', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-folder-grant-')
    const ownerFolder = join(dir, '客户资料')
    mkdirSync(ownerFolder, { recursive: true })
    const fileA = join(ownerFolder, 'a.md')
    const fileB = join(ownerFolder, 'b.md')
    writeFileSync(fileA, 'old A')
    writeFileSync(fileB, 'old B')

    const dbPath = join(dir, 'org.sqlite')
    const store1 = PelagoOrgStore.open(dbPath)

    // Only folder was named by owner — NOT fileA/fileB directly.
    bench.setReadonlyAllowedDirs([bench.project, ownerFolder])
    bench.setExternalWriteScope({ ownerNamedDirs: [ownerFolder] })

    // Persist any approved externalWriteGrant into real SQLite just like host runtime does.
    bench.setOnSheetCreated((sheet, approved) => {
      if (!sheet.externalWriteGrant) {
        return
      }
      const created = store1.createProposal({
        actorBotId: bench.bot.id,
        actorBotName: bench.bot.name,
        action: 'exec.file_write',
        targetId: sheet.externalWriteGrant.path,
        summary: sheet.summary ?? 'Edit folder',
        payloadJson: JSON.stringify({
          kind: 'exec_approval',
          action: 'exec.file_write',
          sessionId: 'chat-1',
          irreversible: false,
          externalWriteGrant: sheet.externalWriteGrant
        })
      })
      store1.decideProposal(created.proposalId, approved ? 'approved' : 'rejected', null)
    })

    // 1st edit of existing file in owner-named folder pops 1 reversible sheet with externalWriteGrant.
    expect(await bench.askDirect('write_file', { path: fileA, content: 'new A' })).toBe('sheet')
    expect(bench.sheetDetails).toHaveLength(1)
    expect(bench.sheetDetails[0]?.irreversible).toBe(false)
    expect(bench.sheetDetails[0]?.externalWriteGrant).toEqual({ kind: 'dir', path: ownerFolder })
    expect(bench.sheetDetails[0]?.impactSummary).toContain('undone')
    expect(bench.sheetDetails[0]?.impactSummary).toContain("won't ask again in this chat")

    // Close & reopen SQLite to prove restart persistence, then load approved write grants!
    store1.dispose()
    const store2 = PelagoOrgStore.open(dbPath)
    try {
      const approved = await resolveApprovedExternalWritePlacesFromProposals(
        'chat-1',
        store2.listApprovedExternalWriteProposals('chat-1')
      )
      expect(approved).toEqual({ dirs: [ownerFolder], files: [] })

      bench.setExternalWriteScope(
        buildExternalWriteScope([{ kind: 'dir', path: ownerFolder, wasSymlink: false }], approved)
      )

      // Subsequent edits to fileA AND another existing fileB need 0 sheets across ALL 3 engines!
      const sheetsBefore = bench.sheets.length
      expect(await bench.askDirect('write_file', { path: fileA, content: 'new A2' })).toBe('runs')
      expect(await bench.askDirect('write_file', { path: fileB, content: 'new B' })).toBe('runs')
      expect(
        await bench.askAcp({ kind: 'edit', name: 'edit_file', rawInput: { Path: fileB, Target: 'old', Replacement: 'new' } })
      ).toBe('runs')
      expect(
        await bench.askCodex(
          { type: 'fileChange', changes: [{ path: fileB, kind: { type: 'update' }, diff: '-old B\n+new B\n' }] },
          { method: 'item/fileChange/requestApproval' }
        )
      ).toBe('runs')
      expect(bench.sheets.length).toBe(sheetsBefore)

      // Another chat (`chat-2`) has NO persisted write grant.
      expect(store2.listApprovedExternalWriteProposals('chat-2')).toHaveLength(0)

      // Read-only grant alone NEVER authorizes existing-file write without asking!
      bench.setExternalWriteScope(undefined)
      bench.setOnSheetCreated(undefined)
      expect(await bench.askDirect('write_file', { path: fileB, content: 'from ro' })).toBe('sheet')
    } finally {
      store2.dispose()
    }
  })
})

describe('Rule 7: Unmentioned non-forbidden paths ask ONCE across all 3 engines (never give up), forbidden paths refuse immediately', () => {
  it('asks once for unmentioned read & write on Direct, AGY, and Codex; succeeds on approval and touches nothing on reject', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-unmentioned-')
    const targetDir = join(dir, 'unmentioned')
    mkdirSync(targetDir, { recursive: true })
    const notePath = join(targetDir, 'note.md')
    const xlsxPath = join(targetDir, 'sheet.xlsx')
    const originalNote = 'hello unmentioned'
    const originalXlsx = buildBudgetWorkbook()
    writeFileSync(notePath, originalNote)
    writeFileSync(xlsxPath, originalXlsx)
    const changesPath = join(bench.home, 'c.json')
    writeFileSync(changesPath, JSON.stringify([{ cell: 'C2', value: 120 }]))

    // Nothing named by owner!
    bench.setReadonlyAllowedDirs([bench.project])
    bench.setReadonlyAllowedFiles([])
    bench.setExternalWriteScope(undefined)

    // 1. Read unmentioned file: pops 1 external_read sheet on all 3 engines (Direct read_file, AGY/Codex bot doc read & native read).
    const readCmd = `pelago bot doc read --file "${notePath}"`
    expect(await bench.askDirect('read_file', { path: notePath })).toBe('sheet')
    expect(bench.sheetDetails.at(-1)?.externalReadGrant).toEqual({ kind: 'dir', path: targetDir })
    expect(await bench.askAcp({ kind: 'read', name: 'read_file', rawInput: { Path: notePath } })).toBe('sheet')
    expect(await bench.askAcp({ kind: 'execute', title: readCmd, rawInput: { CommandLine: readCmd } })).toBe('sheet')
    expect(
      await bench.askCodex(
        { type: 'commandExecution', status: 'inProgress' },
        { method: 'item/commandExecution/requestApproval', params: { command: readCmd, cwd: bench.home } }
      )
    ).toBe('sheet')

    // 2. Write/edit unmentioned file: pops 1 external_write sheet on all 3 engines!
    const editCmd = `pelago bot doc edit --file "${xlsxPath}" --changes "${changesPath}"`
    expect(await bench.askDirect('edit_spreadsheet', { path: xlsxPath, changes: [{ cell: 'C2', value: 120 }] })).toBe('sheet')
    expect(bench.sheetDetails.at(-1)?.externalWriteGrant).toEqual({ kind: 'dir', path: targetDir })
    expect(await bench.askAcp({ kind: 'edit', name: 'edit_file', rawInput: { Path: notePath, Target: 'hello', Replacement: 'hi' } })).toBe('sheet')
    expect(await bench.askAcp({ kind: 'execute', title: editCmd, rawInput: { CommandLine: editCmd } })).toBe('sheet')
    expect(
      await bench.askCodex(
        { type: 'commandExecution', status: 'inProgress' },
        { method: 'item/commandExecution/requestApproval', params: { command: editCmd, cwd: bench.home } }
      )
    ).toBe('sheet')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: notePath, kind: { type: 'update' }, diff: '-hello unmentioned\n+hi unmentioned\n' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('sheet')

    // 3. Real Pelago Direct execution: rejects -> file untouched; approves -> edits and records audit!
    const audits: CapturedAudit[] = []
    const { makeCtx } = attachRealSnapshotBridge(bench, audits)
    bench.setApprove(false)
    const rejected = await dispatchDirectToolCall(
      { callId: 'c-rej', name: 'write_file', argsJson: JSON.stringify({ path: notePath, content: 'should not write' }) },
      makeCtx()
    )
    expect(rejected.kind).toBe('result')
    if (rejected.kind === 'result' && rejected.part.kind === 'tool_result') {
      expect(rejected.part.isError).toBe(true)
    }
    expect(readFileSync(notePath, 'utf8')).toBe(originalNote)

    bench.setApprove(true)
    const approved = await dispatchDirectToolCall(
      { callId: 'c-ok', name: 'write_file', argsJson: JSON.stringify({ path: notePath, content: 'updated after approval' }) },
      makeCtx()
    )
    expect(approved.kind).toBe('result')
    if (approved.kind === 'result' && approved.part.kind === 'tool_result') {
      expect(approved.part.isError).toBe(false)
    }
    expect(readFileSync(notePath, 'utf8')).toBe('updated after approval')

    // 4. Forbidden paths (.env, .git/config, /etc/hosts) are refused immediately with 0 sheets across ALL 3 engines!
    const gitDir = join(targetDir, '.git')
    mkdirSync(gitDir, { recursive: true })
    const gitConfig = join(gitDir, 'config')
    const envPath = join(targetDir, '.env')
    writeFileSync(gitConfig, '[core]\n')
    writeFileSync(envPath, 'KEY=1\n')

    const beforeForbidden = bench.sheets.length
    for (const bad of [gitConfig, envPath, '/etc/hosts']) {
      expect(await bench.askDirect('write_file', { path: bad, content: 'x' }), `pd ${bad}`).toBe('refused')
      expect(
        await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: bad, Content: 'x' } }),
        `agy ${bad}`
      ).toBe('refused')
      expect(
        await bench.askCodex(
          { type: 'fileChange', changes: [{ path: bad, kind: { type: 'update' }, diff: '+x' }] },
          { method: 'item/fileChange/requestApproval' }
        ),
        `codex ${bad}`
      ).toBe('refused')
    }
    expect(bench.sheets.length).toBe(beforeForbidden)
  })

  it('runEmployeeTool reads and edits external files via CLI helper with real runtime wiring (no double sheet)', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-cli-tool-')
    const targetDir = join(dir, 'docs')
    mkdirSync(targetDir, { recursive: true })
    const xlsxPath = join(targetDir, 'plan.xlsx')
    writeFileSync(xlsxPath, buildBudgetWorkbook())
    const changesPath = join(bench.home, 'edits.json')
    writeFileSync(changesPath, JSON.stringify([{ cell: 'C2', value: 180 }]))

    const dbPath = join(dir, 'org.sqlite')
    const store = PelagoOrgStore.open(dbPath)
    const prevHost = getStructuredAgentSessionHost()
    bench.bot.folderWorkspaceId = 'fw-bot-1'
    const botWorkspaceId = folderWorkspaceKey(bench.bot.folderWorkspaceId)
    setStructuredAgentSessionHost({
      journalReads: () => null,
      conversation: () => null,
      deps: {
        store: {
          getConversation: (sid: string) =>
            sid === 'chat-1' ? { location: { workspaceId: botWorkspaceId } } : null,
          getRecord: (sid: string) =>
            sid === 'chat-1' ? { sessionId: sid, location: { workspaceId: botWorkspaceId } } : null
        }
      }
    } as never)
    try {
      invalidateApprovedExternalWritePlacesCache('chat-1')
      bench.setOnSheetCreated((sheet, approved) => {
        if (sheet.externalWriteGrant && approved) {
          const created = store.createProposal({
            actorBotId: bench.bot.id,
            actorBotName: bench.bot.name,
            action: 'exec.file_write',
            targetId: sheet.externalWriteGrant.path,
            summary: sheet.summary ?? 'Edit',
            payloadJson: JSON.stringify({
              kind: 'exec_approval',
              action: 'exec.file_write',
              sessionId: 'chat-1',
              irreversible: false,
              externalWriteGrant: sheet.externalWriteGrant
            })
          })
          store.decideProposal(created.proposalId, 'approved', null)
          invalidateApprovedExternalWritePlacesCache('chat-1')
        }
      })

      // Step 1: AGY desk intercepts `pelago bot doc edit` on unmentioned path -> pops 1 sheet, persists grant!
      const cliCmd = `pelago bot doc edit --file "${xlsxPath}" --changes "${changesPath}"`
      expect(await bench.askAcp({ kind: 'execute', title: cliCmd, rawInput: { CommandLine: cliCmd } })).toBe('sheet')
      expect(bench.sheets).toHaveLength(1)

      // Step 2: CLI invokes `runEmployeeTool` -> loads persisted grant from SQLite -> 0 SECOND SHEETS!
      const runtime = makeMinimalRuntimeForCli(bench, 'chat-1', store)
      const res = await runEmployeeTool(
        {
          runtime,
          collab: bench.context().pelagoDirectCollab!,
          readSessionActsForOwner: () => true,
          folderOf: async () => bench.home
        },
        {
          bot: bench.bot,
          sessionId: 'chat-1',
          permission: 'accept-edits',
          tool: 'edit_spreadsheet',
          args: { path: xlsxPath },
          from: changesPath,
          signal: new AbortController().signal
        }
      )
      expect(res.isError).toBe(false)
      expect(res.text).toContain('16800')
      // Total sheets across desk + CLI execution MUST be strictly 1!
      expect(bench.sheets).toHaveLength(1)
    } finally {
      setStructuredAgentSessionHost(prevHost)
      invalidateApprovedExternalWritePlacesCache('chat-1')
      store.dispose()
    }
  })
})
