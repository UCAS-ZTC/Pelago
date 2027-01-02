// Who runs the command: the employee's session and token, as Pelago put them into its environment.
import {
  readInjectedAgentSessionId,
  readInjectedBotToken
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'

export function pelagoCliBotCaller(): { callerSessionId?: string; botToken?: string } {
  const callerSessionId = readInjectedAgentSessionId()
  const botToken = readInjectedBotToken()
  return {
    ...(callerSessionId ? { callerSessionId } : {}),
    ...(botToken ? { botToken } : {})
  }
}
