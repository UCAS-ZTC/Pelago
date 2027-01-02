// Which chats are an employee's, and what an employee's chat on Antigravity gets instead of the owner's personal skills.
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { antigravityUserHome } from '../../../antigravity/antigravity-chat-user-skills'
import {
  companySkillsForEmployee,
  hidePersonalSkillsFromEmployee
} from '../../../antigravity/antigravity-employee-skills'
import type { StructuredAgentSessionRuntimeDeps } from '../installation/structured-agent-session-runtime-contract'
import type { StructuredAgentLaunchSources } from './structured-agent-launch-composition'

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

/** Antigravity is told in the folder it works in, so this is for chats in an employee's own folder: nothing is written
 *  into a project. */
export function withAntigravityEmployeeSkills(
  deps: Deps,
  sources: StructuredAgentLaunchSources
): StructuredAgentLaunchSources {
  const { prepareLaunch, resolveInstructions } = sources
  return {
    ...sources,
    prepareLaunch: async (record, folder) => {
      // First, since it links the skills that are meant for the employee.
      await prepareLaunch?.(record, folder)
      if (isInEmployeeHome(deps, record)) {
        const env = await sources.resolveAgentEnvironment('antigravity')
        await hidePersonalSkillsFromEmployee(folder, antigravityUserHome(env)).catch((error: unknown) =>
          console.warn("[antigravity] the owner's personal skills could not be left out", folder, error)
        )
      }
    },
    ...(resolveInstructions
      ? {
          resolveInstructions: async (record, folder, ...rest) => {
            const [text, company] = await Promise.all([
              resolveInstructions(record, folder, ...rest),
              isInEmployeeHome(deps, record) ? companySkillsForEmployee(folder).catch(() => null) : null
            ])
            return text && company ? `${text}\n\n${company}` : text
          }
        }
      : {})
  }
}
