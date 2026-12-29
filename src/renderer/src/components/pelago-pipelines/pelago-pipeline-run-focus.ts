// Which workflow run another page asked the workflow page to show.
let pendingRunId: string | null = null
const listeners = new Set<(runId: string) => void>()

export function requestFocusPipelineRun(runId: string): void {
  const trimmed = runId.trim()
  if (!trimmed) {
    return
  }
  pendingRunId = trimmed
  for (const listener of listeners) {
    listener(trimmed)
  }
}

export function consumeFocusedPipelineRun(): string | null {
  const value = pendingRunId
  pendingRunId = null
  return value
}

export function subscribeFocusPipelineRun(listener: (runId: string) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
