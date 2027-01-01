// `pelago bot approval|im|vault|doc|web`: Pelago Direct's own tools for employees on another engine.
import {
  PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
  PelagoEmployeeToolRunParams
} from '../../../../shared/ztc-bots/pelago-employee-tool-contract'
import { runEmployeeToolRequest } from '../../../employee-actions/employee-tool-request'
import { toolEntrance } from '../../../pelago-tools/entrance/tool-entrance-runtime'
import { resolveCallerBotFromRpc } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertNonBrowserNonPluginCaller } from './rpc-caller-identity-gates'

export const BOT_EMPLOYEE_TOOL_METHOD = defineMethod({
  name: PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
  permission: 'workspace',
  params: PelagoEmployeeToolRunParams,
  handler: async (params, context) => {
    const { runtime } = context
    assertNonBrowserNonPluginCaller(context, 'This command works only in an employee chat.')
    const { callerBot, verifiedSessionId } = resolveCallerBotFromRpc(context, params)
    if (!callerBot || callerBot.paused || !verifiedSessionId || context.pairedDeviceId) {
      throw new InvalidArgumentError('This command works only in a chat of an active employee.')
    }
    const signal = context.signal ?? new AbortController().signal
    try {
      const joined = params.from
        ? null
        : await toolEntrance()?.joinOpen({
            botId: callerBot.id,
            sessionId: verifiedSessionId,
            tool: params.tool,
            args: params.args,
            signal
          })
      if (joined) {
        return { text: joined.text, isError: joined.isError }
      }
      return await runEmployeeToolRequest(runtime, {
        bot: callerBot,
        sessionId: verifiedSessionId,
        tool: params.tool,
        args: params.args,
        ...(params.from ? { from: params.from } : {}),
        signal
      })
    } catch (error) {
      throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
    }
  }
})
