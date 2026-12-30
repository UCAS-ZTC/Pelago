// Collects workspace files written during a scheduled/event automation run from file audits.
import { basename } from 'node:path'
import type { AutomationRunDeliverable } from '../../../shared/automations/history/automation-run-outcome'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

/** Collects files written by the employee during this run session and merges reported deliverables. */
export async function collectAutomationRunDeliverables(
  runtime: Pick<OrcaRuntimeService, 'pelagoOrg'>,
  input: {
    botId: string
    sessionId: string
    sinceMs: number
    reported?: readonly AutomationRunDeliverable[]
  }
): Promise<AutomationRunDeliverable[]> {
  const out: AutomationRunDeliverable[] = []
  const seen = new Set<string>()
  const push = (name: string, path: string) => {
    const cleanPath = path.trim()
    if (!cleanPath || seen.has(cleanPath) || out.length >= 20) {
      return
    }
    seen.add(cleanPath)
    out.push({ name: name.trim() || basename(cleanPath) || cleanPath, path: cleanPath })
  }
  for (const item of input.reported ?? []) {
    push(item.name, item.path)
  }
  try {
    const audits = await runtime.pelagoOrg.listFileAuditsBy(input.botId, 40)
    for (const audit of audits) {
      if (audit.createdAt < input.sinceMs - 1_000 || !audit.afterJson) {
        continue
      }
      try {
        const after = JSON.parse(audit.afterJson) as Record<string, unknown>
        if (
          after.kind !== 'exec_file_after' ||
          after.op === 'delete' ||
          after.sessionId !== input.sessionId
        ) {
          continue
        }
        const path = typeof after.path === 'string' ? after.path : ''
        const display = typeof after.displayPath === 'string' ? after.displayPath : path
        if (path) {
          push(basename(display) || basename(path), path)
        }
      } catch {
        // Ignore unparseable audit payload.
      }
    }
  } catch {
    // Non-fatal: deliverable collection must never block run completion.
  }
  return out
}
