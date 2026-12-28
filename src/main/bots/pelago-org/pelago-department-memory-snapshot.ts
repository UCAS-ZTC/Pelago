// Before and after copies of a department's MEMORY.md for its audits, bounded as shared memory's are.
import { MAX_ZTC_SHARED_MEMORY_BYTES } from '../ztc-shared/ztc-shared-safe-fs'
import { scrubAuditText, serializeScrubbedAuditSnapshot } from './pelago-shared-hub-governance'

/** A text too long to keep is left out, and rolling back then says there is no copy. */
export function departmentMemorySnapshot(
  deptId: string,
  text: string
): { deptId: string; text?: string } {
  return text.length > MAX_ZTC_SHARED_MEMORY_BYTES ? { deptId } : { deptId, text }
}

/**
 * The copy for one added line. Only the line is written back (taken out), so only a secret in the line may mark the
 * copy as unsafe to restore; the text around it is scrubbed for reading.
 */
export async function serializeDepartmentMemoryAppend(
  snapshot: { deptId: string; addedLine: string | null; alreadyPresent?: boolean },
  text: string
): Promise<string> {
  const line = await serializeScrubbedAuditSnapshot({ ...snapshot, op: 'append' })
  const kept = departmentMemorySnapshot(snapshot.deptId, text).text
  return kept === undefined
    ? line
    : JSON.stringify({ ...JSON.parse(line), text: await scrubAuditText(kept) })
}
