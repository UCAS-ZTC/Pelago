// The CLI version each model on Orca's list needs, read from Orca's repo at most hourly (only when Cloud Compat is opted in).

import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { hasForbiddenJsonKey } from '../../shared/ztc-bots/pelago-company-snapshot-json-guard'
import { getMainHttpClient } from '../network/http-client'
import { isPelagoCloudCompatEnabled } from '../startup/cloud-startup/pelago-cloud-compat-gate'
import { compareAppVersions } from '../../shared/app-lifecycle/identity/app-version'
import type {
  AgentCliModelRequirement,
  AgentCliUpdateAgent
} from '../../shared/agent-launch/installation/agent-cli-update'
import bundled from './agent-cli-model-requirements.json'

// Every released app reads this path, so the file must stay where it is.
const LIST_URL =
  'https://raw.githubusercontent.com/stablyai/orca/main/src/main/agent-cli-update/agent-cli-model-requirements.json'
const REFRESH_MS = 60 * 60_000
const LIST_TIMEOUT_MS = 10_000
const MAX_LIST_BYTES = 128 * 1024

// Agents an older app doesn't know are kept here and skipped on lookup, so the file can grow.
const listSchema = lazyZodSchema(() =>
  z.object({
    models: z
      .array(
        z.object({
          agent: z.string().min(1).max(64),
          id: z.string().min(1).max(120),
          name: z.string().min(1).max(120),
          minVersion: z.string().regex(/^\d+\.\d+\.\d+$/)
        })
      )
      .max(200)
  })
)
export type AgentCliModelRequirementList = z.infer<typeof listSchema>

const BUNDLED_LIST = listSchema.parse(bundled)

let fetched: { list: AgentCliModelRequirementList | null; at: number } | null = null
let lookup: Promise<void> | null = null
let lookupController: AbortController | null = null
let cacheGeneration = 0

/** Clears cached remote model requirements and aborts any in-flight lookup (e.g., when Cloud Compat is toggled off). */
export function resetAgentCliModelRequirementsCache(): void {
  cacheGeneration += 1
  fetched = null
  lookup = null
  lookupController?.abort()
  lookupController = null
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) {
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error('model list response exceeded byte limit')
    }
    return text
  }
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (!value) {
        continue
      }
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new Error('model list response exceeded byte limit')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, total).toString('utf8')
}

async function fetchList(signal: AbortSignal): Promise<AgentCliModelRequirementList> {
  const response = await getMainHttpClient().fetch(LIST_URL, {
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(LIST_TIMEOUT_MS)])
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(`model list lookup failed (${response.status})`)
  }
  const raw = JSON.parse(await readBoundedText(response, MAX_LIST_BYTES)) as unknown
  if (hasForbiddenJsonKey(raw)) {
    throw new Error('model list response contained forbidden keys')
  }
  return listSchema.parse(raw)
}

/** The published list when Cloud Compatibility is explicitly opted in, else the bundled build list. */
async function currentList(
  settings?: Pick<GlobalSettings, 'pelagoCloudCompatEnabled'> | null
): Promise<AgentCliModelRequirementList> {
  if (!isPelagoCloudCompatEnabled(settings)) {
    if (fetched !== null || lookupController !== null) {
      resetAgentCliModelRequirementsCache()
    }
    return BUNDLED_LIST
  }
  const generation = cacheGeneration
  if (!fetched || Date.now() - fetched.at >= REFRESH_MS) {
    if (!lookup) {
      const controller = new AbortController()
      lookupController = controller
      const currentLookup = fetchList(controller.signal)
        .then((list) => {
          if (cacheGeneration === generation && !controller.signal.aborted) {
            fetched = { list, at: Date.now() }
          }
        })
        .catch((error: unknown) => {
          if (cacheGeneration === generation && !controller.signal.aborted) {
            // Waits out the hour on the last good list, so an offline host isn't asked on every check.
            fetched = { list: fetched?.list ?? null, at: Date.now() }
            console.warn('[agent-cli-update] model list lookup failed:', error)
          }
        })
        .finally(() => {
          if (lookupController === controller) {
            lookupController = null
          }
          if (lookup === currentLookup) {
            lookup = null
          }
        })
      lookup = currentLookup
    }
    await lookup
  }
  return cacheGeneration === generation ? (fetched?.list ?? BUNDLED_LIST) : BUNDLED_LIST
}

/** Models `installed` is too old for that `latest` brings, in list order (newest first). */
export function modelsNeedingCliUpdate(
  list: AgentCliModelRequirementList,
  agent: AgentCliUpdateAgent,
  installed: string,
  latest: string
): AgentCliModelRequirement[] {
  return list.models
    .filter(
      (model) =>
        model.agent === agent &&
        compareAppVersions(installed, model.minVersion) < 0 &&
        compareAppVersions(latest, model.minVersion) >= 0
    )
    .map(({ id, name, minVersion }) => ({ id, name, minVersion }))
}

export async function readModelsNeedingCliUpdate(
  agent: AgentCliUpdateAgent,
  installed: string,
  latest: string,
  settings?: Pick<GlobalSettings, 'pelagoCloudCompatEnabled'> | null
): Promise<AgentCliModelRequirement[]> {
  return modelsNeedingCliUpdate(await currentList(settings), agent, installed, latest)
}
