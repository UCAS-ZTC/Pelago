// Which chats are an employee's.
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentSessionRuntimeDeps } from '../installation/structured-agent-session-runtime-contract'

type Deps = Pick<StructuredAgentSessionRuntimeDeps, 'isBotHome' | 'readOnlySession' | 'resolveSessionBot'>

const isInEmployeeHome = (deps: Deps, { location }: AgentSessionRecord): boolean =>
  Boolean(location.workspaceId && deps.isBotHome?.(location.workspaceId))

/** In the employee's own folder, as the employee somewhere else, or a run that only reads for one. As on Pelago
 *  Direct, a coding worker without an employee's name is none. */
export const isEmployeeSession = (deps: Deps, record: AgentSessionRecord): boolean =>
  isInEmployeeHome(deps, record) ||
  Boolean(record.personaBotId) ||
  (deps.resolveSessionBot?.(record) ?? null) !== null ||
  (deps.readOnlySession?.(record.sessionId) ?? null) !== null
