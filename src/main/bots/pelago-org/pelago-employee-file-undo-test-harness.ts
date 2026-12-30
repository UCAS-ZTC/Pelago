// Shared real-SQLite + real-filesystem test harness for employee file undo suites.
import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { createPelagoDirectExecutionGovernanceBridge } from '../../pelago-direct/pelago-direct-exec-governance'
import { dispatchDirectToolCall } from '../../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { initOrcaProfilePaths } from '../../orca-profiles/profile-storage-paths'
import { initDataPath } from '../../persistence/loading-store/user-data-path'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

export const sha256 = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex')
export const fileExists = (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false
  )

export type UndoTestHarness = {
  tempRoot: string
  userData: string
  dbPath: string
  homeA: string
  homeB: string
  homeSub: string
  sharedDir: string
  deptDir: string
  outsideDir: string
  bots: Bot[]
  getStore: () => PelagoOrgStore
  reopenStore: () => PelagoOrgStore
  makeRuntime: () => OrcaRuntimeService
  makeDirectCtx: (
    runtime: OrcaRuntimeService,
    bot: Bot,
    launchDirectory: string,
    overrides?: Partial<DirectToolDispatchContext>
  ) => DirectToolDispatchContext
  setPolicy: (next: PelagoGovernancePolicy) => void
  getApprovalCount: () => number
  resetApprovalCount: () => void
  dispose: () => Promise<void>
}

export async function createUndoTestHarness(): Promise<UndoTestHarness> {
  const tempRoot = await realpath(await mkdtemp(join(tmpdir(), 'pelago-emp-undo-')))
  const userData = join(tempRoot, '.orca')
  const appData = join(tempRoot, 'appdata')
  const dbPath = join(userData, 'pelago-org.sqlite')
  const homeA = join(userData, 'bots', 'bot-a')
  const homeB = join(userData, 'bots', 'bot-b')
  const homeSub = join(userData, 'bots', 'bot-sub')
  const sharedDir = join(userData, 'bots', '_shared', 'deliverables')
  const deptDir = join(userData, 'bots', '_departments', 'dept-ops', 'deliverables')
  const outsideDir = join(tempRoot, 'outside')
  await Promise.all([
    mkdir(homeA, { recursive: true }),
    mkdir(homeB, { recursive: true }),
    mkdir(homeSub, { recursive: true }),
    mkdir(sharedDir, { recursive: true }),
    mkdir(deptDir, { recursive: true }),
    mkdir(outsideDir, { recursive: true })
  ])

  const prevAppEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
  setAppEnvironment({
    isPackaged: () => false,
    getPath: (name) => (name === 'userData' ? userData : name === 'appData' ? appData : tempRoot),
    getAppPath: () => tempRoot,
    getVersion: () => '0.0.0-test',
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  initDataPath()
  initOrcaProfilePaths()

  let store = PelagoOrgStore.open(dbPath)
  store.upsertDepartment({ deptId: 'dept-ops', name: 'Operations', headBotId: 'bot-a' })
  let policy: PelagoGovernancePolicy = 'balanced'
  let approvalAskedCount = 0
  const bots: Bot[] = [
    { id: 'bot-a', name: 'Nora', folder: 'bot-a', agent: 'pelago-direct', paused: false } as Bot,
    { id: 'bot-b', name: 'Liam', folder: 'bot-b', agent: 'pelago-direct', paused: false } as Bot,
    { id: 'bot-sub', name: 'Maya', folder: 'bot-sub', agent: 'pelago-direct', paused: false } as Bot
  ]

  const makeRuntime = (): OrcaRuntimeService => {
    const remote = inProcessPelagoOrg(() => store)
    return {
      bots: {
        enabled: () => true,
        list: () => bots,
        findBySessionId: (id: string) => bots.find((b) => id.startsWith(`chat-${b.id}`)) ?? null
      },
      pelagoOrg: {
        ...remote,
        recordAudit: (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
          remote.appendAudit(input),
        findActiveDelegationForSession: (sessionId: string) =>
          remote.findActiveDelegationBySession(sessionId)
      },
      showManagedWorktree: async () => null
    } as unknown as OrcaRuntimeService
  }

  const makeDirectCtx = (
    runtime: OrcaRuntimeService,
    bot: Bot,
    launchDirectory: string,
    overrides: Partial<DirectToolDispatchContext> = {}
  ): DirectToolDispatchContext => {
    const bridge = createPelagoDirectExecutionGovernanceBridge(runtime)
    return {
      sessionId: `chat-${bot.id}-1`,
      turnId: 'turn-1',
      agent: 'pelago-direct',
      botId: bot.id,
      initialBotId: bot.id,
      isBotHomeSession: true,
      hasBoundPersona: false,
      isStructuredWorkerSession: false,
      actsForOwner: true,
      launchDirectory,
      readonlyAllowedDirs: [],
      subordinateHomes: [],
      writableAllowedDirs: [sharedDir, deptDir],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      secrets: [],
      vaultProxyEnabled: false,
      turnScope: { kind: 'thread' },
      sink: { appendItem: () => {}, appendTombstone: () => {}, publish: () => {} },
      signal: new AbortController().signal,
      pelagoDirectCollab: {
        readGovernancePolicy: async () => policy,
        executionGovernance: {
          ...bridge,
          requestApproval: async () => {
            approvalAskedCount += 1
            return { approved: true, proposalId: `P-test-${approvalAskedCount}`, note: null }
          }
        }
      },
      ...overrides
    } as unknown as DirectToolDispatchContext
  }

  return {
    tempRoot,
    userData,
    dbPath,
    homeA,
    homeB,
    homeSub,
    sharedDir,
    deptDir,
    outsideDir,
    bots,
    getStore: () => store,
    reopenStore: () => {
      store.dispose()
      store = PelagoOrgStore.open(dbPath)
      return store
    },
    makeRuntime,
    makeDirectCtx,
    setPolicy: (next) => {
      policy = next
    },
    getApprovalCount: () => approvalAskedCount,
    resetApprovalCount: () => {
      approvalAskedCount = 0
    },
    dispose: async () => {
      store.dispose()
      if (prevAppEnv) {
        setAppEnvironment(prevAppEnv)
        initDataPath()
        initOrcaProfilePaths()
      } else {
        delete (globalThis as Record<symbol, unknown>)[Symbol.for('orca.host.appEnvironment')]
      }
      await rm(tempRoot, { recursive: true, force: true })
    }
  }
}

export async function runDirectTool(
  ctx: DirectToolDispatchContext,
  name: string,
  args: Record<string, unknown>,
  callId = `call-${Math.random().toString(36).slice(2, 8)}`
): Promise<{ text: string; isError: boolean }> {
  const out = await dispatchDirectToolCall(
    { callId, name, argsJson: JSON.stringify(args) },
    ctx
  )
  if (out.kind !== 'result' || out.part.kind !== 'tool_result') {
    throw new Error(`Expected tool_result, got ${out.kind}`)
  }
  return { text: out.part.text, isError: out.part.isError === true }
}
