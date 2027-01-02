// A change of the shared skills pool as the governance records keep it: the staged version on the approval sheet,
// the change itself with its audit, the approved change, and taking it back.
import type { PelagoSharedSkillFileInfo } from '../../../shared/ztc-bots/pelago-shared-skill-contract'
import type { PelagoStagedArtifactDiff } from '../../../shared/ztc-bots/pelago-subordinate-rw-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { collectAllPelagoCredentialVaultSecrets } from '../pelago-vault/pelago-credential-vault-store'
import {
  parkSharedSkill,
  readSharedSkill,
  relinkSharedSkills,
  restoreParkedSharedSkill,
  serializedSharedSkillOp,
  writeSharedSkill,
  type LiveSharedSkill,
  type SharedSkillFile
} from '../ztc-shared/pelago-shared-skill-pool'
import { scrubAuditText, serializeScrubbedAuditSnapshot } from './pelago-shared-hub-governance'
import {
  assertNoSecretsInStagedWrite,
  buildStagedWriteArtifactDiff,
  sha256Utf8
} from './pelago-subordinate-fs-safe'

export type SharedSkillChange =
  | { op: 'add'; entry: string; files: readonly SharedSkillFile[] }
  | { op: 'remove'; entry: string }

type StagedSkillFile = PelagoStagedArtifactDiff & { path: string; written: boolean }

export type SharedSkillStagedPayload = {
  kind: 'subordinate_staged_write'
  op: SharedSkillChange['op']
  entry: string
  /** The skill as it was when the request was made; empty when there was none. */
  baseSha256: string
  diffSummary: string
  stagedArtifacts: StagedSkillFile[]
}

export type AppliedSharedSkillChange = {
  beforeJson: string
  afterJson: string
  auditTargetId: string
}

export function sharedSkillTargetId(entry: string): string {
  return `_shared/skills/${entry}`
}

/** Names the file, so that the employee knows where to look. */
export async function assertNoSecretsInSharedSkill(
  files: readonly SharedSkillFile[]
): Promise<void> {
  const secrets = await collectAllPelagoCredentialVaultSecrets().catch(() => [])
  for (const file of files) {
    await assertNoSecretsInStagedWrite(`${file.path}\n${file.content}`, file.path, secrets).catch(
      (error: unknown) => {
        throw new InvalidArgumentError(
          `${file.path}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    )
  }
}

function changeSummary(change: SharedSkillChange, live: LiveSharedSkill | null): string {
  const count = change.op === 'add' ? change.files.length : (live?.files.length ?? 0)
  const files = `${count} ${count === 1 ? 'file' : 'files'}`
  const verb = change.op === 'remove' ? 'remove' : live ? 'replace' : 'create'
  return `${sharedSkillTargetId(change.entry)}: ${verb} (${files})`
}

/** Before and after of every file, as the approval sheet and the preview show it. */
export async function buildSharedSkillStagedPayload(
  change: SharedSkillChange,
  live: LiveSharedSkill | null
): Promise<SharedSkillStagedPayload> {
  const next = new Map(
    change.op === 'add' ? change.files.map((file) => [file.path, file.content]) : []
  )
  const before = new Map((live?.files ?? []).map((file) => [file.path, file]))
  const stagedArtifacts: StagedSkillFile[] = []
  for (const path of new Set([...next.keys(), ...before.keys()])) {
    const old = before.get(path)
    // What was there may hold a secret; the new text was checked and is written as it stands.
    const oldText = old
      ? old.text === null
        ? `(not shown: a link, a binary file or a large file, ${old.bytes} bytes)`
        : await scrubAuditText(old.text)
      : ''
    stagedArtifacts.push({
      ...buildStagedWriteArtifactDiff({
        artifactKind: 'shared_skill',
        targetLabel: path ? `${sharedSkillTargetId(change.entry)}/${path}` : sharedSkillTargetId(change.entry),
        beforeContent: oldText,
        afterContent: next.get(path) ?? '',
        existedBefore: old !== undefined
      }),
      path,
      written: next.has(path)
    })
  }
  return {
    kind: 'subordinate_staged_write',
    op: change.op,
    entry: change.entry,
    baseSha256: live?.sha256 ?? '',
    diffSummary: changeSummary(change, live),
    stagedArtifacts
  }
}

const fileInfo = (live: LiveSharedSkill | null): PelagoSharedSkillFileInfo[] =>
  (live?.files ?? []).map(({ path, bytes }) => ({ path, bytes }))

/** Makes the change and returns what its audit keeps. Call it inside `serializedSharedSkillOp`. */
export async function applySharedSkillChange(
  runtime: OrcaRuntimeService,
  change: SharedSkillChange,
  live: LiveSharedSkill | null,
  botsRoot?: string
): Promise<AppliedSharedSkillChange> {
  const { op } = change
  const entry = live?.entry ?? change.entry
  const kept = live ? await parkSharedSkill(live.entry, botsRoot) : null
  if (change.op === 'add') {
    try {
      await writeSharedSkill(entry, change.files, botsRoot)
    } catch (error) {
      if (kept) {
        await restoreParkedSharedSkill(kept, entry, botsRoot).catch(() => undefined)
      }
      throw error
    }
  }
  await relinkSharedSkills(runtime.bots.list(), botsRoot)
  runtime.notifyBotsChanged?.({ kinds: ['settings'] })
  const after = op === 'add' ? await readSharedSkill(entry, botsRoot) : null
  return {
    beforeJson: await serializeScrubbedAuditSnapshot({
      op,
      entry,
      existed: live !== null,
      ...(kept ? { kept } : {}),
      files: fileInfo(live)
    }),
    afterJson: await serializeScrubbedAuditSnapshot({
      op,
      entry,
      ...(live ? { replaced: op === 'add' } : {}),
      sha256: after?.sha256 ?? null,
      files: fileInfo(after)
    }),
    auditTargetId: sharedSkillTargetId(entry)
  }
}

function stagedFiles(payload: Record<string, unknown>): SharedSkillFile[] {
  const artifacts = Array.isArray(payload.stagedArtifacts) ? payload.stagedArtifacts : []
  return artifacts.flatMap((raw: unknown) => {
    const item = (raw ?? {}) as Partial<StagedSkillFile>
    return item.written === true &&
      typeof item.path === 'string' &&
      typeof item.afterContent === 'string' &&
      item.afterSha256 === sha256Utf8(item.afterContent)
      ? [{ path: item.path, content: item.afterContent }]
      : []
  })
}

/** Carries out an approved change, unless the skill changed after the request was made. */
export async function applyApprovedSharedSkillProposal(
  runtime: OrcaRuntimeService,
  payload: Record<string, unknown>,
  botsRoot?: string
): Promise<AppliedSharedSkillChange> {
  const entry = typeof payload.entry === 'string' ? payload.entry : ''
  const files = stagedFiles(payload)
  if (!entry || (payload.op !== 'add' && payload.op !== 'remove')) {
    throw new InvalidArgumentError('Invalid shared skill request.')
  }
  if (payload.op === 'add' && !files.some((file) => file.path === 'SKILL.md')) {
    throw new InvalidArgumentError('The shared skill request has no SKILL.md.')
  }
  await assertNoSecretsInSharedSkill(files)
  return serializedSharedSkillOp(async () => {
    const live = await readSharedSkill(entry, botsRoot)
    if ((live?.sha256 ?? '') !== payload.baseSha256) {
      throw new InvalidArgumentError(
        `The shared skill "${entry}" changed after this request was made. Reject the request and have the employee send it again.`
      )
    }
    return applySharedSkillChange(
      runtime,
      payload.op === 'add' ? { op: 'add', entry, files } : { op: 'remove', entry },
      live,
      botsRoot
    )
  })
}

/** Takes an audited change back. What is in the pool now is kept beside it, never deleted. */
export async function rollbackSharedSkillAudit(
  runtime: OrcaRuntimeService,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  botsRoot?: string
): Promise<void> {
  const entry = typeof before.entry === 'string' ? before.entry : ''
  const kept = typeof before.kept === 'string' ? before.kept : null
  if (!entry || (before.existed === true && !kept)) {
    throw new InvalidArgumentError('No previous shared skill snapshot available to roll back.')
  }
  await serializedSharedSkillOp(async () => {
    const live = await readSharedSkill(entry, botsRoot)
    if (live && live.sha256 !== after.sha256) {
      throw new InvalidArgumentError(
        `The shared skill "${entry}" was changed again after this. Undo the later change first.`
      )
    }
    const parkedNow = live ? await parkSharedSkill(live.entry, botsRoot) : null
    if (kept) {
      try {
        await restoreParkedSharedSkill(kept, entry, botsRoot)
      } catch (error) {
        if (parkedNow) {
          await restoreParkedSharedSkill(parkedNow, entry, botsRoot).catch(() => undefined)
        }
        throw error
      }
    }
    await relinkSharedSkills(runtime.bots.list(), botsRoot)
    runtime.notifyBotsChanged?.({ kinds: ['settings'] })
  })
}
