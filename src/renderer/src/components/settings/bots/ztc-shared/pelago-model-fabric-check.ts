// Plain-word outcome of a provider connection check: can its models be used now and, if not, what to do.
import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import { classifyProviderError } from '@/components/native-chat/messages/diagnostics/provider-error-classification'
import { getModelFabricPreset } from '../../../../../../shared/model-fabric/model-fabric-presets'
import type {
  ModelFabricProbeResult,
  ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'

export type ModelFabricCheckIssue =
  | 'keyRefused'
  | 'noKey'
  | 'noQuota'
  | 'busy'
  | 'region'
  | 'privateAddress'
  | 'unreachable'
  | 'serverError'
  | 'wrongAddress'
  | 'noModels'
  | 'unchecked'

export type ModelFabricCheck = {
  issue: ModelFabricCheckIssue | null
  text: string
  /** The endpoint's own words, for troubleshooting. */
  detail?: string
}

type CheckedProbe = Pick<ModelFabricProbeResult, 'ok' | 'statusCode' | 'error'>

function modelFabricCheckIssue(
  t: Translate,
  provider: ModelFabricProvider,
  probe: CheckedProbe
): ModelFabricCheckIssue | null {
  if (probe.ok) {
    return provider.models.some((model) => model.enabled !== false) ? null : 'noModels'
  }
  const raw = probe.error ?? ''
  const status = probe.statusCode
  if (/no active api keys/i.test(raw)) {
    return 'noKey'
  }
  if (/private LAN address/i.test(raw)) {
    return 'privateAddress'
  }
  if (status === 403 && /\b(?:country|region|territory|location)\b/i.test(raw)) {
    return 'region'
  }
  const category = classifyProviderError(raw, t)?.category
  if (category === 'quota') {
    return 'noQuota'
  }
  // Gemini answers a wrong key with HTTP 400.
  if (category === 'auth' || (status === 400 && /api[ _-]?key/i.test(raw))) {
    return 'keyRefused'
  }
  if (category === 'rate-limit') {
    return 'busy'
  }
  if (status === undefined) {
    return 'unreachable'
  }
  if (category === 'overloaded' || status >= 500) {
    return 'serverError'
  }
  // Some known providers have no model list to ask for, which says nothing about their models.
  return status === 404 && !getModelFabricPreset(provider.presetId).autoDiscoverModels
    ? 'unchecked'
    : 'wrongAddress'
}

function modelFabricCheckText(
  t: Translate,
  issue: ModelFabricCheckIssue | null,
  label: string
): string {
  switch (issue) {
    case null:
      return t(
        'pelago.modelFabric.check.usable',
        '“{{label}}” is connected. Its models can be used now.',
        { label }
      )
    case 'keyRefused':
      return t(
        'pelago.modelFabric.check.keyRefused',
        '“{{label}}” refused this API key. Check that you copied the whole key and that it is still valid, then enter it again.',
        { label }
      )
    case 'noKey':
      return t(
        'pelago.modelFabric.check.noKey',
        '“{{label}}” cannot be used yet: it has no API key. Enter one, or set “How the key is sent” to “No key needed” if the service needs none.',
        { label }
      )
    case 'noQuota':
      return t(
        'pelago.modelFabric.check.noQuota',
        '“{{label}}” cannot be used now: the account has no credit left. Top it up on the provider’s website, then test again.',
        { label }
      )
    case 'busy':
      return t(
        'pelago.modelFabric.check.busy',
        '“{{label}}” is getting too many requests right now. Wait a few minutes, then test again.',
        { label }
      )
    case 'region':
      return t(
        'pelago.modelFabric.check.region',
        '“{{label}}” does not serve the region you are connecting from. Choose another provider.',
        { label }
      )
    case 'privateAddress':
      return t(
        'pelago.modelFabric.check.privateAddress',
        '“{{label}}” is on your local network. Turn on “Allow addresses on the local network” in its advanced settings, then test again.',
        { label }
      )
    case 'unreachable':
      return t(
        'pelago.modelFabric.check.unreachable',
        '“{{label}}” cannot be reached, so its models cannot be used yet. Check your network and the address. If it runs on this computer, make sure it is started.',
        { label }
      )
    case 'serverError':
      return t(
        'pelago.modelFabric.check.serverError',
        '“{{label}}” has a problem on its side. Your settings may be fine; test again later.',
        { label }
      )
    case 'wrongAddress':
      return t(
        'pelago.modelFabric.check.wrongAddress',
        '“{{label}}” answered, but not like an AI model service. Check the address.',
        { label }
      )
    case 'noModels':
      return t(
        'pelago.modelFabric.check.noModels',
        '“{{label}}” is connected, but has no model to use yet. Press “Update model list”. If there is still none, add or download a model in that service first.',
        { label }
      )
    case 'unchecked':
      return t(
        'pelago.modelFabric.check.unchecked',
        '“{{label}}” is saved, but it offers no way to check the key. Send an employee a message to try it.',
        { label }
      )
  }
}

export function describeModelFabricCheck(
  t: Translate,
  provider: ModelFabricProvider,
  probe: CheckedProbe
): ModelFabricCheck {
  const issue = modelFabricCheckIssue(t, provider, probe)
  return {
    issue,
    text: modelFabricCheckText(t, issue, provider.label),
    ...(probe.error ? { detail: probe.error } : {})
  }
}

const FIXED_IN_SETTINGS: ReadonlySet<ModelFabricCheckIssue> = new Set([
  'noKey',
  'privateAddress',
  'unreachable',
  'wrongAddress',
  'noModels'
])

/** True when the provider's settings are where the reader can fix the problem. */
export function checkNeedsSettings({ issue }: ModelFabricCheck): boolean {
  return issue !== null && FIXED_IN_SETTINGS.has(issue)
}

/** One check notice at a time. A problem stays until the reader closes it or a later check replaces it. */
export function toastModelFabricCheck(check: ModelFabricCheck): void {
  const id = 'model-fabric-check'
  if (check.issue === null) {
    toast.success(check.text, { id, duration: 5_000 })
  } else {
    toast.warning(check.text, { id, duration: Infinity })
  }
}
