// One employee, one folder and one stand-in for the owner's desk, asked by each engine in its own way.
import { nativeChatScratchFolderFor } from '../native-chat/conversation-files/native-chat-scratch-folder'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type {
  PelagoExecFileBeforeSnapshot,
  PelagoExternalReadGrant,
  PelagoExternalWriteGrant
} from '../../shared/ztc-bots/pelago-governance-contract'
import {
  matchOwnerSaidSo,
  type OwnerSaidSoCheckInput,
  type OwnerVerifiedMessage
} from '../bots/pelago-org/pelago-owner-said-so'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import {
  applyGrantedExternalAccess,
  resolveAuthorizedSharedDeliverableFlags,
  type DirectToolDispatchContext
} from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { evaluateExecutionGovernanceGate } from '../pelago-direct/pelago-direct-tool-exec-gate'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import { pathsStayInside } from './employee-action-places'
import { createEmployeeActionDesk, type EmployeeActionDeskPorts } from './employee-action-desk'
import { createAcpAndCodexDrivers, inspectSharedFilesAs, savedFile } from './employee-engines.test-drivers'

/** What the person sees: nothing, a sheet, a question in the chat, or the engine is turned down. */
export type Outcome = 'runs' | 'sheet' | 'chat' | 'refused'

export type FakeSheet = {
  action: string
  toolName: string
  matter: string | null
  command?: string
}

export type FakeSheetDetail = FakeSheet & {
  summary?: string
  impactSummary?: string
  irreversible?: boolean
  externalReadGrant?: PelagoExternalReadGrant
  externalWriteGrant?: PelagoExternalWriteGrant
}

export type EngineBench = Awaited<ReturnType<typeof createEngineBench>>

/** `dataDirName` is for tests with the new folder in force. */
export async function createEngineBench(dataDirName = '.orca') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-engines-')))
  const home = join(root, dataDirName, 'bots', 'bot-1')
  const project = join(root, 'project')
  const scratchDir = join(root, '.gemini', 'antigravity-cli', 'brain', 'agy-1', 'scratch')
  const stepsDir = join(root, '.gemini', 'antigravity-cli', 'brain', 'agy-1', '.system_generated', 'steps')
  await mkdir(join(home, 'memory'), { recursive: true })
  await mkdir(project, { recursive: true })
  await mkdir(scratchDir, { recursive: true })
  await mkdir(stepsDir, { recursive: true })
  /** The folder Pelago gives every chat, inside its own data folder. */
  const chatScratchDir = nativeChatScratchFolderFor(join(root, dataDirName), 'chat-1')
  await mkdir(chatScratchDir, { recursive: true })
  for (const name of ['notes.md', 'draft.md', 'SOUL.md', 'MEMORY.md', '.env', 'memory/a.md']) {
    await writeFile(join(home, name), `text of ${name}`)
  }
  await writeFile(join(root, 'outside.txt'), 'elsewhere')

  const sheets: FakeSheet[] = []
  const sheetDetails: FakeSheetDetail[] = []
  const audits: { kind: string; target: string; before?: unknown; summary?: string }[] = []
  let policy: PelagoGovernancePolicy = 'balanced'
  let webAccessPolicy: PelagoWebAccessPolicy = {
    enabled: true,
    allowedDomains: [],
    blockedDomains: []
  }
  let permission: 'ask' | 'accept-edits' = 'accept-edits'
  let approve = true
  let writableAllowedDirs: string[] = []
  let readonlyAllowedDirs: string[] = [project]
  let registeredProjectDirs: string[] = []
  let readonlyAllowedFiles: string[] = []
  let externalWriteScope: ExternalWriteScope | undefined
  let platform: NodeJS.Platform | undefined
  let onSheetCreated: ((sheet: FakeSheetDetail, approved: boolean) => void) | undefined
  let captureSnapshotOverride:
    | ((input: {
        absPath: string
        displayPath: string
        isExternalOwnerPlace?: boolean
        readOnlyHashOnly?: boolean
      }) => Promise<PelagoExecFileBeforeSnapshot | null>)
    | undefined
  const bot = { id: 'bot-1', name: 'Nora', agent: 'antigravity', paused: false } as Bot

  const planned = new Set<string>()
  const told: string[] = []
  let ownerWords: OwnerVerifiedMessage[] = []
  const ownSharedFiles = new Set<string>()
  const bridge = {
    isBotActive: () => !bot.paused,
    approvedMatterProposalId: async () => null,
    /** The confirmed plan of a workflow, by the keys it lists. */
    workflowApprovalOf: async (input: { matterKey: string }) =>
      planned.has(input.matterKey)
        ? { workflow: 'w', pipelineId: 'p', version: 1, runId: 'r', trial: false }
        : null,
    requestApproval: async (input: {
      action: string
      toolName: string
      command?: string
      summary?: string
      impactSummary?: string
      irreversible?: boolean
      matterScope?: { key: string } | null
      externalReadGrant?: PelagoExternalReadGrant
      externalWriteGrant?: PelagoExternalWriteGrant
      signal?: AbortSignal
      onAsked?: (manager: string | null, id?: string) => void
    }) => {
      const sheet: FakeSheet = {
        action: input.action,
        toolName: input.toolName,
        matter: input.matterScope?.key ?? null,
        ...(input.command ? { command: input.command } : {})
      }
      const detail: FakeSheetDetail = {
        ...sheet,
        ...(input.summary ? { summary: input.summary } : {}),
        ...(input.impactSummary ? { impactSummary: input.impactSummary } : {}),
        ...(input.irreversible !== undefined ? { irreversible: input.irreversible } : {}),
        ...(input.externalReadGrant ? { externalReadGrant: input.externalReadGrant } : {}),
        ...(input.externalWriteGrant ? { externalWriteGrant: input.externalWriteGrant } : {})
      }
      sheets.push(sheet)
      sheetDetails.push(detail)
      input.onAsked?.(null, `P-${sheets.length}`)
      onSheetCreated?.(detail, approve)
      return { approved: approve, proposalId: `P-${sheets.length}`, note: null }
    },
    capturePreFileSnapshot: async (input: {
      absPath: string
      displayPath: string
      isExternalOwnerPlace?: boolean
      readOnlyHashOnly?: boolean
    }): Promise<PelagoExecFileBeforeSnapshot | null> =>
      captureSnapshotOverride ? captureSnapshotOverride(input) : savedFile(input),
    recordFileAudit: async (input: { op: string; displayPath: string; before: unknown }) =>
      void audits.push({ kind: input.op, target: input.displayPath, before: input.before }),
    /** The rules for the owner's own words, with the words this test gives them. */
    ownerSaidSoOf: async (input: OwnerSaidSoCheckInput) => matchOwnerSaidSo(ownerWords, input.request),
    inspectSharedFileWrite: inspectSharedFilesAs(ownSharedFiles),
    capturePreGitCommit: async () => null,
    recordGitCommitAudit: async () => false,
    recordIrreversibleAudit: async (input: { action: string; targetId: string; summary: string }) =>
      void audits.push({ kind: input.action, target: input.targetId, summary: input.summary })
  }

  const context = (): DirectToolDispatchContext =>
    ({
      sessionId: 'chat-1',
      agent: bot.agent,
      botId: bot.id,
      initialBotId: bot.id,
      isBotHomeSession: true,
      hasBoundPersona: false,
      isStructuredWorkerSession: false,
      actsForOwner: owner,
      launchDirectory: home,
      readonlyAllowedDirs: [...readonlyAllowedDirs],
      registeredProjectDirs: [...registeredProjectDirs],
      readonlyAllowedFiles: [...readonlyAllowedFiles],
      subordinateHomes: [],
      writableAllowedDirs,
      ...(externalWriteScope ? { externalWriteScope } : {}),
      ...(platform ? { platform } : {}),
      permissionMode: permission,
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      secrets: [],
      vaultProxyEnabled: true,
      turnScope: { kind: 'thread' },
      sink: { appendItem: () => {}, appendTombstone: () => {}, publish: () => {} },
      webAccessPolicy,
      signal: new AbortController().signal,
      pelagoDirectCollab: {
        readGovernancePolicy: async () => policy,
        executionGovernance: bridge
      }
    }) as unknown as DirectToolDispatchContext

  let owner = true
  /** Tools as the host finds them installed, by `server/tool`. */
  const installed = new Map<string, PelagoDirectMcpToolMeta>()
  const ports: EmployeeActionDeskPorts = {
    employeeOf: (sessionId) => (sessionId === 'chat-1' ? { bot, isIsolatedStep: false } : null),
    actsForOwner: async (_sessionId, turnId) => owner && turnId === 'turn-1',
    context: async (_employee, input) => ({
      ...context(),
      ...(input.providerSessionId === 'agy-1'
        ? {
            sessionTempDirs: [scratchDir, stepsDir, chatScratchDir],
            readonlyAllowedDirs: [...readonlyAllowedDirs, scratchDir, stepsDir, chatScratchDir]
          }
        : {
            sessionTempDirs: [chatScratchDir],
            readonlyAllowedDirs: [...readonlyAllowedDirs, chatScratchDir]
          }),
      permissionMode: input.permission === 'ask' ? 'ask' : permission,
      onOtherEngine: true,
      signal: input.signal
    }),
    installedTool: async (_employee, { server, tool }) => installed.get(`${server}/${tool}`) ?? null
  }
  const desk = createEmployeeActionDesk(ports)

  /** Runs `ask` and says what the person saw of it. */
  const watched = async (ask: () => Promise<Outcome>): Promise<Outcome> => {
    const before = sheets.length
    const outcome = await ask()
    return sheets.length > before && outcome === 'runs' ? 'sheet' : outcome
  }

  const askDirect = (tool: string, args: Record<string, unknown>): Promise<Outcome> =>
    watched(async () => {
      const ctx = context()
      const flags = await resolveAuthorizedSharedDeliverableFlags(tool, args, ctx)
      const verdict = classifyDirectToolPolicy(tool, args, {
        ...ctx,
        governancePolicy: policy,
        isBotSession: true,
        hasCollabServices: true,
        isAuthorizedSharedDeliverableWrite: flags.isAuthorizedSharedDeliverableWrite,
        isAuthorizedExternalWrite: flags.isAuthorizedExternalWrite
      })
      if (verdict.decision === 'deny') {
        told.push(verdict.reason)
        return 'refused'
      }
      const gate = await evaluateExecutionGovernanceGate(
        { callId: 'c', name: tool, argsJson: JSON.stringify(args) },
        args,
        ctx,
        flags.isAuthorizedSharedDeliverableMutation
      )
      if (gate.kind === 'deny') {
        told.push(gate.reason)
      }
      const postCtx = gate.kind === 'approved' ? applyGrantedExternalAccess(ctx, gate) : ctx
      // The file tools hold to the employee's folders themselves, after every other check.
      const isKeptInside =
        typeof args.path !== 'string' ||
        tool === 'delete_file' ||
        (await pathsStayInside(
          [args.path],
          tool === 'read_file' || tool === 'list_files' || tool === 'grep' ? 'read' : 'write',
          { ...postCtx, governancePolicy: policy },
          { allowRegisteredProjects: tool === 'list_files' || tool === 'grep' }
        )) ||
        (tool === 'read_file' && (gate.kind === 'approved' || verdict.decision === 'ask'))
      return gate.kind === 'deny' || gate.kind === 'interrupted' || !isKeptInside
        ? 'refused'
        : gate.kind === 'pass' && verdict.decision === 'ask'
          ? 'chat'
          : 'runs'
    })

  const { employeeActions, askAcp, askCodex } = createAcpAndCodexDrivers({
    desk,
    home,
    getPermission: () => permission,
    watched,
    told
  })

  return {
    home,
    project,
    root,
    scratchDir,
    chatScratchDir,
    bot,
    desk,
    sheets,
    sheetDetails,
    audits,
    context,
    installed,
    planned,
    told,
    askDirect,
    askAcp,
    askCodex,
    employeeActions,
    /** Shared files this employee wrote itself; any other is Bob's. */
    ownSharedFiles,
    setOwnerWords: (next: OwnerVerifiedMessage[]) => void (ownerWords = next),
    setPolicy: (next: PelagoGovernancePolicy) => void (policy = next),
    setWebAccessPolicy: (next: PelagoWebAccessPolicy) => void (webAccessPolicy = next),
    setPermission: (next: 'ask' | 'accept-edits') => void (permission = next),
    setApprove: (next: boolean) => void (approve = next),
    setOwner: (next: boolean) => void (owner = next),
    setWritableAllowedDirs: (dirs: string[]) => void (writableAllowedDirs = dirs),
    setReadonlyAllowedDirs: (dirs: string[]) => void (readonlyAllowedDirs = dirs),
    setRegisteredProjectDirs: (dirs: string[]) => void (registeredProjectDirs = dirs),
    setReadonlyAllowedFiles: (files: string[]) => void (readonlyAllowedFiles = files),
    setExternalWriteScope: (next: ExternalWriteScope | undefined) => void (externalWriteScope = next),
    setCaptureSnapshotOverride: (fn: typeof captureSnapshotOverride) => void (captureSnapshotOverride = fn),
    setPlatform: (next: NodeJS.Platform | undefined) => void (platform = next),
    setOnSheetCreated: (fn: ((sheet: FakeSheetDetail, approved: boolean) => void) | undefined) =>
      void (onSheetCreated = fn),
    dispose: () => rm(root, { recursive: true, force: true })
  }
}
