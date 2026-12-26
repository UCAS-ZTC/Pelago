import { isAgentStatusHooksEnabledForAgent } from '../../../../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import { prepareManagedWslCodexHomeBeforeShellLaunch } from '../../../../codex/hooks/installation/managed-wsl-home-shell-preflight'
import { agentHookServer } from '../../../../agent-hooks/server/agent-hook-server'
import { defineMethod } from '../../core'
import { assertHumanOwner } from '../bots-caller-gates'
import {
  ListPendingExternalCliAsksParams,
  PrepareCodexForWslPaneParams,
  ResolvePendingExternalCliAskParams
} from '../../../../../shared/rpc-contract/accounts/agent-hooks-params'

export const AGENT_HOOK_METHODS = [
  defineMethod({
    name: 'agentHooks.prepareCodexForWslPane',
    permission: 'workspace',
    params: PrepareCodexForWslPaneParams,
    handler: async (params, { runtime, clientKind }) => {
      if (clientKind !== undefined) {
        throw new Error('Codex hook preparation is only available to the local Orca CLI.')
      }
      return await prepareManagedWslCodexHomeBeforeShellLaunch({
        env: {
          CODEX_HOME: params.codexHome,
          ORCA_CODEX_HOME: params.orcaCodexHome,
          WSL_DISTRO_NAME: params.wslDistro
        },
        hooksEnabled: isAgentStatusHooksEnabledForAgent(
          runtime.requireStore().getSettings(),
          'codex'
        )
      })
    }
  }),
  defineMethod({
    name: 'agentHooks.listPendingAsks',
    permission: 'workspace',
    params: ListPendingExternalCliAsksParams,
    handler: (_params, ctx) => {
      assertHumanOwner(ctx, 'Only the human owner can inspect pending external CLI approvals.')
      return { asks: agentHookServer.externalPreToolUseGate.listPendingAsks() }
    }
  }),
  defineMethod({
    name: 'agentHooks.resolvePendingAsk',
    permission: 'workspace',
    params: ResolvePendingExternalCliAskParams,
    handler: (params, ctx) => {
      assertHumanOwner(ctx, 'Only the human owner can approve or deny external CLI tool calls.')
      return agentHookServer.externalPreToolUseGate.resolveAsk({
        askId: params.askId,
        decision: params.decision,
        ...(params.expectedScreenAskId ? { expectedScreenAskId: params.expectedScreenAskId } : {}),
        ...(params.reason ? { reason: params.reason } : {}),
        resolvedBy: ctx.pairedDeviceId ? `paired-device:${ctx.pairedDeviceId}` : 'desktop'
      })
    }
  })
]
