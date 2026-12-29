// Pure validation & payload construction helper for PelagoPipelineComposerSheet.
import { validatePipelineAstStructure } from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import { validatePipelineCron } from '../../../../shared/ztc-bots/pelago-pipeline-cron'
import { fillNewPipelineStepDefaultTitles } from '../../../../shared/ztc-bots/pelago-pipeline-step-title'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineSchedule,
  PelagoPipelineSequenceNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  entriesToDefaultState,
  validateDefaultStateEntries,
  type PelagoDefaultStateEntry
} from './PelagoPipelineDefaultStateEditor'
import { collectAllPipelineNodeIds, stepWithoutWords } from './pelago-pipeline-step-helpers'
import { SHARED_EXPORTS_WORKTREE_VALUE } from './use-pelago-pipeline-actions'

export function resolveInitialComposerWorktreeId(
  editing: PelagoPipelineDefinition | null,
  defaultWorktreeId: string | null
): string {
  // Never overwrite an unbound existing scheduled pipeline with defaultWorktreeId on edit.
  if (editing) {
    return editing.defaultWorktreeId ?? editing.schedule?.worktreeId ?? SHARED_EXPORTS_WORKTREE_VALUE
  }
  return defaultWorktreeId ?? SHARED_EXPORTS_WORKTREE_VALUE
}

export type ComposerPayloadValidationResult =
  | {
      ok: true
      chosenWorktreeId: string | null
      payload: {
        pipelineId?: string
        name: string
        description: string | null
        enabled: boolean
        rootNode: PelagoPipelineSequenceNode
        defaultState: Record<string, unknown>
        defaultWorktreeId: string | null
        requiresWorkspace?: boolean
        schedule: PelagoPipelineSchedule | null
        maxTotalCostUsd: number | null
        maxConcurrentRuns: number
      }
    }
  | { ok: false; error: string }

export function buildComposerUpsertPayload(params: {
  editing: PelagoPipelineDefinition | null
  name: string
  description: string
  maxTotalCostUsd: string
  maxConcurrentRuns: string
  runWorktreeId: string
  requiresWorkspace?: boolean
  scheduleEnabled: boolean
  scheduleCron: string
  scheduleTimezone: string
  scheduleCatchUpMinutes: number
  scheduleSkipIfRunning: boolean
  scheduleInputEntries: readonly PelagoDefaultStateEntry[]
  defaultStateEntries: readonly PelagoDefaultStateEntry[]
  rootNode: PelagoPipelineSequenceNode
  defaultStepTitle?: (n: number) => string
  messages: {
    nameRequired: string
    invalidCostCap: string
    stepNeedsWords: (title: string) => string
  }
}): ComposerPayloadValidationResult {
  const trimmedName = params.name.trim()
  if (!trimmedName) {
    return { ok: false, error: params.messages.nameRequired }
  }
  const existingNodeIds = params.editing
    ? collectAllPipelineNodeIds(params.editing.rootNode)
    : new Set<string>()
  const resolvedRootNode = fillNewPipelineStepDefaultTitles(
    params.rootNode,
    existingNodeIds,
    params.defaultStepTitle
  )
  const unwritten = stepWithoutWords(resolvedRootNode)
  if (unwritten) {
    return { ok: false, error: params.messages.stepNeedsWords(unwritten.title || unwritten.id) }
  }
  const trimmedCost = params.maxTotalCostUsd.trim()
  let validatedCost: number | null = null
  if (trimmedCost !== '') {
    const parsedCost = Number(trimmedCost)
    if (!Number.isFinite(parsedCost) || parsedCost < 0.001 || parsedCost > 500) {
      return { ok: false, error: params.messages.invalidCostCap }
    }
    validatedCost = parsedCost
  }
  const defaultStateError = validateDefaultStateEntries(params.defaultStateEntries)
  if (defaultStateError) {
    return { ok: false, error: defaultStateError }
  }
  const scheduleInputError = validateDefaultStateEntries(params.scheduleInputEntries)
  if (scheduleInputError) {
    return { ok: false, error: scheduleInputError }
  }
  const defaultState = entriesToDefaultState(params.defaultStateEntries)
  const scheduleInput = entriesToDefaultState(params.scheduleInputEntries)
  const hasScheduleInput = Object.keys(scheduleInput).length > 0

  const astError = validatePipelineAstStructure(
    resolvedRootNode,
    defaultState,
    params.editing?.pipelineId
  )
  if (astError) {
    return { ok: false, error: astError }
  }

  const chosenWorktreeId =
    !params.runWorktreeId || params.runWorktreeId === SHARED_EXPORTS_WORKTREE_VALUE
      ? null
      : params.runWorktreeId
  let nextSchedule: PelagoPipelineSchedule | null = null
  if (params.editing?.schedule) {
    const { input: _prevInput, ...restPrev } = params.editing.schedule
    nextSchedule = {
      ...restPrev,
      enabled: false,
      skipIfRunning: params.scheduleSkipIfRunning,
      worktreeId: chosenWorktreeId,
      ...(hasScheduleInput ? { input: scheduleInput } : {})
    }
  }
  if (params.scheduleEnabled) {
    const cronTrim = params.scheduleCron.trim()
    const tzTrim = params.scheduleTimezone.trim() || undefined
    const cronCheck = validatePipelineCron(cronTrim, tzTrim)
    if (!cronCheck.ok) {
      return { ok: false, error: cronCheck.error }
    }
    const {
      timezone: _tz,
      catchUpWindowMinutes: _cu,
      input: _oldInput,
      ...preserved
    } = params.editing?.schedule ?? {}
    nextSchedule = {
      ...preserved,
      enabled: true,
      cron: cronTrim,
      ...(tzTrim ? { timezone: tzTrim } : {}),
      ...(params.scheduleCatchUpMinutes > 0
        ? { catchUpWindowMinutes: params.scheduleCatchUpMinutes }
        : {}),
      skipIfRunning: params.scheduleSkipIfRunning,
      worktreeId: chosenWorktreeId,
      ...(hasScheduleInput ? { input: scheduleInput } : {})
    }
  }

  const parsedConc = Math.max(1, Math.min(10, Math.round(Number(params.maxConcurrentRuns) || 2)))
  return {
    ok: true,
    chosenWorktreeId,
    payload: {
      ...(params.editing?.pipelineId ? { pipelineId: params.editing.pipelineId } : {}),
      name: trimmedName,
      description: params.description.trim() || null,
      enabled: params.editing?.enabled ?? true,
      rootNode: resolvedRootNode,
      defaultState,
      defaultWorktreeId: chosenWorktreeId,
      requiresWorkspace: params.requiresWorkspace,
      schedule: nextSchedule,
      maxTotalCostUsd: validatedCost,
      maxConcurrentRuns: parsedConc
    }
  }
}
