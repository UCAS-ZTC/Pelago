// Tracks external web, email, and open-world/web/mail MCP tool reads for employees on other engines.
import { BoundedMap } from '../../shared/collections/bounded-map'
import { mcpToolReadsExternalContent } from '../pelago-direct/pelago-direct-mcp-readonly'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import {
  activeTurnOfSession,
  isExternalWebReadCommand,
  markTurnReadExternalContent,
  noteSessionTurn
} from '../pelago-direct/pelago-direct-turn-external-reads'
import {
  partsOf,
  type EmployeeAction,
  type EmployeeActionRequest,
  type EmployeeActionResult
} from './employee-action'
import type { EmployeeSession } from './employee-tool-context'

const MAX_REMEMBERED_CALLS = 400

export function actionReadsExternalWeb(action: EmployeeAction): boolean {
  return partsOf(action).some(
    (part) =>
      part.kind === 'fetch' ||
      part.kind === 'search' ||
      (part.kind === 'command' && isExternalWebReadCommand(part.command))
  )
}

function actionHasExternalMcpTool(action: EmployeeAction): boolean {
  return partsOf(action).some(
    (part) =>
      part.kind === 'tool' &&
      mcpToolReadsExternalContent({
        rawToolName: part.tool,
        openWorldHint: part.installed?.openWorldHint
      })
  )
}

export type EmployeeExternalReadTracker = {
  rememberResolved: (request: EmployeeActionRequest, resolved: EmployeeAction) => void
  onAllowed: (request: EmployeeActionRequest) => void
  onEnded: (result: EmployeeActionResult) => void
  waitPending: (sessionId: string, signal?: AbortSignal) => Promise<void>
}

export function createEmployeeExternalReadTracker(ports: {
  employeeOf: (sessionId: string) => EmployeeSession | null
  installedTool: (
    employee: EmployeeSession,
    name: { server: string; tool: string }
  ) => Promise<PelagoDirectMcpToolMeta | null>
}): EmployeeExternalReadTracker {
  const rememberedToolExternal = new BoundedMap<string, boolean>({
    maxEntries: MAX_REMEMBERED_CALLS
  })
  const pendingBySession = new Map<string, Set<Promise<void>>>()
  const keyOf = (sessionId: string, callId: string): string => JSON.stringify([sessionId, callId])

  return {
    rememberResolved: (request, resolved) => {
      const hasTools = partsOf(resolved).some((part) => part.kind === 'tool')
      if (hasTools) {
        rememberedToolExternal.set(
          keyOf(request.sessionId, request.callId),
          actionHasExternalMcpTool(resolved)
        )
      }
    },

    onAllowed: (request) => {
      if (actionReadsExternalWeb(request.action)) {
        markTurnReadExternalContent(request.sessionId, request.turnId)
      }
    },

    onEnded: (result) => {
      if (result.turnId) {
        noteSessionTurn(result.sessionId, result.turnId)
      }
      const key = keyOf(result.sessionId, result.callId)
      const remembered = rememberedToolExternal.get(key)
      rememberedToolExternal.delete(key)
      if (result.failed) {
        return
      }
      if (
        actionReadsExternalWeb(result.action) ||
        remembered === true ||
        actionHasExternalMcpTool(result.action)
      ) {
        markTurnReadExternalContent(result.sessionId, result.turnId)
        return
      }
      // For unasked MCP tool calls without an obvious name, check installed annotations for openWorldHint.
      if (remembered !== undefined) {
        return
      }
      const employee = ports.employeeOf(result.sessionId)
      const toolParts = partsOf(result.action).filter(
        (part): part is Extract<EmployeeAction, { kind: 'tool' }> =>
          part.kind === 'tool' && !part.isMaybeOther
      )
      if (!employee || toolParts.length === 0) {
        return
      }
      const capturedTurn = activeTurnOfSession(result.sessionId)
      const pending = pendingBySession.get(result.sessionId) ?? new Set<Promise<void>>()
      pendingBySession.set(result.sessionId, pending)
      const task = Promise.all(
        toolParts.map((part) => ports.installedTool(employee, part).catch(() => null))
      )
        .then((metas) => {
          if (
            activeTurnOfSession(result.sessionId) === capturedTurn &&
            metas.some((meta) => meta !== null && mcpToolReadsExternalContent(meta))
          ) {
            markTurnReadExternalContent(result.sessionId, capturedTurn)
          }
        })
        .finally(() => {
          pending.delete(task)
          if (pending.size === 0) {
            pendingBySession.delete(result.sessionId)
          }
        })
      pending.add(task)
    },

    waitPending: async (sessionId, signal) => {
      const pending = pendingBySession.get(sessionId)
      if (!pending || pending.size === 0 || signal?.aborted) {
        return
      }
      const all = Promise.all(pending).then(() => undefined)
      if (!signal) {
        await all
        return
      }
      await new Promise<void>((resolve) => {
        const done = (): void => {
          signal.removeEventListener('abort', done)
          resolve()
        }
        signal.addEventListener('abort', done, { once: true })
        void all.finally(done)
      })
    }
  }
}
