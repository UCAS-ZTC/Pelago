// Immediate per-usage-event subscription hook so active automation cost watchdogs react without polling.

export type ImmediateModelUsageEvent = {
  botId: string
  sessionId: string
  costUsd: number
  createdAt: number
}

type UsageListener = (event: ImmediateModelUsageEvent) => void

const listeners = new Set<UsageListener>()

export function subscribeImmediateModelUsage(listener: UsageListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function notifyImmediateModelUsage(event: ImmediateModelUsageEvent): void {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch (error) {
      console.warn('[model-usage-hooks] immediate usage listener threw', error)
    }
  }
}
