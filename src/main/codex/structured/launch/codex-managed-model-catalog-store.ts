// `codex debug models` verification, bounded cache, and pre-warming for managed model catalogs.
import { isAbsolute } from 'node:path'
import { runProcess } from '@orca/process-host'
import { BoundedMap } from '../../../../shared/collections/bounded-map'
import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import {
  buildCodexManagedModelCatalog,
  resolveCodexManagedModelCatalogInput,
  serializeCodexManagedModelCatalog,
  type CodexManagedModelStore
} from './codex-managed-model-catalog'
import {
  CODEX_MANAGED_CATALOG_SUBDIR,
  maybeScheduleCodexCatalogPrune,
  pruneUnusedCodexManagedCatalogs,
  resetCodexManagedCatalogFilesStateForTests,
  writeCodexManagedCatalogFile
} from './codex-managed-model-catalog-files'

export {
  CODEX_MANAGED_CATALOG_SUBDIR,
  pruneUnusedCodexManagedCatalogs,
  writeCodexManagedCatalogFile
}

const DEFAULT_VERIFY_TIMEOUT_MS = 3_000
const MAX_VERIFY_OUTPUT_BYTES = 256 * 1024
const VERIFY_CACHE_LIMIT = 128
/** A slow start of the computer is no verdict on the file: a failed check is made again after this time. */
const FAILED_CHECK_HOLDS_MS = 5 * 60_000

export type CodexCatalogVerifyInput = {
  command: string
  prefixArgs: readonly string[]
  cwd: string
  env?: NodeJS.ProcessEnv
  catalogPath: string
  modelId: string
  timeoutMs: number
}

export type CodexCatalogVerifier = (
  input: CodexCatalogVerifyInput
) => Promise<{ ok: boolean; reason?: string }>

export type PrepareVerifiedCodexCatalogInput = {
  stateDirectory: string
  command: string
  prefixArgs?: readonly string[]
  codexVersion?: string | null
  cwd: string
  env?: NodeJS.ProcessEnv
  providerId?: string
  modelId: string
  store?: CodexManagedModelStore
  verify?: CodexCatalogVerifier
  timeoutMs?: number
  logger?: Pick<StructuredAgentSessionLogger, 'warn'>
}

const verificationCache = new BoundedMap<string, { ok: boolean; at: number }>({
  maxEntries: VERIFY_CACHE_LIMIT
})
const inflightVerifications = new Map<string, Promise<boolean>>()

export function resetCodexManagedCatalogCacheForTests(): void {
  verificationCache.clear()
  inflightVerifications.clear()
  resetCodexManagedCatalogFilesStateForTests()
}

function catalogCacheKey(input: {
  command: string
  prefixArgs: readonly string[]
  codexVersion?: string | null
  contentHash: string
}): string {
  return JSON.stringify([input.command, input.prefixArgs, input.codexVersion ?? '', input.contentHash])
}

/** Verifies that `codex debug models -c model_catalog_json=...` parses and loads this exact model. */
export async function verifyCodexManagedCatalogWithCli(
  input: CodexCatalogVerifyInput
): Promise<{ ok: boolean; reason?: string }> {
  let result
  try {
    result = await runProcess({
      program: input.command,
      args: [
        ...input.prefixArgs,
        'debug',
        'models',
        '-c',
        `model_catalog_json=${JSON.stringify(input.catalogPath)}`
      ],
      cwd: input.cwd,
      env: input.env,
      terminationBarrier: true,
      timeoutMs: Math.max(1, input.timeoutMs),
      maxOutputBytes: MAX_VERIFY_OUTPUT_BYTES,
      killOnOutputLimit: true
    })
  } catch (error) {
    return { ok: false, reason: `failed to run debug models (${String(error)})` }
  }
  if (result.timedOut) {
    return { ok: false, reason: `debug models timed out after ${input.timeoutMs}ms` }
  }
  if (result.outputTruncated) {
    return { ok: false, reason: 'debug models output exceeded size limit' }
  }
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim().replace(/\s+/g, ' ').slice(0, 200)
    return {
      ok: false,
      reason: `debug models exited ${result.code ?? result.signal}${detail ? `: ${detail}` : ''}`
    }
  }
  try {
    const parsed: unknown = JSON.parse(result.stdout)
    const models =
      typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { models?: unknown }).models)
        ? (parsed as { models: unknown[] }).models
        : null
    const loaded =
      models !== null &&
      models.length === 1 &&
      typeof models[0] === 'object' &&
      models[0] !== null &&
      (models[0] as { slug?: unknown }).slug === input.modelId
    return loaded
      ? { ok: true }
      : { ok: false, reason: 'debug models output did not contain the expected single model' }
  } catch {
    return { ok: false, reason: 'debug models returned non-JSON output' }
  }
}

function logFallback(
  logger: Pick<StructuredAgentSessionLogger, 'warn'> | undefined,
  reason: string,
  meta: Record<string, unknown>
): void {
  if (logger) {
    logger.warn(`Codex managed model catalog disabled; using fallback (${reason})`, {
      scope: 'codex-managed-model-catalog',
      ...meta
    })
    return
  }
  console.warn(`[codex-managed-model-catalog] ${reason}`)
}

/**
 * Resolves, writes, and verifies a managed Codex model catalog file.
 * Returns the verified absolute path, or `null` when any step fails so the chat falls back cleanly.
 */
export async function prepareVerifiedCodexManagedCatalog(
  input: PrepareVerifiedCodexCatalogInput
): Promise<string | null> {
  const modelId = input.modelId.trim()
  if (!modelId || !input.command.trim() || !isAbsolute(input.stateDirectory)) {
    return null
  }
  const prefixArgs = input.prefixArgs ?? []
  let json: string
  let contentHash: string
  try {
    const modelInput = await resolveCodexManagedModelCatalogInput({
      providerId: input.providerId,
      modelId,
      store: input.store
    })
    const serialized = serializeCodexManagedModelCatalog(buildCodexManagedModelCatalog(modelInput))
    json = serialized.json
    contentHash = serialized.contentHash
  } catch (error) {
    logFallback(input.logger, `catalog build failed: ${String(error)}`, { modelId })
    return null
  }

  let catalogPath: string
  try {
    catalogPath = await writeCodexManagedCatalogFile(input.stateDirectory, contentHash, json)
  } catch (error) {
    logFallback(input.logger, `catalog write failed: ${String(error)}`, { modelId })
    return null
  }
  maybeScheduleCodexCatalogPrune(input.stateDirectory)

  const key = catalogCacheKey({
    command: input.command,
    prefixArgs,
    codexVersion: input.codexVersion,
    contentHash
  })
  const cached = verificationCache.get(key)
  if (cached && (cached.ok || Date.now() - cached.at < FAILED_CHECK_HOLDS_MS)) {
    return cached.ok ? catalogPath : null
  }

  const verifyImpl = input.verify ?? verifyCodexManagedCatalogWithCli
  const existingRun = inflightVerifications.get(key)
  const check =
    existingRun ??
    verifyImpl({
      command: input.command,
      prefixArgs,
      cwd: input.cwd,
      env: input.env,
      catalogPath,
      modelId,
      timeoutMs: input.timeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS
    })
      .then((verdict) => {
        verificationCache.set(key, { ok: verdict.ok, at: Date.now() })
        if (!verdict.ok) {
          logFallback(input.logger, verdict.reason ?? 'verification failed', {
            modelId,
            command: input.command,
            codexVersion: input.codexVersion ?? null
          })
        }
        return verdict.ok
      })
      .catch((error: unknown) => {
        verificationCache.set(key, { ok: false, at: Date.now() })
        logFallback(input.logger, `verification threw: ${String(error)}`, {
          modelId,
          command: input.command
        })
        return false
      })
      .finally(() => {
        if (inflightVerifications.get(key) === check) {
          inflightVerifications.delete(key)
        }
      })

  if (!existingRun) {
    inflightVerifications.set(key, check)
  }
  return (await check) ? catalogPath : null
}

/** Fire-and-forget pre-warm so the first message does not pay cold verification latency. */
export function prewarmCodexManagedCatalog(input: PrepareVerifiedCodexCatalogInput): Promise<void> {
  return prepareVerifiedCodexManagedCatalog(input).then(
    () => undefined,
    () => undefined
  )
}
