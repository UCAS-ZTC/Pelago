import type { AutomationUsageClient } from '../../shared/backend/backend-service-contract'
import { readAutomationRunReceipt } from './launch/automation-run-receipt'
import { tuiAgentDisplayName } from '../../shared/agent-launch/catalog/tui-agent-display-names'
import type { Store } from '../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { AutomationService } from './automation-service'
import { createRuntimeRunTerminalRetention } from './terminal-retention/runtime-run-terminal-retention'
import {
  AGENT_HOOKS_REVIEW_BLOCKED_ERROR,
  createRuntimeAutomationRunTerminalObserver
} from './observation/runtime-terminal-run-observer'
import { bindBotAutomations, botAutomationServiceOptions } from './bot-automation-service-wiring'
import { createRuntimeAutomationLimitsWiring } from './run-history/runtime-automation-limits-wiring'
import { attachZtcAutomationRunHook } from '../bots/ztc-events/ztc-event-producers'
import { runtimeBotRunsNotLaunched } from '../bots/bot-run-results'
import { automationSystemSettled } from './dispatch/automation-wake-settle'
import type { AutomationLaunch, AutomationLauncher } from './launch/automation-launch'
import {
  automationAgentCommands,
  createRuntimeAutomationLaunchLoaders,
  type ChatLaunchDeps
} from './runtime-automation-launch-loaders'

const MAX_REMEMBERED_LAUNCHES = 256

export function createRuntimeAutomationService(input: {
  store: Store
  runtime: OrcaRuntimeService
  claudeUsage?: AutomationUsageClient
  codexUsage?: AutomationUsageClient
  /** Only server processes execute remote_host_service schedules. */
  allowRemoteHostScheduling: boolean
  isHostQuitting?: () => boolean
}): AutomationService {
  const { store, runtime, claudeUsage, codexUsage } = input
  // Launch handles remain usable before pane-key lookup resolves.
  const launchedHandles = new Map<string, string>()
  const loaders = createRuntimeAutomationLaunchLoaders()
  /** The agent started: the run keeps it even if the step limit ends during the setup lookup. */
  const finishLaunch = async (
    deps: Pick<ChatLaunchDeps, 'automationRunSetupSkip'>,
    request: Parameters<AutomationLauncher>[0],
    { terminalHandle, ...launched }: AutomationLaunch & { terminalHandle: string | null }
  ): Promise<AutomationLaunch> => {
    if (launched.terminalPaneKey && terminalHandle) {
      launchedHandles.set(launched.terminalPaneKey, terminalHandle)
      if (launchedHandles.size > MAX_REMEMBERED_LAUNCHES) {
        launchedHandles.delete(launchedHandles.keys().next().value ?? '')
      }
    }
    request.gate.accept(launched)
    return {
      ...launched,
      ...(await deps.automationRunSetupSkip(
        runtime,
        request.automation,
        request.target.repo,
        launched.workspaceId
      ))
    }
  }
  const chatDispatcher: AutomationLauncher = Object.assign(
    async (request: Parameters<AutomationLauncher>[0]) => {
      const deps = loaders.getChatLaunchDeps() ?? (await loaders.loadChatLaunchDeps())
      const opened = await deps.launchAutomationChatAgent(runtime, {
        ...request,
        runs: store.listAutomationRuns(request.automation.id)
      })
      return finishLaunch(deps, request, opened)
    },
    {
      prepare: async () => {
        await loaders.loadChatLaunchDeps()
      }
    }
  )
  const launchTerminal: AutomationLauncher = Object.assign(
    async (request: Parameters<AutomationLauncher>[0]) => {
      const deps = loaders.getTerminalLaunchDeps() ?? (await loaders.loadTerminalLaunchDeps())
      const opened = await deps.launchAutomationTerminalAgent(runtime, {
        ...request,
        runs: store.listAutomationRuns(request.automation.id)
      })
      // Let the watcher retry wait timeouts until completion or its observation deadline.
      return finishLaunch(deps, request, opened)
    },
    {
      prepare: async () => {
        await loaders.loadTerminalLaunchDeps()
      }
    }
  )
  const observer = createRuntimeAutomationRunTerminalObserver(runtime, {
    getAgentStatusRowsForPane: (paneKey) => runtime.getAgentStatusRowsForPane(paneKey),
    getAcceptedReply: (paneKey, leadTurnKey) => runtime.getAcceptedAgentReply(paneKey, leadTurnKey),
    subscribeStatusChanges: (listener) => runtime.subscribeAgentStatusRowChanges(listener),
    agentCommandsForRun: (run) =>
      automationAgentCommands(
        store.listAutomations().find((entry) => entry.id === run.automationId)?.agentId
      )
  })
  let serviceRef: AutomationService | null = null
  const resolveRunTerminal = (run: Parameters<typeof observer.resolveRunTerminal>[0]) => {
    if (run.sessionKind === 'chat') {
      return `automation:${run.id}`
    }
    if (run.status === 'dispatching') {
      const records = runtime.openedAgentSessionRecordStore()
      const automation = store.listAutomations().find((entry) => entry.id === run.automationId)
      if (
        (records && readAutomationRunReceipt(records, run)) ||
        automation?.surface === 'chat' ||
        automation?.bot
      ) {
        return `automation:${run.id}`
      }
      if (!records) {
        void runtime.openAgentSessionRecordStore().catch((error: unknown) => {
          console.warn('[automations] could not read accepted Chat operation:', error)
        })
      }
      return null
    }
    return (
      (run.terminalPaneKey ? launchedHandles.get(run.terminalPaneKey) : undefined) ??
      observer.resolveRunTerminal(run)
    )
  }
  const limitsWiring = createRuntimeAutomationLimitsWiring({
    runtime,
    store,
    getService: () => serviceRef,
    resolveRunTerminal: observer.resolveRunTerminal
  })
  const service = new AutomationService(store, {
    claudeUsage,
    codexUsage,
    ...limitsWiring,
    terminalObserver: {
      ...observer,
      resolveRunTerminal,
      observeCompletion: async (handle, options) => {
        let run = options.run
        if (run && handle.startsWith('automation:')) {
          if (!run.chatSessionId) {
            const records = await runtime.openAgentSessionRecordStore()
            const automation = store
              .listAutomations()
              .find((entry) => entry.id === run?.automationId)
            const bot = automation?.bot
            // A run that sends its own prompt has no launch receipt: its prompt's chat is its receipt.
            const receipt =
              readAutomationRunReceipt(records, run) ??
              (bot
                ? await (
                    await import('./observation/self-sent-run-restart-recovery')
                  ).selfSentRunReceipt(runtime, run)
                : null)
            const agent =
              tuiAgentDisplayName(
                store.listAutomations().find((entry) => entry.id === run?.automationId)?.agentId ??
                  'Agent'
              ) ?? 'Agent'
            if (!receipt) {
              if (automation && bot) {
                runtimeBotRunsNotLaunched(runtime)(automation)
              }
              return {
                status: 'dispatch_failed',
                error: `${agent} could not confirm this run after Orca restarted. Open its workspace before running again.`
              }
            }
            const target =
              receipt.kind === 'terminal'
                ? (await import('./launch/automation-agent-run-result')).publishedLaunchTarget(
                    runtime,
                    receipt.launch
                  )
                : {
                    workspaceId: receipt.workspaceId,
                    sessionKind: 'chat' as const,
                    chatSessionId: receipt.sessionId,
                    terminalPaneKey: null,
                    terminalSessionId: null,
                    terminalPtyId: null
                  }
            run = await service.markDispatchResult({
              ...target,
              runId: run.id,
              status: receipt.accepted ? 'dispatched' : 'dispatch_failed',
              error: receipt.accepted
                ? null
                : `${agent} could not confirm this run's prompt. Open the run before trying again.`
            })
            if (!receipt.accepted) {
              if (automation && bot) {
                runtimeBotRunsNotLaunched(runtime)(automation)
              }
              return { status: 'dispatch_failed', error: run.error }
            }
            if (receipt.kind === 'terminal') {
              handle = receipt.launch.outcome.handle
            }
          }
          if (run.sessionKind === 'chat') {
            try {
              // A bot automation sends its own prompt; any other chat run is launched with a receipt.
              const sentByRun = Boolean(
                store.listAutomations().find((entry) => entry.id === run?.automationId)?.bot
              )
              const { observeWholeAutomationChatRun } =
                await import('./observation/runtime-chat-run-observer')
              if (sentByRun) {
                const recovery = await import('./observation/self-sent-run-restart-recovery')
                await recovery.sendRunPromptKeptAtRestart(runtime, run, options.signal)
              }
              return await observeWholeAutomationChatRun(runtime, run, options.signal, sentByRun)
            } catch (error) {
              if (options.signal.aborted) {
                throw error
              }
              console.error('[automations] chat run observation failed:', error)
              const agent =
                tuiAgentDisplayName(
                  store.listAutomations().find((entry) => entry.id === run?.automationId)
                    ?.agentId ?? 'Agent'
                ) ?? 'Agent'
              return {
                status: 'dispatch_failed',
                error: `${agent} stopped reporting this run's result. Open the chat before running again.`
              }
            }
          }
        }
        const observation = await observer.observeCompletion(handle, { ...options, run })
        if (options.run && observation.error === AGENT_HOOKS_REVIEW_BLOCKED_ERROR) {
          const markDispatchResult = service.markDispatchResult.bind(service)
          const blockedRun = options.run
          void import('./terminal-retention/hook-review-blocked-run-terminals')
            .then(({ closeEarlierHookReviewRunTerminals }) =>
              closeEarlierHookReviewRunTerminals({ store, runtime, markDispatchResult }, blockedRun)
            )
            .catch((error: unknown) => {
              console.warn('[automations] hook-review tab cleanup failed:', error)
            })
        }
        return observation
      }
    },
    isHostQuitting: input.isHostQuitting,
    onAutomationsChanged: (payload) => runtime.notifyAutomationsChanged(payload),
    allowRemoteHostScheduling: input.allowRemoteHostScheduling,
    ...botAutomationServiceOptions(runtime),
    chatDispatcher,
    terminalLauncher: {
      launch: launchTerminal,
      available: () => runtime.canOpenRunTerminals()
    },
    runTerminalRetention: (owner) => createRuntimeRunTerminalRetention(owner, store, runtime)
  })
  serviceRef = service
  service.wakeGate.settled = () => automationSystemSettled()
  runtime.setAutomationService(service)
  bindBotAutomations(service, store, runtime)
  attachZtcAutomationRunHook(service, store, runtime)
  return service
}
