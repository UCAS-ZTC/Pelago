// Lightweight leaf emitter notified when Model Fabric providers, keys, models or route groups change.
const listeners = new Set<() => void>()

export function onModelFabricProvidersChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function notifyModelFabricProvidersChanged(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch (err) {
      console.warn('[model-fabric] provider change listener failed', err)
    }
  }
}
