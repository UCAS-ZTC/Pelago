import {
  normalizeTaskSourceContext,
  type TaskSourceContext
} from '../../shared/work-items/task-source-context'
import type { TuiAgent } from '../../shared/agent-launch/catalog/tui-agent'
import { isTuiAgent } from '../../shared/agent-launch/catalog/tui-agent-config'
import {
  getOptionalStringFlag,
  getOptionalStringFlagAllowingEmpty,
  getRequiredStringFlag
} from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'
export { getScheduleFlag, getTrialFlag } from './automation-schedule-flags'

function requirePromptText(prompt: string): string {
  if (!prompt.trim()) {
    throw new RuntimeClientError('invalid_argument', '--prompt requires non-whitespace text')
  }
  return prompt
}

export function getPromptFlag(flags: Map<string, string | boolean>): string {
  return requirePromptText(getRequiredStringFlag(flags, 'prompt'))
}

export function getOptionalPromptFlag(flags: Map<string, string | boolean>): string | undefined {
  const prompt = getOptionalStringFlag(flags, 'prompt')
  return prompt === undefined ? undefined : requirePromptText(prompt)
}

export function getProviderFlag(flags: Map<string, string | boolean>): TuiAgent {
  const provider = getRequiredStringFlag(flags, 'provider')
  if (!isTuiAgent(provider)) {
    throw new RuntimeClientError('invalid_argument', `Unknown provider: ${provider}`)
  }
  return provider
}

export function getOptionalProviderFlag(
  flags: Map<string, string | boolean>
): TuiAgent | undefined {
  const provider = getOptionalStringFlag(flags, 'provider')
  if (provider === undefined) {
    return undefined
  }
  if (!isTuiAgent(provider)) {
    throw new RuntimeClientError('invalid_argument', `Unknown provider: ${provider}`)
  }
  return provider
}

export function getEnabledFlag(flags: Map<string, string | boolean>): boolean | undefined {
  const enabledFlag = flags.get('enabled')
  const disabledFlag = flags.get('disabled')
  if (typeof enabledFlag === 'string') {
    throw new RuntimeClientError('invalid_argument', '--enabled does not take a value')
  }
  if (typeof disabledFlag === 'string') {
    throw new RuntimeClientError('invalid_argument', '--disabled does not take a value')
  }
  const enabled = enabledFlag === true
  const disabled = disabledFlag === true
  if (enabled && disabled) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Use either --enabled or --disabled, not both.'
    )
  }
  if (enabled) {
    return true
  }
  if (disabled) {
    return false
  }
  return undefined
}

export function getReuseSessionFlag(flags: Map<string, string | boolean>): boolean | undefined {
  const reuseFlag = flags.get('reuse-session')
  const freshFlag = flags.get('fresh-session')
  if (typeof reuseFlag === 'string') {
    throw new RuntimeClientError('invalid_argument', '--reuse-session does not take a value')
  }
  if (typeof freshFlag === 'string') {
    throw new RuntimeClientError('invalid_argument', '--fresh-session does not take a value')
  }
  const reuse = reuseFlag === true
  const fresh = freshFlag === true
  if (reuse && fresh) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Use either --reuse-session or --fresh-session, not both.'
    )
  }
  if (reuse) {
    return true
  }
  if (fresh) {
    return false
  }
  return undefined
}

export function getBaseBranchFlag(flags: Map<string, string | boolean>): string | null | undefined {
  const value = getOptionalStringFlagAllowingEmpty(flags, 'base-branch')
  return value === undefined ? undefined : value.trim() || null
}

export function getSourceContextFlag(
  flags: Map<string, string | boolean>
): TaskSourceContext | null | undefined {
  if (!flags.has('source-context')) {
    return undefined
  }
  const value = flags.get('source-context')
  if (typeof value !== 'string') {
    throw new RuntimeClientError(
      'invalid_argument',
      '--source-context requires a JSON TaskSourceContext or null'
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new RuntimeClientError('invalid_argument', '--source-context must be valid JSON')
  }
  if (parsed === null) {
    return null
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new RuntimeClientError(
      'invalid_argument',
      '--source-context must be a JSON TaskSourceContext or null'
    )
  }
  const sourceContext = normalizeTaskSourceContext(
    parsed as Parameters<typeof normalizeTaskSourceContext>[0]
  )
  if (!sourceContext) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--source-context is not a valid TaskSourceContext'
    )
  }
  return sourceContext
}

export function getWorkspaceModeFlag(
  flags: Map<string, string | boolean>
): 'existing' | 'new_per_run' | undefined {
  const value = getOptionalStringFlag(flags, 'workspace-mode')
  if (value === undefined) {
    return undefined
  }
  if (value === 'existing') {
    return 'existing'
  }
  if (value === 'new-per-run' || value === 'new_per_run') {
    return 'new_per_run'
  }
  throw new RuntimeClientError(
    'invalid_argument',
    '--workspace-mode must be existing or new-per-run'
  )
}
