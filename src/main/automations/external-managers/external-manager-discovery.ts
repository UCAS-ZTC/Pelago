import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  isExternalAgentVisibleInPelago,
  type PelagoAgentVisibilitySettings
} from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type {
  ExternalAutomationManager,
  ExternalAutomationProvider
} from '../../../shared/automations/external/external-automation'
import { mapOpenClawJobs } from './openclaw-job-records'
import { isExternalAutomationCommandOnPath } from './external-manager-local-command'

const OPENCLAW_JOBS_FILE = join(homedir(), '.openclaw', 'cron', 'jobs.json')
const PROVIDER_LABELS: Record<ExternalAutomationProvider, string> = {
  openclaw: 'OpenClaw'
}

let externalManagerPolicyReader: (() => PelagoAgentVisibilitySettings | null | undefined) | null =
  null

export function setExternalAutomationManagerPolicyReader(
  reader: (() => PelagoAgentVisibilitySettings | null | undefined) | null
): void {
  externalManagerPolicyReader = reader
}

export function isLocalExternalAutomationManagerEnabled(
  provider: ExternalAutomationProvider,
  settings?: PelagoAgentVisibilitySettings | null
): boolean {
  if (process.env.PELAGO_ENABLE_EXTERNAL_AUTOMATION_MANAGERS === '1') {
    return true
  }
  const resolved = settings !== undefined ? settings : externalManagerPolicyReader?.()
  if (!resolved) {
    // Fail closed in standalone Pelago when no external automation manager has been opted in.
    return false
  }
  return isExternalAgentVisibleInPelago(provider, resolved)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readLocalOpenClawJobs(): Promise<unknown[]> {
  if (!existsSync(OPENCLAW_JOBS_FILE)) {
    return []
  }
  const content = await readFile(OPENCLAW_JOBS_FILE, 'utf-8')
  const parsed = JSON.parse(content) as unknown
  return isRecord(parsed) && Array.isArray(parsed.jobs) ? parsed.jobs : []
}

export async function listLocalManager(
  provider: ExternalAutomationProvider,
  options?: { settings?: PelagoAgentVisibilitySettings | null }
): Promise<ExternalAutomationManager | null> {
  if (!isLocalExternalAutomationManagerEnabled(provider, options?.settings)) {
    return null
  }
  const [availableResult, jobsResult] = await Promise.allSettled([
    isExternalAutomationCommandOnPath(provider),
    readLocalOpenClawJobs()
  ])
  const available = availableResult.status === 'fulfilled' && availableResult.value
  const jobs = jobsResult.status === 'fulfilled' ? jobsResult.value : []
  const readError = jobsResult.status === 'rejected' ? String(jobsResult.reason) : null
  if (!available && jobs.length === 0 && !readError) {
    return null
  }
  const managerId = `${provider}:local`
  const providerLabel = PROVIDER_LABELS[provider]
  return {
    id: managerId,
    provider,
    label: `${providerLabel} on this computer`,
    targetLabel: 'this computer',
    target: { type: 'local' },
    status: readError ? 'unavailable' : 'available',
    error:
      readError ??
      (available
        ? null
        : `${providerLabel} jobs were found, but the ${provider} CLI is not on PATH.`),
    canManage: !readError && available,
    jobs: mapOpenClawJobs(managerId, jobs)
  }
}
