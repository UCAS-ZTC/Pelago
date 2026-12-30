// Resume helper for PelagoPipelineScheduler: advances repeating schedule checkpoints past `now` without catch-up.
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'

export type PipelineArmedEntry = { cronKey: string; nextRunAt: number }

export async function skipMissedPipelineSchedulesOnResume(input: {
  now: number
  ensureStateLoaded: () => Promise<unknown>
  listEnabledDefinitions: () => Promise<PelagoPipelineDefinition[]>
  tryComputeNextRun: (cron: string, afterMs: number, timezone?: string) => number | null
  lastFiredSlotByPipeline: Map<string, number>
  armedByPipeline: Map<string, PipelineArmedEntry>
  pendingColdCatchUp: Set<string>
  persistSlots: () => Promise<void>
}): Promise<void> {
  await input.ensureStateLoaded()
  const currentMinute = Math.floor(input.now / 60_000)
  const defs = await input.listEnabledDefinitions().catch(() => [] as PelagoPipelineDefinition[])
  for (const def of defs) {
    if (def.enabled && def.schedule?.enabled === true && def.schedule.cron?.trim()) {
      const prev = input.lastFiredSlotByPipeline.get(def.pipelineId) ?? 0
      if (currentMinute > prev) {
        input.lastFiredSlotByPipeline.set(def.pipelineId, currentMinute)
      }
      const nextRunAt = input.tryComputeNextRun(
        def.schedule.cron,
        input.now,
        def.schedule.timezone ?? undefined
      )
      if (nextRunAt !== null) {
        const cronKey = `${def.schedule.cron.trim()}|${def.schedule.timezone?.trim() ?? ''}`
        input.armedByPipeline.set(def.pipelineId, { cronKey, nextRunAt })
      }
    }
  }
  input.pendingColdCatchUp.clear()
  await input.persistSlots()
}

export async function fireScheduledPipelineSlot(input: {
  def: PelagoPipelineDefinition
  dueSlot: number
  isEmergencyStopped?: () => Promise<boolean>
  isDisposed: () => boolean
  lastFiredSlotByPipeline: Map<string, number>
  pendingColdCatchUp: Set<string>
  countActiveRuns: (pipelineId: string) => Promise<number>
  startScheduledRun: (def: PelagoPipelineDefinition, dueSlot: number) => Promise<unknown>
  recordSkippedSlot?: (pipelineId: string, dueSlot: number) => Promise<unknown>
  persistSlots: () => Promise<void>
  isNonRetryableError: (error: unknown) => boolean
}): Promise<void> {
  if (await input.isEmergencyStopped?.().catch(() => true)) {
    return
  }
  const prevSlot = input.lastFiredSlotByPipeline.get(input.def.pipelineId)
  if (prevSlot !== undefined && input.dueSlot <= prevSlot) {
    return
  }
  const skipIfRunning = input.def.schedule?.skipIfRunning !== false
  try {
    const runningCount = skipIfRunning ? await input.countActiveRuns(input.def.pipelineId) : 0
    if (input.isDisposed()) {
      return
    }
    input.lastFiredSlotByPipeline.set(input.def.pipelineId, input.dueSlot)
    await (runningCount === 0
      ? input.startScheduledRun(input.def, input.dueSlot)
      : input.recordSkippedSlot?.(input.def.pipelineId, input.dueSlot))
    await input.persistSlots()
  } catch (error) {
    if (prevSlot === undefined) {
      input.lastFiredSlotByPipeline.delete(input.def.pipelineId)
    } else {
      input.lastFiredSlotByPipeline.set(input.def.pipelineId, prevSlot)
    }
    if (
      !input.isDisposed() &&
      !input.isNonRetryableError(error) &&
      (input.def.schedule?.catchUpWindowMinutes ?? 0) > 0
    ) {
      input.pendingColdCatchUp.add(input.def.pipelineId)
    }
    console.warn(`[pelago-pipelines] scheduled trigger failed for "${input.def.pipelineId}":`, error)
  }
}
