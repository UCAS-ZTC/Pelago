// On-demand in-process vision capability probe with per-model deduplication and safe persistence.
import { randomUUID } from 'node:crypto'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import {
  generateSolidColorPngBase64,
  pickShuffledVisionProbeColors,
  VISION_PROBE_PROMPT,
  type VisionProbeColor
} from './pelago-direct-vision-png'
import {
  clearProbedModelVisionCacheForTests,
  persistProbedModelVision,
  type VisionProbeStore
} from './pelago-direct-vision-probe-cache'
import {
  classifyVisionProbeError,
  evaluateVisionProbeReply
} from './pelago-direct-vision-probe-rules'

export { classifyVisionProbeError, evaluateVisionProbeReply } from './pelago-direct-vision-probe-rules'

export const VISION_PROBE_TIMEOUT_MS = 20_000
/** One word is wanted, but a model that thinks first spends its limit on that and answers nothing. */
export const VISION_PROBE_MAX_TOKENS = 1_024
export const VISION_PROBE_ROUTING_SOURCE = 'pelago-vision-probe'
export const VISION_PROBE_TASK_KIND = 'vision_probe'

export type VisionProbeOutcome = 'supported' | 'unsupported' | 'inconclusive'

type SingleAttemptOutcome = 'correct' | 'wrong_or_ambiguous' | 'unsupported' | 'inconclusive'

async function runSingleColorProbeAttempt(args: {
  providerId: string
  modelId: string
  color: VisionProbeColor
  botId?: string
  completeIrText: NonNullable<ModelFabricRuntimeService['completeIrText']>
  signal: AbortSignal
  timeoutMs: number
}): Promise<SingleAttemptOutcome> {
  if (args.signal.aborted) {
    return 'inconclusive'
  }
  const attemptController = new AbortController()
  const onParentAbort = () => attemptController.abort(args.signal.reason)
  args.signal.addEventListener('abort', onParentAbort, { once: true })
  const timer = setTimeout(() => {
    const err = new Error('Vision capability probe timed out.')
    err.name = 'TimeoutError'
    attemptController.abort(err)
  }, args.timeoutMs)
  timer.unref?.()
  try {
    const res = await args.completeIrText(
      {
        sessionId: `pd-vision-probe:${randomUUID()}`,
        agent: 'pelago-direct',
        selection: { providerId: args.providerId, modelId: args.modelId },
        ...(args.botId ? { botId: args.botId } : {}),
        routingSource: VISION_PROBE_ROUTING_SOURCE,
        taskKind: VISION_PROBE_TASK_KIND,
        routingReason: 'Internal vision capability check',
        signal: attemptController.signal
      },
      {
        model: args.modelId,
        system: [],
        tools: [],
        maxTokens: VISION_PROBE_MAX_TOKENS,
        stream: false,
        messages: [
          {
            role: 'user',
            parts: [
              { kind: 'text', text: VISION_PROBE_PROMPT },
              {
                kind: 'image',
                mediaType: 'image/png',
                data: generateSolidColorPngBase64(args.color)
              }
            ]
          }
        ]
      }
    )
    return evaluateVisionProbeReply(res.text, args.color)
  } catch (error) {
    if (attemptController.signal.aborted || args.signal.aborted) {
      return 'inconclusive'
    }
    return classifyVisionProbeError(error)
  } finally {
    clearTimeout(timer)
    args.signal.removeEventListener('abort', onParentAbort)
  }
}

async function executeModelVisionProbe(args: {
  providerId: string
  modelId: string
  botId?: string
  completeIrText: NonNullable<ModelFabricRuntimeService['completeIrText']>
  store?: VisionProbeStore
  signal: AbortSignal
  timeoutMs: number
  colors?: readonly [VisionProbeColor, VisionProbeColor, VisionProbeColor]
}): Promise<VisionProbeOutcome> {
  const [c1, c2, c3] = args.colors ?? pickShuffledVisionProbeColors()
  const first = await runSingleColorProbeAttempt({ ...args, color: c1 })
  if (first === 'correct') {
    await persistProbedModelVision(args.store, args.providerId, args.modelId, true)
    return 'supported'
  }
  if (first === 'unsupported') {
    await persistProbedModelVision(args.store, args.providerId, args.modelId, false)
    return 'unsupported'
  }
  if (first === 'inconclusive') {
    return 'inconclusive'
  }

  // Wrong or ambiguous reply: require two consecutive distinct colors to pass before confirming vision.
  const second = await runSingleColorProbeAttempt({ ...args, color: c2 })
  if (second === 'inconclusive') {
    return 'inconclusive'
  }
  if (second !== 'correct') {
    await persistProbedModelVision(args.store, args.providerId, args.modelId, false)
    return 'unsupported'
  }
  const third = await runSingleColorProbeAttempt({ ...args, color: c3 })
  if (third === 'inconclusive') {
    return 'inconclusive'
  }
  const supported = third === 'correct'
  await persistProbedModelVision(args.store, args.providerId, args.modelId, supported)
  return supported ? 'supported' : 'unsupported'
}

type InFlightVisionProbe = {
  promise: Promise<VisionProbeOutcome>
  controller: AbortController
  waiters: number
}

const inFlightProbes = new Map<string, InFlightVisionProbe>()

/**
 * Probes one `(providerId, modelId)` via Model Routing Center's in-process `completeIrText` path.
 * Deduplicates concurrent probes for the same model and persists/caches conclusive verdicts.
 */
export async function probeModelVision(params: {
  providerId: string
  modelId: string
  botId?: string
  completeIrText: NonNullable<ModelFabricRuntimeService['completeIrText']>
  store?: VisionProbeStore
  signal?: AbortSignal
  timeoutMs?: number
  colors?: readonly [VisionProbeColor, VisionProbeColor, VisionProbeColor]
}): Promise<VisionProbeOutcome> {
  if (params.signal?.aborted) {
    return 'inconclusive'
  }
  const key = `${params.providerId}\0${params.modelId.trim().toLowerCase()}`
  let entry = inFlightProbes.get(key)
  if (entry) {
    entry.waiters += 1
  } else {
    const controller = new AbortController()
    const created: InFlightVisionProbe = {
      controller,
      waiters: 1,
      promise: Promise.resolve('inconclusive')
    }
    created.promise = executeModelVisionProbe({
      providerId: params.providerId,
      modelId: params.modelId,
      botId: params.botId,
      completeIrText: params.completeIrText,
      store: params.store,
      signal: controller.signal,
      timeoutMs: params.timeoutMs ?? VISION_PROBE_TIMEOUT_MS,
      colors: params.colors
    }).finally(() => {
      if (inFlightProbes.get(key) === created) {
        inFlightProbes.delete(key)
      }
    })
    inFlightProbes.set(key, created)
    entry = created
  }

  const callerSignal = params.signal
  if (!callerSignal) {
    try {
      return await entry.promise
    } finally {
      entry.waiters = Math.max(0, entry.waiters - 1)
    }
  }
  return new Promise<VisionProbeOutcome>((resolve) => {
    let settled = false
    const releaseWaiter = (abortedByCaller: boolean) => {
      if (settled) {
        return
      }
      settled = true
      callerSignal.removeEventListener('abort', onAbort)
      entry.waiters = Math.max(0, entry.waiters - 1)
      if (abortedByCaller && entry.waiters === 0) {
        entry.controller.abort(callerSignal.reason)
      }
    }
    const onAbort = () => {
      releaseWaiter(true)
      resolve('inconclusive')
    }
    callerSignal.addEventListener('abort', onAbort, { once: true })
    void entry.promise.then(
      (outcome) => {
        releaseWaiter(false)
        resolve(outcome)
      },
      () => {
        releaseWaiter(false)
        resolve('inconclusive')
      }
    )
  })
}

export function clearVisionProbeStateForTests(): void {
  for (const entry of inFlightProbes.values()) {
    entry.controller.abort(new Error('Vision probe test reset.'))
  }
  inFlightProbes.clear()
  clearProbedModelVisionCacheForTests()
}
