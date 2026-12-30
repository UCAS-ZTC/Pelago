// Extracts bounded pre/post workspace file changes recorded for `exec.shell` governance audit entries.
import type { PelagoExecShellWorkspaceChanges } from '../../../../shared/ztc-bots/pelago-governance-contract'

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) {
    return null
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

export function extractShellWorkspaceChanges(
  afterJson: string | null
): PelagoExecShellWorkspaceChanges | null {
  const after = parseJsonObject(afterJson)
  const raw = after?.workspaceChanges
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const rec = raw as Record<string, unknown>
  const toPaths = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : []
  const created = toPaths(rec.created)
  const modified = toPaths(rec.modified)
  const deleted = toPaths(rec.deleted)
  const totalChanged =
    typeof rec.totalChanged === 'number' && Number.isFinite(rec.totalChanged)
      ? Math.max(0, Math.floor(rec.totalChanged))
      : created.length + modified.length + deleted.length
  return {
    created,
    modified,
    deleted,
    totalChanged,
    ...(rec.listTruncated === true ? { listTruncated: true } : {}),
    ...(rec.scanTruncated === true ? { scanTruncated: true } : {})
  }
}
