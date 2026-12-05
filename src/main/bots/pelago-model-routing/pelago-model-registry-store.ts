// Durable, fail-closed host-scoped storage for `~/.orca/bots/_shared/model-catalog-overrides.json` and `model-policy.json`.
// All mutating RPC callers MUST enforce `ownerOnly` so bots can never reclassify expensive models as `economy`.
import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import { removeFileWithWindowsRetry } from '../../../shared/file-write/windows-retry-file-operations'
import {
  PELAGO_MAX_OVERRIDES,
  PelagoModelClassificationOverrideSchema,
  PelagoModelOverridesFileSchema,
  PelagoModelPolicySchema,
  sanitizeModelNote,
  type PelagoModelClassificationOverride,
  type PelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  durableWriteTempPath,
  removeStaleDurableWriteTempFiles,
  writeFileDurable
} from '../../filesystem/durable-file-write'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { botsRootFolder } from '../bot-home'
import { ztcSharedBotsFolder } from '../ztc-shared/ztc-shared-bot-store'

export const MODEL_OVERRIDES_FILENAME = 'model-catalog-overrides.json'
export const MODEL_POLICY_FILENAME = 'model-policy.json'
const MAX_STORE_FILE_BYTES = 2 * 1024 * 1024

/** Fail-closed fallback returned if `model-policy.json` exists on disk but cannot be parsed. */
export const CORRUPT_POLICY_FAIL_CLOSED: PelagoModelPolicy = {
  routingMode: 'fixed',
  maxTier: 'economy',
  externalMaxTier: 'economy'
}

const fileQueues = new Map<string, Promise<void>>()
const cleanedDirs = new Set<string>()

function overridesPath(botsRoot: string = botsRootFolder()): string {
  return join(ztcSharedBotsFolder(botsRoot), MODEL_OVERRIDES_FILENAME)
}

function companyPolicyPath(botsRoot: string = botsRootFolder()): string {
  return join(ztcSharedBotsFolder(botsRoot), MODEL_POLICY_FILENAME)
}

function isEnoent(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
}

async function readBoundedText(path: string): Promise<string | null> {
  try {
    const info = await stat(path)
    if (info.size > MAX_STORE_FILE_BYTES) {
      throw new Error(`File exceeds max size (${MAX_STORE_FILE_BYTES} bytes): ${path}`)
    }
    return await readFile(path, 'utf8')
  } catch (error) {
    if (isEnoent(error)) {
      return null
    }
    throw error
  }
}

async function durableWriteJson(target: string, data: unknown): Promise<void> {
  const dir = dirname(target)
  await mkdir(dir, { recursive: true })
  if (!cleanedDirs.has(dir)) {
    cleanedDirs.add(dir)
    await removeStaleDurableWriteTempFiles(dir, { retiredOwner: 'pelago-model-store' }).catch(
      () => undefined
    )
  }
  const tmpPath = durableWriteTempPath(target, 'pelago-model-store')
  await writeFileDurable(tmpPath, target, `${JSON.stringify(data, null, 2)}\n`, 0o600)
}

async function removeFileWithRetry(target: string): Promise<void> {
  try {
    removeFileWithWindowsRetry(target)
  } catch (error) {
    if (!isEnoent(error)) {
      throw error
    }
  }
}

function normalizePatternKey(pattern: string): string {
  return pattern.trim().toLowerCase()
}

function isEffectivelyEmptyOverride(entry: PelagoModelClassificationOverride): boolean {
  return (
    entry.tier === undefined &&
    entry.specialties === undefined &&
    entry.billingKind === undefined &&
    entry.quotaWeight === undefined &&
    entry.pricingOverride === undefined &&
    (entry.note === undefined || entry.note === null || entry.note.trim().length === 0)
  )
}

async function readOverridesStrict(path: string): Promise<PelagoModelClassificationOverride[]> {
  const raw = await readBoundedText(path)
  if (raw === null) {
    return []
  }
  const parsed: unknown = JSON.parse(raw)
  const checked = PelagoModelOverridesFileSchema.safeParse(parsed)
  if (!checked.success) {
    throw new InvalidArgumentError(
      `Corrupt ${MODEL_OVERRIDES_FILENAME}: ${checked.error.issues[0]?.message ?? 'invalid schema'}. Fix or reset overrides explicitly.`
    )
  }
  return checked.data.overrides
}

export async function readModelCatalogOverrides(
  botsRoot: string = botsRootFolder()
): Promise<PelagoModelClassificationOverride[]> {
  const target = overridesPath(botsRoot)
  return runKeyedSerializedOperation(fileQueues, target, async () => {
    try {
      return await readOverridesStrict(target)
    } catch (error) {
      console.warn('[pelago-models] Failed to read model overrides file:', error)
      throw error
    }
  })
}

export async function upsertModelCatalogOverride(
  patch: Omit<PelagoModelClassificationOverride, 'updatedAt'>,
  botsRoot: string = botsRootFolder()
): Promise<PelagoModelClassificationOverride[]> {
  const target = overridesPath(botsRoot)
  return runKeyedSerializedOperation(fileQueues, target, async () => {
    const current = await readOverridesStrict(target)
    const key = normalizePatternKey(patch.pattern)
    const existing = current.find((entry) => normalizePatternKey(entry.pattern) === key)
    const sanitizedNote =
      patch.note === null
        ? undefined
        : patch.note !== undefined
          ? sanitizeModelNote(patch.note)
          : (existing?.note ?? undefined)
    const merged: PelagoModelClassificationOverride = {
      pattern: patch.pattern.trim(),
      matchKind: patch.matchKind,
      ...(patch.tier !== undefined
        ? { tier: patch.tier }
        : existing?.tier !== undefined
          ? { tier: existing.tier }
          : {}),
      ...(patch.specialties !== undefined
        ? { specialties: [...new Set(patch.specialties)] }
        : existing?.specialties !== undefined
          ? { specialties: existing.specialties }
          : {}),
      ...(patch.billingKind !== undefined
        ? { billingKind: patch.billingKind }
        : existing?.billingKind !== undefined
          ? { billingKind: existing.billingKind }
          : {}),
      ...(patch.quotaWeight !== undefined
        ? { quotaWeight: patch.quotaWeight }
        : existing?.quotaWeight !== undefined
          ? { quotaWeight: existing.quotaWeight }
          : {}),
      ...(patch.pricingOverride === null
        ? {}
        : patch.pricingOverride !== undefined
          ? { pricingOverride: patch.pricingOverride }
          : existing?.pricingOverride
            ? { pricingOverride: existing.pricingOverride }
            : {}),
      ...(sanitizedNote !== undefined ? { note: sanitizedNote } : {}),
      updatedAt: Date.now()
    }
    const validated = PelagoModelClassificationOverrideSchema.safeParse(merged)
    if (!validated.success) {
      throw new InvalidArgumentError(validated.error.issues[0]?.message ?? 'Invalid model override')
    }
    const others = current.filter((entry) => normalizePatternKey(entry.pattern) !== key)
    const next = isEffectivelyEmptyOverride(validated.data) ? others : [...others, validated.data]
    if (next.length > PELAGO_MAX_OVERRIDES) {
      throw new InvalidArgumentError(
        `At most ${PELAGO_MAX_OVERRIDES} model classification overrides are supported.`
      )
    }
    await durableWriteJson(target, { version: 1, overrides: next })
    return next
  })
}

export async function deleteModelCatalogOverride(
  pattern: string,
  botsRoot: string = botsRootFolder()
): Promise<PelagoModelClassificationOverride[]> {
  const target = overridesPath(botsRoot)
  return runKeyedSerializedOperation(fileQueues, target, async () => {
    const current = await readOverridesStrict(target)
    const key = normalizePatternKey(pattern)
    const next = current.filter((entry) => normalizePatternKey(entry.pattern) !== key)
    if (next.length !== current.length) {
      await durableWriteJson(target, { version: 1, overrides: next })
    }
    return next
  })
}

export async function resetModelCatalogOverrides(
  botsRoot: string = botsRootFolder()
): Promise<void> {
  const target = overridesPath(botsRoot)
  await runKeyedSerializedOperation(fileQueues, target, async () => {
    await removeFileWithRetry(target)
  })
}

export async function importModelCatalogOverrides(
  input: {
    mode?: 'merge' | 'replace'
    overrides: readonly PelagoModelClassificationOverride[]
    policy?: PelagoModelPolicy
  },
  botsRoot: string = botsRootFolder()
): Promise<{ overrides: PelagoModelClassificationOverride[]; policy: PelagoModelPolicy | null }> {
  const target = overridesPath(botsRoot)
  const mode = input.mode ?? 'merge'
  const sanitized = input.overrides.map((entry) => {
    const cleanNote = entry.note ? sanitizeModelNote(entry.note) : undefined
    const candidate: PelagoModelClassificationOverride = {
      ...entry,
      pattern: entry.pattern.trim(),
      ...(entry.specialties ? { specialties: [...new Set(entry.specialties)] } : {}),
      ...(cleanNote ? { note: cleanNote } : { note: undefined }),
      updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : Date.now()
    }
    if (candidate.note === undefined) {
      delete candidate.note
    }
    return PelagoModelClassificationOverrideSchema.parse(candidate)
  })
  const overrides = await runKeyedSerializedOperation(fileQueues, target, async () => {
    const byKey = new Map<string, PelagoModelClassificationOverride>()
    if (mode === 'merge') {
      for (const existing of await readOverridesStrict(target)) {
        byKey.set(normalizePatternKey(existing.pattern), existing)
      }
    }
    for (const entry of sanitized) {
      byKey.set(normalizePatternKey(entry.pattern), entry)
    }
    const next = [...byKey.values()]
    if (next.length > PELAGO_MAX_OVERRIDES) {
      throw new InvalidArgumentError(
        `Import exceeds max ${PELAGO_MAX_OVERRIDES} model classification overrides.`
      )
    }
    await durableWriteJson(target, { version: 1, overrides: next })
    return next
  })
  let policy: PelagoModelPolicy | null
  if (input.policy !== undefined) {
    if (mode === 'merge') {
      const existing = (await readCompanyModelPolicy(botsRoot)) ?? {}
      const mergedPolicy: PelagoModelPolicy = {
        ...existing,
        ...input.policy,
        ...(existing.tierChains || input.policy.tierChains
          ? { tierChains: { ...existing.tierChains, ...input.policy.tierChains } }
          : {}),
        ...(existing.specialtyChains || input.policy.specialtyChains
          ? { specialtyChains: { ...existing.specialtyChains, ...input.policy.specialtyChains } }
          : {}),
        ...(existing.taskRules || input.policy.taskRules
          ? { taskRules: { ...existing.taskRules, ...input.policy.taskRules } }
          : {})
      }
      policy = await writeCompanyModelPolicy(mergedPolicy, botsRoot)
    } else {
      policy = await writeCompanyModelPolicy(input.policy, botsRoot)
    }
  } else {
    policy = await readCompanyModelPolicy(botsRoot)
  }
  return { overrides, policy }
}

export async function readCompanyModelPolicy(
  botsRoot: string = botsRootFolder()
): Promise<PelagoModelPolicy | null> {
  const target = companyPolicyPath(botsRoot)
  return runKeyedSerializedOperation(fileQueues, target, async () => {
    try {
      const raw = await readBoundedText(target)
      if (raw === null) {
        return null
      }
      const checked = PelagoModelPolicySchema.safeParse(JSON.parse(raw))
      if (!checked.success) {
        console.warn('[pelago-models] Corrupt model-policy.json; failing closed to economy/fixed.')
        return { ...CORRUPT_POLICY_FAIL_CLOSED }
      }
      return checked.data
    } catch (error) {
      console.warn('[pelago-models] Could not read model-policy.json; failing closed:', error)
      return { ...CORRUPT_POLICY_FAIL_CLOSED }
    }
  })
}

export async function writeCompanyModelPolicy(
  policy: PelagoModelPolicy | null,
  botsRoot: string = botsRootFolder()
): Promise<PelagoModelPolicy | null> {
  const target = companyPolicyPath(botsRoot)
  return runKeyedSerializedOperation(fileQueues, target, async () => {
    if (policy === null) {
      await removeFileWithRetry(target)
      return null
    }
    const parsed = PelagoModelPolicySchema.parse(policy)
    await durableWriteJson(target, parsed)
    return parsed
  })
}
