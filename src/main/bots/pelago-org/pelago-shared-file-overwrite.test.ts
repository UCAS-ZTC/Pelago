// Tests for same-name file overwrite protection in shared folders across Pelago Direct, Antigravity, and Codex.
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { mergeAcpCall, readAcpEmployeeAction } from '../../acp/requests/acp-employee-action-reader'
import { codexFileChangeAction } from '../../codex/structured/prompts/codex-employee-action-reader'
import { createEmployeeActionDesk } from '../../employee-actions/employee-action-desk'
import { createPelagoDirectExecutionGovernanceBridge } from '../../pelago-direct/pelago-direct-exec-governance'
import { PelagoDirectPromptRegistry } from '../../pelago-direct/pelago-direct-prompt-registry'
import { resetSharedFileGuardMemoryForTests } from '../../pelago-direct/pelago-direct-shared-file-guard'
import { dispatchDirectToolCall, type DirectToolDispatchContext } from '../../pelago-direct/pelago-direct-tool-dispatch'
import { resolveVaultDownloadTarget, writeVaultDownload } from '../../pelago-direct/pelago-direct-vault-download'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { PelagoArtifactsStore } from '../pelago-artifacts/pelago-artifacts-store'
import { PelagoOrgStore } from './pelago-org-store'

const SAMPLE_SHEETS = [{ name: 'Stock', rows: [['Fruit', 'Qty'], ['Apple', 10]] }]
const SAMPLE_SHEETS_B = [{ name: 'Stock', rows: [['Fruit', 'Qty'], ['Banana', 99]] }]

const SAMPLE_PPTX_SPEC = {
  title: 'Fruit Deck',
  themeId: 'nebula-aura-light',
  slides: [
    { id: 's1', layout: 'cover', title: 'Fruit Inventory', subtitle: 'Summary', citations: [] }
  ]
}

const ONE_PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b8AAAAASUVORK5CYII='

type Harness = Awaited<ReturnType<typeof createSharedWriteHarness>>

async function createSharedWriteHarness() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-shared-overwrite-')))
  const botsRoot = join(root, '.orca', 'bots')
  const homeA = join(botsRoot, 'bot-a')
  const homeB = join(botsRoot, 'bot-b')
  const homeC = join(botsRoot, 'bot-c')
  const homeMgr = join(botsRoot, 'bot-mgr')
  const sharedDir = join(botsRoot, '_shared', 'deliverables')
  const deptDir = join(botsRoot, '_departments', 'ops', 'deliverables')
  const channelDir = join(root, 'channel-room')
  for (const dir of [homeA, homeB, homeC, homeMgr, sharedDir, deptDir, channelDir]) {
    await mkdir(dir, { recursive: true })
  }

  const orgStore = PelagoOrgStore.open(join(root, 'pelago-org.sqlite'))
  const artifactsStore = PelagoArtifactsStore.open(join(root, 'pelago-artifacts.sqlite'))
  const bots: Bot[] = [
    { id: 'bot-a', name: 'Alice', folder: 'bot-a', agent: 'pelago-direct', paused: false } as Bot,
    { id: 'bot-b', name: 'Bob', folder: 'bot-b', agent: 'antigravity', paused: false } as Bot,
    { id: 'bot-c', name: 'Carol', folder: 'bot-c', agent: 'codex', paused: false } as Bot,
    { id: 'bot-mgr', name: 'Manager', folder: 'bot-mgr', agent: 'pelago-direct', paused: false } as Bot
  ]
  const homes: Record<string, string> = {
    'bot-a': homeA,
    'bot-b': homeB,
    'bot-c': homeC,
    'bot-mgr': homeMgr
  }

  let policy: PelagoGovernancePolicy = 'balanced'
  let listFileAuditsShouldThrow = false
  const proposalsCreated: string[] = []
  const ownerMessagesBySession = new Map<string, string[]>()

  const runtime = {
    bots: { enabled: () => true, list: () => bots },
    pelagoOrg: {
      recordAudit: async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) => orgStore.appendAudit(input),
      listFileAudits: async (limit = 1000, fileName = '') => {
        if (listFileAuditsShouldThrow) {
          throw new Error('SQLITE_BUSY: database is locked')
        }
        return orgStore.listFileAudits(limit, fileName)
      },
      listDelegations: async (filter?: Parameters<PelagoOrgStore['listDelegations']>[0]) =>
        orgStore.listDelegations(filter),
      findActiveDelegationForSession: async (sessionId: string) =>
        orgStore.findActiveDelegationBySession(sessionId),
      markAuditRolledBack: async (id: string) => orgStore.markAuditRolledBack(id),
      getProposal: async (id: string) => orgStore.getProposal(id),
      createProposal: async (input: { toolName?: string; summary?: string }) => {
        proposalsCreated.push(`${input.toolName ?? 'unknown'}:${input.summary ?? ''}`)
        return { proposalId: `P-${proposalsCreated.length}`, approverBotId: null }
      },
      store: () => orgStore
    },
    pelagoArtifacts: {
      list: async (filter?: Parameters<PelagoArtifactsStore['list']>[0]) => artifactsStore.list(filter),
      save: async (art: Parameters<PelagoArtifactsStore['save']>[0]) => artifactsStore.save(art)
    }
  } as unknown as OrcaRuntimeService

  const baseBridge = createPelagoDirectExecutionGovernanceBridge(runtime)
  const bridge = {
    ...baseBridge,
    requestApproval: async (input: { toolName: string; summary: string }) => {
      proposalsCreated.push(`${input.toolName}:${input.summary}`)
      return { approved: true, proposalId: `P-${proposalsCreated.length}`, note: null }
    },
    readVerifiedOwnerMessages: async (sessionId: string) =>
      (ownerMessagesBySession.get(sessionId) ?? []).map((text, idx) => ({
        messageId: `msg-${idx + 1}`,
        sessionId,
        text,
        observedAt: Date.now() - 1_000
      }))
  }

  let seq = 0
  const makeCtx = (
    botId: string,
    opts?: { sessionId?: string; turnId?: string; writableDirs?: string[]; invokedViaEmployeeCli?: boolean }
  ): DirectToolDispatchContext => {
    const bot = bots.find((b) => b.id === botId)!
    return {
      sessionId: opts?.sessionId ?? `sess-${botId}`,
      turnId: opts?.turnId ?? 'turn-1',
      agent: bot.agent,
      botId: bot.id,
      initialBotId: bot.id,
      isBotHomeSession: true,
      hasBoundPersona: false,
      isStructuredWorkerSession: false,
      actsForOwner: true,
      launchDirectory: homes[botId]!,
      writableAllowedDirs: opts?.writableDirs ?? [sharedDir, deptDir, channelDir],
      readonlyAllowedDirs: [],
      permissionMode: 'accept-edits',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: { appendItem: () => {}, appendTombstone: () => {}, publish: () => {} } as never,
      signal: new AbortController().signal,
      secrets: [],
      turnScope: AGENT_JOURNAL_THREAD_SCOPE,
      ...(opts?.invokedViaEmployeeCli ? { invokedViaEmployeeCli: true } : {}),
      pelagoDirectCollab: {
        readGovernancePolicy: async () => policy,
        executionGovernance: bridge
      } as never
    }
  }

  const callTool = async (
    botId: string,
    name: string,
    args: Record<string, unknown>,
    opts?: Parameters<typeof makeCtx>[1]
  ) => {
    const outcome = await dispatchDirectToolCall(
      { callId: `call-${++seq}`, name, argsJson: JSON.stringify(args) },
      makeCtx(botId, opts)
    )
    expect(outcome.kind).toBe('result')
    if (outcome.kind !== 'result' || outcome.part.kind !== 'tool_result') {
      throw new Error('Unexpected tool outcome')
    }
    return { text: outcome.part.text, isError: outcome.part.isError === true }
  }

  const desk = createEmployeeActionDesk({
    employeeOf: (sessionId) => {
      const bot = bots.find((b) => sessionId === `sess-${b.id}` || sessionId.startsWith(`sess-${b.id}:`))
      return bot ? { bot, isIsolatedStep: false } : null
    },
    actsForOwner: async () => true,
    context: async (employee, input) => ({
      ...makeCtx(employee.bot.id, { sessionId: input.sessionId, turnId: input.turnId ?? 'turn-1' }),
      onOtherEngine: true,
      signal: input.signal
    }),
    installedTool: async () => null
  })

  return {
    root,
    homeA,
    homeB,
    homeC,
    homeMgr,
    sharedDir,
    deptDir,
    channelDir,
    orgStore,
    artifactsStore,
    bots,
    proposalsCreated,
    ownerMessagesBySession,
    makeCtx,
    callTool,
    desk,
    setPolicy: (next: PelagoGovernancePolicy) => void (policy = next),
    setListFileAuditsShouldThrow: (v: boolean) => void (listFileAuditsShouldThrow = v),
    dispose: async () => {
      orgStore.dispose()
      artifactsStore.dispose()
      await rm(root, { recursive: true, force: true })
    }
  }
}

let h: Harness
beforeEach(async () => {
  h = await createSharedWriteHarness()
})
afterEach(async () => {
  resetSharedFileGuardMemoryForTests()
  await h.dispose()
})

describe('same-name file overwrite protection in shared folders', () => {
  it('blocks a second employee creating the same Excel file in shared, department, and channel folders with author, time, edit hint, and free filename', async () => {
    for (const dir of [h.sharedDir, h.deptDir, h.channelDir]) {
      const target = join(dir, '\u6c34\u679c\u5e93\u5b58.xlsx')
      const created = await h.callTool('bot-a', 'create_spreadsheet', { path: target, sheets: SAMPLE_SHEETS })
      expect(created.isError).toBe(false)
      const originalBytes = await readFile(target)

      // Strict mode must STILL refuse directly without popping an approval sheet.
      h.setPolicy('approval')
      const proposalsBefore = h.proposalsCreated.length
      const blockedDirect = await h.callTool('bot-b', 'create_spreadsheet', { path: target, sheets: SAMPLE_SHEETS_B })
      expect(blockedDirect.isError).toBe(true)
      expect(blockedDirect.text).toContain('Alice')
      expect(blockedDirect.text).toMatch(/\d{2}:\d{2}/)
      expect(blockedDirect.text).toContain('edit_spreadsheet')
      expect(blockedDirect.text).toContain('\u6c34\u679c\u5e93\u5b58-2.xlsx')
      expect(h.proposalsCreated.length).toBe(proposalsBefore)
      expect(await readFile(target)).toEqual(originalBytes)

      // Antigravity/Codex CLI (`pelago bot doc write`) gets the same refusal and CLI edit hint.
      const blockedCli = await h.callTool(
        'bot-c',
        'create_spreadsheet',
        { path: target, sheets: SAMPLE_SHEETS_B },
        { invokedViaEmployeeCli: true }
      )
      expect(blockedCli.isError).toBe(true)
      expect(blockedCli.text).toContain('Alice')
      expect(blockedCli.text).toContain('bot doc edit')
      expect(blockedCli.text).toContain('\u6c34\u679c\u5e93\u5b58-2.xlsx')
      expect(h.proposalsCreated.length).toBe(proposalsBefore)

      h.setPolicy('balanced')
    }
  })

  it('suggests the next truly unoccupied suffix when -2 is already taken', async () => {
    const target = join(h.sharedDir, '\u6c34\u679c\u5e93\u5b58.xlsx')
    const second = join(h.sharedDir, '\u6c34\u679c\u5e93\u5b58-2.xlsx')
    expect((await h.callTool('bot-a', 'create_spreadsheet', { path: target, sheets: SAMPLE_SHEETS })).isError).toBe(false)
    expect((await h.callTool('bot-a', 'create_spreadsheet', { path: second, sheets: SAMPLE_SHEETS })).isError).toBe(false)

    const blocked = await h.callTool('bot-b', 'create_spreadsheet', { path: target, sheets: SAMPLE_SHEETS_B })
    expect(blocked.isError).toBe(true)
    expect(blocked.text).toContain('\u6c34\u679c\u5e93\u5b58-3.xlsx')
  })

  it('covers create_document, generate_presentation, and write_file across Pelago Direct, Antigravity, and Codex while leaving edit tools unaffected', async () => {
    const docxPath = join(h.sharedDir, 'plan.docx')
    expect((await h.callTool('bot-a', 'create_document', { path: docxPath, markdown: '# Plan\n\nV1' })).isError).toBe(false)
    const docxBlocked = await h.callTool('bot-b', 'create_document', { path: docxPath, markdown: '# Plan\n\nV2' })
    expect(docxBlocked.isError).toBe(true)
    expect(docxBlocked.text).toContain('edit_document')
    expect(docxBlocked.text).toContain('plan-2.docx')
    // Editing tool works normally.
    const docxEdit = await h.callTool('bot-b', 'edit_document', {
      path: docxPath,
      changes: [{ replace: 'V1', with: 'V1-edited' }]
    })
    expect(docxEdit.isError).toBe(false)

    const pptxPath = join(h.sharedDir, 'deck.pptx')
    expect(
      (await h.callTool('bot-a', 'generate_presentation', { output_path: pptxPath, spec: SAMPLE_PPTX_SPEC, strict_grounding: false, run_visual_qa: false })).isError
    ).toBe(false)
    const pptxBlocked = await h.callTool('bot-b', 'generate_presentation', {
      output_path: pptxPath,
      spec: SAMPLE_PPTX_SPEC,
      strict_grounding: false,
      run_visual_qa: false
    })
    expect(pptxBlocked.isError).toBe(true)
    expect(pptxBlocked.text).toContain('edit_presentation')
    expect(pptxBlocked.text).toContain('deck-2.pptx')

    const mdPath = join(h.sharedDir, 'brief.md')
    expect((await h.callTool('bot-a', 'write_file', { path: mdPath, content: 'Alice brief' })).isError).toBe(false)
    const directBlocked = await h.callTool('bot-b', 'write_file', { path: mdPath, content: 'Bob overwrite' })
    expect(directBlocked.isError).toBe(true)
    expect(directBlocked.text).toContain('edit_file')
    expect(directBlocked.text).toContain('brief-2.md')

    // Antigravity native whole-file write is refused, while partial edit is allowed.
    const acpWhole = await h.desk.answer({
      sessionId: 'sess-bot-b',
      turnId: 'turn-1',
      engine: 'Antigravity',
      generation: 'g1',
      callId: 'acp-whole',
      folder: h.homeB,
      permission: 'accept-edits',
      action: { kind: 'write', paths: [mdPath], wholeFile: true },
      signal: new AbortController().signal
    })
    expect(acpWhole.kind).toBe('refuse')
    if (acpWhole.kind === 'refuse') {
      expect(acpWhole.reason).toContain('Alice')
      expect(acpWhole.reason).toContain('brief-2.md')
    }
    const acpPartial = await h.desk.answer({
      sessionId: 'sess-bot-b',
      turnId: 'turn-1',
      engine: 'Antigravity',
      generation: 'g1',
      callId: 'acp-partial',
      folder: h.homeB,
      permission: 'accept-edits',
      action: { kind: 'write', paths: [mdPath], wholeFile: false },
      signal: new AbortController().signal
    })
    expect(acpPartial.kind).toBe('allow')

    // Codex native add (`wholeFile: true`) is refused, while update (`wholeFile: false`) is allowed.
    const codexAdd = await h.desk.answer({
      sessionId: 'sess-bot-c',
      turnId: 'turn-1',
      engine: 'Codex',
      generation: 'g1',
      callId: 'codex-add',
      folder: h.homeC,
      permission: 'accept-edits',
      action: { kind: 'write', paths: [mdPath], wholeFile: true },
      signal: new AbortController().signal
    })
    expect(codexAdd.kind).toBe('refuse')
    const codexUpdate = await h.desk.answer({
      sessionId: 'sess-bot-c',
      turnId: 'turn-1',
      engine: 'Codex',
      generation: 'g1',
      callId: 'codex-upd',
      folder: h.homeC,
      permission: 'accept-edits',
      action: { kind: 'write', paths: [mdPath], wholeFile: false },
      signal: new AbortController().signal
    })
    expect(codexUpdate.kind).toBe('allow')
  })

  it('allows same employee to regenerate own file with working undo, and allows owner explicit overwrite instruction', async () => {
    const target = join(h.sharedDir, 'own.md')
    expect((await h.callTool('bot-a', 'write_file', { path: target, content: 'v1' }, { turnId: 'turn-1' })).isError).toBe(false)
    expect((await h.callTool('bot-a', 'write_file', { path: target, content: 'v2' }, { turnId: 'turn-2' })).isError).toBe(false)
    expect(await readFile(target, 'utf8')).toBe('v2')

    const undone = await h.callTool('bot-a', 'undo_file_change', { path: target })
    expect(undone.isError).toBe(false)
    expect(await readFile(target, 'utf8')).toBe('v1')

    // Owner message says "create new" -> Bob is STILL blocked.
    h.ownerMessagesBySession.set('sess-bot-b', ['\u65b0\u5efa\u4e00\u4efd own.md'])
    const stillBlocked = await h.callTool('bot-b', 'write_file', { path: target, content: 'bob' })
    expect(stillBlocked.isError).toBe(true)

    // Owner negation or question -> Bob is STILL blocked.
    h.ownerMessagesBySession.set('sess-bot-b', ['\u522b\u8986\u76d6 own.md'])
    expect((await h.callTool('bot-b', 'write_file', { path: target, content: 'bob' })).isError).toBe(true)
    h.ownerMessagesBySession.set('sess-bot-b', ['\u8981\u4e0d\u8981\u8986\u76d6 own.md\uff1f'])
    expect((await h.callTool('bot-b', 'write_file', { path: target, content: 'bob' })).isError).toBe(true)

    // Owner explicitly says "overwrite own.md" -> Bob is allowed!
    h.ownerMessagesBySession.set('sess-bot-b', ['\u76f4\u63a5\u8986\u76d6 own.md\uff0c\u7528\u65b0\u7248\u672c\u66ff\u6362\u6389'])
    const allowed = await h.callTool('bot-b', 'write_file', { path: target, content: 'bob-v3' })
    expect(allowed.isError).toBe(false)
    expect(await readFile(target, 'utf8')).toBe('bob-v3')

    // Out-of-band external edit (SHA-256 mismatch) prevents blind same-employee overwrite.
    const externalEdited = join(h.sharedDir, 'external-edited.md')
    expect((await h.callTool('bot-a', 'write_file', { path: externalEdited, content: 'alice-v1' })).isError).toBe(false)
    await writeFile(externalEdited, 'someone edited outside pelago')
    const oobBlocked = await h.callTool('bot-a', 'write_file', { path: externalEdited, content: 'alice-v2' })
    expect(oobBlocked.isError).toBe(true)
    expect(oobBlocked.text).toContain('external-edited-2.md')
  })

  it('identifies author from pelago-artifacts and delegation results, and lets a file without any record be replaced, saved for undo', async () => {
    // Unknown / manually dropped file
    const manual = join(h.sharedDir, 'manual.md')
    await writeFile(manual, 'dropped by someone')
    const unknownRes = await h.callTool('bot-b', 'write_file', { path: manual, content: 'new' })
    expect(unknownRes.isError).toBe(false)
    expect(await readFile(manual, 'utf8')).toBe('new')
    expect(JSON.parse(h.orgStore.listFileAudits(5, 'manual.md')[0]!.beforeJson!)).toMatchObject({
      existed: true,
      blobId: expect.any(String)
    })

    // Artifact registry fallback (no audit row)
    const artFile = join(h.sharedDir, 'from-artifact.md')
    await writeFile(artFile, 'artifact content')
    const artNow = Date.now()
    h.artifactsStore.save({
      artifactId: 'art_1234567890abcdef',
      schemaVersion: 1,
      title: 'Artifact File',
      description: null,
      producerKind: 'pelago_direct',
      producerBotId: 'bot-a',
      sessionId: 'sess-bot-a',
      taskId: null,
      contextId: null,
      worktreeId: null,
      sources: [],
      parts: [],
      spans: [],
      verification: {
        totalClaims: 0,
        groundedCount: 0,
        exactCount: 0,
        fuzzyCount: 0,
        ungroundedCount: 0,
        groundingRate: 0,
        schemaValid: true,
        verdict: 'unverified',
        ungroundedTexts: []
      },
      modelUsed: null,
      metadata: { filePath: artFile },
      createdAt: artNow,
      updatedAt: artNow,
      expiresAt: null
    })
    const artRes = await h.callTool('bot-b', 'write_file', { path: artFile, content: 'overwrite' })
    expect(artRes.isError).toBe(true)
    expect(artRes.text).toContain('Alice')

    // Delegation result fallback (no audit row)
    const delFile = join(h.sharedDir, 'from-delegation.md')
    await writeFile(delFile, 'delegation output')
    const d = h.orgStore.createDelegation({
      issuerBotId: 'bot-mgr',
      assigneeBotId: 'bot-a',
      title: 'Produce report',
      body: 'Write report'
    })
    h.orgStore.updateDelegation(d.delegationId, {
      status: 'submitted',
      resultJson: JSON.stringify({ deliverablePaths: [delFile] }),
      settledAt: Date.now()
    })
    const delRes = await h.callTool('bot-b', 'write_file', { path: delFile, content: 'overwrite' })
    expect(delRes.isError).toBe(true)
    expect(delRes.text).toContain('Alice')
  })

  it('allows superior-handed file edit, delegation rework, and unfinished delegation takeover, while still blocking parallel siblings', async () => {
    // 1. Superior wrote template.xlsx and delegated Bob to update it -> ALLOWED
    const templatePath = join(h.sharedDir, 'template.xlsx')
    expect((await h.callTool('bot-mgr', 'create_spreadsheet', { path: templatePath, sheets: SAMPLE_SHEETS })).isError).toBe(false)
    const subDel = h.orgStore.createDelegation({
      issuerBotId: 'bot-mgr',
      assigneeBotId: 'bot-b',
      assigneeSessionId: 'sess-bot-b:del1',
      title: 'Update template.xlsx',
      body: `Please update ${templatePath} with Q4 numbers`
    })
    h.orgStore.updateDelegation(subDel.delegationId, { status: 'in_progress' })
    const subWrite = await h.callTool(
      'bot-b',
      'create_spreadsheet',
      { path: templatePath, sheets: SAMPLE_SHEETS_B },
      { sessionId: 'sess-bot-b:del1' }
    )
    expect(subWrite.isError).toBe(false)

    // 2. Parallel siblings under same manager both asked to create sibling.xlsx -> SECOND IS BLOCKED
    const sibPath = join(h.sharedDir, 'sibling.xlsx')
    const sibA = h.orgStore.createDelegation({
      batchId: 'batch-1',
      issuerBotId: 'bot-mgr',
      assigneeBotId: 'bot-a',
      assigneeSessionId: 'sess-bot-a:sib',
      title: 'Create sibling.xlsx',
      body: `Create ${sibPath}`
    })
    h.orgStore.updateDelegation(sibA.delegationId, { status: 'in_progress' })
    const sibB = h.orgStore.createDelegation({
      batchId: 'batch-1',
      issuerBotId: 'bot-mgr',
      assigneeBotId: 'bot-b',
      assigneeSessionId: 'sess-bot-b:sib',
      title: 'Create sibling.xlsx',
      body: `Create ${sibPath}`
    })
    h.orgStore.updateDelegation(sibB.delegationId, { status: 'in_progress' })
    expect(
      (await h.callTool('bot-a', 'create_spreadsheet', { path: sibPath, sheets: SAMPLE_SHEETS }, { sessionId: 'sess-bot-a:sib' })).isError
    ).toBe(false)
    const sibBRes = await h.callTool('bot-b', 'create_spreadsheet', { path: sibPath, sheets: SAMPLE_SHEETS_B }, { sessionId: 'sess-bot-b:sib' })
    expect(sibBRes.isError).toBe(true)
    expect(sibBRes.text).toContain('Alice')

    // 3. Rework on same delegation -> ALLOWED
    h.orgStore.updateDelegation(sibA.delegationId, {
      status: 'in_progress',
      revisionCount: 1,
      feedback: 'Fix totals in sibling.xlsx'
    })
    const reworkRes = await h.callTool('bot-a', 'create_spreadsheet', { path: sibPath, sheets: SAMPLE_SHEETS_B }, { sessionId: 'sess-bot-a:sib' })
    expect(reworkRes.isError).toBe(false)

    // 4. Takeover of unfinished/failed delegation -> ALLOWED
    const stalledPath = join(h.sharedDir, 'takeover.xlsx')
    const failedDel = h.orgStore.createDelegation({
      issuerBotId: 'bot-mgr',
      assigneeBotId: 'bot-a',
      assigneeSessionId: 'sess-bot-a:fail',
      title: 'Build takeover.xlsx',
      body: `Build ${stalledPath}`
    })
    h.orgStore.updateDelegation(failedDel.delegationId, { status: 'in_progress' })
    expect(
      (await h.callTool('bot-a', 'create_spreadsheet', { path: stalledPath, sheets: SAMPLE_SHEETS }, { sessionId: 'sess-bot-a:fail' })).isError
    ).toBe(false)
    h.orgStore.updateDelegation(failedDel.delegationId, { status: 'failed', lastError: 'crashed' })

    const takeoverDel = h.orgStore.createDelegation({
      issuerBotId: 'bot-mgr',
      assigneeBotId: 'bot-c',
      assigneeSessionId: 'sess-bot-c:takeover',
      title: 'Build takeover.xlsx',
      body: `Take over ${failedDel.delegationId} and finish ${stalledPath}`
    })
    h.orgStore.updateDelegation(takeoverDel.delegationId, { status: 'in_progress' })
    const takeoverRes = await h.callTool(
      'bot-c',
      'create_spreadsheet',
      { path: stalledPath, sheets: SAMPLE_SHEETS_B },
      { sessionId: 'sess-bot-c:takeover' }
    )
    expect(takeoverRes.isError).toBe(false)
  })

  it('allows only one winner when two employees create the same shared file concurrently', async () => {
    const raceXlsx = join(h.sharedDir, '\u5e76\u53d1\u6c34\u679c.xlsx')
    const [resA, resB] = await Promise.all([
      h.callTool('bot-a', 'create_spreadsheet', { path: raceXlsx, sheets: SAMPLE_SHEETS }),
      h.callTool('bot-b', 'create_spreadsheet', { path: raceXlsx, sheets: SAMPLE_SHEETS_B })
    ])
    const successes = [resA, resB].filter((r) => !r.isError)
    const failures = [resA, resB].filter((r) => r.isError)
    expect(successes).toHaveLength(1)
    expect(failures).toHaveLength(1)
    expect(failures[0]!.text).toContain('\u5e76\u53d1\u6c34\u679c-2.xlsx')

    // Concurrent native whole-file writes via Antigravity + Codex desk
    const raceMd = join(h.sharedDir, 'concurrent-note.md')
    const [acpAns, codexAns] = await Promise.all([
      h.desk.answer({
        sessionId: 'sess-bot-b',
        turnId: 'turn-1',
        engine: 'Antigravity',
        generation: 'g1',
        callId: 'race-acp',
        folder: h.homeB,
        permission: 'accept-edits',
        action: { kind: 'write', paths: [raceMd], wholeFile: true },
        signal: new AbortController().signal
      }),
      h.desk.answer({
        sessionId: 'sess-bot-c',
        turnId: 'turn-1',
        engine: 'Codex',
        generation: 'g1',
        callId: 'race-codex',
        folder: h.homeC,
        permission: 'accept-edits',
        action: { kind: 'write', paths: [raceMd], wholeFile: true },
        signal: new AbortController().signal
      })
    ])
    const allowed = [acpAns, codexAns].filter((a) => a.kind === 'allow')
    const refused = [acpAns, codexAns].filter((a) => a.kind === 'refuse')
    expect(allowed).toHaveLength(1)
    expect(refused).toHaveLength(1)
    h.desk.ended({ sessionId: 'sess-bot-b', callId: 'race-acp', folder: h.homeB, action: { kind: 'write', paths: [raceMd], wholeFile: true }, failed: acpAns.kind !== 'allow' })
    h.desk.ended({ sessionId: 'sess-bot-c', callId: 'race-codex', folder: h.homeC, action: { kind: 'write', paths: [raceMd], wholeFile: true }, failed: codexAns.kind !== 'allow' })
  })

  it('does not block work when reading authorship records fails, and notes in the tool result that an existing file was replaced', async () => {
    const target = join(h.sharedDir, 'fallback.md')
    await writeFile(target, 'old content')
    h.setListFileAuditsShouldThrow(true)

    const res = await h.callTool('bot-b', 'write_file', { path: target, content: 'new content' })
    expect(res.isError).toBe(false)
    expect(await readFile(target, 'utf8')).toBe('new content')
    expect(res.text).toMatch(/replaced.*existing file/i)
  })

  it('still allows overwriting files inside the employee own private folder', async () => {
    const privatePath = join(h.homeB, 'scratch.md')
    await writeFile(privatePath, 'old')
    const res = await h.callTool('bot-b', 'write_file', { path: privatePath, content: 'new' })
    expect(res.isError).toBe(false)
    expect(await readFile(privatePath, 'utf8')).toBe('new')
  })

  it('blocks browser_screenshot save_as in shared folder with author and suggested free filename when file already exists', async () => {
    const shotPath = join(h.sharedDir, 'capture.png')
    await writeFile(shotPath, Buffer.from(ONE_PIXEL_PNG_BASE64, 'base64'))
    h.orgStore.appendAudit({
      actorKind: 'bot',
      actorBotId: 'bot-a',
      actorBotName: 'Alice',
      action: 'exec.file_write',
      targetId: 'capture.png',
      summary: 'Created capture.png',
      beforeJson: JSON.stringify({ kind: 'exec_file_before', existed: false, path: shotPath, displayPath: 'capture.png', zoneKind: 'shared_deliverable', sha256: null, byteLength: 0 }),
      afterJson: JSON.stringify({ kind: 'exec_file_after', op: 'create', existed: true, path: shotPath, displayPath: 'capture.png', zoneKind: 'shared_deliverable', sha256: null, byteLength: 67 })
    })
    const { withSavedPicture } = await import('../../pelago-direct/pelago-direct-browser-picture')
    const ctx = h.makeCtx('bot-b')
    const out = await withSavedPicture(
      { text: 'Captured screenshot', isError: false },
      shotPath,
      { mediaType: 'image/png', data: ONE_PIXEL_PNG_BASE64 },
      {
        ...ctx,
        inspectSharedFileWrite: ctx.pelagoDirectCollab?.executionGovernance?.inspectSharedFileWrite
      }
    )
    expect(out.isError).toBe(true)
    expect(out.text).toContain('Alice')
    expect(out.text).toContain('capture-2.png')
  })

  it('blocks vault/server PDF downloads in shared folder with rich collision info and atomic exclusive write', async () => {
    const pdfPath = join(h.sharedDir, 'invoice.pdf')
    await writeFile(pdfPath, '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n')
    h.orgStore.appendAudit({
      actorKind: 'bot',
      actorBotId: 'bot-a',
      actorBotName: 'Alice',
      action: 'exec.file_write',
      targetId: 'invoice.pdf',
      summary: 'Created invoice.pdf',
      beforeJson: JSON.stringify({ kind: 'exec_file_before', existed: false, path: pdfPath, displayPath: 'invoice.pdf', zoneKind: 'shared_deliverable', sha256: null, byteLength: 0 }),
      afterJson: JSON.stringify({ kind: 'exec_file_after', op: 'create', existed: true, path: pdfPath, displayPath: 'invoice.pdf', zoneKind: 'shared_deliverable', sha256: null, byteLength: 29 })
    })
    const ctxB = h.makeCtx('bot-b')
    const runCtxB = {
      ...ctxB,
      inspectSharedFileWrite: ctxB.pelagoDirectCollab?.executionGovernance?.inspectSharedFileWrite
    }
    await expect(resolveVaultDownloadTarget(pdfPath, runCtxB, { mustBeNew: true })).rejects.toThrow(
      /Alice.*overwrite.*invoice-2\.pdf/i
    )

    // Atomic exclusive download race: second exclusive writer cannot clobber the first.
    const freshPdf = join(h.sharedDir, 'fresh-invoice.pdf')
    const targetA = await resolveVaultDownloadTarget(freshPdf, runCtxB, { mustBeNew: true })
    const targetB = await resolveVaultDownloadTarget(freshPdf, runCtxB, { mustBeNew: true })
    const settled = await Promise.allSettled([
      writeVaultDownload(targetA, Buffer.from('%PDF-1.4 A'), true),
      writeVaultDownload(targetB, Buffer.from('%PDF-1.4 B'), true)
    ])
    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(settled.filter((r) => r.status === 'rejected')).toHaveLength(1)
  })

  it('distinguishes whole-file writes from partial edits in ACP and Codex action readers', () => {
    const acpWhole = readAcpEmployeeAction(
      mergeAcpCall(undefined, {
        kind: 'edit',
        name: 'write_to_file',
        rawInput: { Path: '/shared/report.md', Content: '# Full report' }
      })
    )
    expect(acpWhole).toEqual({ kind: 'write', paths: ['/shared/report.md'], wholeFile: true })

    const acpPartial = readAcpEmployeeAction(
      mergeAcpCall(undefined, {
        kind: 'edit',
        name: 'replace_file_content',
        rawInput: { Path: '/shared/report.md', TargetContent: 'old', ReplacementContent: 'new' }
      })
    )
    expect(acpPartial).toEqual({ kind: 'write', paths: ['/shared/report.md'] })

    const codexAdd = codexFileChangeAction([{ path: '/shared/report.md', kind: { type: 'add' }, diff: '+hi' }])
    expect(codexAdd).toEqual({
      kind: 'several',
      actions: [{ kind: 'write', paths: ['/shared/report.md'], wholeFile: true }]
    })

    const codexUpdate = codexFileChangeAction([{ path: '/shared/report.md', kind: { type: 'update' }, diff: '-a\n+b' }])
    expect(codexUpdate).toEqual({
      kind: 'several',
      actions: [{ kind: 'write', paths: ['/shared/report.md'] }]
    })
  })
})
