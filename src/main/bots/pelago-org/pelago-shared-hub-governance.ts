// Staged diff/CAS execution for shared_soul.set & shared_defaults.set and secret-scrubbed audit snapshots.
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoStagedArtifactDiff } from '../../../shared/ztc-bots/pelago-subordinate-rw-contract'
import type { ZtcSharedBotDefaults } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { collectAllPelagoCredentialVaultSecrets } from '../pelago-vault/pelago-credential-vault-store'
import { readZtcSharedSnapshot, writeZtcSharedSoul } from '../ztc-shared/ztc-shared-bot-store'
import {
  mergeZtcSharedDefaultsPatch,
  normalizeZtcSharedDefaults,
  type readZtcSharedDefaults
} from '../ztc-shared/ztc-shared-defaults-and-skills'
import {
  readTidySharedDefaults,
  saveSharedDefaultsPatch
} from '../ztc-shared/ztc-company-skill-audience-saving'
import {
  assertNoSecretsInStagedWrite,
  blankControlChars,
  buildStagedWriteArtifactDiff,
  sha256Utf8,
  verifyStagedArtifactCas
} from './pelago-subordinate-fs-safe'

const RESTRICTED_READABLE_AUDIT_ACTIONS: ReadonlySet<PelagoGovernanceAuditRecord['action']> =
  new Set([
    'bot.org.assign',
    'department.upsert',
    'department.assign',
    'department.delete',
    'group_meta.set',
    'shared_soul.set',
    'shared_defaults.set',
    'shared_memory.edit',
    'shared_memory.undo'
  ])

/** Set on a snapshot that lost a secret to scrubbing: what is left is not what was there. */
const SECRETS_REMOVED_KEY = 'secretsRemoved'

function scrubAuditSnapshot(value: unknown, vaultSecrets: readonly string[]): unknown {
  let removed = false
  const scrubbed = scrubAuditValue(value, vaultSecrets, () => {
    removed = true
  })
  return removed && scrubbed && typeof scrubbed === 'object' && !Array.isArray(scrubbed)
    ? { ...scrubbed, [SECRETS_REMOVED_KEY]: true }
    : scrubbed
}

/** Whether restoring this audit would write the text scrubbing left behind instead of the original. */
export function auditSnapshotLostSecrets(
  action: PelagoGovernanceAuditRecord['action'],
  before: Record<string, unknown>,
  after: Record<string, unknown>
): boolean {
  // A deleted department is only recreated: nothing live is overwritten, and without it all is lost.
  if (action === 'department.delete') {
    return false
  }
  // Shared and department memory find what to take out in the after copy too; a topic only writes the before copy,
  // and one added department line is named in it.
  const readsAfter =
    (action.startsWith('shared_memory.') && typeof before.name !== 'string') ||
    (action === 'department.memory.set' && before.op !== 'append')
  return (
    before[SECRETS_REMOVED_KEY] === true || (readsAfter && after[SECRETS_REMOVED_KEY] === true)
  )
}

function scrubAuditValue(
  value: unknown,
  vaultSecrets: readonly string[],
  onRemoved: () => void
): unknown {
  if (typeof value === 'string') {
    const scrubbed = scrubDirectToolText(value, vaultSecrets)
    if (scrubbed !== blankControlChars(value)) {
      onRemoved()
    }
    return scrubbed
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubAuditValue(item, vaultSecrets, onRemoved))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = scrubAuditValue(entry, vaultSecrets, onRemoved)
    }
    return out
  }
  return value
}

async function loadVaultSecretsSafe(vaultSecrets?: readonly string[]): Promise<readonly string[]> {
  if (vaultSecrets) {
    return vaultSecrets
  }
  if (typeof collectAllPelagoCredentialVaultSecrets !== 'function') {
    return []
  }
  return collectAllPelagoCredentialVaultSecrets().catch(() => [])
}

/** Scrubs secrets from an audit snapshot object, marks it when it lost one, and serializes it. */
export async function serializeScrubbedAuditSnapshot(
  value: unknown,
  vaultSecrets?: readonly string[]
): Promise<string> {
  const secrets = await loadVaultSecretsSafe(vaultSecrets)
  return JSON.stringify(scrubAuditSnapshot(value, secrets))
}

/** The same for a snapshot already in JSON. */
export async function scrubAuditJson(raw: string | null): Promise<string | null> {
  return raw ? scrubSerializedJson(raw, await loadVaultSecretsSafe()) : null
}

/** An audit's or a request's own words (its reason or summary) without secrets. */
export async function scrubAuditText(text: string): Promise<string> {
  return scrubDirectToolText(text, await loadVaultSecretsSafe())
}

function scrubSerializedJson(
  raw: string | null,
  vaultSecrets: readonly string[],
  stripKeys?: readonly string[]
): string | null {
  if (!raw) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (stripKeys && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const copy = { ...(parsed as Record<string, unknown>) }
      for (const key of stripKeys) {
        delete copy[key]
      }
      return JSON.stringify(scrubAuditSnapshot(copy, vaultSecrets))
    }
    return JSON.stringify(scrubAuditSnapshot(parsed, vaultSecrets))
  } catch {
    return scrubDirectToolText(raw, vaultSecrets)
  }
}

/**
 * Sanitizes recent audits returned by `bots.org.state` for bot/CLI callers:
 * preserves scrubbed org-structure & shared-hub snapshots (never private memory/vault ACL/exec/SOUL diffs), and
 * department memory only for departments whose MEMORY.md the caller may read anyway.
 */
export async function sanitizeOrgStateAuditsForRestrictedCaller(
  audits: readonly PelagoGovernanceAuditRecord[],
  vaultSecrets?: readonly string[],
  readableDepartmentIds: ReadonlySet<string> = new Set()
): Promise<PelagoGovernanceAuditRecord[]> {
  const readable = (entry: PelagoGovernanceAuditRecord): boolean =>
    entry.action === 'department.memory.set'
      ? readableDepartmentIds.has(entry.targetId)
      : RESTRICTED_READABLE_AUDIT_ACTIONS.has(entry.action)
  const needsScrub = audits.some(
    (entry) => readable(entry) && (entry.beforeJson !== null || entry.afterJson !== null)
  )
  const secrets = needsScrub ? await loadVaultSecretsSafe(vaultSecrets) : []
  return audits.map((entry) => {
    if (!readable(entry)) {
      return { ...entry, beforeJson: null, afterJson: null }
    }
    const stripBeforeKeys =
      entry.action === 'department.delete' ? ['departmentMemory', 'vaultAclSnapshots'] : undefined
    return {
      ...entry,
      beforeJson: scrubSerializedJson(entry.beforeJson, secrets, stripBeforeKeys),
      afterJson: scrubSerializedJson(entry.afterJson, secrets)
    }
  })
}

export function formatSharedDefaultsCanonicalJson(
  defaults: Parameters<typeof normalizeZtcSharedDefaults>[0]
): string {
  return `${JSON.stringify(normalizeZtcSharedDefaults(defaults), null, 2)}\n`
}

export function buildSharedSoulStagedPayload(
  beforeSoul: string,
  afterText: string
): {
  diff: PelagoStagedArtifactDiff
  payload: PelagoStagedArtifactDiff & { kind: 'subordinate_staged_write'; text: string }
} {
  const diff = buildStagedWriteArtifactDiff({
    artifactKind: 'soul',
    targetLabel: '_shared/SOUL.md',
    beforeContent: beforeSoul,
    afterContent: afterText,
    existedBefore: beforeSoul.length > 0
  })
  return {
    diff,
    payload: {
      kind: 'subordinate_staged_write',
      ...diff,
      text: afterText
    }
  }
}

export function buildSharedDefaultsStagedPayload(
  before: Awaited<ReturnType<typeof readZtcSharedDefaults>>,
  patch: Parameters<typeof mergeZtcSharedDefaultsPatch>[1]
): {
  diff: PelagoStagedArtifactDiff
  merged: ReturnType<typeof mergeZtcSharedDefaultsPatch>
  payload: PelagoStagedArtifactDiff & {
    kind: 'subordinate_staged_write'
    defaults: Parameters<typeof mergeZtcSharedDefaultsPatch>[1]
  }
} {
  const merged = mergeZtcSharedDefaultsPatch(before, patch)
  const diff = buildStagedWriteArtifactDiff({
    artifactKind: 'description',
    targetLabel: '_shared/defaults.json',
    beforeContent: formatSharedDefaultsCanonicalJson(before),
    afterContent: formatSharedDefaultsCanonicalJson(merged),
    existedBefore: true
  })
  return {
    diff,
    merged,
    payload: {
      kind: 'subordinate_staged_write',
      ...diff,
      defaults: patch
    }
  }
}

/** Applies an approved `shared_soul.set` proposal with CAS + DLP checks and scrubbed snapshots. */
export async function applyApprovedSharedSoulProposal(
  runtime: OrcaRuntimeService,
  payload: Record<string, unknown>
): Promise<{ beforeJson: string; afterJson: string; auditTargetId: string }> {
  const before = await readZtcSharedSnapshot()
  const text = typeof payload.text === 'string' ? payload.text : ''
  if (typeof payload.baseSha256 === 'string') {
    verifyStagedArtifactCas(before.soul, payload.baseSha256, '_shared/SOUL.md')
  }
  await assertNoSecretsInStagedWrite(text, '_shared/SOUL.md')
  const writeRes = await writeZtcSharedSoul(text, before.soulSignature)
  if (!writeRes.ok) {
    throw new InvalidArgumentError(
      'CAS conflict activating staged write for _shared/SOUL.md: live content changed concurrently.'
    )
  }
  runtime.notifyBotsChanged?.({ kinds: ['settings'] })
  return {
    beforeJson: await serializeScrubbedAuditSnapshot({
      text: before.soul,
      baseSha256: sha256Utf8(before.soul)
    }),
    afterJson: await serializeScrubbedAuditSnapshot({
      text,
      afterSha256: sha256Utf8(text)
    }),
    auditTargetId: '_shared/SOUL.md'
  }
}

/** Applies an approved `shared_defaults.set` proposal with CAS + DLP checks and scrubbed snapshots. */
export async function applyApprovedSharedDefaultsProposal(
  runtime: OrcaRuntimeService,
  payload: Record<string, unknown>
): Promise<{ beforeJson: string; afterJson: string; auditTargetId: string }> {
  const before = await readTidySharedDefaults()
  if (typeof payload.baseSha256 === 'string') {
    verifyStagedArtifactCas(
      formatSharedDefaultsCanonicalJson(before),
      payload.baseSha256,
      '_shared/defaults.json'
    )
  }
  const nextPatch = (payload.defaults ?? {}) as Partial<ZtcSharedBotDefaults>
  const merged = mergeZtcSharedDefaultsPatch(before, nextPatch)
  await assertNoSecretsInStagedWrite(
    formatSharedDefaultsCanonicalJson(merged),
    '_shared/defaults.json'
  )
  const saved = await saveSharedDefaultsPatch(before, nextPatch)
  runtime.pelagoDesktopBriefing?.syncFromDefaults()
  runtime.notifyBotsChanged?.({ kinds: ['settings'] })
  return {
    beforeJson: await serializeScrubbedAuditSnapshot({ defaults: before }),
    afterJson: await serializeScrubbedAuditSnapshot({ defaults: saved }),
    auditTargetId: '_shared/defaults.json'
  }
}
