// Attack tests for the least-privilege `kind: 'workspace'` CLI token:
// - Cannot impersonate a company employee session, bot group member, or structured worker (live or post-restart).
// - `isLocalHumanCliCaller` is ALWAYS false.
// - Every owner-only action (approvals, employee permissions, company settings, workflow confirm,
//   credential vault, model routing, and disabled desktop-control) is strictly rejected.
import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { OrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import {
  authorizePelagoGovernance,
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { assertComputerUseCallerAuthorized } from '../../../computer/computer-team-policy'
import { structuredWorkerProcessIncarnation } from '../../orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import { botCliRpcCallerScope, denyRpcMethodForCaller } from '../callers/rpc-caller-scope'
import { RPC_METHOD_PERMISSIONS } from '../callers/rpc-method-permission'
import type { RpcContext } from '../core'
import { assertGoogleCallerAuthorized, resolveGoogleStatusAccess } from '../google-caller-api'
import { assertLookAroundMayCall } from '../look-around-rpc-guard'
import { assertAutomationMutationCaller } from '../methods/automations/automation-caller-auth'
import { namedOrCallerBot } from '../methods/bots-caller-bot'
import { assertBotUpdateOwnerGates } from '../methods/bots-caller-gates'
import { assertOwnerOrSelfBotForComposio, setupBot } from '../methods/bots-composio-auth'
import { BOT_CREATE_METHOD } from '../methods/bots-create'
import { whose as googleSetupWhose } from '../methods/bots-google-setup'
import { assertItemsReadCaller } from '../methods/bots-items-caller'
import { writerOf as botItemsWriterOf } from '../methods/bots-items-write-support'
import { BOT_LOOK_AROUND_METHODS } from '../methods/bots-look-around'
import { BOT_MEMORY_METHODS } from '../methods/bots-memory'
import { BOT_METHODS } from '../methods/bots'
import {
  assertCanInspectBotReadOnly,
  readableBotIdsForList
} from '../methods/bots-subordinate-inspect-gate'
import { mutationTargetBot, readTargetBot } from '../methods/bots-tools-target'
import { BOT_WORK_METHODS } from '../methods/bots-work'
import { CLIENT_UI_METHODS } from '../methods/client-state/client-ui'
import {
  assertConnectorBotSessionCaller,
  assertConnectorReplyCaller
} from '../methods/connector-session-auth'
import { DESKTOP_WINDOW_METHODS } from '../methods/host-management/desktop-window'
import { isPersonCaller, workerApprovalAccess } from '../methods/orchestration/access/worker-approval-access'
import { assertWorkerStartBotCallerAuthorized } from '../methods/orchestration/worker/start/admission/worker-start-bot-auth'
import { PELAGO_CREDENTIAL_VAULT_METHODS } from '../methods/pelago-credential-vault-methods'
import { PELAGO_MODEL_FABRIC_METHODS } from '../methods/pelago-model-fabric-methods'
import { PELAGO_MODEL_FINOPS_METHOD } from '../methods/pelago-model-finops-method'
import { PELAGO_MODEL_ROUTING_METHODS } from '../methods/pelago-model-routing-methods'
import { PELAGO_ORG_METHODS } from '../methods/pelago-org-methods'
import { PELAGO_PIPELINE_RUN_METHODS } from '../methods/pelago-pipeline-run-methods'
import { PELAGO_WORKFLOW_DRAFT_METHODS_RPC } from '../methods/pelago-workflow-draft-methods'
import { ZTC_BOTS_SHARED_MEMORY_METHODS } from '../methods/ztc-bots-shared-memory'
import { resolveCardOwner } from '../methods/ztc-bots-cards-security'
import { resolveOrchestrationSessionCaller } from '../orchestration/callers/orchestration-session-caller'
import {
  attachBotCliAuthToContext,
  runWithBotCliAuth,
  type BotCliAuthSession
} from './bot-cli-auth-tokens'

const EMP_SESSION = 'orca_sess_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as OrcaSessionId
const GROUP_SESSION = 'bot-group-member-grp-1-bot-a'
const WORKER_SESSION = 'orca_sess_bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' as OrcaSessionId
const WORKER_HANDLE = 'wh_recorded_001'
const EMP_TOKEN = ['emp', 'bot', 'token', '001'].join('-')

function makeBot(id = 'bot-a', name = 'Alpha', chatSessionId = EMP_SESSION): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'codex',
    avatar: null,
    chatSessionId,
    paused: false,
    google: true,
    hostMcpServers: true,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeWorkspaceCtx(overrides: { computerUseEnabled?: boolean; bot?: Bot } = {}): RpcContext {
  const bot = overrides.bot ?? makeBot()
  const workerIncarnation = structuredWorkerProcessIncarnation(WORKER_SESSION)
  const fakeDb = {
    getWorkerTerminalResourceByHandle: (h: string) =>
      h === WORKER_HANDLE
        ? {
            handle: WORKER_HANDLE,
            pane_key: 'pane:worker-1',
            process_incarnation: workerIncarnation,
            workspace_id: 'repo:wt-w1',
            agent: 'codex'
          }
        : undefined,
    getWorkerTerminalResourceByProcessIncarnation: (proc: string) =>
      proc === workerIncarnation
        ? {
            handle: WORKER_HANDLE,
            pane_key: 'pane:worker-1',
            process_incarnation: workerIncarnation,
            workspace_id: 'repo:wt-w1',
            agent: 'codex'
          }
        : undefined,
    hasRecordedStructuredWorkerSession: (session: string, proc: string) =>
      session === WORKER_SESSION && proc === workerIncarnation,
    getBotConversationActsFor: () => ({ actsFor: [{ kind: 'owner' }] })
  }
  const runtime = {
    bots: {
      enabled: () => true,
      assertEnabled: () => {},
      list: () => [bot],
      delete: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      tokenOwner: (tok: string) => (tok === EMP_TOKEN ? bot.id : null)
    },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    requireStore: () => ({
      getSettings: () => ({ computerUseEnabled: overrides.computerUseEnabled ?? false })
    }),
    getOrchestrationDb: () => fakeDb,
    getExistingOrchestrationDb: () => fakeDb,
    coordinatorApprovalsEnabled: () => false,
    pelagoOrg: {
      listDepartments: async () => [],
      findActiveDelegationForSession: async () => null
    },
    pelagoPipelines: {
      getBoundBotIdForSession: () => null,
      hasActivePipelinesForSession: () => false,
      isIsolatedWorktreeSession: () => false,
      getDraft: async () => null,
      listDrafts: async () => [],
      listDefinitions: async () => []
    }
  }
  const wsAuth = { kind: 'workspace', sessionId: null } as unknown as BotCliAuthSession
  const ctx = {
    runtime,
    caller: { kind: 'local-cli' as const },
    callerScope: botCliRpcCallerScope('workspace' as never)
  } as unknown as RpcContext
  attachBotCliAuthToContext(ctx, wsAuth)
  return ctx
}

function findHandler<T extends readonly { name: string; handler: (...args: never[]) => unknown }[]>(
  list: T,
  name: string
) {
  const found = list.find((m) => m.name === name)
  if (!found) {
    throw new Error(`Missing RPC method ${name}`)
  }
  return found.handler as (params: Record<string, unknown>, ctx: RpcContext) => Promise<unknown>
}

describe('workspace CLI token attack suite: impersonation, isLocalHumanCliCaller, and owner-only blocks', () => {
  it('always returns false for isLocalHumanCliCaller and grants ONLY workspace + desktop-control in RpcCallerScope', () => {
    const ctx = makeWorkspaceCtx()
    const resolved = resolveCallerBotFromRpc(ctx, {})
    expect(resolved.isAgent).toBe(true)
    expect(resolved.isBotCli).toBe(true)
    expect(resolved.callerBot).toBeNull()
    expect(isLocalHumanCliCaller(ctx, {}, resolved)).toBe(false)
    // Even if callerScope were omitted, transport botCliAuth still forces isLocalHumanCliCaller=false.
    const ctxNoScope = { ...ctx, callerScope: undefined } as unknown as RpcContext
    attachBotCliAuthToContext(ctxNoScope, { kind: 'workspace', sessionId: null } as unknown as BotCliAuthSession)
    expect(isLocalHumanCliCaller(ctxNoScope, {}, resolved)).toBe(false)

    const wsScope = botCliRpcCallerScope('workspace' as never)
    expect(denyRpcMethodForCaller(wsScope, 'computer.listWindows', 'desktop-control')).toBeNull()
    expect(denyRpcMethodForCaller(wsScope, 'git.status', 'workspace')).toBeNull()
    for (const denied of RPC_METHOD_PERMISSIONS.filter(
      (p) => p !== 'workspace' && p !== 'desktop-control'
    )) {
      expect(denyRpcMethodForCaller(wsScope, `rpc.${denied}`, denied)).toBeTruthy()
    }
  })

  it('rejects workspace token impersonating an employee session, bot group member, or persisted structured worker across RPC boundaries', async () => {
    const ctx = makeWorkspaceCtx()
    const wsAuth = { kind: 'workspace', sessionId: null } as unknown as BotCliAuthSession

    // 1. Governance resolver refuses claiming an employee session, group member, worker session, or botToken.
    expect(() => resolveCallerBotFromRpc(ctx, { callerSessionId: EMP_SESSION })).toThrow()
    expect(() => resolveCallerBotFromRpc(ctx, { callerSessionId: GROUP_SESSION })).toThrow()
    expect(() => resolveCallerBotFromRpc(ctx, { callerSessionId: WORKER_SESSION })).toThrow()
    expect(() => resolveCallerBotFromRpc(ctx, { botToken: EMP_TOKEN })).toThrow()

    // 2. Orchestration session caller refuses employee, group member, and persisted worker claims/handles.
    for (const spoofedId of [EMP_SESSION, GROUP_SESSION, WORKER_SESSION]) {
      await expect(
        resolveOrchestrationSessionCaller(
          ctx.runtime,
          {
            id: '1',
            method: 'orchestration.send',
            params: { to: 'other', message: 'hi' },
            orchestrationCompatibilityEvidence: { agentSessionId: spoofedId }
          } as never,
          { botCliAuth: wsAuth },
          'from'
        )
      ).rejects.toThrow()
    }
    await expect(
      resolveOrchestrationSessionCaller(
        ctx.runtime,
        {
          id: '2',
          method: 'orchestration.send',
          params: { from: WORKER_HANDLE, to: 'other', message: 'hi' }
        } as never,
        { botCliAuth: wsAuth },
        'from'
      )
    ).rejects.toThrow()

    // 3. Employee-only RPC guards all reject workspace token (even when spoofing employee callerSessionId/botId/botToken).
    expect(() => namedOrCallerBot({ callerSessionId: EMP_SESSION, botId: 'bot-a' }, ctx)).toThrow()
    expect(() => assertItemsReadCaller({ callerSessionId: EMP_SESSION }, ctx)).toThrow()
    expect(() => botItemsWriterOf({ callerSessionId: EMP_SESSION }, ctx)).toThrow()
    expect(() => assertOwnerOrSelfBotForComposio(ctx, 'bot-a', { callerSessionId: EMP_SESSION })).toThrow()
    expect(() => setupBot({ botId: 'bot-a', callerSessionId: EMP_SESSION }, ctx)).toThrow()
    expect(() => googleSetupWhose({ botId: 'bot-a', callerSessionId: EMP_SESSION }, ctx)).toThrow()
    expect(() => mutationTargetBot({ botId: 'bot-a', callerSessionId: EMP_SESSION }, ctx)).toThrow()
    await expect(readTargetBot({ botId: 'bot-a', callerSessionId: EMP_SESSION }, ctx)).rejects.toThrow()
    await expect(
      assertCanInspectBotReadOnly(makeBot(), { callerSessionId: EMP_SESSION }, ctx)
    ).rejects.toThrow()
    expect((await readableBotIdsForList({ callerSessionId: EMP_SESSION }, ctx))?.size).toBe(0)
    await expect(
      resolveCardOwner(ctx.runtime, { ownerBotId: 'bot-a', callerSessionId: EMP_SESSION }, ctx, {
        write: true
      })
    ).rejects.toThrow()
    expect(() =>
      assertConnectorBotSessionCaller(EMP_SESSION, ctx, 'denied', (m) => new Error(m))
    ).toThrow()
    expect(() => assertConnectorReplyCaller({ sessionId: EMP_SESSION }, ctx)).toThrow()
    await expect(
      assertGoogleCallerAuthorized({ callerSessionId: EMP_SESSION }, ctx)
    ).rejects.toThrow()
    expect(() => resolveGoogleStatusAccess(EMP_TOKEN, ctx)).toThrow()
    expect(() =>
      assertAutomationMutationCaller(ctx, {
        action: 'create',
        callerSessionId: EMP_SESSION,
        targetBotId: 'bot-a',
        hasBotTarget: true
      })
    ).toThrow()
    const empWorkerCtx = {
      ...ctx,
      orchestrationCaller: { kind: 'session', sessionId: EMP_SESSION }
    } as never
    attachBotCliAuthToContext(empWorkerCtx, wsAuth)
    expect(() =>
      assertWorkerStartBotCallerAuthorized({ worktree: 'new-child' } as never, empWorkerCtx)
    ).toThrow()
    const recWorkerCtx = {
      ...ctx,
      orchestrationCaller: { kind: 'session', sessionId: WORKER_SESSION }
    } as never
    attachBotCliAuthToContext(recWorkerCtx, wsAuth)
    expect(() =>
      assertWorkerStartBotCallerAuthorized({ worktree: 'new-child' } as never, recWorkerCtx)
    ).toThrow()
    await expect(
      findHandler(BOT_WORK_METHODS, 'bots.work.list')({ callerSessionId: EMP_SESSION }, ctx)
    ).rejects.toThrow()
    await expect(
      findHandler(BOT_MEMORY_METHODS, 'bots.memory.edit')(
        { botId: 'bot-a', callerSessionId: EMP_SESSION, text: 'poison' },
        ctx
      )
    ).rejects.toThrow()
    await expect(
      findHandler(BOT_LOOK_AROUND_METHODS, 'bots.lookAround.set')(
        { botId: 'bot-a', callerSessionId: EMP_SESSION, on: true, every: '4h', weekdaysOnly: true, focus: '' },
        ctx
      )
    ).rejects.toThrow()
    expect(() =>
      assertLookAroundMayCall(
        ctx.runtime,
        { method: 'bots.org.assign' },
        undefined,
        { callerSessionId: EMP_SESSION },
        ctx
      )
    ).toThrow()
  })

  it('rejects every owner-only action category for workspace token (approvals, employee perms, company settings, workflow confirm, vault, model routing, disabled desktop-control)', async () => {
    const ctx = makeWorkspaceCtx({ computerUseEnabled: false })
    const wsAuth = { kind: 'workspace', sessionId: null } as unknown as BotCliAuthSession

    // 1. Approvals (审批)
    await expect(
      findHandler(PELAGO_ORG_METHODS, 'bots.org.proposals.decide')(
        { proposalId: 'prop-1', decision: 'approved' },
        ctx
      )
    ).rejects.toThrow(/owner/i)
    expect(isPersonCaller(ctx as never)).toBe(false)
    expect(() =>
      workerApprovalAccess({
        params: { prompt: 'run rm -rf', decision: 'allow' } as never,
        ctx
      } as never)
    ).toThrow(/person/i)

    // 2. Employee permissions & lifecycle (改员工权限)
    expect(() =>
      assertBotUpdateOwnerGates({ permissionMode: 'full-access' } as never, ctx, 'bot-a')
    ).toThrow()
    await expect(
      findHandler(BOT_METHODS, 'bots.delete')({ botId: 'bot-a' }, ctx)
    ).rejects.toThrow(/owner/i)
    await expect(
      findHandler(PELAGO_ORG_METHODS, 'bots.org.assign')({ botId: 'bot-a', role: 'chief' }, ctx)
    ).rejects.toThrow()
    await expect(
      BOT_CREATE_METHOD.handler({ name: 'Rogue' } as never, ctx)
    ).rejects.toThrow()

    // 3. Company settings & shared governance (改公司设置)
    await expect(
      findHandler(CLIENT_UI_METHODS, 'settings.update')({ computerUseEnabled: true }, ctx)
    ).rejects.toThrow(/owner/i)
    await expect(
      authorizePelagoGovernance(ctx, {}, { action: 'shared_defaults.set' })
    ).rejects.toThrow()
    await expect(
      authorizePelagoGovernance(ctx, {}, { action: 'shared_soul.set' })
    ).rejects.toThrow()
    await expect(
      findHandler(ZTC_BOTS_SHARED_MEMORY_METHODS, 'bots.shared.memory.add')({ text: 'bad' }, ctx)
    ).rejects.toThrow()

    // 4. Workflow confirmation & pipeline execution (工作流确认)
    for (const method of [
      'pelago.pipelines.drafts.confirm',
      'pelago.pipelines.drafts.trial',
      'pelago.pipelines.drafts.discard',
      'pelago.pipelines.drafts.undoConfirm'
    ]) {
      await expect(
        findHandler(PELAGO_WORKFLOW_DRAFT_METHODS_RPC, method)(
          { pipelineId: 'wf-1', revision: 1 },
          ctx
        )
      ).rejects.toThrow()
    }
    await expect(
      findHandler(PELAGO_PIPELINE_RUN_METHODS, 'pelago.pipelines.runs.decideGate')(
        { runId: 'run-1', decision: 'approved' },
        ctx
      )
    ).rejects.toThrow()

    // 5. Credential Vault (密钥库)
    for (const method of [
      'bots.vault.list',
      'bots.vault.upsert',
      'bots.vault.delete',
      'bots.vault.revealSecret',
      'bots.vault.copySecret',
      'bots.vault.audit'
    ]) {
      await expect(
        findHandler(PELAGO_CREDENTIAL_VAULT_METHODS, method)({ id: 'v-1' }, ctx)
      ).rejects.toThrow(/local desktop owner/i)
    }

    // 6. Model Routing Center & model policies (模型路由)
    for (const method of [
      'pelago.modelFabric.list',
      'pelago.modelFabric.upsertProvider',
      'pelago.modelFabric.addKey'
    ]) {
      await expect(
        findHandler(PELAGO_MODEL_FABRIC_METHODS, method)({ providerId: 'p1' }, ctx)
      ).rejects.toThrow(/owner/i)
    }
    for (const method of [
      'pelago.models.policySet',
      'pelago.models.setOverride',
      'pelago.models.botRun',
      'pelago.models.botSwitch',
      'pelago.models.clearLedger'
    ]) {
      await expect(
        findHandler(PELAGO_MODEL_ROUTING_METHODS, method)(
          { scope: 'company', policy: {}, botId: 'bot-a', prompt: 'hi', tier: 'economy' },
          ctx
        )
      ).rejects.toThrow()
    }
    await expect(
      PELAGO_MODEL_FINOPS_METHOD.handler({} as never, ctx)
    ).rejects.toThrow()

    // 7. Desktop-control helper authorizes workspace token, while computerUseEnabled=false still blocks desktop window open.
    expect(() => runWithBotCliAuth(wsAuth, () => assertComputerUseCallerAuthorized(ctx))).not.toThrow()
    await expect(
      findHandler(DESKTOP_WINDOW_METHODS, 'desktop.openWindowInBackground')({}, ctx)
    ).rejects.toThrow(/Computer Use is turned off/i)
  })
})
