// Parts of `pelago-governance-detail-format.ts`: the short snippet, and the hints of two actions.
import type { Translate } from '@/i18n/use-translate'

type Snapshot = Record<string, unknown> | null

export function cleanSnippet(value: unknown, maxLen = 48): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const firstLine = value
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find((line) => line.length > 0)
  if (!firstLine) {
    return null
  }
  return firstLine.length > maxLen ? `${firstLine.slice(0, maxLen - 1)}…` : firstLine
}

/** The skill's name and whether it is new, replaced or removed. */
export function sharedSkillHint(
  payload: Snapshot,
  before: Snapshot,
  target: string | null,
  t: Translate
): string | null {
  const name = cleanSnippet(payload?.entry, 64) ?? cleanSnippet(before?.entry, 64) ?? target
  const op = payload?.op ?? before?.op
  const replaces =
    before?.existed === true || (typeof payload?.baseSha256 === 'string' && payload.baseSha256 !== '')
  const change =
    op === 'remove'
      ? t('ztc.org.summary.skillRemove', 'Remove')
      : op === 'add'
        ? replaces
          ? t('ztc.org.summary.skillReplace', 'Replace')
          : t('ztc.org.summary.skillAdd', 'Add')
        : null
  return name && change ? `${name} (${change})` : name
}

export function a2aInvokeHint(
  payload: Snapshot,
  after: Snapshot,
  target: string | null
): string | null {
  const peerName =
    cleanSnippet(payload?.peerName, 48) ??
    cleanSnippet(after?.peerName, 48) ??
    cleanSnippet(payload?.peerId, 48) ??
    cleanSnippet(after?.peerId, 48)
  const skill = cleanSnippet(payload?.skillId, 40) ?? cleanSnippet(after?.skillId, 40)
  const host = cleanSnippet(payload?.domain, 40) ?? cleanSnippet(after?.endpointHost, 40)
  const taskId = cleanSnippet(after?.remoteTaskId, 32)
  const failedTag = after?.isError === true ? '[Failed]' : null
  const parts = [peerName, skill, host, taskId, failedTag].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : target
}
