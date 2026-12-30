// Security & regression tests for D3: closes local-cli owner impersonation across Pelago Direct,
// Antigravity, and Codex; verifies confirmSource audit logging and 10-second confirmation undo.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultUserDataPath } from '../../../../cli/runtime/profile/metadata'
import type { Bot } from '../../../../shared/bot-types'
import { acpSharedServerSpec } from '../../../acp/shared-server/acp-shared-server-key'
import { isLocalHumanCliCaller } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { buildAllowlistedShellEnv } from '../../../bots/pelago-pipelines/pelago-pipeline-gates'
import { inProcessPelagoPipelines } from '../../../bots/pelago-pipelines/pelago-pipelines-ops'
import { PelagoPipelinesStore } from '../../../bots/pelago-pipelines/pelago-pipelines-store'
import { handInWorkflowPlan } from '../../../bots/pelago-pipelines/pelago-workflow-draft-save'
import { clearDraftConfirmUndoForTests } from '../../../bots/pelago-pipelines/pelago-workflow-draft-undo'
import { DIRECT_SHELL_DENIED_USER_DATA_PATH } from '../../../pelago-direct/pelago-direct-shell-env'
import type { RpcContext } from '../core'
import { PELAGO_WORKFLOW_DRAFT_METHODS_RPC } from './pelago-workflow-draft-methods'

const fake = vi.hoisted(() => ({
  readOwnerAnswer: vi.fn(async () => null as { text: string } | null)
}))
vi.mock('../../../runtime/orca-chat-card', () => ({
  appendOrcaChatCard: async () => true
}))
vi.mock('../../../bots/pelago-pipelines/pelago-workflow-owner-answer', async (orig) => ({
  ...(await orig<object>()),
  readOwnerAnswer: () => fake.readOwnerAnswer()
}))
vi.mock('../../../bots/ztc-shared/ztc-shared-defaults-and-skills', async (orig) => ({
  ...(await orig<object>()),
  readZtcSharedDefaults: async () => ({ governancePolicy: 'balanced' })
}))

function makeBot(id: string, name: string, agent: Bot['agent']): Bot {
  return {
    id,
    name,
    folder: id,
    agent,
    paused: false,
    chatSessionId: `sess-${id}`,
    org: { role: 'chief' }
  } as unknown as Bot
}

let tmpDir: string
let store: PelagoPipelinesStore
let audits: Record<string, unknown>[]
let syncSchedule: ReturnType<typeof vi.fn>
let runtime: Record<string, unknown>

function methodHandler(name: string) {
  const found = PELAGO_WORKFLOW_DRAFT_METHODS_RPC.find((m) => m.name === name)
  if (!found) {
    throw new Error(`Missing RPC method ${name}`)
  }
  return found.handler as (params: Record<string, unknown>, context: RpcContext) => Promise<Record<string, unknown>>
}

async function createSimpleDraft(bot: Bot): Promise<{ pipelineId: string; revision: number }> {
  const now = Date.now()
  const saved = await handInWorkflowPlan(runtime as never, {
    definition: {
      pipelineId: `wf-simple-${bot.id}`,
      name: 'Simple non-privileged draft',
      description: 'Plain summary without shell or schedule',
      version: 1,
      enabled: false,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          { id: 's1', kind: 'agent_step', title: 'Write note', botTarget: bot.id, promptTemplate: 'Write note' }
        ]
      },
      defaultState: {},
      schedule: null,
      maxTotalCostUsd: null,
      maxDurationMs: null,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      ownerBotId: bot.id,
      createdAt: now,
      updatedAt: now
    },
    plan: {
      goal: 'Write a short summary',
      schedule: null,
      steps: [
        {
          title: 'Write note',
          employeeBotId: bot.id,
          employeeName: bot.name,
          task: 'Write note',
          tools: ['none'],
          ownTools: [],
          cautions: [],
          askOwnerAfter: false
        }
      ],
      questions: [],
      cautions: [],
      assumptions: [],
      showOnHome: false,
      reportInChat: false,
      maxTotalCostUsd: null
    },
    replacesVersion: null,
    bot,
    sessionId: bot.chatSessionId ?? null
  })
  return { pipelineId: saved.pipelineId, revision: saved.revision }
}

beforeEach(() => {
  clearDraftConfirmUndoForTests()
  fake.readOwnerAnswer.mockResolvedValue(null)
  audits = []
  syncSchedule = vi.fn(async () => undefined)
  tmpDir = mkdtempSync(join(tmpdir(), 'pelago-d3-sec-'))
  store = PelagoPipelinesStore.open(join(tmpDir, 'p.sqlite'))
  const remote = inProcessPelagoPipelines(() => store)
  const bots = [
    makeBot('bot-direct', 'DirectChief', 'pelago-direct'),
    makeBot('bot-agy', 'AgyChief', 'antigravity'),
    makeBot('bot-codex', 'CodexChief', 'codex')
  ]
  runtime = {
    bots: { list: () => bots, assertEnabled: () => undefined },
    store: { getSettings: () => ({ uiLanguage: 'en' }) },
    listAutomationRuns: () => [],
    pelagoOrg: {
      listDepartments: async () => [],
      findActiveDelegationForSession: async () => null,
      recordAudit: async (entry: Record<string, unknown>) => {
        audits.push(entry)
      }
    },
    pelagoPipelines: {
      store: () => remote,
      listDefinitions: () => remote.listDefinitions(false),
      listDrafts: () => remote.listDrafts(),
      getDraft: (id: string) => remote.getDraft(id),
      getRun: (id: string) => remote.getRun(id),
      syncSchedule
    },
    notifyBotsChanged: vi.fn()
  }
})

afterEach(() => {
  clearDraftConfirmUndoForTests()
  store.dispose()
  rmSync(tmpDir, { recursive: true, force: true })
})

describe('D3 attack tests: employee subprocess cannot impersonate owner to confirm workflow draft', () => {
  it.each(['pelago-direct', 'antigravity', 'codex'] as const)(
    'blocks local-cli owner confirmation without botToken for %s employee even on non-privileged drafts',
    async (agent) => {
      const bot = (runtime.bots as { list: () => Bot[] }).list().find((b) => b.agent === agent)!
      const { pipelineId, revision } = await createSimpleDraft(bot)

      const localCliCtx = {
        runtime,
        caller: { kind: 'local-cli' },
        callerScope: { kind: 'owner' }
      } as unknown as RpcContext

      // Attack 1: call confirm via local-cli with NO botToken (impersonating local owner CLI).
      await expect(
        methodHandler('pelago.pipelines.drafts.confirm')({ pipelineId, revision }, localCliCtx)
      ).rejects.toThrow(/desktop host|command line|confirm/i)

      // Attack 2: call discard via local-cli with NO botToken.
      await expect(
        methodHandler('pelago.pipelines.drafts.discard')({ pipelineId, revision }, localCliCtx)
      ).rejects.toThrow(/desktop host|command line/i)

      // Draft MUST still be waiting unconfirmed!
      expect((await store.getDraft(pipelineId))?.revision).toBe(revision)
      expect(await store.getDefinition(pipelineId)).toBeNull()
    }
  )

  it('hardens isLocalHumanCliCaller, pipeline shell-gate env, shared ACP server env, and CLI metadata fallback', async () => {
    // Non-owner callerScope can NEVER pass isLocalHumanCliCaller.
    expect(
      isLocalHumanCliCaller(
        {
          runtime,
          caller: { kind: 'local-cli' },
          callerScope: { kind: 'bot', botId: 'bot-agy' }
        } as unknown as RpcContext,
        {},
        { isAgent: true, callerBot: null, verifiedSessionId: undefined }
      )
    ).toBe(false)

    // Pipeline shell gate env always pins ORCA_USER_DATA_PATH to denied sentinel.
    const gateEnv = buildAllowlistedShellEnv('prun_1', {})
    expect(gateEnv.ORCA_STRUCTURED_SESSION).toBe('1')
    expect(gateEnv.ORCA_USER_DATA_PATH).toBe(DIRECT_SHELL_DENIED_USER_DATA_PATH)

    // CLI getDefaultUserDataPath fails closed when ORCA_USER_DATA_PATH is stripped inside any agent env.
    const envKeys = [
      'ORCA_USER_DATA_PATH',
      'ORCA_STRUCTURED_SESSION',
      'ANTIGRAVITY_CONVERSATION_ID',
      'CODEX_THREAD_ID',
      'ORCA_AGENT_SESSION_ID',
      'ORCA_SHARED_TOOL_PROCESS_PROVIDER'
    ] as const
    const savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]))
    try {
      for (const marker of [
        { ORCA_STRUCTURED_SESSION: '1' },
        { ANTIGRAVITY_CONVERSATION_ID: 'conv-123' },
        { CODEX_THREAD_ID: 'thr-123' },
        { ORCA_AGENT_SESSION_ID: 'sess-123' },
        { ORCA_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity' }
      ]) {
        for (const k of envKeys) {
          delete process.env[k]
        }
        Object.assign(process.env, marker)
        expect(() => getDefaultUserDataPath(process.platform, tmpDir)).toThrow(/Refusing to fall back/i)
      }
    } finally {
      for (const k of envKeys) {
        if (savedEnv[k] === undefined) {
          delete process.env[k]
        } else {
          process.env[k] = savedEnv[k]
        }
      }
    }

    // Shared ACP server spec strips per-chat markers and does not leave owner userData exposed.
    const shared = await acpSharedServerSpec({
      launch: {
        command: 'agy',
        args: ['acp'],
        cwd: tmpDir,
        env: { ORCA_AGENT_SESSION_ID: 'sess-1', ORCA_BOT_TOOLS_TOKEN: 'tok' }
      },
      sharedToolProvider: 'antigravity'
    })
    expect(shared.launch.env?.ORCA_AGENT_SESSION_ID).toBeUndefined()
    expect(shared.launch.env?.ORCA_BOT_TOOLS_TOKEN).toBeUndefined()
  })
})

describe('D3 confirmSource audit logging & 10-second undo', () => {
  it('records authoritative confirmSource on desktop confirmation and supports 10s undo restoring the waiting draft', async () => {
    const bot = (runtime.bots as { list: () => Bot[] }).list()[0]!
    const { pipelineId, revision } = await createSimpleDraft(bot)
    const desktopCtx = {
      runtime,
      caller: { kind: 'desktop' },
      callerScope: { kind: 'owner' }
    } as unknown as RpcContext

    const confirmed = await methodHandler('pelago.pipelines.drafts.confirm')(
      { pipelineId, revision, confirmSource: 'chat_card' },
      desktopCtx
    )
    expect((confirmed.pipeline as { pipelineId: string }).pipelineId).toBe(pipelineId)
    expect(typeof confirmed.confirmedAt).toBe('number')
    expect(typeof confirmed.undoDeadlineAt).toBe('number')
    expect(Number(confirmed.undoDeadlineAt) - Number(confirmed.confirmedAt)).toBe(10_000)
    expect(await store.getDraft(pipelineId)).toBeNull()

    const confirmAudit = audits.find((a) => String(a.summary ?? '').includes('via chat card'))
    expect(confirmAudit).toBeTruthy()
    expect(JSON.parse(String(confirmAudit!.afterJson))).toMatchObject({ confirmSource: 'chat_card' })

    // Non-desktop caller CANNOT undo confirmation.
    await expect(
      methodHandler('pelago.pipelines.drafts.undoConfirm')(
        { pipelineId, revision },
        { runtime, caller: { kind: 'local-cli' }, callerScope: { kind: 'owner' } } as unknown as RpcContext
      )
    ).rejects.toThrow(/desktop host/i)

    // Desktop owner undoes confirmation within window -> restores waiting draft and removes saved definition.
    const undone = await methodHandler('pelago.pipelines.drafts.undoConfirm')(
      { pipelineId, revision },
      desktopCtx
    )
    expect(undone.restored).toBe(true)
    expect((undone.draft as { pipelineId: string; revision: number }).pipelineId).toBe(pipelineId)
    expect((undone.draft as { pipelineId: string; revision: number }).revision).toBe(revision)
    expect(await store.getDefinition(pipelineId)).toBeNull()
    expect((await store.getDraft(pipelineId))?.revision).toBe(revision)

    // Re-confirming from automations_page records confirmSource = automations_page.
    await methodHandler('pelago.pipelines.drafts.confirm')(
      { pipelineId, revision, confirmSource: 'automations_page' },
      desktopCtx
    )
    expect(
      audits.some((a) => {
        try {
          return JSON.parse(String(a.afterJson ?? '{}')).confirmSource === 'automations_page'
        } catch {
          return false
        }
      })
    ).toBe(true)
  })
})
